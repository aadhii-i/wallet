'use client';
/**
 * Account and shared-wallet recovery, web side (ADR 0025).
 *
 * - backupEscrows(): uploads this participant's shares and native policies,
 *   encrypted in the vault worker under keys derived from the recovery phrase.
 *   The server cannot open them. Best effort: it runs on every sync.
 * - restoreAfterRecovery(): after the account was recovered on this device,
 *   moves the shared-wallet seats here (signed by the recovery key), then
 *   restores the escrowed shares and policies, each checked by the worker
 *   against the wallet's current key and this participant.
 */
import { ApiError } from '@qd/rpc';
import { getApi } from './api';
import { vault } from './vault-client';

export interface RestoreReport {
  relinkedWallets: number;
  shares: number;
  policies: number;
  /** Per-item problems (never secrets): the rest was still restored. */
  problems: string[];
}

function codeOf(e: unknown): string {
  if (e instanceof ApiError) return e.code;
  if (e && typeof e === 'object' && 'code' in e && typeof (e as { code: unknown }).code === 'string') return (e as { code: string }).code;
  return e instanceof Error ? e.message : 'unknown error';
}

/** Uploads escrows for every shared wallet this device holds a share of. Never throws. */
export async function backupEscrows(): Promise<void> {
  try {
    const status = await vault.call('status');
    if (!status.unlocked) return;
    const api = await getApi();
    const { wallets } = await api.sharedWallets();
    for (const w of wallets) {
      try {
        const { escrow, keygenId, partyIndex } = await vault.call('qdShareEscrow', { walletId: w.id });
        await api.putShareEscrow(keygenId, { walletId: w.id, partyIndex, envelope: escrow });
      } catch {
        // No share on this device, or the share store is locked: nothing to escrow now.
      }
    }
    for (const p of await vault.call('nativePolicyEscrows').catch(() => [])) {
      await api.putPolicyEscrow(p.chain, p.policyId, { walletId: p.walletId, envelope: p.escrow }).catch(() => undefined);
    }
  } catch {
    // Offline or shared wallets disabled: the next sync tries again.
  }
}

/**
 * Moves the seats to this device and restores shares and policies. The share
 * store is unlocked only when an escrow needs it. Existing callers may also
 * unlock it first. Personal-only recovery must not create shared signing data.
 */
export async function restoreAfterRecovery(unlockStorage?: () => Promise<unknown>): Promise<RestoreReport> {
  const api = await getApi();
  const report: RestoreReport = { relinkedWallets: 0, shares: 0, policies: 0, problems: [] };

  let storageReady = false;
  const prepareStorage = async () => {
    if (storageReady) return;
    await unlockStorage?.();
    storageReady = true;
  };

  try {
    const { relinkedWallets } = await api.relinkSeats(async (p) => (await vault.call('signSeatRelink', p)).signature);
    report.relinkedWallets = relinkedWallets.length;
  } catch (e) {
    // 404: shared wallets are disabled on this server; nothing to move.
    if (!(e instanceof ApiError && e.status === 404)) report.problems.push(`Moving shared-wallet seats: ${codeOf(e)}`);
  }

  try {
    const { escrows } = await api.shareEscrows();
    if (escrows.length > 0) await prepareStorage();
    for (const e of escrows) {
      try {
        const wallet = await api.sharedWallet(e.walletId);
        const keygenId = wallet.key.keyGenerationId;
        const fingerprint = wallet.key.fingerprint;
        if (!keygenId || !fingerprint || keygenId !== e.keygenId) continue; // an older key: superseded, not restorable
        const kg = await api.currentKeyGeneration(e.walletId);
        const mine = kg?.participants.find((p) => p.participantId === wallet.me.id);
        if (!mine) continue;
        await vault.call('qdRestoreShareEscrow', {
          escrow: e.envelope,
          expected: { walletId: e.walletId, keygenId, participantId: wallet.me.id, partyIndex: mine.partyIndex, fingerprint },
        });
        report.shares++;
      } catch (err) {
        report.problems.push(`Share for wallet ${e.walletId.slice(0, 8)}: ${codeOf(err)}`);
      }
    }
  } catch (e) {
    report.problems.push(`Loading share escrows: ${codeOf(e)}`);
  }

  try {
    const { escrows } = await api.policyEscrows();
    if (escrows.length > 0) await prepareStorage();
    for (const p of escrows) {
      try {
        await vault.call('restoreNativePolicyEscrow', { escrow: p.envelope, chain: p.chain, policyId: p.policyId });
        report.policies++;
      } catch (err) {
        report.problems.push(`${p.chain} policy ${p.policyId.slice(0, 8)}: ${codeOf(err)}`);
      }
    }
  } catch (e) {
    report.problems.push(`Loading policy escrows: ${codeOf(e)}`);
  }
  return report;
}
