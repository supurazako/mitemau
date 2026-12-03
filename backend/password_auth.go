package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"golang.org/x/crypto/argon2"
)

const (
	passwordMemory      = 32 * 1024
	passwordIterations  = 3
	passwordParallelism = 2
	passwordSaltLength  = 16
	passwordKeyLength   = 32
	passwordMinChars    = 12
	passwordMaxChars    = 128
)

// Argon2id uses 32 MiB per hash. Four concurrent hashes bound memory use on the
// small site VM while keeping interactive sign-in responsive.
var passwordHashSlots = make(chan struct{}, 4)

func (p *passkeyServer) passwordRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST /registration/password", p.verification.protect(p.registerPassword))
	mux.HandleFunc("POST /login/password", p.verification.protect(p.loginPassword))
	mux.HandleFunc("POST /account/password", p.verification.protect(p.setPassword))
	mux.HandleFunc("GET /account/auth", p.accountAuth)
	mux.HandleFunc("POST /password/reset", p.verification.protect(p.resetPassword))
}

func normalizedUsername(raw string) string {
	return strings.ToLower(strings.TrimSpace(raw))
}

func validUsername(username string) bool {
	return displayIDPattern.MatchString(username)
}

func validPassword(password string) bool {
	if !utf8.ValidString(password) || strings.ContainsRune(password, '\x00') {
		return false
	}
	length := utf8.RuneCountInString(password)
	return length >= passwordMinChars && length <= passwordMaxChars
}

func encodePasswordHash(salt, hash []byte, memory uint32, iterations uint32, parallelism uint8) string {
	return fmt.Sprintf("$argon2id$v=19$m=%d,t=%d,p=%d$%s$%s",
		memory, iterations, parallelism,
		base64.RawStdEncoding.EncodeToString(salt),
		base64.RawStdEncoding.EncodeToString(hash))
}

func hashPassword(password string) (string, error) {
	salt := make([]byte, passwordSaltLength)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	passwordHashSlots <- struct{}{}
	defer func() { <-passwordHashSlots }()
	hash := argon2.IDKey([]byte(password), salt, passwordIterations, passwordMemory, passwordParallelism, passwordKeyLength)
	return encodePasswordHash(salt, hash, passwordMemory, passwordIterations, passwordParallelism), nil
}

// verifyPassword accepts only the encoded Argon2id format written above. Bounds
// prevent a damaged or tampered row from requesting unbounded memory or time.
func verifyPassword(encoded, password string) bool {
	parts := strings.Split(encoded, "$")
	if len(parts) != 6 || parts[1] != "argon2id" || parts[2] != "v=19" {
		return false
	}
	var memory, iterations uint32
	var parallelism uint8
	if _, err := fmt.Sscanf(parts[3], "m=%d,t=%d,p=%d", &memory, &iterations, &parallelism); err != nil {
		return false
	}
	if memory < 8*1024 || memory > 256*1024 || iterations < 1 || iterations > 10 || parallelism < 1 || parallelism > 16 {
		return false
	}
	salt, err := base64.RawStdEncoding.DecodeString(parts[4])
	if err != nil || len(salt) < 8 || len(salt) > 64 {
		return false
	}
	expected, err := base64.RawStdEncoding.DecodeString(parts[5])
	if err != nil || len(expected) < 16 || len(expected) > 64 {
		return false
	}
	passwordHashSlots <- struct{}{}
	defer func() { <-passwordHashSlots }()
	actual := argon2.IDKey([]byte(password), salt, iterations, memory, parallelism, uint32(len(expected)))
	return subtle.ConstantTimeCompare(actual, expected) == 1
}

// Unknown usernames use the same Argon2 cost as a real verification so response
// timing does not advertise whether an account exists.
func dummyPasswordCheck(password string) {
	passwordHashSlots <- struct{}{}
	defer func() { <-passwordHashSlots }()
	_ = argon2.IDKey([]byte(password), []byte("mitemau-dummy-salt"), passwordIterations, passwordMemory, passwordParallelism, passwordKeyLength)
}

type authLimit struct {
	key    string
	limit  int
	window time.Duration
}

func authLimitHash(key string) []byte {
	sum := sha256.Sum256([]byte("mitemau-auth-limit\x00" + key))
	return sum[:]
}

