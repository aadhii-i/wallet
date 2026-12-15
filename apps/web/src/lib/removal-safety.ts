/** Public storage checks only. No recovery phrase or signing key is read. */
import { ledgerState, type BitcoinLedger } from './bitcoin-ledger';
export interface LocalRemovalSafety {
  sharedRecords: boolean;
  bitcoinTransactions: boolean;
}

function hasRecord(name: string, protectedRecord: (value: unknown, key: IDBValidKey) => boolean): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('kv');
    request.onerror = () => reject(new Error('Recovery storage could not be checked.'));
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction('kv', 'readonly');
      let found = false;
      const cursor = transaction.objectStore('kv').openCursor();
      cursor.onsuccess = () => {
        if (!cursor.result) return;
        if (protectedRecord(cursor.result.value, cursor.result.key)) found = true;
        else cursor.result.continue();
      };
      transaction.oncomplete = () => {
        db.close();
        resolve(found);
      };
      transaction.onabort = transaction.onerror = () => {
        db.close();
        reject(new Error('Recovery storage could not be checked.'));
      };
    };
  });
}

/** Retain shared policies/device context and saved Bitcoin payment evidence. */
export function protectedBitcoinRecord(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return true;
  if ('records' in value) return true;
  // Only a recognized discovery-only personal ledger may be discarded.
  try {
    const state = ledgerState(value as BitcoinLedger);
    return (
      Array.isArray(state.signed) ||
      Array.isArray(state.reservations) ||
      Object.keys(state.signed).length > 0
    );
  } catch {
    return true;
  }
}

export async function localRemovalSafety(): Promise<LocalRemovalSafety> {
  const [shares, hedera, bitcoinTransactions, migrated] = await Promise.all([
    hasRecord('qd-shares', () => true),
    hasRecord('qd-hedera-shared', () => true),
    hasRecord('qd-bitcoin', protectedBitcoinRecord),
    hasRecord('qd-vault', (_, key) => key === 'qdShareStore'),
  ]);
  return { sharedRecords: shares || migrated || hedera, bitcoinTransactions };
}

export function removalBlockers(local: LocalRemovalSafety, sharedWalletCount: number): string[] {
  const reasons: string[] = [];
  if (local.sharedRecords || sharedWalletCount > 0)
    reasons.push(
      'This device belongs to a shared wallet or holds shared signing records. Account recovery can restore available encrypted backups, but this removal check has not verified those backups or replacement-device signing. Keep this device until recovery or migration is verified.',
    );
  if (local.bitcoinTransactions)
    reasons.push(
      'Saved Bitcoin payment records are present. Keep this browser until their recovery and reconciliation are complete. A recovery phrase restores keys, but cannot recreate saved transaction bytes.',
    );
  return reasons;
}
