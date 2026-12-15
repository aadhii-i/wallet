import { PrivateKey, Transaction } from '@hashgraph/sdk';
import type { ConfirmationRegistry, ConfirmationToken, HDKeyring } from '@qd/wallet-core';
import type { HtsPayload } from '@qd/hedera';
import { authorizeHts } from './hts-policy';

export async function signIndividualHts(
  unlocked: () => { keyring: HDKeyring; confirmations: ConfirmationRegistry },
  payload: HtsPayload, confirmation: ConfirmationToken, index: number,
) {
  const { keyring, confirmations } = unlocked();
  confirmations.consume(confirmation, payload);
  const canonical = await authorizeHts(payload, keyring.hederaPublicKey(index));
  // SDK SignatureMap uses instanceof. Rehydrate in the same SDK instance as PrivateKey.
  const tx = Transaction.fromBytes(canonical.toBytes());
  if (unlocked().keyring !== keyring || keyring.locked) throw Error('Wallet changed or locked');
  keyring.withHederaPrivateKey(index, pk => {
    PrivateKey.fromBytesECDSA(pk).signTransaction(tx);
  });
  return { kind: 'hedera-hts' as const, signerKind: 'hd' as const,
    signedBytes: btoa(String.fromCharCode(...tx.toBytes())) };
}
