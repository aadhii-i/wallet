// ADR 0027 Phase 0: distributed key generation ("contribute and add").
// Checks that DKG keys have the dealer's distribution and work with the
// UNCHANGED signing protocol, NORM_BOUND and verifier.
//
// `reconstruct` is TEST-ONLY: production code never combines shares.
import { describe, expect, it } from 'vitest';
import {
  K,
  NORM_BOUND,
  QdParty,
  SIGMA_T,
  dealerKeyGen,
  dkgCheckReveal,
  dkgCombine,
  dkgContribute,
  dkgJointSeeds,
  dkgSigma,
  dkgStart,
  decodeDkgPrivate,
  decodeDkgT,
  encodeDkgPrivate,
  encodeDkgT,
  DKG_PRIVATE_BYTES,
  DKG_T_BYTES,
  masterKeyFingerprint,
  signLocally,
  signatureSqNorm,
  simulateDkg,
  verify,
  type KeyShare,
} from '../src';
import { centered, lagrangeAtZero } from '../src/field';
import { addVecQ, matVec, scaleQ, subVecQ, type PolyVec } from '../src/poly';
import { expandA } from '../src/raccoon';

const report: string[] = [];
const note = (line: string) => {
  report.push(line);
  console.info(`DKG-REPORT ${line}`);
};

function reconstruct(shares: KeyShare[]): PolyVec {
  const act = shares.map((s) => s.index);
  let acc: PolyVec | undefined;
  for (const s of shares) {
    const term = s.share.map((p) => scaleQ(p, lagrangeAtZero(act, s.index)));
    acc = acc ? addVecQ(acc, term) : term;
  }
  return acc!;
}

function stats(v: PolyVec[]): { mean: number; sd: number; kurtosis: number; tail3: number; n: number } {
  const xs = v.flatMap((vec) => vec.flatMap((p) => Array.from(p, centered)));
  const n = xs.length;
  const mean = xs.reduce((a, b) => a + b, 0) / n;
  let m2 = 0, m4 = 0, tail = 0;
  for (const x of xs) {
    const d = x - mean;
    m2 += d * d;
    m4 += d ** 4;
  }
  const varc = m2 / n;
  const sd = Math.sqrt(varc);
  for (const x of xs) if (Math.abs(x - mean) > 3 * sd) tail++;
  return { mean, sd, kurtosis: m4 / n / (varc * varc), tail3: tail / n, n };
}

const msg = () => crypto.getRandomValues(new Uint8Array(32));
const sid = () => crypto.getRandomValues(new Uint8Array(32));

function signWith(shares: KeyShare[], act: number[], derivationIndex = 0) {
  const parties = shares.map((s) => new QdParty(s));
  const m = msg();
  const sig = signLocally(parties, { sid: sid(), act, derivationIndex, msg: m });
  return { ok: verify(parties[0]!.publicKey(derivationIndex), m, sig), norm: Math.sqrt(signatureSqNorm(sig)) };
}

