import { afterEach, describe, expect, it, vi } from 'vitest';
import { BITCOIN_NETWORKS, type BitcoinNetwork } from '@qd/blockchain';
import { BitcoinAdapter } from '../src/adapter';
import type { BitcoinDataSource } from '../src/types';

afterEach(() => vi.useRealTimers());

function adapter(chain: 'mainnet' | 'testnet4', lookup: BitcoinDataSource['getTransaction']) {
  return new BitcoinAdapter({
    network: BITCOIN_NETWORKS.find((n) => n.bitcoin.chain === chain)! as BitcoinNetwork,
    dataSource: {
      chain,
      getTransaction: lookup,
      getTipHeight: async () => 100n,
      getUtxos: async () => [],
      getFees: async () => ({
        low: 1,
        market: 2,
        aggressive: 3,
        tipHeight: 100,
        quotedAt: Date.now(),
      }),
      getHistory: async () => ({ items: [] }),
      broadcast: async () => {
        throw new Error('No broadcast in finality tests');
      },
    },
  });
}

describe('Bitcoin confirmation policy', () => {
  for (const [chain, required] of [
    ['mainnet', 6],
    ['testnet4', 3],
  ] as const) {
    it(`waits for ${required} confirmations on ${chain}`, async () => {
      vi.useFakeTimers();
      const lookup = vi
        .fn<BitcoinDataSource['getTransaction']>()
        .mockResolvedValueOnce({
          hash: '11'.repeat(32),
          status: 'confirmed',
          confirmations: required - 1,
        })
        .mockResolvedValueOnce({
          hash: '11'.repeat(32),
          status: 'confirmed',
          confirmations: required,
        });
      const result = adapter(chain, lookup).waitForFinal('11'.repeat(32));
      await vi.advanceTimersByTimeAsync(15_000);
      expect((await result).confirmations).toBe(required);
      expect(lookup).toHaveBeenCalledTimes(2);
    });
  }
  it('aborts status waiting without reporting a broadcast failure', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const result = adapter('mainnet', async () => null).waitForFinal('11'.repeat(32), {
      signal: controller.signal,
    });
    const assertion = expect(result).rejects.toMatchObject({
      name: 'AbortError',
    });
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    await assertion;
  });
});
