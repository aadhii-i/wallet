// Distributed key generation (ADR 0027) over HTTP against a real wallet-api
// with ENABLE_DKG=true, real cryptography and independent users. Nobody
// deals: every device contributes, and the server verifies the trial
// signatures before the key can become active. Runs only when QD_API_URL is set:
//   (cd services/wallet-api && HTTP_ADDR=:8181 METRICS_ADDR=:9191 APP_ENV=development STORE=memory \
//      ENABLE_SHARED_WALLETS=true ENABLE_DKG=true PRICE_PROVIDER=static DEV_CREDENTIAL_RATE_BURST=200 go run ./cmd/wallet-api) &
//   QD_API_URL=http://localhost:8181 npx vitest run test/shared-dkg.integration.test.ts
import { describe, expect, it } from 'vitest';
import { QdParty, decodeKeyShare, encodeKeyShare, signLocally, verify, decodeRound1, decodeRound2, encodeRound1, encodeRound2, encodeRound3 } from '@qd/qd-crypto';
import {
  DKG_TRIAL_DERIVATION_INDEX,
  QdShareStore,
  dkgCommitmentR,
  dkgRound1,
  dkgRound2,
  dkgRound3,
  dkgRound4Combine,
  dkgRound4Reveal,
  dkgShare,
  dkgCombined,
  dkgTrialMessage,
  dkgTrialSid,
  dealShares,
  generateRecipientKeyPair,
  openShareEnvelope,
  type DkgCeremony,
  type Kv,
} from '@qd/wallet-core';
const bytesToHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
import {
  ApiClient,
  ApiError,
  checkKeygenAgainstWallet,
  dkgStep,
  fromB64url,
  generateDeviceKeyPair,
  toB64url,
  webCryptoDeviceKey,
  type DkgPartyOps,
} from '../src';

const API = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.QD_API_URL;

function memoryKv(): Kv {
  const m = new Map<string, unknown>();
  return {
    get: async <T>(k: string) => structuredClone(m.get(k)) as T | undefined,
    set: async (k: string, v: unknown) => void m.set(k, structuredClone(v)),
    del: async (k: string) => void m.delete(k),
  };
}

interface Device {
  api: ApiClient;
  shares: QdShareStore;
  ops: DkgPartyOps;
}

/** What the key worker does, in-process: secrets only ever in this device's sealed store or memory. */
interface Tamper {
  corruptEnvelopeTo?: number;
  corruptTrial?: boolean;
  /** Drop the in-memory trial state before round 2 this many times (a page reload). */
  loseTrialState?: number;
}

const stateLost = () => Object.assign(new Error('trial state lost'), { code: 'SIGNER_STATE_LOST' });

