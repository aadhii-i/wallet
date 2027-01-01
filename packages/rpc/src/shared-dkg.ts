/**
 * Client side of distributed key generation for shared wallets (ADR 0027).
 *
 * Every member's device contributes a piece of the key; nobody, the server
 * included, ever holds the whole secret. This module only moves public
 * values and sealed envelopes. Secret state stays behind `DkgPartyOps`
 * (the key worker in the browser; wallet-core in tests).
 *
 * `dkgStep` does at most one thing per call: the next action this device
 * owes the ceremony, or nothing while it waits for others. The UI calls it
 * in a loop. Every action is idempotent, so a reload or a retry is safe.
 *
 * Signed message formats mirror services/wallet-api/internal/sharedwallet/dkg.go.
 */
import { fromB64url, sha256Hex, toB64url, keygenAckMessage, type KeyGeneration } from './shared-keygen';

export type DkgKind = 'commit_r' | 'reveal_r' | 'commit_t' | 'reveal_t' | 'envelope' | 'combined' | 'trial1' | 'trial2' | 'trial3' | 'trial_restart';
export type DkgPhase = 'keys' | 'commit_r' | 'reveal_r' | 'contribute' | 'reveal_t' | 'combine' | 'trial' | 'done';

export interface DkgProgress {
  phase: DkgPhase;
  counts: Partial<Record<DkgKind, number>>;
  trialSets: number[][];
  /** Each trial set's current attempt: above 0 after a device lost its round state and the set restarted. */
  trialAttempts?: number[];
}

export interface DkgMessage {
  kind: DkgKind;
  from: number;
  to: number;
  setIndex: number;
  /** Trial kinds: the attempt of the set this message belongs to. */
  attempt?: number;
  /** base64url */
  payload: string;
}

/** The ceremony's public facts, as the device checks them. */
export interface DkgCeremonyFacts {
  walletId: string;
  keygenId: string;
  threshold: number;
  parties: number;
  membershipVersion: number;
}

/** Secret-holding operations; base64url in and out. */
export interface DkgPartyOps {
  /** Fresh X-Wing key for this ceremony (stored by the ops); returns the public key. */
  encryptionKey(c: DkgCeremonyFacts, participantId: string): Promise<Uint8Array>;
  round1(c: DkgCeremonyFacts, index: number): Promise<{ commitR: string }>;
  round2(c: DkgCeremonyFacts): Promise<{ r: string }>;
  round3(c: DkgCeremonyFacts, commitsR: string[], rs: string[], recipientKeys: string[]): Promise<{ commitT: string; envelopes: { to: number; enc: string; ct: string }[] }>;
  revealT(c: DkgCeremonyFacts): Promise<{ t: string }>;
  /** Also returns the digest of the incoming envelopes (dkgIncomingDigestHex), kept in the sealed state. */
  combine(c: DkgCeremonyFacts, commitsT: string[], ts: string[], incoming: { from: number; enc: string; ct: string }[]): Promise<{ fingerprint: string; trialPublicKey: string; incomingDigest: string }>;
  /**
   * One trial signing round (R5) for attempt `attempt` of set `setIndex`;
   * inputs are the previous round's payloads in act order. Throws an error
   * with code SIGNER_STATE_LOST when this device no longer holds the round
   * state (a reload): the driver then restarts the set under a new attempt.
   */
  trialRound(c: DkgCeremonyFacts, fingerprint: string, setIndex: number, attempt: number, act: number[], round: 1 | 2 | 3, inputs: string[]): Promise<{ payload: string }>;
  /**
   * After the server verified the trial: check the fingerprint, move the share
   * into the share store and drop the ceremony state. Returns the incoming
   * digest this device signed when it combined.
   */
  finish(c: DkgCeremonyFacts, participantId: string, fingerprint: string): Promise<{ incomingDigest: string }>;
}

/** HPKE: enc is 1120 bytes; the envelope payload on the wire is enc ‖ ct. */
export const XWING_ENC_LEN = 1120;

export function splitDkgEnvelope(payload: string): { enc: string; ct: string } {
  const b = fromB64url(payload);
  return { enc: toB64url(b.subarray(0, XWING_ENC_LEN)), ct: toB64url(b.subarray(XWING_ENC_LEN)) };
}

export function joinDkgEnvelope(enc: string, ct: string): Uint8Array {
  const e = fromB64url(enc), c = fromB64url(ct);
  const out = new Uint8Array(e.length + c.length);
  out.set(e);
  out.set(c, e.length);
  return out;
}

const hexToBytes = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));

/** SHA-256 over SHA-256(enc‖ct) of each envelope this party received, in sender order (hex). */
export async function dkgIncomingDigestHex(envelopes: DkgMessage[]): Promise<string> {
  const sorted = [...envelopes].sort((a, b) => a.from - b.from);
  const parts = await Promise.all(sorted.map(async (e) => hexToBytes(await sha256Hex(fromB64url(e.payload)))));
  const all = new Uint8Array(parts.length * 32);
  parts.forEach((p, i) => all.set(p, i * 32));
  return sha256Hex(all);
}

