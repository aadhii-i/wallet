'use client';
import type { ActivityItem, ApiBtcUtxo, BitcoinNetworkName, TxStatus } from '@qd/shared-types';
import type { BitcoinChain, Page, TxLookup } from '@qd/blockchain';
import type { BitcoinDataSource, BtcFeeEstimates, BtcUtxo } from '@qd/bitcoin';
import { scriptPubKeyHex } from '@qd/bitcoin';
import { getApi } from './api';
import { bitcoinHistoryItems, bitcoinWalletHistory } from './bitcoin-history';
import { ApiError } from '@qd/rpc';
import { assertBitcoinNetwork, assertLiveBitcoinFees } from './bitcoin-readiness';

/**
 * Sats arrive as decimal strings; the adapter works in bigint only.
 * The listing's script is a claim based on the requested address, not proof.
 * Selected coins must subsequently match raw previous transaction bytes.
 */
function toUtxo(u: ApiBtcUtxo, scriptPubKey: string): BtcUtxo {
  return {
    txid: u.txid,
    vout: u.vout,
    value: BigInt(u.value),
    scriptPubKey,
    confirmations: u.confirmations,
    ...(u.blockHeight !== undefined ? { blockHeight: u.blockHeight } : {}),
  };
}

/**
 * Bitcoin data source backed by wallet-api's per-network Esplora connection.
 * The browser sends public addresses and signed transactions to this boundary;
 * private key material stays in the local vault.
 */
export function createBitcoinDataSource(chain: BitcoinNetworkName): BitcoinDataSource {
  let verifiedUntil = 0;
  let checking: Promise<void> | undefined;
  const ensureNetwork = async (fresh = false) => {
    if (!fresh && Date.now() < verifiedUntil) return;
    if (!fresh && checking) return checking;
    const check = assertBitcoinNetwork(chain).then(
      () => {
        verifiedUntil = Date.now() + 30_000;
      },
      (error) => {
        verifiedUntil = 0;
        throw error;
      },
    );
    checking = check;
    try {
      await check;
    } finally {
      if (checking === check) checking = undefined;
    }
  };
  return {
    chain,

    async getOutspend(txid: string, vout: number) {
      await ensureNetwork();
      return (await getApi()).btcOutspend(chain, txid, vout);
    },
    async getRawTransaction(txid: string): Promise<string> {
      await ensureNetwork();
      return (await (await getApi()).btcRawTransaction(chain, txid)).raw;
    },
    async isAddressUsed(address: string): Promise<boolean> {
      await ensureNetwork();
      return (await (await getApi()).btcAddressUsed(chain, address)).used;
    },

    async getTipHeight(): Promise<bigint> {
      await ensureNetwork();
      const { fees } = await (await getApi()).btcFees(chain);
      assertLiveBitcoinFees(fees);
      return BigInt(fees.tipHeight);
    },

    async getUtxos(address: string): Promise<BtcUtxo[]> {
      await ensureNetwork();
      const { utxos } = await (await getApi()).btcUtxos(chain, address);
      // Esplora's UTXO endpoint does not include scriptPubKey; we build it
      // from the address. Every UTXO from /address/{address}/utxo pays that
      // address according to the provider. Raw previous-output verification
      // independently checks this claim before any signature is released.
      const spk = scriptPubKeyHex(address);
      return utxos.map((u) => toUtxo(u, spk));
    },

    async getFees(): Promise<BtcFeeEstimates> {
      await ensureNetwork();
      const { fees } = await (await getApi()).btcFees(chain);
      assertLiveBitcoinFees(fees);
      return {
        low: fees.low,
        market: fees.market,
        aggressive: fees.aggressive,
        tipHeight: fees.tipHeight,
        quotedAt: Date.parse(fees.quotedAt) || Date.now(),
      };
    },

    async getTransaction(hash: string): Promise<(TxLookup & { confirmations: number }) | null> {
      await ensureNetwork();
      try {
        const tx = await (await getApi()).btcTransaction(chain, hash);
        if (tx.txid.toLowerCase() !== hash.toLowerCase()) throw new Error('Bitcoin transaction mismatch');
        if (!Number.isSafeInteger(tx.confirmations) || tx.confirmations < 0)
          throw new Error('Invalid Bitcoin confirmation count');
        return {
          hash: tx.txid,
          confirmations: tx.confirmations,
          status: mapStatus(tx.status, tx.confirmations),
          ...(tx.blockHeight !== undefined ? { blockNumber: BigInt(tx.blockHeight) } : {}),
          ...(tx.fee !== undefined ? { fee: BigInt(tx.fee) } : {}),
        };
      } catch (error) {
        // A mempool transaction the node has not indexed yet is not an error,
        // it is "not found"; the adapter polls until it appears or times out.
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    },

    async getHistory(address: string, cursor?: string): Promise<Page<ActivityItem>> {
      await ensureNetwork();
      const res = await (await getApi()).btcHistory(chain, address, cursor);
      return {
        items: bitcoinHistoryItems(res.items, chain),
        ...(res.nextCursor ? { nextCursor: res.nextCursor } : {}),
      };
    },

    async getWalletHistory(
      addresses: readonly string[],
      cursor?: string,
    ): Promise<Page<ActivityItem>> {
      await ensureNetwork();
      const api = await getApi();
      return bitcoinWalletHistory(
        addresses,
        cursor,
        async (address, next) => {
          const result = await api.btcHistory(chain, address, next);
          return {
            items: bitcoinHistoryItems(result.items, chain),
            ...(result.nextCursor ? { nextCursor: result.nextCursor } : {}),
          };
        },
        (txid) => api.btcTransaction(chain, txid),
      );
    },

    async broadcast(rawHex: string, guard?: () => void): Promise<string> {
      await ensureNetwork(true);
      const api = await getApi();
      guard?.();
      const { txid } = await api.btcBroadcast(chain, rawHex);
      return txid;
    },
  };
}

/** Zero confirmations alone cannot distinguish pending from evicted. */
function mapStatus(status: TxStatus, confirmations: number): TxStatus {
  if (status === 'confirmed' && confirmations === 0) return 'pending';
  return status;
}

/**
 * The web app picks the data source from the selected network's registry
 * entry, so a stale id cannot silently read the wrong chain.
 */
export function chainForNetworkId(networkId: string): BitcoinChain | undefined {
  if (networkId === 'btc-mainnet') return 'mainnet';
  if (networkId === 'btc-testnet4') return 'testnet4';
  return undefined;
}
