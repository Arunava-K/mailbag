package handlers

import (
	"bytes"
	"crypto/hmac"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"log"
	"mime"
	"net"
	"net/http"
	"net/mail"
	"net/url"
	"strings"
	"sync"
	"time"

	"mailbag/internal/config"
	"mailbag/internal/mailer"
)

// Public handles /v1/* (no auth, CORS open).
type Public struct {
	DB     *sql.DB
	Mailer *mailer.Mailer
	Cfg    config.Config

	mu     sync.Mutex
	hits   map[string][]time.Time
	limit  int
	window time.Duration
}

func NewPublic(db *sql.DB, m *mailer.Mailer, cfg config.Config) *Public {
	return &Public{DB: db, Mailer: m, Cfg: cfg, hits: map[string][]time.Time{}, limit: 20, window: time.Minute}
}

func (p *Public) allow(ip string) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	now := time.Now()
	cut := now.Add(-p.window)
	keep := p.hits[ip][:0]
	for _, t := range p.hits[ip] {
		if t.After(cut) {
			keep = append(keep, t)
		}
	}
	if len(keep) >= p.limit {
		p.hits[ip] = keep
		return false
	}
	p.hits[ip] = append(keep, now)
	return true
}

// clientIP keys the rate limiter on the real client, not the proxy chain.
// Topology: client → (Cloudflare?) → Traefik (Dokploy) → app.
//
// Trust model — the LEFTmost X-Forwarded-For entry is attacker-controlled
// (nothing stops a client from sending a fake XFF that proxies then append
// to), so taking it first let anyone to rotate the limiter's buckets. Instead:
//
//   - CF-Connecting-IP: set by Cloudflare, which overwrites it; use it first.
//   - X-Forwarded-For: append-only across hops, so the RIGHTMOST entry was
//     added by our own Traefik and names the peer it actually heard.
//   - otherwise: direct connection, use the socket address.
//
// Residual risk: a client that bypasses Cloudflare and reaches Traefik
// directly can still forge CF-Connecting-IP. Configuring Traefik's
// forwardedHeaders.trustedIPs closes that (see README notes).
func clientIP(r *http.Request) string {
	if cf := strings.TrimSpace(r.Header.Get("CF-Connecting-IP")); cf != "" {
		return cf
	}
	if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
		parts := strings.Split(xff, ",")
		if last := strings.TrimSpace(parts[len(parts)-1]); last != "" {
			return last
		}
	}
	if h, _, err := net.SplitHostPort(r.RemoteAddr); err == nil {
		return h
	}
	return r.RemoteAddr
}

func (p *Public) cors(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		if r.Method == "OPTIONS" {
			w.WriteHeader(204)
			return
		}
		next(w, r)
	}
}

func (p *Public) Routes(mux *http.ServeMux) {
	mux.HandleFunc("/v1/subscribe", p.cors(p.subscribe))
	mux.HandleFunc("/v1/confirm", p.cors(p.confirm))
	mux.HandleFunc("/v1/confirm/resend", p.cors(p.resendLink))
	mux.HandleFunc("/v1/unsubscribe", p.cors(p.unsubscribe))
}

