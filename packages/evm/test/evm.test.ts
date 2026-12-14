import { describe, expect, it } from 'vitest';
import { mnemonicToAccount } from 'viem/accounts';
import { custom, encodeFunctionData, erc20Abi, http, parseEther, parseGwei, parseTransaction, recoverTransactionAddress, serializeTransaction } from 'viem';
import { createNetworkRegistry, assetsForNetwork, type TransferIntent } from '@qd/blockchain';
import { HDKeyring, HDSigner } from '@qd/wallet-core';
import { EvmAdapter, NonceTracker, discoverAccounts, type EvmUnsignedTx } from '../src';

const registry = createNetworkRegistry({ includeLocal: true });
const anvil = registry.require('anvil') as never;
const mainnet = registry.require('eth-mainnet') as never;
const ANVIL_MNEMONIC = 'test test test test test test test test test test test junk';
const A0 = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const A1 = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

import { keccak256 } from 'viem';

async function signedFixture(chainId: number) {
  const raw = await mnemonicToAccount(ANVIL_MNEMONIC).signTransaction({
    chainId, type: 'eip1559', nonce: 1, gas: 21000n, to: A1, value: 1n,
    maxFeePerGas: 2n, maxPriorityFeePerGas: 1n,
  });
  return { raw, hash: keccak256(raw) };
}

/** Minimal fake JSON-RPC node for deterministic unit tests. */
function fakeNode(overrides: Record<string, (params: unknown[]) => unknown> = {}) {
  const calls: string[] = [];
  const handlers: Record<string, (params: unknown[]) => unknown> = {
    eth_chainId: () => '0x1',
    eth_getCode: () => '0x',
    eth_estimateGas: () => '0xfde8', // 65000
    eth_getTransactionCount: () => '0x5',
    eth_feeHistory: () => ({
      oldestBlock: '0x1',
      baseFeePerGas: ['0x3b9aca00', '0x3b9aca00', '0x4a817c800'], // next base = 20 gwei
      gasUsedRatio: [0.5, 0.5],
      reward: [
        ['0x1', '0x3b9aca00', '0x77359400'],
        ['0x1', '0x3b9aca00', '0x77359400'],
      ],
    }),
    ...overrides,
  };
  const transport = custom({
    async request({ method, params }) {
      calls.push(method);
      const h = handlers[method];
      if (!h) throw new Error(`unexpected method ${method}`);
      return h((params ?? []) as unknown[]);
    },
  });
  return { transport, calls };
}

const intentNative = (amount = parseEther('1')): TransferIntent => ({
  from: A0,
  to: A1,
  asset: assetsForNetwork(mainnet)[0]!,
  amount,
});

