import { MessageSync } from './message-sync';
import {
  nativeMigrationApprovalMessage,
  type NativeMigrationView,
  type NativeAccountMapping,
  type NativeMigrationReview,
  type NativeInventoryEntry,
} from './native-migrations';
import type {
  ActivityItem,
  ApiAccount,
  ApiAddress,
  ApiBtcBroadcastResult,
  ApiBtcFees,
  ApiBtcTransaction,
  ApiBtcUtxo,
  ApiHederaBalance,
  ApiHederaActivityItem,
  ApiHederaHistoryPage,
  ApiNetwork,
  ApiTransaction,
  RecoveryStatus,
  ApiWallet,
  BitcoinAddressType,
  BitcoinNetworkName,
  Challenge,
  ClientSecurityEventType,
  Device,
  Platform,
  PricesResponse,
  Problem,
  SecurityEvent,
  Session,
} from '@qd/shared-types';
import {
  prepareVoteMessage,
  type CreateProposalInput,
  type Proposal,
  type SharedAccount,
  type SharedWallet,
  type VoteDecision,
} from './shared-wallets';
import {
  KeygenRefusedError,
  sha256Hex,
  envelopeHashHex,
  envelopesDigestHex,
  fromB64url,
  keygenAckMessage,
  keygenDealMessage,
  keygenKeyMessage,
  toB64url,
  type KeyGeneration,
  type KeygenFailReason,
  type MyEnvelope,
} from './shared-keygen';
import { dkgAckMessage, dkgCombinedMessage, type DkgKind, type DkgMessage } from './shared-dkg';
import {
  accountKeyMessage,
  signAbortMessage,
  signRoundMessage,
  type AccountKeyInfo,
  type RelayerChainStatus,
  type GasEstimate,
  type WalletHistory,
  type GasHistory,
  type SigningAbortReason,
  type SigningSession,
} from './shared-signing';

/**
 * Device authentication key (spec §22). On web: WebCrypto P-256, non-extractable,
 * persisted as a CryptoKey in IndexedDB. Used only for API auth, never for chains.
 */
export interface DeviceKey {
  /** SPKI DER bytes. */
  publicKeySpki(): Promise<Uint8Array>;
  /** ECDSA P-256 / SHA-256 over `message`; IEEE P1363 (r||s, 64 bytes). */
  sign(message: Uint8Array): Promise<Uint8Array>;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly problem?: Problem,
  ) {
    super(problem?.detail ?? problem?.title ?? `HTTP ${status}`);
    this.name = 'ApiError';
  }
}

export interface ApiClientOptions {
  baseUrl: string;
  clientType: 'web' | 'mobile';
  platform: Platform;
  deviceKey: DeviceKey;
  /** Origin the challenge message must name (window.location.origin, or `app:qdwallet`). */
  expectedOrigin: string;
  deviceLabel?: string;
  /**
   * True when the device key was just created. Any existing session cookie then
   * belongs to a previous device, so it must not be adopted via refresh.
   */
  freshDevice?: boolean;
  /**
   * Called when this device key has no account (login answered 401/404).
   * ADR 0025: the client never registers implicitly; the app decides, e.g.
   * recover the account of the unlocked recovery phrase, and register a new
   * account only when no account uses that phrase. Without it, ensureSession
   * throws ApiError(401, 'NEEDS_ACCOUNT').
   */
  resolveAccount?: (client: ApiClient) => Promise<Session>;
  fetch?: typeof fetch;
  /** Mobile only: secure token persistence (SecureStore). */
  tokenStore?: {
    get(): Promise<{ accessToken: string; refreshToken: string } | null>;
    set(t: { accessToken: string; refreshToken: string } | null): Promise<void>;
  };
}

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

type BitcoinRelayRow = {
  id: string; from: string; kind: string; session: string;
  payload: string; signature: string; createdAt: string;
};
function privateBitcoinRow(row: BitcoinRelayRow) {
  try {
    const body = JSON.parse(new TextDecoder().decode(fromB64url(row.payload)));
    return row.kind==='channel' ? Object.keys(body).sort().join(',')==='id,kem,verify'
      : body.v==='btc-private-1' && Object.keys(body).sort().join(',')==='boxes,data,iv,roster,signature,v';
  } catch { return false; }
}

/**
 * Typed client for wallet-api. Handles device-key login/registration, cookie or
 * bearer sessions, CSRF headers and one transparent re-auth on 401.
 */
export class ApiClient {
  private sync = new MessageSync();
  private csrfToken: string | undefined;
  private session: Session | undefined;
  private authInFlight: Promise<Session> | undefined;
  private readonly f: typeof fetch;

  constructor(private readonly opts: ApiClientOptions) {
    this.f = opts.fetch ?? ((...args) => fetch(...args));
  }

  get currentSession(): Session | undefined {
    return this.session;
  }

  /** Ensures a valid session exists: refresh → login → opts.resolveAccount. */
  async ensureSession(): Promise<Session> {
    if (this.session && Date.parse(this.session.accessExpiresAt) - Date.now() > 30_000) return this.session;
    this.authInFlight ??= this.authenticate().finally(() => {
      this.authInFlight = undefined;
    });
    return this.authInFlight;
  }