func (p *passkeyServer) reserveAuthLimits(ctx context.Context, r *http.Request, limits []authLimit, now time.Time) (time.Duration, error) {
	source, err := p.verification.sourceHash(r)
	if err != nil {
		return 0, err
	}
	sourceKey := hex.EncodeToString(source)
	tx, err := p.verification.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	var retry time.Duration
	for _, limit := range limits {
		key := limit.key
		if strings.Contains(key, "%s") {
			key = fmt.Sprintf(key, sourceKey)
		}
		hash := authLimitHash(key)
		if _, err = tx.ExecContext(ctx, `INSERT INTO auth_rate_limits (key_hash,window_start,attempt_count) VALUES (?,?,0) ON DUPLICATE KEY UPDATE key_hash=key_hash`, hash, now); err != nil {
			return 0, err
		}
		var start time.Time
		var count int
		if err = tx.QueryRowContext(ctx, `SELECT window_start,attempt_count FROM auth_rate_limits WHERE key_hash=? FOR UPDATE`, hash).Scan(&start, &count); err != nil {
			return 0, err
		}
		if !now.Before(start.Add(limit.window)) {
			start = now
			count = 0
		}
		if count >= limit.limit {
			if wait := start.Add(limit.window).Sub(now); wait > retry {
				retry = wait
			}
			continue
		}
		if _, err = tx.ExecContext(ctx, `UPDATE auth_rate_limits SET window_start=?,attempt_count=? WHERE key_hash=?`, start, count+1, hash); err != nil {
			return 0, err
		}
	}
	if err = tx.Commit(); err != nil {
		return 0, err
	}
	return retry, nil
}

func (p *passkeyServer) deleteAuthLimit(ctx context.Context, key string) {
	_, _ = p.verification.db.ExecContext(ctx, `DELETE FROM auth_rate_limits WHERE key_hash=?`, authLimitHash(key))
}

func rateLimited(w http.ResponseWriter, retry time.Duration) {
	seconds := int(retry.Seconds() + 0.5)
	if seconds < 1 {
		seconds = 1
	}
	w.Header().Set("Retry-After", strconv.Itoa(seconds))
	problem(w, 429, "Too many attempts. Try again later.")
}

func (p *passkeyServer) sessionAccount(ctx context.Context, token string) ([]byte, error) {
	if token == "" {
		return nil, sql.ErrNoRows
	}
	var account []byte
	now := p.verification.now()
	err := p.verification.db.QueryRowContext(ctx, `SELECT account_id FROM account_sessions WHERE token_hash=? AND expires_at>? AND absolute_expires_at>?`, tokenHash(token), now, now).Scan(&account)
	return account, err
}

func (p *passkeyServer) insertSession(ctx context.Context, tx *sql.Tx, account []byte, now time.Time) (string, time.Time, error) {
	token, err := newToken()
	if err != nil {
		return "", time.Time{}, err
	}
	expires := now.Add(p.sessionTTL)
	_, err = tx.ExecContext(ctx, `INSERT INTO account_sessions (token_hash,account_id,expires_at,absolute_expires_at) VALUES (?,?,?,?)`,
		tokenHash(token), account, expires, now.Add(p.sessionAbsoluteTTL))
	return token, expires, err
}

func (p *passkeyServer) sessionPayload(ctx context.Context, account []byte, expires time.Time) (map[string]any, error) {
	var username, email sql.NullString
	if err := p.verification.db.QueryRowContext(ctx, `SELECT username,email FROM accounts WHERE id=?`, account).Scan(&username, &email); err != nil {
		return nil, err
	}
	result := map[string]any{"signedIn": true, "expiresAt": expires, "renewAfterSeconds": p.renewAfterSeconds()}
	if username.Valid {
		result["username"] = username.String
	}
	if email.Valid {
		result["email"] = email.String
	}
	return result, nil
}