export async function dkgCombinedMessage(
  kg: KeyGeneration & { walletId?: string },
  walletId: string,
  me: { participantId: string; partyIndex: number },
  fingerprint: string,
  trialPublicKey: Uint8Array,
  incomingDigest: string,
): Promise<string> {
  return [
    'QDWallet-DkgCombined', 'v1', walletId, kg.id, me.participantId, me.partyIndex, kg.threshold, kg.parties,
    kg.membershipVersion, fingerprint, await sha256Hex(trialPublicKey), incomingDigest,
  ].join('|');
}

/** The acknowledgement message (same format as the dealer flow), over the incoming-envelope digest. */
export function dkgAckMessage(walletId: string, kg: KeyGeneration, fingerprint: string, incomingDigest: string): string {
  return keygenAckMessage(
    {
      walletId, keygenId: kg.id, participantId: kg.me!.participantId, partyIndex: kg.me!.partyIndex,
      threshold: kg.threshold, parties: kg.parties, membershipVersion: kg.membershipVersion, fingerprint,
      enc: '', ct: '', envelopeHash: incomingDigest,
    },
    incomingDigest,
  );
}

/** The API surface the driver needs (implemented by ApiClient). */
export interface DkgApi {
  currentKeyGeneration(walletId: string): Promise<KeyGeneration>;
  registerEncryptionKey(walletId: string, kg: KeyGeneration, publicKey: Uint8Array): Promise<KeyGeneration>;
  dkgMessages(walletId: string, keygenId: string, kind: DkgKind): Promise<DkgMessage[]>;
  dkgSubmit(walletId: string, keygenId: string, m: { kind: DkgKind; to?: number; setIndex?: number; attempt?: number; payload: Uint8Array; signature?: string }): Promise<KeyGeneration>;
  dkgSubmitCombined(walletId: string, kg: KeyGeneration, fingerprint: string, trialPublicKey: Uint8Array, incomingDigest: string): Promise<KeyGeneration>;
  acknowledgeDkgShare(walletId: string, kg: KeyGeneration, fingerprint: string, incomingDigest: string): Promise<KeyGeneration>;
}

export type DkgStepResult =
  | { state: 'acted'; action: string }
  | { state: 'waiting'; phase: DkgPhase | KeyGeneration['status']; waitingFor: number }
  | { state: 'complete' }
  | { state: 'failed'; reason: string };

function factsOf(walletId: string, kg: KeyGeneration): DkgCeremonyFacts {
  return { walletId, keygenId: kg.id, threshold: kg.threshold, parties: kg.parties, membershipVersion: kg.membershipVersion };
}

const byFrom = (ms: DkgMessage[], n: number) => Array.from({ length: n }, (_, k) => ms.find((m) => m.from === k + 1)?.payload);

/**
 * Advances this device's part of a DKG ceremony by one action. Callers check
 * the ceremony against the wallet first (checkKeygenAgainstWallet).
 */
