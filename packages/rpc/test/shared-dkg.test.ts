// ADR 0027: DKG hashes and signed messages. The same constants are checked in
// services/wallet-api/internal/sharedwallet/dkg_test.go (and were checked
// independently with Python hashlib), so client/server drift breaks a test.
import { describe, expect, it } from 'vitest';
import { commitR, commitT } from '@qd/qd-crypto';

type PolyVec = Parameters<typeof commitT>[1];
import { coveringActiveSets, dkgTrialMessage, dkgTrialSid } from '@qd/wallet-core';
import { dkgCombinedMessage, dkgIncomingDigestHex, joinDkgEnvelope, splitDkgEnvelope, toB64url, type KeyGeneration } from '../src';

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const KEYGEN = '01900000-0000-7000-8000-0000000000a1';
const WALLET = '01900000-0000-7000-8000-000000000002';

describe('DKG vectors (shared with Go)', () => {
  it('commitments, trial sid and message', () => {
    expect(hex(commitR(3, new Uint8Array(32).fill(1)))).toBe('7e8166a06b44241b1120af716ee606b80c697c9ba07032265493a0203a2fa6a2');
    const zeroT = Array.from({ length: 5 }, () => new Array(512).fill(0)) as unknown as PolyVec;
    expect(hex(commitT(2, zeroT))).toBe('7b8879654017290a2776b781ab16f3e040e11a33fbfed2da14fd229846857d39');
    expect(hex(dkgTrialSid(KEYGEN, 1))).toBe('a2500d2978b188e4594c46f01bfe016d7656654643ba4d9802f7773a0dca7677');
    expect(hex(dkgTrialSid(KEYGEN, 1, 2))).toBe('42e322d36ce92d091b506acc7a5877a4939377f9585d8cbb3a9766d04adbf284');
    expect(hex(dkgTrialMessage(KEYGEN, 'ab'.repeat(32)))).toBe('85b13479d7d396b03b1b18107bf27dfcff1af6ba3db833efd4496cad444f863d');
  });

  it('incoming digest (sender order) and the combined message', async () => {
    expect(await dkgIncomingDigestHex([
      { kind: 'envelope', from: 2, to: 1, setIndex: 0, payload: toB64url(new Uint8Array(10).fill(2)) },
      { kind: 'envelope', from: 1, to: 1, setIndex: 0, payload: toB64url(new Uint8Array(10).fill(1)) },
    ])).toBe('f8d2af26c1f00c505ad3ff93030c4f189c2219ccce80577faaa236fc424d411d');
    expect(await dkgCombinedMessage(
      { id: KEYGEN, threshold: 2, parties: 3, membershipVersion: 5 } as KeyGeneration, WALLET,
      { participantId: '01900000-0000-7000-8000-000000000004', partyIndex: 1 }, 'ab'.repeat(32), new Uint8Array(4).fill(7), 'cd'.repeat(32),
    )).toBe(
      'QDWallet-DkgCombined|v1|01900000-0000-7000-8000-000000000002|01900000-0000-7000-8000-0000000000a1|01900000-0000-7000-8000-000000000004|1|2|3|5|' +
        'ab'.repeat(32) + '|b451d8a7cc6defde9cb05a0bdc0b13e9c01860479d86fce7db4d093e0793b349|' + 'cd'.repeat(32),
    );
  });

  it('covering sets match the server and envelopes split at the X-Wing enc length', () => {
    expect(coveringActiveSets(2, 3)).toEqual([[1, 2], [1, 3]]);
    expect(coveringActiveSets(3, 5)).toEqual([[1, 2, 3], [1, 4, 5]]);
    expect(coveringActiveSets(4, 8)).toEqual([[1, 2, 3, 4], [5, 6, 7, 8]]);
    const enc = toB64url(new Uint8Array(1120).fill(3)), ct = toB64url(new Uint8Array(50).fill(4));
    expect(splitDkgEnvelope(toB64url(joinDkgEnvelope(enc, ct)))).toEqual({ enc, ct });
  });
});
