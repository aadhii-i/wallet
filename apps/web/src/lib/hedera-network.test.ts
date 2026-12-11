import { afterEach, expect, it, vi } from 'vitest';
import { PrivateKey } from '@hashgraph/sdk';
import { hederaEvmAlias } from '@qd/hedera';
import { discoverHederaAlias, hederaMirror } from './hedera-network';
import { readLinkedHederaAccount, withLinkedHederaAccount } from './hedera-link';

afterEach(() => vi.unstubAllGlobals());

it('keeps the same derived alias on separately queried ledgers and does not promote a 404', async () => {
  const publicKey = PrivateKey.generateECDSA().publicKey.toStringRaw();
  const alias = hederaEvmAlias(publicKey);
  const fetch = vi.fn((url: string) => Promise.resolve(url.startsWith(hederaMirror('testnet'))
    ? Response.json({ account: '0.0.1234', evm_address: alias, deleted: false, key: null })
    : new Response(null, { status: 404 })));
  vi.stubGlobal('fetch', fetch);
  await expect(discoverHederaAlias('testnet', publicKey)).resolves.toEqual({ accountId: '0.0.1234', state: 'hollow' });
  await expect(discoverHederaAlias('mainnet', publicKey)).resolves.toBeNull();
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    `${hederaMirror('testnet')}/accounts/${alias}`, `${hederaMirror('mainnet')}/accounts/${alias}`,
  ]);
});

it('preserves existing links while restoring a separate account ID for the other ledger', () => {
  const legacy = { 0: '0.0.1234' };
  expect(withLinkedHederaAccount(legacy, 0, '0.0.5678', 'testnet')).toBe(legacy);
  const restored = withLinkedHederaAccount(legacy, 0, '0.0.5678', 'mainnet');
  expect(readLinkedHederaAccount(restored, 0, 'testnet')).toBe('0.0.1234');
  expect(readLinkedHederaAccount(restored, 0, 'mainnet')).toBe('0.0.5678');
});