function partyOps(shares: QdShareStore, tamper?: Tamper): DkgPartyOps {
  const trial = new Map<string, QdParty>();
  const usedSids = new Set<string>();
  let lose = tamper?.loseTrialState ?? 0;
  const state = async (c: DkgCeremony) => {
    const s = await shares.dkgState(c.keygenId);
    if (!s) throw new Error('no DKG state');
    return s;
  };
  return {
    async encryptionKey(c, participantId) {
      const kp = await generateRecipientKeyPair();
      await shares.putRecipientKey({ walletId: c.walletId, keygenId: c.keygenId, participantId, publicKey: toB64url(kp.publicKey) }, kp.privateKey);
      return kp.publicKey;
    },
    async round1(c, index) {
      const existing = await shares.dkgState(c.keygenId);
      if (existing) return { commitR: dkgCommitmentR(c, existing) };
      const r = dkgRound1(c, index);
      await shares.putDkgState(c.walletId, c.keygenId, r.state);
      return { commitR: r.commitR };
    },
    async round2(c) {
      return dkgRound2(c, await state(c));
    },
    async round3(c, commitsR, rs, keys) {
      const out = await dkgRound3(c, await state(c), commitsR, rs, keys.map(fromB64url));
      await shares.putDkgState(c.walletId, c.keygenId, out.state);
      if (tamper?.corruptEnvelopeTo) {
        // Flip one ciphertext byte for one recipient: its HPKE open fails, so it cannot combine.
        const e = out.envelopes;
        const a = e.findIndex((x) => x.to === tamper.corruptEnvelopeTo);
        const ct = fromB64url(e[a]!.ct);
        ct[100] = ct[100]! ^ 1;
        e[a] = { ...e[a]!, ct: toB64url(ct) };
      }
      return { commitT: out.commitT, envelopes: out.envelopes };
    },
    async revealT(c) {
      return dkgRound4Reveal(c, await state(c));
    },
    async combine(c, commitsT, ts, incoming) {
      const sk = await shares.recipientPrivateKey(c.keygenId);
      const out = await dkgRound4Combine(c, await state(c), commitsT, ts, incoming, sk);
      await shares.putDkgState(c.walletId, c.keygenId, out.state);
      return { fingerprint: out.fingerprint, trialPublicKey: out.trialPublicKey, incomingDigest: out.incomingDigest };
    },
    async trialRound(c, fingerprint, setIndex, attempt, act, round, inputs) {
      const sid = dkgTrialSid(c.keygenId, setIndex, attempt);
      const msg = dkgTrialMessage(c.keygenId, fingerprint);
      const key = `${setIndex}/${attempt}`;
      if (round === 1) {
        // Like the key worker: a session id is used for round 1 at most once.
        if (usedSids.has(bytesToHex(sid))) throw stateLost();
        usedSids.add(bytesToHex(sid));
        const party = new QdParty(dkgShare(c, await state(c)));
        trial.set(key, party);
        return { payload: toB64url(encodeRound1(party.round1({ sid, act, derivationIndex: DKG_TRIAL_DERIVATION_INDEX, msg }))) };
      }
      if (round === 2 && lose > 0) {
        lose--;
        trial.delete(key);
      }
      const party = trial.get(key);
      if (!party) throw stateLost();
      const bytes = inputs.map(fromB64url);
      if (round === 2) return { payload: toB64url(encodeRound2(party.round2(sid, bytes.map((b, k) => decodeRound1(act[k]!, b))), act)) };
      trial.delete(key);
      const z = encodeRound3(party.round3(sid, bytes.map((b, k) => decodeRound2(act[k]!, b, act))));
      if (tamper?.corruptTrial) z[0] = z[0]! ^ 1; // still a well-formed vector, but not this party's response
      return { payload: toB64url(z) };
    },
    async finish(c, participantId, fingerprint) {
      const st = await state(c);
      const res = dkgCombined(c, st)!;
      if (res.fingerprint !== fingerprint) throw new Error('fingerprint differs from this device’s result');
      const key = dkgShare(c, st);
      await shares.putShare(
        { walletId: c.walletId, keygenId: c.keygenId, participantId, partyIndex: key.index, threshold: c.threshold, parties: c.parties,
          membershipVersion: c.membershipVersion, fingerprint, storedAt: new Date().toISOString() },
        encodeKeyShare(key),
      );
      await shares.deleteDkgState(c.keygenId);
      await shares.deleteRecipientKey(c.keygenId);
      return { incomingDigest: res.incomingDigest };
    },
  };
}

async function newDevice(tamper?: Tamper): Promise<Device> {
  let tokens: { accessToken: string; refreshToken: string } | null = null;
  const api = new ApiClient({
    baseUrl: API!, clientType: 'mobile', platform: 'android', expectedOrigin: 'app:qdwallet',
    deviceKey: webCryptoDeviceKey(await generateDeviceKeyPair()), freshDevice: true,
    resolveAccount: (client) => client.registerAccount(),
    tokenStore: { get: async () => tokens, set: async (t) => void (tokens = t) },
  });
  const shares = new QdShareStore(memoryKv(), { kdf: { m: 256, t: 1, p: 1 }, allowWeakKdfForTests: true });
  await shares.unlock('integration test pw 1!');
  return { api, shares, ops: partyOps(shares, tamper) };
}

async function walletOf(devices: Device[]) {
  const owner = devices[0]!;
  const w = await owner.api.createSharedWallet('DKG test', 'P1');
  for (const [i, d] of devices.slice(1).entries()) {
    await d.api.acceptInvitation((await owner.api.createInvitation(w.id, `P${i + 2}`)).code, `P${i + 2}`);
  }
  return w.id;
}

