package handlers

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"log"
	"net/url"
	"strings"
)

// newConfirmLink stores a fresh confirm token and returns its link. With
// unlessRecent it returns "" if the contact got one in the last minute; the
// check is part of the INSERT, so two requests can't both pass it.
func newConfirmLink(database *sql.DB, baseURL, listID, email string, unlessRecent bool) (string, error) {
	tok := make([]byte, 24)
	if _, err := rand.Read(tok); err != nil {
		return "", err
	}
	token := hex.EncodeToString(tok)
	q := `INSERT INTO tokens(token, list_id, email, expires_at) SELECT ?, ?, ?, datetime('now', '+48 hours')`
	args := []any{token, listID, email}
	if unlessRecent {
		q += ` WHERE NOT EXISTS (SELECT 1 FROM tokens WHERE list_id = ? AND email = ? AND created_at > datetime('now', '-60 seconds'))`
		args = append(args, listID, email)
	}
	res, err := database.Exec(q, args...)
	if err != nil {
		log.Printf("confirm link for %q on list %s: %v", email, listID, err)
		return "", err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return "", nil
	}
	return strings.TrimRight(baseURL, "/") + "/v1/confirm?token=" + token, nil
}

func linkSecret(database *sql.DB) ([]byte, error) {
	var s string
	if err := database.QueryRow(`SELECT value FROM settings WHERE key = 'link_secret'`).Scan(&s); err != nil {
		return nil, err
	}
	return hex.DecodeString(s)
}

// unsubscribeSig proves a link came from us. JSON encoding keeps the three
// fields apart whatever characters they contain.
func unsubscribeSig(secret []byte, listID, email string) string {
	msg, _ := json.Marshal([]string{"unsubscribe", listID, strings.ToLower(email)})
	mac := hmac.New(sha256.New, secret)
	mac.Write(msg)
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

// unsubscribeURL builds the signed opt-out link used in welcome emails.
func unsubscribeURL(baseURL string, secret []byte, listID, email string) string {
	return strings.TrimRight(baseURL, "/") + "/v1/unsubscribe?list_key=" + url.QueryEscape(listID) +
		"&email=" + url.QueryEscape(email) + "&sig=" + unsubscribeSig(secret, listID, email)
}

type mailKind string

const (
	confirmationMail mailKind = "confirmation"
	welcomeMail      mailKind = "welcome"
)

// markSending records that an email to this contact is on its way.
func markSending(database *sql.DB, listID, email string) {
	if _, err := database.Exec(`UPDATE contacts SET mail_state = 'sending', mail_error = NULL, mail_at = datetime('now')
		WHERE list_id = ? AND email = ?`, listID, email); err != nil {
		log.Printf("mail state for %q on list %s: %v", email, listID, err)
	}
}

// deliver runs a send and records how it went. The outcome is dropped if it no
// longer describes the contact: a confirmation that finishes after they have
// confirmed must not look like a failed welcome.
func deliver(database *sql.DB, kind mailKind, listID, email string, send func() error) error {
	state, reason := "sent", sql.NullString{}
	err := send()
	if err != nil {
		state, reason = "failed", sql.NullString{String: err.Error(), Valid: true}
		log.Printf("%s email to %q on list %s failed: %v", kind, email, listID, err)
	}
	stillApplies := `status != 'confirmed'`
	if kind == welcomeMail {
		stillApplies = `status != 'pending'`
	}
	if _, dbErr := database.Exec(`UPDATE contacts SET mail_state = ?, mail_error = ?, mail_at = datetime('now')
		WHERE list_id = ? AND email = ? AND `+stillApplies, state, reason, listID, email); dbErr != nil {
		log.Printf("mail state for %q on list %s: %v", email, listID, dbErr)
	}
	return err
}