func (p *passkeyServer) registerPassword(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if !decodeBody(w, r, &input) {
		return
	}
	username := normalizedUsername(input.Username)
	if !validUsername(username) {
		problem(w, 400, "Use 3–24 lowercase letters, numbers, underscores or hyphens for the username.")
		return
	}
	if !validPassword(input.Password) {
		problem(w, 400, "Use a password of 12–128 characters.")
		return
	}
	now := p.verification.now()
	retry, err := p.reserveAuthLimits(r.Context(), r, []authLimit{{key: "register-ip:%s", limit: 10, window: time.Hour}}, now)
	if err != nil {
		problem(w, 503, "Registration is temporarily unavailable")
		return
	}
	if retry > 0 {
		rateLimited(w, retry)
		return
	}
	hash, err := hashPassword(input.Password)
	if err != nil {
		problem(w, 500, "Could not create the account")
		return
	}
	account := make([]byte, 32)
	if _, err = rand.Read(account); err != nil {
		problem(w, 500, "Could not create the account")
		return
	}
	tx, err := p.verification.db.BeginTx(r.Context(), nil)
	if err != nil {
		problem(w, 503, "Registration is temporarily unavailable")
		return
	}
	defer tx.Rollback()
	_, err = tx.ExecContext(r.Context(), `INSERT INTO accounts (id,email,username,created_at) VALUES (?,NULL,?,?)`, account, username, now)
	if duplicateKey(err) {
		problem(w, 409, "That username is already in use")
		return
	}
	if err != nil {
		problem(w, 503, "Registration is temporarily unavailable")
		return
	}
	if _, err = tx.ExecContext(r.Context(), `INSERT INTO account_passwords (account_id,password_hash,updated_at) VALUES (?,?,?)`, account, hash, now); err != nil {
		problem(w, 503, "Could not create the account")
		return
	}
	if _, err = tx.ExecContext(r.Context(), `INSERT INTO account_profiles (account_id,display_id,display_name) VALUES (?,?,?)`, account, username, username); duplicateKey(err) {
		problem(w, 409, "That username is already in use")
		return
	} else if err != nil {
		problem(w, 503, "Could not create the account")
		return
	}
	codes, err := replaceRecoveryCodes(r.Context(), tx, account)
	if err != nil {
		problem(w, 503, "Could not issue recovery codes")
		return
	}
	token, expires, err := p.insertSession(r.Context(), tx, account, now)
	if err != nil {
		problem(w, 503, "Could not create a session")
		return
	}
	if err = tx.Commit(); err != nil {
		problem(w, 503, "Could not complete registration. Check your account status before retrying")
		return
	}
	p.writeCookie(w, sessionCookie, token, int(p.sessionTTL.Seconds()))
	writeJSON(w, 201, map[string]any{
		"signedIn": true, "username": username, "expiresAt": expires,
		"renewAfterSeconds": p.renewAfterSeconds(), "recoveryCodes": codes,
	})
}

func (p *passkeyServer) loginPassword(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if !decodeBody(w, r, &input) {
		return
	}
	username := normalizedUsername(input.Username)
	now := p.verification.now()
	retry, err := p.reserveAuthLimits(r.Context(), r, []authLimit{
		{key: "login-user:" + username, limit: 10, window: 15 * time.Minute},
		{key: "login-ip:%s", limit: 30, window: 15 * time.Minute},
	}, now)
	if err != nil {
		problem(w, 503, "Sign-in is temporarily unavailable")
		return
	}
	if retry > 0 {
		rateLimited(w, retry)
		return
	}
	if !validUsername(username) {
		dummyPasswordCheck(input.Password)
		problem(w, 401, "Invalid username or password")
		return
	}
	var account []byte
	var encoded string
	err = p.verification.db.QueryRowContext(r.Context(), `SELECT a.id,p.password_hash FROM accounts a JOIN account_passwords p ON p.account_id=a.id WHERE a.username=?`, username).Scan(&account, &encoded)
	if err == sql.ErrNoRows {
		dummyPasswordCheck(input.Password)
		problem(w, 401, "Invalid username or password")
		return
	}
	if err != nil {
		problem(w, 503, "Sign-in is temporarily unavailable")
		return
	}
	if !verifyPassword(encoded, input.Password) {
		problem(w, 401, "Invalid username or password")
		return
	}
	p.deleteAuthLimit(r.Context(), "login-user:"+username)

	tx, err := p.verification.db.BeginTx(r.Context(), nil)
	if err != nil {
		problem(w, 503, "Sign-in is temporarily unavailable")
		return
	}
	defer tx.Rollback()
	token, expires, err := p.insertSession(r.Context(), tx, account, now)
	if err != nil {
		problem(w, 503, "Could not create a session")
		return
	}
	if old := cookieToken(r, sessionCookie); old != "" {
		if _, err = tx.ExecContext(r.Context(), `DELETE FROM account_sessions WHERE token_hash=?`, tokenHash(old)); err != nil {
			problem(w, 503, "Could not replace the session")
			return
		}
	}
	if err = tx.Commit(); err != nil {
		problem(w, 503, "Could not complete sign-in. Check your session before retrying")
		return
	}
	p.writeCookie(w, sessionCookie, token, int(p.sessionTTL.Seconds()))
	result, err := p.sessionPayload(r.Context(), account, expires)
	if err != nil {
		problem(w, 503, "Signed in, but the account response is unavailable")
		return
	}
	writeJSON(w, 200, result)
}

