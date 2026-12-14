import type { BitcoinAddressType, BitcoinChain } from '@qd/blockchain';
import type { BitcoinDataSource, BitcoinWalletScope } from '@qd/bitcoin';
import { vault } from './vault-client';
import { BITCOIN_GAP, BITCOIN_SCAN_LIMIT } from './bitcoin-ledger';

/** A failed lookup cannot close a recovery gap. Preserve earlier hits in the caller. */
export async function scanBitcoinBranch(
  used: (index: number) => Promise<boolean>, found: (index: number) => void,
  expired: () => boolean, limit = BITCOIN_SCAN_LIMIT,
) {
  let empty = 0;
  for (let i = 0; i < limit && !expired(); i++) {
    const result = await used(i);
    if (expired() || typeof result !== 'boolean') return false;
    if (result) { found(i); empty = 0; }
    else if (++empty === BITCOIN_GAP) return true;
  }
  return false;
}

/** Discovery never treats an upstream error as an unused address. */
export function bitcoinWalletScope(
  account: number,
  network: BitcoinChain,
  addressType: BitcoinAddressType,
  source: BitcoinDataSource,
): BitcoinWalletScope {
  let cached:
    | { root: string; allocated: number; at: number; result: Awaited<ReturnType<BitcoinWalletScope['discover']>> }
    | undefined;
  if (source.chain !== network) throw Error('Bitcoin discovery network mismatch');
  const pending = new Map<string, ReturnType<BitcoinWalletScope['discover']>>();
  const discover = async () => {
    const { address: root } = await vault.call('btcAddress', { index: account, network, addressType });
    const plan = await vault.call('btcChangePlan', { account, network, addressType });
    if (cached?.root === root && cached.allocated === plan.index && Date.now() - cached.at < 30_000)
      return cached.result;
    const scope = root + ':' + plan.index;
    const existing = pending.get(scope);
    if (existing) return existing;
    const scan = (async () => {
      const addresses: { address: string; changeIndex?: number }[] = [{ address: root }];
      let empty = 0,
        highestUsed = -1;
      for (let start = 0; start < BITCOIN_SCAN_LIMIT; start += BITCOIN_GAP) {
        const batch = await vault.call('btcChangeAddresses', {
          account,
          start,
          count: BITCOIN_GAP,
          network,
          addressType,
        });
        if (batch.length !== BITCOIN_GAP || batch.some((e, i) => e.changeIndex !== start + i || !e.address))
          throw Error('Incomplete Bitcoin change derivation');
        for (const entry of batch) {
          const used = source.isAddressUsed
            ? await source.isAddressUsed(entry.address)
            : (await source.getHistory(entry.address)).items.length > 0;
          if (typeof used !== 'boolean') throw Error('Missing address activity');
          if (used) {
            highestUsed = entry.changeIndex;
            empty = 0;
          } else if (entry.changeIndex >= plan.index) empty++;
          if (used || entry.changeIndex < plan.index) addresses.push(entry);
          if (empty >= BITCOIN_GAP && entry.changeIndex >= plan.index - 1) {
            const updated = await vault.call('btcChangePlan', { account, network, addressType, highestUsed, root });
            if (updated.index !== Math.max(plan.index, highestUsed + 1))
              throw Error('Bitcoin allocation changed during recovery. Refresh to rescan.');
            const result = { addresses, highestUsed };
            cached = { root, allocated: Math.max(plan.index, highestUsed + 1), at: Date.now(), result };
            return result;
          }
        }
      }
      throw new Error('Bitcoin discovery limit reached; an extended recovery scan is required');
    })();
    pending.set(scope, scan);
    try {
      return await scan;
    } finally {
      pending.delete(scope);
    }
  };
  return {
    discover,
    async change() {
      await discover();
      const { address, index } = await vault.call('btcChangePlan', { account, network, addressType });
      return { address, index };
    },
    async unavailable() {
      return new Set((await vault.call('btcChangePlan', { account, network, addressType })).unavailable);
    },
  };
}
