/**
 * Policy escrow (ADR 0025): a pinned native Bitcoin or Hedera policy and its
 * local state, encrypted on the client under the phrase-derived policy escrow
 * key (derivePolicyEscrowKey). The AAD binds the chain and the policy id, so
 * the server cannot swap one policy's escrow for another's. Restoring goes
 * through the chain package's own policy import, which validates the content.
 */
import { gcm } from '@noble/ciphers/aes.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { fromBase64Url, toBase64Url, utf8ToBytes } from '../encoding';

export const POLICY_ESCROW_FORMAT = 'qd-wallet-policy-escrow';
/** The server allows 1 MiB per policy escrow. */
export const MAX_POLICY_ESCROW_BYTES = 1 << 20;

export type PolicyChain = 'bitcoin' | 'hedera';

export interface PolicyEscrow {
  format: typeof POLICY_ESCROW_FORMAT;
  v: 1;
  chain: PolicyChain;
  policyId: string;
  cipher: { alg: 'aes-256-gcm'; iv: string };
  ct: string;
}

function aad(chain: PolicyChain, policyId: string, iv: string): Uint8Array {
  return utf8ToBytes(['QDWallet-PolicyEscrow', 'v1', chain, policyId, iv].join('|'));
}

function assertIds(chain: string, policyId: string): asserts chain is PolicyChain {
  if (chain !== 'bitcoin' && chain !== 'hedera') throw new Error('policy escrow: unknown chain');
  if (!policyId || policyId.length > 128) throw new Error('policy escrow: invalid policy id');
}

export function encryptPolicyEscrow(chain: PolicyChain, policyId: string, payload: Uint8Array, key: Uint8Array): PolicyEscrow {
  assertIds(chain, policyId);
  if (key.length !== 32) throw new Error('encryptPolicyEscrow: expected a 32-byte key');
  const iv = toBase64Url(randomBytes(12));
  const ct = gcm(key, fromBase64Url(iv), aad(chain, policyId, iv)).encrypt(payload);
  return { format: POLICY_ESCROW_FORMAT, v: 1, chain, policyId, cipher: { alg: 'aes-256-gcm', iv }, ct: toBase64Url(ct) };
}

export function parsePolicyEscrow(text: string, expected?: Pick<PolicyEscrow, 'chain' | 'policyId'>): PolicyEscrow {
  if (text.length > MAX_POLICY_ESCROW_BYTES) throw new Error('policy escrow: too large');
  const o = JSON.parse(text) as Partial<PolicyEscrow> | null;
  if (!o || o.format !== POLICY_ESCROW_FORMAT || o.v !== 1 || typeof o.chain !== 'string' || typeof o.policyId !== 'string' ||
    !o.cipher || o.cipher.alg !== 'aes-256-gcm' || typeof o.cipher.iv !== 'string' || typeof o.ct !== 'string') {
    throw new Error('policy escrow: invalid');
  }
  assertIds(o.chain, o.policyId);
  if (expected && (expected.chain !== o.chain || expected.policyId !== o.policyId))
    throw new Error('policy escrow: recovery record mismatch');
  return { format: POLICY_ESCROW_FORMAT, v: 1, chain: o.chain, policyId: o.policyId, cipher: { alg: 'aes-256-gcm', iv: o.cipher.iv }, ct: o.ct };
}

/** Throws when the key is wrong or the escrow was modified. */
export function decryptPolicyEscrow(escrow: PolicyEscrow, key: Uint8Array): Uint8Array {
  const iv = fromBase64Url(escrow.cipher.iv);
  if (iv.length !== 12) throw new Error('policy escrow: invalid');
  return gcm(key, iv, aad(escrow.chain, escrow.policyId, escrow.cipher.iv)).decrypt(fromBase64Url(escrow.ct));
}
