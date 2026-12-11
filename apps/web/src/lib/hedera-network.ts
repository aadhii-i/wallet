import { HEDERA_NETWORKS, type HederaChain } from '@qd/blockchain';
import { hederaEvmAlias, verifyHederaAliasAccount } from '@qd/hedera';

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

export async function discoverHederaAlias(chain: HederaChain, publicKey: string, signal?: AbortSignal) {
  const alias = hederaEvmAlias(publicKey);
  const response = await fetch(`${hederaMirror(chain)}/accounts/${alias}`, {
    signal, cache: 'no-store', redirect: 'error',
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Hedera account lookup is temporarily unavailable.');
  return verifyHederaAliasAccount(await response.json(), publicKey);
}