describe('ADR 0027 DKG (Phase 0)', () => {
  it('contribution width stays far above the smoothing range for every supported party count', () => {
    expect(dkgSigma(64)).toBe(2 ** 17);
    expect(Math.sqrt(64) * dkgSigma(64)).toBe(SIGMA_T);
    note(`sigma per party at n=64: 2^${Math.log2(dkgSigma(64))} (sum: 2^${Math.log2(SIGMA_T)})`);
  });

  // (a) combined keys from n = 2..8 sign and verify with the existing verifier and NORM_BOUND.
  it.each([
    [2, 2], [2, 3], [3, 4], [3, 5], [4, 6], [4, 8], [8, 8],
  ])('(a) a %i-of-%i DKG key signs and verifies with the unchanged verifier', (t, n) => {
    const shares = simulateDkg(t, n);
    const act = Array.from({ length: t }, (_, k) => k + 1);
    for (const index of [0, 7]) {
      const { ok, norm } = signWith(shares, act, index);
      expect(ok).toBe(true);
      expect(norm).toBeLessThanOrEqual(NORM_BOUND);
    }
  });

  // (b) the master secret and key noise have the dealer's distribution.
  it('(b) Σ msk_i and Σ e_i match the dealer distribution', () => {
    const runs = 6;
    const dkgS: PolyVec[] = [], dkgE: PolyVec[] = [], dealS: PolyVec[] = [], dealE: PolyVec[] = [];
    for (let r = 0; r < runs; r++) {
      const shares = simulateDkg(2, 4);
      const s = reconstruct(shares.slice(0, 2));
      dkgS.push(s);
      dkgE.push(subVecQ(shares[0]!.master.tFull, matVec(expandA(shares[0]!.master.seedA), s)));
      const dealt = dealerKeyGen(2, 4);
      const d = reconstruct(dealt.shares.slice(0, 2));
      dealS.push(d);
      dealE.push(subVecQ(dealt.master.tFull, matVec(expandA(dealt.master.seedA), d)));
    }
    for (const [name, v] of [['dkg msk', dkgS], ['dkg e', dkgE], ['dealer msk', dealS], ['dealer e', dealE]] as const) {
      const st = stats(v as PolyVec[]);
      note(`${name}: n=${st.n} sd/sigma_t=${(st.sd / SIGMA_T).toFixed(4)} mean/sigma_t=${(st.mean / SIGMA_T).toFixed(4)} kurtosis=${st.kurtosis.toFixed(3)} beyond3sd=${(st.tail3 * 100).toFixed(3)}%`);
      expect(Math.abs(st.sd / SIGMA_T - 1)).toBeLessThan(0.03); // ±3 %
      expect(Math.abs(st.mean / SIGMA_T)).toBeLessThan(0.04); // ≥ 4 standard errors (SE ≈ 0.009 σ)
      expect(Math.abs(st.kurtosis - 3)).toBeLessThan(0.15); // Gaussian: 3
      expect(st.tail3).toBeGreaterThan(0.0012);
      expect(st.tail3).toBeLessThan(0.0045); // Gaussian: 0.27 %
    }
    expect(dkgE[0]).toHaveLength(K);
  });

  // (c) signing success rate equals the dealer baseline.
  it('(c) signing success rate and signature norms match the dealer', () => {
    const trials = 12;
    const dkg = simulateDkg(2, 3);
    const dealt = dealerKeyGen(2, 3).shares;
    let okD = 0, okK = 0;
    const normsD: number[] = [], normsK: number[] = [];
    for (let i = 0; i < trials; i++) {
      const a = signWith(dkg, [1, 2], i);
      const b = signWith(dealt, [1, 2], i);
      if (a.ok) okK++;
      if (b.ok) okD++;
      normsK.push(a.norm / NORM_BOUND);
      normsD.push(b.norm / NORM_BOUND);
    }
    const avg = (xs: number[]) => xs.reduce((x, y) => x + y, 0) / xs.length;
    note(`success: dkg ${okK}/${trials}, dealer ${okD}/${trials}`);
    note(`signature norm / NORM_BOUND: dkg avg ${avg(normsK).toFixed(4)} max ${Math.max(...normsK).toFixed(4)}; dealer avg ${avg(normsD).toFixed(4)} max ${Math.max(...normsD).toFixed(4)}`);
    expect(okK).toBe(trials);
    expect(okD).toBe(trials);
    expect(Math.abs(avg(normsK) - avg(normsD)) / avg(normsD)).toBeLessThan(0.02);
  });

  // (d) every T-subset holds the same signing capability; shares are consistent.
  it('(d) every T-subset reconstructs the same short secret and can sign', () => {
    const t = 3, n = 5;
    const shares = simulateDkg(t, n);
    const fp = masterKeyFingerprint(shares[0]!);
    for (const s of shares) expect(masterKeyFingerprint(s)).toEqual(fp);
    for (const a of shares) for (const b of shares) expect(a.seedsOut[b.index - 1]).toEqual(b.seedsIn[a.index - 1]);
    const sets: number[][] = [];
    const rec = (start: number, cur: number[]) => {
      if (cur.length === t) return void sets.push(cur);
      for (let i = start; i <= n; i++) rec(i + 1, [...cur, i]);
    };
    rec(1, []);
    let first: PolyVec | undefined;
    for (const set of sets) {
      const msk = reconstruct(set.map((i) => shares[i - 1]!));
      if (first) expect(subVecQ(msk, first).every((p) => p.every((x) => x === 0))).toBe(true);
      first ??= msk;
    }
    for (const set of [sets[0]!, sets[sets.length - 1]!]) expect(signWith(shares, set).ok).toBe(true);
    note(`3-of-5: all ${sets.length} T-subsets reconstruct the same secret; fingerprints and pairwise seeds agree`);
  });

  // (e) wrong reveals and inconsistent shares are detected.
  it('(e) detects a wrong reveal of r or t, and an inconsistent share', () => {
    const starts = [1, 2, 3].map((i) => dkgStart(i, 2, 3));
    const rs = starts.map((s) => s.state.r);
    const bad = rs.map((r) => r.slice());
    bad[1]![0] ^= 1;
    expect(() => dkgJointSeeds(starts.map((s) => s.commitment), bad)).toThrow(/party 2 revealed/);

    const { seedA, chaincode } = dkgJointSeeds(starts.map((s) => s.commitment), rs);
    const contribs = starts.map((s) => dkgContribute(s.state, seedA));
    const ts = contribs.map((c) => c.t);
    const swapped = [ts[0]!, ts[2]!, ts[1]!];
    expect(() => dkgCheckReveal(contribs.map((c) => c.commitment), swapped)).toThrow(/party 2 revealed/);
    dkgCheckReveal(contribs.map((c) => c.commitment), ts);

    // Party 1 sends party 2 a share that does not belong to its msk_1.
    const forged = contribs.map((c) => ({ ...c, outgoing: c.outgoing.map((o) => ({ ...o })) }));
    forged[0]!.outgoing[1]!.share = contribs[0]!.outgoing[2]!.share;
    const shares = starts.map((s, k) =>
      dkgCombine(s.state, seedA, chaincode, ts, forged.map((c, i) => ({ from: i + 1, share: c.outgoing[k]!.share, seed: c.outgoing[k]!.seed }))),
    );
    // The trial signing (round R5) fails for any subset that includes party 2.
    let detected = false;
    try {
      detected = !signWith(shares, [1, 2]).ok;
    } catch {
      detected = true;
    }
    expect(detected).toBe(true);
    note('wrong r reveal, wrong t reveal and a forged share are all detected (the forged share by trial signing)');
  });

  it('wire formats round-trip and reject wrong lengths', () => {
    const starts = [1, 2].map((i) => dkgStart(i, 2, 2));
    const { seedA } = dkgJointSeeds(starts.map((s) => s.commitment), starts.map((s) => s.state.r));
    const c = dkgContribute(starts[0]!.state, seedA);
    const tb = encodeDkgT(c.t);
    expect(tb).toHaveLength(DKG_T_BYTES);
    expect(decodeDkgT(tb)).toEqual(c.t);
    const pb = encodeDkgPrivate(c.outgoing[1]!);
    expect(pb).toHaveLength(DKG_PRIVATE_BYTES);
    const back = decodeDkgPrivate(pb);
    expect(back.share).toEqual(c.outgoing[1]!.share);
    expect(back.seed).toEqual(c.outgoing[1]!.seed);
    expect(() => decodeDkgT(tb.subarray(1))).toThrow();
    expect(() => decodeDkgPrivate(pb.subarray(1))).toThrow();
  });
});
