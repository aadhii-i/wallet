import {
  BITCOIN_TESTNET4_GENESIS,
  bitcoinPolicyId,
  sharedBitcoinOutput,
  verifyPreviousOutput,
  type BitcoinSharedPolicy,
  type SharedBitcoinCoin,
  type SharedBitcoinProposal,
  validateSharedBitcoinProposal,
} from '@qd/bitcoin';
import { bytesToHex } from '@qd/wallet-core';
import { getApi } from './api';
import { createBitcoinDataSource } from './bitcoin-api';
import { vault } from './vault-client';
import { BITCOIN_GAP, BITCOIN_SCAN_LIMIT } from './bitcoin-ledger';

export async function scanSharedBranch(branch: 0 | 1, next: number, derive: (i: number) => string,
  used: (address: string) => Promise<boolean>) {
  if (!Number.isSafeInteger(next) || next < 0 || next > BITCOIN_SCAN_LIMIT) throw Error('Invalid shared cursor');
  const paths: { branch: 0 | 1; index: number; address: string }[] = [];
  let highest = -1;
  for (let index = 0; index < BITCOIN_SCAN_LIMIT; index++) {
    const address = derive(index);
    if (await used(address)) {
      highest = index;
      paths.push({ branch, index, address });
    }
    if (index >= next - 1 && index - highest >= BITCOIN_GAP) return { paths, highest };
  }
  // Shared derivation strictly rejects indices >= 10000.
  return { paths, highest };
}

export async function checkSharedBitcoinNetwork(): Promise<void> {
  if ((await (await getApi()).btcIdentity('testnet4')).genesis !== BITCOIN_TESTNET4_GENESIS)
    throw new Error('Bitcoin network identity mismatch');
}

/** A confirmed, locally reserved coin is unavailable for a conflicting proposal. */
export async function discoverSharedBitcoin(policy: BitcoinSharedPolicy) {
  bitcoinPolicyId(policy);
  await checkSharedBitcoinNetwork();
  const source = createBitcoinDataSource('testnet4');
  const plan = await vault.call('btcSharedPlan', { policy });
  const scan = (branch: 0 | 1, next: number) => scanSharedBranch(branch, next,
    i => sharedBitcoinOutput(policy, branch, i).address, address => source.isAddressUsed!(address));
  const [receive, change] = await Promise.all([scan(0, plan.receiveNext), scan(1, plan.next)]);
  const paths = [...receive.paths, ...change.paths];
  const updated = await vault.call('btcSharedPlan', { policy, highestUsed: change.highest, receiveUsed: receive.highest });
  const unavailable = new Set(updated.unavailable),
    coins: SharedBitcoinCoin[] = [], allCoins: SharedBitcoinCoin[] = [];
  let total = 0n;
  for (const path of paths) {
    for (const coin of await source.getUtxos(path.address)) {
      total += coin.value;
      allCoins.push({...coin, branch:path.branch, addressIndex:path.index});
      if (!unavailable.has(`${coin.txid.toLowerCase()}:${coin.vout}`))
        coins.push({ ...coin, branch: path.branch, addressIndex: path.index });
    }
  }
  return {
    coins,
    allCoins,
    total,
    next: updated.next,
    candidate: updated.candidate,
    addresses: paths.map(path => path.address),
    available: coins.filter((c) => c.confirmations > 0).reduce((n, c) => n + c.value, 0n),
  };
}

export async function hydrateSharedBitcoinCoins(coins: SharedBitcoinCoin[]): Promise<SharedBitcoinCoin[]> {
  if (coins.length > 100) throw new Error('Select at most 100 Bitcoin inputs for one payment');
  const source = createBitcoinDataSource('testnet4'),
    previous = new Map<string, string>(),
    result: SharedBitcoinCoin[] = [];
  for (const coin of coins) {
    if (coin.confirmations < 1) continue;
    if (!previous.has(coin.txid)) previous.set(coin.txid, await source.getRawTransaction!(coin.txid));
    const verified = { ...coin, previousTx: previous.get(coin.txid)! };
    verifyPreviousOutput(verified);
    result.push(verified);
  }
  return result;
}

export async function recheckSharedBitcoinProposal(
  policy: BitcoinSharedPolicy,
  proposal: SharedBitcoinProposal,
  saved = false,
): Promise<void> {
  await checkSharedBitcoinNetwork();
  const tx = validateSharedBitcoinProposal(policy, proposal, saved ? Math.min(Date.now(), proposal.expiresAt - 1) : Date.now()),
    source = createBitcoinDataSource('testnet4');
  const cache = new Map<string, Awaited<ReturnType<typeof source.getUtxos>>>();
  if (!saved && proposal.changeIndex !== null &&
      await source.isAddressUsed!(sharedBitcoinOutput(policy, 1, proposal.changeIndex).address))
    throw Error('Change address already used. Refresh and create another proposal.');
  for (let i = 0; i < tx.inputsLength; i++) {
    const input = tx.getInput(i),
      path = proposal.inputPaths[i]!,
      address = sharedBitcoinOutput(policy, path.branch, path.index).address;
    if (!cache.has(address)) cache.set(address, await source.getUtxos(address));
    const current = cache.get(address)!.find((c) => c.txid === bytesToHex(input.txid!) && c.vout === input.index);
    if (!current || current.confirmations < 1 || current.value !== input.witnessUtxo!.amount)
      throw new Error('A shared Bitcoin input is no longer confirmed and unspent');
    verifyPreviousOutput({ ...current, previousTx: await source.getRawTransaction!(current.txid) });
  }
}
