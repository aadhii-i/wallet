import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getApi } from './api';
import { vault } from './vault-client';
import { restoreAfterRecovery } from './recovery';

vi.mock('./api', () => ({ getApi: vi.fn() }));
vi.mock('./vault-client', () => ({ vault: { call: vi.fn() } }));

const api = {
  relinkSeats: vi.fn(), shareEscrows: vi.fn(), policyEscrows: vi.fn(),
  sharedWallet: vi.fn(), currentKeyGeneration: vi.fn(),
};
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getApi).mockResolvedValue(api as never);
  api.relinkSeats.mockResolvedValue({ relinkedWallets: [] });
  api.shareEscrows.mockResolvedValue({ escrows: [] });
  api.policyEscrows.mockResolvedValue({ escrows: [] });
  api.sharedWallet.mockResolvedValue({ key: { keyGenerationId: 'generation', fingerprint: 'fingerprint' }, me: { id: 'member' } });
  api.currentKeyGeneration.mockResolvedValue({ participants: [{ participantId: 'member', partyIndex: 1 }] });
});

describe('recovery storage lifecycle', () => {
  it('does not create shared signing state for an individual-only recovery', async () => {
    const unlock = vi.fn();
    expect(await restoreAfterRecovery(unlock)).toEqual({ relinkedWallets: 0, shares: 0, policies: 0, problems: [] });
    expect(unlock).not.toHaveBeenCalled();
    expect(vault.call).not.toHaveBeenCalled();
  });

  it('unlocks once before restoring a share and a native policy', async () => {
    api.shareEscrows.mockResolvedValue({ escrows: [{ walletId: 'wallet', keygenId: 'generation', envelope: 'sealed-share' }] });
    api.policyEscrows.mockResolvedValue({ escrows: [{ chain: 'bitcoin', policyId: 'policy', envelope: 'sealed-policy' }] });
    let unlocked = false;
    const unlock = vi.fn(async () => { unlocked = true; });
    vi.mocked(vault.call).mockImplementation(async () => { expect(unlocked).toBe(true); return undefined as never; });
    expect(await restoreAfterRecovery(unlock)).toMatchObject({ shares: 1, policies: 1, problems: [] });
    expect(unlock).toHaveBeenCalledTimes(1);
    expect(vault.call).toHaveBeenCalledWith('qdRestoreShareEscrow', expect.objectContaining({ escrow: 'sealed-share' }));
    expect(vault.call).toHaveBeenCalledWith('restoreNativePolicyEscrow', { escrow: 'sealed-policy', chain: 'bitcoin', policyId: 'policy' });
  });

  it('unlocks for native-policy recovery even when no Raccoon share is available', async () => {
    api.policyEscrows.mockResolvedValue({ escrows: [{ chain: 'hedera', policyId: 'policy', envelope: 'sealed-policy' }] });
    const unlock = vi.fn(async () => undefined);
    expect(await restoreAfterRecovery(unlock)).toMatchObject({ shares: 0, policies: 1, problems: [] });
    expect(unlock).toHaveBeenCalledOnce();
    expect(vault.call).toHaveBeenCalledWith('restoreNativePolicyEscrow', { escrow: 'sealed-policy', chain: 'hedera', policyId: 'policy' });
  });

  it('reports a failed unlock and does not import a policy into locked storage', async () => {
    api.policyEscrows.mockResolvedValue({ escrows: [{ chain: 'hedera', policyId: 'policy', envelope: 'sealed-policy' }] });
    const report = await restoreAfterRecovery(async () => { throw { code: 'STORE_LOCKED' }; });
    expect(report.policies).toBe(0);
    expect(report.problems).toEqual(['Loading policy escrows: STORE_LOCKED']);
    expect(vault.call).not.toHaveBeenCalled();
  });
});
