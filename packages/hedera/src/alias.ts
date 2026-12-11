import { AccountId, PublicKey } from '@hashgraph/sdk';

const accountIdPattern = /^\d+\.\d+\.[1-9]\d*$/;
const aliasPattern = /^0x[\da-f]{40}$/i;

export function hederaEvmAlias(publicKey: string): string {
  if (!/^(02|03)[\da-f]{64}$/i.test(publicKey)) throw new Error('Invalid Hedera ECDSA public key');
  const address = PublicKey.fromStringECDSA(publicKey).toEvmAddress();
  return `0x${address.replace(/^0x/i, '').toLowerCase()}`;
}

/** Native HAPI transfers may fund a not-yet-created EVM alias. */
export function hederaRecipientId(recipient: string): AccountId {
  if (aliasPattern.test(recipient)) return AccountId.fromEvmAddress(0, 0, recipient.slice(2));
  if (!accountIdPattern.test(recipient)) throw new Error('Invalid Hedera recipient');
  return AccountId.fromString(recipient);
}

export type HederaAliasAccount = { accountId: string; state: 'hollow' | 'active' };

/** Validate the identity returned by the selected ledger's Mirror Node. */
export function verifyHederaAliasAccount(
  row: { account?: unknown; evm_address?: unknown; deleted?: unknown; key?: { _type?: unknown; key?: unknown } | null },
  publicKey: string,
): HederaAliasAccount {
  if (
    typeof row.account !== 'string' || !accountIdPattern.test(row.account) || row.deleted !== false ||
    typeof row.evm_address !== 'string' || row.evm_address.toLowerCase() !== hederaEvmAlias(publicKey)
  ) throw new Error('The network returned an account that does not match this wallet’s alias.');
  if (row.key === null) return { accountId: row.account, state: 'hollow' };
  if (row.key?._type !== 'ECDSA_SECP256K1' || typeof row.key.key !== 'string' ||
      row.key.key.toLowerCase() !== publicKey.toLowerCase())
    throw new Error('The network returned an account controlled by a different key.');
  return { accountId: row.account, state: 'active' };
}