type subscribeReq struct {
	ListKey  string `json:"list_key"`
	Email    string `json:"email"`
	Metadata string `json:"metadata"`
	// Honeypot: bots fill it, humans leave empty.
	Website string `json:"website"`
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func (p *Public) subscribe(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" {
		writeJSON(w, 405, map[string]string{"error": "method not allowed"})
		return
	}
	ip := clientIP(r)
	if !p.allow(ip) {
		writeJSON(w, 429, map[string]string{"error": "too many requests"})
		return
	}
	var req subscribeReq
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req); err != nil {
		writeJSON(w, 400, map[string]string{"error": "invalid json"})
		return
	}
	if req.Website != "" {
		// Pretend success for bots.
		writeJSON(w, 200, map[string]string{"status": "pending"})
		return
	}
	email, ok := parseEmail(req.Email)
	if !ok {
		writeJSON(w, 400, map[string]string{"error": "invalid email"})
		return
	}
	req.Email = email
	if req.ListKey == "" {
		writeJSON(w, 400, map[string]string{"error": "list_key required"})
		return
	}
	var listID, listName, listType, provider, senderName, senderEmail string
	err := p.DB.QueryRow(`SELECT id, name, type, provider, sender_name, sender_email FROM lists WHERE id = ?`, req.ListKey).Scan(&listID, &listName, &listType, &provider, &senderName, &senderEmail)
	if err != nil {
		writeJSON(w, 404, map[string]string{"error": "unknown list"})
		return
	}
	if req.Metadata == "" {
		req.Metadata = "{}"
	}
	if len(req.Metadata) > 2000 {
		req.Metadata = req.Metadata[:2000]
	}

	// Upsert as pending (keep confirmed status if already confirmed).
	var existing string
	_ = p.DB.QueryRow(`SELECT status FROM contacts WHERE list_id = ? AND email = ?`, listID, req.Email).Scan(&existing)
	if existing == "confirmed" {
		writeJSON(w, 200, map[string]any{"status": "confirmed", "message": "already subscribed"})
		return
	}
	// Position is computed in the INSERT itself: a separate COUNT+INSERT pair
	// raced under concurrent signups (both would claim the same spot).
	_, err = p.DB.Exec(`INSERT INTO contacts(list_id, email, status, position, metadata)
		VALUES(?, ?, 'pending', (SELECT COUNT(*) FROM contacts WHERE list_id = ?) + 1, ?)
		ON CONFLICT(list_id, email) DO UPDATE SET status='pending', metadata=excluded.metadata, unsubscribed_at=NULL`,
		listID, req.Email, listID, req.Metadata)
	if err != nil {
		writeJSON(w, 500, map[string]string{"error": "db error"})
		return
	}
	var position int
	if listType == "waitlist" {
		_ = p.DB.QueryRow(`SELECT position FROM contacts WHERE list_id = ? AND email = ?`, listID, req.Email).Scan(&position)
	}

	confirmURL, err := newConfirmLink(p.DB, p.Cfg.BaseURL, listID, req.Email, false)
	if err != nil {
		writeJSON(w, 500, map[string]string{"error": "db error"})
		return
	}
	// Send async so the form stays fast.
	markSending(p.DB, listID, req.Email)
	go deliver(p.DB, confirmationMail, listID, req.Email, func() error {
		return p.Mailer.SendConfirm(provider, req.Email, senderName, senderEmail, confirmURL, listName)
	})

	resp := map[string]any{"status": "pending", "message": "check inbox to confirm"}
	if listType == "waitlist" && position > 0 {
		resp["position"] = position
	}
	writeJSON(w, 200, resp)
}

// parseEmail keeps the address alone: "Bob <a@b.c>" is stored as a@b.c.
func parseEmail(s string) (string, bool) {
	a, err := mail.ParseAddress(strings.TrimSpace(s))
	if err != nil {
		return "", false
	}
	email := strings.ToLower(a.Address)
	// Quoted local parts don't survive being unquoted; we couldn't mail them.
	again, err := mail.ParseAddress(email)
	return email, err == nil && again.Address == email
}

// confirmLink is everything a confirm token leads to.
type confirmLink struct {
	token, listID, email, status string
	used, justUsed, expired      bool

	listName, listType, provider, senderName, senderEmail string
	welcomeSubject, welcomeBody, redirect                 string
}