func (p *passkeyServer) accountAuth(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	account, err := p.sessionAccount(r.Context(), cookieToken(r, sessionCookie))
	if err == sql.ErrNoRows {
		problem(w, 401, "Sign in to continue")
		return
	}
	if err != nil {
		problem(w, 503, "Account is temporarily unavailable")
		return
	}
	var username, email sql.NullString
	var hasPassword, hasPasskey int
	err = p.verification.db.QueryRowContext(r.Context(), `SELECT username,email,
		(SELECT COUNT(*) FROM account_passwords p WHERE p.account_id=a.id),
		(SELECT COUNT(*) FROM passkey_credentials c WHERE c.account_id=a.id)
		FROM accounts a WHERE a.id=?`, account).Scan(&username, &email, &hasPassword, &hasPasskey)
	if err != nil {
		problem(w, 503, "Account is temporarily unavailable")
		return
	}
	result := map[string]any{"hasPassword": hasPassword > 0, "hasPasskey": hasPasskey > 0}
	if username.Valid {
		result["username"] = username.String
	}
	if email.Valid {
		result["email"] = email.String
	}
	writeJSON(w, 200, result)
}

func (p *passkeyServer) setPassword(w http.ResponseWriter, r *http.Request) {
	var input struct {
		CurrentPassword string `json:"currentPassword"`
		Username        string `json:"username"`
		NewPassword     string `json:"newPassword"`
	}
	if !decodeBody(w, r, &input) {
		return
	}
	if !validPassword(input.NewPassword) {
		problem(w, 400, "Use a password of 12–128 characters.")
		return
	}
	account, err := p.sessionAccount(r.Context(), cookieToken(r, sessionCookie))
	if err == sql.ErrNoRows {
		problem(w, 401, "Sign in to continue")
		return
	}
	if err != nil {
		problem(w, 503, "Account is temporarily unavailable")
		return
	}
	hash, err := hashPassword(input.NewPassword)
	if err != nil {
		problem(w, 500, "Could not update the password")
		return
	}
	username := normalizedUsername(input.Username)
	now := p.verification.now()
	tx, err := p.verification.db.BeginTx(r.Context(), nil)
	if err != nil {
		problem(w, 503, "Account is temporarily unavailable")
		return
	}
	defer tx.Rollback()
	var existingUsername, existingEmail sql.NullString
	if err = tx.QueryRowContext(r.Context(), `SELECT username,email FROM accounts WHERE id=? FOR UPDATE`, account).Scan(&existingUsername, &existingEmail); err != nil {
		problem(w, 503, "Account is temporarily unavailable")
		return
	}
	var currentHash string
	err = tx.QueryRowContext(r.Context(), `SELECT password_hash FROM account_passwords WHERE account_id=? FOR UPDATE`, account).Scan(&currentHash)
	if err == nil {
		if input.CurrentPassword == "" || !verifyPassword(currentHash, input.CurrentPassword) {
			problem(w, 400, "Current password is incorrect")
			return
		}
	} else if err != sql.ErrNoRows {
		problem(w, 503, "Account is temporarily unavailable")
		return
	} else {
		if !validUsername(username) {
			if existingUsername.Valid {
				username = existingUsername.String
			} else {
				problem(w, 400, "Choose a username of 3–24 lowercase letters, numbers, underscores or hyphens.")
				return
			}
		}
		var count int
		if err = tx.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM accounts WHERE username=? AND id<>?`, username, account).Scan(&count); err != nil {
			problem(w, 503, "Account is temporarily unavailable")
			return
		}
		if count > 0 {
			problem(w, 409, "That username is already in use")
			return
		}
		if err = tx.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM account_profiles WHERE display_id=? AND account_id<>?`, username, account).Scan(&count); err != nil {
			problem(w, 503, "Account is temporarily unavailable")
			return
		}
		if count > 0 {
			problem(w, 409, "That username is already in use")
			return
		}
		if _, err = tx.ExecContext(r.Context(), `UPDATE accounts SET username=? WHERE id=?`, username, account); err != nil {
			problem(w, 503, "Could not set the username")
			return
		}
		existingUsername = sql.NullString{String: username, Valid: true}
		var profile int
		if err = tx.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM account_profiles WHERE account_id=?`, account).Scan(&profile); err != nil {
			problem(w, 503, "Account is temporarily unavailable")
			return
		}
		if profile == 0 {
			if _, err = tx.ExecContext(r.Context(), `INSERT INTO account_profiles (account_id,display_id,display_name) VALUES (?,?,?)`, account, username, username); err != nil {
				problem(w, 503, "Could not create the profile")
				return
			}
		}
	}
	if _, err = tx.ExecContext(r.Context(), `INSERT INTO account_passwords (account_id,password_hash,updated_at) VALUES (?,?,?) ON DUPLICATE KEY UPDATE password_hash=VALUES(password_hash),updated_at=VALUES(updated_at)`, account, hash, now); err != nil {
		problem(w, 503, "Could not update the password")
		return
	}
	if token := cookieToken(r, sessionCookie); token != "" {
		if _, err = tx.ExecContext(r.Context(), `DELETE FROM account_sessions WHERE account_id=? AND token_hash<>?`, account, tokenHash(token)); err != nil {
			problem(w, 503, "Could not update the session")
			return
		}
	}
	if err = tx.Commit(); err != nil {
		problem(w, 503, "Could not update the password")
		return
	}
	result := map[string]any{"hasPassword": true, "username": existingUsername.String}
	if existingEmail.Valid {
		result["email"] = existingEmail.String
	}
	writeJSON(w, 200, result)
}

func (p *passkeyServer) resetPassword(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Username    string `json:"username"`
		Code        string `json:"code"`
		NewPassword string `json:"newPassword"`
	}
	if !decodeBody(w, r, &input) {
		return
	}
	username := normalizedUsername(input.Username)
	if !validUsername(username) || !validPassword(input.NewPassword) {
		problem(w, 400, "Enter a valid username and a password of 12–128 characters.")
		return
	}
	now := p.verification.now()
	retry, err := p.reserveAuthLimits(r.Context(), r, []authLimit{
		{key: "reset-user:" + username, limit: 5, window: time.Hour},
		{key: "reset-ip:%s", limit: 10, window: time.Hour},
	}, now)
	if err != nil {
		problem(w, 503, "Password reset is temporarily unavailable")
		return
	}
	if retry > 0 {
		rateLimited(w, retry)
		return
	}
	codeHash, err := recoveryCodeHash(input.Code)
	if err != nil {
		problem(w, 401, "Invalid username or recovery code")
		return
	}
	hash, err := hashPassword(input.NewPassword)
	if err != nil {
		problem(w, 500, "Could not update the password")
		return
	}
	tx, err := p.verification.db.BeginTx(r.Context(), nil)
	if err != nil {
		problem(w, 503, "Password reset is temporarily unavailable")
		return
	}
	defer tx.Rollback()
	var account []byte
	if err = tx.QueryRowContext(r.Context(), `SELECT id FROM accounts WHERE username=? FOR UPDATE`, username).Scan(&account); err == sql.ErrNoRows {
		problem(w, 401, "Invalid username or recovery code")
		return
	} else if err != nil {
		problem(w, 503, "Password reset is temporarily unavailable")
		return
	}
	result, err := tx.ExecContext(r.Context(), `DELETE FROM recovery_codes WHERE account_id=? AND code_hash=?`, account, codeHash)
	if err != nil {
		problem(w, 503, "Password reset is temporarily unavailable")
		return
	}
	if changed, _ := result.RowsAffected(); changed != 1 {
		problem(w, 401, "Invalid username or recovery code")
		return
	}
	if _, err = tx.ExecContext(r.Context(), `INSERT INTO account_passwords (account_id,password_hash,updated_at) VALUES (?,?,?) ON DUPLICATE KEY UPDATE password_hash=VALUES(password_hash),updated_at=VALUES(updated_at)`, account, hash, now); err != nil {
		problem(w, 503, "Could not update the password")
		return
	}
	if _, err = tx.ExecContext(r.Context(), `DELETE FROM account_sessions WHERE account_id=?`, account); err != nil {
		problem(w, 503, "Could not reset sign-in sessions")
		return
	}
	if err = tx.Commit(); err != nil {
		problem(w, 503, "Could not complete password reset")
		return
	}
	p.writeCookie(w, sessionCookie, "", -1)
	writeJSON(w, 200, map[string]bool{"reset": true})
}