describe('EvmAdapter (unit)', () => {
  it('validates addresses with EIP-55', () => {
    const a = new EvmAdapter({ network: mainnet, transport: fakeNode().transport });
    expect(a.validateAddress(A1.toLowerCase())).toEqual({ valid: true, normalized: A1 });
    expect(a.validateAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79c8').reason).toBe('checksum');
    expect(a.validateAddress('0x1234').reason).toBe('format');
    expect(a.validateAddress(' ' + A1 + ' ').valid).toBe(true);
  });

  it('floors native transfer gas at 21000 and orders fee tiers', async () => {
    const { transport } = fakeNode({ eth_estimateGas: () => '0x2ee0' }); // node says 12000
    const a = new EvmAdapter({ network: mainnet, transport });
    const q = await a.estimateFee(intentNative());
    expect(q.options.market.params.gas).toBe(21000n);
    expect(q.options.market.params.maxPriorityFeePerGas).toBe(parseGwei('1'));
    expect(q.options.market.params.maxFeePerGas).toBe(parseGwei('41'));
    expect(q.options.low.maxFee <= q.options.market.maxFee).toBe(true);
    expect(q.options.market.maxFee <= q.options.aggressive.maxFee).toBe(true);
    expect(q.options.low.params.maxPriorityFeePerGas).toBe(1_000_000n); // floored
  });

  it('pads estimateGas by 20% for token transfers', async () => {
    const { transport } = fakeNode();
    const a = new EvmAdapter({ network: mainnet, transport });
    const usdc = a.listAssets().find((x) => x.symbol === 'USDC')!;
    const q = await a.estimateFee({ from: A0, to: A1, asset: usdc, amount: 1_000_000n });
    expect(q.options.market.params.gas).toBe(78000n);
  });

  it('builds with the registry chain id, never the RPC one', async () => {
    const { transport } = fakeNode({ eth_chainId: () => '0x2a' });
    const a = new EvmAdapter({ network: mainnet, transport });
    const q = await a.estimateFee(intentNative());
    const u = await a.buildTransaction(intentNative(), q.options.market);
    expect(u.tx.chainId).toBe(1);
    expect(u.tx.nonce).toBe(5);
    expect(a.describe(u)).toMatchObject({ to: A1, amount: parseEther('1'), networkId: 'eth-mainnet', nonce: 5 });
  });

  it('describes ERC-20 transfers from calldata', async () => {
    const { transport } = fakeNode();
    const a = new EvmAdapter({ network: mainnet, transport });
    const usdc = a.listAssets().find((x) => x.symbol === 'USDC')!;
    const q = await a.estimateFee({ from: A0, to: A1, asset: usdc, amount: 2_500_000n });
    const u = await a.buildTransaction({ from: A0, to: A1, asset: usdc, amount: 2_500_000n }, q.options.market);
    const d = a.describe(u);
    expect(d.asset.symbol).toBe('USDC');
    expect(d.to).toBe(A1);
    expect(d.amount).toBe(2_500_000n);
    expect(u.tx.to).toBe(usdc.contract);
  });

  it('refuses to describe a tx for another chain or an unknown contract call', () => {
    const a = new EvmAdapter({ network: mainnet, transport: fakeNode().transport });
    const base = { type: 'eip1559' as const, nonce: 0, gas: 21000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n };
    const wrongChain: EvmUnsignedTx = {
      networkId: 'eth-mainnet',
      from: A0,
      tx: { ...base, chainId: 10, to: A1 },
      serializedUnsigned: serializeTransaction({ ...base, chainId: 10, to: A1 }),
      warnings: [],
    };
    expect(() => a.describe(wrongChain)).toThrow(/network/);
    const data = encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [A1, 1n] });
    const approve = serializeTransaction({ ...base, chainId: 1, to: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', data });
    expect(() => a.describe({ ...wrongChain, serializedUnsigned: approve })).toThrow(/Unsupported token call/);
  });

  it('rejects absurd gas limits from the RPC', async () => {
    const { transport } = fakeNode({ eth_getCode: () => '0x6000', eth_estimateGas: () => '0x3b9aca00' });
    const a = new EvmAdapter({ network: mainnet, transport });
    const q = await a.estimateFee(intentNative());
    await expect(a.buildTransaction(intentNative(), q.options.market)).rejects.toMatchObject({ code: 'GAS_ESTIMATION_FAILED' });
  });

  it('never reuses a nonce when the RPC lags behind local state', async () => {
    const tracker = new NonceTracker();
    tracker.markUsed(1, A0, 7);
    const { transport } = fakeNode(); // RPC says 5
    const a = new EvmAdapter({ network: mainnet, transport, nonceTracker: tracker });
    const q = await a.estimateFee(intentNative());
    const u = await a.buildTransaction(intentNative(), q.options.market);
    expect(u.tx.nonce).toBe(8);
    expect(u.warnings).toContain('NONCE_BEHIND_LOCAL');
  });

  it('detects an RPC that returns a different tx hash on broadcast', async () => {
    const { transport } = fakeNode({ eth_sendRawTransaction: () => `0x${'11'.repeat(32)}` });
    const a = new EvmAdapter({ network: mainnet, transport });
    await expect(
      a.broadcastTransaction({ networkId: 'eth-mainnet', ...await signedFixture(1) }),
    ).rejects.toMatchObject({ code: 'BROADCAST_UNKNOWN' });
  });
});

const sepolia = registry.require('sepolia') as never;
const SEPOLIA_HEX = '0xaa36a7'; // 11155111

describe('EvmAdapter on Ethereum Sepolia (unit)', () => {
  it('reports connectivity, latest block and the verified chain id', async () => {
    const { transport } = fakeNode({ eth_chainId: () => SEPOLIA_HEX, eth_blockNumber: () => '0x8a1b2c' });
    const a = new EvmAdapter({ network: sepolia, transport });
    await expect(a.getChainStatus()).resolves.toEqual({ chainId: 11155111, blockNumber: 0x8a1b2cn });
  });

  it('refuses an RPC that serves Mainnet under the Sepolia network', async () => {
    const { transport } = fakeNode({ eth_chainId: () => '0x1', eth_blockNumber: () => '0x1' });
    const a = new EvmAdapter({ network: sepolia, transport });
    await expect(a.getChainStatus()).rejects.toMatchObject({ code: 'CHAIN_MISMATCH', fundsMoved: 'no' });
  });

  it('reports an unreachable RPC without exposing its URL', async () => {
    const secret = 'alch_TESTSECRETKEY';
    const a = new EvmAdapter({ network: sepolia, transport: http(`http://127.0.0.1:1/v2/${secret}`, { retryCount: 0, timeout: 2000 }) });
    const err = await a.getChainStatus().catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'NETWORK_UNAVAILABLE', retryable: true });
    const e = err as { message: string; userMessage: string; technical?: string };
    for (const text of [e.message, e.userMessage, e.technical ?? '']) expect(text).not.toContain(secret);
  });

  it('reads the native balance in wei', async () => {
    const { transport } = fakeNode({ eth_getBalance: () => '0x2386f26fc10000' }); // 0.01 ETH
    const a = new EvmAdapter({ network: sepolia, transport });
    expect(await a.getBalance(A0)).toBe(parseEther('0.01'));
  });

  // Regression: tx 0xd447a5b5…cadad4 (and nonce 0 before it) failed out of gas on Sepolia.
  // A native transfer to a codeless, never-used account was given a fixed 21000 gas,
  // but the network charged 207391 to create the recipient account.
  it('estimates gas for native transfers to codeless new accounts instead of assuming 21000', async () => {
    const { transport, calls } = fakeNode({ eth_getCode: () => '0x', eth_estimateGas: () => '0x32a1f' });
    const a = new EvmAdapter({ network: sepolia, transport });
    const intent: TransferIntent = { from: A0, to: A1, asset: assetsForNetwork(sepolia)[0]!, amount: parseEther('0.02') };
    const q = await a.estimateFee(intent);
    expect(calls).toContain('eth_estimateGas');
    expect(q.options.market.params.gas).toBe((207_391n * 12n) / 10n);
    const u = await a.buildTransaction(intent, q.options.market);
    expect(u.tx.gas).toBeGreaterThan(207_391n);
  });

  it('fails the quote rather than guessing gas when estimation fails', async () => {
    const { transport } = fakeNode({
      eth_estimateGas: () => {
        throw new Error('out of gas: gas required exceeds: 21000');
      },
    });
    const a = new EvmAdapter({ network: sepolia, transport });
    const intent: TransferIntent = { from: A0, to: A1, asset: assetsForNetwork(sepolia)[0]!, amount: 1n };
    await expect(a.estimateFee(intent)).rejects.toThrow(/out of gas/);
  });

  it('builds, signs and assembles a Sepolia transfer with chain id 11155111', async () => {
    const { transport } = fakeNode({ eth_chainId: () => SEPOLIA_HEX, eth_estimateGas: () => '0x5208' });
    const a = new EvmAdapter({ network: sepolia, transport });
    const intent: TransferIntent = { from: A0, to: A1, asset: assetsForNetwork(sepolia)[0]!, amount: parseEther('0.001') };
    const q = await a.estimateFee(intent);
    const u = await a.buildTransaction(intent, q.options.market);
    expect(u.tx).toMatchObject({ chainId: 11155111, nonce: 5, gas: 25200n, value: parseEther('0.001') });

    const signer = new HDSigner(await HDKeyring.fromMnemonic(ANVIL_MNEMONIC));
    const payload = a.signingPayload(u);
    const sig = await signer.sign({ account: { id: 'a0', hdIndex: 0 }, payload, confirmation: signer.confirmations.issue(payload) });
    const signed = a.assembleSigned(u, sig);
    const parsed = parseTransaction(signed.raw);
    expect(parsed.chainId).toBe(11155111);
    expect(await recoverTransactionAddress({ serializedTransaction: signed.raw as never })).toBe(A0);
  });

  it('refuses to sign when the payload chain differs from the declared network', async () => {
    const a = new EvmAdapter({ network: sepolia, transport: fakeNode().transport });
    const intent: TransferIntent = { from: A0, to: A1, asset: assetsForNetwork(sepolia)[0]!, amount: 1n };
    const u = await a.buildTransaction(intent, { tier: 'market', maxFee: 0n, estimatedFee: 0n, etaSeconds: 0, params: { gas: 21000n, maxFeePerGas: 2n, maxPriorityFeePerGas: 1n } });
    const signer = new HDSigner(await HDKeyring.fromMnemonic(ANVIL_MNEMONIC));
    const payload = { ...a.signingPayload(u), chainId: 1 }; // claims Mainnet
    await expect(
      signer.sign({ account: { id: 'a0', hdIndex: 0 }, payload, confirmation: signer.confirmations.issue(payload) }),
    ).rejects.toMatchObject({ code: 'INVALID_PAYLOAD' });
  });

  it('surfaces a rejected broadcast and does not record the nonce', async () => {
    const tracker = new NonceTracker();
    const { transport } = fakeNode({
      eth_sendRawTransaction: () => {
        throw new Error('insufficient funds for gas * price + value');
      },
    });
    const a = new EvmAdapter({ network: sepolia, transport, nonceTracker: tracker });
    await expect(a.broadcastTransaction({ networkId: 'sepolia', ...await signedFixture(11155111) })).rejects.toThrow(/insufficient funds/);
    expect(tracker.lastUsed(11155111, A0)).toBeUndefined();
  });
});

