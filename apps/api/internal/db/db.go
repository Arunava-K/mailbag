package db

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"

	"mailbag/internal/config"

	_ "github.com/tursodatabase/libsql-client-go/libsql"
	_ "modernc.org/sqlite"
)

var statements = []string{
	`CREATE TABLE IF NOT EXISTS lists (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'newsletter',
  sender_name TEXT NOT NULL DEFAULT '',
  sender_email TEXT NOT NULL DEFAULT '',
  provider TEXT NOT NULL DEFAULT 'smtp',
  welcome_subject TEXT NOT NULL DEFAULT '',
  welcome_body TEXT NOT NULL DEFAULT '',
  confirm_redirect TEXT NOT NULL DEFAULT '',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
)`,
	`CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  list_id TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  position INTEGER NOT NULL DEFAULT 0,
  metadata TEXT NOT NULL DEFAULT '{}',
  confirmed_at DATETIME,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(list_id, email)
)`,
	`CREATE INDEX IF NOT EXISTS idx_contacts_list ON contacts(list_id)`,
	`CREATE TABLE IF NOT EXISTS tokens (
  token TEXT PRIMARY KEY,
  list_id TEXT NOT NULL,
  email TEXT NOT NULL,
  expires_at DATETIME NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
)`,
	`CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
)`,
}

// Open uses Turso when TURSO_DATABASE_URL is set, else local SQLite file.
// Keeps database/sql so handlers stay unchanged.
func Open(cfg config.Config) (*sql.DB, error) {
	var database *sql.DB
	var err error
	if cfg.TursoURL != "" {
		url := strings.TrimSpace(cfg.TursoURL)
		// libsql driver expects authToken as query param.
		if cfg.TursoToken != "" && !strings.Contains(url, "authToken=") {
			sep := "?"
			if strings.Contains(url, "?") {
				sep = "&"
			}
			url += sep + "authToken=" + cfg.TursoToken
		}
		database, err = sql.Open("libsql", url)
		if err != nil {
			return nil, err
		}
		database.SetMaxOpenConns(10)
	} else {
		if err := os.MkdirAll(cfg.DataDir, 0o755); err != nil {
			return nil, err
		}
		path := filepath.Join(cfg.DataDir, "mailbag.db")
		database, err = sql.Open("sqlite", path)
		if err != nil {
			return nil, err
		}
		database.SetMaxOpenConns(1)
	}
	if err := EnsureSchema(database); err != nil {
		return nil, err
	}
	return database, nil
}

// EnsureSchema creates tables if missing. Open calls it; tests use it directly
// on a throwaway database.
func EnsureSchema(database *sql.DB) error {
	for _, s := range statements {
		if _, err := database.Exec(s); err != nil {
			return fmt.Errorf("schema: %w", err)
		}
	}
	for _, c := range [][3]string{
		{"contacts", "unsubscribed_at", "DATETIME"},
		{"contacts", "mail_state", "TEXT"},
		{"contacts", "mail_error", "TEXT"},
		{"contacts", "mail_at", "DATETIME"},
		{"tokens", "used_at", "DATETIME"},
	} {
		if err := addColumnIfMissing(database, c[0], c[1], c[2]); err != nil {
			return err
		}
	}
	// Older builds wrote expires_at from Go time values, which SQLite can't
	// reliably compare. It was always 48 hours after created_at.
	if _, err := database.Exec(`UPDATE tokens SET expires_at = datetime(created_at, '+48 hours')
		WHERE expires_at IS NOT datetime(expires_at)`); err != nil {
		return fmt.Errorf("schema: token expiry: %w", err)
	}
	return seedSettings(database)
}

// seedSettings stores the values that must survive restarts. OR IGNORE keeps
// whatever got there first, so instances booting together agree; readers
// always take what is stored.
func seedSettings(database *sql.DB) error {
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return fmt.Errorf("schema: link secret: %w", err)
	}
	// Signs unsubscribe links. Kept here, not derived from ADMIN_API_KEY, so
	// rotating the key doesn't break links in old emails.
	if _, err := database.Exec(`INSERT OR IGNORE INTO settings(key, value) VALUES('link_secret', ?)`,
		hex.EncodeToString(secret)); err != nil {
		return fmt.Errorf("schema: link secret: %w", err)
	}
	// Contacts older than this may still hold unsigned unsubscribe links.
	if _, err := database.Exec(`INSERT OR IGNORE INTO settings(key, value) VALUES('signed_links_since', datetime('now'))`); err != nil {
		return fmt.Errorf("schema: signed_links_since: %w", err)
	}
	return nil
}

// addColumnIfMissing is an idempotent ALTER TABLE ADD COLUMN: existing local
// SQLite and Turso databases already have the table, and SQLite has no
// "ADD COLUMN IF NOT EXISTS". The column is nullable.
func addColumnIfMissing(database *sql.DB, table, column, decl string) error {
	rows, err := database.Query(`PRAGMA table_info(` + table + `)`)
	if err != nil {
		return fmt.Errorf("schema: table_info: %w", err)
	}
	found := false
	for rows.Next() {
		var cid, notnull, pk int
		var name, typ string
		var dflt sql.NullString
		if err := rows.Scan(&cid, &name, &typ, &notnull, &dflt, &pk); err != nil {
			rows.Close()
			return fmt.Errorf("schema: table_info scan: %w", err)
		}
		if strings.EqualFold(name, column) {
			found = true
		}
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return fmt.Errorf("schema: table_info: %w", err)
	}
	rows.Close() // release the connection before the ALTER (SQLite uses one)
	if found {
		return nil
	}
	if _, err := database.Exec(`ALTER TABLE ` + table + ` ADD COLUMN ` + column + ` ` + decl); err != nil {
		return fmt.Errorf("schema: add %s.%s: %w", table, column, err)
	}
	return nil
}

// PurgeOldTokens removes confirm links 30 days after they expire. Until then
// an old link can still explain itself and offer a new one. main runs it at
// boot and hourly.
func PurgeOldTokens(database *sql.DB) {
	_, _ = database.Exec(`DELETE FROM tokens WHERE expires_at <= datetime('now', '-30 days')`)
}

// FailInterruptedSends marks sends that a restart cut off, so they don't sit
// at "sending" for ever. main runs it at boot.
func FailInterruptedSends(database *sql.DB) {
	if _, err := database.Exec(`UPDATE contacts SET mail_state = 'failed',
		mail_error = 'The server restarted before this email went out', mail_at = datetime('now')
		WHERE mail_state = 'sending'`); err != nil {
		log.Printf("db: fail interrupted sends: %v", err)
	}
}
