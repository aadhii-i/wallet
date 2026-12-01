/**
 * Password recovery helpers (ADR 0025, path B). The OPAQUE export key never
 * leaves the vault worker; it only derives the key that seals the recovery
 * bundle: the BIP-39 entropy of the user's phrase.
 */
import { gcm } from '@noble/ciphers/aes.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { entropyToMnemonic, mnemonicToEntropy } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { fromBase64Url, toBase64Url, utf8ToBytes, wipe } from '../encoding';
import { normalizeMnemonic } from '../mnemonic';
import { checkPasswordStrength } from '../vault';

export const RECOVERY_BUNDLE_VERSION = 1;

/** Usernames the server accepts (server: recovery.NormalizeUsername). */
const USERNAME = /^[a-z0-9][a-z0-9_.-]{2,31}$/;
const RESERVED = new Set(['admin', 'root', 'support', 'qdwallet', 'qd-wallet', 'system', 'security']);

/** Lower-cases and trims; undefined when the server would refuse the username. */
export function normalizeRecoveryUsername(raw: string): string | undefined {
  const u = raw.trim().toLowerCase();
  return USERNAME.test(u) && !RESERVED.has(u) ? u : undefined;
}

/** The bar a password must clear to protect a recovery bundle: ≥ 12 characters and score ≥ 3. */
export function isRecoveryPasswordStrong(password: string): boolean {
  return password.length >= 12 && checkPasswordStrength(password).score >= 3;
}

export interface RecoveryBundle {
  version: number;
  /** base64url, 12 bytes */
  nonce: string;
  /** base64url */
  ciphertext: string;
}

function bundleKey(exportKey: Uint8Array): Uint8Array {
  return hkdf(sha256, exportKey, utf8ToBytes('QDWallet'), utf8ToBytes('QDWallet-RecoveryBundle|v1|kek'), 32);
}

function aad(username: string): Uint8Array {
  return utf8ToBytes(`QDWallet-RecoveryBundle|v1|${username}|recovery`);
}

/** Seals the phrase's entropy under a key from the OPAQUE export key. */
export function sealRecoveryBundle(mnemonic: string, username: string, exportKey: Uint8Array): RecoveryBundle {
  const entropy = mnemonicToEntropy(normalizeMnemonic(mnemonic), wordlist);
  const key = bundleKey(exportKey);
  const nonce = randomBytes(12);
  try {
    const ct = gcm(key, nonce, aad(username)).encrypt(entropy);
    return { version: RECOVERY_BUNDLE_VERSION, nonce: toBase64Url(nonce), ciphertext: toBase64Url(ct) };
  } finally {
    wipe(key, entropy);
  }
}

/** Opens a bundle; throws when the export key (password) or username is wrong. Returns the phrase. */
export function openRecoveryBundle(bundle: RecoveryBundle, username: string, exportKey: Uint8Array): string {
  if (bundle.version !== RECOVERY_BUNDLE_VERSION) throw new Error('Unsupported recovery bundle');
  const key = bundleKey(exportKey);
  let entropy: Uint8Array | undefined;
  try {
    entropy = gcm(key, fromBase64Url(bundle.nonce), aad(username)).decrypt(fromBase64Url(bundle.ciphertext));
    return entropyToMnemonic(entropy, wordlist);
  } finally {
    wipe(key, entropy);
  }
}
