/**
 * Distributed key generation ceremony, one party's side (ADR 0027).
 *
 * Replaces the trusted dealer: every member contributes a piece of the key
 * and nobody ever holds the whole master secret. This module wraps the
 * qd-crypto DKG rounds with what a real device needs between server
 * round-trips:
 *
 *   - a serialised party state, which callers store ONLY sealed (QdShareStore
 *     putDkgState). It holds r_i, the outgoing pairwise seeds, t_i and, after
 *     R4, the combined share. msk_i is never in it: it is sampled, shared and
 *     dropped inside dkgRound3;
 *   - HPKE envelopes for the private messages, bound to sender, recipient and
 *     ceremony (envelope.ts, "QDWallet-DkgEnvelope|v1|…");
 *   - the R5 trial-signing parameters (sid, message, derivation index), which
 *     are domain-separated so a trial signature is never a valid signature on
 *     anything else.
 *
 * Wire values are base64url (the API) or hex (fingerprints, sids).
 */
import {
  DKG_T_BYTES,
  DkgError,
  commitR,
  commitT,
  decodeDkgPrivate,
  decodeDkgT,
  decodeKeyShare,
  dkgCheckReveal,
  dkgCombine,
  dkgContribute,
  dkgJointSeeds,
  dkgStart,
  encodeDkgPrivate,
  encodeDkgT,
  encodeKeyShare,
  encodePublicKey,
  masterKeyFingerprint,
  QdParty,
  type DkgState,
  type KeyShare,
} from '@qd/qd-crypto';
import { sha256 } from '@noble/hashes/sha2.js';
import { sha3_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, concatBytes } from '@noble/hashes/utils.js';
import { fromBase64Url, toBase64Url, utf8ToBytes, wipe } from '../encoding';
import { ShareProvisioningError, openDkgEnvelope, sealDkgEnvelope, type DkgEnvelopeContext, type ShareEnvelope } from './envelope';

/** The public facts of one ceremony; every party must use identical values. */
export interface DkgCeremony {
  walletId: string;
  keygenId: string;
  threshold: number;
  parties: number;
  membershipVersion: number;
}

/** Derivation index reserved for the R5 trial signature; never an account. */
export const DKG_TRIAL_DERIVATION_INDEX = 0xffffffff;

interface PartyStateJson {
  v: 1;
  walletId: string;
  keygenId: string;
  index: number;
  threshold: number;
  parties: number;
  membershipVersion: number;
  r: string;
  seedA?: string;
  chaincode?: string;
  seedsOut?: string[];
  t?: string;
  commitT?: string;
  /** Sealed envelopes (ciphertext), kept so an interrupted upload can be retried. */
  outbox?: { to: number; enc: string; ct: string }[];
  share?: string;
  fingerprint?: string;
  trialPublicKey?: string;
  /** hex SHA-256 over SHA-256(enc‖ct) of each incoming envelope, in sender order (signed in "combined"). */
  incomingDigest?: string;
}

const te = new TextEncoder();
const fail = (m: string) => new ShareProvisioningError('DKG_FAILED', m);

function toJson(s: PartyStateJson): Uint8Array {
  return utf8ToBytes(JSON.stringify(s));
}

function fromJson(bytes: Uint8Array, c: DkgCeremony): PartyStateJson {
  let s: PartyStateJson;
  try {
    s = JSON.parse(new TextDecoder().decode(bytes)) as PartyStateJson;
  } catch {
    throw fail('Stored ceremony state is unreadable');
  }
  if (
    s.v !== 1 || s.walletId !== c.walletId || s.keygenId !== c.keygenId || s.threshold !== c.threshold ||
    s.parties !== c.parties || s.membershipVersion !== c.membershipVersion
  ) {
    throw fail('Stored ceremony state belongs to a different key generation');
  }
  return s;
}

function envCtx(c: DkgCeremony, from: number, to: number): DkgEnvelopeContext {
  return { walletId: c.walletId, keygenId: c.keygenId, from, to, threshold: c.threshold, parties: c.parties, membershipVersion: c.membershipVersion };
}

function needAll<T>(xs: T[], c: DkgCeremony, what: string): void {
  if (xs.length !== c.parties) throw fail(`Expected ${c.parties} ${what}, got ${xs.length}`);
}

function wrap<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof DkgError) throw fail(e.message.replace(/^qd-crypto dkg: /, ''));
    throw e;
  }
}

/** R1: start. Returns the SECRET state to seal, and the public commitment to r_i. */
export function dkgRound1(c: DkgCeremony, index: number): { state: Uint8Array; commitR: string } {
  const { state, commitment } = wrap(() => dkgStart(index, c.threshold, c.parties));
  const json: PartyStateJson = {
    v: 1, walletId: c.walletId, keygenId: c.keygenId, index, threshold: c.threshold, parties: c.parties,
    membershipVersion: c.membershipVersion, r: toBase64Url(state.r),
  };
  return { state: toJson(json), commitR: toBase64Url(commitment) };
}

