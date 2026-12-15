import { formatUnits, type HederaChain } from '@qd/blockchain';
import { hederaMirror } from './hedera-network';
import { entity } from '@qd/hedera';


export async function tokenRelationships(chain: HederaChain, account: string, signal?: AbortSignal) {
  const url = hederaMirror(chain) + '/accounts/' + entity(account) + '/tokens?limit=25';
  const res = await fetch(url, { signal, credentials: 'omit', redirect: 'error', cache: 'no-store' });
  if (!res.ok) throw new Error('Mirror unavailable');
  const body = await res.json();
  if (!Array.isArray(body.tokens) || body.tokens.length > 25) throw new Error('Invalid relationships');
  const seen = new Set<string>();
  const tokens = (body.tokens as Record<string, unknown>[]).map(row => {
    const token = entity(row.token_id);
    if (seen.has(token)) throw new Error('Duplicate token');
    seen.add(token);
    const { balance, decimals } = row;
    const exact = typeof balance === 'number' ? Number.isSafeInteger(balance) && balance >= 0 :
      typeof balance === 'string' && /^\d{1,19}$/.test(balance);
    const amount = exact && BigInt(String(balance)) <= 9223372036854775807n &&
      typeof decimals === 'number' && Number.isInteger(decimals) && decimals >= 0 && decimals <= 36
      ? formatUnits(BigInt(String(balance)), decimals) : null;
    return { token, amount, frozen: row.freeze_status === 'FROZEN', kycRequired: row.kyc_status === 'REVOKED',
      automatic: row.automatic_association === true };
  });
  return { tokens, more: Boolean(body.links?.next) };
}
