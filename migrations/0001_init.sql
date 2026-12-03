-- Anonymous answer sets. No names, emails or IPs, and no codes in plain text.
-- See src/crypto.js for how id, data and delete_hash are derived.
CREATE TABLE codes (
  id           TEXT PRIMARY KEY,                              -- HMAC of the code
  data         TEXT    NOT NULL,                              -- AES-GCM ciphertext: ratings + sharing minimum
  delete_hash  TEXT    NOT NULL,                              -- HMAC of code + deletion key
  expires_at   INTEGER NOT NULL,                              -- unix seconds
  uses_left    INTEGER CHECK (uses_left IS NULL OR uses_left >= 0), -- NULL = unlimited
  list_version INTEGER NOT NULL,
  created_at   INTEGER NOT NULL                               -- unix seconds
);

CREATE INDEX codes_expires_at ON codes (expires_at);
