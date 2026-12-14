import type { BitcoinAddressType } from '@qd/blockchain';
import { useMeta, useSession } from './store';

export function bitcoinGuard(network: string, account: number, addressType: BitcoinAddressType, from: string) {
  const meta = useMeta.getState();
  const session = useSession.getState();
  if (session.status !== 'unlocked' || !session.backedUp || meta.selectedIndex !== account ||
      meta.networkId !== network || meta.btcAddressType !== addressType ||
      meta.btcAddresses[network + '|' + addressType + '|' + account] !== from)
    throw Error('Unlock and verify the selected Bitcoin account');
}

export { withBitcoinSubmission } from './bitcoin-lock';
