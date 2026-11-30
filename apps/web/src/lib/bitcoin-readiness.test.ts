import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertBitcoinNetwork,
  assertLiveBitcoinFees,
  BITCOIN_GENESIS,
  checkBitcoinReadiness,
} from './bitcoin-readiness';

const api = vi.hoisted(() => ({ btcIdentity: vi.fn(), btcFees: vi.fn() }));
vi.mock('./api', () => ({ getApi: async () => api }));
const quote = () => ({
  low: 1,
  market: 2,
  aggressive: 3,
  tipHeight: 100,
  quotedAt: new Date().toISOString(),
  live: true,
  capped: false,
});

beforeEach(() => {
  vi.resetAllMocks();
  api.btcIdentity.mockImplementation(async (chain) => ({
    genesis: BITCOIN_GENESIS[chain as keyof typeof BITCOIN_GENESIS],
  }));
  api.btcFees.mockResolvedValue({ fees: quote() });
});

describe('Bitcoin readiness boundary', () => {
  it('checks each selected network explicitly, without silently choosing another', async () => {
    expect((await checkBitcoinReadiness('mainnet')).chain).toBe('mainnet');
    expect((await checkBitcoinReadiness('testnet4')).chain).toBe('testnet4');
    expect(api.btcIdentity.mock.calls.map((call) => call[0])).toEqual(['mainnet', 'testnet4']);
  });
  it('rejects another chain before requesting fees', async () => {
    api.btcIdentity.mockResolvedValue({ genesis: BITCOIN_GENESIS.testnet4 });
    await expect(checkBitcoinReadiness('mainnet')).rejects.toThrow('identity mismatch');
    expect(api.btcFees).not.toHaveBeenCalled();
  });
  it('does not convert an unavailable identity into readiness', async () => {
    api.btcIdentity.mockRejectedValue(new Error('unavailable'));
    await expect(assertBitcoinNetwork('mainnet')).rejects.toThrow('unavailable');
  });
  it('rejects guessed, capped or malformed quotes', () => {
    for (const change of [
      { live: undefined },
      { live: false },
      { capped: true },
      { market: 0 },
      { low: NaN },
      { aggressive: 1.5 },
      { tipHeight: 0 },
    ]) {
      expect(() => assertLiveBitcoinFees({ ...quote(), ...change })).toThrow();
    }
  });
  it('rejects expired and future-dated quotes and accepts a fresh live quote', () => {
    const now = Date.now();
    expect(() => assertLiveBitcoinFees(quote(), now)).not.toThrow();
    for (const time of [now - 120_001, now + 30_001])
      expect(() => assertLiveBitcoinFees({ ...quote(), quotedAt: new Date(time).toISOString() }, now)).toThrow('stale');
  });
});
