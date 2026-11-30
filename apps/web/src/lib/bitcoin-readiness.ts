import type { BitcoinChain } from '@qd/blockchain';
import { getApi } from './api';

export const BITCOIN_GENESIS = {
  mainnet: '000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f',
  testnet4: '00000000da84f2bafbbc53dee25a72ae507ff4914b867c565be350b0da8bf043',
} as const;

/** This verifies the operator's upstream identity, not independent consensus. */
export async function assertBitcoinNetwork(chain: BitcoinChain): Promise<void> {
  const identity = await (await getApi()).btcIdentity(chain);
  if (identity.genesis !== BITCOIN_GENESIS[chain])
    throw new Error('Bitcoin network identity mismatch. Receiving and spending are blocked.');
}

export type BitcoinFeeReadiness = {
  low: number;
  market: number;
  aggressive: number;
  tipHeight: number;
  quotedAt: string;
  live?: boolean;
  capped?: boolean;
};

export function assertLiveBitcoinFees(fees: BitcoinFeeReadiness, now = Date.now()): void {
  if (
    fees.live !== true ||
    fees.capped === true ||
    !Number.isSafeInteger(fees.tipHeight) ||
    fees.tipHeight <= 0 ||
    [fees.low, fees.market, fees.aggressive].some((rate) => !Number.isSafeInteger(rate) || rate <= 0)
  ) {
    throw new Error('Current Bitcoin fees are unavailable. No estimated fallback will be used.');
  }
  const quoted = Date.parse(fees.quotedAt);
  if (!Number.isFinite(quoted) || now - quoted > 120_000 || quoted - now > 30_000)
    throw new Error('Bitcoin fee quote is stale. Refresh the network check.');
}

export async function checkBitcoinReadiness(chain: BitcoinChain) {
  await assertBitcoinNetwork(chain);
  const { fees } = await (await getApi()).btcFees(chain);
  assertLiveBitcoinFees(fees);
  return { chain, checkedAt: Date.now() };
}
