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

// TestStreamStartedAtMySQL covers #72: the account streams API and the start
// response expose the persisted live transition time as RFC 3339.
func TestStreamStartedAtMySQL(t *testing.T) {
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
	if _, err = db.Exec("INSERT INTO accounts(id,email,created_at) VALUES (?,?,?)", owner, hex.EncodeToString(owner)+"@started-at.test", now); err != nil {
		t.Fatal(err)
	}
	defer func() {
		db.Exec("DELETE FROM moderation_events WHERE account_id=?", owner)
		db.Exec("DELETE FROM live_streams WHERE creator_id=?", owner)
		db.Exec("DELETE FROM accounts WHERE id=?", owner)
	}()
	token := strings.Repeat("f1", 32)
	if _, err = db.Exec("INSERT INTO account_sessions(token_hash,account_id,expires_at,absolute_expires_at) VALUES (?,?,?,?)", tokenHash(token), owner, now.Add(time.Hour), now.Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec("INSERT INTO broadcaster_applications(account_id,requested_at,approved_at) VALUES (?,?,?)", owner, now, now); err != nil {
		t.Fatal(err)
	}
	v := newVerificationServer(db, &recordingSender{}, testConfig())
	s := &broadcasterServer{p: &passkeyServer{verification: v}, relayAuthKey: bytes.Repeat([]byte{0x71}, 32)}
	mux := http.NewServeMux()
	s.routes(mux)
	call := func(method, path, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Origin", v.config.Origin)
		r.AddCookie(&http.Cookie{Name: sessionCookie, Value: token})
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}
	type streamPayload struct {
		ID        string  `json:"id"`
		State     string  `json:"state"`
		StartedAt *string `json:"startedAt"`
	}
	decodeStream := func(w *httptest.ResponseRecorder) streamPayload {
		t.Helper()
		var payload streamPayload
		if err = json.Unmarshal(w.Body.Bytes(), &payload); err != nil {
			t.Fatalf("decode %s: %v", w.Body.String(), err)
		}
		return payload
	}
	decodeStreams := func(w *httptest.ResponseRecorder) []streamPayload {
		t.Helper()
		var payload []streamPayload
		if err = json.Unmarshal(w.Body.Bytes(), &payload); err != nil {
			t.Fatalf("decode %s: %v", w.Body.String(), err)
		}
		return payload
	}
	findStream := func(id string) (streamPayload, bool) {
		t.Helper()
		for _, payload := range decodeStreams(call("GET", "/account/streams", "")) {
			if payload.ID == id {
				return payload, true
			}
		}
		return streamPayload{}, false
	}
	// A stream without a recorded start omits startedAt.
	readyID := strings.Repeat("ab", 16)
	if w := call("POST", "/streams", `{"id":"`+readyID+`","title":"Ready only"}`); w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	id := strings.Repeat("ac", 16)
	if w := call("POST", "/streams", `{"id":"`+id+`","title":"Started at"}`); w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	if ready, ok := findStream(readyID); !ok || ready.StartedAt != nil {
		t.Fatalf("ready streams must not expose startedAt: %+v", ready)
	}
	created := decodeStream(call("POST", "/streams", `{"id":"`+id+`","title":"Started at"}`))
	if created.StartedAt != nil {
		t.Fatal("create response must not expose startedAt before start")
	}
	started := decodeStream(call("POST", "/streams/"+id+"/start", "{}"))
	if started.State != "live" || started.StartedAt == nil {
		t.Fatalf("start response missing startedAt: %+v", started)
	}
	first, parseErr := time.Parse(time.RFC3339, *started.StartedAt)
	if parseErr != nil {
		t.Fatalf("startedAt is not RFC 3339: %q", *started.StartedAt)
	}
	if _, offset := first.Zone(); offset != 0 && !strings.HasSuffix(*started.StartedAt, "Z") {
		t.Fatalf("startedAt must carry a timezone: %q", *started.StartedAt)
	}
	// Retry of the start must keep the persisted transition time.
	retried := decodeStream(call("POST", "/streams/"+id+"/start", "{}"))
	if retried.StartedAt == nil || *retried.StartedAt != *started.StartedAt {
		t.Fatalf("start retry changed startedAt: %v -> %v", *started.StartedAt, retried.StartedAt)
	}
	// A reload returns the same value for the live stream.
	if reloaded, ok := findStream(id); !ok || reloaded.StartedAt == nil || *reloaded.StartedAt != *started.StartedAt {
		t.Fatalf("reload changed startedAt: %+v", reloaded)
	}
	// The value stays available after the stream ends.
	if w := call("POST", "/streams/"+id+"/end", "{}"); w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	if ended, ok := findStream(id); !ok || ended.StartedAt == nil || *ended.StartedAt != *started.StartedAt {
		t.Fatalf("ended stream lost startedAt: %+v", ended)
	}
}
