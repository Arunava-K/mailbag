package mailer

import (
	"errors"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"net/mail"
	"strings"
	"sync"
	"testing"
	"time"

	"mailbag/internal/config"
	"mailbag/internal/smtptest"
)

func testMailer(t *testing.T) (*Mailer, *smtptest.Server) {
	t.Helper()
	s := smtptest.Start(t)
	return New(config.Config{SMTPHost: s.Host, SMTPPort: s.Port, SMTPFrom: "Fallback <hello@test.dev>"}), s
}

// parts returns the message headers and its decoded bodies by content type.
func parts(t *testing.T, data string) (mail.Header, map[string]string) {
	t.Helper()
	for _, line := range strings.Split(data, "\n") {
		if len(line) > 998 {
			t.Fatalf("line of %d characters", len(line))
		}
	}
	msg, err := mail.ReadMessage(strings.NewReader(data))
	if err != nil {
		t.Fatalf("read message: %v", err)
	}
	kind, params, err := mime.ParseMediaType(msg.Header.Get("Content-Type"))
	if err != nil || kind != "multipart/alternative" {
		t.Fatalf("content type %q: %v", kind, err)
	}
	out := map[string]string{}
	r := multipart.NewReader(msg.Body, params["boundary"])
	for {
		p, err := r.NextPart() // decodes quoted-printable
		if err == io.EOF {
			return msg.Header, out
		}
		if err != nil {
			t.Fatalf("part: %v", err)
		}
		kind, _, _ := mime.ParseMediaType(p.Header.Get("Content-Type"))
		b, err := io.ReadAll(p)
		if err != nil {
			t.Fatalf("part body: %v", err)
		}
		out[kind] = strings.ReplaceAll(string(b), "\r\n", "\n")
	}
}

func TestWelcomeMessageFormat(t *testing.T) {
	m, s := testMailer(t)
	long := "<p>" + strings.Repeat("é", 5000) + "</p>\n.\n<p>Read <a href=\"https://x.co/a?b=1&amp;c=2\">the guide</a><br>today.</p>"
	subject := "Grüße und willkommen, " + strings.Repeat("schön ", 20)
	unsub := "http://api.test/v1/unsubscribe?list_key=pk&email=a%40x.co&sig=abc"
	err := m.SendWelcome("smtp", "a@x.co", "Zoë\r\nBcc: evil@x.co", "news@test.dev", subject+"\r\nBcc: evil@x.co", long, unsub)
	if err != nil {
		t.Fatal(err)
	}
	got := s.Messages()[0]
	if got.From != "news@test.dev" || got.To != "a@x.co" {
		t.Fatalf("envelope %q -> %q", got.From, got.To)
	}
	header, bodies := parts(t, got.Data)
	if header.Get("Bcc") != "" {
		t.Fatal("header injected")
	}
	decoded, err := new(mime.WordDecoder).DecodeHeader(header.Get("Subject"))
	if err != nil || decoded != subject+"  Bcc: evil@x.co" {
		t.Fatalf("subject = %q, %v", decoded, err)
	}
	from, err := header.AddressList("From")
	if err != nil || len(from) != 1 || from[0].Name != "Zoë  Bcc: evil@x.co" || from[0].Address != "news@test.dev" {
		t.Fatalf("from = %v, %v", from, err)
	}
	if _, err := header.Date(); err != nil {
		t.Fatalf("date: %v", err)
	}
	if !strings.HasSuffix(header.Get("Message-Id"), "@test.dev>") || header.Get("Mime-Version") != "1.0" {
		t.Fatalf("headers: %v", header)
	}
	if strings.ReplaceAll(header.Get("List-Unsubscribe"), " ", "") != "<"+unsub+">" ||
		header.Get("List-Unsubscribe-Post") != "List-Unsubscribe=One-Click" {
		t.Fatalf("unsubscribe headers: %v", header)
	}
	// The owner's HTML arrives as written, footer after it.
	if !strings.HasPrefix(bodies["text/html"], long+"<hr>") || !strings.Contains(bodies["text/html"], "Unsubscribe</a>") {
		t.Fatalf("html part changed: %.200q", bodies["text/html"])
	}
	for _, want := range []string{"Read the guide (https://x.co/a?b=1&c=2)\ntoday.", "Unsubscribe (" + unsub + ")"} {
		if !strings.Contains(bodies["text/plain"], want) {
			t.Fatalf("text part lacks %q: %q", want, bodies["text/plain"][len(bodies["text/plain"])-300:])
		}
	}
}

