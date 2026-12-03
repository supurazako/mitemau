import { useState } from "react";
import type { FormEvent } from "react";
import { AppLink } from "./AppLink";
import type { AccountSession } from "./useSessionActivity";

export type AccountAuth = {
  username?: string;
  email?: string;
  hasPassword: boolean;
  hasPasskey: boolean;
};

type PasswordResult = AccountSession & { recoveryCodes?: string[] };

async function post<T>(path: string, body: object): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Request failed");
  return result as T;
}

function PasswordFields({
  password,
  confirm,
  onPassword,
  onConfirm,
  busy,
}: {
  password: string;
  confirm: string;
  onPassword: (value: string) => void;
  onConfirm: (value: string) => void;
  busy: boolean;
}) {
  return (
    <>
      <label>
        Password
        <input
          type="password"
          autoComplete="new-password"
          minLength={12}
          maxLength={128}
          required
          disabled={busy}
          value={password}
          onChange={(event) => onPassword(event.target.value)}
        />
      </label>
      <label>
        Confirm password
        <input
          type="password"
          autoComplete="new-password"
          minLength={12}
          maxLength={128}
          required
          disabled={busy}
          value={confirm}
          onChange={(event) => onConfirm(event.target.value)}
        />
      </label>
    </>
  );
}

export function PasswordSignUp({ onRegistered }: { onRegistered: (result: PasswordResult) => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await post<PasswordResult>("/api/registration/password", {
        username: username.trim().toLowerCase(),
        password,
      });
      onRegistered(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create the account.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Create an account with a password">
      <p>Choose a username and password. No email is required. Save the recovery codes shown after registration.</p>
      <form onSubmit={(event) => void submit(event)}>
        <label>
          Username
          <input
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            pattern="[a-z0-9][a-z0-9_-]{2,23}"
            minLength={3}
            maxLength={24}
            required
            disabled={busy}
            value={username}
            onChange={(event) => setUsername(event.target.value.toLowerCase())}
          />
        </label>
        <PasswordFields
          password={password}
          confirm={confirm}
          onPassword={setPassword}
          onConfirm={setConfirm}
          busy={busy}
        />
        <button className="primary-action" disabled={busy}>
          Create account
        </button>
        {error && <p role="alert">{error}</p>}
      </form>
    </section>
  );
}

export function PasswordSignIn({ onSignedIn }: { onSignedIn: (result: AccountSession) => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await post<AccountSession>("/api/login/password", {
        username: username.trim().toLowerCase(),
        password,
      });
      onSignedIn(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not sign in.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Sign in with a password">
      <form onSubmit={(event) => void submit(event)}>
        <label>
          Username
          <input
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            disabled={busy}
            value={username}
            onChange={(event) => setUsername(event.target.value)}
          />
        </label>
        <label>
          Password
          <input
            type="password"
            autoComplete="current-password"
            required
            disabled={busy}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        <button className="primary-action" disabled={busy}>
          Sign in
        </button>
        {error && <p role="alert">{error}</p>}
      </form>
      <p>
        Forgot your password? <AppLink href="/reset-password">Use a recovery code</AppLink>
      </p>
    </section>
  );
}

export function PasswordReset() {
  const [username, setUsername] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await post("/api/password/reset", {
        username: username.trim().toLowerCase(),
        code: code.trim(),
        newPassword: password,
      });
      setDone(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not reset the password.");
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <section aria-label="Password reset complete">
        <p role="status">Your password was changed. Sign in with the new password.</p>
        <AppLink href="/sign-in">Back to sign in</AppLink>
      </section>
    );
  }

  return (
    <section aria-label="Reset password">
      <p>Enter your username, one unused recovery code, and a new password.</p>
      <form onSubmit={(event) => void submit(event)}>
        <label>
          Username
          <input
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            disabled={busy}
            value={username}
            onChange={(event) => setUsername(event.target.value)}
          />
        </label>
        <label>
          Recovery code
          <input
            autoComplete="off"
            spellCheck={false}
            required
            disabled={busy}
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
        </label>
        <PasswordFields
          password={password}
          confirm={confirm}
          onPassword={setPassword}
          onConfirm={setConfirm}
          busy={busy}
        />
        <button className="primary-action" disabled={busy}>
          Reset password
        </button>
        {error && <p role="alert">{error}</p>}
      </form>
      <AppLink href="/sign-in">Back to sign in</AppLink>
    </section>
  );
}

export function PasswordSettings({
  auth,
  onUpdated,
}: {
  auth?: AccountAuth;
  onUpdated: () => void;
}) {
  const [username, setUsername] = useState(auth?.username ?? "");
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  if (!auth) return null;
  const accountAuth = auth;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const result = await post<AccountAuth>("/api/account/password", {
        currentPassword: current,
        username: accountAuth.username ? "" : username.trim().toLowerCase(),
        newPassword: password,
      });
      setCurrent("");
      setPassword("");
      setConfirm("");
      setStatus("Password updated.");
      if (result.username) setUsername(result.username);
      onUpdated();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update the password.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Password settings">
      <h2>Password</h2>
      {auth.username ? (
        <p>Username: <code>{auth.username}</code></p>
      ) : (
        <p>Set a username and password to sign in without a Passkey.</p>
      )}
      <form onSubmit={(event) => void submit(event)}>
        {!auth.username && (
          <label>
            Username
            <input
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              pattern="[a-z0-9][a-z0-9_-]{2,23}"
              minLength={3}
              maxLength={24}
              required
              disabled={busy}
              value={username}
              onChange={(event) => setUsername(event.target.value.toLowerCase())}
            />
          </label>
        )}
        {auth.hasPassword && (
          <label>
            Current password
            <input
              type="password"
              autoComplete="current-password"
              required
              disabled={busy}
              value={current}
              onChange={(event) => setCurrent(event.target.value)}
            />
          </label>
        )}
        <PasswordFields
          password={password}
          confirm={confirm}
          onPassword={setPassword}
          onConfirm={setConfirm}
          busy={busy}
        />
        <button className="primary-action" disabled={busy}>
          {auth.hasPassword ? "Change password" : "Set password"}
        </button>
        {error && <p role="alert">{error}</p>}
        {status && <p role="status">{status}</p>}
      </form>
    </section>
  );
}
