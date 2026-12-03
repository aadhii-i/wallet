import { beforeEach, describe, expect, it, vi } from 'vitest';
import { protectedBitcoinRecord, removalBlockers } from './removal-safety';
import { checkWalletRemoval } from './wallet-removal';

const mocks = vi.hoisted(() => ({ local: vi.fn(), wallets: vi.fn() }));
vi.mock('./vault-client', () => ({ vault: { call: mocks.local } }));
vi.mock('./api', () => ({ getApi: async () => ({ sharedWallets: mocks.wallets }) }));
const clear = { sharedRecords: false, bitcoinTransactions: false };
beforeEach(() => {
  mocks.local.mockReset().mockResolvedValue(clear);
  mocks.wallets.mockReset().mockResolvedValue({ wallets: [] });
});

describe('wallet removal safeguards', () => {
  it('allows a discovery-only personal Bitcoin record', () => {
    expect(
      protectedBitcoinRecord({
        version: 1,
        signed: {},
        reservations: {},
        next: 0,
        highestUsed: -1,
      }),
    ).toBe(false);
  });
  it('protects personal signed bytes even after their status changes', () => {
    expect(
      protectedBitcoinRecord({
        version: 1,
        next: 0,
        highestUsed: -1,
        reservations: {},
        signed: { fixture: { raw: 'public-fixture', status: 'confirmed' } },
      }),
    ).toBe(true);
  });
  it.each([
    null,
    [],
    { version: 2, signed: {} },
    { version: 1, signed: [] },
    { future: 'schema' },
    { records: {} },
  ])('does not erase an unknown or shared Bitcoin record: %j', (value) => {
    expect(protectedBitcoinRecord(value)).toBe(true);
  });
  it('allows a clean individual wallet only after both checks', async () => {
    await expect(checkWalletRemoval()).resolves.toEqual([]);
    expect(mocks.local).toHaveBeenCalledWith('removalStatus');
    expect(mocks.wallets).toHaveBeenCalledOnce();
  });
  it('protects shared device identity even before any local share is provisioned', async () => {
    mocks.wallets.mockResolvedValue({ wallets: [{ id: 'fixture-group' }] });
    expect(await checkWalletRemoval()).toHaveLength(1);
  });
  it('retains archived local shared records even if the server lists no group', () => {
    expect(removalBlockers({ ...clear, sharedRecords: true }, 0)).toHaveLength(1);
  });
  it('retains saved Bitcoin transaction evidence', () => {
    expect(removalBlockers({ ...clear, bitcoinTransactions: true }, 0)).toHaveLength(1);
  });
  it('reports both recovery requirements when both kinds of records exist', () => {
    expect(removalBlockers({ sharedRecords: true, bitcoinTransactions: true }, 1)).toHaveLength(2);
  });
  it('fails closed when server membership cannot be verified', async () => {
    mocks.wallets.mockRejectedValue(new Error('offline'));
    await expect(checkWalletRemoval()).rejects.toThrow('offline');
  });
  it('fails closed when local storage cannot be verified', async () => {
    mocks.local.mockRejectedValue(new Error('storage unavailable'));
    await expect(checkWalletRemoval()).rejects.toThrow('storage unavailable');
  });
  it('does not interpret a malformed membership response as no memberships', async () => {
    mocks.wallets.mockResolvedValue({});
    await expect(checkWalletRemoval()).rejects.toThrow('could not be checked');
  });
});
