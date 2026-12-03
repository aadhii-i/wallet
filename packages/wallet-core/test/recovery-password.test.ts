import { describe, expect, it } from 'vitest';
import { isRecoveryPasswordStrong, normalizeRecoveryUsername, openRecoveryBundle, sealRecoveryBundle } from '../src';

const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const key = new Uint8Array(64).fill(7);

describe('password recovery helpers (ADR 0025)', () => {
  it('seals and opens the phrase, bound to the username and export key', () => {
    const b = sealRecoveryBundle(PHRASE, 'alice', key);
    expect(JSON.stringify(b)).not.toContain('abandon');
    expect(openRecoveryBundle(b, 'alice', key)).toBe(PHRASE);
    expect(() => openRecoveryBundle(b, 'mallory', key)).toThrow();
    expect(() => openRecoveryBundle(b, 'alice', new Uint8Array(64).fill(8))).toThrow();
    expect(() => openRecoveryBundle({ ...b, version: 2 }, 'alice', key)).toThrow();
  });

  it('normalises usernames exactly like the server', () => {
    expect(normalizeRecoveryUsername('  Alice_Wallet ')).toBe('alice_wallet');
    for (const bad of ['ab', 'admin', 'has space', 'Ünicode', '-dash', 'x'.repeat(33)]) expect(normalizeRecoveryUsername(bad)).toBeUndefined();
  });

  it('requires a strong password for recovery', () => {
    expect(isRecoveryPasswordStrong('Short1!')).toBe(false);
    expect(isRecoveryPasswordStrong('aaaaaaaaaaaa')).toBe(false);
    expect(isRecoveryPasswordStrong('Correct-Horse-42')).toBe(true);
  });
});
