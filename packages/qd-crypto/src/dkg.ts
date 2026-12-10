/**
 * Distributed key generation for Threshold Raccoon (ADR 0027), "contribute
 * and add". PROTOTYPE (Phase 0): pure functions, no transport.
 *
 * Every party contributes a piece of the master secret. Nobody ever holds
 * msk = Σ msk_i, so as long as one party is honest no single device can
 * reconstruct the key or sign alone, unlike dealerKeyGen.
 *
 * The pieces are Gaussian with σ_t/√n, so the sum has width σ_t: the master
 * key has the dealer's distribution and the signing protocol, NORM_BOUND and
 * the on-chain verifier are unchanged.
 *
 * Rounds (the transport relays public values and sealed envelopes only):
 *   R1  commit  cR_i = H(i ‖ r_i)                         dkgStart
 *   R2  reveal  r_i  → seedA, chaincode (all r_j)        dkgJointSeeds
 *   R3  commit  cT_i = H(i ‖ t_i); send share_{i→j} and
 *       seed_{i,j} to each j in a sealed envelope        dkgContribute
 *   R4  reveal  t_i, checked against cT_i                dkgCheckReveal
 *       combine: Σ shares, tFull = Σ t_i                 dkgCombine
 *   R5  trial signing by a T-subset (outside this file)
 *
 * Security model: semi-honest, like the rest of the protocol (ADR 0019). A
 * party that sends inconsistent shares makes setup fail (R5) but learns
 * nothing about msk; there is no verifiable secret sharing yet.
 */
import { sha3_256 } from '@noble/hashes/sha3.js';
import { concatBytes } from '@noble/hashes/utils.js';
import { K, L, N, SEED_BYTES, SIGMA_T } from './params';
import { addVecQ, matVec, type PolyVec } from './poly';
import { expandA } from './raccoon';
import { Xof, gaussianVec, randomBytes, u32be } from './sample';
import { assertThreshold, evalVecPoly, type KeyShare, type MasterPublic } from './keys';
import { encodeQVec } from './signing';
import { decodeQVec } from './encoding';

const te = new TextEncoder();

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i]! ^ b[i]!;
  return d === 0;
}
const label = (s: string) => te.encode(s);

/** Width of one party's contribution: Σ of n pieces has width σ_t. */
export function dkgSigma(parties: number): number {
  return SIGMA_T / Math.sqrt(parties);
}

export class DkgError extends Error {
  constructor(message: string) {
    super(`qd-crypto dkg: ${message}`);
    this.name = 'DkgError';
  }
}

/** Secret state one party keeps between rounds (inside the vault worker). */
export interface DkgState {
  index: number;
  threshold: number;
  parties: number;
  /** Joint-randomness contribution, revealed in R2. */
  r: Uint8Array;
  /** Set by dkgContribute: this party's secret pieces. */
  msk?: PolyVec | undefined;
  seedsOut?: Uint8Array[];
}

export function commitR(index: number, r: Uint8Array): Uint8Array {
  return sha3_256(concatBytes(label('QD-dkg-commit-r'), u32be(index), r));
}

export function commitT(index: number, t: PolyVec): Uint8Array {
  return sha3_256(concatBytes(label('QD-dkg-commit-t'), u32be(index), encodeQVec(t)));
}

/** R1: start, returning the secret state and the public commitment to r_i. */
export function dkgStart(index: number, threshold: number, parties: number): { state: DkgState; commitment: Uint8Array } {
  assertThreshold(threshold, parties);
  if (!Number.isInteger(index) || index < 1 || index > parties) throw new DkgError('invalid party index');
  const r = randomBytes(SEED_BYTES);
  return { state: { index, threshold, parties, r }, commitment: commitR(index, r) };
}

/**
 * R2: after every party revealed r_j (rs[j−1]) and the reveals were checked
 * against the R1 commitments, derive the joint public randomness. No single
 * party chose it, and nobody could adapt theirs after seeing the others.
 */
export function dkgJointSeeds(commitments: Uint8Array[], rs: Uint8Array[]): { seedA: Uint8Array; chaincode: Uint8Array } {
  if (commitments.length !== rs.length || rs.length === 0) throw new DkgError('one reveal per party is required');
  rs.forEach((r, k) => {
    if (r.length !== SEED_BYTES || !equalBytes(commitR(k + 1, r), commitments[k]!)) {
      throw new DkgError(`party ${k + 1} revealed a value that does not match its commitment`);
    }
  });
  const all = concatBytes(...rs);
  return {
    seedA: sha3_256(concatBytes(label('QD-dkg-seedA'), u32be(rs.length), all)),
    chaincode: sha3_256(concatBytes(label('QD-dkg-chaincode'), u32be(rs.length), all)),
  };
}

/** What party i sends privately to party j (sealed in an HPKE envelope). */
export interface DkgOutgoing {
  to: number;
  /** share_{i→j} = P_i(j), a Shamir share of msk_i. */
  share: PolyVec;
  /** seed_{i,j}: party i's outgoing pairwise seed for j. */
  seed: Uint8Array;
}

/**
 * R3: sample this party's pieces, Shamir-share msk_i, choose outgoing seeds.
 * Returns the public t_i (revealed in R4), its commitment (sent now) and one
 * private message per party (including itself).
 */
