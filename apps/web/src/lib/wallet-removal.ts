import { getApi } from './api';
import { vault } from './vault-client';
import { removalBlockers } from './removal-safety';

/** Both checks must succeed; an unavailable service is never an empty membership list. */
export async function checkWalletRemoval() {
  const [local, remote] = await Promise.all([
    vault.call('removalStatus'),
    getApi().then((api) => api.sharedWallets()),
  ]);
  if (!remote || !Array.isArray(remote.wallets))
    throw new Error('Shared-wallet participation could not be checked.');
  return removalBlockers(local, remote.wallets.length);
}
