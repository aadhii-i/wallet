-- +goose Up
-- ADR 0027: an owner may replace an active dealer-made key with a DKG key.
-- The old key stays active until every participant acknowledged the new one.
ALTER TABLE shared_key_generations
    ADD COLUMN replaces_keygen_id uuid REFERENCES shared_key_generations(id);

-- +goose Down
ALTER TABLE shared_key_generations DROP COLUMN replaces_keygen_id;