// findLink returns sql.ErrNoRows for a token we don't know, including one
// whose contact or list is gone.
func (p *Public) findLink(token string) (confirmLink, error) {
	l := confirmLink{token: token}
	err := p.DB.QueryRow(`SELECT t.list_id, t.email, c.status,
			t.used_at IS NOT NULL, COALESCE(t.used_at > datetime('now', '-1 minute'), 0), t.expires_at <= datetime('now'),
			l.name, l.type, l.provider, l.sender_name, l.sender_email, l.welcome_subject, l.welcome_body, l.confirm_redirect
		FROM tokens t
		JOIN lists l ON l.id = t.list_id
		JOIN contacts c ON c.list_id = t.list_id AND c.email = t.email
		WHERE t.token = ?`, token).
		Scan(&l.listID, &l.email, &l.status, &l.used, &l.justUsed, &l.expired,
			&l.listName, &l.listType, &l.provider, &l.senderName, &l.senderEmail, &l.welcomeSubject, &l.welcomeBody, &l.redirect)
	return l, err
}

func (l confirmLink) usable() bool { return !l.used && !l.expired && l.status != "confirmed" }

func (l confirmLink) page() page {
	waitlist := l.listType == "waitlist"
	switch {
	case l.status == "confirmed":
		return confirmedPage(l.listName, l.email, waitlist)
	case l.used && l.status == "unsubscribed":
		return goneQuietPage(l.listName)
	case l.expired && l.status == "pending":
		return expiredPage(l.listName, l.email, l.token)
	case l.expired:
		return goneQuietPage(l.listName)
	case l.used:
		// They have signed up again since; a newer email has the link.
		return unknownLinkPage
	}
	return confirmPage(l.listName, l.email, l.token, waitlist)
}

// lookupLink answers for unknown tokens and database errors itself.
func (p *Public) lookupLink(w http.ResponseWriter, token string) (confirmLink, bool) {
	l, err := p.findLink(token)
	switch {
	case err == sql.ErrNoRows:
		render(w, unknownLinkPage)
	case err != nil:
		log.Printf("confirm lookup: %v", err)
		render(w, errorPage)
	}
	return l, err == nil
}

// confirm shows the state of a link on GET and acts only on POST: mail
// scanners open links, and must not confirm anyone by doing so.
func (p *Public) confirm(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case "GET", "HEAD":
		if l, ok := p.lookupLink(w, r.URL.Query().Get("token")); ok {
			render(w, l.page())
		}
		return
	case "POST":
	default:
		writeJSON(w, 405, map[string]string{"error": "method not allowed"})
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	l, ok := p.lookupLink(w, r.FormValue("token"))
	if !ok {
		return
	}
	won := false
	if l.usable() {
		var err error
		if won, err = p.claim(l); err != nil {
			log.Printf("confirm %q on list %s: %v", l.email, l.listID, err)
			render(w, errorPage)
			return
		}
		if won {
			p.sendWelcome(l)
		} else if l, ok = p.lookupLink(w, l.token); !ok {
			return
		}
	}
	// The second half of a double click gets the same destination as the first,
	// which the browser has by then abandoned.
	if l.redirect != "" && (won || l.justUsed && l.status == "confirmed") {
		privateHeaders(w)
		http.Redirect(w, r, l.redirect, http.StatusSeeOther)
		return
	}
	seeOther(w, "confirm?token="+url.QueryEscape(l.token))
}

// claim uses up the link and confirms the contact. It reports true to exactly
// one request, however many arrive at once or through other links.
func (p *Public) claim(l confirmLink) (bool, error) {
	tx, err := p.DB.Begin()
	if err != nil {
		return false, err
	}
	defer tx.Rollback()
	res, err := tx.Exec(`UPDATE tokens SET used_at = datetime('now')
		WHERE token = ? AND used_at IS NULL AND expires_at > datetime('now')`, l.token)
	if err != nil {
		return false, err
	}
	if n, err := res.RowsAffected(); err != nil || n == 0 {
		return false, err
	}
	res, err = tx.Exec(`UPDATE contacts SET status = 'confirmed', confirmed_at = CURRENT_TIMESTAMP, unsubscribed_at = NULL,
			mail_state = 'sending', mail_error = NULL, mail_at = datetime('now')
		WHERE list_id = ? AND email = ? AND status != 'confirmed'`, l.listID, l.email)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return false, err
	}
	if _, err := tx.Exec(markLinksUsed, l.listID, l.email); err != nil {
		return false, err
	}
	return n == 1, tx.Commit()
}

