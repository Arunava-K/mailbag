package mailer

import (
	"html"
	"html/template"
	"regexp"
	"strings"
)

// Inline styles only, and no text or background colour on the body, so mail
// clients can apply their own light or dark theme. The button's border keeps
// its edge visible on a dark one.
var confirmHTML = template.Must(template.New("confirm").Parse(`<div style="max-width:480px;margin:0 auto;padding:24px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:16px;line-height:1.5;overflow-wrap:anywhere">
<p style="margin:0 0 24px">You asked to sign up for <strong>{{.List}}</strong>. Confirm that it was you.</p>
<p style="margin:0 0 24px"><a href="{{.URL}}" style="display:inline-block;padding:13px 22px;border:1px solid #6b6b75;border-radius:10px;background-color:#1b1b1f;color:#ffffff;font-weight:600;text-decoration:none">Confirm subscription</a></p>
<p style="margin:0 0 24px;font-size:13px;color:#7c7c86">Or open this link:<br><a href="{{.URL}}" style="color:#7c7c86;word-break:break-all">{{.URL}}</a></p>
<p style="margin:0;font-size:13px;color:#7c7c86">This link works for 48 hours. If you didn't sign up, ignore this email.</p>
</div>`))

func confirmBody(listName, confirmURL string) (htmlBody, text string, err error) {
	var b strings.Builder
	if err := confirmHTML.Execute(&b, struct{ List, URL string }{listName, confirmURL}); err != nil {
		return "", "", err
	}
	text = "You asked to sign up for " + listName + ". Confirm that it was you:\n\n" +
		confirmURL + "\n\nThis link works for 48 hours. If you didn't sign up, ignore this email.\n"
	return b.String(), text, nil
}

func unsubscribeFooter(url string) string {
	return `<hr><p style="font-size:12px;color:#888"><a href="` + html.EscapeString(url) + `">Unsubscribe</a></p>`
}

var (
	hidden     = regexp.MustCompile(`(?is)<!--.*?-->|<(head|style|script|title)\b[^>]*>.*?</(head|style|script|title)\s*>`)
	spaces     = regexp.MustCompile(`\s+`)
	anchor     = regexp.MustCompile(`(?i)<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>(.*?)</a\s*>`)
	listItem   = regexp.MustCompile(`(?i)<li\b[^>]*>`)
	lineBreak  = regexp.MustCompile(`(?i)<br\b[^>]*>|</(li|tr)\s*>`)
	blockBreak = regexp.MustCompile(`(?i)<hr\b[^>]*>|</?(p|div|h[1-6]|ul|ol|table|blockquote)\b[^>]*>`)
	anyTag     = regexp.MustCompile(`</?[a-zA-Z!][^>]*>`)
	blankLines = regexp.MustCompile(`\n{3,}`)
)

// plainText is the text alternative of the owner's HTML: paragraphs and breaks
// become new lines and links keep their address.
func plainText(s string) string {
	s = hidden.ReplaceAllString(s, "")
	s = spaces.ReplaceAllString(s, " ") // line breaks in the source mean nothing
	s = anchor.ReplaceAllStringFunc(s, func(a string) string {
		m := anchor.FindStringSubmatch(a)
		href, label := m[1]+m[2], strings.TrimSpace(anyTag.ReplaceAllString(m[3], ""))
		if label == "" || label == href || "mailto:"+label == href {
			return href
		}
		return label + " (" + href + ")"
	})
	s = listItem.ReplaceAllString(s, "- ")
	s = lineBreak.ReplaceAllString(s, "\n")
	s = blockBreak.ReplaceAllString(s, "\n\n")
	s = html.UnescapeString(anyTag.ReplaceAllString(s, ""))
	lines := strings.Split(s, "\n")
	for i, l := range lines {
		lines[i] = strings.TrimSpace(l)
	}
	s = blankLines.ReplaceAllString(strings.Join(lines, "\n"), "\n\n")
	return strings.TrimSpace(s) + "\n"
}
