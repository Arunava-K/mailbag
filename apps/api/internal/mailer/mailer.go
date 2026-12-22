// Package mailer sends the confirmation and welcome emails.
package mailer

import (
	"bytes"
	"crypto/tls"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/mail"
	"net/smtp"
	"regexp"
	"strings"
	"time"

	"mailbag/internal/config"
)

// MaxSends caps how many emails are in flight at once: mail servers refuse or
// throttle a client that opens hundreds of connections.
const MaxSends = 4

// maxErrorLen is how much of a failure is kept and shown.
const maxErrorLen = 300

// ErrNotConfigured means nobody got an email because there is nothing to send with.
var ErrNotConfigured = errors.New("Sending isn't set up: SMTP_HOST is empty")

// ErrTimeout wraps the errors of sends the mail server never answered. The next
// one would most likely wait just as long.
var ErrTimeout = errors.New("didn't answer in time")

type Mailer struct {
	// DialTimeout bounds connecting to the SMTP server, Timeout the whole
	// conversation after that.
	DialTimeout time.Duration
	Timeout     time.Duration

	cfg    config.Config
	client *http.Client
	slots  chan struct{}
}

func New(cfg config.Config) *Mailer {
	return &Mailer{
		DialTimeout: 10 * time.Second,
		Timeout:     30 * time.Second,
		cfg:         cfg,
		client:      &http.Client{Timeout: 15 * time.Second},
		slots:       make(chan struct{}, MaxSends),
	}
}

// SendConfirm sends the double opt-in mail. provider is per-list ("smtp" or "plunk").
func (m *Mailer) SendConfirm(provider, to, fromName, fromEmail, confirmURL, listName string) error {
	html, text, err := confirmBody(listName, confirmURL)
	if err != nil {
		return err
	}
	return m.send(provider, message{
		fromName: fromName, from: fromEmail, to: to,
		subject: "Confirm your subscription to " + listName,
		html:    html, text: text,
	})
}

// SendWelcome sends the post-confirm welcome mail.
func (m *Mailer) SendWelcome(provider, to, fromName, fromEmail, subject, body, unsubscribeURL string) error {
	if subject == "" {
		subject = "Welcome!"
	}
	if body == "" {
		body = "<p>You're confirmed. Thanks for joining.</p>"
	}
	html := body + unsubscribeFooter(unsubscribeURL)
	return m.send(provider, message{
		fromName: fromName, from: fromEmail, to: to,
		subject: subject, html: html, text: plainText(html),
		unsubscribe: unsubscribeURL,
	})
}

// send is the one way out. Its errors are safe to store, log and show.
func (m *Mailer) send(provider string, msg message) error {
	plunk := provider == "plunk" && m.cfg.PlunkAPIKey != ""
	if !plunk && m.cfg.SMTPHost == "" {
		return ErrNotConfigured
	}
	if msg.from == "" {
		msg.from = m.cfg.SMTPFrom
	}

	m.slots <- struct{}{}
	defer func() { <-m.slots }()

	var err error
	server := "Plunk"
	if plunk {
		err = m.sendPlunk(msg)
	} else {
		server = "The mail server " + net.JoinHostPort(m.cfg.SMTPHost, m.cfg.SMTPPort)
		err = m.sendSMTP(msg)
	}
	var netErr net.Error
	if errors.As(err, &netErr) && netErr.Timeout() {
		return fmt.Errorf("%s %w", server, ErrTimeout)
	}
	if err != nil {
		return m.clean(err)
	}
	return nil
}

var linkSecrets = regexp.MustCompile(`(token|sig)=(3D)?[A-Za-z0-9_-]+`)

// clean makes a one-line error. Servers may quote what they were sent, so
// credentials and the secret parts of links are cut out.
func (m *Mailer) clean(err error) error {
	s := err.Error()
	auth := base64.StdEncoding.EncodeToString([]byte("\x00" + m.cfg.SMTPUser + "\x00" + m.cfg.SMTPPass))
	for _, secret := range []string{auth, m.cfg.SMTPPass, m.cfg.PlunkAPIKey} {
		if len(secret) >= 4 {
			s = strings.ReplaceAll(s, secret, "***")
		}
	}
	s = linkSecrets.ReplaceAllString(s, "$1=***")
	s = strings.Join(strings.Fields(strings.ToValidUTF8(s, "")), " ")
	if r := []rune(s); len(r) > maxErrorLen {
		s = string(r[:maxErrorLen-1]) + "…"
	}
	return errors.New(s)
}

func (m *Mailer) sendSMTP(msg message) error {
	from, err := mail.ParseAddress(msg.from)
	if err != nil {
		return fmt.Errorf("sender address %q isn't valid", msg.from)
	}
	to, err := mail.ParseAddress(msg.to)
	if err != nil {
		return fmt.Errorf("recipient address %q isn't valid", msg.to)
	}
	data, err := msg.encode(from, to)
	if err != nil {
		return err
	}

	host := m.cfg.SMTPHost
	conn, err := net.DialTimeout("tcp", net.JoinHostPort(host, m.cfg.SMTPPort), m.DialTimeout)
	if err != nil {
		return err
	}
	defer conn.Close()
	if err := conn.SetDeadline(time.Now().Add(m.Timeout)); err != nil {
		return err
	}
	tlsConfig := &tls.Config{ServerName: host}
	// Port 465 is implicit TLS; other ports upgrade with STARTTLS if offered.
	implicit := m.cfg.SMTPPort == "465"
	if implicit {
		conn = tls.Client(conn, tlsConfig)
	}
	c, err := smtp.NewClient(conn, host)
	if err != nil {
		return err
	}
	defer c.Close()
	if ok, _ := c.Extension("STARTTLS"); ok && !implicit {
		if err := c.StartTLS(tlsConfig); err != nil {
			return err
		}
	}
	if m.cfg.SMTPUser != "" {
		if ok, _ := c.Extension("AUTH"); !ok {
			return errors.New("smtp: server doesn't support AUTH")
		}
		// PlainAuth refuses to send the password unencrypted except to localhost.
		if err := c.Auth(smtp.PlainAuth("", m.cfg.SMTPUser, m.cfg.SMTPPass, host)); err != nil {
			return err
		}
	}
	if err := c.Mail(from.Address); err != nil {
		return err
	}
	if err := c.Rcpt(to.Address); err != nil {
		return err
	}
	w, err := c.Data()
	if err != nil {
		return err
	}
	if _, err := w.Write(data); err != nil {
		return err
	}
	if err := w.Close(); err != nil {
		return err
	}
	// The server has accepted the message; a failed goodbye doesn't undo that.
	_ = c.Quit()
	return nil
}

func (m *Mailer) sendPlunk(msg message) error {
	payload := map[string]string{
		"from":    msg.from,
		"to":      msg.to,
		"subject": msg.subject,
		"body":    msg.html,
	}
	b, _ := json.Marshal(payload)
	req, err := http.NewRequest("POST", "https://api.useplunk.com/v1/send", bytes.NewReader(b))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+m.cfg.PlunkAPIKey)
	resp, err := m.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 200))
		return fmt.Errorf("plunk: status %d %s", resp.StatusCode, body)
	}
	return nil
}