/** R2: reveal r_i (once every commitment is in). */
export function dkgRound2(c: DkgCeremony, stateBytes: Uint8Array): { r: string } {
  return { r: fromJson(stateBytes, c).r };
}

/**
 * R3: check the reveals, derive seedA, sample this party's pieces and seal one
 * private message per party. `commitsR`, `rs` and `recipientKeys` are in party
 * order (index 1 first); recipient keys are the members' X-Wing keys.
 */
export async function dkgRound3(
  c: DkgCeremony,
  stateBytes: Uint8Array,
  commitsR: string[],
  rs: string[],
  recipientKeys: Uint8Array[],
): Promise<{ state: Uint8Array; commitT: string; envelopes: { to: number; enc: string; ct: string }[] }> {
  const s = fromJson(stateBytes, c);
  // Retried after an interrupted upload: the secret piece is gone, resend the same ciphertexts.
  if (s.t && s.commitT && s.outbox) return { state: stateBytes, commitT: s.commitT, envelopes: s.outbox };
  if (s.t) throw fail('This party already contributed');
  needAll(commitsR, c, 'commitments');
  needAll(rs, c, 'reveals');
  needAll(recipientKeys, c, 'recipient keys');
  const r = fromBase64Url(s.r);
  if (rs[s.index - 1] !== s.r) throw fail('The server returned a different value for this party’s own reveal');
  const { seedA, chaincode } = wrap(() => dkgJointSeeds(commitsR.map(fromBase64Url), rs.map(fromBase64Url)));
  const state: DkgState = { index: s.index, threshold: c.threshold, parties: c.parties, r };
  const contrib = wrap(() => dkgContribute(state, seedA));
  state.msk = undefined; // drop the secret piece as soon as it has been shared
  const envelopes: { to: number; enc: string; ct: string }[] = [];
  try {
    for (const o of contrib.outgoing) {
      const pt = encodeDkgPrivate(o);
      try {
        const e = await sealDkgEnvelope(recipientKeys[o.to - 1]!, envCtx(c, s.index, o.to), pt);
        envelopes.push({ to: o.to, enc: toBase64Url(e.enc), ct: toBase64Url(e.ct) });
      } finally {
        wipe(pt);
      }
    }
  } finally {
    for (const o of contrib.outgoing) for (const p of o.share) p.fill(0);
  }
  const next: PartyStateJson = {
    ...s,
    seedA: toBase64Url(seedA),
    chaincode: toBase64Url(chaincode),
    seedsOut: state.seedsOut!.map(toBase64Url),
    t: toBase64Url(encodeDkgT(contrib.t)),
    commitT: toBase64Url(contrib.commitment),
    outbox: envelopes,
  };
  return { state: toJson(next), commitT: toBase64Url(contrib.commitment), envelopes };
}

/** R4 (public half): reveal t_i (once every R3 commitment is in). */
export function dkgRound4Reveal(c: DkgCeremony, stateBytes: Uint8Array): { t: string } {
  const s = fromJson(stateBytes, c);
  if (!s.t) throw fail('This party has not contributed yet');
  return { t: s.t };
}

/**
 * R4 (combine): check every t_j against its commitment, open the envelopes
 * addressed to this party (one per sender, in party order) and combine them
 * into an ordinary KeyShare. Returns the new SECRET state (with the share)
 * and the public fingerprint every party must agree on.
 */
