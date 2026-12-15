import { entity, type HtsPayload } from '@qd/hedera';
import type { HederaChain } from '@qd/blockchain';
import { holding, mirror, units } from './hts-policy';

export type PendingHts = Pick<HtsPayload, 'from' | 'token' | 'amount' | 'recipient' | 'transactionId' | 'maxFee'> &
  { hash: string; receipt?: string; nftSerial?: string | null };

export function mirrorId(id: string) {
  const match = /^(0\.0\.[1-9]\d*)@(\d{10})\.(\d{9})$/.exec(id);
  if (!match) throw Error('Invalid transaction ID');
  return [entity(match[1]), match[2], match[3]].join('-');
}

type Movement = { token_id: string; account: string; amount: unknown; is_approval: boolean };
type RecordRow = { name: string; transaction_id: string; transaction_hash: string; nonce: number;
  nft_transfers?: {token_id: string; serial_number: unknown; sender_account_id: string; receiver_account_id: string; is_approval: boolean}[];
  scheduled: boolean; result: string; charged_tx_fee: unknown; consensus_timestamp: string;
  token_transfers: Movement[]; transfers: Omit<Movement, 'token_id'>[] };

function signedUnits(value: unknown) {
  const negative = String(value).startsWith('-');
  if (typeof value !== 'string' && !Number.isSafeInteger(value)) throw Error('Inexact movement');
  return negative ? -units(String(value).slice(1)) : units(value);
}

export function verifyRecord(p: PendingHts, rows: RecordRow[]) {
  const matches = rows.filter(row => row.transaction_id === mirrorId(p.transactionId) &&
    row.transaction_hash === p.hash && row.nonce === 0 && row.scheduled === false && row.result !== 'DUPLICATE_TRANSACTION');
  const row = matches[0];
  if (!row || matches.length !== 1 || row.name !== (p.recipient ? 'CRYPTOTRANSFER' : 'TOKENASSOCIATE') ||
      !/^[A-Z_0-9]+$/.test(row.result) || row.result === 'UNKNOWN' || (p.receipt && p.receipt !== row.result))
    throw Error('Receipt and Mirror record do not match');
  const fee = units(row.charged_tx_fee);
  const debits = row.transfers.filter(t => t.account === p.from && signedUnits(t.amount) < 0n);
  if (fee > units(p.maxFee) || debits.length !== 1 || signedUnits(debits[0]!.amount) !== -fee)
    throw Error('Unexpected HBAR deduction');
  const movements = row.token_transfers;
  const nfts = row.nft_transfers;
  if (row.result === 'SUCCESS' && p.recipient && p.nftSerial) {
    const nft = nfts?.[0];
    if (!nft || nfts?.length !== 1 || movements.length || nft.token_id !== p.token ||
        nft.sender_account_id !== p.from || nft.receiver_account_id !== p.recipient ||
        nft.is_approval !== false || String(units(nft.serial_number)) !== p.nftSerial)
      throw Error('NFT delivery mismatch');
  } else if (nfts?.length) throw Error('Unexpected NFT movements');
  else if (row.result === 'SUCCESS' && p.recipient) {
    const exact = (account: string, amount: bigint) => movements.some(t => t.token_id === p.token &&
      t.account === account && t.is_approval === false && signedUnits(t.amount) === amount);
    if (movements.length !== 2 || !exact(p.from, -units(p.amount)) || !exact(p.recipient, units(p.amount)))
      throw Error('Token delivery mismatch');
  } else if (movements.length) throw Error('Unexpected token movements');
  return { fee, status: row.result };
}

export async function reconcile(p: PendingHts) {
  const page = await mirror('testnet', '/transactions/' + mirrorId(p.transactionId));
  const result = verifyRecord(p, page.transactions);
  if (result.status === 'SUCCESS' && !(await holding('testnet', p.from, p.token)).relationship)
    throw Error('Token relationship has not indexed yet');
  return result;
}

export async function tokenHistory(chain: HederaChain, account: string, token: string, before?: string) {
  entity(token);
  const stamp = /^\d{1,12}\.\d{9}$/;
  if (before !== undefined && !stamp.test(before)) throw Error('Invalid transaction cursor');
  const page = await mirror(chain, '/transactions?account.id=' + entity(account) + '&limit=100&order=desc' +
    (before ? '&timestamp=lt:' + before : ''));
  if (!Array.isArray(page.transactions) || page.transactions.length > 100) throw Error('Invalid transaction data');
  const next = page.links?.next ? page.transactions.at(-1)?.consensus_timestamp : undefined;
  if (next !== undefined && (!stamp.test(next) || (before && BigInt(next.replace('.', '')) >= BigInt(before.replace('.', '')))))
    throw Error('History cursor did not advance');
  const items = (page.transactions as RecordRow[]).flatMap<{id:string;time:string;amount:bigint;serial?:string;peer?:string}>(row => {
    if (row.result !== 'SUCCESS') return [];
    const nfts = row.nft_transfers?.filter(t => t.token_id === token &&
      (t.sender_account_id === account || t.receiver_account_id === account));
    if (nfts?.length) return nfts.map(t => ({
      id: row.transaction_id, time: row.consensus_timestamp, serial: String(units(t.serial_number)),
      peer: t.sender_account_id === account ? t.receiver_account_id : t.sender_account_id,
      amount: t.sender_account_id === account ? -1n : 1n,
    }));
    const movements = row.token_transfers.filter(t => t.token_id === token && t.account === account);
    if (!movements.length || row.result !== 'SUCCESS') return [];
    return [{ id: row.transaction_id, time: row.consensus_timestamp,
      amount: movements.reduce((n, t) => n + signedUnits(t.amount), 0n) }];
  });
  return { items, next: next as string | undefined };
}