  private async authenticate(): Promise<Session> {
    const skipRefresh = this.opts.freshDevice === true && !this.session;
    this.opts.freshDevice = false;
    const refreshed = skipRefresh ? null : await this.tryRefresh();
    if (refreshed) return this.adopt(refreshed);
    try {
      return this.adopt(await this.challengeAndSubmit('/v1/auth/login'));
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 404)) {
        if (!this.opts.resolveAccount) throw new ApiError(401, 'NEEDS_ACCOUNT');
        return this.adopt(await this.opts.resolveAccount(this));
      }
      throw e;
    }
  }

  /** Creates a NEW account for this device key (explicit; ADR 0025). */
  async registerAccount(): Promise<Session> {
    return this.adopt(await this.challengeAndSubmit('/v1/auth/register'));
  }

  /**
   * Adds this device to the account that owns a recovery-phrase key (ADR 0025).
   * `signRecovery` gets the server challenge and must return the recovery
   * key's signature (the vault worker checks the message before signing).
   * Throws ApiError 404 NO_ACCOUNT_FOR_PHRASE when no account uses the phrase.
   */
  async recoverAccount(params: {
    recoveryPublicKey: string;
    signRecovery: (challenge: { message: string; challengeId: string; nonce: string; origin: string; deviceSpki: string }) => Promise<string>;
    revokeOtherDevices: boolean;
  }): Promise<{ session: Session; revokedDevices: string[] }> {
    const deviceSpki = b64url(await this.opts.deviceKey.publicKeySpki());
    const ch = await this.json<Challenge>(
      'POST',
      '/v1/auth/recover/challenge',
      { devicePublicKey: deviceSpki, recoveryPublicKey: params.recoveryPublicKey },
      { auth: false },
    );
    const expectedPrefix = `QDWallet-Recover|v1|${this.opts.expectedOrigin}|${ch.challengeId}|${ch.nonce}|`;
    if (!ch.message.startsWith(expectedPrefix) || ch.message.split('|').length !== 8) throw new ApiError(400, 'BAD_CHALLENGE');
    if (Date.parse(ch.expiresAt) < Date.now()) throw new ApiError(400, 'CHALLENGE_EXPIRED');
    const deviceSignature = b64url(await this.opts.deviceKey.sign(new TextEncoder().encode(ch.message)));
    const recoverySignature = await params.signRecovery({
      message: ch.message, challengeId: ch.challengeId, nonce: ch.nonce, origin: this.opts.expectedOrigin, deviceSpki,
    });
    const res = await this.json<Session & { revokedDevices?: string[] }>(
      'POST',
      '/v1/auth/recover',
      {
        challengeId: ch.challengeId, deviceSignature, recoverySignature, platform: this.opts.platform,
        label: this.opts.deviceLabel ?? 'Web browser', revokeOtherDevices: params.revokeOtherDevices,
      },
      { auth: false },
    );
    const { revokedDevices = [], ...session } = res;
    return { session: await this.adopt(session), revokedDevices };
  }

  /**
   * Enrols the recovery-phrase key for the signed-in account. `sign` must
   * return the recovery key's signature over the enrolment message (the vault
   * worker builds it). Resolves 'created' or 'exists'; throws ApiError 409
   * RECOVERY_KEY_IN_USE when another account uses this phrase.
   */
  async enrolRecoveryKey(
    sign: (p: { origin: string; userId: string; deviceId: string; issuedAt: number }) => Promise<{ recoveryPublicKey: string; signature: string }>,
  ): Promise<'created' | 'exists'> {
    const session = await this.ensureSession();
    const issuedAt = Math.floor(Date.now() / 1000);
    const { recoveryPublicKey, signature } = await sign({ origin: this.opts.expectedOrigin, userId: session.userId, deviceId: session.deviceId, issuedAt });
    await this.ensureSession();
    const res = await this.raw('POST', '/v1/recovery/seed', JSON.stringify({ recoveryPublicKey, issuedAt, signature }), { auth: true });
    if (res.status === 201) return 'created';
    if (res.status === 200) return 'exists';
    const problem = (await res.json().catch(() => undefined)) as Problem | undefined;
    throw new ApiError(res.status, problem?.code ?? `HTTP_${res.status}`, problem);
  }

  /** The signed-in account's recovery methods. */
  recoveryStatus(): Promise<RecoveryStatus> {
    return this.json<RecoveryStatus>('GET', '/v1/recovery');
  }

  // ---------- password recovery (ADR 0025, OPAQUE) ----------

  passwordRegisterStart(username: string, registrationRequest: string): Promise<{ registrationResponse: string; serverIdentity: string }> {
    return this.json('POST', '/v1/recovery/password/register/start', { username, registrationRequest });
  }

  passwordRegisterFinish(
    username: string,
    registrationRecord: string,
    bundle: { version: number; nonce: string; ciphertext: string },
  ): Promise<{ username: string; enabled: boolean }> {
    return this.json('POST', '/v1/recovery/password/register/finish', { username, registrationRecord, bundle });
  }

  disablePasswordRecovery(): Promise<void> {
    return this.json<void>('DELETE', '/v1/recovery/password');
  }

  /** Unauthenticated: a new device has no session yet. 429 LOCKED after too many attempts. */
  passwordLoginStart(username: string, startLoginRequest: string): Promise<{ loginId: string; loginResponse: string; serverIdentity: string }> {
    return this.json('POST', '/v1/recovery/password/login/start', { username, startLoginRequest }, { auth: false });
  }

  /** 401 INVALID_CREDENTIALS for a wrong password or unknown username alike. */
  passwordLoginFinish(loginId: string, finishLoginRequest: string): Promise<{ grant: string }> {
    return this.json('POST', '/v1/recovery/password/login/finish', { loginId, finishLoginRequest }, { auth: false });
  }

  passwordBundle(grant: string): Promise<{ version: number; nonce: string; ciphertext: string }> {
    return this.json('POST', '/v1/recovery/password/bundle', { grant }, { auth: false });
  }

  // ---------- escrows and seat re-link (ADR 0025) ----------

  /** Stores this participant's phrase-encrypted share for a key generation. */
  putShareEscrow(keygenId: string, body: { walletId: string; partyIndex: number; envelope: string }): Promise<void> {
    return this.json<void>('PUT', `/v1/recovery/share-escrows/${encodeURIComponent(keygenId)}`, body);
  }

  shareEscrows(): Promise<{ escrows: { walletId: string; keygenId: string; partyIndex: number; envelope: string; updatedAt: string }[] }> {
    return this.json('GET', '/v1/recovery/share-escrows');
  }

  /** Stores a phrase-encrypted native policy. */
  putPolicyEscrow(chain: 'bitcoin' | 'hedera', policyId: string, body: { walletId?: string; envelope: string }): Promise<void> {
    return this.json<void>('PUT', `/v1/recovery/policy-escrows/${chain}/${encodeURIComponent(policyId)}`, body);
  }

  policyEscrows(): Promise<{ escrows: { chain: 'bitcoin' | 'hedera'; policyId: string; walletId?: string; envelope: string; updatedAt: string }[] }> {
    return this.json('GET', '/v1/recovery/policy-escrows');
  }

  /**
   * Moves this user's shared-wallet seats to this device. `sign` returns the
   * recovery key's signature over the re-link message (the vault worker builds it).
   */
  async relinkSeats(
    sign: (p: { origin: string; userId: string; deviceId: string; deviceSpki: string; issuedAt: number }) => Promise<string>,
  ): Promise<{ relinkedWallets: string[] }> {
    const session = await this.ensureSession();
    const issuedAt = Math.floor(Date.now() / 1000);
    const deviceSpki = b64url(await this.opts.deviceKey.publicKeySpki());
    const signature = await sign({ origin: this.opts.expectedOrigin, userId: session.userId, deviceId: session.deviceId, deviceSpki, issuedAt });
    return this.json('POST', '/v1/shared-wallets/relink', { issuedAt, signature });
  }

  private async tryRefresh(): Promise<Session | null> {
    let body: string | undefined;
    if (this.opts.clientType === 'mobile') {
      const t = await this.opts.tokenStore?.get();
      if (!t) return null;
      body = JSON.stringify({ refreshToken: t.refreshToken });
    }
    const res = await this.raw('POST', '/v1/auth/refresh', body, { auth: false });
    if (!res.ok) return null;
    return (await res.json()) as Session;
  }

  private async challengeAndSubmit(path: '/v1/auth/login' | '/v1/auth/register'): Promise<Session> {
    const spki = await this.opts.deviceKey.publicKeySpki();
    const ch = await this.json<Challenge>(
      'POST',
      '/v1/auth/challenge',
      { devicePublicKey: b64url(spki) },
      { auth: false },
    );
    this.assertChallenge(ch);
    const signature = b64url(await this.opts.deviceKey.sign(new TextEncoder().encode(ch.message)));
    const payload =
      path === '/v1/auth/register'
        ? {
            challengeId: ch.challengeId,
            signature,
            platform: this.opts.platform,
            label: this.opts.deviceLabel ?? 'Web browser',
          }
        : { challengeId: ch.challengeId, signature };
    return this.json<Session>('POST', path, payload, { auth: false });
  }

  /** Refuse to sign anything that is not a fresh auth challenge for our origin (anti-phishing). */
  private assertChallenge(ch: Challenge): void {
    const expectedPrefix = `QDWallet-Auth|v1|${this.opts.expectedOrigin}|${ch.challengeId}|${ch.nonce}|`;
    const parts = ch.message.split('|');
    if (!ch.message.startsWith(expectedPrefix) || parts.length !== 6) {
      throw new ApiError(400, 'BAD_CHALLENGE');
    }
    if (Date.parse(ch.expiresAt) < Date.now()) throw new ApiError(400, 'CHALLENGE_EXPIRED');
  }

  private async adopt(s: Session): Promise<Session> {
    this.sync = new MessageSync();
    this.session = s;
    if (s.csrfToken) this.csrfToken = s.csrfToken;
    if (this.opts.clientType === 'mobile' && s.accessToken && s.refreshToken) {
      await this.opts.tokenStore?.set({ accessToken: s.accessToken, refreshToken: s.refreshToken });
    }
    return s;
  }

  async logout(): Promise<void> {
    try {
      await this.json('POST', '/v1/auth/logout');
    } finally {
      this.sync = new MessageSync();
      this.session = undefined;
      this.csrfToken = undefined;
      await this.opts.tokenStore?.set(null);
    }
  }

  // ---------- transport ----------

  private async raw(
    method: string,
    path: string,
    body: string | undefined,
    o: { auth: boolean; headers?: Record<string, string> },
  ): Promise<Response> {
    const headers: Record<string, string> = { 'X-QD-Client': this.opts.clientType, ...o.headers };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (o.auth && UNSAFE.has(method) && this.csrfToken) headers['X-CSRF-Token'] = this.csrfToken;
    if (this.opts.clientType === 'mobile' && o.auth) {
      const t = this.session?.accessToken ?? (await this.opts.tokenStore?.get())?.accessToken;
      if (t) headers.Authorization = `Bearer ${t}`;
    }
    return this.f(`${this.opts.baseUrl}${path}`, {
      method,
      headers,
      ...(body !== undefined ? { body } : {}),
      credentials: this.opts.clientType === 'web' ? 'include' : 'omit',
      cache: 'no-store',
    });
  }

  async json<T>(
    method: string,
    path: string,
    body?: unknown,
    o: { auth?: boolean; idempotencyKey?: string } = {},
  ): Promise<T> {
    const auth = o.auth ?? true;
    if (auth) await this.ensureSession();
    const headers: Record<string, string> = o.idempotencyKey ? { 'Idempotency-Key': o.idempotencyKey } : {};
    const payload = body === undefined ? undefined : JSON.stringify(body);
    let res = await this.raw(method, path, payload, { auth, headers });
    if (res.status === 401 && auth) {
      this.sync = new MessageSync();
      this.session = undefined;
      await this.ensureSession();
      res = await this.raw(method, path, payload, { auth, headers });
    }
    if (!res.ok) {
      const problem = (await res.json().catch(() => undefined)) as Problem | undefined;
      throw new ApiError(res.status, problem?.code ?? `HTTP_${res.status}`, problem);
    }
    if (res.status === 204 || res.status === 202) return undefined as T;
    return (await res.json()) as T;
  }

  // ---------- endpoints ----------

  networks() {
    return this.json<{ networks: ApiNetwork[] }>('GET', '/v1/networks', undefined, { auth: false });
  }
  prices(ids: string[]) {
    return this.json<PricesResponse>('GET', `/v1/prices?ids=${encodeURIComponent(ids.join(','))}`, undefined, {
      auth: false,
    });
  }
  devices() {
    return this.json<{ devices: Device[] }>('GET', '/v1/devices');
  }
  renameDevice(id: string, label: string) {
    return this.json<Device>('PATCH', `/v1/devices/${id}`, { label });
  }
  revokeDevice(id: string) {
    return this.json<void>('DELETE', `/v1/devices/${id}`);
  }
  wallets() {
    return this.json<{ wallets: ApiWallet[] }>('GET', '/v1/wallets');
  }
  createWallet(label: string, idempotencyKey: string) {
    return this.json<ApiWallet>('POST', '/v1/wallets', { label }, { idempotencyKey });
  }
  createAccount(walletId: string, hdIndex: number, name: string, idempotencyKey: string) {
    return this.json<ApiAccount>('POST', `/v1/wallets/${walletId}/accounts`, { hdIndex, name }, { idempotencyKey });
  }
  updateAccount(accountId: string, patch: { name?: string; hidden?: boolean }) {
    return this.json<ApiAccount>('PATCH', `/v1/accounts/${accountId}`, patch);
  }
  registerAddress(accountId: string, address: string, proof: string) {
    return this.json<ApiAddress>('PUT', `/v1/accounts/${accountId}/addresses`, {
      networkFamily: 'evm',
      address,
      proof,
    });
  }
  activity(accountId: string, network: string, cursor?: string) {
    const q = new URLSearchParams({ network, ...(cursor ? { cursor } : {}) });
    // historyUnavailable: the server's history provider failed; items are incomplete.
    return this.json<{ items: ActivityItem[]; nextCursor?: string; historyUnavailable?: boolean }>('GET', `/v1/accounts/${accountId}/activity?${q}`);
  }
  trackTransaction(t: {
    networkId: string;
    hash: string;
    accountId: string;
    from: string;
    to: string;
    assetId: string;
    amount: string;
    nonce?: number;
  }) {
    return this.json<ApiTransaction>('POST', '/v1/transactions', t, { idempotencyKey: `${t.networkId}:${t.hash}` });
  }
  transaction(id: string) {
    return this.json<ApiTransaction>('GET', `/v1/transactions/${id}`);
  }
  securityEvents() {
    return this.json<{ events: SecurityEvent[] }>('GET', '/v1/security/events');
  }
  reportSecurityEvent(type: ClientSecurityEventType) {
    return this.json<void>('POST', '/v1/security/client-events', { type });
  }

  /** Message the address-ownership proof must sign (openapi: registerAddress). */
  static addressProofMessage(accountId: string, address: string, userId: string): string {
    return `QDWallet-Address|v1|${accountId}|${address.toLowerCase()}|${userId}`;
  }

  /** JSON-RPC over the authenticated proxy. Provider keys never reach the client. */
  async rpc(chainId: number, body: unknown): Promise<unknown> {
    return this.json<unknown>('POST', `/v1/rpc/evm/${chainId}`, body);
  }

  // ---------- Bitcoin ----------
  // wallets-api owns the Bitcoin Core connection; clients get purpose-built
  // endpoints only, never arbitrary RPC.

  btcFees(network: BitcoinNetworkName) {
    return this.json<{ fees: ApiBtcFees }>('GET', `/v1/btc/${network}/fees`);
  }
  btcUtxos(network: BitcoinNetworkName, address: string) {
    return this.json<{ utxos: ApiBtcUtxo[] }>('GET', `/v1/btc/${network}/address/${encodeURIComponent(address)}/utxos`);
  }
  btcHistory(network: BitcoinNetworkName, address: string, cursor?: string) {
    const q = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    return this.json<{ items: ActivityItem[]; nextCursor?: string }>(
      'GET',
      `/v1/btc/${network}/address/${encodeURIComponent(address)}/history${q}`,
    );
  }
  btcTransaction(network: BitcoinNetworkName, hash: string) {
    return this.json<ApiBtcTransaction>('GET', `/v1/btc/${network}/tx/${encodeURIComponent(hash)}`);
  }
  btcOutspend(network: BitcoinNetworkName, hash: string, vout: number) {
    return this.json<{ spent: false } | { spent: true; txid: string; vin: number }>(
      'GET', `/v1/btc/${network}/tx/${encodeURIComponent(hash)}/outspend/${vout}`);
  }
  btcRawTransaction(network: BitcoinNetworkName, hash: string) {
    return this.json<{ raw: string }>('GET', `/v1/btc/${network}/tx/${encodeURIComponent(hash)}/raw`);
  }
  btcAddressUsed(network: BitcoinNetworkName, address: string) {
    return this.json<{ used: boolean }>('GET', `/v1/btc/${network}/address/${encodeURIComponent(address)}/used`);
  }
  btcIdentity(network: BitcoinNetworkName) {
    return this.json<{ genesis: string }>('GET', `/v1/btc/${network}/identity`);
  }

  async bitcoinSharedMessages(walletId: string, accountId: string, session = 'enrollment') {
    const path = '/v1/shared-wallets/'+encodeURIComponent(walletId)+'/bitcoin/'+encodeURIComponent(accountId)
      +'?session='+encodeURIComponent(session);
    await this.ensureSession();
    const messages = await this.sync.read<BitcoinRelayRow>(path,url=>this.json('GET',url),privateBitcoinRow);
    return {messages};
  }

  async postBitcoinShared(
    walletId:string, accountId:string, keygenId:string, membershipVersion:number, kind:string, session:string, content:unknown,
  ) {
    // Reject accidental plaintext before device signing or any network activity.
    const body=content as Record<string,unknown>;
    const keys=Object.keys(body ?? {}).sort().join(',');
    if(kind==='channel') {
      if(session!=='enrollment' || keys!=='id,kem,verify' ||
         ![body.id,body.kem,body.verify].every(s=>typeof s==='string')) throw Error('Invalid Bitcoin public identity');
    } else if (keys!=='boxes,data,iv,roster,signature,v' || body.v!=='btc-private-1' ||
               !Array.isArray(body.boxes) || body.boxes.length<2 ||
               ![body.data,body.iv,body.roster,body.signature].every(s=>typeof s==='string') ||
               !body.boxes.every(b=>Array.isArray(b) && b.length===2 && b.every(s=>typeof s==='string'))) {
      throw Error('Encrypted Bitcoin packet required');
    }
    return this.sendBitcoinRecord(walletId,accountId,keygenId,membershipVersion,kind,session,content);
  }

  async postBitcoinMigrationRecord(
    walletId:string, accountId:string, keygenId:string, membershipVersion:number, kind:string, session:string, content:unknown,
  ) {
    if (session==='enrollment' ? kind!=='disclose' : !['approve','r1','r2','r3','partial','final'].includes(kind))
      throw Error('Invalid Bitcoin migration record');
    return this.sendBitcoinRecord(walletId,accountId,keygenId,membershipVersion,kind,session,content);
  }

  private async sendBitcoinRecord(
    walletId: string,
    accountId: string,
    keygenId: string,
    membershipVersion: number,
    kind: string,
    session: string,
    content: unknown,
  ) {
    const payload = toB64url(new TextEncoder().encode(JSON.stringify(content)));
    if (payload.length > 1_400_000) throw new Error('Bitcoin signing message exceeds the coordinator limit');
    const digest = await sha256Hex(new TextEncoder().encode(payload));
    const message = JSON.stringify([
      'QDWallet-BitcoinRelay/v1',
      walletId,
      accountId,
      keygenId,
      membershipVersion,
      kind,
      session,
      digest,
    ]);
    const signature = await this.deviceSign(message);
    return this.json(
      'POST',
      `/v1/shared-wallets/${encodeURIComponent(walletId)}/bitcoin/${encodeURIComponent(accountId)}?receipt=id`,
      { keygenId, membershipVersion, kind, session, payload, signature },
    );
  }
  hederaSharedMessages(walletId: string, accountId: string, session = 'enrollment') {
    return this.json<{
      messages: {
        id: string;
        from: string;
        kind: string;
        session: string;
        payload: string;
        signature: string;
        createdAt: string;
      }[];
    }>(
      'GET',
      `/v1/shared-wallets/${encodeURIComponent(walletId)}/hedera/${encodeURIComponent(accountId)}?session=${encodeURIComponent(session)}`,
    );
  }

  async postHederaShared(
    walletId: string,
    accountId: string,
    keygenId: string,
    membershipVersion: number,
    kind: string,
    session: string,
    content: unknown,
  ) {
    const payload = toB64url(new TextEncoder().encode(JSON.stringify(content)));
    if (payload.length > 1_400_000) throw new Error('Hedera signing message exceeds the coordinator limit');
    const digest = await sha256Hex(new TextEncoder().encode(payload));
    const message = JSON.stringify([
      'QDWallet-HederaRelay/v1',
      walletId,
      accountId,
      keygenId,
      membershipVersion,
      kind,
      session,
      digest,
    ]);
    const signature = await this.deviceSign(message);
    return this.json(
      'POST',
      `/v1/shared-wallets/${encodeURIComponent(walletId)}/hedera/${encodeURIComponent(accountId)}`,
      { keygenId, membershipVersion, kind, session, payload, signature },
    );
  }
  hederaAccountInfo<N extends 'mainnet' | 'testnet' = 'testnet'>(accountId: string, network: N = 'testnet' as N) {
    return this.json<{
      accountId: string;
      network: N;
      tinybars: string;
      balanceTimestamp: string;
      deleted: boolean;
      receiverSignatureRequired: boolean;
      key: { type: string; key: string };
    }>('GET', `/v1/hedera/${network}/account/${encodeURIComponent(accountId)}/info`);
  }
  hederaSharedHistory(accountId: string, cursor?: string) {
    return this.json<{
      items: {
        transactionId: string;
        timestamp: string;
        direction: 'in' | 'out' | 'self';
        from: string;
        to: string;
        amountTinybars: string;
        feeTinybars: string;
        hbar: string;
        status: 'confirmed' | 'failed';
      }[];
      nextCursor?: string | null;
    }>(
      'GET',
      `/v1/hedera/testnet/account/${encodeURIComponent(accountId)}/history?exact=true${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    );
  }
  hederaSharedReceipt(transactionId: string) {
    return this.json<{
      found: boolean;
      transactionId: string;
      result?: string;
      entityId?: string;
      feeTinybars?: string;
      timestamp?: string;
      intentMemo?: string;
    }>('GET', `/v1/hedera/testnet/transaction/${encodeURIComponent(transactionId)}`);
  }
  btcBroadcast(network: BitcoinNetworkName, rawHex: string) {
    return this.json<ApiBtcBroadcastResult>('POST', `/v1/btc/${network}/broadcast`, { raw: rawHex });
  }
  /**
   * Registers a public Bitcoin address against an HD account.
   *
   * `network` and `addressType` are both required: each is part of the signed
   * ownership-proof message (`QDWallet-BTC|v1|...`), so the backend cannot
   * infer them from the address alone. `networkFamily` selects the chain
   * family; `network` selects `mainnet` or `testnet4`.
   */
  registerBtcAddress(
    accountId: string,
    network: BitcoinNetworkName,
    address: string,
    addressType: BitcoinAddressType,
    proof: string,
  ) {
    return this.json<ApiAddress>('PUT', `/v1/accounts/${accountId}/addresses`, {
      networkFamily: 'bitcoin',
      network,
      address,
      addressType,
      proof,
    });
  }

  // ---------- Hedera ----------

  /** Fetches the HBAR balance for an account on the selected Hedera ledger. */
  hederaBalance(accountId: string, network: 'mainnet' | 'testnet' = 'testnet') {
    return this.json<ApiHederaBalance>('GET', `/v1/hedera/${network}/account/${encodeURIComponent(accountId)}/balance${network === 'mainnet' ? '?exact=true' : ''}`);
  }

  /** Fetches one page of CRYPTOTRANSFER history for an account on the selected Hedera ledger. */
  hederaHistory(accountId: string, cursor?: string, network: 'mainnet' | 'testnet' = 'testnet') {
    const q = `?exact=true${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    return this.json<ApiHederaHistoryPage>(
      'GET',
      `/v1/hedera/${network}/account/${encodeURIComponent(accountId)}/history${q}`,
    );
  }

  /** Registers a Hedera Account ID against an HD account. */
  registerHederaAddress(accountId: string, hederaAccountId: string, hexPubKey: string, network: 'mainnet' | 'testnet' = 'testnet') {
    return this.json<ApiAddress>('PUT', `/v1/accounts/${accountId}/addresses`, {
      networkFamily: 'hedera',
      network,
      address: hederaAccountId,
      hexPubKey,
    });
  }

  // ---------- shared wallets ----------

  nativeInventory(walletId: string) {
    return this.json<{ accounts: NativeInventoryEntry[] }>(
      'GET',
      `/v1/shared-wallets/${encodeURIComponent(walletId)}/native-inventory`,
    );
  }
  nativeMigrations(walletId: string) {
    return this.json<{ migrations: NativeMigrationView[] }>(
      'GET',
      `/v1/shared-wallets/${encodeURIComponent(walletId)}/native-migrations`,
    );
  }
  nativeMigration(id: string) {
    return this.json<NativeMigrationView>('GET', `/v1/native-migrations/${encodeURIComponent(id)}`);
  }
  createNativeMigration(sourceWalletId: string, targetWalletId: string, mappings: NativeAccountMapping[]) {
    return this.json<NativeMigrationView>(
      'POST',
      `/v1/shared-wallets/${encodeURIComponent(sourceWalletId)}/native-migrations`,
      { targetWalletId, mappings },
    );
  }
  async approveNativeMigration(view: NativeMigrationView, side: 'source' | 'target') {
    const signature = await this.deviceSign(nativeMigrationApprovalMessage(view.migration, side));
    return this.json<NativeMigrationView>(
      'POST',
      `/v1/native-migrations/${encodeURIComponent(view.migration.manifest.id)}/confirm`,
      { side, signature },
    );
  }
  registerNativeMigration(
    id: string,
    intentId: string,
    txid: string,
    sourceProposal: unknown,
    targetProposal?: unknown,
  ) {
    return this.json<NativeMigrationView>('POST', `/v1/native-migrations/${encodeURIComponent(id)}/attempts`, {
      intentId,
      txid,
      sourceProposal,
      ...(targetProposal ? { targetProposal } : {}),
    });
  }
  checkNativeMigration(id: string) {
    return this.json<NativeMigrationView>('POST', `/v1/native-migrations/${encodeURIComponent(id)}/check`);
  }
  cancelNativeMigration(id: string) {
    return this.json<NativeMigrationView>('POST', `/v1/native-migrations/${encodeURIComponent(id)}/cancel`);
  }
  reviewNativeMigration(id: string, reviews: NativeMigrationReview[]) {
    return this.json<NativeMigrationView>('POST', `/v1/native-migrations/${encodeURIComponent(id)}/review`, {
      reviews,
    });
  }
  nativeMigrationMessages(id: string, intentId: string, side: 'source' | 'target', session: string) {
    return this.json<{
      messages: {
        id: string;
        from: string;
        kind: string;
        session: string;
        payload: string;
        signature: string;
        createdAt: string;
      }[];
    }>(
      'GET',
      `/v1/native-migrations/${encodeURIComponent(id)}/messages?intentId=${encodeURIComponent(intentId)}&side=${side}&session=${encodeURIComponent(session)}`,
    );
  }

  sharedWallets() {
    return this.json<{ wallets: SharedWallet[] }>('GET', '/v1/shared-wallets');
  }
  sharedWallet(id: string) {
    return this.json<SharedWallet>('GET', `/v1/shared-wallets/${encodeURIComponent(id)}`);
  }
  createSharedWallet(name: string, displayName: string) {
    return this.json<SharedWallet>('POST', '/v1/shared-wallets', { name, displayName });
  }
  createInvitation(walletId: string, label: string) {
    return this.json<{ id: string; code: string; label: string; status: string; expiresAt: string }>(
      'POST',
      `/v1/shared-wallets/${encodeURIComponent(walletId)}/invitations`,
      { label },
    );
  }
  revokeInvitation(walletId: string, invitationId: string) {
    return this.json<void>(
      'POST',
      `/v1/shared-wallets/${encodeURIComponent(walletId)}/invitations/${encodeURIComponent(invitationId)}/revoke`,
    );
  }
  previewInvitation(code: string) {
    return this.json<{
      walletId: string;
      walletName: string;
      invitedBy: string;
      activeParticipants: number;
      expiresAt: string;
    }>('POST', '/v1/shared-wallet-invitations/preview', { code });
  }
  acceptInvitation(code: string, displayName: string) {
    return this.json<SharedWallet>('POST', '/v1/shared-wallet-invitations/accept', { code, displayName });
  }
  rejectInvitation(code: string) {
    return this.json<void>('POST', '/v1/shared-wallet-invitations/reject', { code });
  }
  revokeParticipant(walletId: string, participantId: string) {
    return this.json<{ membershipVersion: number; keyStatus: string }>(
      'POST',
      `/v1/shared-wallets/${encodeURIComponent(walletId)}/participants/${encodeURIComponent(participantId)}/revoke`,
    );
  }
  createSharedAccount(walletId: string, name: string) {
    return this.json<SharedAccount>('POST', `/v1/shared-wallets/${encodeURIComponent(walletId)}/accounts`, { name });
  }
  createProposal(walletId: string, input: CreateProposalInput) {
    return this.json<Proposal>('POST', `/v1/shared-wallets/${encodeURIComponent(walletId)}/proposals`, input);
  }
  proposals(walletId: string) {
    return this.json<{ proposals: Proposal[] }>('GET', `/v1/shared-wallets/${encodeURIComponent(walletId)}/proposals`);
  }
  proposal(id: string) {
    return this.json<Proposal>('GET', `/v1/proposals/${encodeURIComponent(id)}`);
  }

  /**
   * Approve or reject with this device's key. Re-fetches the proposal, verifies
   * its digest locally (prepareVoteMessage), and only then signs.
   */
  async voteOnProposal(proposalId: string, decision: VoteDecision): Promise<Proposal> {
    const p = await this.proposal(proposalId);
    const n = await this.json<{ nonce: string; participantId: string; expiresAt: string }>(
      'POST',
      `/v1/proposals/${encodeURIComponent(proposalId)}/vote-nonce`,
    );
    const issuedAt = Math.floor(Date.now() / 1000);
    const message = await prepareVoteMessage(p, decision, n.participantId, n.nonce, issuedAt);
    const signature = b64url(await this.opts.deviceKey.sign(new TextEncoder().encode(message)));
    return this.json<Proposal>('POST', `/v1/proposals/${encodeURIComponent(proposalId)}/votes`, {
      decision,
      nonce: n.nonce,
      issuedAt,
      digest: p.digest,
      signature,
    });
  }

  // ---------- shared-wallet key generation (trusted dealer) ----------

  private keygenPath(walletId: string, keygenId?: string, rest = ''): string {
    const base = `/v1/shared-wallets/${encodeURIComponent(walletId)}/key-generations`;
    return keygenId ? `${base}/${encodeURIComponent(keygenId)}${rest}` : base;
  }

  private async deviceSign(message: string): Promise<string> {
    return b64url(await this.opts.deviceKey.sign(new TextEncoder().encode(message)));
  }

  /** Mode "dkg" (ADR 0027) only where the server enables it; otherwise DKG_DISABLED. */
  startKeyGeneration(walletId: string, mode: 'dealer' | 'dkg' = 'dealer') {
    return mode === 'dealer'
      ? this.json<KeyGeneration>('POST', this.keygenPath(walletId))
      : this.json<KeyGeneration>('POST', this.keygenPath(walletId), { mode });
  }

  // ---------- distributed key generation (ADR 0027) ----------

  async dkgMessages(walletId: string, keygenId: string, kind: DkgKind): Promise<DkgMessage[]> {
    const path = this.keygenPath(walletId,keygenId,`/dkg/${kind}`);
    // Never retain the ceremony's per-recipient envelopes beyond their request.
    if (kind==='envelope') return (await this.json<{messages:DkgMessage[]}>('GET',path)).messages;
    await this.ensureSession();
    return this.sync.read<DkgMessage>(path,url=>this.json('GET',url),row=>row.kind===kind);
  }

  dkgSubmit(walletId: string, keygenId: string, m: { kind: DkgKind; to?: number; setIndex?: number; payload: Uint8Array; signature?: string }) {
    return this.json<KeyGeneration>('POST', this.keygenPath(walletId, keygenId, '/dkg'), {
      kind: m.kind, to: m.to ?? 0, setIndex: m.setIndex ?? 0, payload: toB64url(m.payload), signature: m.signature ?? '',
    });
  }

  /** Publishes this device's result, signed with the device key over the envelopes it combined. */
  async dkgSubmitCombined(walletId: string, kg: KeyGeneration, fingerprint: string, trialPublicKey: Uint8Array, incomingDigest: string) {
    if (!kg.me) throw new KeygenRefusedError('This participant is not part of the key generation');
    if (!/^[0-9a-f]{64}$/.test(fingerprint)) throw new KeygenRefusedError('Malformed fingerprint');
    const fp = Uint8Array.from(fingerprint.match(/../g)!, (h) => parseInt(h, 16));
    const payload = new Uint8Array(32 + trialPublicKey.length);
    payload.set(fp);
    payload.set(trialPublicKey, 32);
    const message = await dkgCombinedMessage(kg, walletId, kg.me, fingerprint, trialPublicKey, incomingDigest);
    return this.dkgSubmit(walletId, kg.id, { kind: 'combined', payload, signature: await this.deviceSign(message) });
  }

  /** The usual acknowledgement, over the digest of the envelopes this device combined. */
  async acknowledgeDkgShare(walletId: string, kg: KeyGeneration, fingerprint: string, incomingDigest: string) {
    if (!kg.me) throw new KeygenRefusedError('This participant is not part of the key generation');
    if (kg.fingerprint !== fingerprint) throw new KeygenRefusedError('Fingerprint does not match the key generation');
    return this.json<KeyGeneration>('POST', this.keygenPath(walletId, kg.id, '/acknowledge'), {
      fingerprint,
      signature: await this.deviceSign(dkgAckMessage(walletId, kg, fingerprint, incomingDigest)),
    });
  }
  currentKeyGeneration(walletId: string) {
    return this.json<KeyGeneration>('GET', `${this.keygenPath(walletId)}/current`);
  }

  /** Registers this device's X-Wing public key for its party slot, signed with the device key. */
  async registerEncryptionKey(walletId: string, kg: KeyGeneration, publicKey: Uint8Array) {
    if (!kg.me) throw new KeygenRefusedError('This participant is not part of the key generation');
    const message = await keygenKeyMessage(walletId, kg, kg.me.participantId, kg.me.partyIndex, publicKey);
    return this.json<KeyGeneration>('POST', this.keygenPath(walletId, kg.id, '/encryption-key'), {
      publicKey: toB64url(publicKey),
      signature: await this.deviceSign(message),
    });
  }

  /**
   * Dealer: uploads every envelope (one request each, so each stays under the
   * body limit), then commits them with a device signature over the hashes it
   * computed itself.
   */
  async uploadDeal(
    walletId: string,
    kg: KeyGeneration,
    fingerprint: string,
    envelopes: { participantId: string; partyIndex: number; enc: Uint8Array; ct: Uint8Array }[],
  ) {
    const hashed = [];
    for (const e of envelopes) {
      await this.json<void>(
        'PUT',
        this.keygenPath(walletId, kg.id, `/envelopes/${encodeURIComponent(e.participantId)}`),
        {
          fingerprint,
          enc: toB64url(e.enc),
          ct: toB64url(e.ct),
        },
      );
      hashed.push({
        partyIndex: e.partyIndex,
        participantId: e.participantId,
        hashHex: await envelopeHashHex(e.enc, e.ct),
      });
    }
    const message = keygenDealMessage(walletId, kg, fingerprint, await envelopesDigestHex(hashed));
    return this.json<KeyGeneration>('POST', this.keygenPath(walletId, kg.id, '/commit'), {
      fingerprint,
      signature: await this.deviceSign(message),
    });
  }

  myKeygenEnvelope(walletId: string, keygenId: string) {
    return this.json<MyEnvelope>('GET', this.keygenPath(walletId, keygenId, '/envelope'));
  }

  /**
   * Call only after the key worker decrypted, verified and stored the share.
   * The envelope hash is recomputed locally rather than taken from the server.
   */
  async acknowledgeShare(walletId: string, envelope: MyEnvelope) {
    const hash = await envelopeHashHex(fromB64url(envelope.enc), fromB64url(envelope.ct));
    if (hash !== envelope.envelopeHash) throw new KeygenRefusedError('Envelope hash mismatch');
    return this.json<KeyGeneration>('POST', this.keygenPath(walletId, envelope.keygenId, '/acknowledge'), {
      fingerprint: envelope.fingerprint,
      signature: await this.deviceSign(keygenAckMessage(envelope, hash)),
    });
  }

  failKeyGeneration(walletId: string, keygenId: string, reason: KeygenFailReason) {
    return this.json<KeyGeneration>('POST', this.keygenPath(walletId, keygenId, '/fail'), { reason });
  }

  // ---- networked Threshold Raccoon signing --------------------------------

  /** Registers (or attests) pk_j computed by this device's key worker. */
  async registerAccountKey(
    walletId: string,
    account: { id: string; derivationIndex: number },
    keygenId: string,
    publicKey: Uint8Array,
    publicKeyHash: string,
    address: string,
  ) {
    const message = accountKeyMessage(walletId, account.id, account.derivationIndex, keygenId, publicKeyHash, address);
    return this.json<AccountKeyInfo>(
      'POST',
      `/v1/shared-wallets/${encodeURIComponent(walletId)}/accounts/${encodeURIComponent(account.id)}/key`,
      {
        publicKey: toB64url(publicKey),
        signature: await this.deviceSign(message),
      },
    );
  }

  accountKey(walletId: string, accountId: string) {
    return this.json<AccountKeyInfo>(
      'GET',
      `/v1/shared-wallets/${encodeURIComponent(walletId)}/accounts/${encodeURIComponent(accountId)}/key`,
    );
  }

  /** Opens the proposal's signing session (or returns the open one). Selected signers only. */
  startSigning(proposalId: string) {
    return this.json<SigningSession>('POST', `/v1/proposals/${encodeURIComponent(proposalId)}/signing-sessions`, {});
  }

  signingSession(sessionId: string, allPayloads = false) {
    return this.json<SigningSession>(
      'GET',
      `/v1/signing-sessions/${encodeURIComponent(sessionId)}${allPayloads ? '?payloads=all' : ''}`,
    );
  }

  /** Relays this signer's round message, device-signed over the transcript it computed itself. */
  async submitRound(
    session: SigningSession,
    participantId: string,
    partyIndex: number,
    round: number,
    payload: Uint8Array,
    transcript: string,
  ) {
    const message = await signRoundMessage(session.id, round, partyIndex, participantId, transcript, payload);
    return this.json<SigningSession>('POST', `/v1/signing-sessions/${encodeURIComponent(session.id)}/rounds/${round}`, {
      payload: toB64url(payload),
      transcriptHash: transcript,
      signature: await this.deviceSign(message),
    });
  }

  async abortSigning(session: SigningSession, participantId: string, reason: SigningAbortReason) {
    return this.json<SigningSession>('POST', `/v1/signing-sessions/${encodeURIComponent(session.id)}/abort`, {
      reason,
      signature: await this.deviceSign(signAbortMessage(session.id, participantId, reason)),
    });
  }

  /** Relayer diagnostics per chain: RPC, relayer address and balance, contracts. Public, no key material. */
  async relayerStatus(opts: { refresh?: boolean } = {}) {
    return this.json<{ chains: RelayerChainStatus[] }>(
      'GET',
      `/v1/relayers${opts.refresh ? '?refresh=1' : ''}`,
      undefined,
      { auth: false },
    );
  }

  /** Gas needed to execute a proposal now, both balances and whether it can proceed (members only; read-only). */
  async gasEstimate(proposalId: string) {
    return this.json<GasEstimate>('GET', `/v1/proposals/${encodeURIComponent(proposalId)}/gas-estimate`);
  }

  /** A shared wallet's own transaction history on one chain, from the chain index (members only). */
  async sharedWalletHistory(walletId: string, chainId: number) {
    return this.json<WalletHistory>(
      'GET',
      `/v1/shared-wallets/${encodeURIComponent(walletId)}/history?chainId=${chainId}`,
    );
  }

  /** Gas service account history on one chain: recharges and gas payments, from chain receipts. */
  async gasHistory(chainId: number, limit = 200) {
    return this.json<GasHistory>('GET', `/v1/gas-service/${chainId}/history?limit=${limit}`);
  }
}