const markLinksUsed = `UPDATE tokens SET used_at = datetime('now') WHERE list_id = ? AND email = ? AND used_at IS NULL`

func (p *Public) sendWelcome(l confirmLink) {
	go deliver(p.DB, welcomeMail, l.listID, l.email, func() error {
		secret, err := linkSecret(p.DB)
		if err != nil {
			return errors.New("couldn't sign the unsubscribe link")
		}
		unsub := unsubscribeURL(p.Cfg.BaseURL, secret, l.listID, l.email)
		return p.Mailer.SendWelcome(l.provider, l.email, l.senderName, l.senderEmail, l.welcomeSubject, l.welcomeBody, unsub)
	})
}

// resendLink replaces an expired link, on the request of whoever holds it. The
// new one only ever goes to the address that signed up.
func (p *Public) resendLink(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" {
		writeJSON(w, 405, map[string]string{"error": "method not allowed"})
		return
	}
	if !p.allow(clientIP(r)) {
		render(w, busyPage)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	l, ok := p.lookupLink(w, r.FormValue("token"))
	if !ok {
		return
	}
	if !l.expired || l.status != "pending" {
		seeOther(w, "../confirm?token="+url.QueryEscape(l.token))
		return
	}
	confirmURL, err := newConfirmLink(p.DB, p.Cfg.BaseURL, l.listID, l.email, true)
	if err != nil {
		render(w, errorPage)
		return
	}
	if confirmURL != "" {
		markSending(p.DB, l.listID, l.email)
		go deliver(p.DB, confirmationMail, l.listID, l.email, func() error {
			return p.Mailer.SendConfirm(l.provider, l.email, l.senderName, l.senderEmail, confirmURL, l.listName)
		})
	}
	render(w, newLinkSentPage(l.listName, l.email))
}

// unsubscribeRequest gathers the fields of a POST from the query string and
// whatever kind of body came with it.
type unsubscribeRequest struct {
	fields         url.Values
	json, oneClick bool
}

func readUnsubscribe(w http.ResponseWriter, r *http.Request) (unsubscribeRequest, error) {
	req := unsubscribeRequest{fields: r.URL.Query()}
	if r.Method != "POST" {
		return req, nil
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<20))
	if err != nil {
		return req, err
	}
	kind, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	// Sniffed too: curl -d and sendBeacon send JSON under other content types.
	if kind == "application/json" || bytes.HasPrefix(bytes.TrimSpace(body), []byte("{")) {
		req.json = true
		var in struct {
			ListKey *string `json:"list_key"`
			Email   *string `json:"email"`
			Sig     *string `json:"sig"`
		}
		if err := json.Unmarshal(body, &in); err != nil {
			return req, err
		}
		for name, v := range map[string]*string{"list_key": in.ListKey, "email": in.Email, "sig": in.Sig} {
			if v != nil {
				req.fields.Set(name, *v)
			}
		}
		return req, nil
	}
	var form url.Values
	if kind == "multipart/form-data" {
		r.Body = io.NopCloser(bytes.NewReader(body))
		if err := r.ParseMultipartForm(1 << 20); err != nil {
			return req, err
		}
		form = r.PostForm
	} else if form, err = url.ParseQuery(string(body)); err != nil {
		return req, err
	}
	for name, v := range form {
		req.fields[name] = v
	}
	req.oneClick = form.Get("List-Unsubscribe") == "One-Click"
	return req, nil
}

