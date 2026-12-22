package mailer

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	"net/mail"
	"net/textproto"
	"strings"
	"time"
)

type message struct {
	fromName, from, to  string
	subject, html, text string
	unsubscribe         string // one-click opt-out link, welcome mail only
}

// oneHeaderLine keeps names and subjects from starting a header of their own,
// and short enough to stay inside SMTP's line limit.
func oneHeaderLine(s string, max int) string {
	s = strings.NewReplacer("\r", " ", "\n", " ").Replace(s)
	if r := []rune(s); len(r) > max {
		s = string(r[:max])
	}
	return s
}

// writeHeader folds a long value at its spaces.
func writeHeader(b *bytes.Buffer, name, value string) {
	b.WriteString(name + ":")
	n := len(name) + 1
	for _, word := range strings.Split(value, " ") {
		if word != "" && n > len(name)+1 && n+1+len(word) > 76 {
			b.WriteString("\r\n")
			n = 0
		}
		b.WriteString(" " + word)
		n += 1 + len(word)
	}
	b.WriteString("\r\n")
}

// encode builds a multipart/alternative message. Quoted-printable keeps every
// body line short, whatever the owner's HTML looks like.
func (msg message) encode(from, to *mail.Address) ([]byte, error) {
	var body bytes.Buffer
	parts := multipart.NewWriter(&body)
	for _, p := range []struct{ kind, content string }{{"text/plain", msg.text}, {"text/html", msg.html}} {
		w, err := parts.CreatePart(textproto.MIMEHeader{
			"Content-Type":              {p.kind + "; charset=utf-8"},
			"Content-Transfer-Encoding": {"quoted-printable"},
		})
		if err != nil {
			return nil, err
		}
		q := quotedprintable.NewWriter(w)
		if _, err := q.Write([]byte(p.content)); err != nil {
			return nil, err
		}
		if err := q.Close(); err != nil {
			return nil, err
		}
	}
	if err := parts.Close(); err != nil {
		return nil, err
	}

	name := msg.fromName
	if name == "" {
		name = from.Name
	}
	id := make([]byte, 16)
	if _, err := rand.Read(id); err != nil {
		return nil, err
	}
	domain := from.Address[strings.LastIndex(from.Address, "@")+1:]

	var b bytes.Buffer
	writeHeader(&b, "From", (&mail.Address{Name: oneHeaderLine(name, 100), Address: from.Address}).String())
	writeHeader(&b, "To", (&mail.Address{Address: to.Address}).String())
	writeHeader(&b, "Subject", mime.QEncoding.Encode("utf-8", oneHeaderLine(msg.subject, 250)))
	writeHeader(&b, "Date", time.Now().Format(time.RFC1123Z))
	writeHeader(&b, "Message-ID", "<"+hex.EncodeToString(id)+"@"+domain+">")
	writeHeader(&b, "MIME-Version", "1.0")
	if msg.unsubscribe != "" {
		writeHeader(&b, "List-Unsubscribe", "<"+oneHeaderLine(msg.unsubscribe, 900)+">")
		writeHeader(&b, "List-Unsubscribe-Post", "List-Unsubscribe=One-Click")
	}
	writeHeader(&b, "Content-Type", `multipart/alternative; boundary="`+parts.Boundary()+`"`)
	b.WriteString("\r\n")
	b.Write(body.Bytes())
	return b.Bytes(), nil
}
