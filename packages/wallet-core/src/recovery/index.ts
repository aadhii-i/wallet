/**
 * Account and shared-wallet recovery keys (ADR 0025).
 *
 * Everything here is derived from the BIP-39 seed with HKDF-SHA256 and its own
 * domain-separation string, so none of these keys can collide with a chain
 * key or with each other:
 *
 *   recovery key  P-256, proves to the server that this phrase owns an account
 *   share escrow  AES-256-GCM key for this participant's escrowed Raccoon shares
 *   policy escrow AES-256-GCM key for escrowed native Bitcoin / Hedera policies
 *
 * Only public keys and signatures leave the vault worker.
 */
import { p256 } from '@noble/curves/nist.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, concatBytes, hexToBytes } from '@noble/hashes/utils.js';
import { utf8ToBytes, wipe } from '../encoding';

const SALT = utf8ToBytes('QDWallet');
export const RECOVERY_KEY_INFO = 'QDWallet-AccountRecovery|v1|p256';
export const SHARE_ESCROW_INFO = 'QDWallet-ShareEscrow|v1';
export const POLICY_ESCROW_INFO = 'QDWallet-PolicyEscrow|v1';

/** DER prefix of a P-256 SubjectPublicKeyInfo holding an uncompressed point. */
const P256_SPKI_PREFIX = hexToBytes('3059301306072a8648ce3d020106082a8648ce3d030107034200');

export interface RecoveryKey {
  /** 32-byte P-256 secret scalar. Wipe it after use. */
  secret: Uint8Array;
  /** SubjectPublicKeyInfo DER, as the server stores it. */
  spki: Uint8Array;
}

function bytesToBigInt(b: Uint8Array): bigint {
  return b.length === 0 ? 0n : BigInt('0x' + bytesToHex(b));
}

function bigIntTo32(n: bigint): Uint8Array {
  return hexToBytes(n.toString(16).padStart(64, '0'));
}

/** SPKI DER for a P-256 secret. */
export function p256Spki(secret: Uint8Array): Uint8Array {
  return concatBytes(P256_SPKI_PREFIX, p256.getPublicKey(secret, false));
}

/**
 * The account recovery key: HKDF-SHA256(seed, "QDWallet",
 * "QDWallet-AccountRecovery|v1|p256", 48) reduced to [1, n-1] (FIPS 186-5
 * A.4.1 style; 48 bytes make the modulo bias negligible).
 */
export function deriveRecoveryKey(seed: Uint8Array): RecoveryKey {
  if (seed.length !== 64) throw new Error('deriveRecoveryKey: expected a 64-byte BIP-39 seed');
  const okm = hkdf(sha256, seed, SALT, utf8ToBytes(RECOVERY_KEY_INFO), 48);
  const n = p256.Point.Fn.ORDER;
  const d = (bytesToBigInt(okm) % (n - 1n)) + 1n;
  wipe(okm);
  const secret = bigIntTo32(d);
  return { secret, spki: p256Spki(secret) };
}

/** Deterministic (RFC 6979) ECDSA-P256-SHA256 signature in IEEE P1363 form (r||s). */
export function signRecovery(secret: Uint8Array, message: string): Uint8Array {
  return p256.sign(utf8ToBytes(message), secret);
}

/** AES-256-GCM key for this participant's escrowed shares. */
export function deriveShareEscrowKey(seed: Uint8Array): Uint8Array {
  if (seed.length !== 64) throw new Error('deriveShareEscrowKey: expected a 64-byte BIP-39 seed');
  return hkdf(sha256, seed, SALT, utf8ToBytes(SHARE_ESCROW_INFO), 32);
}

/** AES-256-GCM key for this participant's escrowed native policies. */
export function derivePolicyEscrowKey(seed: Uint8Array): Uint8Array {
  if (seed.length !== 64) throw new Error('derivePolicyEscrowKey: expected a 64-byte BIP-39 seed');
  return hkdf(sha256, seed, SALT, utf8ToBytes(POLICY_ESCROW_INFO), 32);
}

/** Lower-case hex SHA-256 of an SPKI, as embedded in signed recovery messages. */
export function spkiHash(spki: Uint8Array): string {
  return bytesToHex(sha256(spki));
}

/**
 * The message the recovery key signs to enrol itself (server: auth.EnrolMessage).
 */
export function enrolMessage(origin: string, userId: string, deviceId: string, recoverySpki: Uint8Array, issuedAtUnix: number): string {
  return ['QDWallet-RecoveryEnroll', 'v1', origin, userId, deviceId, spkiHash(recoverySpki), String(issuedAtUnix)].join('|');
}

/**
 * The message the recovery key signs to move the user's shared-wallet seats to
 * a device (server: sharedwallet.RelinkMessage).
 */
export function seatRelinkMessage(origin: string, userId: string, deviceId: string, deviceSpki: Uint8Array, issuedAtUnix: number): string {
  return ['QDWallet-SeatRelink', 'v1', origin, userId, deviceId, spkiHash(deviceSpki), String(issuedAtUnix)].join('|');
}

/**
 * Checks a server-issued recover challenge before anything signs it: it must
 * be exactly `QDWallet-Recover|v1|{origin}|{challengeId}|{nonce}|{issuedAt}|
 * {sha256(device)}|{sha256(recovery)}` for THIS origin, challenge and keys, so
 * a server cannot get the recovery key to sign anything else.
 */
export function isExpectedRecoverMessage(
  message: string,
  expected: { origin: string; challengeId: string; nonce: string; deviceSpki: Uint8Array; recoverySpki: Uint8Array },
): boolean {
  const parts = message.split('|');
  if (parts.length !== 8) return false;
  const [tag, v, origin, id, nonce, issuedAt, deviceHash, recoveryHash] = parts;
  return (
    tag === 'QDWallet-Recover' &&
    v === 'v1' &&
    origin === expected.origin &&
    id === expected.challengeId &&
    nonce === expected.nonce &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(issuedAt ?? '') &&
    deviceHash === spkiHash(expected.deviceSpki) &&
    recoveryHash === spkiHash(expected.recoverySpki)
  );
}
export * from './policy-escrow';
export * from './password';
