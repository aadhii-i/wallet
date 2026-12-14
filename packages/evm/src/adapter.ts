import { inspectNft, nftCall, type NftRequest } from './nft';
import {
  createPublicClient,
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  parseAbi,
  zeroAddress,
  parseAbiItem,
  parseEventLogs,
  getAddress,
  isAddress,
  keccak256,
  parseTransaction,
  recoverTransactionAddress,
  serializeTransaction,
  type Hex,
  type PublicClient,
  type TransactionSerializableEIP1559,
  type Transport,
} from 'viem';
import {
  WalletError,
  assetsForNetwork,
  type AddressValidation,
  type Asset,
  type BlockchainAdapter,
  type EvmNetwork,
  type FeeOption,
  type FeeQuote,
  type Page,
  type ReviewSummary,
  type SignedTx,
  type TransferIntent,
  type TxLookup,
} from '@qd/blockchain';
import type { ActivityItem } from '@qd/shared-types';
import type { SignatureResult, SigningPayload } from '@qd/wallet-core';
import { feeStrategyFor, type EvmFeeParams } from './fees';

export interface EvmUnsignedTx {
  networkId: string;
  tx: TransactionSerializableEIP1559 & { chainId: number; nonce: number; gas: bigint };
  from: Hex;
  serializedUnsigned: Hex;
  warnings: ('NONCE_GAP' | 'NONCE_BEHIND_LOCAL')[];
}

export interface HistorySource {
  list(address: string, networkId: string, cursor?: string): Promise<Page<ActivityItem>>;
}

const erc165Abi = parseAbi(['function supportsInterface(bytes4 interfaceId) view returns (bool)']);

export interface EvmAdapterOptions {
  network: EvmNetwork;
  transport: Transport;
  /** Extra user-added tokens (unverified). */
  extraAssets?: readonly Asset[];
  history?: HistorySource;
  nonceTracker?: NonceTracker;
  /** Test hook. */
  now?: () => number;
}

/** Bounds from spec §16.3. Transfers never need more than this. */
export const GAS_LIMIT_MIN = 21_000n;
export const GAS_LIMIT_MAX = 5_000_000n;

/**
 * Remembers the last nonce this device used per (chain, address), so a lying or
 * lagging RPC cannot make us reuse or skip nonces silently (spec §11.4).
 */
export class NonceTracker {
  private readonly last: Map<string, number>;

  /** `initial`/`onChange` let the app persist the tracker across reloads. */
  constructor(
    initial: Record<string, number> = {},
    private readonly onChange?: (snapshot: Record<string, number>) => void,
  ) {
    this.last = new Map(Object.entries(initial));
  }

  private key(chainId: number, address: string) {
    return `${chainId}:${address.toLowerCase()}`;
  }
  lastUsed(chainId: number, address: string): number | undefined {
    return this.last.get(this.key(chainId, address));
  }
  markUsed(chainId: number, address: string, nonce: number): void {
    const k = this.key(chainId, address);
    const prev = this.last.get(k);
    if (prev === undefined || nonce > prev) {
      this.last.set(k, nonce);
      this.onChange?.(Object.fromEntries(this.last));
    }
  }
}

export class EvmAdapter implements BlockchainAdapter<EvmUnsignedTx, EvmFeeParams> {
  readonly family = 'evm' as const;
  readonly network: EvmNetwork;
  readonly client: PublicClient;
  private readonly assets: Asset[];
  private readonly history: HistorySource | undefined;
  private readonly nonces: NonceTracker;
  private readonly now: () => number;

  constructor(opts: EvmAdapterOptions) {
    this.network = opts.network;
    this.client = createPublicClient({ transport: opts.transport }) as PublicClient;
    this.assets = assetsForNetwork(opts.network, opts.extraAssets);
    this.history = opts.history;
    this.nonces = opts.nonceTracker ?? new NonceTracker();
    this.now = opts.now ?? Date.now;
  }

  listAssets(): readonly Asset[] {
    return this.assets;
  }

