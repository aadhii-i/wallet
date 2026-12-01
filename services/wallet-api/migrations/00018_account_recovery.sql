-- +goose Up
-- Account and shared-wallet recovery (ADR 0025). The server stores public
-- recovery keys, OPAQUE registration records and ciphertext it cannot open.
-- No column holds a plaintext phrase, entropy, share, password or private key.

-- Phrase-derived recovery key (kind 'seed') and username + password (kind 'password').
ALTER TABLE recovery_methods DROP CONSTRAINT recovery_methods_kind_check;
ALTER TABLE recovery_methods ADD CONSTRAINT recovery_methods_kind_check
    CHECK (kind IN ('file','device','cloud','seed','password'));
ALTER TABLE recovery_methods
    ADD COLUMN public_key bytea,   -- SPKI of the phrase-derived P-256 key (kind 'seed')
    ADD COLUMN last_used_at timestamptz;
ALTER TABLE recovery_methods ADD CONSTRAINT recovery_methods_seed_key
    CHECK (kind <> 'seed' OR public_key IS NOT NULL);
-- One live phrase key belongs to exactly one user.
CREATE UNIQUE INDEX recovery_methods_live_seed_key
    ON recovery_methods (public_key) WHERE kind = 'seed' AND revoked_at IS NULL;
-- At most one live method of each of these kinds per user.
CREATE UNIQUE INDEX recovery_methods_one_live_kind
    ON recovery_methods (user_id, kind) WHERE kind IN ('seed','password') AND revoked_at IS NULL;

-- Recovery challenges are bound to the new device key and the recovery key.
ALTER TABLE challenges
    ADD COLUMN purpose text NOT NULL DEFAULT 'auth' CHECK (purpose IN ('auth','recover')),
    ADD COLUMN recovery_public_key bytea,
    ADD CONSTRAINT challenges_recover_key CHECK (purpose <> 'recover' OR recovery_public_key IS NOT NULL);

-- Device keys a shared-wallet member was bound to BEFORE a seat re-link
-- (the current binding stays on shared_wallet_members), so artefacts signed
-- with an earlier key stay verifiable for the time it was bound.
CREATE TABLE shared_wallet_member_device_keys (
    member_id uuid NOT NULL REFERENCES shared_wallet_members(id),
    device_id uuid NOT NULL REFERENCES devices(id),
    public_key bytea NOT NULL,
    bound_at timestamptz NOT NULL,
    unbound_at timestamptz NOT NULL,
    PRIMARY KEY (member_id, device_id),
    CHECK (unbound_at >= bound_at)
);

-- A participant's own Raccoon share, encrypted on the client under a key
-- derived from their recovery phrase.
CREATE TABLE share_escrows (
    user_id uuid NOT NULL REFERENCES users(id),
    wallet_id uuid NOT NULL REFERENCES shared_wallets(id),
    keygen_id uuid NOT NULL REFERENCES shared_key_generations(id),
    party_index int NOT NULL CHECK (party_index BETWEEN 1 AND 64),
    envelope bytea NOT NULL CHECK (length(envelope) <= 65536), -- encrypted-envelope
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    PRIMARY KEY (user_id, keygen_id)
);
CREATE INDEX share_escrows_wallet ON share_escrows (wallet_id);

-- Pinned native Bitcoin / Hedera policies and local state, encrypted the same way.
CREATE TABLE policy_escrows (
    user_id uuid NOT NULL REFERENCES users(id),
    chain text NOT NULL CHECK (chain IN ('bitcoin','hedera')),
    policy_id text NOT NULL CHECK (length(policy_id) BETWEEN 1 AND 128),
    wallet_id uuid REFERENCES shared_wallets(id),
    envelope bytea NOT NULL CHECK (length(envelope) <= 1048576), -- encrypted-envelope
    updated_at timestamptz NOT NULL,
    PRIMARY KEY (user_id, chain, policy_id)
);

-- OPAQUE (RFC 9807) registration records. The record is what RFC 9807 lets
-- the server store; it does not reveal the password.
CREATE TABLE opaque_records (
    user_id uuid PRIMARY KEY REFERENCES users(id),
    username citext NOT NULL UNIQUE CHECK (length(username) BETWEEN 3 AND 32),
    registration_record bytea NOT NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL
);

-- Server AKE state between KE2 and KE3, at most a minute old.
CREATE TABLE opaque_login_states (
    id uuid PRIMARY KEY,
    username citext NOT NULL,
    user_id uuid REFERENCES users(id), -- NULL for an unknown username (fake record)
    state bytea NOT NULL, -- encrypted-envelope
    expires_at timestamptz NOT NULL
);
CREATE INDEX opaque_login_states_expiry ON opaque_login_states (expires_at);

-- Failed password logins per username, persisted so restarts do not reset them.
CREATE TABLE recovery_attempts (
    username citext PRIMARY KEY,
    failures int NOT NULL DEFAULT 0,
    locked_until timestamptz,
    updated_at timestamptz NOT NULL
);

-- One-use, short-lived permission to read the recovery bundle after OPAQUE login.
CREATE TABLE recovery_grants (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES users(id),
    token_hash bytea NOT NULL UNIQUE CHECK (length(token_hash) = 32),
    expires_at timestamptz NOT NULL,
    used_at timestamptz
);

-- The recovery-phrase entropy, encrypted on the client under a key derived
-- from the OPAQUE export key (only for users with password recovery).
CREATE TABLE recovery_bundles (
    user_id uuid PRIMARY KEY REFERENCES users(id),
    version int NOT NULL CHECK (version >= 1),
    nonce bytea NOT NULL CHECK (length(nonce) = 12),
    ciphertext bytea NOT NULL CHECK (length(ciphertext) <= 4096), -- encrypted-envelope
    updated_at timestamptz NOT NULL
);

-- +goose Down
DROP TABLE recovery_bundles;
DROP TABLE recovery_grants;
DROP TABLE recovery_attempts;
DROP TABLE opaque_login_states;
DROP TABLE opaque_records;
DROP TABLE policy_escrows;
DROP TABLE share_escrows;
DROP TABLE shared_wallet_member_device_keys;
ALTER TABLE challenges DROP CONSTRAINT challenges_recover_key,
    DROP COLUMN recovery_public_key, DROP COLUMN purpose;
DROP INDEX recovery_methods_one_live_kind;
DROP INDEX recovery_methods_live_seed_key;
ALTER TABLE recovery_methods DROP CONSTRAINT recovery_methods_seed_key;
ALTER TABLE recovery_methods DROP COLUMN last_used_at, DROP COLUMN public_key;
DELETE FROM recovery_methods WHERE kind IN ('seed','password');
ALTER TABLE recovery_methods DROP CONSTRAINT recovery_methods_kind_check;
ALTER TABLE recovery_methods ADD CONSTRAINT recovery_methods_kind_check
    CHECK (kind IN ('file','device','cloud'));
