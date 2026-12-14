import { Client, PrecheckStatusError, Transaction } from '@hashgraph/sdk';
import { signedHtsMatches, validateHts, type HtsPayload } from '@qd/hedera';
import { vault } from './vault-client';
import type { PendingHts } from './hts-records';

export async function submitHts(payload: HtsPayload, index: number, guard: () => void, save: (p: PendingHts) => void) {
  guard();
  validateHts(payload);
  const confirmation = await vault.call('issueConfirmation', { payload });
  guard();
  const result = await vault.call('sign', { payload, confirmation, account: { hdIndex: index, id: 'hd-' + index } });
  if (result.kind !== 'hedera-hts') throw Error('Unexpected signature');
  const bytes = Uint8Array.from(atob(result.signedBytes), c => c.charCodeAt(0));
  const { publicKey } = await vault.call('hederaPublicKey', { index });
  if (!signedHtsMatches(payload, bytes, publicKey)) throw Error('Signed body or signature mismatch');
  const tx = Transaction.fromBytes(bytes).setMaxAttempts(1);
  const hash = btoa(String.fromCharCode(...await tx.getTransactionHash()));
  const { from, token, recipient, amount, maxFee, transactionId } = payload;
  const pending = { from, token, recipient, amount, maxFee, transactionId, hash, nftSerial: payload.nftSerial };
  const client = Client.forTestnet();
  try {
    validateHts(payload);
    guard();
    save(pending);
    const response = await tx.execute(client).catch((error: unknown) => {
      if (error instanceof PrecheckStatusError && error.transactionId?.toString() === transactionId &&
          ['INVALID_SIGNATURE', 'INSUFFICIENT_TX_FEE', 'INSUFFICIENT_PAYER_BALANCE', 'INVALID_ACCOUNT_ID',
            'TRANSACTION_EXPIRED', 'INVALID_TOKEN_ID'].includes(error.status.toString())) {
        return error.status.toString();
      }
      throw error;
    });
    if (typeof response === 'string') return { ...pending, rejection: response };
    if (response.transactionId.toString() !== transactionId ||
        btoa(String.fromCharCode(...response.transactionHash)) !== hash) throw Error('Submission mismatch');
    const receipt = await response.getReceiptQuery(client).setValidateStatus(false).execute(client);
    const status = receipt.status.toString();
    if (status === 'UNKNOWN' || status === 'DUPLICATE_TRANSACTION') throw Error('Receipt unresolved');
    const recorded = { ...pending, receipt: status };
    save(recorded);
    return recorded;
  } finally { client.close(); }
}
