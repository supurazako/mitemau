package main

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

type passwordTestEnv struct {
	server *passkeyServer
	mux    *http.ServeMux
	db     *sql.DB
}

func newPasswordTestEnv(t *testing.T) passwordTestEnv {
	t.Helper()
	dsn := os.Getenv("MYSQL_TEST_DSN")
	if dsn == "" {
		t.Skip("MYSQL_TEST_DSN not configured")
	}
	db, err := sql.Open("mysql", dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	v := newVerificationServer(db, &recordingSender{}, testConfig())
	p, err := newPasskeyServer(v)
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	p.routes(mux)
	return passwordTestEnv{server: p, mux: mux, db: db}
}

func passwordRequest(mux http.Handler, method, path, body, ip string, cookie *http.Cookie) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	if body != "" {
		r.Header.Set("Content-Type", "application/json")
	}
	if ip != "" {
		r.RemoteAddr = ip + ":1234"
	}
	if cookie != nil {
		r.AddCookie(cookie)
	}
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, r)
	return w
}

func responseCookie(w *httptest.ResponseRecorder, name string) *http.Cookie {
	for _, cookie := range w.Result().Cookies() {
		if cookie.Name == name {
			return cookie
		}
	}
	return nil
}

func uniqueUsername(prefix string) string {
	return fmt.Sprintf("%s%d", prefix, time.Now().UnixNano()%1_000_000_000_000)
}

func TestPasswordRegistrationAndLoginMySQL(t *testing.T) {
	env := newPasswordTestEnv(t)
	username := uniqueUsername("pw")
	password := "correct horse battery staple"
	t.Cleanup(func() {
		env.db.Exec("DELETE FROM accounts WHERE username=?", username)
		env.db.Exec("DELETE FROM account_profiles WHERE display_id=?", username)
	})

	w := passwordRequest(env.mux, "POST", "/registration/password",
		fmt.Sprintf(`{"username":%q,"password":%q}`, username, password), "198.51.100.10", nil)
	requireStatus(t, w, 201)
	var registered struct {
		SignedIn      bool     `json:"signedIn"`
		Username      string   `json:"username"`
		RecoveryCodes []string `json:"recoveryCodes"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &registered); err != nil {
		t.Fatal(err)
	}
	if !registered.SignedIn || registered.Username != username || len(registered.RecoveryCodes) != 10 {
		t.Fatalf("unexpected registration response: %s", w.Body.String())
	}
	cookie := responseCookie(w, sessionCookie)
	if cookie == nil {
		t.Fatal("registration did not set a session cookie")
	}

	w = passwordRequest(env.mux, "GET", "/session", "", "", cookie)
	requireStatus(t, w, 200)
	var session map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &session); err != nil {
		t.Fatal(err)
	}
	if session["signedIn"] != true || session["username"] != username {
		t.Fatalf("unexpected session response: %s", w.Body.String())
	}
	if _, ok := session["email"]; ok {
		t.Fatalf("password account should not expose a synthetic email: %s", w.Body.String())
	}

	var storedEmail sql.NullString
	var storedUsername sql.NullString
	if err := env.db.QueryRow("SELECT email,username FROM accounts WHERE username=?", username).Scan(&storedEmail, &storedUsername); err != nil {
		t.Fatal(err)
	}
	if storedEmail.Valid || storedUsername.String != username {
		t.Fatalf("unexpected stored account: email=%v username=%v", storedEmail, storedUsername)
	}
	var storedHash string
	if err := env.db.QueryRow("SELECT password_hash FROM account_passwords WHERE account_id=(SELECT id FROM accounts WHERE username=?)", username).Scan(&storedHash); err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(storedHash, "$argon2id$v=19$") || strings.Contains(storedHash, password) {
		t.Fatal("password is not stored as an Argon2id hash")
	}
	var displayID string
	if err := env.db.QueryRow("SELECT display_id FROM account_profiles WHERE account_id=(SELECT id FROM accounts WHERE username=?)", username).Scan(&displayID); err != nil || displayID != username {
		t.Fatalf("profile display id %q, err %v", displayID, err)
	}

	w = passwordRequest(env.mux, "POST", "/registration/password",
		fmt.Sprintf(`{"username":%q,"password":%q}`, username, password), "198.51.100.11", nil)
	requireStatus(t, w, 409)

	w = passwordRequest(env.mux, "POST", "/logout", "{}", "", cookie)
	requireStatus(t, w, 200)
	w = passwordRequest(env.mux, "GET", "/session", "", "", cookie)
	requireStatus(t, w, 200)
	if !strings.Contains(w.Body.String(), `"signedIn":false`) {
		t.Fatalf("session survived logout: %s", w.Body.String())
	}

	w = passwordRequest(env.mux, "POST", "/login/password",
		fmt.Sprintf(`{"username":%q,"password":"wrong password value"}`, username), "198.51.100.12", nil)
	requireStatus(t, w, 401)
	w = passwordRequest(env.mux, "POST", "/login/password",
		fmt.Sprintf(`{"username":%q,"password":%q}`, username, password), "198.51.100.13", nil)
	requireStatus(t, w, 200)
	if responseCookie(w, sessionCookie) == nil {
		t.Fatal("login did not set a session cookie")
	}

	w = passwordRequest(env.mux, "GET", "/account/auth", "", "", responseCookie(w, sessionCookie))
	requireStatus(t, w, 200)
	if !strings.Contains(w.Body.String(), `"hasPassword":true`) || !strings.Contains(w.Body.String(), `"hasPasskey":false`) {
		t.Fatalf("unexpected account auth response: %s", w.Body.String())
	}
}

func TestPasswordResetConsumesRecoveryCodeMySQL(t *testing.T) {
	env := newPasswordTestEnv(t)
	username := uniqueUsername("pr")
	oldPassword := "first correct horse battery"
	newPassword := "second correct horse battery"
	t.Cleanup(func() {
		env.db.Exec("DELETE FROM accounts WHERE username=?", username)
		env.db.Exec("DELETE FROM account_profiles WHERE display_id=?", username)
	})
	w := passwordRequest(env.mux, "POST", "/registration/password",
		fmt.Sprintf(`{"username":%q,"password":%q}`, username, oldPassword), "198.51.100.20", nil)
	requireStatus(t, w, 201)
	var registered struct {
		RecoveryCodes []string `json:"recoveryCodes"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &registered); err != nil {
		t.Fatal(err)
	}
	oldCookie := responseCookie(w, sessionCookie)
	code := registered.RecoveryCodes[0]

	w = passwordRequest(env.mux, "POST", "/password/reset",
		fmt.Sprintf(`{"username":%q,"code":%q,"newPassword":%q}`, username, code, newPassword), "198.51.100.21", nil)
	requireStatus(t, w, 200)

	w = passwordRequest(env.mux, "GET", "/session", "", "", oldCookie)
	requireStatus(t, w, 200)
	if !strings.Contains(w.Body.String(), `"signedIn":false`) {
		t.Fatalf("reset did not invalidate the old session: %s", w.Body.String())
	}
	w = passwordRequest(env.mux, "POST", "/login/password",
		fmt.Sprintf(`{"username":%q,"password":%q}`, username, oldPassword), "198.51.100.22", nil)
	requireStatus(t, w, 401)
	w = passwordRequest(env.mux, "POST", "/login/password",
		fmt.Sprintf(`{"username":%q,"password":%q}`, username, newPassword), "198.51.100.23", nil)
	requireStatus(t, w, 200)

	w = passwordRequest(env.mux, "POST", "/password/reset",
		fmt.Sprintf(`{"username":%q,"code":%q,"newPassword":"third correct horse battery"}`, username, code), "198.51.100.24", nil)
	requireStatus(t, w, 401)
}

