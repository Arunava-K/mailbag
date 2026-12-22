package handlers

import (
	"bytes"
	"database/sql"
	"encoding/csv"
	"encoding/json"
	"errors"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/mail"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"mailbag/internal/config"
	"mailbag/internal/db"
	"mailbag/internal/mailer"
	"mailbag/internal/smtptest"
)

// testEnv is the full route table on an in-memory SQLite database, sending
// through a fake SMTP server.
type testEnv struct {
	s      *httptest.Server
	d      *sql.DB
	smtp   *smtptest.Server
	mailer *mailer.Mailer
}

func newEnv(t *testing.T, change ...func(*config.Config)) testEnv {
	t.Helper()
	d, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	d.SetMaxOpenConns(1) // :memory: is per-connection; keep a single database
	if err := db.EnsureSchema(d); err != nil {
		t.Fatalf("schema: %v", err)
	}
	fake := smtptest.Start(t)
	cfg := config.Config{BaseURL: "http://api.test", SMTPHost: fake.Host, SMTPPort: fake.Port, SMTPFrom: "hello@test.dev"}
	for _, f := range change {
		f(&cfg)
	}
	m := mailer.New(cfg)
	p := NewPublic(d, m, cfg)
	a := NewAdmin(d, m, cfg.BaseURL, "sekrit", "")
	mux := http.NewServeMux()
	p.Routes(mux)
	a.Routes(mux)
	s := httptest.NewServer(mux)
	t.Cleanup(s.Close)
	return testEnv{s, d, fake, m}
}

func testServer(t *testing.T) (*httptest.Server, *sql.DB) {
	t.Helper()
	e := newEnv(t)
	return e.s, e.d
}

func createList(t *testing.T, d *sql.DB, id, listType string) {
	t.Helper()
	if _, err := d.Exec(`INSERT INTO lists(id, name, type, sender_name, sender_email, provider)
		VALUES(?, 'Test List', ?, 'Tester', 'hello@test.dev', 'smtp')`, id, listType); err != nil {
		t.Fatalf("create list: %v", err)
	}
}

func postJSON(t *testing.T, s *httptest.Server, path, body string) (int, string) {
	t.Helper()
	resp, err := s.Client().Post(s.URL+path, "application/json", strings.NewReader(body))
	if err != nil {
		t.Fatalf("POST %s: %v", path, err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, string(b)
}

func contactStatus(t *testing.T, d *sql.DB, listID, email string) string {
	t.Helper()
	var status string
	if err := d.QueryRow(`SELECT status FROM contacts WHERE list_id=? AND email=?`, listID, email).Scan(&status); err != nil {
		t.Fatalf("contact status: %v", err)
	}
	return status
}

func TestUnsubscribeURLCarriesParams(t *testing.T) {
	secret := []byte("s")
	got := unsubscribeURL("http://api.test/", secret, "pk_abc", "user@example.com")
	want := "http://api.test/v1/unsubscribe?list_key=pk_abc&email=user%40example.com&sig=" +
		unsubscribeSig(secret, "pk_abc", "User@Example.com")
	if got != want {
		t.Fatalf("unsubscribeURL = %q, want %q", got, want)
	}
}

// Regression: the welcome email's opt-out link used to point at a bare
// /v1/unsubscribe. The link actually sent must lead to a working button, and
// its List-Unsubscribe header to a working one-click POST.
func TestUnsubscribeLinkFromWelcomeMail(t *testing.T) {
	e := newEnv(t)
	createList(t, e.d, "pk_nl", "newsletter")
	subscribe(t, e, "pk_nl", "user@example.com")
	postForm(t, e.s, "/v1/confirm", url.Values{"token": {tokenFor(t, e.d, "user@example.com")}})

	welcome := waitMail(t, e, 2)[1]
	msg, err := mail.ReadMessage(strings.NewReader(welcome.Data))
	if err != nil {
		t.Fatalf("parse welcome: %v", err)
	}
	link := strings.Trim(strings.ReplaceAll(msg.Header.Get("List-Unsubscribe"), " ", ""), "<>")
	u, err := url.Parse(link)
	if err != nil || u.Query().Get("sig") == "" {
		t.Fatalf("List-Unsubscribe = %q", link)
	}
	if got := msg.Header.Get("List-Unsubscribe-Post"); got != "List-Unsubscribe=One-Click" {
		t.Fatalf("List-Unsubscribe-Post = %q", got)
	}
	code, page, _ := do(t, e.s, "GET", u.RequestURI(), "", "")
	if code != 200 || !strings.Contains(page, "Unsubscribe?") || !strings.Contains(page, u.Query().Get("sig")) {
		t.Fatalf("unsubscribe link = %d %s", code, page)
	}
	if got := contactStatus(t, e.d, "pk_nl", "user@example.com"); got != "confirmed" {
		t.Fatalf("status after GET = %q, want confirmed", got)
	}
	code, _, _ = do(t, e.s, "POST", u.RequestURI(), "application/x-www-form-urlencoded", "List-Unsubscribe=One-Click")
	if code != 200 {
		t.Fatalf("one-click = %d", code)
	}
	if got := contactStatus(t, e.d, "pk_nl", "user@example.com"); got != "unsubscribed" {
		t.Fatalf("status after one-click = %q", got)
	}
}

func TestSubscribeValidatesInput(t *testing.T) {
	s, d := testServer(t)
	createList(t, d, "pk_nl", "newsletter")

	cases := []struct {
		name, body string
		wantCode   int
		wantErr    string
	}{
		{"invalid email", `{"list_key":"pk_nl","email":"not-an-email"}`, 400, "invalid email"},
		{"missing list", `{"list_key":"","email":"a@b.co"}`, 400, "list_key required"},
		{"unknown list", `{"list_key":"pk_nope","email":"a@b.co"}`, 404, "unknown list"},
		{"bad json", `{`, 400, "invalid json"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			code, body := postJSON(t, s, "/v1/subscribe", tc.body)
			if code != tc.wantCode || !strings.Contains(body, tc.wantErr) {
				t.Fatalf("got %d %s, want %d containing %q", code, body, tc.wantCode, tc.wantErr)
			}
		})
	}
}

// Bots that fill the honeypot get a fake success; no contact is written.
func TestSubscribeHoneypot(t *testing.T) {
	s, d := testServer(t)
	createList(t, d, "pk_nl", "newsletter")

	code, body := postJSON(t, s, "/v1/subscribe", `{"list_key":"pk_nl","email":"bot@spam.co","website":"http://spam.co"}`)
	if code != 200 || !strings.Contains(body, `"pending"`) {
		t.Fatalf("honeypot = %d %s, want fake pending success", code, body)
	}
	var n int
	_ = d.QueryRow(`SELECT COUNT(*) FROM contacts`).Scan(&n)
	if n != 0 {
		t.Fatalf("honeypot wrote a contact (%d rows)", n)
	}
}

func TestSubscribeWaitlistPosition(t *testing.T) {
	s, d := testServer(t)
	createList(t, d, "pk_wl", "waitlist")

	for _, email := range []string{"one@x.co", "two@x.co", "three@x.co"} {
		code, body := postJSON(t, s, "/v1/subscribe", `{"list_key":"pk_wl","email":"`+email+`"}`)
		if code != 200 {
			t.Fatalf("subscribe %s = %d %s", email, code, body)
		}
		var resp struct {
			Status   string `json:"status"`
			Position int    `json:"position"`
		}
		if err := json.Unmarshal([]byte(body), &resp); err != nil {
			t.Fatalf("decode: %v", err)
		}
		if resp.Position < 1 || resp.Position > 3 {
			t.Fatalf("%s position = %d, want 1..3", email, resp.Position)
		}
	}
	// Newsletter lists never report a position.
	createList(t, d, "pk_nl2", "newsletter")
	_, body := postJSON(t, s, "/v1/subscribe", `{"list_key":"pk_nl2","email":"a@x.co"}`)
	if strings.Contains(body, `"position"`) {
		t.Fatalf("newsletter response reports position: %s", body)
	}
}

func TestConfirmFlow(t *testing.T) {
	s, d := testServer(t)
	createList(t, d, "pk_nl", "newsletter")
	postJSON(t, s, "/v1/subscribe", `{"list_key":"pk_nl","email":"user@example.com"}`)

	var token string
	if err := d.QueryRow(`SELECT token FROM tokens WHERE email='user@example.com'`).Scan(&token); err != nil {
		t.Fatalf("token: %v", err)
	}

	code, page, _ := do(t, s, "GET", "/v1/confirm?token="+token, "", "")
	if code != 200 || !strings.Contains(page, "Confirm your subscription") {
		t.Fatalf("confirm page = %d %s", code, page)
	}
	if got := contactStatus(t, d, "pk_nl", "user@example.com"); got != "pending" {
		t.Fatalf("status after GET = %q", got)
	}
	code, _, loc := postForm(t, s, "/v1/confirm", url.Values{"token": {token}})
	if code != 303 || loc != "confirm?token="+token {
		t.Fatalf("confirm = %d %q", code, loc)
	}
	if got := contactStatus(t, d, "pk_nl", "user@example.com"); got != "confirmed" {
		t.Fatalf("status after confirm = %q", got)
	}

	// Single use, but the link still explains itself.
	code, page, _ = do(t, s, "GET", "/v1/confirm?token="+token, "", "")
	if code != 200 || !strings.Contains(page, "You&#39;re confirmed") {
		t.Fatalf("used link = %d %s", code, page)
	}
}

func TestClientIP(t *testing.T) {
	makeReq := func(remote, cf string, xff ...string) *http.Request {
		r := httptest.NewRequest("POST", "/v1/subscribe", nil)
		r.RemoteAddr = remote
		if cf != "" {
			r.Header.Set("CF-Connecting-IP", cf)
		}
		if len(xff) > 0 {
			r.Header.Set("X-Forwarded-For", strings.Join(xff, ", "))
		}
		return r
	}

	cases := []struct {
		name string
		r    *http.Request
		want string
	}{
		// Spoofed leftmost entry must be ignored: Traefik appends the real
		// client, so the rightmost hop names the actual peer.
		{"spoofed leftmost xff", makeReq("10.0.0.9:443", "", "6.6.6.6", "1.2.3.4"), "1.2.3.4"},
		{"multi-hop chain", makeReq("10.0.0.9:443", "", "6.6.6.6", "7.7.7.7", "1.2.3.4"), "1.2.3.4"},
		{"cloudflare wins", makeReq("10.0.0.9:443", "9.9.9.9", "6.6.6.6", "8.8.8.8"), "9.9.9.9"},
		{"direct connection", makeReq("1.2.3.4:5678", "", ""), "1.2.3.4"},
		{"xff without port in remote", makeReq("1.2.3.4", "", "5.5.5.5"), "5.5.5.5"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := clientIP(tc.r); got != tc.want {
				t.Fatalf("clientIP = %q, want %q", got, tc.want)
			}
		})
	}
}

