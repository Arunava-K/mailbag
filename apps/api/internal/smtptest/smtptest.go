// Package smtptest is a tiny SMTP server on 127.0.0.1 for tests.
package smtptest

import (
	"net"
	"net/textproto"
	"strings"
	"sync"
	"testing"
	"time"
)

// Message is one accepted delivery.
type Message struct {
	From, To string
	Data     string // headers and body, with \n line ends
}

type Server struct {
	Host, Port string

	mu       sync.Mutex
	messages []Message
	refusal  string
	hang     bool
	delay    time.Duration
	open     int
	peak     int
}

// Start listens until the test ends.
func Start(t testing.TB) *Server {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("smtptest: %v", err)
	}
	done := make(chan struct{})
	t.Cleanup(func() { close(done); l.Close() })
	s := &Server{}
	s.Host, s.Port, _ = net.SplitHostPort(l.Addr().String())
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				return
			}
			go s.serve(c, done)
		}
	}()
	return s
}

// Refuse makes the server reject every recipient with this reply ("" accepts).
func (s *Server) Refuse(reply string) { s.set(func() { s.refusal = reply }) }

// Hang makes new connections get no greeting at all.
func (s *Server) Hang() { s.set(func() { s.hang = true }) }

// Delay holds each message this long before accepting it.
func (s *Server) Delay(d time.Duration) { s.set(func() { s.delay = d }) }

func (s *Server) Messages() []Message {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]Message(nil), s.messages...)
}

// Peak is the most connections that were open at once.
func (s *Server) Peak() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.peak
}

func (s *Server) set(f func()) {
	s.mu.Lock()
	defer s.mu.Unlock()
	f()
}

func (s *Server) serve(c net.Conn, done chan struct{}) {
	defer c.Close()
	s.mu.Lock()
	hang := s.hang
	s.open++
	s.peak = max(s.peak, s.open)
	s.mu.Unlock()
	// Counted down before the client can hear it is finished, so Peak isn't
	// inflated by a connection that is only closing.
	closed := false
	leave := func() {
		if !closed {
			closed = true
			s.set(func() { s.open-- })
		}
	}
	defer leave()
	if hang {
		<-done
		return
	}
	tp := textproto.NewConn(c)
	var m Message
	reply := func(line string) { _ = tp.PrintfLine("%s", line) }
	reply("220 smtptest")
	for {
		line, err := tp.ReadLine()
		if err != nil {
			return
		}
		s.mu.Lock()
		refusal, delay := s.refusal, s.delay
		s.mu.Unlock()
		verb := strings.ToUpper(line)
		switch {
		case strings.HasPrefix(verb, "MAIL FROM:"):
			m.From = address(line)
			reply("250 ok")
		case strings.HasPrefix(verb, "RCPT TO:"):
			m.To = address(line)
			if refusal != "" {
				reply(refusal)
			} else {
				reply("250 ok")
			}
		case verb == "DATA":
			reply("354 go on")
			data, err := tp.ReadDotBytes()
			if err != nil {
				return
			}
			time.Sleep(delay)
			m.Data = string(data)
			s.set(func() { s.messages = append(s.messages, m) })
			leave()
			reply("250 accepted")
		case verb == "QUIT":
			reply("221 bye")
			return
		default:
			reply("250 ok")
		}
	}
}

func address(line string) string {
	_, rest, _ := strings.Cut(line, "<")
	addr, _, _ := strings.Cut(rest, ">")
	return addr
}