export async function dkgRound4Combine(
  c: DkgCeremony,
  stateBytes: Uint8Array,
  commitsT: string[],
  ts: string[],
  incoming: { from: number; enc: string; ct: string }[],
  recipientPrivateKey: Uint8Array,
): Promise<{ state: Uint8Array; fingerprint: string; trialPublicKey: string; incomingDigest: string }> {
  const s = fromJson(stateBytes, c);
  if (!s.t || !s.seedA || !s.chaincode || !s.seedsOut) throw fail('This party has not contributed yet');
  if (s.share && s.fingerprint && s.trialPublicKey && s.incomingDigest) {
    return { state: stateBytes, fingerprint: s.fingerprint, trialPublicKey: s.trialPublicKey, incomingDigest: s.incomingDigest };
  }
  needAll(commitsT, c, 'commitments');
  needAll(ts, c, 'public pieces');
  needAll(incoming, c, 'envelopes');
  if (ts[s.index - 1] !== s.t) throw fail('The server returned a different value for this party’s own public piece');
  const tVecs = ts.map((t, k) => {
    const b = fromBase64Url(t);
    if (b.length !== DKG_T_BYTES) throw fail(`Party ${k + 1} sent a malformed public piece`);
    return wrap(() => decodeDkgT(b));
  });
  wrap(() => dkgCheckReveal(commitsT.map(fromBase64Url), tVecs));

  const messages: { from: number; share: KeyShare['share']; seed: Uint8Array }[] = [];
  const seen = new Set<number>();
  for (const m of incoming) {
    if (!Number.isInteger(m.from) || m.from < 1 || m.from > c.parties || seen.has(m.from)) throw fail('Duplicate or unknown envelope sender');
    seen.add(m.from);
    const env: ShareEnvelope = { enc: fromBase64Url(m.enc), ct: fromBase64Url(m.ct) };
    const pt = await openDkgEnvelope(recipientPrivateKey, envCtx(c, m.from, s.index), env);
    try {
      messages.push({ from: m.from, ...wrap(() => decodeDkgPrivate(pt)) });
    } finally {
      wipe(pt);
    }
  }
  const state: DkgState = {
    index: s.index, threshold: c.threshold, parties: c.parties, r: fromBase64Url(s.r),
    seedsOut: s.seedsOut.map(fromBase64Url),
  };
  const key = wrap(() => dkgCombine(state, fromBase64Url(s.seedA!), fromBase64Url(s.chaincode!), tVecs, messages));
  const encoded = encodeKeyShare(key);
  const fingerprint = bytesToHex(masterKeyFingerprint(key));
  const trialPublicKey = toBase64Url(encodePublicKey(new QdParty(key).publicKey(DKG_TRIAL_DERIVATION_INDEX)));
  for (const m of messages) for (const p of m.share) p.fill(0);
  for (const p of key.share) p.fill(0);
  // The outbox is no longer needed once every party combined; drop it with the rest at the end.
  const incomingDigest = dkgIncomingDigest(incoming);
  const { outbox: _sent, ...rest } = s; // no longer needed once combined
  const next: PartyStateJson = { ...rest, share: toBase64Url(encoded), fingerprint, trialPublicKey, incomingDigest };
  wipe(encoded);
  return { state: toJson(next), fingerprint, trialPublicKey, incomingDigest };
}

/** SECRET result: the combined share, once R4 is done. */
export function dkgShare(c: DkgCeremony, stateBytes: Uint8Array): KeyShare {
  const s = fromJson(stateBytes, c);
  if (!s.share) throw fail('The ceremony has not produced a share yet');
  const b = fromBase64Url(s.share);
  try {
    return decodeKeyShare(b);
  } finally {
    wipe(b);
  }
}

/** SHA-256 over SHA-256(enc‖ct) of each envelope, in sender order (hex); the server computes the same. */
export function dkgIncomingDigest(incoming: { from: number; enc: string; ct: string }[]): string {
  const sorted = [...incoming].sort((a, b) => a.from - b.from);
  return bytesToHex(sha256(concatBytes(...sorted.map((e) => sha256(concatBytes(fromBase64Url(e.enc), fromBase64Url(e.ct)))))));
}

/** The agreed result after R4 (public): fingerprint, trial public key and incoming digest. */
export function dkgCombined(c: DkgCeremony, stateBytes: Uint8Array): { fingerprint: string; trialPublicKey: string; incomingDigest: string } | undefined {
  const s = fromJson(stateBytes, c);
  return s.fingerprint && s.trialPublicKey && s.incomingDigest
    ? { fingerprint: s.fingerprint, trialPublicKey: s.trialPublicKey, incomingDigest: s.incomingDigest }
    : undefined;
}

/** R1 retried: the commitment for a stored state. */
export function dkgCommitmentR(c: DkgCeremony, stateBytes: Uint8Array): string {
  const s = fromJson(stateBytes, c);
  return toBase64Url(commitR(s.index, fromBase64Url(s.r)));
}

/** The party index a stored state belongs to. */
export function dkgStateIndex(c: DkgCeremony, stateBytes: Uint8Array): number {
  return fromJson(stateBytes, c).index;
}

/** R5: the sid of trial set `setIndex` (32 bytes; burned like every sid). */
export function dkgTrialSid(keygenId: string, setIndex: number, attempt = 0): Uint8Array {
  // Attempt 0 keeps the original form; a restarted set (a device lost its
  // round state) signs under a fresh sid, never reusing round state.
  const suffix = attempt === 0 ? `|${setIndex}` : `|${setIndex}|${attempt}`;
  return sha3_256(concatBytes(te.encode('QD-dkg-trial-sid|'), te.encode(keygenId), te.encode(suffix)));
}

/** R5: the message every trial signs; bound to the ceremony and the agreed key. */
export function dkgTrialMessage(keygenId: string, fingerprint: string): Uint8Array {
  return sha3_256(concatBytes(te.encode('QD-dkg-trial-msg|'), te.encode(keygenId), te.encode(`|${fingerprint}`)));
}

/** Public commitment helpers re-exported for servers and tests that check reveals. */
export { commitR as dkgCommitR, commitT as dkgCommitT };