  validateAddress(input: string): AddressValidation {
    const s = input.trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(s)) return { valid: false, reason: 'format' };
    if (!isAddress(s, { strict: true })) return { valid: false, reason: 'checksum' };
    return { valid: true, normalized: getAddress(s) };
  }

  async getBalance(address: string): Promise<bigint> {
    return this.client.getBalance({ address: getAddress(address) });
  }

  async getTokenBalance(address: string, asset: Asset): Promise<bigint> {
    if (asset.networkId !== this.network.id) throw new Error('Asset is on a different network');
    if (asset.kind === 'native') return this.getBalance(address);
    return this.client.readContract({
      address: asset.contract!,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [getAddress(address)],
    });
  }

  /** Balances for every listed asset; failures for single tokens become `null`. */
  async getAllBalances(address: string): Promise<Map<string, bigint | null>> {
    const entries = await Promise.all(
      this.assets.map(async (a) => {
        try {
          return [a.id, await this.getTokenBalance(address, a)] as const;
        } catch (e) {
          if (a.kind === 'native') throw e;
          return [a.id, null] as const;
        }
      }),
    );
    return new Map(entries);
  }

  /**
   * Connectivity check: the RPC must answer and report the registry chain id.
   * A custom RPC pointed at another chain would otherwise show that chain's
   * balances under this network's name.
   */
  async getChainStatus(): Promise<{ chainId: number; blockNumber: bigint }> {
    let chainId: number;
    let blockNumber: bigint;
    try {
      [chainId, blockNumber] = await Promise.all([this.client.getChainId(), this.client.getBlockNumber({ cacheTime: 0 })]);
    } catch (e) {
      throw new WalletError({
        code: 'NETWORK_UNAVAILABLE',
        userTitle: `Can't reach ${this.network.name}`,
        userMessage: 'The network is not responding. Check your connection or RPC settings and try again.',
        fundsMoved: 'no',
        retryable: true,
        // Error name only: messages from HTTP transports can embed the RPC URL.
        technical: e instanceof Error ? e.name : 'unknown',
      });
    }
    if (chainId !== this.network.chainId) {
      throw new WalletError({
        code: 'CHAIN_MISMATCH',
        userTitle: 'Wrong network',
        userMessage: `The RPC is connected to a different chain than ${this.network.name}. Nothing will be signed or sent.`,
        fundsMoved: 'no',
        retryable: false,
        technical: `expected chainId ${this.network.chainId}, RPC reported ${chainId}`,
      });
    }
    return { chainId, blockNumber };
  }

  async getTransaction(hash: string): Promise<TxLookup | null> {
    const h = hash as Hex;
    const receipt = await this.client.getTransactionReceipt({ hash: h }).catch(() => null);
    if (receipt) {
      return {
        hash,
        status: receipt.status === 'success' ? 'confirmed' : 'failed',
        blockNumber: receipt.blockNumber,
        fee: receipt.gasUsed * receipt.effectiveGasPrice,
      };
    }
    const tx = await this.client.getTransaction({ hash: h }).catch(() => null);
    return tx ? { hash, status: 'pending' } : null;
  }

  async getTransactionHistory(address: string, cursor?: string): Promise<Page<ActivityItem>> {
    if (!this.history) return { items: [] };
    return this.history.list(address, this.network.id, cursor);
  }

  /**
   * Gas first, then price: the OP-stack leg prices the L1 data fee off a
   * transaction of this exact size, so the limit has to exist before the quote.
   */
  async estimateFee(intent: TransferIntent): Promise<FeeQuote<EvmFeeParams>> {
    return this.quoteCall(intent, this.callFor(intent));
  }

  private async quoteCall(intent: TransferIntent, call: { to: Hex; value: bigint; data?: Hex }) {
    const gas = await this.estimateGas(intent, call);
    return feeStrategyFor(this.network).quote({ client: this.client, network: this.network, gas, call, now: this.now });
  }

  async buildTransaction(intent: TransferIntent, fee: FeeOption & { params: EvmFeeParams }): Promise<EvmUnsignedTx> {
    return this.buildCall(intent, fee, this.callFor(intent));
  }

  private async buildCall(intent: TransferIntent, fee: FeeOption & { params: EvmFeeParams },
    call: { to: Hex; value: bigint; data?: Hex }): Promise<EvmUnsignedTx> {
    const from = getAddress(intent.from);
    const { gas, maxFeePerGas, maxPriorityFeePerGas } = fee.params;
    if (gas < GAS_LIMIT_MIN || gas > GAS_LIMIT_MAX) {
      throw new WalletError({
        code: 'GAS_ESTIMATION_FAILED',
        userTitle: 'Unexpected network response',
        userMessage: 'The network returned an unusual gas limit. Your funds have not been sent.',
        fundsMoved: 'no',
        retryable: true,
        technical: `gas=${gas}`,
      });
    }
    if (maxPriorityFeePerGas > maxFeePerGas) throw new Error('priority fee exceeds max fee');

    const rpcNonce = await this.client.getTransactionCount({ address: from, blockTag: 'pending' });
    const local = this.nonces.lastUsed(this.network.chainId, from);
    const warnings: EvmUnsignedTx['warnings'] = [];
    let nonce = rpcNonce;
    if (local !== undefined) {
      if (rpcNonce <= local) {
        // RPC lags behind what we already broadcast: never reuse a nonce.
        nonce = local + 1;
        warnings.push('NONCE_BEHIND_LOCAL');
      } else if (rpcNonce > local + 1) {
        warnings.push('NONCE_GAP');
      }
    }

    const tx = {
      type: 'eip1559' as const,
      chainId: this.network.chainId, // registry, never RPC (spec §11.4)
      nonce,
      to: call.to,
      value: call.value,
      ...(call.data ? { data: call.data } : {}),
      gas,
      maxFeePerGas,
      maxPriorityFeePerGas,
    };
    return { networkId: this.network.id, tx, from, serializedUnsigned: serializeTransaction(tx), warnings };
  }

  /**
   * Review data decoded from the serialized bytes that will be signed, not from
   * the intent, so the screen shows exactly what is signed (threat T7).
   */
  describe(unsigned: EvmUnsignedTx): ReviewSummary {
    const parsed = parseTransaction(unsigned.serializedUnsigned);
    if (parsed.type !== 'eip1559' || parsed.chainId !== this.network.chainId) {
      throw new Error('Transaction does not match the selected network');
    }
    if (!parsed.to) throw new Error('Contract creation is not supported');
    const maxFee = (parsed.gas ?? 0n) * (parsed.maxFeePerGas ?? 0n);
    const base = { networkId: this.network.id, from: unsigned.from, maxFee, ...(parsed.nonce !== undefined ? { nonce: parsed.nonce } : {}) };

    if (!parsed.data || parsed.data === '0x') {
      return { ...base, to: getAddress(parsed.to), asset: this.assets[0]!, amount: parsed.value ?? 0n };
    }
    const token = this.assets.find((a) => a.contract?.toLowerCase() === parsed.to!.toLowerCase());
    if (!token || (parsed.value ?? 0n) !== 0n) throw new Error('Unsupported contract interaction');
    const decoded = decodeFunctionData({ abi: erc20Abi, data: parsed.data });
    if (decoded.functionName !== 'transfer') throw new Error('Unsupported token call');
    const [to, amount] = decoded.args as readonly [Hex, bigint];
    return { ...base, to: getAddress(to), asset: token, amount };
  }

  signingPayload(unsigned: EvmUnsignedTx): SigningPayload {
    return {
      kind: 'evm-transaction',
      chainId: unsigned.tx.chainId,
      from: unsigned.from,
      serializedUnsigned: unsigned.serializedUnsigned,
    };
  }

  assembleSigned(unsigned: EvmUnsignedTx, sig: SignatureResult): SignedTx {
    if (sig.kind !== 'evm-ecdsa') throw new Error('Unexpected signature kind');
    if (unsigned.networkId !== this.network.id || unsigned.tx.chainId !== this.network.chainId ||
        serializeTransaction(unsigned.tx) !== unsigned.serializedUnsigned) throw new Error('Transaction changed after review');
    const raw = serializeTransaction(unsigned.tx, { r: sig.r, s: sig.s, yParity: sig.yParity });
    return { networkId: this.network.id, raw, hash: keccak256(raw) };
  }

  async broadcastTransaction(signed: SignedTx, beforeSubmit?: () => void): Promise<string> {
    if (signed.networkId !== this.network.id) throw new Error('Signed transaction belongs to another network');
    const parsed = parseTransaction(signed.raw);
    if (parsed.chainId !== this.network.chainId || keccak256(signed.raw) !== signed.hash)
      throw new Error('Signed bytes do not match network or transaction hash');
    const sender = await recoverTransactionAddress({ serializedTransaction: signed.raw as never });
    beforeSubmit?.();
    const hash = await this.client.sendRawTransaction({ serializedTransaction: signed.raw });
    if (hash.toLowerCase() !== signed.hash.toLowerCase()) {
      throw new WalletError({
        code: 'BROADCAST_UNKNOWN',
        userTitle: 'Unexpected network response',
        userMessage: 'The network returned a different transaction id. Check Activity before trying again.',
        fundsMoved: 'unknown',
        retryable: false,
        technical: `expected ${signed.hash} got ${hash}`,
      });
    }
    if (parsed.nonce !== undefined) {
      this.nonces.markUsed(this.network.chainId, sender, parsed.nonce);
    }
    return hash;
  }

  async waitForFinal(hash: string, opts: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<TxLookup> {
    const deadline = this.now() + (opts.timeoutMs ?? 10 * 60_000);
    const interval = Math.min(4000, Math.max(500, this.network.blockTimeMs / 2));
    for (;;) {
      if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const found = await this.getTransaction(hash).catch(() => null);
      if (found && found.status !== 'pending') return found;
      if (this.now() > deadline) return found ?? { hash, status: 'pending' };
      await sleep(interval, opts.signal);
    }
  }

  /** Incoming event candidates only. A log never establishes token identity or ownership. */
  async recentTokens(owner: Hex) {
    const { blockNumber } = await this.getChainStatus();
    const logs = await this.client.getLogs({
      event: parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)'),
      args: { to: owner }, strict: true,
      fromBlock: blockNumber > 1999n ? blockNumber - 1999n : 0n, toBlock: blockNumber,
    });
    const known = new Set(this.assets.map(asset => asset.contract?.toLowerCase()));
    return [...new Set(logs.filter(log => !log.removed && log.topics.length === 3 &&
      log.args.value > 0n && !known.has(log.address.toLowerCase())).map(log => getAddress(log.address)))].slice(-20);
  }

  async inspectToken(input: string, owner: Hex) {
    if (!isAddress(input) || input === zeroAddress) throw new Error('Invalid token address');
    await this.getChainStatus();
    const address = getAddress(input);
    if (!await this.client.getCode({ address })) throw new Error('Missing token code');
    const nft = await Promise.all(['0x80ac58cd', '0xd9b67a26'].map(id =>
      this.client.readContract({ address, abi: erc165Abi, functionName: 'supportsInterface',
        args: [id as Hex] }).catch(() => false)));
    if (nft.some(Boolean)) throw new Error('NFT contracts are unsupported');
    const token = { address, abi: erc20Abi };
    const [decimals, symbol, name, balance] = await Promise.all([
      this.client.readContract({ ...token, functionName: 'decimals' }),
      this.client.readContract({ ...token, functionName: 'symbol' }),
      this.client.readContract({ ...token, functionName: 'name' }),
      this.client.readContract({ ...token, functionName: 'balanceOf', args: [owner] }),
    ]);
    if (!/^[A-Za-z0-9._-]{1,16}$/.test(symbol) || !/^[ -~]{1,64}$/.test(name) ||
        !name.trim() || decimals > 36) throw new Error('Unsupported token metadata');
    const asset: Asset = { id: this.network.id + ':' + address.toLowerCase(), networkId: this.network.id,
      contract: address, kind: 'erc20', verified: false, name, symbol, decimals };
    return { asset, balance };
  }

  async allowance(asset: Asset, owner: Hex, spender: Hex) {
    if (!asset.contract || asset.networkId !== this.network.id || !isAddress(spender) ||
        spender === zeroAddress || !this.assets.some(token => token.id === asset.id &&
          token.contract?.toLowerCase() === asset.contract?.toLowerCase())) throw new Error('Invalid allowance target');
    await this.getChainStatus();
    return this.client.readContract({ address: asset.contract, abi: erc20Abi,
      functionName: 'allowance', args: [owner, spender] });
  }

  async prepareNft(request: NftRequest) {
    await this.getChainStatus();
    const info = await inspectNft(this.client, request);
    const call = nftCall(info, request);
    const simulation = await this.client.call({ ...call, account: info.owner });
    if (simulation.data && simulation.data !== '0x') throw Error('Unexpected NFT simulation result');
    const intent = {from:info.owner, to:info.collection, amount:0n, asset:this.assets[0]!};
    const quote = await this.quoteCall(intent,call);
    const fee = quote.options.market;
    const unsigned = await this.buildCall(intent,fee,call);
    const parsed = parseTransaction(unsigned.serializedUnsigned);
    if (parsed.chainId!==this.network.chainId || parsed.value || parsed.data!==call.data ||
        parsed.to?.toLowerCase()!==info.collection.toLowerCase() || unsigned.warnings.length ||
        await this.getBalance(info.owner)<fee.maxFee) throw Error('Unsafe NFT request or insufficient fee balance');
    return {info,unsigned,fee,quotedAt:quote.quotedAt};
  }

  async prepareApproval(asset: Asset, owner: Hex, spender: Hex, amount: bigint) {
    const previous = await this.allowance(asset, owner, spender);
    if (!asset.contract || amount < 0n || amount >= (1n << 256n) - 1n ||
        previous === amount || (previous !== 0n && amount !== 0n)) throw new Error('Revoke before changing allowance');
    const { asset: live, balance } = await this.inspectToken(asset.contract, owner);
    if (live.decimals !== asset.decimals || amount > balance) throw new Error('Token precision or balance changed');
    const data = encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [spender, amount] });
    const call = { to: asset.contract, data, value: 0n };
    const simulation = await this.client.call({ ...call, account: owner });
    if (simulation.data !== '0x' + '1'.padStart(64, '0')) throw new Error('Token did not confirm approval simulation');
    const intent = { from: owner, to: spender, asset, amount };
    const quote = await this.quoteCall(intent, call);
    const fee = quote.options.market;
    const unsigned = await this.buildCall(intent, fee, call);
    const parsed = parseTransaction(unsigned.serializedUnsigned);
    if (parsed.chainId !== this.network.chainId || parsed.data !== data || parsed.value ||
        parsed.to?.toLowerCase() !== asset.contract.toLowerCase() || unsigned.warnings.length ||
        await this.getBalance(owner) < fee.maxFee) throw new Error('Unsafe approval or insufficient gas balance');
    return { unsigned, previous, fee, quotedAt: quote.quotedAt };
  }

  async simulateTokenTransfer(intent: TransferIntent) {
    const call = this.callFor(intent);
    if (!call.data) throw new Error('Expected token transfer');
    const { data } = await this.client.call({ ...call, account: getAddress(intent.from) });
    if (data === '0x' + '1'.padStart(64, '0')) return;
    // Legacy Tether returns no data. Never extend this exception by symbol.
    if ((!data || data === '0x') && this.network.id === 'eth-mainnet' &&
        call.to.toLowerCase() === '0xdac17f958d2ee523a2206206994597c13d831ec7' &&
        ((await this.client.getCode({ address: call.to }))?.length ?? 0) > 2) return;
    throw new Error('Token did not confirm transfer simulation');
  }

  async hasTransferEvent(hash: string, intent: TransferIntent) {
    const call = this.callFor(intent);
    const receipt = await this.client.getTransactionReceipt({ hash: hash as Hex });
    if (!call.data || receipt.status !== 'success' || receipt.transactionHash.toLowerCase() !== hash.toLowerCase()) return false;
    return parseEventLogs({ abi: erc20Abi, eventName: 'Transfer', logs: receipt.logs }).some(log =>
      log.address.toLowerCase() === call.to.toLowerCase() &&
      log.args.from.toLowerCase() === intent.from.toLowerCase() &&
      log.args.to.toLowerCase() === intent.to.toLowerCase() && log.args.value === intent.amount);
  }

  private callFor(intent: TransferIntent): { to: Hex; value: bigint; data?: Hex } {
    if (intent.amount <= 0n || intent.amount >= 1n << 256n) throw new Error('Invalid transfer amount');
    if (!isAddress(intent.to, { strict: true })) throw new Error('Invalid recipient or checksum');
    if (intent.asset.kind !== 'native' && (!intent.asset.contract || !isAddress(intent.asset.contract))) {
      throw new Error('Invalid token contract');
    }
    const to = getAddress(intent.to);
    if (intent.asset.networkId !== this.network.id) throw new Error('Asset is on a different network');
    if (intent.asset.kind === 'native') return { to, value: intent.amount };
    return {
      to: intent.asset.contract!,
      value: 0n,
      data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, intent.amount] }),
    };
  }

  private async estimateGas(intent: TransferIntent, call: { to: Hex; value: bigint; data?: Hex }): Promise<bigint> {
    // Always ask the node, even for plain transfers to codeless addresses: 21000 is not
    // a protocol constant (Sepolia charges ~207k to fund a never-used account).
    const est = await this.client.estimateGas({ account: getAddress(intent.from), ...call });
    const padded = (est * 12n) / 10n;
    // Unused gas is refunded, so flooring costs nothing and keeps the sanity bound below.
    return padded < GAS_LIMIT_MIN ? GAS_LIMIT_MIN : padded;
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new DOMException('Aborted', 'AbortError'));
    }, { once: true });
  });
}
