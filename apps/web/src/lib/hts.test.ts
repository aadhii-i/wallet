import { afterEach, expect, it, vi } from 'vitest';
import { tokenRelationships } from './hts';

afterEach(() => vi.unstubAllGlobals());
function reply(...balances: unknown[]) {
  const fetch = vi.fn(async () => Response.json({
    tokens: balances.map((balance, index) => ({
      token_id: '0.0.' + (index + 1), balance, decimals: 6, freeze_status: 'FROZEN',
    })), links: { next: 'https://invalid.example/' },
  }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
}
it('isolates networks, skips untrusted next links and avoids rounding', async () => {
  const fetch = reply(1000001, '9223372036854775807', 2 ** 54, -1);
  const result = await tokenRelationships('testnet', '0.0.12');
  expect(result.tokens.map(row => row.amount)).toEqual(['1.000001', '9223372036854.775807', null, null]);
  expect(result.tokens[0]?.frozen).toBe(true);
  expect(result.more).toBe(true);
  await tokenRelationships('mainnet', '0.0.12');
  expect(fetch.mock.calls.map(call => String(call.at(0)).split('/')[2])).toEqual([
    'testnet.mirrornode.hedera.com', 'mainnet-public.mirrornode.hedera.com',
  ]);
});
it('rejects invalid account paths before requesting data', async () => {
  const fetch = reply();
  await expect(tokenRelationships('testnet', '0.0.12/../')).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
});
it.runIf(process.env.HTS_READ_TEST === '1')('reads public testnet token relationships', async () => {
  const result = await tokenRelationships('testnet', '0.0.11846347');
  expect(result.tokens.length).toBeGreaterThan(0);
  expect(result.tokens.some(row => row.amount !== null)).toBe(true);
}, 15000);
