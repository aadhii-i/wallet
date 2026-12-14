import { TransactionId, AccountId } from '@hashgraph/sdk';
import { parseUnits, type HederaChain } from '@qd/blockchain';
import { entity, estimateEnvelope, htsBytes, htsFeeCap, validateHts, type HtsIntent, type HtsPayload } from '@qd/hedera';
import { hederaMirror } from './hedera-network';

export async function mirror(chain: HederaChain, path: string, body?: Uint8Array) {
  const response = await fetch(hederaMirror(chain) + path, {
    ...(body ? { method: 'POST', body: Uint8Array.from(body), headers: { 'Content-Type': 'application/protobuf' } } : {}),
    credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw Error('Mirror lookup or fee estimate unavailable (' + response.status + ')');
  // Preserve exact signed int64 values when the runtime exposes the original JSON token.
  // Otherwise units() rejects unsafe numbers instead of rounding them.
  return JSON.parse(await response.text(), (key, value, context?: { source?: string }) =>
    ['balance', 'amount', 'charged_tx_fee', 'serial_number'].includes(key) && typeof value === 'number' &&
    !Number.isSafeInteger(value) && context?.source && /^-?\d+$/.test(context.source) ? context.source : value);
}

export function units(value: unknown) {
  if (!(typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) &&
      !(typeof value === 'string' && /^\d{1,19}$/.test(value))) throw Error('Inexact Mirror amount');
  const n = BigInt(String(value));
  if (n > 9223372036854775807n) throw Error('Amount exceeds int64');
  return n;
}

export async function estimateHts(intent: HtsIntent) {
  const [fees, rates] = await Promise.all([
    mirror(intent.network, '/network/fees?mode=STATE', estimateEnvelope(intent)),
    mirror(intent.network, '/network/exchangerate'),
  ]);
  const rate = rates.current_rate;
  const cents = units(rate.cent_equivalent);
  const cost = units(fees.total) * units(rate.hbar_equivalent);
  if (!cents || !cost || units(rate.expiration_time) * 1000n <= BigInt(Date.now())) throw Error('Fee information unavailable');
  // Both tinycents and tinybars scale by 10^8. Round up.
  const estimate = (cost + cents - 1n) / cents;
  if (estimate > BigInt(intent.maxFee)) throw Error('Estimated fee exceeds the allowed maximum');
  return estimate.toString();
}

export function metadata(raw: Record<string, unknown>, token: string) {
  const nft = raw.type === 'NON_FUNGIBLE_UNIQUE';
  if (raw.token_id !== entity(token) || (nft ? raw.decimals !== '0' : raw.type !== 'FUNGIBLE_COMMON') || raw.deleted !== false ||
      typeof raw.symbol !== 'string' || !/^[a-zA-Z0-9._-]{1,32}$/.test(raw.symbol) ||
      typeof raw.name !== 'string' || !/^[ -~]{1,100}$/.test(raw.name) ||
      typeof raw.decimals !== 'string' || !/^(0|[1-9]\d?)$/.test(raw.decimals) || Number(raw.decimals) > 36)
    throw Error('Unsupported or invalid token metadata');
  const fees = raw.custom_fees as Record<string, unknown> | null;
  const feeFree = raw.fee_schedule_key === null && !!fees &&
    (!nft || (Array.isArray(fees.royalty_fees) && !fees.royalty_fees.length)) &&
    Array.isArray(fees.fixed_fees) && !fees.fixed_fees.length &&
    ((nft && !('fractional_fees' in fees)) || (Array.isArray(fees.fractional_fees) && !fees.fractional_fees.length)) &&
    Object.entries(fees).every(([key, value]) => ['fixed_fees','fractional_fees','created_timestamp'].includes(key) ||
      (key === 'royalty_fees' && Array.isArray(value) && !value.length));
  return { token, nft, symbol: raw.symbol, name: raw.name, decimals: Number(raw.decimals), feeFree,
    active: raw.pause_status === 'UNPAUSED' || raw.pause_status === 'NOT_APPLICABLE',
    kyc: raw.kyc_key !== null, freeze: raw.freeze_key !== null, freezeDefault: raw.freeze_default !== false };
}

type Meta = ReturnType<typeof metadata>;
async function relationship(chain: HederaChain, account: string, meta: Meta) {
  const page = await mirror(chain, '/accounts/' + entity(account) + '/tokens?token.id=' + meta.token);
  if (!Array.isArray(page.tokens) || page.tokens.length > 1 || page.links?.next !== null)
    throw Error('Ambiguous token relationship');
  if (!page.tokens.length) return null;
  const row = page.tokens[0];
  if (row.token_id !== meta.token || row.decimals !== meta.decimals) throw Error('Token relationship mismatch');
  return { balance: units(row.balance), automatic: row.automatic_association === true,
    frozen: row.freeze_status !== (meta.freeze ? 'UNFROZEN' : 'NOT_APPLICABLE'),
    needsKyc: row.kyc_status !== (meta.kyc ? 'GRANTED' : 'NOT_APPLICABLE') };
}

export async function holding(chain: HederaChain, account: string, token: string) {
  const meta = metadata(await mirror(chain, '/tokens/' + entity(token)), token);
  return { ...meta, relationship: await relationship(chain, account, meta) };
}

async function accountInfo(account: string) {
  const row = await mirror('testnet', '/accounts/' + entity(account));
  if (row.account !== account || row.deleted !== false) throw Error('Account not active on Testnet');
  return row;
}

export function hasSlot(max: unknown, page?: {tokens: {automatic_association: boolean}[]; links: {next: unknown}}) {
  if (max === -1) return true;
  if (typeof max !== 'number' || !Number.isSafeInteger(max) || max <= 0 ||
      !Array.isArray(page?.tokens) || page.links?.next !== null ||
      page.tokens.some(row => typeof row.automatic_association !== 'boolean')) return false;
  return page.tokens.filter(row => row.automatic_association).length < max;
}

export function nftRow(row: Record<string, unknown>, account: string) {
  const serial = units(row.serial_number);
  if (!serial || row.deleted !== false || row.account_id !== entity(account)) throw Error('NFT ownership unverified');
  return { token: entity(row.token_id), serial: String(serial) };
}

export async function ownedSerials(chain: HederaChain, account: string) {
  const page = await mirror(chain, '/accounts/' + entity(account) + '/nfts?limit=100');
  if (!Array.isArray(page.nfts) || page.nfts.length > 100) throw Error('Invalid NFT list');
  return (page.nfts as Record<string, unknown>[]).map(row => nftRow(row, account));
}

async function preflight(from: string, publicKey: string, token: string, recipient: string | null, amount: bigint,
  nftSerial?: string | null) {
  const [owner, asset] = await Promise.all([accountInfo(from), holding('testnet', from, token)]);
  if (asset.nft !== (nftSerial !== undefined)) throw Error('Token type changed');
  if (asset.nft && recipient !== null) {
    if (!nftSerial || !/^[1-9]\d{0,18}$/.test(nftSerial) || amount !== 1n) throw Error('Invalid serial');
    const row = nftRow(await mirror('testnet', '/tokens/' + token + '/nfts/' + nftSerial), from);
    if (row.token !== token || row.serial !== nftSerial) throw Error('NFT mismatch');
  }
  if (owner.key?._type !== 'ECDSA_SECP256K1' || typeof owner.key.key !== 'string' ||
      owner.key.key.toLowerCase() !== publicKey.toLowerCase()) throw Error('Activate or verify the individual account key first');
  if (!asset.active || !asset.feeFree) throw Error('Paused token or unsupported, unknown or changeable custom fees');
  let automatic = false;
  const rel = asset.relationship;
  if (recipient === null) {
    if (rel || amount !== 0n) throw Error('Expected an unassociated account');
  } else {
    if (!rel || rel.frozen || rel.needsKyc) throw Error('Sender must be associated, unfrozen and KYC eligible');
    if (amount <= 0n || amount > rel.balance || recipient === from) throw Error('Invalid amount, self transfer or insufficient tokens');
    const [dest, receiving] = await Promise.all([accountInfo(recipient), relationship('testnet', recipient, asset)]);
    if (dest.receiver_sig_required !== false) throw Error('Recipient signature required or unknown');
    if (receiving) {
      if (receiving.frozen || receiving.needsKyc) throw Error('Recipient frozen or missing KYC');
    } else {
      if (asset.kyc || asset.freezeDefault) throw Error('Recipient must associate and obtain permission first');
      const max = dest.max_automatic_token_associations;
      const page = max > 0 ? await mirror('testnet', '/accounts/' + recipient + '/tokens?limit=100') : undefined;
      if (!hasSlot(max, page)) throw Error('Recipient must associate first or verify available capacity');
      automatic = true;
    }
  }
  const maxFee = htsFeeCap(automatic || !recipient);
  if (units(owner.balance?.balance) < BigInt(maxFee)) throw Error('Insufficient test HBAR for the maximum network fee');
  return { automatic, maxFee, symbol: asset.symbol, decimals: asset.decimals };
}

export async function prepareHts(from: string, publicKey: string, token: string, recipient: string | null,
  input: string, decimals: number, nft = false): Promise<HtsPayload> {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36 ||
      (recipient !== null && !/^\d{1,19}(\.\d{1,36})?$/.test(input))) throw Error('Invalid decimal amount');
  const nftSerial = nft ? (recipient === null ? null : input) : undefined;
  const amount = recipient === null ? 0n : nft ? 1n : parseUnits(input, decimals);
  const fields = await preflight(from, publicKey, token, recipient, amount, nftSerial);
  if (fields.decimals !== decimals) throw Error('Token decimals changed');
  const intent: HtsIntent = { kind: 'hedera-hts', network: 'testnet', from, token, recipient, amount: String(amount),
    ...fields, ...(nft ? { nftSerial } : {}), transactionId: TransactionId.generate(AccountId.fromString(from)).toString() };
  return { ...intent, transactionBytes: htsBytes(intent), estimate: await estimateHts(intent) };
}

// Executed again inside the signing worker, independently of the UI snapshot.
export async function authorizeHts(p: HtsPayload, publicKey: string) {
  validateHts(p);
  const fields = await preflight(p.from, publicKey, p.token, p.recipient, BigInt(p.amount), p.nftSerial);
  if (fields.decimals !== p.decimals || fields.symbol !== p.symbol || fields.automatic !== p.automatic ||
      fields.maxFee !== p.maxFee || BigInt(await estimateHts(p)) > BigInt(p.estimate))
    throw Error('Token, association or fee changed. Review again.');
  return validateHts(p);
}