// unsubscribe changes nothing on GET, for the same reason as confirm. A link
// is good if it carries our signature, or if it is unsigned and the contact is
// old enough to have been sent one like that.
func (p *Public) unsubscribe(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" && r.Method != "HEAD" && r.Method != "POST" {
		writeJSON(w, 405, map[string]string{"error": "method not allowed"})
		return
	}
	req, err := readUnsubscribe(w, r)
	if err != nil {
		if req.json {
			writeJSON(w, 400, map[string]string{"error": "invalid json"})
		} else {
			writeJSON(w, 400, map[string]string{"error": "invalid request"})
		}
		return
	}
	// JSON and one-click callers want a status, not a page or a redirect.
	machine := req.json || req.oneClick
	fail := func() {
		if machine {
			writeJSON(w, 500, map[string]string{"error": "db error"})
		} else {
			render(w, errorPage)
		}
	}
	refuse := func() {
		if machine {
			writeJSON(w, 403, map[string]string{"error": "a private unsubscribe link is required"})
		} else {
			render(w, refusedLinkPage)
		}
	}

	listID := req.fields.Get("list_key")
	email := strings.ToLower(strings.TrimSpace(req.fields.Get("email")))
	sig, signed := req.fields.Get("sig"), req.fields.Has("sig")
	if listID == "" || email == "" || (machine && !signed) {
		refuse()
		return
	}
	if signed {
		secret, err := linkSecret(p.DB)
		if err != nil {
			log.Printf("unsubscribe: link secret: %v", err)
			fail()
			return
		}
		if !hmac.Equal([]byte(sig), []byte(unsubscribeSig(secret, listID, email))) {
			refuse()
			return
		}
	}
	var listName, status string
	var confirmedBefore, predatesSigning bool
	if err := p.DB.QueryRow(`SELECT name FROM lists WHERE id = ?`, listID).Scan(&listName); err != nil && err != sql.ErrNoRows {
		log.Printf("unsubscribe: list %q: %v", listID, err)
		fail()
		return
	}
	err = p.DB.QueryRow(`SELECT status, confirmed_at IS NOT NULL,
			COALESCE(datetime(created_at) < (SELECT value FROM settings WHERE key = 'signed_links_since'), 0)
		FROM contacts WHERE list_id = ? AND email = ?`, listID, email).
		Scan(&status, &confirmedBefore, &predatesSigning)
	if err != nil && err != sql.ErrNoRows {
		log.Printf("unsubscribe: contact on list %q: %v", listID, err)
		fail()
		return
	}
	found := err == nil
	if !signed && !predatesSigning {
		refuse()
		return
	}
	fields := map[string]string{"list_key": listID, "email": email}
	query := url.Values{"list_key": {listID}, "email": {email}}
	if signed {
		fields["sig"] = sig
		query.Set("sig", sig)
	}

	if r.Method != "POST" {
		switch {
		case found && status != "unsubscribed":
			render(w, unsubscribePage(listName, email, fields))
		case signed && found && confirmedBefore:
			fields["undo"] = "1"
			render(w, unsubscribedPage(listName, email, fields))
		default:
			render(w, unsubscribedPage(listName, email, nil))
		}
		return
	}
	back := "unsubscribe?" + query.Encode()

	if !machine && req.fields.Get("undo") != "" {
		if !signed {
			refuse()
			return
		}
		if _, err := p.DB.Exec(`UPDATE contacts SET status = 'confirmed', unsubscribed_at = NULL
			WHERE list_id = ? AND email = ? AND status = 'unsubscribed' AND confirmed_at IS NOT NULL`, listID, email); err != nil {
			log.Printf("resubscribe %q on list %s: %v", email, listID, err)
			fail()
			return
		}
		if confirmedBefore && status != "pending" {
			render(w, resubscribedPage(listName, email))
			return
		}
		seeOther(w, back)
		return
	}

	// Only the first time, so a repeat doesn't move unsubscribed_at.
	if _, err := p.DB.Exec(`UPDATE contacts SET status = 'unsubscribed', unsubscribed_at = CURRENT_TIMESTAMP
		WHERE list_id = ? AND email = ? AND status != 'unsubscribed'`, listID, email); err != nil {
		log.Printf("unsubscribe %q on list %s: %v", email, listID, err)
		fail()
		return
	}
	if machine {
		writeJSON(w, 200, map[string]string{"status": "unsubscribed"})
		return
	}
	seeOther(w, back)
}