export async function dkgStep(api: DkgApi, ops: DkgPartyOps, walletId: string): Promise<DkgStepResult> {
  const kg = await api.currentKeyGeneration(walletId);
  if (kg.mode !== 'dkg') throw new Error('Not a distributed key generation');
  if (kg.status === 'failed') return { state: 'failed', reason: kg.failureReason };
  if (kg.status === 'complete') return { state: 'complete' };
  const me = kg.me;
  if (!me) throw new Error('This device is not part of the key generation');
  const c = factsOf(walletId, kg);
  const n = kg.parties, i = me.partyIndex;
  const mine = (ms: DkgMessage[]) => ms.some((m) => m.from === i);
  const waiting = (have: number, total = n): DkgStepResult => ({ state: 'waiting', phase: kg.dkg?.phase ?? kg.status, waitingFor: total - have });

  if (kg.status === 'collecting_keys') {
    const self = kg.participants.find((p) => p.participantId === me.participantId);
    if (self?.keyRegistered) return waiting(kg.keysRegistered);
    await api.registerEncryptionKey(walletId, kg, await ops.encryptionKey(c, me.participantId));
    return { state: 'acted', action: 'registered encryption key' };
  }

  if (kg.status === 'awaiting_provisioning') {
    const self = kg.participants.find((p) => p.participantId === me.participantId);
    if (self?.provisioned) return waiting(kg.provisioned);
    const fingerprint = kg.fingerprint!;
    const { incomingDigest } = await ops.finish(c, me.participantId, fingerprint);
    await api.acknowledgeDkgShare(walletId, kg, fingerprint, incomingDigest);
    return { state: 'acted', action: 'stored share and acknowledged' };
  }

  // status dealing: the DKG rounds.
  const commitR = await api.dkgMessages(walletId, kg.id, 'commit_r');
  if (!mine(commitR)) {
    const { commitR: cr } = await ops.round1(c, i);
    await api.dkgSubmit(walletId, kg.id, { kind: 'commit_r', payload: fromB64url(cr) });
    return { state: 'acted', action: 'committed to randomness' };
  }
  if (commitR.length < n) return waiting(commitR.length);

  const revealR = await api.dkgMessages(walletId, kg.id, 'reveal_r');
  if (!mine(revealR)) {
    const { r } = await ops.round2(c);
    await api.dkgSubmit(walletId, kg.id, { kind: 'reveal_r', payload: fromB64url(r) });
    return { state: 'acted', action: 'revealed randomness' };
  }
  if (revealR.length < n) return waiting(revealR.length);

  const commitT = await api.dkgMessages(walletId, kg.id, 'commit_t');
  if (!mine(commitT)) {
    const keys = [...kg.participants].sort((a, b) => a.partyIndex - b.partyIndex).map((p) => p.encryptionKey!);
    const out = await ops.round3(c, byFrom(commitR, n) as string[], byFrom(revealR, n) as string[], keys);
    for (const e of out.envelopes) {
      await api.dkgSubmit(walletId, kg.id, { kind: 'envelope', to: e.to, payload: joinDkgEnvelope(e.enc, e.ct) });
    }
    await api.dkgSubmit(walletId, kg.id, { kind: 'commit_t', payload: fromB64url(out.commitT) });
    return { state: 'acted', action: 'contributed a key piece' };
  }
  if (commitT.length < n) return waiting(commitT.length);

  const revealT = await api.dkgMessages(walletId, kg.id, 'reveal_t');
  if (!mine(revealT)) {
    const { t } = await ops.revealT(c);
    await api.dkgSubmit(walletId, kg.id, { kind: 'reveal_t', payload: fromB64url(t) });
    return { state: 'acted', action: 'revealed public piece' };
  }
  if (revealT.length < n) return waiting(revealT.length);

  const combined = await api.dkgMessages(walletId, kg.id, 'combined');
  if (!mine(combined)) {
    const incoming = await api.dkgMessages(walletId, kg.id, 'envelope');
    const { fingerprint, trialPublicKey, incomingDigest } = await ops.combine(
      c, byFrom(commitT, n) as string[], byFrom(revealT, n) as string[],
      incoming.sort((a, b) => a.from - b.from).map((e) => ({ from: e.from, ...splitDkgEnvelope(e.payload) })),
    );
    await api.dkgSubmitCombined(walletId, kg, fingerprint, fromB64url(trialPublicKey), incomingDigest);
    return { state: 'acted', action: 'combined the key' };
  }
  if (combined.length < n) return waiting(combined.length);
  if (new Set(combined.map((m) => m.payload)).size !== 1) return { state: 'failed', reason: 'parties computed different keys' };
  const fingerprint = toHex(fromB64url(combined[0]!.payload).subarray(0, 32));

  // R5: trial signing by every covering set this party belongs to, each
  // under its current attempt (a set restarts when a device lost its state).
  const sets = kg.dkg?.trialSets ?? [];
  const attempts = kg.dkg?.trialAttempts ?? [];
  const rounds = await Promise.all((['trial1', 'trial2', 'trial3'] as const).map((k) => api.dkgMessages(walletId, kg.id, k)));
  let pending = 0;
  for (const [si, act] of sets.entries()) {
    if (!act.includes(i)) continue;
    const attempt = attempts[si] ?? 0;
    const ofSet = (ms: DkgMessage[]) => ms.filter((m) => m.setIndex === si && (m.attempt ?? 0) === attempt);
    for (const r of [1, 2, 3] as const) {
      if (ofSet(rounds[r - 1]!).some((m) => m.from === i)) continue;
      const prev = r === 1 ? [] : ofSet(rounds[r - 2]!);
      if (r > 1 && prev.length < act.length) {
        pending++;
        break;
      }
      const inputs = r === 1 ? [] : act.map((p) => prev.find((m) => m.from === p)!.payload);
      let payload: string;
      try {
        ({ payload } = await ops.trialRound(c, fingerprint, si, attempt, act, r, inputs));
      } catch (e) {
        if ((e as { code?: string }).code !== 'SIGNER_STATE_LOST') throw e;
        // This device's round state is gone (reload): abandon the attempt so
        // the set signs again under a fresh session id. Round state is never reused.
        await submitTrial(api, walletId, kg.id, { kind: 'trial_restart', setIndex: si, attempt, payload: new Uint8Array(0) });
        return { state: 'acted', action: `restarted trial signature set ${si + 1}` };
      }
      await submitTrial(api, walletId, kg.id, { kind: `trial${r}` as DkgKind, setIndex: si, attempt, payload: fromB64url(payload) });
      return { state: 'acted', action: `trial signature set ${si + 1}, round ${r}` };
    }
  }
  return { state: 'waiting', phase: 'trial', waitingFor: pending };
}

/** A trial message for an attempt another party just restarted is obsolete; the next step uses the new attempt. */
async function submitTrial(api: DkgApi, walletId: string, keygenId: string, m: Parameters<DkgApi['dkgSubmit']>[2]) {
  try {
    await api.dkgSubmit(walletId, keygenId, m);
  } catch (e) {
    if ((e as { code?: string }).code !== 'DKG_TRIAL_RESTARTED') throw e;
  }
}

const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
