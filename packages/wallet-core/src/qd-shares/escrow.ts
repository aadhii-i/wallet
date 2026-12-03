/**
 * Share escrow (ADR 0025): a participant's own share, encrypted on the client
 * under a key derived from their recovery phrase (deriveShareEscrowKey), and
 * stored by the server, which cannot open it. After recovering an account on a
 * new device, the participant fetches it and restores the share.
 *
 * Same construction as the backup files: AES-256-GCM, and an AAD that binds the
 * format version and the full share context, so the server cannot present a
 * share as another wallet's, key generation's or participant's. On restore the
 * decrypted share is also checked against that context (index, T, N and the
 * master-key fingerprint).
 *
 * Only this participant's share is escrowed, never anyone else's: whoever
 * obtains one escrow and the phrase gets one share, not T.
 */
import { gcm } from '@noble/ciphers/aes.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { fromBase64Url, toBase64Url, utf8ToBytes } from '../encoding';
import { assertShareMatches } from './ceremony';
import { ShareProvisioningError, assertShareContext, type ShareContext } from './envelope';

export const SHARE_ESCROW_FORMAT = 'qd-wallet-share-escrow';
/** Upper bound on an escrow, checked before parsing (the server allows 64 KiB). */
export const MAX_SHARE_ESCROW_BYTES = 1 << 16;

export interface ShareEscrow {
  format: typeof SHARE_ESCROW_FORMAT;
  v: 1;
  /** Public: which wallet, key generation and party this share belongs to. */
  context: ShareContext;
  cipher: { alg: 'aes-256-gcm'; iv: string };
  /** base64url */
  ct: string;
}

function aad(c: ShareContext, iv: string): Uint8Array {
  return utf8ToBytes(
    ['QDWallet-ShareEscrow', 'v1', c.walletId, c.keygenId, c.participantId, c.partyIndex, c.threshold, c.parties, c.membershipVersion, c.fingerprint, iv].join('|'),
  );
}

function copyContext(c: ShareContext): ShareContext {
  return {
    walletId: c.walletId, keygenId: c.keygenId, participantId: c.participantId, partyIndex: c.partyIndex,
    threshold: c.threshold, parties: c.parties, membershipVersion: c.membershipVersion, fingerprint: c.fingerprint,
  };
}

const invalid = () => new ShareProvisioningError('BACKUP_INVALID', 'This is not a valid QD Wallet share escrow');

/** Encrypts this participant's share under the phrase-derived escrow key. */
export function encryptShareEscrow(context: ShareContext, share: Uint8Array, escrowKey: Uint8Array): ShareEscrow {
  assertShareContext(context);
  if (escrowKey.length !== 32) throw new Error('encryptShareEscrow: expected a 32-byte key');
  const ctx = copyContext(context);
  const iv = toBase64Url(randomBytes(12));
  const ct = gcm(escrowKey, fromBase64Url(iv), aad(ctx, iv)).encrypt(share);
  return { format: SHARE_ESCROW_FORMAT, v: 1, context: ctx, cipher: { alg: 'aes-256-gcm', iv }, ct: toBase64Url(ct) };
}

/** Parses and structurally validates an escrow. Never decrypts. */
export function parseShareEscrow(text: string): ShareEscrow {
  if (text.length > MAX_SHARE_ESCROW_BYTES) throw invalid();
  let o: Partial<ShareEscrow> | null;
  try {
    o = JSON.parse(text) as Partial<ShareEscrow> | null;
  } catch {
    throw invalid();
  }
  if (
    !o || typeof o !== 'object' || o.format !== SHARE_ESCROW_FORMAT || o.v !== 1 || !o.context || typeof o.context !== 'object' ||
    !o.cipher || o.cipher.alg !== 'aes-256-gcm' || typeof o.cipher.iv !== 'string' || typeof o.ct !== 'string'
  ) {
    throw invalid();
  }
  const context = copyContext(o.context);
  try {
    assertShareContext(context);
  } catch {
    throw invalid();
  }
  return { format: SHARE_ESCROW_FORMAT, v: 1, context, cipher: { alg: 'aes-256-gcm', iv: o.cipher.iv }, ct: o.ct };
}

/**
 * Decrypts an escrow and verifies the share against the context it claims.
 * Returns the encoded share: SECRET, the caller must store it encrypted and
 * wipe it. Errors: BACKUP_INVALID, BACKUP_WRONG_PASSWORD (another phrase, or a
 * modified escrow), SHARE_MISMATCH.
 */
export function decryptShareEscrow(escrow: ShareEscrow, escrowKey: Uint8Array): { context: ShareContext; share: Uint8Array } {
  let iv: Uint8Array, ct: Uint8Array;
  try {
    iv = fromBase64Url(escrow.cipher.iv);
    ct = fromBase64Url(escrow.ct);
  } catch {
    throw invalid();
  }
  if (iv.length !== 12 || ct.length < 17) throw invalid();
  let share: Uint8Array;
  try {
    share = gcm(escrowKey, iv, aad(escrow.context, escrow.cipher.iv)).decrypt(ct);
  } catch {
    throw new ShareProvisioningError('BACKUP_WRONG_PASSWORD', 'This escrow was made with another recovery phrase, or was modified');
  }
  assertShareMatches(share, escrow.context); // wipes and throws SHARE_MISMATCH on failure
  return { context: escrow.context, share };
}
