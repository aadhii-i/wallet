import { afterEach, expect, it, vi } from 'vitest';
import { ApiError } from '@qd/rpc';
import { HDKeyring, generateMnemonic } from '@qd/wallet-core';
import { discoverRestoredAccounts } from './accounts';

const { worker, active, identity } = vi.hoisted(() => ({worker:vi.fn(), active:vi.fn(), identity:vi.fn()}));
vi.mock('./vault-client', () => ({ vault:{call:worker} }));
vi.mock('./bitcoin-readiness', () => ({assertBitcoinNetwork:identity}));
vi.mock('./bitcoin-api', () => ({createBitcoinDataSource: () => ({isAddressUsed:active})}));
vi.mock('./chains', () => ({registry:{byId: () => ({family:'evm'})}, getEvmAdapter: () => ({getChainStatus:async () => true})}));
vi.mock('@qd/evm', () => ({discoverAccounts: async () => [0]}));
vi.mock('./store', () => ({useMeta:{getState: () => ({networkId:'sepolia',customRpc:{}})}}));
afterEach(() => vi.resetAllMocks());

it('recovers both purposes above index 19 using the restored HD keyring', async () => {
  const phrase = generateMnemonic();
  const original = await HDKeyring.fromMnemonic(phrase);
  const addresses = new Set([original.btcAddress(19,'p2tr','testnet4'),original.btcAddress(38,'p2tr','testnet4'),
    original.btcAddress(7,'p2wpkh','mainnet')]);
  const expected = original.evmAddress(38);
  original.lock();
  const keys = await HDKeyring.fromMnemonic(phrase);
  try {
    worker.mockImplementation(async (op, args) => op === 'addresses'
      ? args.indexes.map((i:number) => keys.evmAddress(i))
      : {address:keys.btcAddress(args.index,args.addressType,args.network)});
    active.mockImplementation(async address => addresses.has(address));
    const result = await discoverRestoredAccounts();
    expect(result.complete).toBe(true);
    expect(result.accounts.map(a => a.index)).toEqual([0,7,19,38]);
    expect(result.accounts.at(-1)?.address).toBe(expected);
  } finally { keys.lock(); }
});

it('treats an address lookup 404 as incomplete even at index zero', async () => {
  worker.mockImplementation(async (op,args) => op === 'addresses' ? args.indexes.map(String) : {address:'test'});
  active.mockRejectedValue(new ApiError(404,'NOT_FOUND'));
  expect((await discoverRestoredAccounts()).complete).toBe(false);
});
