-- +goose Up
-- DKG trial signing can be restarted per set (ADR 0027): a device that lost
-- its in-memory round state (page reload) asks for a fresh attempt, which
-- signs under a new session id. Trial messages carry the attempt they belong
-- to; 'trial_restart' records that attempt `attempt` of a set was abandoned.
ALTER TABLE shared_dkg_messages
    ADD COLUMN attempt int NOT NULL DEFAULT 0 CHECK (attempt BETWEEN 0 AND 15);
ALTER TABLE shared_dkg_messages DROP CONSTRAINT shared_dkg_messages_kind_check;
ALTER TABLE shared_dkg_messages ADD CONSTRAINT shared_dkg_messages_kind_check
    CHECK (kind IN ('commit_r','reveal_r','commit_t','reveal_t','envelope','combined','trial1','trial2','trial3','trial_restart'));
ALTER TABLE shared_dkg_messages DROP CONSTRAINT shared_dkg_messages_pkey;
ALTER TABLE shared_dkg_messages ADD PRIMARY KEY (keygen_id, kind, from_party, to_party, set_index, attempt);

-- +goose Down
DELETE FROM shared_dkg_messages WHERE attempt <> 0 OR kind = 'trial_restart';
ALTER TABLE shared_dkg_messages DROP CONSTRAINT shared_dkg_messages_pkey;
ALTER TABLE shared_dkg_messages ADD PRIMARY KEY (keygen_id, kind, from_party, to_party, set_index);
ALTER TABLE shared_dkg_messages DROP CONSTRAINT shared_dkg_messages_kind_check;
ALTER TABLE shared_dkg_messages ADD CONSTRAINT shared_dkg_messages_kind_check
    CHECK (kind IN ('commit_r','reveal_r','commit_t','reveal_t','envelope','combined','trial1','trial2','trial3'));
ALTER TABLE shared_dkg_messages DROP COLUMN attempt;
