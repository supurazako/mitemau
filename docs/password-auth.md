# Username and password authentication

New accounts use a username and password. Email is optional and is not collected during registration. Passkey sign-in remains available for existing accounts, and accounts with a Passkey can keep using it.

## Registration and sign-in

- Username: 3–24 lowercase ASCII letters, numbers, underscores or hyphens. It starts with a letter or number, is unique, and is the stable login identifier.
- Password: 12–128 Unicode characters. Passwords are hashed with Argon2id (32 MiB memory, 3 iterations, 2 lanes, 16-byte salt). At most four hashes run concurrently.
- Registration creates the account, password record, public profile and ten single-use recovery codes in one transaction. No email verification is required.
- Sign-in is username and password. The session cookie is rotated on sign-in, and the previous session in the same browser is removed. Other devices remain signed in unless the password is changed or reset.
- Email remains optional. The existing Passkey registration flow still uses verified email. Password accounts do not expose a synthetic email.

## Multiple accounts

Each account has its own username, password and optional Passkey. Use **Sign out**, then sign in with the other username. **Create another account** signs out and opens registration. Simultaneous sessions for different accounts in one browser are not supported.

## Recovery and password changes

- Registration returns ten recovery codes once. They are shown again only through the existing Passkey-based replacement flow, which is available only to accounts with a Passkey.
- **Reset password** at `/reset-password` requires the username, one unused recovery code and a new password. A successful reset consumes the code, changes the password and invalidates every session for that account.
- Signed-in users change their password on the account page. A current password is required when one is already set. Changing a password invalidates other sessions.
- Existing Passkey accounts can set a username and password after signing in. The Passkey remains a valid sign-in method.
- Email-based password reset is not implemented yet. Accounts without a Passkey should keep their recovery codes.

## Rate limits

| Operation | Key | Limit |
| --- | --- | --- |
| Registration | source IP | 10 per hour |
| Sign-in | username | 10 failures per 15 minutes |
| Sign-in | source IP | 30 attempts per 15 minutes |
| Password reset | username | 5 per hour |
| Password reset | source IP | 10 per hour |

The source is the direct peer, or the last forwarded address when the immediate peer is the trusted loopback proxy. Limit rows older than 24 hours are removed by the existing cleanup worker.

## Migration

Apply migration `000020_password_auth` before starting the API. It makes `accounts.email` nullable, adds a unique nullable `accounts.username`, and adds `account_passwords` and `auth_rate_limits`. Existing Passkey accounts and credentials remain valid. Down migration removes password-only accounts because their email is null.

## Not yet implemented

- First-Passkey enrollment for accounts created with only a password.
- Email-based password reset.
- Simultaneous multi-account sessions in one browser.
- Password-based regeneration of recovery codes.