/** Everyone steps in turn until nobody can act. `offline` devices never step. */
async function run(devices: Device[], walletId: string, offline = new Set<number>()) {
  for (let guard = 0; guard < 500; guard++) {
    let acted = false;
    for (const [i, d] of devices.entries()) {
      if (offline.has(i)) continue;
      const r = await dkgStep(d.api, d.ops, walletId);
      if (r.state === 'acted') acted = true;
      if (r.state === 'failed') return r;
    }
    if (!acted) return (await devices[0]!.api.currentKeyGeneration(walletId));
  }
  throw new Error('ceremony did not settle');
}

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'OK';
  } catch (e) {
    if (e instanceof ApiError) return e.code;
    throw e;
  }
}

describe.skipIf(!API)('distributed key generation over HTTP (independent users, real crypto)', () => {
  it.each([[3, 2], [5, 3]])('a %i-member wallet generates a key nobody dealt, then signs with it', async (n, t) => {
    const devices = await Promise.all(Array.from({ length: n }, () => newDevice()));
    const walletId = await walletOf(devices);
    expect(await code(devices[1]!.api.startKeyGeneration(walletId, 'dkg'))).toBe('FORBIDDEN');
    const kg = await devices[0]!.api.startKeyGeneration(walletId, 'dkg');
    expect(kg).toMatchObject({ mode: 'dkg', threshold: t, parties: n, status: 'collecting_keys' });
    checkKeygenAgainstWallet(await devices[1]!.api.sharedWallet(walletId), await devices[1]!.api.currentKeyGeneration(walletId));
    // The owner cannot deal in a DKG ceremony.
    expect(await code(devices[0]!.api.uploadDeal(walletId, kg, 'ab'.repeat(32), []))).toMatch(/KEYGEN_WRONG_MODE|KEYGEN_INCOMPLETE|KEYGEN_NOT_OPEN/);

    await run(devices, walletId);
    const w = await devices[0]!.api.sharedWallet(walletId);
    expect(w.key.status).toBe('initialized');
    expect(w.key.keyGenerationId).toBe(kg.id);

    const keys = await Promise.all(devices.map(async (d, i) => {
      const info = await d.shares.shareInfo(walletId);
      expect(info).toMatchObject({ partyIndex: i + 1, fingerprint: w.key.fingerprint, threshold: t, parties: n });
      expect(await d.shares.dkgState(kg.id)).toBeUndefined();
      return decodeKeyShare(await d.shares.shareBytes(walletId));
    }));
    expect(new Set(keys.map((k) => bytesToHex(k.chaincode))).size).toBe(1);
    // Any T members sign with the new key; it verifies under the ordinary verifier.
    const act = Array.from({ length: t }, (_, k) => n - k).sort((a, b) => a - b);
    const msg = crypto.getRandomValues(new Uint8Array(32));
    const parties = act.map((i) => new QdParty(keys[i - 1]!));
    const sig = signLocally(parties, { sid: crypto.getRandomValues(new Uint8Array(32)), act, derivationIndex: 0, msg });
    expect(verify(parties[0]!.publicKey(0), msg, sig)).toBe(true);
    // DKG envelopes are gone once the ceremony completed.
    expect(await code(devices[1]!.api.dkgMessages(walletId, kg.id, 'envelope'))).toBe('OK');
    expect(await devices[1]!.api.dkgMessages(walletId, kg.id, 'envelope')).toEqual([]);
  }, 300_000);

  it('an offline member stalls the ceremony without activating anything; a tampered envelope fails it', async () => {
    const devices = await Promise.all(Array.from({ length: 3 }, () => newDevice()));
    const walletId = await walletOf(devices);
    await devices[0]!.api.startKeyGeneration(walletId, 'dkg');
    const stalled = await run(devices, walletId, new Set([2]));
    expect(stalled).toMatchObject({ status: 'collecting_keys' });
    expect((await devices[0]!.api.sharedWallet(walletId)).key.status).toBe('in_progress');
    const kg = await devices[0]!.api.currentKeyGeneration(walletId);
    await devices[0]!.api.failKeyGeneration(walletId, kg.id, 'cancelled');

    // Party 2 corrupts the envelope for party 3: party 3 cannot open it and reports the failure.
    const bad = [devices[0]!, await newDevice({ corruptEnvelopeTo: 3 }), devices[2]!];
    bad[1]!.api = devices[1]!.api; // same member, tampering device ops
    await devices[0]!.api.startKeyGeneration(walletId, 'dkg');
    await expect(run(bad, walletId)).rejects.toThrow();
    const kg2 = await devices[2]!.api.currentKeyGeneration(walletId);
    await devices[2]!.api.failKeyGeneration(walletId, kg2.id, 'decryption_failed');
    expect((await devices[0]!.api.sharedWallet(walletId)).key.status).toBe('failed');
  }, 300_000);

  it('a reveal that does not match its commitment is refused by the server', async () => {
    const devices = await Promise.all(Array.from({ length: 2 }, () => newDevice()));
    const walletId = await walletOf(devices);
    const kg = await devices[0]!.api.startKeyGeneration(walletId, 'dkg');
    // Register keys and commit, then try to reveal a different r.
    for (let k = 0; k < 2; k++) for (const d of devices) await dkgStep(d.api, d.ops, walletId);
    expect(await code(devices[0]!.api.dkgSubmit(walletId, kg.id, { kind: 'reveal_r', payload: new Uint8Array(32) }))).toBe('DKG_COMMITMENT_MISMATCH');
  }, 120_000);

  it('the server verifies the trial signatures: a wrong trial response fails the ceremony and nothing activates', async () => {
    const devices = [await newDevice(), await newDevice({ corruptTrial: true })];
    const walletId = await walletOf(devices);
    await devices[0]!.api.startKeyGeneration(walletId, 'dkg');
    await expect(run(devices, walletId)).rejects.toSatisfy((e: unknown) => e instanceof ApiError && e.code === 'DKG_FAILED');
    const kg = await devices[0]!.api.currentKeyGeneration(walletId);
    expect(kg).toMatchObject({ status: 'failed', failureReason: 'share_verification_failed' });
    expect((await devices[0]!.api.sharedWallet(walletId)).key.status).toBe('failed');
  }, 120_000);

  it('a device that loses its trial state (reload) restarts the set under a fresh session; the key still activates', async () => {
    const devices = [await newDevice(), await newDevice({ loseTrialState: 2 }), await newDevice()];
    const walletId = await walletOf(devices);
    const kg = await devices[0]!.api.startKeyGeneration(walletId, 'dkg');
    await run(devices, walletId);
    const w = await devices[0]!.api.sharedWallet(walletId);
    expect(w.key.status).toBe('initialized');
    expect(w.key.keyGenerationId).toBe(kg.id);
    // Two restarts by party 2, each abandoning the attempt it was in.
    const restarts = await devices[0]!.api.dkgMessages(walletId, kg.id, 'trial_restart');
    expect(restarts).toHaveLength(2);
    expect(restarts.every((m) => m.from === 2)).toBe(true);
    const done = await devices[0]!.api.currentKeyGeneration(walletId);
    expect((done.dkg?.trialAttempts ?? []).reduce((a, b) => a + b, 0)).toBe(2);
    // The key works: any two members sign with it.
    const keys = await Promise.all(devices.map(async (d) => decodeKeyShare(await d.shares.shareBytes(walletId))));
    const msg = crypto.getRandomValues(new Uint8Array(32));
    const parties = [1, 3].map((i) => new QdParty(keys[i - 1]!));
    const sig = signLocally(parties, { sid: crypto.getRandomValues(new Uint8Array(32)), act: [1, 3], derivationIndex: 0, msg });
    expect(verify(parties[0]!.publicKey(0), msg, sig)).toBe(true);
  }, 300_000);

  it('trial messages for an abandoned attempt are refused, and endless restarts fail the ceremony', async () => {
    const devices = [await newDevice(), await newDevice({ loseTrialState: 1000 })];
    const walletId = await walletOf(devices);
    const kg = await devices[0]!.api.startKeyGeneration(walletId, 'dkg');
    await expect(run(devices, walletId)).rejects.toSatisfy((e: unknown) => e instanceof ApiError && e.code === 'DKG_TRIAL_ATTEMPTS_EXHAUSTED');
    expect(await devices[0]!.api.currentKeyGeneration(walletId)).toMatchObject({ status: 'failed', failureReason: 'trial_attempts_exhausted' });
    expect((await devices[0]!.api.sharedWallet(walletId)).key.status).toBe('failed');
    // A restart is only possible for the set's current attempt.
    expect(await code(devices[0]!.api.dkgSubmit(walletId, kg.id, { kind: 'trial_restart', setIndex: 0, attempt: 0, payload: new Uint8Array(0) })))
      .toMatch(/DKG_TRIAL_RESTARTED|KEYGEN_NOT_OPEN/);
  }, 300_000);

  it('replaces an active dealer-made key with a DKG key; the new key signs and each device holds only the new share', async () => {
    const devices = await Promise.all(Array.from({ length: 3 }, () => newDevice()));
    const walletId = await walletOf(devices);
    const owner = devices[0]!;

    // 1. A trusted-dealer key, as made before DKG existed.
    const dealt = await owner.api.startKeyGeneration(walletId);
    for (const d of devices) {
      const kg = await d.api.currentKeyGeneration(walletId);
      await d.api.registerEncryptionKey(walletId, kg, await d.ops.encryptionKey(
        { walletId, keygenId: kg.id, threshold: kg.threshold, parties: kg.parties, membershipVersion: kg.membershipVersion }, kg.me!.participantId));
    }
    const kg = await owner.api.currentKeyGeneration(walletId);
    const out = await dealShares({
      walletId, keygenId: kg.id, threshold: kg.threshold, parties: kg.parties, membershipVersion: kg.membershipVersion,
      recipients: kg.participants.map((p) => ({ participantId: p.participantId, partyIndex: p.partyIndex, publicKey: fromB64url(p.encryptionKey!) })),
    });
    await owner.api.uploadDeal(walletId, kg, out.fingerprint, out.envelopes);
    for (const d of devices) {
      const env = await d.api.myKeygenEnvelope(walletId, dealt.id);
      const ctx = { walletId, keygenId: env.keygenId, participantId: env.participantId, partyIndex: env.partyIndex, threshold: env.threshold,
        parties: env.parties, membershipVersion: env.membershipVersion, fingerprint: env.fingerprint };
      const share = await openShareEnvelope(await d.shares.recipientPrivateKey(dealt.id), ctx, { enc: fromB64url(env.enc), ct: fromB64url(env.ct) });
      await d.shares.putShare({ ...ctx, storedAt: new Date().toISOString() }, share);
      await d.api.acknowledgeShare(walletId, env);
    }
    const before = await owner.api.sharedWallet(walletId);
    expect(before.key).toMatchObject({ status: 'initialized', activeKeyMode: 'dealer', upgrading: false, fingerprint: out.fingerprint });

    // 2. The owner recreates it with DKG; a dealer ceremony cannot replace it.
    expect(await code(owner.api.startKeyGeneration(walletId))).toBe('KEY_ALREADY_INITIALIZED');
    const up = await owner.api.startKeyGeneration(walletId, 'dkg');
    expect(up).toMatchObject({ mode: 'dkg', replacesKeygenId: dealt.id });
    const during = await devices[1]!.api.sharedWallet(walletId);
    expect(during.key).toMatchObject({ status: 'initialized', upgrading: true, keyGenerationId: dealt.id });

    await run(devices, walletId);
    const after = await owner.api.sharedWallet(walletId);
    expect(after.key).toMatchObject({ status: 'initialized', activeKeyMode: 'dkg', upgrading: false, keyGenerationId: up.id });
    expect(after.key.fingerprint).not.toBe(out.fingerprint);
    expect(await code(owner.api.startKeyGeneration(walletId, 'dkg'))).toBe('KEY_ALREADY_DKG');

    // 3. Each device now holds only its share of the new key, and any T of them sign.
    const keys = await Promise.all(devices.map(async (d, i) => {
      expect(await d.shares.shareInfo(walletId)).toMatchObject({ keygenId: up.id, partyIndex: i + 1, fingerprint: after.key.fingerprint });
      return decodeKeyShare(await d.shares.shareBytes(walletId));
    }));
    const msg = crypto.getRandomValues(new Uint8Array(32));
    const parties = [keys[0]!, keys[2]!].map((k) => new QdParty(k));
    const sig = signLocally(parties, { sid: crypto.getRandomValues(new Uint8Array(32)), act: [1, 3], derivationIndex: 0, msg });
    expect(verify(parties[0]!.publicKey(0), msg, sig)).toBe(true);
  }, 300_000);
});
