// ADR 0027: one party's DKG rounds with real HPKE envelopes, sealed state
// and R5 trial signing, simulated for every party in one process.
import { describe, expect, it } from 'vitest';
import { QdParty, signLocally, verify } from '@qd/qd-crypto';
import {
  DKG_TRIAL_DERIVATION_INDEX,
  QdShareStore,
  ShareProvisioningError,
  coveringActiveSets,
  dkgRound1,
  dkgRound2,
  dkgRound3,
  dkgRound4Combine,
  dkgRound4Reveal,
  dkgShare,
  dkgTrialMessage,
  dkgTrialSid,
  generateRecipientKeyPair,
  openDkgEnvelope,
  sealDkgEnvelope,
  type DkgCeremony,
  type Kv,
} from '../src';
import { fromBase64Url, toBase64Url } from '../src/encoding';

const uuid = (n: number) => `01900000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const ceremony = (threshold: number, parties: number): DkgCeremony => ({
  walletId: uuid(1), keygenId: uuid(2), threshold, parties, membershipVersion: 4,
});

type Env = { from: number; to: number; enc: string; ct: string };

async function runToR3(c: DkgCeremony) {
  const keys = await Promise.all(Array.from({ length: c.parties }, () => generateRecipientKeyPair()));
  const r1 = Array.from({ length: c.parties }, (_, k) => dkgRound1(c, k + 1));
  const commitsR = r1.map((x) => x.commitR);
  const rs = r1.map((x) => dkgRound2(c, x.state).r);
  const r3 = await Promise.all(r1.map((x) => dkgRound3(c, x.state, commitsR, rs, keys.map((k) => k.publicKey))));
  const envs: Env[] = r3.flatMap((x, i) => x.envelopes.map((e) => ({ from: i + 1, ...e })));
  return { keys, r3, envs, commitsT: r3.map((x) => x.commitT), ts: r3.map((x) => dkgRound4Reveal(c, x.state).t) };
}

async function combineAll(c: DkgCeremony, run: Awaited<ReturnType<typeof runToR3>>, envs = run.envs, ts = run.ts) {
  return Promise.all(
    run.r3.map((x, k) =>
      dkgRound4Combine(c, x.state, run.commitsT, ts, envs.filter((e) => e.to === k + 1).sort((a, b) => a.from - b.from), run.keys[k]!.privateKey),
    ),
  );
}

function trialAll(c: DkgCeremony, states: Uint8Array[], fingerprint: string): boolean {
  const shares = states.map((s) => dkgShare(c, s));
  return coveringActiveSets(c.threshold, c.parties).every((act, setIndex) => {
    const parties = act.map((i) => new QdParty(shares[i - 1]!));
    const msg = dkgTrialMessage(c.keygenId, fingerprint);
    try {
      const sig = signLocally(parties, { sid: dkgTrialSid(c.keygenId, setIndex), act, derivationIndex: DKG_TRIAL_DERIVATION_INDEX, msg });
      return verify(parties[0]!.publicKey(DKG_TRIAL_DERIVATION_INDEX), msg, sig);
    } catch {
      return false;
    }
  });
}

async function expectDkgFail(p: Promise<unknown>, re: RegExp) {
  await expect(p).rejects.toSatisfy((e: unknown) => e instanceof ShareProvisioningError && e.code === 'DKG_FAILED' && re.test(e.message));
}

describe('DKG ceremony (ADR 0027, wallet-core)', () => {
  it.each([[2, 3], [3, 5]])('a %i-of-%i ceremony agrees on one key and every covering set signs', async (t, n) => {
    const c = ceremony(t, n);
    const run = await runToR3(c);
    const out = await combineAll(c, run);
    const fps = new Set(out.map((o) => o.fingerprint));
    expect(fps.size).toBe(1);
    expect(trialAll(c, out.map((o) => o.state), out[0]!.fingerprint)).toBe(true);
    // The persisted state never contains the secret piece msk_i.
    for (const x of run.r3) expect(Object.keys(JSON.parse(new TextDecoder().decode(x.state)))).not.toContain('msk');
  });

  it('rejects a reveal that does not match its commitment', async () => {
    const c = ceremony(2, 3);
    const keys = await Promise.all([1, 2, 3].map(() => generateRecipientKeyPair()));
    const r1 = [1, 2, 3].map((i) => dkgRound1(c, i));
    const rs = r1.map((x) => dkgRound2(c, x.state).r);
    rs[2] = rs[1]!;
    await expectDkgFail(dkgRound3(c, r1[0]!.state, r1.map((x) => x.commitR), rs, keys.map((k) => k.publicKey)), /party 3 revealed/);
  });

  it('rejects a swapped public piece and an envelope meant for someone else', async () => {
    const c = ceremony(2, 3);
    const run = await runToR3(c);
    const swapped = [run.ts[0]!, run.ts[2]!, run.ts[1]!];
    await expectDkgFail(
      dkgRound4Combine(c, run.r3[0]!.state, run.commitsT, swapped, run.envs.filter((e) => e.to === 1), run.keys[0]!.privateKey),
      /different value|party 2 revealed/,
    );
    // Party 1 receives party 2's envelope for party 3: the bound context does not match.
    const mine = run.envs.filter((e) => e.to === 1).map((e) => (e.from === 2 ? { ...run.envs.find((x) => x.from === 2 && x.to === 3)!, to: 1 } : e));
    await expect(dkgRound4Combine(c, run.r3[0]!.state, run.commitsT, run.ts, mine, run.keys[0]!.privateKey)).rejects.toSatisfy(
      (e: unknown) => e instanceof ShareProvisioningError && e.code === 'DECRYPTION_FAILED',
    );
  });

  it('refuses state from another ceremony', () => {
    const c = ceremony(2, 3);
    const { state } = dkgRound1(c, 1);
    expect(() => dkgRound2({ ...c, keygenId: uuid(9) }, state)).toThrow(/different key generation/);
  });

  it('a forged share keeps the fingerprint but is caught by the trial signing (R5)', async () => {
    const c = ceremony(2, 3);
    const run = await runToR3(c);
    // Dishonest party 1 sends party 2 the share it computed for party 3.
    const ctx = (from: number, to: number) => ({ walletId: c.walletId, keygenId: c.keygenId, from, to, threshold: 2, parties: 3, membershipVersion: 4 });
    const e13 = run.envs.find((e) => e.from === 1 && e.to === 3)!;
    const pt = await openDkgEnvelope(run.keys[2]!.privateKey, ctx(1, 3), { enc: fromBase64Url(e13.enc), ct: fromBase64Url(e13.ct) });
    const forged = await sealDkgEnvelope(run.keys[1]!.publicKey, ctx(1, 2), pt);
    const envs = run.envs.map((e) => (e.from === 1 && e.to === 2 ? { ...e, enc: toBase64Url(forged.enc), ct: toBase64Url(forged.ct) } : e));
    const out = await combineAll(c, run, envs);
    expect(new Set(out.map((o) => o.fingerprint)).size).toBe(1); // R4 cannot see it
    expect(trialAll(c, out.map((o) => o.state), out[0]!.fingerprint)).toBe(false);
  });

  it('the share store keeps DKG state sealed, readable after rekey and deletable', async () => {
    const raw = new Map<string, unknown>();
    const kv: Kv = {
      get: async <T,>(k: string) => structuredClone(raw.get(k)) as T | undefined,
      set: async (k: string, v: unknown) => void raw.set(k, structuredClone(v)),
      del: async (k: string) => void raw.delete(k),
    } as Kv;
    const store = new QdShareStore(kv, { kdf: { m: 256, t: 1, p: 1 }, allowWeakKdfForTests: true });
    await store.unlock('correct horse battery 9!');
    const c = ceremony(2, 3);
    const { state } = dkgRound1(c, 2);
    await store.putDkgState(c.walletId, c.keygenId, state);
    expect(JSON.stringify([...raw.values()])).not.toContain(JSON.parse(new TextDecoder().decode(state)).r);
    await store.rekey('another horse battery 8!');
    expect(await store.dkgState(c.keygenId)).toEqual(state);
    await store.deleteDkgState(c.keygenId);
    expect(await store.dkgState(c.keygenId)).toBeUndefined();
  });
});
