-- +goose Up
ALTER TABLE addresses ADD COLUMN network text NOT NULL DEFAULT '';
UPDATE addresses SET network='testnet' WHERE network_family='hedera';
ALTER TABLE addresses ADD CONSTRAINT addresses_network_check CHECK ((network_family='hedera' AND network IN ('mainnet','testnet')) OR (network_family<>'hedera' AND network=''));
ALTER TABLE addresses DROP CONSTRAINT addresses_network_family_address_account_id_key;
ALTER TABLE addresses ADD CONSTRAINT addresses_ledger_unique UNIQUE(network_family,address,account_id,network);

-- +goose Down
-- This fails atomically if two ledgers use the same numeric account ID.
-- Never delete an address to force a downgrade.
ALTER TABLE addresses DROP CONSTRAINT addresses_ledger_unique;
ALTER TABLE addresses ADD CONSTRAINT addresses_network_family_address_account_id_key UNIQUE(network_family,address,account_id);
ALTER TABLE addresses DROP COLUMN network;
