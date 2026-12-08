package main

import (
	"bytes"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func TestStreamSourcesMySQL(t *testing.T) {
	dsn := os.Getenv("MYSQL_TEST_DSN")
	if dsn == "" {
		t.Skip("MYSQL_TEST_DSN not configured")
	}
	db, err := sql.Open("mysql", dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	now := time.Now().UTC()
	owner := bytes.Repeat([]byte{0xf1}, 32)
	guest := bytes.Repeat([]byte{0xf2}, 32)
	for i, account := range [][]byte{owner, guest} {
		if _, err = db.Exec("INSERT INTO accounts(id,email,created_at) VALUES (?,?,?)", account, hex.EncodeToString(account)+"@sources.test", now); err != nil {
			t.Fatal(err)
		}
		defer db.Exec("DELETE FROM accounts WHERE id=?", account)
		token := strings.Repeat([]string{"f1", "f2"}[i], 32)
		if _, err = db.Exec("INSERT INTO account_sessions(token_hash,account_id,expires_at,absolute_expires_at) VALUES (?,?,?,?)", tokenHash(token), account, now.Add(time.Hour), now.Add(time.Hour)); err != nil {
			t.Fatal(err)
		}
	}
	id := bytes.Repeat([]byte{0xf3}, 16)
	if _, err = db.Exec("INSERT INTO live_streams(id,creator_id,title,state,created_at,started_at) VALUES (?,?,?,?,?,?)", id, owner, "Source test", "live", now, now); err != nil {
		t.Fatal(err)
	}
	defer db.Exec("DELETE FROM live_streams WHERE id=?", id)
	guestNamespace := "mitemau/streams/" + hex.EncodeToString(id) + "/publishers/" + hex.EncodeToString(guest) + "/session"
	if _, err = db.Exec("INSERT INTO stream_participants(stream_id,account_id,joined_at,publisher_namespace,publisher_seen_at,publishing_state) VALUES (?,?,?,?,?,?)", id, guest, now, guestNamespace, now, "publishing"); err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec("INSERT INTO stream_participants(stream_id,account_id,joined_at) VALUES (?,?,?)", id, owner, now); err != nil {
		t.Fatal(err)
	}
	v := newVerificationServer(db, &recordingSender{}, testConfig())
	s := &broadcasterServer{p: &passkeyServer{verification: v}, relayAuthKey: bytes.Repeat([]byte{0x71}, 32), publicCache: newPublicCache(0)}
	mux := http.NewServeMux()
	s.routes(mux)
	call := func(method, path, token, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Origin", v.config.Origin)
		r.AddCookie(&http.Cookie{Name: sessionCookie, Value: token})
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}
	guestToken := strings.Repeat("f2", 32)
	ownerToken := strings.Repeat("f1", 32)
	sourcePath := "/streams/" + hex.EncodeToString(id) + "/sources"

	if w := call("POST", sourcePath, ownerToken, `{"screen":true}`); w.Code != 409 {
		t.Fatal("non-publishing participant updated sources", w.Code, w.Body.String())
	}
	if w := call("POST", sourcePath, guestToken, `{"screen":true}`); w.Code != 200 {
		t.Fatal("screen on", w.Code, w.Body.String())
	}
	read := func() streamParticipant {
		w := call("GET", "/public/streams/"+hex.EncodeToString(id), "", "")
		if w.Code != 200 {
			t.Fatal("public stream", w.Code, w.Body.String())
		}
		var result struct {
			Participants []streamParticipant `json:"participants"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
		for _, participant := range result.Participants {
			if participant.AccountID == hex.EncodeToString(guest) {
				return participant
			}
		}
		t.Fatal("guest missing from public participants")
		return streamParticipant{}
	}
	if participant := read(); !participant.ScreenActive {
		t.Fatal("screen active was not published")
	}
	if w := call("POST", sourcePath, guestToken, `{"screen":true}`); w.Code != 200 {
		t.Fatal("idempotent screen on", w.Code, w.Body.String())
	}
	if w := call("POST", sourcePath, guestToken, `{"screen":false}`); w.Code != 200 {
		t.Fatal("screen off", w.Code, w.Body.String())
	}
	if participant := read(); participant.ScreenActive {
		t.Fatal("screen inactive was not published")
	}
}
