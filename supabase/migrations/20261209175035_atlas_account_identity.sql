-- Brief 35 phase 1. Independent of atlas_ai browser holders and atlas_sources.
-- Only the trusted account Edge Function uses this private schema.
BEGIN;
CREATE SCHEMA atlas_account;
REVOKE ALL ON SCHEMA atlas_account FROM PUBLIC, anon, authenticated;

CREATE TABLE atlas_account.allowlist (
  account_id text PRIMARY KEY CHECK (length(account_id) BETWEEN 1 AND 128),
  enabled boolean NOT NULL DEFAULT true
);
INSERT INTO atlas_account.allowlist(account_id) VALUES ('Q5yb8QxUFsXd8IpTtnBGtdof4L63');

CREATE TABLE atlas_account.links (
  account_id text PRIMARY KEY REFERENCES atlas_account.allowlist(account_id),
  linked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  revoked_at timestamptz,
  reauth_after timestamptz,
  generation integer NOT NULL DEFAULT 1 CHECK (generation > 0),
  confirmed_name text CHECK (length(confirmed_name) BETWEEN 1 AND 40),
  receipt_sequence bigint NOT NULL DEFAULT 0,
  receipt_hash text NOT NULL DEFAULT repeat('0',64) CHECK (receipt_hash ~ '^[a-f0-9]{64}$')
);
CREATE TABLE atlas_account.sessions (
  id uuid PRIMARY KEY,
  account_id text NOT NULL REFERENCES atlas_account.links(account_id),
  generation integer NOT NULL CHECK (generation > 0),
  token_sha256 text NOT NULL UNIQUE CHECK (token_sha256 ~ '^[a-f0-9]{64}$'),
  issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CHECK (expires_at > issued_at)
);
CREATE INDEX account_sessions_holder ON atlas_account.sessions(account_id);
CREATE TABLE atlas_account.worlds (
  account_id text PRIMARY KEY REFERENCES atlas_account.links(account_id),
  revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0),
  records jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(records) = 'object'),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE atlas_account.receipts (
  id uuid PRIMARY KEY,
  account_id text NOT NULL REFERENCES atlas_account.links(account_id),
  sequence bigint NOT NULL CHECK (sequence > 0),
  action text NOT NULL CHECK (action IN ('account_linked','session_issued','name_confirmed','world_saved','session_closed','account_link_revoked')),
  time timestamptz NOT NULL,
  summary jsonb NOT NULL CHECK (jsonb_typeof(summary) = 'object'),
  previous_hash text NOT NULL CHECK (previous_hash ~ '^[a-f0-9]{64}$'),
  hash text NOT NULL CHECK (hash ~ '^[a-f0-9]{64}$'),
  request_id uuid,
  UNIQUE(account_id,sequence),
  UNIQUE(account_id,request_id)
);
ALTER TABLE atlas_account.allowlist ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas_account.links ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas_account.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas_account.worlds ENABLE ROW LEVEL SECURITY;
ALTER TABLE atlas_account.receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA atlas_account FROM PUBLIC, anon, authenticated;
-- No browser-facing SQL functions, policies, grants or credential copies.
COMMIT;
