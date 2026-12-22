package handlers

import (
	"bytes"
	"html/template"
	"log"
	"net/http"
)

// The pages subscribers land on from their email. They carry the list's name
// and no branding of ours, load nothing from elsewhere and run no scripts.
// Colours are the dashboard's (apps/dashboard/src/index.css).
var pageTemplate = template.Must(template.New("page").Parse(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>{{.Heading}}</title>
<style>
:root{--bg:#fff;--text:#18181b;--muted:#5d5d66;--ink:#1b1b1f;--on-ink:#fff;--fill:rgb(20 20 30/.05);--brand:#f0610d}
@media (prefers-color-scheme:dark){:root{--bg:#17171a;--text:#f3f3f5;--muted:#adadb7;--ink:#f3f3f5;--on-ink:#18181b;--fill:rgb(255 255 255/.08);--brand:#ff7526}}
*{box-sizing:border-box;margin:0}
body{background:var(--bg);color:var(--text);font:1rem/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-text-size-adjust:100%}
main{display:flex;flex-direction:column;justify-content:center;max-width:25.5rem;min-height:100vh;min-height:100svh;margin:0 auto;padding:2rem min(1.5rem,7vw) 14vh;overflow-wrap:anywhere}
.list{margin-bottom:.5rem;color:var(--muted);font-size:.875rem;font-weight:500}
h1{font-size:min(1.5rem,11vw);font-weight:680;line-height:1.2;letter-spacing:-.022em;text-wrap:balance}
.text{margin-top:.625rem;color:var(--muted);text-wrap:pretty}
.ask{margin-top:2rem;font-weight:550}
form{margin-top:1.75rem}
.ask+form{margin-top:.75rem}
button{width:100%;min-height:3rem;padding:.625rem min(1.5rem,5vw);border:0;border-radius:.625rem;background:var(--ink);color:var(--on-ink);font:inherit;font-weight:600;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent;transition:transform .14s cubic-bezier(.23,1,.32,1),opacity .14s}
button.quiet{background:var(--fill);color:var(--text)}
button:focus-visible{outline:2px solid var(--brand);outline-offset:2px}
button:active{transform:scale(.97)}
@media (hover:hover){button:hover{opacity:.88}}
@media (min-width:30rem){button{width:auto;min-width:11rem}}
@media (prefers-reduced-motion:reduce){button{transition:none}}
.small{margin-top:1rem;color:var(--muted);font-size:.875rem;text-wrap:pretty}
</style>
</head>
<body>
<main>
{{with .List}}<p class="list">{{.}}</p>
{{end}}<h1>{{.Heading}}</h1>
{{with .Text}}<p class="text">{{.}}</p>
{{end}}{{with .Ask}}<p class="ask">{{.}}</p>
{{end}}{{with .Form}}<form method="post" action="{{.Action}}">
{{range $name, $value := .Fields}}<input type="hidden" name="{{$name}}" value="{{$value}}">
{{end}}<button type="submit"{{if .Quiet}} class="quiet"{{end}}>{{.Button}}</button>
</form>
{{end}}{{with .Small}}<p class="small">{{.}}</p>
{{end}}</main>
</body>
</html>
`))

type page struct {
	Status                          int
	List, Heading, Text, Ask, Small string
	Form                            *pageForm
}

// pageForm posts back to us. Action is relative, so a path prefix in front of
// the API survives.
type pageForm struct {
	Action, Button string
	Fields         map[string]string
	Quiet          bool
}

// privateHeaders goes on every response to a link from an email: the address
// is a secret, and nothing about it should be cached, indexed or passed on.
// No form-action in the CSP: browsers apply it to the redirect that follows a
// form, which would break confirm_redirect.
func privateHeaders(w http.ResponseWriter) {
	h := w.Header()
	h.Set("Cache-Control", "no-store")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("X-Robots-Tag", "noindex")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'")
}

func render(w http.ResponseWriter, p page) {
	var b bytes.Buffer
	if err := pageTemplate.Execute(&b, p); err != nil {
		log.Printf("page %q: %v", p.Heading, err)
		http.Error(w, "Something went wrong", http.StatusInternalServerError)
		return
	}
	privateHeaders(w)
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	if p.Status != 0 {
		w.WriteHeader(p.Status)
	}
	_, _ = w.Write(b.Bytes())
}

// seeOther sends the browser on after a form post. A relative location is
// written as is (http.Redirect would resolve it and lose any path prefix).
func seeOther(w http.ResponseWriter, location string) {
	privateHeaders(w)
	w.Header().Set("Location", location)
	w.WriteHeader(http.StatusSeeOther)
}

var (
	errorPage = page{Status: http.StatusInternalServerError, Heading: "Something went wrong",
		Text: "Please try again in a moment."}
	busyPage = page{Status: http.StatusTooManyRequests, Heading: "Too many tries",
		Text: "Wait a minute, then try again."}
	unknownLinkPage = page{Status: http.StatusNotFound, Heading: "This link doesn't work",
		Text: "It may be incomplete, or the signup was removed. Try the link in your latest email, or sign up again."}
	refusedLinkPage = page{Status: http.StatusForbidden, Heading: "This link doesn't work",
		Text: "Use the unsubscribe link at the bottom of your latest email."}
)

func confirmPage(list, email, token string, waitlist bool) page {
	p := page{List: list, Heading: "Confirm your subscription", Text: email + " will get email from " + list + ".",
		Small: "Didn't sign up? Close this page and nothing happens.",
		Form:  &pageForm{Action: "confirm", Button: "Confirm", Fields: map[string]string{"token": token}}}
	if waitlist {
		p.Heading, p.Text = "Confirm your place", email+" will join "+list+"."
	}
	return p
}

func confirmedPage(list, email string, waitlist bool) page {
	p := page{List: list, Heading: "You're confirmed", Text: email + " is subscribed to " + list + ".",
		Small: "You can close this page."}
	if waitlist {
		p.Text = email + " is on " + list + "."
	}
	return p
}

func goneQuietPage(list string) page {
	return page{List: list, Heading: "You're unsubscribed", Text: "To come back, sign up again."}
}

func expiredPage(list, email, token string) page {
	return page{Status: http.StatusGone, List: list, Heading: "This link has expired",
		Text: "Links work for 48 hours. We can send a new one to " + email + ".",
		Form: &pageForm{Action: "confirm/resend", Button: "Send a new link", Fields: map[string]string{"token": token}}}
}

func newLinkSentPage(list, email string) page {
	return page{List: list, Heading: "Check your inbox", Text: "We've sent a new link to " + email + "."}
}

func unsubscribePage(list, email string, fields map[string]string) page {
	return page{List: list, Heading: "Unsubscribe?", Text: email + " will stop getting email from " + list + ".",
		Form: &pageForm{Action: "unsubscribe", Button: "Unsubscribe", Fields: fields}}
}

// unsubscribedPage offers the way back only when undo is non-nil.
func unsubscribedPage(list, email string, undo map[string]string) page {
	name := list
	if name == "" {
		name = "this list"
	}
	p := page{List: list, Heading: "You're unsubscribed", Text: email + " won't get any more email from " + name + "."}
	if undo != nil {
		p.Ask = "Changed your mind?"
		p.Form = &pageForm{Action: "unsubscribe", Button: "Subscribe again", Fields: undo, Quiet: true}
	}
	return p
}

func resubscribedPage(list, email string) page {
	return page{List: list, Heading: "You're subscribed again", Text: email + " is subscribed to " + list + ".",
		Small: "You can close this page."}
}