const ANVIL_URL = process.env.ANVIL_RPC_URL;

describe.runIf(ANVIL_URL)('EvmAdapter against Anvil (integration)', () => {
  it('derives, signs, broadcasts and confirms a native transfer', async () => {
    const adapter = new EvmAdapter({ network: anvil, transport: http(ANVIL_URL) });
    const keyring = await HDKeyring.fromMnemonic(ANVIL_MNEMONIC);
    const signer = new HDSigner(keyring);
    const from = keyring.evmAddress(0);
    const to = keyring.evmAddress(9);

    const before = await adapter.getBalance(to);
    const intent: TransferIntent = { from, to, asset: adapter.listAssets()[0]!, amount: parseEther('0.25') };
    const quote = await adapter.estimateFee(intent);
    const unsigned = await adapter.buildTransaction(intent, quote.options.market);
    const review = adapter.describe(unsigned);
    expect(review).toMatchObject({ from, to, amount: parseEther('0.25') });

    const payload = adapter.signingPayload(unsigned);
    const token = signer.confirmations.issue(payload);
    const sig = await signer.sign({ account: { id: 'a0', hdIndex: 0 }, payload, confirmation: token });
    const signed = adapter.assembleSigned(unsigned, sig);
    const hash = await adapter.broadcastTransaction(signed);
    expect(hash).toBe(signed.hash);

    const final = await adapter.waitForFinal(hash, { timeoutMs: 20_000 });
    expect(final.status).toBe('confirmed');
    expect(final.fee! > 0n).toBe(true);
    expect(await adapter.getBalance(to)).toBe(before + parseEther('0.25'));
  }, 30_000);

  it('discovers funded accounts on import', async () => {
    const adapter = new EvmAdapter({ network: anvil, transport: http(ANVIL_URL) });
    const keyring = await HDKeyring.fromMnemonic(ANVIL_MNEMONIC);
    // Anvil funds indexes 0..9; with gap 2 and max 12 we should see 0..9
    const used = await discoverAccounts([adapter], (i) => keyring.evmAddress(i), { gap: 2, max: 12 });
    expect(used).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  }, 30_000);
});

