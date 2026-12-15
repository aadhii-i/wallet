import { describe, expect, it } from 'vitest';
import { ApiClient, ApiError, JsonRpcError, generateDeviceKeyPair, proxyRequest, webCryptoDeviceKey } from '../src';
import type { Session } from '@qd/shared-types';

const ORIGIN = 'http://localhost:3000';

interface Call {
  method: string;
  path: string;
  headers: Record<string, string>;
  body?: unknown;
}

/** In-memory fake of the wallet-api auth surface, verifying real P-256 signatures. */
function fakeApi(opts: { originInMessage?: string; knownDevice?: boolean; noAccountForPhrase?: boolean; seedInUse?: boolean } = {}) {
  const calls: Call[] = [];
  let pubKey: CryptoKey | undefined;
  let challenge: { id: string; message: string } | undefined;
  let deviceKnown = opts.knownDevice ?? false;
  let failNextWith401 = false;

  const reply = (status: number, body?: unknown) =>
    new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { 'content-type': status >= 400 ? 'application/problem+json' : 'application/json' },
    });
  const session = { userId: 'u1', deviceId: 'd1', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), csrfToken: 'csrf-1' };

  const f: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const headers = init?.headers as Record<string, string>;
    const call: Call = { method: init?.method ?? 'GET', path: url.pathname, headers, body };
    calls.push(call);
    switch (url.pathname) {
      case '/v1/auth/refresh':
        return reply(401, { title: 'no', status: 401, code: 'UNAUTHENTICATED' });
      case '/v1/auth/challenge': {
        const der = Uint8Array.from(atob(body.devicePublicKey.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
        pubKey = await crypto.subtle.importKey('spki', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
        const id = 'ch1';
        const message = `QDWallet-Auth|v1|${opts.originInMessage ?? ORIGIN}|${id}|nonce1|2026-01-01T00:00:00Z`;
        challenge = { id, message };
        return reply(200, { challengeId: id, nonce: 'nonce1', message, expiresAt: new Date(Date.now() + 60_000).toISOString() });
      }
      case '/v1/auth/login':
      case '/v1/auth/register': {
        const sig = Uint8Array.from(atob(body.signature.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
        const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pubKey!, sig, new TextEncoder().encode(challenge!.message));
        if (!ok) return reply(401, { title: 'bad sig', status: 401, code: 'BAD_SIGNATURE' });
        if (url.pathname === '/v1/auth/login' && !deviceKnown) return reply(401, { title: 'unknown', status: 401, code: 'UNKNOWN_DEVICE' });
        deviceKnown = true;
        return reply(url.pathname === '/v1/auth/register' ? 201 : 200, session);
      }
      case '/v1/auth/recover/challenge': {
        const der = Uint8Array.from(atob(body.devicePublicKey.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
        pubKey = await crypto.subtle.importKey('spki', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
        const id = 'rch1';
        const message = `QDWallet-Recover|v1|${opts.originInMessage ?? ORIGIN}|${id}|nonce2|2026-01-01T00:00:00Z|devhash|rechash`;
        challenge = { id, message };
        return reply(200, { challengeId: id, nonce: 'nonce2', message, expiresAt: new Date(Date.now() + 60_000).toISOString() });
      }
      case '/v1/auth/recover': {
        const sig = Uint8Array.from(atob(body.deviceSignature.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
        const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pubKey!, sig, new TextEncoder().encode(challenge!.message));
        if (!ok || body.recoverySignature !== 'recovery-sig') return reply(401, { title: 'bad sig', status: 401, code: 'INVALID_SIGNATURE' });
        if (opts.noAccountForPhrase) return reply(404, { title: 'none', status: 404, code: 'NO_ACCOUNT_FOR_PHRASE' });
        deviceKnown = true;
        return reply(200, { ...session, userId: 'u-old', revokedDevices: body.revokeOtherDevices ? ['d0'] : [] });
      }
      case '/v1/recovery/seed':
        return reply(opts.seedInUse ? 409 : 201, opts.seedInUse ? { title: 'in use', status: 409, code: 'RECOVERY_KEY_IN_USE' } : { kind: 'seed', enrolled: true });
      case '/v1/devices':
        if (failNextWith401) {
          failNextWith401 = false;
          return reply(401, { title: 'expired', status: 401, code: 'UNAUTHENTICATED' });
        }
        return reply(200, { devices: [] });
      case '/v1/rpc/evm/31337':
        if (body.method === 'eth_blockNumber') return reply(200, { jsonrpc: '2.0', id: body.id, result: '0x10' });
        return reply(200, { jsonrpc: '2.0', id: body.id, error: { code: -32601, message: 'method not allowed' } });
      default:
        if (init?.method === 'PUT' && url.pathname.startsWith('/v1/accounts/') && url.pathname.endsWith('/addresses')) {
          return reply(200, {
            id: 'addr-1',
            networkFamily: body.networkFamily,
            address: body.address,
          });
        }
        return reply(404, { title: 'nf', status: 404, code: 'NOT_FOUND' });
    }
  };
  return { f, calls, expire: () => (failNextWith401 = true) };
}

async function client(api: ReturnType<typeof fakeApi>, resolveAccount?: (c: ApiClient) => Promise<Session>) {
  return new ApiClient({
    baseUrl: 'http://api.test',
    clientType: 'web',
    platform: 'web',
    deviceKey: webCryptoDeviceKey(await generateDeviceKeyPair()),
    expectedOrigin: ORIGIN,
    fetch: api.f,
    ...(resolveAccount ? { resolveAccount } : {}),
  });
}

describe('ApiClient', () => {
  it('never registers implicitly: an unknown device needs an account (ADR 0025)', async () => {
    const api = fakeApi();
    await expect((await client(api)).ensureSession()).rejects.toMatchObject({ status: 401, code: 'NEEDS_ACCOUNT' });
    expect(api.calls.map((x) => x.path)).not.toContain('/v1/auth/register');
  });

  it('lets the app register a new account explicitly, with a verifiable signature', async () => {
    const api = fakeApi();
    const c = await client(api, (cl) => cl.registerAccount());
    const s = await c.ensureSession();
    expect(s.userId).toBe('u1');
    expect(api.calls.map((x) => x.path)).toEqual([
      '/v1/auth/refresh',
      '/v1/auth/challenge',
      '/v1/auth/login',
      '/v1/auth/challenge',
      '/v1/auth/register',
    ]);
    expect(api.calls.at(-1)!.body).toMatchObject({ platform: 'web' });
  });

  it('logs in a known device without registering', async () => {
    const api = fakeApi({ knownDevice: true });
    await (await client(api)).ensureSession();
    expect(api.calls.map((x) => x.path)).not.toContain('/v1/auth/register');
  });

  it('recovers the account of a phrase, signing with both keys', async () => {
    const api = fakeApi();
    const c = await client(api);
    const seen: { message: string; origin: string; deviceSpki: string }[] = [];
    const out = await c.recoverAccount({
      recoveryPublicKey: 'recovery-spki',
      signRecovery: async (ch) => {
        seen.push(ch);
        return 'recovery-sig';
      },
      revokeOtherDevices: true,
    });
    expect(out.session.userId).toBe('u-old');
    expect(out.revokedDevices).toEqual(['d0']);
    expect(c.currentSession?.userId).toBe('u-old');
    expect(seen[0]!.origin).toBe(ORIGIN);
    expect(seen[0]!.message.startsWith(`QDWallet-Recover|v1|${ORIGIN}|rch1|nonce2|`)).toBe(true);
    const req = api.calls.find((x) => x.path === '/v1/auth/recover')!;
    expect(req.body).toMatchObject({ challengeId: 'rch1', recoverySignature: 'recovery-sig', platform: 'web', revokeOtherDevices: true });
    expect(api.calls.find((x) => x.path === '/v1/auth/recover/challenge')!.body).toMatchObject({ recoveryPublicKey: 'recovery-spki' });
  });

  it('reports an unknown phrase and refuses a recover challenge for another origin', async () => {
    const sign = async () => 'recovery-sig';
    await expect((await client(fakeApi({ noAccountForPhrase: true }))).recoverAccount({ recoveryPublicKey: 'k', signRecovery: sign, revokeOtherDevices: false }))
      .rejects.toMatchObject({ status: 404, code: 'NO_ACCOUNT_FOR_PHRASE' });
    let signed = false;
    const evil = fakeApi({ originInMessage: 'https://evil.example' });
    await expect((await client(evil)).recoverAccount({ recoveryPublicKey: 'k', signRecovery: async () => ((signed = true), 'x'), revokeOtherDevices: false }))
      .rejects.toMatchObject({ code: 'BAD_CHALLENGE' });
    expect(signed).toBe(false);
    expect(evil.calls.map((x) => x.path)).not.toContain('/v1/auth/recover');
  });

  it('enrols the recovery key for the signed-in account', async () => {
    const api = fakeApi({ knownDevice: true });
    const c = await client(api);
    const asked: { origin: string; userId: string; deviceId: string; issuedAt: number }[] = [];
    await expect(c.enrolRecoveryKey(async (p) => (asked.push(p), { recoveryPublicKey: 'rk', signature: 'sg' }))).resolves.toBe('created');
    expect(asked[0]).toMatchObject({ origin: ORIGIN, userId: 'u1', deviceId: 'd1' });
    const req = api.calls.find((x) => x.path === '/v1/recovery/seed')!;
    expect(req.body).toMatchObject({ recoveryPublicKey: 'rk', signature: 'sg', issuedAt: asked[0]!.issuedAt });
    expect(req.headers['X-CSRF-Token']).toBe('csrf-1');
    const inUse = fakeApi({ knownDevice: true, seedInUse: true });
    await expect((await client(inUse)).enrolRecoveryKey(async () => ({ recoveryPublicKey: 'rk', signature: 'sg' })))
      .rejects.toMatchObject({ status: 409, code: 'RECOVERY_KEY_IN_USE' });
  });

  it('refuses to sign a challenge naming a different origin (phishing relay)', async () => {
    const api = fakeApi({ originInMessage: 'https://evil.example' });
    await expect((await client(api)).ensureSession()).rejects.toMatchObject({ code: 'BAD_CHALLENGE' });
    expect(api.calls.map((x) => x.path)).not.toContain('/v1/auth/login');
  });

  it('sends CSRF on unsafe requests and the client-type header everywhere', async () => {
    const api = fakeApi({ knownDevice: true });
    const c = await client(api);
    await c.rpc(31337, { jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] });
    const rpcCall = api.calls.find((x) => x.path === '/v1/rpc/evm/31337')!;
    expect(rpcCall.headers['X-CSRF-Token']).toBe('csrf-1');
    expect(rpcCall.headers['X-QD-Client']).toBe('web');
    await c.devices();
    expect(api.calls.at(-1)!.headers['X-CSRF-Token']).toBeUndefined();
  });

  it('re-authenticates once on 401 and retries', async () => {
    const api = fakeApi({ knownDevice: true });
    const c = await client(api);
    await c.ensureSession();
    api.expire();
    await expect(c.devices()).resolves.toEqual({ devices: [] });
  });

  it('surfaces JSON-RPC errors from the proxy', async () => {
    const api = fakeApi({ knownDevice: true });
    const req = proxyRequest(await client(api), 31337);
    await expect(req({ method: 'eth_blockNumber' })).resolves.toBe('0x10');
    await expect(req({ method: 'debug_traceTransaction' })).rejects.toBeInstanceOf(JsonRpcError);
  });

  it('builds the exact address-proof message', () => {
    expect(ApiClient.addressProofMessage('acc', '0xABC', 'user')).toBe('QDWallet-Address|v1|acc|0xabc|user');
    expect(new ApiError(404, 'NOT_FOUND').status).toBe(404);
  });

  it('sends network, addressType, and proof in the Bitcoin registration body', async () => {
    const api = fakeApi({ knownDevice: true });
    const c = await client(api);
    await c.ensureSession();

    await c.registerBtcAddress('acc-1', 'testnet4', 'tb1qexample', 'p2wpkh', '0xdeadbeef');

    const put = api.calls.find(
      (x) => x.method === 'PUT' && x.path === '/v1/accounts/acc-1/addresses',
    );
    expect(put?.body).toStrictEqual({
      networkFamily: 'bitcoin',
      network: 'testnet4',
      address: 'tb1qexample',
      addressType: 'p2wpkh',
      proof: '0xdeadbeef',
    });
  });
});

it('rejects plaintext shared Bitcoin posts and mixed encrypted/plain payloads before network access',async()=>{
  const api=fakeApi(), c=await client(api);
  for(const kind of ['proposal','enrollment','policy','partial','allocation','disclose','channel']) {
    await expect(c.postBitcoinShared('w','a','k',1,kind,'enrollment',{xpub:'secret'})).rejects.toThrow();
  }
  await expect(c.postBitcoinShared('w','a','k',1,'proposal','session',{
    v:'btc-private-1',boxes:[['a','b'],['c','d']],data:'cipher',iv:'iv',roster:'hash',signature:'sig',psbt:'secret'
  })).rejects.toThrow();
  await expect(c.postBitcoinMigrationRecord('w','a','k',1,'proposal','session',{})).rejects.toThrow();
  expect(api.calls).toHaveLength(0);
});
