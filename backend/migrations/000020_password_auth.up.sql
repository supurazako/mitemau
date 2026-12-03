ALTER TABLE accounts MODIFY email VARBINARY(254) NULL;
ALTER TABLE accounts ADD COLUMN username VARCHAR(24) CHARACTER SET ascii COLLATE ascii_bin NULL;
ALTER TABLE accounts ADD UNIQUE KEY accounts_username (username);

CREATE TABLE account_passwords (
    account_id BINARY(32) NOT NULL PRIMARY KEY,
    password_hash VARBINARY(255) NOT NULL,
    updated_at DATETIME(6) NOT NULL,
    CONSTRAINT password_account FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE auth_rate_limits (
    key_hash BINARY(32) NOT NULL PRIMARY KEY,
    window_start DATETIME(6) NOT NULL,
    attempt_count INT UNSIGNED NOT NULL,
    KEY auth_rate_window (window_start)
) ENGINE=InnoDB;