// The limiter buckets per client IP: a spoofed XFF can no longer mint
// unlimited buckets, so bursts from one source are capped.
func TestRateLimitPerClient(t *testing.T) {
	s, d := testServer(t)
	createList(t, d, "pk_nl", "newsletter")

	seen429 := false
	for i := 0; i < 25; i++ {
		req, _ := http.NewRequest("POST", s.URL+"/v1/subscribe", strings.NewReader(`{"list_key":"pk_nl","email":"u`+string(rune('a'+i))+`@x.co"}`))
		req.Header.Set("Content-Type", "application/json")
		// Spoofed leftmost entry changes every request; rightmost (Traefik's
		// view) stays the real test client.
		req.Header.Set("X-Forwarded-For", "6.6.6."+string(rune('0'+i))+", 203.0.113.7")
		resp, err := s.Client().Do(req)
		if err != nil {
			t.Fatalf("attempt %d: %v", i, err)
		}
		resp.Body.Close()
		if resp.StatusCode == 429 {
			seen429 = true
			break
		}
	}
	if !seen429 {
		t.Fatal("25 spoofed-XFF requests never hit the rate limit")
	}
}

func TestAdminAuthRequired(t *testing.T) {
	s, _ := testServer(t)

	resp, err := s.Client().Get(s.URL + "/admin/lists")
	if err != nil {
		t.Fatalf("get lists: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != 401 {
		t.Fatalf("no key = %d, want 401", resp.StatusCode)
	}

	req, _ := http.NewRequest("GET", s.URL+"/admin/lists", nil)
	req.Header.Set("Authorization", "Bearer wrong")
	resp2, err := s.Client().Do(req)
	if err != nil {
		t.Fatalf("bad key: %v", err)
	}
	resp2.Body.Close()
	if resp2.StatusCode != 401 {
		t.Fatalf("bad key = %d, want 401", resp2.StatusCode)
	}
}

func adminReq(t *testing.T, s *httptest.Server, method, path, body string) (int, string) {
	t.Helper()
	req, err := http.NewRequest(method, s.URL+path, strings.NewReader(body))
	if err != nil {
		t.Fatalf("%s %s: %v", method, path, err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer sekrit")
	resp, err := s.Client().Do(req)
	if err != nil {
		t.Fatalf("%s %s: %v", method, path, err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, string(b)
}

func TestContactMutations(t *testing.T) {
	s, d := testServer(t)
	createList(t, d, "pk_nl", "newsletter")
	postJSON(t, s, "/v1/subscribe", `{"list_key":"pk_nl","email":"stuck@example.com"}`)

	// Manual confirm: pending → confirmed, pending tokens cleaned up.
	code, body := adminReq(t, s, "POST", "/admin/contacts/confirm", `{"list_key":"pk_nl","email":"stuck@example.com"}`)
	if code != 200 || !strings.Contains(body, `"confirmed"`) {
		t.Fatalf("confirm = %d %s", code, body)
	}
	if got := contactStatus(t, d, "pk_nl", "stuck@example.com"); got != "confirmed" {
		t.Fatalf("status after manual confirm = %q", got)
	}
	var tokens int
	_ = d.QueryRow(`SELECT COUNT(*) FROM tokens WHERE email='stuck@example.com' AND used_at IS NULL`).Scan(&tokens)
	if tokens != 0 {
		t.Fatalf("manual confirm left %d usable tokens", tokens)
	}
	code, page, _ := do(t, s, "GET", "/v1/confirm?token="+tokenFor(t, d, "stuck@example.com"), "", "")
	if code != 200 || !strings.Contains(page, "You&#39;re confirmed") {
		t.Fatalf("link after manual confirm = %d %s", code, page)
	}

	// Confirm is 404 for a contact that does not exist.
	code, _ = adminReq(t, s, "POST", "/admin/contacts/confirm", `{"list_key":"pk_nl","email":"ghost@example.com"}`)
	if code != 404 {
		t.Fatalf("confirm unknown = %d, want 404", code)
	}

	// Resend: pending contact gets a fresh token; confirmed contact is rejected.
	postJSON(t, s, "/v1/subscribe", `{"list_key":"pk_nl","email":"waiting@example.com"}`)
	code, body = adminReq(t, s, "POST", "/admin/contacts/resend", `{"list_key":"pk_nl","email":"waiting@example.com"}`)
	if code != 200 || !strings.Contains(body, `"sent"`) {
		t.Fatalf("resend = %d %s", code, body)
	}
	_ = d.QueryRow(`SELECT COUNT(*) FROM tokens WHERE email='waiting@example.com'`).Scan(&tokens)
	if tokens != 2 { // original subscribe + resend
		t.Fatalf("resend tokens = %d, want 2", tokens)
	}
	code, _ = adminReq(t, s, "POST", "/admin/contacts/resend", `{"list_key":"pk_nl","email":"stuck@example.com"}`)
	if code != 400 {
		t.Fatalf("resend confirmed = %d, want 400", code)
	}

	// Delete: contact and tokens gone.
	code, body = adminReq(t, s, "DELETE", "/admin/contacts?list_key=pk_nl&email=waiting@example.com", "")
	if code != 200 || !strings.Contains(body, `"deleted"`) {
		t.Fatalf("delete = %d %s", code, body)
	}
	var n int
	_ = d.QueryRow(`SELECT COUNT(*) FROM contacts WHERE email='waiting@example.com'`).Scan(&n)
	if n != 0 {
		t.Fatal("delete left the contact behind")
	}
	_ = d.QueryRow(`SELECT COUNT(*) FROM tokens WHERE email='waiting@example.com'`).Scan(&tokens)
	if tokens != 0 {
		t.Fatal("delete left tokens behind")
	}

	// Mutations require the key.
	req, _ := http.NewRequest("DELETE", s.URL+"/admin/contacts?list_key=pk_nl&email=x@y.co", nil)
	resp, err := s.Client().Do(req)
	if err != nil {
		t.Fatalf("unauth delete: %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != 401 {
		t.Fatalf("unauth delete = %d, want 401", resp.StatusCode)
	}
}

// Metadata collected at subscribe time must come back out.
func TestMetadataRoundtrip(t *testing.T) {
	s, d := testServer(t)
	createList(t, d, "pk_nl", "newsletter")
	meta := `{"source":"/pricing","plan":"pro"}`
	code, body := postJSON(t, s, "/v1/subscribe", `{"list_key":"pk_nl","email":"meta@x.co","metadata":`+strconv.Quote(meta)+`}`)
	if code != 200 {
		t.Fatalf("subscribe = %d %s", code, body)
	}

	code2, respBody := adminReq(t, s, "GET", "/admin/contacts?list_key=pk_nl", "")
	if code2 != 200 {
		t.Fatalf("contacts = %d %s", code2, respBody)
	}
	var out struct {
		Contacts []struct {
			Email    string `json:"email"`
			Metadata string `json:"metadata"`
		} `json:"contacts"`
	}
	if err := json.Unmarshal([]byte(respBody), &out); err != nil {
		t.Fatalf("decode contacts: %v", err)
	}
	if len(out.Contacts) != 1 || out.Contacts[0].Metadata != meta {
		t.Fatalf("metadata roundtrip = %+v, want %q", out.Contacts, meta)
	}
}

func TestExportCSVQuotesFields(t *testing.T) {
	s, d := testServer(t)
	createList(t, d, "pk_nl", "newsletter")
	// Metadata with a comma, a quote, and a newline must not break columns.
	tricky := `{"a":"x,y","b":"say \"hi\""}`
	postJSON(t, s, "/v1/subscribe", `{"list_key":"pk_nl","email":"tricky@x.co","metadata":`+strconv.Quote(tricky)+`}`)

	code, body := adminReq(t, s, "GET", "/admin/export?list_key=pk_nl", "")
	if code != 200 {
		t.Fatalf("export = %d", code)
	}
	lines := strings.Split(strings.TrimRight(body, "\n"), "\n")
	if len(lines) != 2 {
		t.Fatalf("export rows = %d, want 2 (header + 1 contact)", len(lines))
	}
	row := lines[1]
	// The honest check: a real CSV parser must see exactly 5 fields.
	fields, err := csv.NewReader(strings.NewReader(row)).Read()
	if err != nil {
		t.Fatalf("row is not parseable CSV: %v — %s", err, row)
	}
	if len(fields) != 5 {
		t.Fatalf("row parses into %d fields, want 5: %q", len(fields), fields)
	}
	if fields[0] != "tricky@x.co" || fields[2] != tricky {
		t.Fatalf("roundtrip mismatch: %q", fields)
	}
}

func TestPurgeExpiredTokens(t *testing.T) {
	_, d := testServer(t)
	createList(t, d, "pk_nl", "newsletter")

	ins := func(token, when string) {
		t.Helper()
		if _, err := d.Exec(`INSERT INTO tokens(token, list_id, email, expires_at) VALUES(?, 'pk_nl', 'x@y.co', ?)`, token, when); err != nil {
			t.Fatalf("insert token: %v", err)
		}
	}
	ins("fresh", time.Now().Add(time.Hour).UTC().Format("2006-01-02 15:04:05"))
	ins("recent", time.Now().Add(-29*24*time.Hour).UTC().Format("2006-01-02 15:04:05"))
	ins("stale", time.Now().Add(-31*24*time.Hour).UTC().Format("2006-01-02 15:04:05"))

	db.PurgeOldTokens(d)

	var n int
	if err := d.QueryRow(`SELECT COUNT(*) FROM tokens`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 2 {
		t.Fatalf("tokens after purge = %d, want 2", n)
	}
	if err := d.QueryRow(`SELECT COUNT(*) FROM tokens WHERE token = 'stale'`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("purge kept the month-old token (%d, %v)", n, err)
	}
}

// Ten bad keys from one IP lock out /admin/* for the window — even the
// correct key is refused, so an attacker can't keep guessing.
func TestAdminBruteForceLockout(t *testing.T) {
	s, _ := testServer(t)

	for i := 0; i < adminFailLimit; i++ {
		req, _ := http.NewRequest("GET", s.URL+"/admin/lists", nil)
		req.Header.Set("Authorization", "Bearer wrong-key-"+string(rune('a'+i)))
		resp, err := s.Client().Do(req)
		if err != nil {
			t.Fatalf("attempt %d: %v", i, err)
		}
		resp.Body.Close()
		if resp.StatusCode != 401 {
			t.Fatalf("attempt %d = %d, want 401", i, resp.StatusCode)
		}
	}
	code, _ := adminReq(t, s, "GET", "/admin/lists", "")
	if code != 429 {
		t.Fatalf("correct key after lockout = %d, want 429", code)
	}
}

func TestListCountsIncludeUnsubscribed(t *testing.T) {
	s, d := testServer(t)
	createList(t, d, "pk_nl", "newsletter")

	// two signups; confirm one, unsubscribe the other
	postJSON(t, s, "/v1/subscribe", `{"list_key":"pk_nl","email":"keep@x.co"}`)
	postJSON(t, s, "/v1/subscribe", `{"list_key":"pk_nl","email":"gone@x.co"}`)
	var token string
	if err := d.QueryRow(`SELECT token FROM tokens WHERE email='keep@x.co'`).Scan(&token); err != nil {
		t.Fatal(err)
	}
	postForm(t, s, "/v1/confirm", url.Values{"token": {token}})
	code, _ := unsubscribeJSON(t, s, d, "pk_nl", "gone@x.co")
	if code != 200 {
		t.Fatalf("unsubscribe = %d", code)
	}

	code, body := adminReq(t, s, "GET", "/admin/lists", "")
	if code != 200 {
		t.Fatalf("lists = %d", code)
	}
	var lists []struct {
		Confirmed    int `json:"confirmed"`
		Pending      int `json:"pending"`
		Unsubscribed int `json:"unsubscribed"`
	}
	if err := json.Unmarshal([]byte(body), &lists); err != nil || len(lists) != 1 {
		t.Fatalf("lists decode: %v %s", err, body)
	}
	got := lists[0]
	if got.Confirmed != 1 || got.Pending != 0 || got.Unsubscribed != 1 {
		t.Fatalf("counts = confirmed:%d pending:%d unsubscribed:%d, want 1/0/1", got.Confirmed, got.Pending, got.Unsubscribed)
	}
}

func TestConfirmRedirect(t *testing.T) {
	s, d := testServer(t)
	if _, err := d.Exec(`INSERT INTO lists(id, name, type, sender_name, sender_email, provider, confirm_redirect)
		VALUES('pk_red', 'Red List', 'newsletter', 'T', 't@x.co', 'smtp', 'https://example.com/thanks')`); err != nil {
		t.Fatal(err)
	}
	postJSON(t, s, "/v1/subscribe", `{"list_key":"pk_red","email":"r@x.co"}`)
	var token string
	if err := d.QueryRow(`SELECT token FROM tokens WHERE email='r@x.co'`).Scan(&token); err != nil {
		t.Fatal(err)
	}

	code, _, loc := postForm(t, s, "/v1/confirm", url.Values{"token": {token}})
	if code != 303 || loc != "https://example.com/thanks" {
		t.Fatalf("confirm redirect = %d %q", code, loc)
	}
	// The second half of a double click lands in the same place.
	code, _, loc = postForm(t, s, "/v1/confirm", url.Values{"token": {token}})
	if code != 303 || loc != "https://example.com/thanks" {
		t.Fatalf("double click = %d %q", code, loc)
	}
	// Coming back to the link later does not.
	if _, err := d.Exec(`UPDATE tokens SET used_at = datetime('now', '-1 hour')`); err != nil {
		t.Fatal(err)
	}
	code, _, loc = postForm(t, s, "/v1/confirm", url.Values{"token": {token}})
	if code != 303 || loc != "confirm?token="+token {
		t.Fatalf("old used link = %d %q", code, loc)
	}
}

func TestConfirmExpiredToken(t *testing.T) {
	s, d := testServer(t)
	createList(t, d, "pk_nl", "newsletter")
	seedContact(t, d, "pk_nl", "old@x.co", "pending", time.Now().Add(-72*time.Hour), "", "")
	if _, err := d.Exec(`INSERT INTO tokens(token, list_id, email, expires_at)
		VALUES('deadbeef', 'pk_nl', 'old@x.co', datetime('now', '-1 day'))`); err != nil {
		t.Fatal(err)
	}
	code, page, _ := do(t, s, "GET", "/v1/confirm?token=deadbeef", "", "")
	if code != 410 || !strings.Contains(page, "This link has expired") || !strings.Contains(page, "old@x.co") {
		t.Fatalf("expired token = %d %s", code, page)
	}
	code, _, loc := postForm(t, s, "/v1/confirm", url.Values{"token": {"deadbeef"}})
	if code != 303 || loc != "confirm?token=deadbeef" || contactStatus(t, d, "pk_nl", "old@x.co") != "pending" {
		t.Fatalf("POST expired = %d %q", code, loc)
	}
}

func TestResubscribeConfirmedIsNoop(t *testing.T) {
	s, d := testServer(t)
	createList(t, d, "pk_nl", "newsletter")
	postJSON(t, s, "/v1/subscribe", `{"list_key":"pk_nl","email":"happy@x.co"}`)
	adminReq(t, s, "POST", "/admin/contacts/confirm", `{"list_key":"pk_nl","email":"happy@x.co"}`)

	code, body := postJSON(t, s, "/v1/subscribe", `{"list_key":"pk_nl","email":"happy@x.co"}`)
	if code != 200 || !strings.Contains(body, "already subscribed") {
		t.Fatalf("resubscribe = %d %s", code, body)
	}
	var tokens int
	_ = d.QueryRow(`SELECT COUNT(*) FROM tokens WHERE email='happy@x.co' AND used_at IS NULL`).Scan(&tokens)
	if tokens != 0 {
		t.Fatalf("resubscribe of confirmed contact minted %d tokens", tokens)
	}
}

func TestListCRUD(t *testing.T) {
	s, d := testServer(t)

	code, body := adminReq(t, s, "POST", "/admin/lists",
		`{"name":"CRUD List","type":"waitlist","sender_name":"T","sender_email":"t@x.co","provider":"plunk","welcome_subject":"Hi","welcome_body":"<p>hi</p>","confirm_redirect":"https://x.co/t"}`)
	if code != 201 || !strings.Contains(body, `"list_key":"pk_`) {
		t.Fatalf("create = %d %s", code, body)
	}
	var created struct {
		ListKey string `json:"list_key"`
	}
	if err := json.Unmarshal([]byte(body), &created); err != nil {
		t.Fatal(err)
	}

	code, body = adminReq(t, s, "PATCH", "/admin/lists?list_key="+created.ListKey, `{"name":"Renamed","type":"newsletter","sender_name":"T","sender_email":"t2@x.co","provider":"smtp"}`)
	if code != 200 {
		t.Fatalf("update = %d %s", code, body)
	}
	var name, listType, sender string
	if err := d.QueryRow(`SELECT name, type, sender_email FROM lists WHERE id=?`, created.ListKey).Scan(&name, &listType, &sender); err != nil {
		t.Fatal(err)
	}
	if name != "Renamed" || listType != "newsletter" || sender != "t2@x.co" {
		t.Fatalf("update persisted wrong values: %q %q %q", name, listType, sender)
	}

	code, _ = adminReq(t, s, "DELETE", "/admin/lists?list_key="+created.ListKey, "")
	if code != 200 {
		t.Fatalf("delete = %d", code)
	}
	var n int
	_ = d.QueryRow(`SELECT COUNT(*) FROM lists`).Scan(&n)
	if n != 0 {
		t.Fatalf("delete left %d lists", n)
	}
	code, _ = adminReq(t, s, "DELETE", "/admin/lists?list_key="+created.ListKey, "")
	if code != 404 {
		t.Fatalf("re-delete = %d, want 404", code)
	}
}

func TestStats(t *testing.T) {
	s, d := testServer(t)
	createList(t, d, "pk_nl", "newsletter")
	postJSON(t, s, "/v1/subscribe", `{"list_key":"pk_nl","email":"s@x.co"}`)

	code, body := adminReq(t, s, "GET", "/admin/stats", "")
	if code != 200 {
		t.Fatalf("stats = %d", code)
	}
	var stats struct {
		Lists     int `json:"lists"`
		Confirmed int `json:"confirmed"`
		Pending   int `json:"pending"`
		ByDay     []struct {
			Day   string `json:"day"`
			Count int    `json:"count"`
		} `json:"by_day"`
	}
	if err := json.Unmarshal([]byte(body), &stats); err != nil {
		t.Fatalf("decode stats: %v", err)
	}
	if stats.Lists != 1 || stats.Pending != 1 || stats.Confirmed != 0 {
		t.Fatalf("stats = %+v", stats)
	}
	if stats.ByDay == nil {
		t.Fatal("by_day must serialize as [] not null")
	}
}

// Deploy verification: build identity must be readable without an admin key,
// and /health must name the same build so uptime checks can spot a stale deploy.
func TestVersionEndpointIsPublic(t *testing.T) {
	s, _ := testServer(t)

	resp, err := s.Client().Get(s.URL + "/version")
	if err != nil {
		t.Fatalf("GET /version: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("GET /version = %d", resp.StatusCode)
	}
	// The dashboard reads this cross-origin in production.
	if got := resp.Header.Get("Access-Control-Allow-Origin"); got != "*" {
		t.Fatalf("Access-Control-Allow-Origin = %q, want *", got)
	}
	var info struct {
		Version   string `json:"version"`
		Commit    string `json:"commit"`
		BuildTime string `json:"build_time"`
		Go        string `json:"go"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&info); err != nil {
		t.Fatalf("decode /version: %v", err)
	}
	if info.Version == "" || info.Commit == "" || info.BuildTime == "" || info.Go == "" {
		t.Fatalf("incomplete build info: %+v", info)
	}

	hresp, err := s.Client().Get(s.URL + "/health")
	if err != nil {
		t.Fatalf("GET /health: %v", err)
	}
	defer hresp.Body.Close()
	var health struct {
		Status  string `json:"status"`
		Version string `json:"version"`
		Commit  string `json:"commit"`
	}
	if err := json.NewDecoder(hresp.Body).Decode(&health); err != nil {
		t.Fatalf("decode /health: %v", err)
	}
	if health.Status != "ok" || health.Version != info.Version || health.Commit != info.Commit {
		t.Fatalf("/health = %+v, /version = %+v", health, info)
	}
}

func TestPublicCORSPreflight(t *testing.T) {
	s, _ := testServer(t)
	req, _ := http.NewRequest("OPTIONS", s.URL+"/v1/subscribe", nil)
	req.Header.Set("Origin", "https://anywhere.example")
	req.Header.Set("Access-Control-Request-Method", "POST")
	resp, err := s.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 204 || resp.Header.Get("Access-Control-Allow-Origin") != "*" {
		t.Fatalf("preflight = %d allow-origin=%q", resp.StatusCode, resp.Header.Get("Access-Control-Allow-Origin"))
	}
}

// ---- redesign API additions ----

const tsFmt = "2006-01-02 15:04:05"

// seedContact inserts a contact with explicit timestamps (SQLite format, UTC).
// Empty confirmedAt / unsubAt store NULL.
func seedContact(t *testing.T, d *sql.DB, listID, email, status string, created time.Time, confirmedAt, unsubAt string) {
	t.Helper()
	var c, u any
	if confirmedAt != "" {
		c = confirmedAt
	}
	if unsubAt != "" {
		u = unsubAt
	}
	if _, err := d.Exec(`INSERT INTO contacts(list_id, email, status, confirmed_at, unsubscribed_at, created_at)
		VALUES(?, ?, ?, ?, ?, ?)`, listID, email, status, c, u, created.UTC().Format(tsFmt)); err != nil {
		t.Fatalf("seed %s: %v", email, err)
	}
}

func getJSON(t *testing.T, s *httptest.Server, path string, v any) {
	t.Helper()
	code, body := adminReq(t, s, "GET", path, "")
	if code != 200 {
		t.Fatalf("GET %s = %d %s", path, code, body)
	}
	if err := json.Unmarshal([]byte(body), v); err != nil {
		t.Fatalf("decode %s: %v (%s)", path, err, body)
	}
}

func TestEnsureSchemaIdempotentAndColumn(t *testing.T) {
	d, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	d.SetMaxOpenConns(1)
	// Simulate a pre-migration database: contacts without unsubscribed_at.
	if _, err := d.Exec(`CREATE TABLE contacts (
		id INTEGER PRIMARY KEY AUTOINCREMENT, list_id TEXT NOT NULL, email TEXT NOT NULL,
		status TEXT NOT NULL DEFAULT 'pending', position INTEGER NOT NULL DEFAULT 0,
		metadata TEXT NOT NULL DEFAULT '{}', confirmed_at DATETIME,
		created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(list_id, email))`); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if err := db.EnsureSchema(d); err != nil {
			t.Fatalf("EnsureSchema run %d: %v", i+1, err)
		}
	}
	var n int
	if err := d.QueryRow(`SELECT COUNT(*) FROM pragma_table_info('contacts') WHERE name='unsubscribed_at'`).Scan(&n); err != nil || n != 1 {
		t.Fatalf("unsubscribed_at column count = %d, err %v", n, err)
	}
}

func TestUnsubscribeSetsTimestampAndResubscribeClears(t *testing.T) {
	s, d := testServer(t)
	createList(t, d, "pk_nl", "newsletter")
	postJSON(t, s, "/v1/subscribe", `{"list_key":"pk_nl","email":"u@x.co"}`)

	unsubAt := func() sql.NullString {
		var v sql.NullString
		if err := d.QueryRow(`SELECT unsubscribed_at FROM contacts WHERE email='u@x.co'`).Scan(&v); err != nil {
			t.Fatal(err)
		}
		return v
	}
	if unsubAt().Valid {
		t.Fatal("unsubscribed_at should start NULL")
	}
	unsubscribeJSON(t, s, d, "pk_nl", "u@x.co")
	if !unsubAt().Valid {
		t.Fatal("POST unsubscribe did not set unsubscribed_at")
	}
	postJSON(t, s, "/v1/subscribe", `{"list_key":"pk_nl","email":"u@x.co"}`)
	if unsubAt().Valid {
		t.Fatal("re-subscribe must clear unsubscribed_at")
	}
	postForm(t, s, "/v1/unsubscribe", signedFields(t, d, "pk_nl", "u@x.co"))
	if !unsubAt().Valid {
		t.Fatal("form unsubscribe did not set unsubscribed_at")
	}
}

func TestAdminListsNewFields(t *testing.T) {
	s, d := testServer(t)
	createList(t, d, "pk_a", "newsletter")
	createList(t, d, "pk_b", "newsletter")
	now := time.Now()
	seedContact(t, d, "pk_a", "old@x.co", "pending", now.Add(-72*time.Hour), "", "")
	seedContact(t, d, "pk_a", "new@x.co", "pending", now.Add(-1*time.Hour), "", "")
	seedContact(t, d, "pk_a", "oldc@x.co", "confirmed", now.Add(-72*time.Hour), now.Format(tsFmt), "")

	var lists []struct {
		Key          string `json:"list_key"`
		CreatedAt    string `json:"created_at"`
		StalePending int    `json:"stale_pending"`
		Pending      int    `json:"pending"`
	}
	getJSON(t, s, "/admin/lists", &lists)
	if len(lists) != 2 {
		t.Fatalf("lists = %+v", lists)
	}
	for _, l := range lists {
		if l.CreatedAt == "" {
			t.Fatalf("created_at missing: %+v", l)
		}
		want := 0
		if l.Key == "pk_a" {
			want = 1
		}
		if l.StalePending != want {
			t.Fatalf("%s stale_pending = %d, want %d", l.Key, l.StalePending, want)
		}
		if l.Key == "pk_a" && l.Pending != 2 {
			t.Fatalf("pending = %d, want 2", l.Pending)
		}
	}
}

func TestContactsAcrossListsAndPendingOlderThan(t *testing.T) {
	s, d := testServer(t)
	createList(t, d, "pk_a", "newsletter")
	if _, err := d.Exec(`INSERT INTO lists(id, name, type, sender_name, sender_email, provider)
		VALUES('pk_b', 'Second', 'newsletter', 'T', 'h@t.dev', 'smtp')`); err != nil {
		t.Fatal(err)
	}
	postJSON(t, s, "/v1/subscribe", `{"list_key":"pk_a","email":"a@x.co"}`)
	postJSON(t, s, "/v1/subscribe", `{"list_key":"pk_b","email":"b@x.co"}`)
	postJSON(t, s, "/v1/subscribe", `{"list_key":"pk_b","email":"c@x.co"}`)
	// Backdate b@ to 3 days ago, c@ to 10 hours ago; a@ stays fresh.
	d.Exec(`UPDATE contacts SET created_at = datetime('now', '-72 hours') WHERE email='b@x.co'`)
	d.Exec(`UPDATE contacts SET created_at = datetime('now', '-10 hours') WHERE email='c@x.co'`)

	type row struct {
		Email          string  `json:"email"`
		ListKey        string  `json:"list_key"`
		ListName       string  `json:"list_name"`
		UnsubscribedAt *string `json:"unsubscribed_at"`
	}
	var res struct {
		Total    int   `json:"total"`
		Contacts []row `json:"contacts"`
	}
	getJSON(t, s, "/admin/contacts", &res)
	if res.Total != 3 || len(res.Contacts) != 3 {
		t.Fatalf("cross-list = %+v", res)
	}
	if res.Contacts[0].Email != "c@x.co" { // id DESC
		t.Fatalf("order = %+v", res.Contacts)
	}
	for _, c := range res.Contacts {
		if c.ListKey == "" || c.ListName == "" {
			t.Fatalf("row lacks list info: %+v", c)
		}
		if c.ListKey == "pk_b" && c.ListName != "Second" {
			t.Fatalf("list_name = %q", c.ListName)
		}
	}
	// Existing list_key filter still works.
	getJSON(t, s, "/admin/contacts?list_key=pk_a", &res)
	if res.Total != 1 || res.Contacts[0].Email != "a@x.co" {
		t.Fatalf("list_key filter = %+v", res)
	}
	getJSON(t, s, "/admin/contacts?pending_older_than=48", &res)
	if res.Total != 1 || res.Contacts[0].Email != "b@x.co" {
		t.Fatalf("older than 48h = %+v", res)
	}
	getJSON(t, s, "/admin/contacts?pending_older_than=5", &res)
	if res.Total != 2 {
		t.Fatalf("older than 5h = %+v", res)
	}
	getJSON(t, s, "/admin/contacts?pending_older_than=5&list_key=pk_a", &res)
	if res.Total != 0 {
		t.Fatalf("older than 5h in pk_a = %+v", res)
	}
	// Non-pending contacts are excluded even when old.
	d.Exec(`UPDATE contacts SET status='confirmed' WHERE email='b@x.co'`)
	getJSON(t, s, "/admin/contacts?pending_older_than=48", &res)
	if res.Total != 0 {
		t.Fatalf("confirmed must not match pending_older_than: %+v", res)
	}
	if code, _ := adminReq(t, s, "GET", "/admin/contacts?pending_older_than=0", ""); code != 400 {
		t.Fatalf("pending_older_than=0 = %d, want 400", code)
	}
	if code, _ := adminReq(t, s, "GET", "/admin/contacts?pending_older_than=abc", ""); code != 400 {
		t.Fatalf("pending_older_than=abc = %d, want 400", code)
	}
}

type statsResp struct {
	Unsubscribed int `json:"unsubscribed"`
	StalePending int `json:"stale_pending"`
	Days         int `json:"days"`
	Series       []struct {
		Day          string `json:"day"`
		Confirmed    int    `json:"confirmed"`
		Pending      int    `json:"pending"`
		Unsubscribed int    `json:"unsubscribed"`
	} `json:"series"`
	Period struct {
		Signups, Confirmed, Unsubscribed int
	} `json:"period"`
	PrevPeriod struct {
		Signups, Confirmed, Unsubscribed int
	} `json:"prev_period"`
	ListSeries map[string][]int `json:"list_series"`
}

func TestStatsDaysClamping(t *testing.T) {
	s, d := testServer(t)
	createList(t, d, "pk_a", "newsletter")
	for q, want := range map[string]int{
		"": 14, "?days=7": 7, "?days=30": 30, "?days=90": 90, "?days=14": 14,
		"?days=1": 7, "?days=0": 7, "?days=-5": 7, "?days=10": 7, "?days=20": 14, "?days=25": 30,
		"?days=60": 30, "?days=61": 90, "?days=1000": 90, "?days=abc": 14,
	} {
		var st statsResp
		getJSON(t, s, "/admin/stats"+q, &st)
		if st.Days != want || len(st.Series) != want {
			t.Fatalf("stats%s: days=%d series=%d, want %d", q, st.Days, len(st.Series), want)
		}
	}
}

func TestStatsSeriesPeriodsAndListSeries(t *testing.T) {
	s, d := testServer(t)
	createList(t, d, "pk_a", "newsletter")
	createList(t, d, "pk_b", "newsletter")
	createList(t, d, "pk_empty", "newsletter")
	now := time.Now().UTC()
	day := func(n int) time.Time { return now.AddDate(0, 0, -n) }
	ts := func(tm time.Time) string { return tm.Format(tsFmt) }

	// Current 7-day window: today (0), 2 days ago, 6 days ago (first day).
	seedContact(t, d, "pk_a", "c0@x.co", "confirmed", day(0), ts(day(0)), "")
	seedContact(t, d, "pk_a", "p0@x.co", "pending", day(0), "", "")
	seedContact(t, d, "pk_b", "c2@x.co", "confirmed", day(2), ts(day(2)), "")
	seedContact(t, d, "pk_a", "u6@x.co", "unsubscribed", day(6), "", ts(day(1)))
	// Previous window (days 7..13).
	seedContact(t, d, "pk_a", "prevc@x.co", "confirmed", day(8), ts(day(8)), "")
	seedContact(t, d, "pk_a", "prevu@x.co", "unsubscribed", day(10), "", "")
	seedContact(t, d, "pk_a", "prevp@x.co", "pending", day(13), "", "")
	// Outside both windows.
	seedContact(t, d, "pk_a", "ancient@x.co", "confirmed", day(40), ts(day(40)), "")

	var st statsResp
	getJSON(t, s, "/admin/stats?days=7", &st)
	if st.Days != 7 || len(st.Series) != 7 {
		t.Fatalf("days/series = %d/%d", st.Days, len(st.Series))
	}
	// Oldest first, today last, consecutive days.
	if st.Series[6].Day != now.Format("2006-01-02") || st.Series[0].Day != day(6).Format("2006-01-02") {
		t.Fatalf("series days = %s .. %s", st.Series[0].Day, st.Series[6].Day)
	}
	if got := st.Series[6]; got.Confirmed != 1 || got.Pending != 1 || got.Unsubscribed != 0 {
		t.Fatalf("today = %+v", got)
	}
	if got := st.Series[4]; got.Confirmed != 1 { // day(2)
		t.Fatalf("day-2 = %+v", got)
	}
	if got := st.Series[0]; got.Unsubscribed != 1 { // day(6)
		t.Fatalf("day-6 = %+v", got)
	}
	if st.Series[1].Confirmed+st.Series[1].Pending+st.Series[1].Unsubscribed != 0 {
		t.Fatalf("zero day not zero-filled: %+v", st.Series[1])
	}
	if p := st.Period; p.Signups != 4 || p.Confirmed != 2 || p.Unsubscribed != 1 {
		t.Fatalf("period = %+v", p)
	}
	if p := st.PrevPeriod; p.Signups != 3 || p.Confirmed != 1 || p.Unsubscribed != 1 {
		t.Fatalf("prev_period = %+v", p)
	}
	if st.Unsubscribed != 2 {
		t.Fatalf("unsubscribed total = %d", st.Unsubscribed)
	}
	if len(st.ListSeries) != 3 {
		t.Fatalf("list_series must include every list: %v", st.ListSeries)
	}
	a, b, e := st.ListSeries["pk_a"], st.ListSeries["pk_b"], st.ListSeries["pk_empty"]
	if len(a) != 7 || len(b) != 7 || len(e) != 7 {
		t.Fatalf("list_series lengths: %v", st.ListSeries)
	}
	if a[6] != 1 || b[4] != 1 || a[4] != 0 {
		t.Fatalf("list_series values: a=%v b=%v", a, b)
	}
	for _, v := range e {
		if v != 0 {
			t.Fatalf("empty list series = %v", e)
		}
	}
}

func TestStatsStalePending(t *testing.T) {
	s, d := testServer(t)
	createList(t, d, "pk_a", "newsletter")
	now := time.Now()
	seedContact(t, d, "pk_a", "stale@x.co", "pending", now.Add(-49*time.Hour), "", "")
	seedContact(t, d, "pk_a", "fresh@x.co", "pending", now.Add(-47*time.Hour), "", "")
	seedContact(t, d, "pk_a", "conf@x.co", "confirmed", now.Add(-100*time.Hour), now.Format(tsFmt), "")
	var st statsResp
	getJSON(t, s, "/admin/stats", &st)
	if st.StalePending != 1 {
		t.Fatalf("stale_pending = %d, want 1", st.StalePending)
	}
}

func TestActivity(t *testing.T) {
	s, d := testServer(t)
	createList(t, d, "pk_a", "newsletter")
	createList(t, d, "pk_b", "newsletter")
	// a@: signup 10:00, confirmed 11:00. b@: signup 12:00, unsubscribed 13:00.
	// old@: unsubscribed with no timestamp (legacy) -> only a signup event.
	mk := func(list, email, status, created, conf, unsub string) {
		var c, u any
		if conf != "" {
			c = conf
		}
		if unsub != "" {
			u = unsub
		}
		if _, err := d.Exec(`INSERT INTO contacts(list_id, email, status, confirmed_at, unsubscribed_at, created_at)
			VALUES(?,?,?,?,?,?)`, list, email, status, c, u, created); err != nil {
			t.Fatal(err)
		}
	}
	mk("pk_a", "a@x.co", "confirmed", "2026-01-01 10:00:00", "2026-01-01 11:00:00", "")
	mk("pk_b", "b@x.co", "unsubscribed", "2026-01-01 12:00:00", "", "2026-01-01 13:00:00")
	mk("pk_b", "old@x.co", "unsubscribed", "2026-01-01 09:00:00", "", "")

	type ev struct {
		Type, Email string
		ListKey     string `json:"list_key"`
		ListName    string `json:"list_name"`
		At          string
	}
	var res struct {
		Events []ev `json:"events"`
	}
	getJSON(t, s, "/admin/activity", &res)
	want := []string{"unsubscribed:b@x.co", "signup:b@x.co", "confirmed:a@x.co", "signup:a@x.co", "signup:old@x.co"}
	if len(res.Events) != len(want) {
		t.Fatalf("events = %+v", res.Events)
	}
	for i, e := range res.Events {
		if e.Type+":"+e.Email != want[i] {
			t.Fatalf("event %d = %s:%s, want %s", i, e.Type, e.Email, want[i])
		}
		if e.ListKey == "" || e.ListName != "Test List" || e.At == "" {
			t.Fatalf("event fields: %+v", e)
		}
	}
	// Cursor: strictly older than the 12:00 signup.
	getJSON(t, s, "/admin/activity?before="+url.QueryEscape("2026-01-01 12:00:00"), &res)
	if len(res.Events) != 3 || res.Events[0].Type != "confirmed" {
		t.Fatalf("before cursor = %+v", res.Events)
	}
	// Limit.
	getJSON(t, s, "/admin/activity?limit=2", &res)
	if len(res.Events) != 2 {
		t.Fatalf("limit=2 -> %d events", len(res.Events))
	}
	getJSON(t, s, "/admin/activity?limit=0", &res)
	if len(res.Events) != 1 {
		t.Fatalf("limit=0 clamps to 1, got %d", len(res.Events))
	}
	// list_key filter.
	getJSON(t, s, "/admin/activity?list_key=pk_a", &res)
	if len(res.Events) != 2 {
		t.Fatalf("list filter = %+v", res.Events)
	}
	for _, e := range res.Events {
		if e.ListKey != "pk_a" {
			t.Fatalf("leaked event %+v", e)
		}
	}
	getJSON(t, s, "/admin/activity?list_key=nope", &res)
	if res.Events == nil || len(res.Events) != 0 {
		t.Fatalf("unknown list must give [] not null: %+v", res.Events)
	}
	if code, _ := adminReq(t, s, "POST", "/admin/activity", ""); code != 405 {
		t.Fatalf("POST activity = %d", code)
	}
}

func TestActivityCursorPagination(t *testing.T) {
	s, d := testServer(t)
	createList(t, d, "pk_a", "newsletter")
	_, err := d.Exec(`INSERT INTO contacts(list_id, email, status, confirmed_at, created_at) VALUES
		('pk_a', 'a@x.co', 'confirmed', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
		('pk_a', 'b@x.co', 'confirmed', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
		('pk_a', 'c@x.co', 'confirmed', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
		('pk_a', 'd@x.co', 'confirmed', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
		('pk_a', 'e@x.co', 'confirmed', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
		('pk_a', 'f@x.co', 'confirmed', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`)
	if err != nil {
		t.Fatal(err)
	}

	type ev struct {
		Type, Email, At string
	}
	type page struct {
		Events     []ev   `json:"events"`
		NextCursor string `json:"next_cursor"`
	}
	seen := map[string]int{}
	cursor := ""
	pages := 0
	for {
		path := "/admin/activity?limit=5"
		if cursor != "" {
			path += "&cursor=" + url.QueryEscape(cursor)
		}
		var res page
		getJSON(t, s, path, &res)
		pages++
		for _, e := range res.Events {
			seen[e.Type+":"+e.Email]++
		}
		if res.NextCursor == "" {
			break
		}
		if pages > 10 {
			t.Fatal("activity cursor did not reach the end")
		}
		cursor = res.NextCursor
	}
	if pages != 3 || len(seen) != 12 {
		t.Fatalf("pages=%d unique events=%d, want 3 and 12", pages, len(seen))
	}
	for key, n := range seen {
		if n != 1 {
			t.Fatalf("%s appeared %d times", key, n)
		}
	}
	if code, _ := adminReq(t, s, "GET", "/admin/activity?cursor=broken", ""); code != 400 {
		t.Fatalf("invalid cursor = %d, want 400", code)
	}
}

func TestBulkContacts(t *testing.T) {
	s, d := testServer(t)
	createList(t, d, "pk_a", "newsletter")
	postJSON(t, s, "/v1/subscribe", `{"list_key":"pk_a","email":"one@x.co"}`)
	postJSON(t, s, "/v1/subscribe", `{"list_key":"pk_a","email":"two@x.co"}`)

	type fail struct {
		ListKey string `json:"list_key"`
		Email   string `json:"email"`
		Error   string `json:"error"`
	}
	type result struct {
		Ok     int    `json:"ok"`
		Failed []fail `json:"failed"`
	}
	bulk := func(body string) (int, result) {
		code, out := adminReq(t, s, "POST", "/admin/contacts/bulk", body)
		var r result
		if code == 200 {
			if err := json.Unmarshal([]byte(out), &r); err != nil {
				t.Fatalf("decode %s: %v", out, err)
			}
		}
		return code, r
	}

	// Confirm: emails are trimmed/lower-cased; unknown contact is a partial failure.
	code, r := bulk(`{"action":"confirm","contacts":[
		{"list_key":"pk_a","email":"  ONE@x.co "},{"list_key":"pk_a","email":"ghost@x.co"},{"list_key":"","email":"x@x.co"}]}`)
	if code != 200 || r.Ok != 1 || len(r.Failed) != 2 {
		t.Fatalf("confirm = %d %+v", code, r)
	}
	if r.Failed[0].Email != "ghost@x.co" || r.Failed[0].Error != "unknown contact" {
		t.Fatalf("failure = %+v", r.Failed[0])
	}
	if contactStatus(t, d, "pk_a", "one@x.co") != "confirmed" {
		t.Fatal("one@ not confirmed")
	}

	// Reconfirming through either endpoint is a no-op and preserves history.
	const originalConfirmation = "2026-01-02 03:04:05"
	if _, err := d.Exec(`UPDATE contacts SET confirmed_at=? WHERE list_id='pk_a' AND email='one@x.co'`, originalConfirmation); err != nil {
		t.Fatal(err)
	}
	if code, _ := adminReq(t, s, "POST", "/admin/contacts/confirm", `{"list_key":"pk_a","email":"one@x.co"}`); code != 400 {
		t.Fatalf("single reconfirm = %d, want 400", code)
	}
	code, r = bulk(`{"action":"confirm","contacts":[{"list_key":"pk_a","email":"one@x.co"}]}`)
	if code != 200 || r.Ok != 0 || len(r.Failed) != 1 || r.Failed[0].Error != "already confirmed" {
		t.Fatalf("bulk reconfirm = %d %+v", code, r)
	}
	var confirmedAt string
	if err := d.QueryRow(`SELECT confirmed_at FROM contacts WHERE list_id='pk_a' AND email='one@x.co'`).Scan(&confirmedAt); err != nil {
		t.Fatal(err)
	}
	parsedConfirmation, err := time.Parse(time.RFC3339, confirmedAt)
	if err != nil {
		parsedConfirmation, err = time.Parse(tsFmt, confirmedAt)
	}
	if err != nil || parsedConfirmation.UTC().Format(tsFmt) != originalConfirmation {
		t.Fatalf("confirmed_at changed to %q", confirmedAt)
	}

	// Resend: confirmed is skipped and reported; pending gets a fresh token.
	var before int
	d.QueryRow(`SELECT COUNT(*) FROM tokens WHERE email='two@x.co'`).Scan(&before)
	code, r = bulk(`{"action":"resend","contacts":[{"list_key":"pk_a","email":"one@x.co"},{"list_key":"pk_a","email":"two@x.co"}]}`)
	if code != 200 || r.Ok != 1 || len(r.Failed) != 1 || r.Failed[0].Error != "already confirmed" || r.Failed[0].Email != "one@x.co" {
		t.Fatalf("resend = %d %+v", code, r)
	}
	var after int
	d.QueryRow(`SELECT COUNT(*) FROM tokens WHERE email='two@x.co'`).Scan(&after)
	if after != before+1 {
		t.Fatalf("tokens %d -> %d, want +1", before, after)
	}

	// Delete.
	code, r = bulk(`{"action":"delete","contacts":[{"list_key":"pk_a","email":"one@x.co"},{"list_key":"pk_a","email":"two@x.co"},{"list_key":"pk_a","email":"two@x.co"}]}`)
	if code != 200 || r.Ok != 2 || len(r.Failed) != 1 {
		t.Fatalf("delete = %d %+v", code, r)
	}
	var n int
	d.QueryRow(`SELECT COUNT(*) FROM contacts`).Scan(&n)
	if n != 0 {
		t.Fatalf("contacts left = %d", n)
	}
	d.QueryRow(`SELECT COUNT(*) FROM tokens`).Scan(&n)
	if n != 0 {
		t.Fatalf("tokens left = %d", n)
	}

	// Validation: bad action, empty list, over the 500 limit, bad json, wrong method.
	if code, _ := bulk(`{"action":"nuke","contacts":[{"list_key":"pk_a","email":"a@x.co"}]}`); code != 400 {
		t.Fatalf("bad action = %d", code)
	}
	if code, _ := bulk(`{"action":"delete","contacts":[]}`); code != 400 {
		t.Fatalf("empty = %d", code)
	}
	if code, _ := bulk(`not json`); code != 400 {
		t.Fatalf("bad json = %d", code)
	}
	item := `{"list_key":"pk_a","email":"z@x.co"}`
	mkBody := func(n int) string {
		return `{"action":"delete","contacts":[` + strings.TrimSuffix(strings.Repeat(item+",", n), ",") + `]}`
	}
	if code, _ := bulk(mkBody(501)); code != 400 {
		t.Fatalf("501 contacts = %d, want 400", code)
	}
	if code, r := bulk(mkBody(500)); code != 200 || len(r.Failed) != 500 {
		t.Fatalf("500 contacts = %d, %d failed", code, len(r.Failed))
	}
	if code, _ := adminReq(t, s, "GET", "/admin/contacts/bulk", ""); code != 405 {
		t.Fatalf("GET bulk = %d", code)
	}
	if code, _ := postJSON(t, s, "/admin/contacts/bulk", `{}`); code != 401 {
		t.Fatalf("unauthenticated bulk = %d", code)
	}
}

// do sends one request without following redirects.
func do(t *testing.T, s *httptest.Server, method, path, contentType, body string) (int, string, string) {
	t.Helper()
	req, err := http.NewRequest(method, s.URL+path, strings.NewReader(body))
	if err != nil {
		t.Fatalf("%s %s: %v", method, path, err)
	}
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := client.Do(req)
	if err != nil {
		t.Fatalf("%s %s: %v", method, path, err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, string(b), resp.Header.Get("Location")
}

func postForm(t *testing.T, s *httptest.Server, path string, v url.Values) (int, string, string) {
	t.Helper()
	return do(t, s, "POST", path, "application/x-www-form-urlencoded", v.Encode())
}

func signedFields(t *testing.T, d *sql.DB, listID, email string) url.Values {
	t.Helper()
	secret, err := linkSecret(d)
	if err != nil {
		t.Fatalf("link secret: %v", err)
	}
	return url.Values{"list_key": {listID}, "email": {email}, "sig": {unsubscribeSig(secret, listID, email)}}
}

func unsubscribeJSON(t *testing.T, s *httptest.Server, d *sql.DB, listID, email string) (int, string) {
	t.Helper()
	f := signedFields(t, d, listID, email)
	b, _ := json.Marshal(map[string]string{"list_key": listID, "email": email, "sig": f.Get("sig")})
	return postJSON(t, s, "/v1/unsubscribe", string(b))
}

// tokenFor returns the contact's newest confirm token.
func tokenFor(t *testing.T, d *sql.DB, email string) string {
	t.Helper()
	var token string
	if err := d.QueryRow(`SELECT token FROM tokens WHERE email=? ORDER BY rowid DESC LIMIT 1`, email).Scan(&token); err != nil {
		t.Fatalf("token for %s: %v", email, err)
	}
	return token
}

func count(t *testing.T, d *sql.DB, query string, args ...any) int {
	t.Helper()
	var n int
	if err := d.QueryRow(query, args...).Scan(&n); err != nil {
		t.Fatalf("%s: %v", query, err)
	}
	return n
}

func waitFor(t *testing.T, what string, done func() bool) {
	t.Helper()
	for end := time.Now().Add(5 * time.Second); !done(); time.Sleep(5 * time.Millisecond) {
		if time.Now().After(end) {
			t.Fatalf("timed out waiting for %s", what)
		}
	}
}

func waitMail(t *testing.T, e testEnv, n int) []smtptest.Message {
	t.Helper()
	waitFor(t, "mail", func() bool { return len(e.smtp.Messages()) >= n })
	return e.smtp.Messages()
}

// mailState reads "state|error" for a contact.
func mailState(t *testing.T, d *sql.DB, email string) string {
	t.Helper()
	var s string
	if err := d.QueryRow(`SELECT COALESCE(mail_state, '') || '|' || COALESCE(mail_error, '') FROM contacts WHERE email=?`, email).Scan(&s); err != nil {
		t.Fatalf("mail state: %v", err)
	}
	return s
}

func waitState(t *testing.T, d *sql.DB, email, want string) {
	t.Helper()
	waitFor(t, email+" to be "+want+", is "+mailState(t, d, email), func() bool { return mailState(t, d, email) == want })
}

// subscribe signs up and waits for the confirmation to be recorded, so the
// background send can't land in the middle of what follows.
func subscribe(t *testing.T, e testEnv, listID, email string) {
	t.Helper()
	code, body := postJSON(t, e.s, "/v1/subscribe", `{"list_key":"`+listID+`","email":"`+email+`"}`)
	if code != 200 {
		t.Fatalf("subscribe = %d %s", code, body)
	}
	waitFor(t, "send to finish", func() bool { return !strings.HasPrefix(mailState(t, e.d, strings.ToLower(email)), "sending") })
}

func TestPagesNeverChangeStateOnGetOrHead(t *testing.T) {
	e := newEnv(t)
	createList(t, e.d, "pk_nl", "newsletter")
	subscribe(t, e, "pk_nl", "a@x.co")
	token := tokenFor(t, e.d, "a@x.co")
	f := signedFields(t, e.d, "pk_nl", "a@x.co")
	paths := []string{
		"/v1/confirm?token=" + token,
		"/v1/confirm?token=" + token + "&confirm=1",
		"/v1/unsubscribe?" + f.Encode(),
		"/v1/unsubscribe?" + f.Encode() + "&undo=1&List-Unsubscribe=One-Click",
		"/v1/unsubscribe?list_key=pk_nl&email=a@x.co",
	}
	for _, path := range paths {
		for _, method := range []string{"GET", "HEAD"} {
			do(t, e.s, method, path, "", "")
		}
	}
	if got := contactStatus(t, e.d, "pk_nl", "a@x.co"); got != "pending" {
		t.Fatalf("status = %q, want pending", got)
	}
	if n := count(t, e.d, `SELECT COUNT(*) FROM tokens WHERE used_at IS NOT NULL`); n != 0 {
		t.Fatalf("GET used %d links", n)
	}
	if code, body, _ := do(t, e.s, "HEAD", paths[0], "", ""); code != 200 || body != "" {
		t.Fatalf("HEAD = %d %q", code, body)
	}
}

func TestPageHeaders(t *testing.T) {
	s, _ := testServer(t)
	for _, path := range []string{"/v1/confirm?token=nope", "/v1/unsubscribe?list_key=x&email=y@z.co"} {
		resp, err := s.Client().Get(s.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		for name, want := range map[string]string{
			"Content-Type":            "text/html; charset=utf-8",
			"Cache-Control":           "no-store",
			"Referrer-Policy":         "no-referrer",
			"X-Robots-Tag":            "noindex",
			"X-Content-Type-Options":  "nosniff",
			"Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
		} {
			if got := resp.Header.Get(name); got != want {
				t.Fatalf("%s %s = %q, want %q", path, name, got, want)
			}
		}
	}
}

// A double click, or two emails opened at once, confirms once and welcomes once.
func TestConfirmConcurrentPosts(t *testing.T) {
	e := newEnv(t)
	createList(t, e.d, "pk_nl", "newsletter")
	subscribe(t, e, "pk_nl", "a@x.co")
	first := tokenFor(t, e.d, "a@x.co")
	adminReq(t, e.s, "POST", "/admin/contacts/resend", `{"list_key":"pk_nl","email":"a@x.co"}`)
	second := tokenFor(t, e.d, "a@x.co")

	var wg sync.WaitGroup
	for _, token := range []string{first, first, first, second, second, second} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			resp, err := e.s.Client().PostForm(e.s.URL+"/v1/confirm", url.Values{"token": {token}})
			if err != nil {
				t.Error(err)
				return
			}
			defer resp.Body.Close()
			page, _ := io.ReadAll(resp.Body)
			if resp.StatusCode != 200 || !strings.Contains(string(page), "You&#39;re confirmed") {
				t.Errorf("confirm = %d %s", resp.StatusCode, page)
			}
		}()
	}
	wg.Wait()
	waitState(t, e.d, "a@x.co", "sent|")
	time.Sleep(100 * time.Millisecond) // room for a second welcome to show up
	if got := len(e.smtp.Messages()); got != 3 {
		t.Fatalf("emails = %d, want 2 confirmations and 1 welcome", got)
	}
}

func TestConfirmPageStates(t *testing.T) {
	e := newEnv(t)
	createList(t, e.d, "pk_wl", "waitlist")
	subscribe(t, e, "pk_wl", "a@x.co")
	token := tokenFor(t, e.d, "a@x.co")
	get := func(wantCode int, wants ...string) {
		t.Helper()
		code, page, _ := do(t, e.s, "GET", "/v1/confirm?token="+token, "", "")
		if code != wantCode {
			t.Fatalf("code = %d, want %d: %s", code, wantCode, page)
		}
		for _, want := range wants {
			if !strings.Contains(page, want) {
				t.Fatalf("page lacks %q: %s", want, page)
			}
		}
	}
	get(200, "Confirm your place", "a@x.co will join Test List.", "Close this page and nothing happens")
	postForm(t, e.s, "/v1/confirm", url.Values{"token": {token}})
	waitState(t, e.d, "a@x.co", "sent|")
	get(200, "You&#39;re confirmed", "a@x.co is on Test List.")

	// Expired or not, a confirmed contact is confirmed.
	e.d.Exec(`UPDATE tokens SET expires_at = datetime('now', '-1 hour')`)
	get(200, "You&#39;re confirmed")

	// Used link, since unsubscribed: it must not bring them back.
	unsubscribeJSON(t, e.s, e.d, "pk_wl", "a@x.co")
	get(200, "You&#39;re unsubscribed", "To come back, sign up again.")
	code, _, _ := postForm(t, e.s, "/v1/confirm", url.Values{"token": {token}})
	if code != 303 || contactStatus(t, e.d, "pk_wl", "a@x.co") != "unsubscribed" || len(e.smtp.Messages()) != 2 {
		t.Fatalf("POST used link = %d, %d emails", code, len(e.smtp.Messages()))
	}

	// Deleted contacts take their links with them.
	adminReq(t, e.s, "DELETE", "/admin/contacts?list_key=pk_wl&email=a@x.co", "")
	get(404, "This link doesn&#39;t work", "sign up again")
}

func TestConfirmResendForExpiredLink(t *testing.T) {
	e := newEnv(t)
	createList(t, e.d, "pk_nl", "newsletter")
	subscribe(t, e, "pk_nl", "a@x.co")
	token := tokenFor(t, e.d, "a@x.co")
	resend := func() (int, string, string) {
		return postForm(t, e.s, "/v1/confirm/resend", url.Values{"token": {token}})
	}

	// Still usable: nothing to replace.
	if code, _, loc := resend(); code != 303 || loc != "../confirm?token="+token {
		t.Fatalf("resend usable = %d %q", code, loc)
	}
	e.d.Exec(`UPDATE tokens SET expires_at = datetime('now', '-1 hour'), created_at = datetime('now', '-49 hours')`)
	for i := 0; i < 2; i++ { // the second is within a minute of the first
		code, page, _ := resend()
		if code != 200 || !strings.Contains(page, "Check your inbox") || !strings.Contains(page, "a new link to a@x.co") {
			t.Fatalf("resend %d = %d %s", i, code, page)
		}
	}
	waitState(t, e.d, "a@x.co", "sent|")
	if links, mails := count(t, e.d, `SELECT COUNT(*) FROM tokens`), len(e.smtp.Messages()); links != 2 || mails != 2 {
		t.Fatalf("links = %d, emails = %d, want 2 and 2", links, mails)
	}
	fresh := tokenFor(t, e.d, "a@x.co")
	if code, page, _ := do(t, e.s, "GET", "/v1/confirm?token="+fresh, "", ""); code != 200 || !strings.Contains(page, "Confirm your subscription") {
		t.Fatalf("new link = %d %s", code, page)
	}
	if code, _, _ := postForm(t, e.s, "/v1/confirm/resend", url.Values{"token": {"nope"}}); code != 404 {
		t.Fatalf("resend unknown = %d", code)
	}
	if code, _, _ := do(t, e.s, "GET", "/v1/confirm/resend?token="+token, "", ""); code != 405 {
		t.Fatalf("GET resend = %d", code)
	}

	// Rate limited like subscribe.
	for i := 0; i < 25; i++ {
		if code, _, _ := resend(); code == 429 {
			return
		}
	}
	t.Fatal("resend was never rate limited")
}

func TestUnsubscribeFlowAndUndo(t *testing.T) {
	e := newEnv(t)
	createList(t, e.d, "pk_nl", "newsletter")
	subscribe(t, e, "pk_nl", "a@x.co")
	postForm(t, e.s, "/v1/confirm", url.Values{"token": {tokenFor(t, e.d, "a@x.co")}})
	waitState(t, e.d, "a@x.co", "sent|")
	f := signedFields(t, e.d, "pk_nl", "a@x.co")
	page := "/v1/unsubscribe?" + f.Encode()

	code, _, loc := postForm(t, e.s, "/v1/unsubscribe", f)
	if code != 303 || loc != "unsubscribe?"+f.Encode() {
		t.Fatalf("form unsubscribe = %d %q", code, loc)
	}
	_, body, _ := do(t, e.s, "GET", page, "", "")
	for _, want := range []string{"You&#39;re unsubscribed", "won&#39;t get any more email from Test List", "Changed your mind?", "Subscribe again"} {
		if !strings.Contains(body, want) {
			t.Fatalf("page lacks %q: %s", want, body)
		}
	}
	// Twice doesn't move the time.
	e.d.Exec(`UPDATE contacts SET unsubscribed_at = '2020-01-01 00:00:00'`)
	postForm(t, e.s, "/v1/unsubscribe", f)
	if n := count(t, e.d, `SELECT COUNT(*) FROM contacts WHERE unsubscribed_at = '2020-01-01 00:00:00'`); n != 1 {
		t.Fatal("second unsubscribe moved unsubscribed_at")
	}

	var confirmedAt string
	e.d.QueryRow(`SELECT confirmed_at FROM contacts`).Scan(&confirmedAt)
	f.Set("undo", "1")
	code, body, _ = postForm(t, e.s, "/v1/unsubscribe", f)
	if code != 200 || !strings.Contains(body, "You&#39;re subscribed again") {
		t.Fatalf("undo = %d %s", code, body)
	}
	if n := count(t, e.d, `SELECT COUNT(*) FROM contacts WHERE status = 'confirmed' AND unsubscribed_at IS NULL AND confirmed_at = ?`, confirmedAt); n != 1 {
		// The driver reformats DATETIME columns on the way out.
		var after string
		e.d.QueryRow(`SELECT confirmed_at FROM contacts`).Scan(&after)
		if after != confirmedAt || contactStatus(t, e.d, "pk_nl", "a@x.co") != "confirmed" {
			t.Fatalf("undo: confirmed_at %q -> %q", confirmedAt, after)
		}
	}
	if got := len(e.smtp.Messages()); got != 2 {
		t.Fatalf("undo sent mail: %d emails", got)
	}
}

// Someone who never confirmed can't be subscribed by the undo button.
func TestUnsubscribeUndoNeedsEarlierConfirmation(t *testing.T) {
	e := newEnv(t)
	createList(t, e.d, "pk_nl", "newsletter")
	subscribe(t, e, "pk_nl", "a@x.co")
	f := signedFields(t, e.d, "pk_nl", "a@x.co")
	postForm(t, e.s, "/v1/unsubscribe", f)
	if _, body, _ := do(t, e.s, "GET", "/v1/unsubscribe?"+f.Encode(), "", ""); strings.Contains(body, "Subscribe again") {
		t.Fatalf("offered undo: %s", body)
	}
	f.Set("undo", "1")
	if code, _, _ := postForm(t, e.s, "/v1/unsubscribe", f); code != 303 || contactStatus(t, e.d, "pk_nl", "a@x.co") != "unsubscribed" {
		t.Fatalf("undo = %d, status %s", code, contactStatus(t, e.d, "pk_nl", "a@x.co"))
	}
}

func TestUnsubscribeRefusesBadLinks(t *testing.T) {
	e := newEnv(t)
	createList(t, e.d, "pk_nl", "newsletter")
	seedContact(t, e.d, "pk_nl", "old@x.co", "confirmed", time.Now().Add(-72*time.Hour), "2026-01-01 00:00:00", "")
	e.d.Exec(`UPDATE settings SET value = datetime('now', '-1 hour') WHERE key = 'signed_links_since'`)
	seedContact(t, e.d, "pk_nl", "new@x.co", "confirmed", time.Now(), "2026-01-01 00:00:00", "")

	// Unsigned: only for someone who signed up before links were signed.
	unsigned := func(email string) url.Values { return url.Values{"list_key": {"pk_nl"}, "email": {email}} }
	for _, email := range []string{"new@x.co", "ghost@x.co"} {
		code, body, _ := do(t, e.s, "GET", "/v1/unsubscribe?"+unsigned(email).Encode(), "", "")
		if code != 403 || !strings.Contains(body, "latest email") {
			t.Fatalf("unsigned GET %s = %d %s", email, code, body)
		}
		if code, _, _ := postForm(t, e.s, "/v1/unsubscribe", unsigned(email)); code != 403 {
			t.Fatalf("unsigned POST %s = %d", email, code)
		}
	}
	// A wrong signature is never treated as unsigned, not even an empty one.
	for _, sig := range []string{"nope", "", signedFields(t, e.d, "pk_nl", "new@x.co").Get("sig")} {
		f := unsigned("old@x.co")
		f.Set("sig", sig)
		for _, method := range []string{"GET", "POST"} {
			if code, _, _ := do(t, e.s, method, "/v1/unsubscribe?"+f.Encode(), "", ""); code != 403 {
				t.Fatalf("%s with sig %q = %d", method, sig, code)
			}
		}
	}
	// JSON and one-click always need the signature.
	code, body := postJSON(t, e.s, "/v1/unsubscribe", `{"list_key":"pk_nl","email":"old@x.co"}`)
	if code != 403 || !strings.Contains(body, "a private unsubscribe link is required") {
		t.Fatalf("unsigned JSON = %d %s", code, body)
	}
	if code, _, _ := do(t, e.s, "POST", "/v1/unsubscribe?"+unsigned("old@x.co").Encode(), "application/x-www-form-urlencoded", "List-Unsubscribe=One-Click"); code != 403 {
		t.Fatalf("unsigned one-click = %d", code)
	}
	if code, _ := postJSON(t, e.s, "/v1/unsubscribe", `{`); code != 400 {
		t.Fatalf("bad json = %d", code)
	}
	if got := count(t, e.d, `SELECT COUNT(*) FROM contacts WHERE status = 'confirmed'`); got != 2 {
		t.Fatalf("confirmed = %d, a refused link changed something", got)
	}

	// The old unsigned link still works, behind the button, without undo.
	code, body, _ = do(t, e.s, "GET", "/v1/unsubscribe?"+unsigned("old@x.co").Encode(), "", "")
	if code != 200 || !strings.Contains(body, "Unsubscribe?") {
		t.Fatalf("old link = %d %s", code, body)
	}
	if code, _, _ := postForm(t, e.s, "/v1/unsubscribe", unsigned("old@x.co")); code != 303 {
		t.Fatalf("old link POST = %d", code)
	}
	if _, body, _ := do(t, e.s, "GET", "/v1/unsubscribe?"+unsigned("old@x.co").Encode(), "", ""); strings.Contains(body, "Subscribe again") {
		t.Fatalf("unsigned link offers undo: %s", body)
	}
	f := unsigned("old@x.co")
	f.Set("undo", "1")
	if code, _, _ := postForm(t, e.s, "/v1/unsubscribe", f); code != 403 || contactStatus(t, e.d, "pk_nl", "old@x.co") != "unsubscribed" {
		t.Fatalf("unsigned undo = %d", code)
	}
}

func TestUnsubscribeOneClickMultipart(t *testing.T) {
	e := newEnv(t)
	createList(t, e.d, "pk_nl", "newsletter")
	seedContact(t, e.d, "pk_nl", "a@x.co", "confirmed", time.Now(), "2026-01-01 00:00:00", "")
	var b bytes.Buffer
	w := multipart.NewWriter(&b)
	w.WriteField("List-Unsubscribe", "One-Click")
	w.Close()
	path := "/v1/unsubscribe?" + signedFields(t, e.d, "pk_nl", "a@x.co").Encode()
	code, _, loc := do(t, e.s, "POST", path, w.FormDataContentType(), b.String())
	if code != 200 || loc != "" || contactStatus(t, e.d, "pk_nl", "a@x.co") != "unsubscribed" {
		t.Fatalf("multipart one-click = %d %q", code, loc)
	}
}

func TestSubscribeStoresBareAddress(t *testing.T) {
	e := newEnv(t)
	createList(t, e.d, "pk_nl", "newsletter")
	code, body := postJSON(t, e.s, "/v1/subscribe", `{"list_key":"pk_nl","email":"Bob <Bob@X.co>"}`)
	if code != 200 || count(t, e.d, `SELECT COUNT(*) FROM contacts WHERE email = 'bob@x.co'`) != 1 {
		t.Fatalf("subscribe = %d %s", code, body)
	}
	if to := waitMail(t, e, 1)[0].To; to != "bob@x.co" {
		t.Fatalf("sent to %q", to)
	}
	for _, bad := range []string{`\"a b\"@x.co`, `a@x.co\r\nBcc: b@x.co`} {
		if code, _ := postJSON(t, e.s, "/v1/subscribe", `{"list_key":"pk_nl","email":"`+bad+`"}`); code != 400 {
			t.Fatalf("%s = %d, want 400", bad, code)
		}
	}
}

func TestMailOutcomesAreRecorded(t *testing.T) {
	e := newEnv(t)
	createList(t, e.d, "pk_nl", "newsletter")
	e.smtp.Refuse("550 no such mailbox")
	subscribe(t, e, "pk_nl", "a@x.co")
	waitState(t, e.d, "a@x.co", "failed|550 no such mailbox")

	var lists []struct {
		MailFailed int `json:"mail_failed"`
	}
	getJSON(t, e.s, "/admin/lists", &lists)
	if lists[0].MailFailed != 1 {
		t.Fatalf("mail_failed = %d", lists[0].MailFailed)
	}
	var res struct {
		Total    int `json:"total"`
		Contacts []struct {
			State *string `json:"mail_state"`
			Error *string `json:"mail_error"`
			At    *string `json:"mail_at"`
		} `json:"contacts"`
	}
	seedContact(t, e.d, "pk_nl", "legacy@x.co", "pending", time.Now(), "", "")
	getJSON(t, e.s, "/admin/contacts?mail=failed", &res)
	if res.Total != 1 || *res.Contacts[0].State != "failed" || *res.Contacts[0].Error != "550 no such mailbox" || res.Contacts[0].At == nil {
		t.Fatalf("mail=failed: %+v", res)
	}
	getJSON(t, e.s, "/admin/contacts?q=legacy", &res)
	if c := res.Contacts[0]; c.State != nil || c.Error != nil || c.At != nil {
		t.Fatalf("legacy contact has a mail state: %+v", c)
	}
	if code, _ := adminReq(t, e.s, "GET", "/admin/contacts?mail=sent", ""); code != 400 {
		t.Fatalf("mail=sent = %d, want 400", code)
	}

	one := `{"list_key":"pk_nl","email":"a@x.co"}`
	code, body := adminReq(t, e.s, "POST", "/admin/contacts/resend", one)
	if code != 502 || !strings.Contains(body, `"code":"mail_failed"`) || !strings.Contains(body, "550 no such mailbox") {
		t.Fatalf("resend refused = %d %s", code, body)
	}
	seedContact(t, e.d, "pk_nl", "done@x.co", "confirmed", time.Now(), "2026-01-01 00:00:00", "")
	code, body = adminReq(t, e.s, "POST", "/admin/contacts/bulk",
		`{"action":"resend","contacts":[`+one+`,{"list_key":"pk_nl","email":"done@x.co"}]}`)
	want := `{"failed":[{"list_key":"pk_nl","email":"a@x.co","error":"550 no such mailbox","code":"mail_failed"},{"list_key":"pk_nl","email":"done@x.co","error":"already confirmed"}],"ok":0}`
	if code != 200 || strings.TrimSpace(body) != want {
		t.Fatalf("bulk = %d %s", code, body)
	}

	e.smtp.Refuse("")
	if code, body := adminReq(t, e.s, "POST", "/admin/contacts/resend", one); code != 200 || !strings.Contains(body, `"sent"`) {
		t.Fatalf("resend = %d %s", code, body)
	}
	if got := mailState(t, e.d, "a@x.co"); got != "sent|" {
		t.Fatalf("state after resend = %q", got)
	}
}

// Confirming clears an earlier failure; a welcome failure is then recorded.
func TestConfirmingClearsConfirmationFailure(t *testing.T) {
	e := newEnv(t)
	createList(t, e.d, "pk_nl", "newsletter")
	e.smtp.Refuse("550 no")
	subscribe(t, e, "pk_nl", "hand@x.co")
	subscribe(t, e, "pk_nl", "link@x.co")

	adminReq(t, e.s, "POST", "/admin/contacts/confirm", `{"list_key":"pk_nl","email":"hand@x.co"}`)
	if got := mailState(t, e.d, "hand@x.co"); got != "|" {
		t.Fatalf("after hand confirm = %q", got)
	}
	e.smtp.Refuse("")
	postForm(t, e.s, "/v1/confirm", url.Values{"token": {tokenFor(t, e.d, "link@x.co")}})
	waitState(t, e.d, "link@x.co", "sent|")
}

// A confirmation that finishes after the person confirmed says nothing about
// them any more.
func TestLateConfirmationResultIsDropped(t *testing.T) {
	e := newEnv(t)
	createList(t, e.d, "pk_nl", "newsletter")
	seedContact(t, e.d, "pk_nl", "a@x.co", "confirmed", time.Now(), "2026-01-01 00:00:00", "")
	deliver(e.d, confirmationMail, "pk_nl", "a@x.co", func() error { return errors.New("late") })
	if got := mailState(t, e.d, "a@x.co"); got != "|" {
		t.Fatalf("state = %q", got)
	}
}

func TestSendingNotSetUp(t *testing.T) {
	e := newEnv(t, func(c *config.Config) { c.SMTPHost = "" })
	createList(t, e.d, "pk_nl", "newsletter")
	subscribe(t, e, "pk_nl", "a@x.co")
	waitState(t, e.d, "a@x.co", "failed|Sending isn't set up: SMTP_HOST is empty")
	// The link is still there for local testing.
	if code, _, _ := do(t, e.s, "GET", "/v1/confirm?token="+tokenFor(t, e.d, "a@x.co"), "", ""); code != 200 {
		t.Fatalf("confirm page = %d", code)
	}
	code, body := adminReq(t, e.s, "POST", "/admin/contacts/resend", `{"list_key":"pk_nl","email":"a@x.co"}`)
	if code != 502 || !strings.Contains(body, "SMTP_HOST is empty") {
		t.Fatalf("resend = %d %s", code, body)
	}
}

// Bulk resends and signups share the send slots; neither may wedge the other or
// the single database connection.
func TestBulkResendAlongsideSignups(t *testing.T) {
	e := newEnv(t)
	createList(t, e.d, "pk_nl", "newsletter")
	e.smtp.Delay(20 * time.Millisecond)
	var items []string
	for i := 0; i < 20; i++ {
		email := "b" + strconv.Itoa(i) + "@x.co"
		seedContact(t, e.d, "pk_nl", email, "pending", time.Now(), "", "")
		items = append(items, `{"list_key":"pk_nl","email":"`+email+`"}`)
	}
	done := make(chan string, 1)
	go func() {
		resp, err := e.s.Client().Do(adminRequest(e.s, "/admin/contacts/bulk", `{"action":"resend","contacts":[`+strings.Join(items, ",")+`]}`))
		if err != nil {
			done <- err.Error()
			return
		}
		defer resp.Body.Close()
		b, _ := io.ReadAll(resp.Body)
		done <- strings.TrimSpace(string(b))
	}()
	for i := 0; i < 10; i++ {
		postJSON(t, e.s, "/v1/subscribe", `{"list_key":"pk_nl","email":"s`+strconv.Itoa(i)+`@x.co"}`)
	}
	if got := <-done; got != `{"failed":[],"ok":20}` {
		t.Fatalf("bulk = %s", got)
	}
	waitFor(t, "all sends", func() bool { return count(t, e.d, `SELECT COUNT(*) FROM contacts WHERE mail_state = 'sent'`) == 30 })
	if peak := e.smtp.Peak(); peak > mailer.MaxSends {
		t.Fatalf("%d sends at once", peak)
	}
}

// A mail server that stops answering must not hold a bulk resend for one timeout
// per few people: the first timeouts answer for the rest, who stay untouched.
func TestBulkResendGivesUpOnHangingServer(t *testing.T) {
	e := newEnv(t)
	createList(t, e.d, "pk_nl", "newsletter")
	e.mailer.Timeout = 200 * time.Millisecond
	e.smtp.Hang()
	var items []string
	for i := 0; i < 20; i++ {
		email := "b" + strconv.Itoa(i) + "@x.co"
		seedContact(t, e.d, "pk_nl", email, "pending", time.Now(), "", "")
		items = append(items, `{"list_key":"pk_nl","email":"`+email+`"}`)
	}
	code, body := adminReq(t, e.s, "POST", "/admin/contacts/bulk", `{"action":"resend","contacts":[`+strings.Join(items, ",")+`]}`)
	var res struct {
		OK     int
		Failed []struct{ Error, Code string }
	}
	if err := json.Unmarshal([]byte(body), &res); code != 200 || err != nil || res.OK != 0 || len(res.Failed) != 20 {
		t.Fatalf("bulk = %d %s", code, body)
	}
	for _, f := range res.Failed {
		if f.Code != "mail_failed" || !strings.HasSuffix(f.Error, "didn't answer in time") {
			t.Fatalf("failure = %+v", f)
		}
	}
	if n := count(t, e.d, `SELECT COUNT(*) FROM tokens`); n > 2*mailer.MaxSends {
		t.Fatalf("%d people were tried", n)
	}
	if n := count(t, e.d, `SELECT COUNT(*) FROM contacts WHERE mail_state IS NULL`); n < 20-2*mailer.MaxSends {
		t.Fatalf("only %d people left untouched", n)
	}
}

func adminRequest(s *httptest.Server, path, body string) *http.Request {
	req, _ := http.NewRequest("POST", s.URL+path, strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer sekrit")
	return req
}

// A database written by the previous version upgrades in place.
func TestUpgradeFromOldSchema(t *testing.T) {
	d, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	d.SetMaxOpenConns(1)
	for _, q := range []string{
		`CREATE TABLE contacts (id INTEGER PRIMARY KEY AUTOINCREMENT, list_id TEXT NOT NULL, email TEXT NOT NULL,
			status TEXT NOT NULL DEFAULT 'pending', position INTEGER NOT NULL DEFAULT 0, metadata TEXT NOT NULL DEFAULT '{}',
			confirmed_at DATETIME, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, unsubscribed_at DATETIME, UNIQUE(list_id, email))`,
		`CREATE TABLE tokens (token TEXT PRIMARY KEY, list_id TEXT NOT NULL, email TEXT NOT NULL,
			expires_at DATETIME NOT NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
		`INSERT INTO contacts(list_id, email, created_at) VALUES('pk', 'a@x.co', datetime('now', '-3 days'))`,
	} {
		if _, err := d.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	// What the old code stored: a Go time value, 48 hours after created_at.
	for token, age := range map[string]time.Duration{"expired": 72 * time.Hour, "live": time.Hour} {
		made := time.Now().Add(-age)
		if _, err := d.Exec(`INSERT INTO tokens(token, list_id, email, expires_at, created_at) VALUES(?, 'pk', 'a@x.co', ?, ?)`,
			token, made.Add(48*time.Hour), made.UTC().Format(tsFmt)); err != nil {
			t.Fatal(err)
		}
	}
	setting := func(key string) (v string) {
		t.Helper()
		if err := d.QueryRow(`SELECT value FROM settings WHERE key = ?`, key).Scan(&v); err != nil {
			t.Fatal(err)
		}
		return v
	}
	if err := db.EnsureSchema(d); err != nil {
		t.Fatal(err)
	}
	secret, since := setting("link_secret"), setting("signed_links_since")
	if err := db.EnsureSchema(d); err != nil {
		t.Fatal(err)
	}
	if len(secret) != 64 || setting("link_secret") != secret || setting("signed_links_since") != since {
		t.Fatalf("settings changed between runs: %q", since)
	}
	if n := count(t, d, `SELECT COUNT(*) FROM tokens WHERE expires_at > datetime('now') AND used_at IS NULL`); n != 1 {
		t.Fatalf("live links = %d, want 1", n)
	}
	if n := count(t, d, `SELECT COUNT(*) FROM tokens WHERE token = 'expired' AND expires_at <= datetime('now')`); n != 1 {
		t.Fatal("old link did not stay expired")
	}
	if n := count(t, d, `SELECT COUNT(*) FROM contacts WHERE mail_state IS NULL AND mail_error IS NULL AND mail_at IS NULL`); n != 1 {
		t.Fatal("existing contact has a mail state")
	}

	d.Exec(`UPDATE contacts SET mail_state = 'sending'`)
	db.FailInterruptedSends(d)
	if got := mailState(t, d, "a@x.co"); got != "failed|The server restarted before this email went out" {
		t.Fatalf("after restart = %q", got)
	}
}