func TestConfirmMessage(t *testing.T) {
	m, s := testMailer(t)
	link := "http://api.test/v1/confirm?token=abc123"
	if err := m.SendConfirm("smtp", "bob <a@x.co>", "", "", link, `<img src=x> & "Co"`); err != nil {
		t.Fatal(err)
	}
	got := s.Messages()[0]
	if got.From != "hello@test.dev" || got.To != "a@x.co" {
		t.Fatalf("envelope %q -> %q", got.From, got.To)
	}
	header, bodies := parts(t, got.Data)
	if header.Get("Subject") != `Confirm your subscription to <img src=x> & "Co"` || header.Get("List-Unsubscribe") != "" {
		t.Fatalf("headers: %v", header)
	}
	html := bodies["text/html"]
	for _, want := range []string{"&lt;img src=x&gt;", "Confirm subscription", `href="` + link + `"`, "48 hours"} {
		if !strings.Contains(html, want) {
			t.Fatalf("html lacks %q: %s", want, html)
		}
	}
	if strings.Contains(html, "<img") || !strings.Contains(bodies["text/plain"], link) {
		t.Fatalf("bodies: %v", bodies)
	}
}

func TestRefusal(t *testing.T) {
	m, s := testMailer(t)
	s.Refuse("554 blocked http://api.test/v1/confirm?token=abc123 " + strings.Repeat("x", 400))
	err := m.SendConfirm("smtp", "a@x.co", "", "", "http://api.test/v1/confirm?token=abc123", "L")
	if err == nil || !strings.HasPrefix(err.Error(), "554 blocked") {
		t.Fatalf("err = %v", err)
	}
	if strings.Contains(err.Error(), "abc123") || len([]rune(err.Error())) > 300 {
		t.Fatalf("err leaks or is too long: %v", err)
	}
}

func TestPasswordNeedsAuthSupportAndStaysOutOfErrors(t *testing.T) {
	m, s := testMailer(t)
	m.cfg.SMTPUser, m.cfg.SMTPPass = "user", "hunter2secret"
	err := m.SendConfirm("smtp", "a@x.co", "", "", "l", "L")
	if err == nil || !strings.Contains(err.Error(), "doesn't support AUTH") || len(s.Messages()) != 0 {
		t.Fatalf("err = %v", err)
	}
	m.cfg.SMTPUser = ""
	s.Refuse("535 bad password hunter2secret")
	err = m.SendConfirm("smtp", "a@x.co", "", "", "l", "L")
	if err == nil || err.Error() != "535 bad password ***" {
		t.Fatalf("err = %v", err)
	}
}

func TestHangingServerTimesOut(t *testing.T) {
	m, s := testMailer(t)
	m.Timeout = 100 * time.Millisecond
	s.Hang()
	start := time.Now()
	err := m.SendConfirm("smtp", "a@x.co", "", "", "l", "L")
	if !errors.Is(err, ErrTimeout) || time.Since(start) > 3*time.Second {
		t.Fatalf("err = %v after %s", err, time.Since(start))
	}
}

func TestAtMostFourSendsAtOnce(t *testing.T) {
	m, s := testMailer(t)
	s.Delay(30 * time.Millisecond)
	var wg sync.WaitGroup
	for i := 0; i < 16; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := m.SendConfirm("smtp", "a@x.co", "", "", "l", "L"); err != nil {
				t.Error(err)
			}
		}()
	}
	wg.Wait()
	if len(s.Messages()) != 16 || s.Peak() != MaxSends {
		t.Fatalf("sent %d, peak %d", len(s.Messages()), s.Peak())
	}
}

func TestNotConfigured(t *testing.T) {
	m := New(config.Config{})
	for _, provider := range []string{"smtp", "plunk"} {
		if err := m.SendConfirm(provider, "a@x.co", "", "", "l", "L"); err != ErrNotConfigured {
			t.Fatalf("%s: %v", provider, err)
		}
	}
}

type roundTrip func(*http.Request) (*http.Response, error)

func (f roundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestPlunkPayloadAndError(t *testing.T) {
	m := New(config.Config{PlunkAPIKey: "sk_secret", SMTPFrom: "hello@test.dev"})
	var sent string
	m.client.Transport = roundTrip(func(r *http.Request) (*http.Response, error) {
		b, _ := io.ReadAll(r.Body)
		sent = string(b)
		return &http.Response{StatusCode: 401, Body: io.NopCloser(strings.NewReader("bad key\nsk_secret"))}, nil
	})
	err := m.SendWelcome("plunk", "a@x.co", "N", "", "Hi", "<p>x</p>", "u")
	if err == nil || err.Error() != "plunk: status 401 bad key ***" {
		t.Fatalf("err = %v", err)
	}
	if !strings.HasPrefix(sent, `{"body":"\u003cp\u003ex\u003c/p\u003e`) ||
		!strings.HasSuffix(sent, `"from":"hello@test.dev","subject":"Hi","to":"a@x.co"}`) {
		t.Fatalf("payload = %s", sent)
	}
}

func TestPlainText(t *testing.T) {
	in := "<style>p{}</style><h1>Hi &amp; bye</h1>\n<p>One\ntwo.<br/>Three</p><ul><li>a</li><li><a href='https://x.co'>https://x.co</a></li></ul>"
	want := "Hi & bye\n\nOne two.\nThree\n\n- a\n- https://x.co\n"
	if got := plainText(in); got != want {
		t.Fatalf("plainText = %q, want %q", got, want)
	}
}