export function dkgContribute(state: DkgState, seedA: Uint8Array): { t: PolyVec; commitment: Uint8Array; outgoing: DkgOutgoing[] } {
  if (state.msk) throw new DkgError('this party already contributed');
  const sigma = dkgSigma(state.parties);
  const msk = gaussianVec(L, sigma);
  const e = gaussianVec(K, sigma);
  const t = addVecQ(matVec(expandA(seedA), msk), e);

  // P_i(X) = msk_i + a_1·X + … + a_{T−1}·X^{T−1}, uniform a_m from this party's own seed.
  const poly: PolyVec[] = [msk];
  const coeffSeed = randomBytes(SEED_BYTES);
  for (let m = 1; m < state.threshold; m++) {
    const xof = new Xof('QD-dkg-shamir', coeffSeed, u32be(state.index), u32be(m));
    poly.push(Array.from({ length: L }, () => xof.uniformPoly()));
  }
  const seedsOut = Array.from({ length: state.parties }, () => randomBytes(SEED_BYTES));
  state.msk = msk;
  state.seedsOut = seedsOut;
  const outgoing = Array.from({ length: state.parties }, (_, k): DkgOutgoing => ({
    to: k + 1,
    share: evalVecPoly(poly, k + 1),
    seed: seedsOut[k]!,
  }));
  return { t, commitment: commitT(state.index, t), outgoing };
}

/** R4: check every revealed t_j against its R3 commitment. */
export function dkgCheckReveal(commitments: Uint8Array[], ts: PolyVec[]): void {
  if (commitments.length !== ts.length) throw new DkgError('one public piece per party is required');
  ts.forEach((t, k) => {
    if (t.length !== K || !equalBytes(commitT(k + 1, t), commitments[k]!)) {
      throw new DkgError(`party ${k + 1} revealed a public piece that does not match its commitment`);
    }
  });
}

/**
 * R4: combine into an ordinary KeyShare, identical in form to the dealer's.
 * incoming[k] is what party k+1 sent to this party (its own included).
 */
export function dkgCombine(
  state: DkgState,
  seedA: Uint8Array,
  chaincode: Uint8Array,
  ts: PolyVec[],
  incoming: { from: number; share: PolyVec; seed: Uint8Array }[],
): KeyShare {
  if (!state.seedsOut) throw new DkgError('contribute before combining');
  if (incoming.length !== state.parties || ts.length !== state.parties) throw new DkgError('a message from every party is required');
  const byFrom = new Map(incoming.map((m) => [m.from, m]));
  if (byFrom.size !== state.parties) throw new DkgError('duplicate or missing sender');
  let share: PolyVec | undefined;
  let tFull: PolyVec | undefined;
  const seedsIn: Uint8Array[] = [];
  for (let j = 1; j <= state.parties; j++) {
    const m = byFrom.get(j);
    if (!m || m.share.length !== L || m.seed.length !== SEED_BYTES) throw new DkgError(`malformed message from party ${j}`);
    share = share ? addVecQ(share, m.share) : m.share.map((p) => p.slice());
    tFull = tFull ? addVecQ(tFull, ts[j - 1]!) : ts[j - 1]!.map((p) => p.slice());
    seedsIn.push(m.seed);
  }
  const master: MasterPublic = { seedA, tFull: tFull! };
  // The pieces are no longer needed: drop the secret contribution.
  state.msk = undefined;
  return {
    index: state.index,
    threshold: state.threshold,
    parties: state.parties,
    share: share!,
    seedsOut: state.seedsOut,
    seedsIn,
    master,
    chaincode,
  };
}

/**
 * Runs the whole DKG for n simulated parties in one process. TEST AND
 * SIMULATION ONLY: real parties run each round on their own device.
 */
export function simulateDkg(threshold: number, parties: number): KeyShare[] {
  const starts = Array.from({ length: parties }, (_, k) => dkgStart(k + 1, threshold, parties));
  const { seedA, chaincode } = dkgJointSeeds(
    starts.map((s) => s.commitment),
    starts.map((s) => s.state.r),
  );
  const contribs = starts.map((s) => dkgContribute(s.state, seedA));
  const ts = contribs.map((c) => c.t);
  dkgCheckReveal(
    contribs.map((c) => c.commitment),
    ts,
  );
  return starts.map((s, k) =>
    dkgCombine(
      s.state,
      seedA,
      chaincode,
      ts,
      contribs.map((c, i) => ({ from: i + 1, share: c.outgoing[k]!.share, seed: c.outgoing[k]!.seed })),
    ),
  );
}

// ---------------------------------------------------------------------------
// Wire formats
// ---------------------------------------------------------------------------

/** Bytes of a public piece t_i (k polynomials × n coefficients × 7 bytes). */
export const DKG_T_BYTES = K * N * 7;
/** Bytes of a private message share_{i→j} ‖ seed_{i,j} (sealed in an envelope). */
export const DKG_PRIVATE_BYTES = L * N * 7 + SEED_BYTES;

export function encodeDkgT(t: PolyVec): Uint8Array {
  return encodeQVec(t);
}

export function decodeDkgT(bytes: Uint8Array): PolyVec {
  return decodeQVec(bytes, K, 'public piece');
}

/** SECRET output: only ever pass it to an AEAD. */
export function encodeDkgPrivate(m: { share: PolyVec; seed: Uint8Array }): Uint8Array {
  return concatBytes(encodeQVec(m.share), m.seed);
}

export function decodeDkgPrivate(bytes: Uint8Array): { share: PolyVec; seed: Uint8Array } {
  if (bytes.length !== DKG_PRIVATE_BYTES) throw new DkgError('private message has the wrong length');
  const split = DKG_PRIVATE_BYTES - SEED_BYTES;
  return { share: decodeQVec(bytes.subarray(0, split), L, 'share'), seed: bytes.slice(split) };
}
