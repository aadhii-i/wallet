'use client';
/**
 * The common end of both recovery routes (ADR 0025): the vault now holds the
 * recovered phrase. Join the phrase's account, then move the shared-wallet
 * seats here and restore shares and policies. The result (no secrets) is kept
 * in sessionStorage for the "Your account is back" screen.
 */
import { getApi } from './api';
import { restoreAfterRecovery, type RestoreReport } from './recovery';
import { syncWithBackend } from './sync';
import { vault } from './vault-client';

export interface RecoverySummary extends RestoreReport {
  otherDevices: { id: string; label: string; lastSeenAt: string }[];
}

const KEY = 'qd-recovery-summary';

export async function finishRecovery(password: string): Promise<RecoverySummary> {
  await syncWithBackend(); // joins the account of this phrase (or creates one if none exists)
  try {
    await vault.call('qdShareUnlock', { password }); // shares are restored into the share store
  } catch {
    // Without it, shares cannot be restored now; the shared-wallet page offers it later.
  }
  const report = await restoreAfterRecovery();
  let otherDevices: RecoverySummary['otherDevices'] = [];
  try {
    const { devices } = await (await getApi()).devices();
    otherDevices = devices.filter((d) => !d.current && !d.revokedAt).map((d) => ({ id: d.id, label: d.label, lastSeenAt: d.lastSeenAt }));
  } catch {
    // Offline: the device list is in Settings.
  }
  const summary = { ...report, otherDevices };
  try {
    sessionStorage.setItem(KEY, JSON.stringify(summary));
  } catch {
    /* private mode: the screen falls back to a generic message */
  }
  return summary;
}

export function readRecoverySummary(): RecoverySummary | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as RecoverySummary) : null;
  } catch {
    return null;
  }
}

export function clearRecoverySummary(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
