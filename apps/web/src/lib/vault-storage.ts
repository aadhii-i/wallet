import type { openKv } from './idb';

type Storage = ReturnType<typeof openKv>;
const key = 'qdShareStore';
const marker = 'moved:qd-vault:v1';

// Called under the origin-wide worker lock. Never retire the legacy copy before
// durable commit. A crash between databases leaves two identical ciphertexts.
export async function consolidateShares(vault: Storage, legacy: Storage) {
  const old = await legacy.get<unknown>(key);
  if (old === undefined) return;
  const current = await vault.get<unknown>(key);
  if (old === marker) {
    if (!current) throw Error('Missing migrated share store');
    return;
  }
  if (!old || typeof old !== 'object' || !('shares' in old) || !('check' in old) ||
      !('recipientKeys' in old) || !('kdf' in old) || !('v' in old) || old.v !== 1)
    throw Error('Unrecognized encrypted share store');
  const same = (value: unknown) => JSON.stringify(value) === JSON.stringify(old);
  if (current !== undefined && !same(current)) throw Error('Conflicting encrypted share stores');
  if (current === undefined) await vault.atomicSet([[key, old]]);
  if (!same(await vault.get(key))) throw Error('Share migration readback failed');
  await legacy.update<unknown>(key, value => {
    if (!same(value)) throw Error('Legacy shares changed during migration');
    return marker;
  });
}
