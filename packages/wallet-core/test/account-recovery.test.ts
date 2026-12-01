import { describe, expect, it } from 'vitest';
import { p256 } from '@noble/curves/nist.js';
import {
  bytesToHex,
  deriveRecoveryKey,
  derivePolicyEscrowKey,
  deriveShareEscrowKey,
  enrolMessage,
  hexToBytes,
  isExpectedRecoverMessage,
  seatRelinkMessage,
  mnemonicToSeedBytes,
  signRecovery,
  spkiHash,
  utf8ToBytes,
} from '../src';

// ADR 0025 test vectors, for the BIP-39 test phrase with an empty passphrase.
// services/wallet-api/internal/auth/recovery_vectors_test.go re-derives the
// same key independently in Go and verifies VECTOR_SIG.
const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const VECTOR_SECRET = '54ca16a673a79f505f974b9b81098f0da1c9f62c3b8616a5cf9a61402a90bd51';
const VECTOR_SPKI =
  '3059301306072a8648ce3d020106082a8648ce3d030107034200046a10a73255d03055d24516ead4c1f499a0390e9a88146af801f8cc2001e75e7f4ae6cf5ee35e459662f5f7ae47b0a1f1e2973904ffecc454feb502f3e213a2b1';
const VECTOR_MESSAGE = 'QDWallet-Recover|v1|test-vector';
const VECTOR_SIG =
  '68aa422c2939d98f146995e03cf6e05fd18bae05444566dc0f6cabad53819f7113672fab47bf578c449b937ae9a1668d05b85fddf458fa1877526207cbe07091';
const VECTOR_SHARE_KEY = '9e221cc9d5b4d10198c6010534821890dbc0be6d31448a8ef3e9d55ebbb913d9';
const VECTOR_POLICY_KEY = '6d17d163a392e6b7b2e75aee85b107aab7b46fbd5ef08fe031a41b0675941d9c';

describe('account recovery keys (ADR 0025)', () => {
  it('matches the fixed test vectors', async () => {
    const seed = await mnemonicToSeedBytes(PHRASE);
    const key = deriveRecoveryKey(seed);
    expect(bytesToHex(key.secret)).toBe(VECTOR_SECRET);
    expect(bytesToHex(key.spki)).toBe(VECTOR_SPKI);
    expect(bytesToHex(signRecovery(key.secret, VECTOR_MESSAGE))).toBe(VECTOR_SIG);
    expect(bytesToHex(deriveShareEscrowKey(seed))).toBe(VECTOR_SHARE_KEY);
    expect(bytesToHex(derivePolicyEscrowKey(seed))).toBe(VECTOR_POLICY_KEY);
  });

  it('gives independent keys for each purpose and each phrase', async () => {
    const a = await mnemonicToSeedBytes(PHRASE);
    const b = await mnemonicToSeedBytes(PHRASE, 'another passphrase');
    const ka = deriveRecoveryKey(a);
    const kb = deriveRecoveryKey(b);
    expect(bytesToHex(ka.spki)).not.toBe(bytesToHex(kb.spki));
    const all = [bytesToHex(ka.secret), bytesToHex(deriveShareEscrowKey(a)), bytesToHex(derivePolicyEscrowKey(a))];
    expect(new Set(all).size).toBe(3);
  });

  it('signs verifiable P1363 signatures and rejects a wrong seed length', async () => {
    const key = deriveRecoveryKey(await mnemonicToSeedBytes(PHRASE));
    const sig = signRecovery(key.secret, 'hello');
    expect(sig.length).toBe(64);
    expect(p256.verify(sig, utf8ToBytes('hello'), key.spki.slice(-65))).toBe(true);
    expect(p256.verify(sig, utf8ToBytes('hellO'), key.spki.slice(-65))).toBe(false);
    expect(() => deriveRecoveryKey(new Uint8Array(32))).toThrow();
    expect(() => deriveShareEscrowKey(new Uint8Array(63))).toThrow();
  });

  it('builds the enrolment message the server verifies', () => {
    const spki = hexToBytes(VECTOR_SPKI);
    expect(enrolMessage('https://qd.example', 'u-1', 'd-1', spki, 1700000000)).toBe(
      `QDWallet-RecoveryEnroll|v1|https://qd.example|u-1|d-1|${spkiHash(spki)}|1700000000`,
    );
  });

  it('builds the seat re-link message the server verifies (sharedwallet.RelinkMessage)', () => {
    const spki = hexToBytes(VECTOR_SPKI);
    expect(seatRelinkMessage('https://qd.example', 'u-1', 'd-1', spki, 1700000000)).toBe(
      `QDWallet-SeatRelink|v1|https://qd.example|u-1|d-1|${spkiHash(spki)}|1700000000`,
    );
  });

  it('only accepts a recover challenge for this origin, challenge and keys', () => {
    const device = hexToBytes(VECTOR_SPKI);
    const recovery = hexToBytes(VECTOR_SPKI.replace(/b1$/, 'b2'));
    const expected = { origin: 'https://qd.example', challengeId: 'c-1', nonce: 'n-1', deviceSpki: device, recoverySpki: recovery };
    const good = `QDWallet-Recover|v1|https://qd.example|c-1|n-1|2026-11-30T10:00:00Z|${spkiHash(device)}|${spkiHash(recovery)}`;
    expect(isExpectedRecoverMessage(good, expected)).toBe(true);
    expect(isExpectedRecoverMessage(good.replace('https://qd.example', 'https://evil.example'), expected)).toBe(false);
    expect(isExpectedRecoverMessage(good.replace('|c-1|', '|c-2|'), expected)).toBe(false);
    expect(isExpectedRecoverMessage(good.replace(spkiHash(device), spkiHash(recovery)), expected)).toBe(false);
    expect(isExpectedRecoverMessage(good + '|extra', expected)).toBe(false);
    expect(isExpectedRecoverMessage('QDWallet-Auth|v1|https://qd.example|c-1|n-1|2026-11-30T10:00:00Z', expected)).toBe(false);
  });
});
