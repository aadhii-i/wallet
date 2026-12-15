import { describe, expect, it } from 'vitest';
import { QdParty, dealerKeyGen, decodeKeyShare, encodeKeyShare, masterKeyFingerprint, signLocally, verify } from '@qd/qd-crypto';
import { bytesToHex } from '@noble/hashes/utils.js';
import {
  ShareProvisioningError,
  decryptPolicyEscrow,
  decryptShareEscrow,
  derivePolicyEscrowKey,
  deriveShareEscrowKey,
  encryptPolicyEscrow,
  encryptShareEscrow,
  fromBase64Url,
  mnemonicToSeedBytes,
  parsePolicyEscrow,
  parseShareEscrow,
  toBase64Url,
  utf8ToBytes,
  type ShareContext,
} from '../src';

const uuid = (n: number) => `01900000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const dealt = dealerKeyGen(2, 3);
const fingerprint = bytesToHex(masterKeyFingerprint(dealt.shares[0]!));
const encoded = dealt.shares.map(encodeKeyShare);

function ctx(partyIndex = 2, over: Partial<ShareContext> = {}): ShareContext {
  return {
    walletId: uuid(1), keygenId: uuid(2), participantId: uuid(10 + partyIndex), partyIndex, threshold: 2, parties: 3,
    membershipVersion: 4, fingerprint, ...over,
  };
}

const code = (fn: () => unknown, c: string) =>
  expect(fn).toThrow(expect.objectContaining({ code: c }) as unknown as Error);

describe('share escrow (ADR 0025)', async () => {
  const key = deriveShareEscrowKey(await mnemonicToSeedBytes(PHRASE));
  const otherKey = deriveShareEscrowKey(await mnemonicToSeedBytes(PHRASE, 'other'));

  it('round-trips through the server as text, and the share still signs', () => {
    const escrow = parseShareEscrow(JSON.stringify(encryptShareEscrow(ctx(2), encoded[1]!, key)));
    const { share, context } = decryptShareEscrow(escrow, key);
    expect(context).toEqual(ctx(2));
    expect(share).toEqual(encoded[1]);
    const parties = [new QdParty(decodeKeyShare(encoded[0]!)), new QdParty(decodeKeyShare(share))];
    const msg = crypto.getRandomValues(new Uint8Array(32));
    const sig = signLocally(parties, { sid: crypto.getRandomValues(new Uint8Array(32)), act: [1, 2], derivationIndex: 0, msg });
    expect(verify(parties[0]!.publicKey(0), msg, sig)).toBe(true);
  });

  it('holds only public metadata in the clear', () => {
    const escrow = encryptShareEscrow(ctx(2), encoded[1]!, key);
    expect(Object.keys(escrow).sort()).toEqual(['cipher', 'context', 'ct', 'format', 'v']);
    expect(JSON.stringify(escrow)).not.toContain(toBase64Url(encoded[1]!.slice(0, 24)));
  });

  it('refuses another phrase, a modified ciphertext and a relabelled context', () => {
    const escrow = encryptShareEscrow(ctx(2), encoded[1]!, key);
    code(() => decryptShareEscrow(escrow, otherKey), 'BACKUP_WRONG_PASSWORD');
    const ct = fromBase64Url(escrow.ct);
    ct[5] = ct[5]! ^ 1;
    code(() => decryptShareEscrow({ ...escrow, ct: toBase64Url(ct) }, key), 'BACKUP_WRONG_PASSWORD');
    for (const over of [{ walletId: uuid(9) }, { keygenId: uuid(9) }, { participantId: uuid(9) }, { membershipVersion: 5 }]) {
      code(() => decryptShareEscrow({ ...escrow, context: ctx(2, over) }, key), 'BACKUP_WRONG_PASSWORD');
    }
  });

  it('refuses a share escrowed under a context it does not match', () => {
    // Encrypted honestly, but share 1 claimed as party 2: the AAD matches, the share check does not.
    const escrow = encryptShareEscrow(ctx(2), encoded[0]!, key);
    code(() => decryptShareEscrow(escrow, key), 'SHARE_MISMATCH');
  });

  it('rejects malformed text without decrypting', () => {
    const good = JSON.stringify(encryptShareEscrow(ctx(2), encoded[1]!, key));
    for (const bad of ['', 'null', '{}', good.replace('qd-wallet-share-escrow', 'x'), 'x'.repeat(70000)]) {
      expect(() => parseShareEscrow(bad)).toThrow(ShareProvisioningError);
    }
  });
});

describe('policy escrow (ADR 0025)', async () => {
  const seed = await mnemonicToSeedBytes(PHRASE);
  const key = derivePolicyEscrowKey(seed);

  it('round-trips and binds chain and policy id', () => {
    const payload = utf8ToBytes('{"policy":"…"}');
    const escrow = parsePolicyEscrow(JSON.stringify(encryptPolicyEscrow('bitcoin', 'p-1', payload, key)));
    expect(() => parsePolicyEscrow(JSON.stringify(escrow), { chain: 'hedera', policyId: 'p-1' })).toThrow(/mismatch/);
    expect(() => parsePolicyEscrow(JSON.stringify(escrow), { chain: 'bitcoin', policyId: 'p-2' })).toThrow(/mismatch/);
    expect(decryptPolicyEscrow(escrow, key)).toEqual(payload);
    expect(() => decryptPolicyEscrow({ ...escrow, policyId: 'p-2' }, key)).toThrow();
    expect(() => decryptPolicyEscrow({ ...escrow, chain: 'hedera' }, key)).toThrow();
    expect(() => decryptPolicyEscrow(escrow, deriveShareEscrowKey(seed))).toThrow();
    expect(() => parsePolicyEscrow(JSON.stringify({ ...escrow, chain: 'evm' }))).toThrow();
  });
});
