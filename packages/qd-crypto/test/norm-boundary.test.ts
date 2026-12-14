import { describe, expect, it } from 'vitest';
import fixtureData from '../../../services/wallet-api/internal/qdraccoon/testdata/signature_norm_boundaries.json';
import { K, L, N, NORM_BOUND, NORM_BOUND_SQ, NU_W, Q, Q_W } from '../src/params';
import { signatureNormWithinBound, signatureSqNorm, type Signature } from '../src/raccoon';

interface BoundaryCase {
  name: string;
  delta: number;
  accept: boolean;
  z: number[];
}

const fixture: { normBoundSq: string; cases: BoundaryCase[] } = fixtureData;

function signature(z: number[]): Signature {
  const sig: Signature = {
    c: { positions: [], negative: [] }, // The norm predicate does not inspect the challenge.
    z: Array.from({ length: L }, () => new Float64Array(N)),
    h: Array.from({ length: K }, () => new Float64Array(N)),
  };
  sig.z[0].set(z);
  return sig;
}

describe('exact signature norm acceptance', () => {
  it('pins the same integer threshold as the shared backend fixture', () => {
    expect(NORM_BOUND_SQ).toBe(BigInt(fixture.normBoundSq));
    expect(BigInt(NORM_BOUND * NORM_BOUND)).toBe(NORM_BOUND_SQ);
  });

  it.each(fixture.cases)('$name', ({ z, delta, accept }) => {
    // Independent fixture invariant: these are exactly B²-1, B² and B²+1.
    const exact = z.reduce((sum, c) => sum + BigInt(c) ** 2n, 0n);
    expect(exact).toBe(NORM_BOUND_SQ + BigInt(delta));
    expect(signatureNormWithinBound(signature(z))).toBe(accept);
  });

  it('rejects a value that the old floating-point size check rounded down to the bound', () => {
    const sig = signature(fixture.cases.find((c) => c.delta === 1)!.z);
    expect(signatureSqNorm(sig)).toBe(NORM_BOUND * NORM_BOUND);
    expect(signatureNormWithinBound(sig)).toBe(false);
  });

  it.each(fixture.cases)('centres negative residues: $name', ({ z, accept }) => {
    expect(signatureNormWithinBound(signature(z.map((c) => Q - c)))).toBe(accept);
  });

  it('includes the lifted hint in the bound, with modular wraparound', () => {
    for (const h of [1, Math.floor(Q_W / 2), Q_W - 1]) {
      const sig = signature(fixture.cases.find((c) => c.delta === -1)!.z);
      sig.h[0][0] = h;
      const lifted = (BigInt(h) << BigInt(NU_W)) % BigInt(Q);
      const centred = lifted > BigInt((Q - 1) / 2) ? lifted - BigInt(Q) : lifted;
      expect(centred * centred).toBeGreaterThan(1n);
      expect(signatureNormWithinBound(sig)).toBe(false);
    }
    expect(signatureNormWithinBound(signature([]))).toBe(true);
  });
});