describe('NonceTracker persistence (audit finding 7)', () => {
  it('restores and reports snapshots', () => {
    const snaps: Record<string, number>[] = [];
    const t = new NonceTracker({ [`1:${A0.toLowerCase()}`]: 4 }, (s) => snaps.push(s));
    expect(t.lastUsed(1, A0)).toBe(4);
    t.markUsed(1, A0, 3); // lower nonce never regresses
    expect(snaps).toHaveLength(0);
    t.markUsed(1, A0, 5);
    expect(snaps.at(-1)).toEqual({ [`1:${A0.toLowerCase()}`]: 5 });
  });
});
it('rejects invalid amounts and checksum errors before estimating gas', async () => {
  const adapter = new EvmAdapter({ network: mainnet, transport: fakeNode().transport });
  for (const amount of [-1n, 0n, 1n << 256n]) {
    await expect(adapter.estimateFee(intentNative(amount))).rejects.toThrow('Invalid transfer amount');
  }
  await expect(adapter.estimateFee({
    ...intentNative(), to: '0x70997970C51812dc3A010C7d01b50e0d17dc79c8',
  })).rejects.toThrow('checksum');
});
it('blocks a signed transaction tagged for a different network before RPC submission', async () => {
  const { transport, calls } = fakeNode();
  const adapter = new EvmAdapter({ network: mainnet, transport });
  await expect(adapter.broadcastTransaction({ networkId: 'sepolia', raw: '0x02', hash: '0x00' }))
    .rejects.toThrow('another network');
  expect(calls).toEqual([]);
  await expect(adapter.broadcastTransaction({ networkId: 'eth-mainnet', ...await signedFixture(11155111) }))
    .rejects.toThrow('Signed bytes');
  expect(calls).toEqual([]);
});
