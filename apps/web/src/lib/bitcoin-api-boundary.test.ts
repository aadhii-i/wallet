import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@qd/rpc';
import { createBitcoinDataSource } from './bitcoin-api';
import { BITCOIN_GENESIS } from './bitcoin-readiness';

const api = vi.hoisted(() => ({
  btcIdentity: vi.fn(),
  btcTransaction: vi.fn(),
  btcBroadcast: vi.fn(),
}));
vi.mock('./api', () => ({ getApi: async () => api }));

beforeEach(() => {
  vi.resetAllMocks();
  api.btcIdentity.mockResolvedValue({ genesis: BITCOIN_GENESIS.mainnet });
});

describe('Bitcoin data source network and status boundary', () => {
  it('never treats an unconfigured network as an absent transaction', async () => {
    const unavailable = new ApiError(404, 'NOT_FOUND');
    api.btcIdentity.mockRejectedValue(unavailable);
    await expect(createBitcoinDataSource('mainnet').getTransaction('11'.repeat(32))).rejects.toBe(
      unavailable,
    );
    expect(api.btcTransaction).not.toHaveBeenCalled();
  });

  it('reports a missing transaction only after verifying its network', async () => {
    api.btcTransaction.mockRejectedValue(new ApiError(404, 'NOT_FOUND'));
    await expect(
      createBitcoinDataSource('mainnet').getTransaction('11'.repeat(32)),
    ).resolves.toBeNull();
    expect(api.btcIdentity).toHaveBeenCalledWith('mainnet');
  });

  it('keeps confirmation counts and rejects invalid provider counts', async () => {
    const source = createBitcoinDataSource('mainnet');
    for (const confirmations of [-1, 1.5, Number.NaN, undefined]) {
      api.btcTransaction.mockResolvedValue({
        txid: '11'.repeat(32),
        status: 'confirmed',
        confirmations,
      });
      await expect(source.getTransaction('11'.repeat(32))).rejects.toThrow('confirmation count');
    }
    api.btcTransaction.mockResolvedValue({
      txid: '11'.repeat(32),
      status: 'confirmed',
      confirmations: 5,
    });
    expect(await source.getTransaction('11'.repeat(32))).toMatchObject({
      confirmations: 5,
      status: 'confirmed',
    });
    api.btcTransaction.mockResolvedValue({
      txid: '11'.repeat(32),
      status: 'confirmed',
      confirmations: 0,
    });
    expect(await source.getTransaction('11'.repeat(32))).toMatchObject({
      confirmations: 0,
      status: 'pending',
    });
  });

  it('forces a fresh identity check before forwarding signed bytes', async () => {
    const source = createBitcoinDataSource('mainnet');
    api.btcTransaction.mockResolvedValue({
      txid: '11'.repeat(32),
      status: 'pending',
      confirmations: 0,
    });
    await source.getTransaction('11'.repeat(32));
    api.btcIdentity.mockResolvedValue({ genesis: BITCOIN_GENESIS.testnet4 });
    await expect(source.broadcast('test-only-placeholder')).rejects.toThrow('identity mismatch');
    expect(api.btcIdentity).toHaveBeenCalledTimes(2);
    expect(api.btcBroadcast).not.toHaveBeenCalled();
  });
});
