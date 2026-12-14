-- +goose Up
-- Distributed key generation for shared wallets (ADR 0027). The server relays
-- commitments, reveals, sealed envelopes and trial-signing messages; it never
-- holds a share or a secret piece. Envelopes are HPKE ciphertext only the
-- addressed party can open; they are deleted when the ceremony ends.
ALTER TABLE shared_key_generations
    ADD COLUMN mode text NOT NULL DEFAULT 'dealer' CHECK (mode IN ('dealer','dkg'));

CREATE TABLE shared_dkg_messages (
    keygen_id uuid NOT NULL REFERENCES shared_key_generations(id),
    kind text NOT NULL CHECK (kind IN ('commit_r','reveal_r','commit_t','reveal_t','envelope','combined','trial1','trial2','trial3')),
    from_party int NOT NULL CHECK (from_party BETWEEN 1 AND 64),
    to_party int NOT NULL CHECK (to_party BETWEEN 0 AND 64), -- 0: public
    set_index int NOT NULL CHECK (set_index BETWEEN 0 AND 4096),
    payload bytea NOT NULL CHECK (length(payload) <= 65536), -- encrypted-envelope (kind 'envelope'); public otherwise
    signature bytea,
    created_at timestamptz NOT NULL,
    PRIMARY KEY (keygen_id, kind, from_party, to_party, set_index)
);

-- +goose Down
DROP TABLE shared_dkg_messages;
ALTER TABLE shared_key_generations DROP COLUMN mode;
