import { beforeEach, describe, expect, it, vi } from 'vitest';
import { checkHederaMainnetReadiness } from './use-hedera-mainnet-readiness';
const api = vi.hoisted(() => ({ hederaAccountInfo: vi.fn() }));
vi.mock('./api', () => ({ getApi: async () => api }));
vi.mock('./vault-client', () => ({
  vault: { call: async () => ({ publicKey: '02' + '11'.repeat(32) }) },
}));
const account = () => ({
  network: 'mainnet',
  accountId: '0.0.123',
  deleted: false,
  receiverSignatureRequired: false,
  key: { type: 'ECDSA_SECP256K1', key: '02' + '11'.repeat(32) },
});
beforeEach(() => {
  vi.resetAllMocks();
  api.hederaAccountInfo.mockResolvedValue(account());
});
describe('Hedera mainnet receiving boundary', () => {
  it('requires the selected ledger and derived key', async () => {
    await expect(checkHederaMainnetReadiness('0.0.123', 0)).resolves.toMatchObject({
      accountId: '0.0.123',
    });
    expect(api.hederaAccountInfo).toHaveBeenCalledWith('0.0.123', 'mainnet');
  });
  it('rejects Testnet, another account, deleted accounts and unsupported receiving rules', async () => {
    for (const change of [
      { network: 'testnet' },
      { accountId: '0.0.456' },
      { deleted: true },
      { deleted: undefined },
      { receiverSignatureRequired: true },
      { key: { type: 'ECDSA_SECP256K1', key: '03' + '22'.repeat(32) } },
    ]) {
      api.hederaAccountInfo.mockResolvedValue({ ...account(), ...change });
      await expect(checkHederaMainnetReadiness('0.0.123', 0)).rejects.toThrow();
    }
  });
  it('does not turn a provider outage into readiness', async () => {
    api.hederaAccountInfo.mockRejectedValue(new Error('unavailable'));
    await expect(checkHederaMainnetReadiness('0.0.123', 0)).rejects.toThrow('unavailable');
  });
});