func TestPasswordSetForExistingAccountMySQL(t *testing.T) {
	env := newPasswordTestEnv(t)
	username := uniqueUsername("ps")
	account := make([]byte, 32)
	if _, err := env.db.Exec("INSERT INTO accounts (id,email,created_at) VALUES (?,?,UTC_TIMESTAMP(6))", account, username+"@passkey.test"); err != nil {
		t.Fatal(err)
	}
	token := strings.Repeat("ab", 32)
	if _, err := env.db.Exec("INSERT INTO account_sessions (token_hash,account_id,expires_at,absolute_expires_at) VALUES (?,?,DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 1 HOUR),DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 1 HOUR))", tokenHash(token), account); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		env.db.Exec("DELETE FROM accounts WHERE id=?", account)
		env.db.Exec("DELETE FROM account_profiles WHERE display_id=?", username)
	})
	w := passwordRequest(env.mux, "POST", "/account/password",
		fmt.Sprintf(`{"username":%q,"newPassword":"new correct horse battery"}`, username), "198.51.100.30", &http.Cookie{Name: sessionCookie, Value: token})
	requireStatus(t, w, 200)
	w = passwordRequest(env.mux, "POST", "/login/password",
		fmt.Sprintf(`{"username":%q,"password":"new correct horse battery"}`, username), "198.51.100.31", nil)
	requireStatus(t, w, 200)
	w = passwordRequest(env.mux, "GET", "/account/auth", "", "", &http.Cookie{Name: sessionCookie, Value: token})
	requireStatus(t, w, 200)
	if !strings.Contains(w.Body.String(), `"hasPassword":true`) || !strings.Contains(w.Body.String(), `"hasPasskey":false`) || !strings.Contains(w.Body.String(), username) {
		t.Fatalf("unexpected account auth response: %s", w.Body.String())
	}
}

func TestPasswordRegistrationRateLimitMySQL(t *testing.T) {
	env := newPasswordTestEnv(t)
	if _, err := env.db.Exec("DELETE FROM auth_rate_limits"); err != nil {
		t.Fatal(err)
	}
	ip := "198.51.100.40"
	created := make([]string, 0, 10)
	t.Cleanup(func() {
		for _, username := range created {
			env.db.Exec("DELETE FROM accounts WHERE username=?", username)
			env.db.Exec("DELETE FROM account_profiles WHERE display_id=?", username)
		}
	})
	for i := 0; i < 10; i++ {
		username := uniqueUsername(fmt.Sprintf("pl%d", i))
		created = append(created, username)
		w := passwordRequest(env.mux, "POST", "/registration/password",
			fmt.Sprintf(`{"username":%q,"password":"correct horse battery staple"}`, username), ip, nil)
		requireStatus(t, w, 201)
	}
	username := uniqueUsername("plx")
	created = append(created, username)
	w := passwordRequest(env.mux, "POST", "/registration/password",
		fmt.Sprintf(`{"username":%q,"password":"correct horse battery staple"}`, username), ip, nil)
	requireStatus(t, w, 429)
	if w.Header().Get("Retry-After") == "" {
		t.Fatal("rate limit response did not include Retry-After")
	}
}

func TestPasswordValidation(t *testing.T) {
	for _, password := range []string{"short", strings.Repeat("a", 129), "has\x00null", "héllo wörld"} {
		if validPassword(password) {
			t.Errorf("accepted invalid password %q", password)
		}
	}
	if !validPassword("correct horse battery staple") {
		t.Fatal("rejected a valid password")
	}
	for _, username := range []string{"ab", "UPPER", "has space", "ok_name-1"} {
		if validUsername(username) != (username == "ok_name-1") {
			t.Errorf("username validation for %q = %v", username, validUsername(username))
		}
	}
}
