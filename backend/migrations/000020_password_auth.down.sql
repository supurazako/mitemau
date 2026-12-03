DROP TABLE auth_rate_limits;
DROP TABLE account_passwords;
DELETE FROM accounts WHERE email IS NULL;
ALTER TABLE accounts DROP INDEX accounts_username, DROP COLUMN username;
ALTER TABLE accounts MODIFY email VARBINARY(254) NOT NULL;
