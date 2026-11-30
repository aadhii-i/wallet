import { HEDERA_NETWORKS, type HederaChain } from '@qd/blockchain';

/** A network is selected explicitly; unknown values never default to another ledger. */
export function hederaNetwork(chain: HederaChain = 'testnet') {
  const network = HEDERA_NETWORKS.find((n) => n.hedera.chain === chain);
  if (!network) throw new Error('Unsupported Hedera network');
  return network;
}
export function hederaMirror(chain: HederaChain = 'testnet') {
  return hederaNetwork(chain).hedera.mirrorNodeUrl;
}
export function hederaMemo(chain: HederaChain) {
  hederaNetwork(chain);
  return `QDWallet Individual ${chain} v1`;
}
