/// <reference lib="webworker" />
import { validatePersonalHederaPayload } from '@qd/hedera';
import { signIndividualHts } from './hts-worker';
import { consolidateShares } from './vault-storage';
import { localRemovalSafety, removalBlockers } from './removal-safety';

/**
 * KeyWorker (spec §7.2). The only place in the web app where the recovery phrase
 * and derived keys exist in plaintext. The UI thread talks to it via messages and
 * receives addresses, confirmation tokens and signatures — never keys.
 */
import {
  QdShareStore,
  ShareProvisioningError,
  assertBackupIsFor,
  decryptShareBackup,
  encryptShareBackup,
  parseShareBackup,
  dealShares,
  fromBase64Url,
  bitcoinChannelRoot,
  generateRecipientKeyPair,
  openShareEnvelope,
  toBase64Url,
  wipe,
  HDKeyring,
  HDSigner,
  ConfirmationRegistry,
  SignerError,
  VaultError,
  assertStrongPassword,
  btcDerivationPath,
  btcOwnershipProof,
  decryptVault,
  encryptVault,
  generateMnemonic,
  isEncryptedVault,
  normalizeMnemonic,
  toHex,
  validateMnemonic,
  type EncryptedVault,
  type VaultContents,
  decryptShareEscrow,
  decryptPolicyEscrow,
  encryptPolicyEscrow,
  parsePolicyEscrow,
  deriveRecoveryKey,
  derivePolicyEscrowKey,
  deriveShareEscrowKey,
  enrolMessage,
  encryptShareEscrow,
  isExpectedRecoverMessage,
  mnemonicToSeedBytes,
  parseShareEscrow,
  seatRelinkMessage,
  signRecovery,
  isRecoveryPasswordStrong,
  openRecoveryBundle,
  sealRecoveryBundle,
  type RecoveryKey,
  DKG_TRIAL_DERIVATION_INDEX,
  dkgCombined,
  dkgCommitmentR,
  dkgRound1,
  dkgRound2,
  dkgRound3,
  dkgRound4Combine,
  dkgRound4Reveal,
  dkgShare,
  dkgTrialMessage,
  dkgTrialSid,
} from '@qd/wallet-core';
import { BitcoinSigner, extractSignedTx, psbtOutpoints } from '@qd/bitcoin';
import { Transaction, PrivateKey } from '@hashgraph/sdk';
import {
  QdParty,
  SigningError,
  decodeKeyShare,
  decodeRound1,
  decodeRound2,
  decodeSignature,
  encodePublicKey,
  encodeRound1,
  encodeRound2,
  encodeRound3,
  encodeKeyShare,
  type KeyShare,
  publicKeyHash,
  verify as raccoonVerify,
} from '@qd/qd-crypto';
import { openKv } from './idb';
import {createHederaWorker} from './hedera-worker';
import {createBitcoinWorker} from './bitcoin-worker';
import { BITCOIN_SCAN_LIMIT, ledgerState, recordDiscovery, reserveBitcoin, type BitcoinLedger } from './bitcoin-ledger';
import type { VaultOps, VaultOp, VaultRequestMsg, VaultResponseMsg, VaultStatus } from './vault-protocol';

declare const self: DedicatedWorkerGlobalScope;

const kv = openKv('qd-vault');
const btcKv = openKv('qd-bitcoin');
function bitcoinLedgerKey(account: number, network: string, addressType: string): string {
  return `v1|${requireUnlocked().keyring.evmAddress(0)}|${network}|${addressType}|${account}`;
}
/**
 * This device's own shared-wallet key shares and per-ceremony receiving keys,
 * AES-256-GCM under an Argon2id key from the wallet password with a separate
 * salt. Never holds another participant's share.
 */
const sharesKv = openKv('qd-shares');
const shareStore = new QdShareStore(kv);
let storageReady = false;
let sessionSalt: string | undefined;
const MAX_FREE_ATTEMPTS = 5;
/** Session ids this device has ever started round 1 for (public values; reuse would cancel the PRF masks). */
const USED_SIDS_KEY = 'qdUsedSids';
async function burnRaccoonSid(sid: string): Promise<void> {
  await sharesKv.update<string[]>(USED_SIDS_KEY, (previous) => {
    const used = previous ?? [];
    if (used.includes(sid)) throw new OpError('PROTOCOL_ABORT', 'Signing session identifier has already been used');
    if (used.length >= 100000) throw new OpError('PROTOCOL_ABORT', 'Signing session storage limit reached');
    return [...used, sid];
  });
}
/**
 * In-flight signing parties, in worker memory only (round state r_j must
 * never be persisted or reused). A reload loses them: the session then fails
 * with signer_state_lost and is retried with a new sid.
 */
const signingParties = new Map<string, { party: QdParty; sid: Uint8Array; act: number[]; walletId: string }>();
/** DKG trial-signing parties (R5), in worker memory only, by `${keygenId}/${setIndex}`. */
const dkgTrialParties = new Map<string, QdParty>();
const ADDRESS_PROOF_RE = /^QDWallet-Address\|v1\|[0-9a-f-]{36}\|(0x[0-9a-f]{40})\|[0-9a-f-]{36}$/;
const BTC_PROOF_RE =
  /^QDWallet-BTC\|v1\|[0-9a-f-]{36}\|(mainnet|testnet4)\|([a-z0-9]+)\|[0-9a-f-]{36}$/;

let keyring: HDKeyring | null = null;
/** One registry per unlock, shared by the EVM and Bitcoin signers. */
let confirmations: ConfirmationRegistry | null = null;
let hdSigner: HDSigner | null = null;
let btcSigner: BitcoinSigner | null = null;
let backedUp = false;
/** Kept only between creation and completed backup verification. */
let pendingBackupPhrase: string | null = null;
/**
 * Phrase-derived recovery material (ADR 0025), derived at unlock because the
 * keyring wipes the seed; wiped on lock like the keyring.
 */
let recovery: { key: RecoveryKey; shareEscrowKey: Uint8Array; policyEscrowKey: Uint8Array; bitcoinRoot: Uint8Array } | null = null;
/** In-progress OPAQUE runs (ADR 0025 path B). Short-lived; cleared on use and on lock. */
let pwEnrol: { state: string; password: string; mnemonic: string } | null = null;
let pwLogin: { state: string; password: string; exportKey?: Uint8Array } | null = null;
let passwordTimer: ReturnType<typeof setTimeout> | undefined;
function clearPasswordRuns() {
  clearTimeout(passwordTimer);
  if (pwLogin?.exportKey) wipe(pwLogin.exportKey);
  pwLogin = null;
  pwEnrol = null;
}
const PW_KSF = 'memory-constrained' as const;
async function opaqueClient() {
  const m = await import('@serenity-kit/opaque');
  await m.ready;
  return m.client;
}
let autoLockMs = 15 * 60_000;
let autoLockTimer: ReturnType<typeof setTimeout> | undefined;

class OpError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function loadVault(): Promise<EncryptedVault | undefined> {
  const v = await kv.get<unknown>('vault');
  if (v === undefined) {
    if (await shareStore.exists()) throw new OpError('STORAGE_ERROR', 'Encrypted shares remain. Recover the original vault first.');
    return undefined;
  }
  if (!isEncryptedVault(v)) throw new OpError('STORAGE_ERROR', 'Wallet data requires recovery');
  return v;
}

async function lockedUntil(): Promise<number> {
  const failures = (await kv.get<number>('unlockFailures')) ?? 0;
  const last = (await kv.get<number>('lastFailureAt')) ?? 0;
  if (failures < MAX_FREE_ATTEMPTS) return 0;
  const delay = Math.min(5 * 60_000, 1000 * 2 ** (failures - MAX_FREE_ATTEMPTS));
  return last + delay;
}

/** Unlock the share store too, but only if one exists (avoids a second Argon2id run otherwise). */
async function unlockSharesIfPresent(password: string): Promise<void> {
  try {
    if (await shareStore.exists()) await shareStore.unlock(password);
  } catch {
    // Never block the wallet itself; QD operations will ask to unlock the share store.
  }
}

async function adopt(contents: VaultContents): Promise<string> {
  lock();
  keyring = await HDKeyring.fromMnemonic(contents.mnemonic);
  const seed = await mnemonicToSeedBytes(contents.mnemonic);
  try {
    recovery = { key: deriveRecoveryKey(seed), shareEscrowKey: deriveShareEscrowKey(seed), bitcoinRoot: bitcoinChannelRoot(seed), policyEscrowKey: derivePolicyEscrowKey(seed) };
  } finally {
    wipe(seed);
  }
  confirmations = new ConfirmationRegistry();
  hdSigner = new HDSigner(keyring, confirmations);
  btcSigner = new BitcoinSigner(keyring, confirmations);
  backedUp = contents.backedUp || (await kv.get<boolean>('backedUp')) === true;
  pendingBackupPhrase = backedUp ? null : contents.mnemonic;
  sessionSalt = (await loadVault())?.kdf.salt;
  touch();
  return keyring.evmAddress(0);
}

function lock(): void {
  sessionSalt = undefined;
  clearPasswordRuns();
  hederaWorker.lock();
  keyring?.lock();
  if (recovery) wipe(recovery.key.secret, recovery.shareEscrowKey, recovery.policyEscrowKey, recovery.bitcoinRoot);
  recovery = null;
  pwEnrol = null;
  confirmations?.revokeAll();
  shareStore.lock();
  signingParties.clear(); // in-flight parties hold decoded share material
  bitcoinWorker.lock();
  keyring = null;
  confirmations = null;
  hdSigner = null;
  btcSigner = null;
  pendingBackupPhrase = null;
  clearTimeout(autoLockTimer);
}

function touch(): void {
  clearTimeout(autoLockTimer);
  if (keyring) {
    autoLockTimer = setTimeout(() => {
      lock();
      post({ event: 'locked' });
    }, autoLockMs);
  }
}

function requireRecovery(): NonNullable<typeof recovery> {
  requireUnlocked();
  if (!recovery) throw new OpError('LOCKED', 'Wallet is locked');
  return recovery;
}

async function dkgStateOf(keygenId: string): Promise<Uint8Array> {
  const s = await shareStore.dkgState(keygenId);
  if (!s) throw new OpError('NO_DKG_STATE', 'This device has no state for this key generation; it cannot continue it');
  return s;
}

function requireShareStore(): void {
  if (!shareStore.unlocked) throw new OpError('SHARE_STORE_LOCKED', 'Enter your password to unlock key-share storage');
}

function requireUnlocked(): {
  keyring: HDKeyring;
  confirmations: ConfirmationRegistry;
  hdSigner: HDSigner;
  btcSigner: BitcoinSigner;
} {
  if (!keyring || !confirmations || !hdSigner || !btcSigner) {
    throw new OpError('LOCKED', 'Wallet is locked');
  }
  return { keyring, confirmations, hdSigner, btcSigner };
}

/** Serializes password checks so parallel attempts cannot bypass the failure counter. */
let passwordQueue: Promise<unknown> = Promise.resolve();
function verifyAgainstVault(password: string): Promise<VaultContents> {
  const run = passwordQueue.then(() => verifyAgainstVaultUnqueued(password));
  passwordQueue = run.catch(() => undefined);
  return run;
}

async function verifyAgainstVaultUnqueued(password: string): Promise<VaultContents> {
  const vault = await loadVault();
  if (!vault) throw new OpError('NO_VAULT', 'No wallet on this device');
  const until = await lockedUntil();
  if (Date.now() < until) throw new OpError('TOO_MANY_ATTEMPTS', `Try again in ${Math.ceil((until - Date.now()) / 1000)}s`);
  try {
    const contents = await decryptVault(vault, password);
    await kv.set('unlockFailures', 0);
    return contents;
  } catch (e) {
    if (e instanceof VaultError && e.code === 'WRONG_PASSWORD') {
      await kv.set('unlockFailures', ((await kv.get<number>('unlockFailures')) ?? 0) + 1);
      await kv.set('lastFailureAt', Date.now());
      throw new OpError('WRONG_PASSWORD', 'Incorrect password');
    }
    throw e;
  }
}

const hederaWorker=createHederaWorker({unlocked:requireUnlocked,store:shareStore,requireShares:requireShareStore,burn:burnRaccoonSid,touch,
 usedSids:async()=>await sharesKv.get<string[]>(USED_SIDS_KEY)??[],
 mergeSids:async sids=>{await sharesKv.update<string[]>(USED_SIDS_KEY,previous=>{const merged=[...new Set([...(previous??[]),...sids])];if(merged.length>100000)throw new Error('Signing session history capacity reached');return merged;});}
});

const bitcoinWorker = createBitcoinWorker({unlocked:requireUnlocked,store:shareStore,requireShares:requireShareStore,burn:burnRaccoonSid,touch,
 channelKey:()=>requireRecovery().bitcoinRoot,
 policyKey:()=>requireRecovery().policyEscrowKey,
 usedSids:async()=>await sharesKv.get<string[]>(USED_SIDS_KEY)??[],
 mergeSids:async sids=>{await sharesKv.update<string[]>(USED_SIDS_KEY,previous=>{const merged=[...new Set([...(previous??[]),...sids])];if(merged.length>100000)throw new Error('Signing session history capacity reached');return merged;});}
});

const handlers: { [K in VaultOp]: (args: VaultOps[K]['req']) => Promise<VaultOps[K]['res']> } = {
  ...hederaWorker.handlers,
  ...bitcoinWorker.handlers,
  async status(): Promise<VaultStatus> {
    const vault = await loadVault();
    return { hasVault: !!vault, unlocked: !!keyring, backedUp, lockedUntil: await lockedUntil() };
  },

  async create({ password, words }) {
    if (await loadVault()) throw new OpError('VAULT_EXISTS', 'A wallet already exists on this device');
    try {
      assertStrongPassword(password);
    } catch (e) {
      if (e instanceof VaultError && e.code === 'WEAK_PASSWORD') throw new OpError('WEAK_PASSWORD', e.message);
      throw e;
    }
    const contents: VaultContents = {
      mnemonic: generateMnemonic(words === 24 ? 256 : 128),
      createdAt: new Date().toISOString(),
      backedUp: false,
    };
    await kv.set('vault', await encryptVault(contents, password));
    return { address: await adopt(contents) };
  },

  async import({ mnemonic, password }) {
    // Never silently replace a wallet: the user must remove it first (audit finding 10).
    if (await loadVault()) throw new OpError('VAULT_EXISTS', 'A wallet already exists on this device');
    try {
      assertStrongPassword(password);
    } catch (e) {
      if (e instanceof VaultError && e.code === 'WEAK_PASSWORD') throw new OpError('WEAK_PASSWORD', e.message);
      throw e;
    }
    const v = validateMnemonic(mnemonic);
    if (!v.ok) throw new OpError('INVALID_PHRASE', 'Invalid recovery phrase');
    // An imported phrase already exists elsewhere, so it counts as backed up.
    const contents: VaultContents = {
      mnemonic: normalizeMnemonic(mnemonic),
      createdAt: new Date().toISOString(),
      backedUp: true,
    };
    await kv.set('vault', await encryptVault(contents, password));
    await kv.set('unlockFailures', 0);
    return { address: await adopt(contents) };
  },

  async unlock({ password }) {
    await adopt(await verifyAgainstVault(password));
    await unlockSharesIfPresent(password);
    return { ok: true as const };
  },

  async lock() {
    lock();
  },

  async addresses({ indexes }) {
    const { keyring } = requireUnlocked();
    touch();
    return indexes.map((i) => keyring.evmAddress(i));
  },

  async btcAddress({ index, network, addressType }) {
    const { keyring } = requireUnlocked();
    touch();
    return {
      address: keyring.btcAddress(index, addressType, network),
      path: btcDerivationPath(index, addressType, network),
    };
  },

  async btcChangeAddresses({ account, start, count, network, addressType }) {
    const { keyring } = requireUnlocked();
    if (
      !Number.isInteger(start) ||
      start < 0 ||
      !Number.isInteger(count) ||
      count < 1 ||
      count > 20 ||
      start + count > BITCOIN_SCAN_LIMIT
    ) {
      throw new Error('Invalid discovery range');
    }
    touch();
    return Array.from({ length: count }, (_, i) => ({
      address: keyring.btcChangeAddress(account, start + i, addressType, network),
      changeIndex: start + i,
    }));
  },

  async btcChangeDescriptor({ account, network, addressType }) {
    const { keyring } = requireUnlocked();
    touch();
    return keyring.btcChangeDescriptor(account, addressType, network);
  },

  async btcChangePlan({ account, network, addressType, highestUsed, root }) {
    const { keyring } = requireUnlocked();
    if (highestUsed !== undefined && root !== keyring.btcAddress(account, addressType, network))
      throw Error('Bitcoin wallet changed during discovery');
    const key = bitcoinLedgerKey(account, network, addressType);
    const state =
      highestUsed === undefined
        ? ledgerState(await btcKv.get<BitcoinLedger>(key))
        : await btcKv.update<BitcoinLedger>(key, (value) => recordDiscovery(value, highestUsed));
    touch();
    return {
      address: keyring.btcChangeAddress(account, state.next, addressType, network),
      index: state.next,
      unavailable: Object.keys(state.reservations),
      pending: Object.values(state.signed),
    };
  },

  /**
   * The account-level public descriptor for Bitcoin address derivation.
   * Public material only, but it reveals every address of this wallet on
   * that network, so it is only sent to our own backend.
   */
  async btcDescriptor({ network, addressType }) {
    const { keyring } = requireUnlocked();
    touch();
    const { descriptor, xpub, fingerprint } = keyring.btcDescriptor(addressType, network);
    return { descriptor, xpub, fingerprint };
  },

  async getBackupPhrase() {
    requireUnlocked();
    if (!pendingBackupPhrase) throw new OpError('ALREADY_BACKED_UP', 'Use “Reveal recovery phrase” in Security');
    return pendingBackupPhrase;
  },

  async markBackedUp() {
    requireUnlocked();
    const vault = await loadVault();
    if (!vault || !pendingBackupPhrase) return;
    // Re-encrypting needs the password; instead store a separate non-secret flag.
    await kv.set('backedUp', true);
    backedUp = true;
    pendingBackupPhrase = null;
  },

  async revealPhrase({ password }) {
    const contents = await verifyAgainstVault(password);
    touch();
    return contents.mnemonic;
  },

  async verifyPassword({ password }) {
    try {
      await verifyAgainstVault(password);
      return true;
    } catch (e) {
      if (e instanceof OpError && e.code === 'WRONG_PASSWORD') return false;
      throw e;
    }
  },

  async changePassword({ oldPassword, newPassword }) {
    requireUnlocked();
    const contents = await verifyAgainstVault(oldPassword);
    try {
      assertStrongPassword(newPassword);
    } catch (e) {
      if (e instanceof VaultError && e.code === 'WEAK_PASSWORD') throw new OpError('WEAK_PASSWORD', e.message);
      throw e;
    }
    const next = await encryptVault(contents, newPassword);
    requireUnlocked();
    if (await shareStore.exists()) {
      await shareStore.unlock(oldPassword);
      await shareStore.rekey(newPassword, (key, encrypted) => {
        requireUnlocked();
        return kv.atomicSet([['vault', next], [key, encrypted]]);
      });
    } else {
      requireUnlocked();
      await kv.atomicSet([['vault', next]]);
    }
    sessionSalt = next.kdf.salt;
    confirmations?.revokeAll();
    signingParties.clear();
    hederaWorker.lock();
    bitcoinWorker.lock();
    clearPasswordRuns();
  },

  async issueConfirmation({ payload }) {
    const { confirmations } = requireUnlocked();
    touch();
    return confirmations.issue(payload);
  },

  async sign(request) {
    const { keyring, confirmations, hdSigner, btcSigner } = requireUnlocked();
    touch();

    if (request.payload.kind === 'hedera-hts') {
      const { payload, confirmation, account } = request;
      return signIndividualHts(requireUnlocked, payload, confirmation, account.hdIndex);
    }
    if (request.payload.kind === 'hedera-transfer') {
      validatePersonalHederaPayload(request.payload);
      const { payload, confirmation, account } = request;
      // Security guards
      const ACCOUNT_RE = /^\d+\.\d+\.\d+$/;
      if (!ACCOUNT_RE.test(payload.fromAccountId)) {
        throw new OpError('INVALID_PAYLOAD', 'Invalid fromAccountId');
      }
      if (payload.fromAccountId === payload.toAccountId) {
        throw new OpError('INVALID_PAYLOAD', 'fromAccountId and toAccountId must differ');
      }
      if (!/^\d+$/.test(payload.amountTinybars) || BigInt(payload.amountTinybars) <= 0n) {
        throw new OpError('INVALID_PAYLOAD', 'amountTinybars must be a positive integer string');
      }
      // Consume the confirmation token — binds signed bytes to what the user reviewed.
      confirmations.consume(confirmation, payload);
      // Reconstruct the unsigned transaction from base64 bytes.
      const txBytes = Uint8Array.from(Buffer.from(payload.transactionBytes, 'base64'));
      const tx = Transaction.fromBytes(txBytes);
      // Sign inside a scoped callback so the private key is wiped after use.
      keyring.withHederaPrivateKey(account.hdIndex, (pk) => {
        const hederaKey = PrivateKey.fromBytesECDSA(pk);
        hederaKey.signTransaction(tx);
      });
      const signedBytes = Buffer.from(tx.toBytes()).toString('base64');
      return { kind: 'hedera-transfer' as const, signerKind: 'hd' as const, signedBytes };
    }

    if (request.payload.kind === 'hedera-account-create')
      throw new OpError('INVALID_PAYLOAD', 'Fund the wallet’s Hedera receive alias to create its account');

    if (request.payload.kind !== 'btc-psbt') return hdSigner.sign(request);
    btcSigner.validate(request);
    const payload = request.payload;
    const review = payload.review!;
    const key = bitcoinLedgerKey(request.account.hdIndex, payload.network, payload.addressType);
    const points = psbtOutpoints(payload.psbt);
    const signingSession = btcSigner;
    let signed: ReturnType<BitcoinSigner['sign']> | undefined;
    // Synchronous signing and metadata commit occur in the same serialized IDB
    // transaction. No signature leaves the worker unless persistence succeeds.
    await btcKv.update<BitcoinLedger>(key, (value) => {
      if (requireUnlocked().btcSigner !== signingSession) throw Error('Bitcoin signing session changed');
      const state = reserveBitcoin(value, request.confirmation.id, points, review.changeIndex);
      signed = signingSession.sign(request);
      if (signed.kind !== 'btc-psbt') throw new Error('Unexpected Bitcoin signature');
      const raw = extractSignedTx(signed.psbt);
      return {
        ...state,
        signed: {
          ...state.signed,
          [raw.txid]: { txid: raw.txid, raw: raw.rawHex, createdAt: Date.now() },
        },
      };
    });
    if (!signed) throw new Error('Bitcoin signature was not persisted');
    return signed;
  },

  /**
   * Signs ONLY the fixed-format backend address-ownership message, for this
   * account's own address. Arbitrary messages go through `sign` + confirmation.
   */
  async signAddressProof({ index, message }) {
    const { keyring, hdSigner } = requireUnlocked();
    const m = ADDRESS_PROOF_RE.exec(message);
    const address = keyring.evmAddress(index);
    if (!m || m[1] !== address.toLowerCase()) throw new OpError('INVALID_PROOF_MESSAGE', 'Refusing to sign');
    const payload = {
      kind: 'evm-personal-message' as const,
      from: address,
      message: toHex(new TextEncoder().encode(message)),
    };
    const res = await hdSigner.sign({
      account: { id: `proof-${index}`, hdIndex: index },
      payload,
      confirmation: hdSigner.confirmations.issue(payload),
    });
    if (res.kind !== 'evm-personal') throw new OpError('SIGNING_FAILED', 'Unexpected signature');
    return res.signature;
  },

  /**
   * Fixed-format Bitcoin ownership proof. The message names the account, the
   * network and the address, and the worker independently re-derives the
   * address, so it can never sign for an address it does not control.
   */
  async signBtcAddressProof({ index, network, addressType, message }) {
    const { keyring } = requireUnlocked();
    touch();
    const address = keyring.btcAddress(index, addressType, network);
    const m = BTC_PROOF_RE.exec(message);
    if (!m || m[1] !== network || m[2] !== address) {
      throw new OpError('INVALID_PROOF_MESSAGE', 'Refusing to sign');
    }
    const proof = keyring.withBtcPrivateKey(index, addressType, network, (privateKey) =>
      btcOwnershipProof(privateKey, message),
    );
    return { proof };
  },

  async hederaPublicKey({ index }) {
    const { keyring } = requireUnlocked();
    touch();
    return { publicKey: keyring.hederaPublicKey(index) };
  },

  async setAutoLock({ minutes }) {
    autoLockMs = Math.max(1, Math.min(60, minutes)) * 60_000;
    touch();
  },

  async removalStatus() {
    return localRemovalSafety();
  },

  async wipe() {
    if (removalBlockers(await localRemovalSafety(), 0).length) {
      throw new OpError('REMOVAL_UNSAFE', 'Keep this device: signing recovery records are still present.');
    }
    lock();
    backedUp = false;
    await kv.clear();
    await sharesKv.clear();
    await btcKv.clear();
  },

  // ---- shared-wallet QD key generation (trusted dealer; see wallet-core qd-shares) ----

  async qdShareUnlock({ password }) {
    requireUnlocked();
    await verifyAgainstVault(password); // same password as the vault, checked against it first
    await shareStore.unlock(password);
    touch();
  },

  async qdShareStatus({ walletId }) {
    const info = await shareStore.shareInfo(walletId);
    return {
      storeExists: await shareStore.exists(),
      storeUnlocked: shareStore.unlocked,
      share: info
        ? {
            keygenId: info.keygenId,
            participantId: info.participantId,
            partyIndex: info.partyIndex,
            threshold: info.threshold,
            parties: info.parties,
            membershipVersion: info.membershipVersion,
            fingerprint: info.fingerprint,
            storedAt: info.storedAt,
          }
        : null,
    };
  },

  /** Fresh X-Wing key pair for one ceremony; the private key is stored encrypted and never leaves the worker. */
  async qdPrepareKeygen({ walletId, keygenId, participantId }) {
    requireUnlocked();
    requireShareStore();
    touch();
    const existing = await shareStore.recipientKeyInfo(keygenId);
    if (existing) return { publicKey: existing.publicKey };
    const kp = await generateRecipientKeyPair();
    try {
      const publicKey = toBase64Url(kp.publicKey);
      await shareStore.putRecipientKey({ walletId, keygenId, participantId, publicKey }, kp.privateKey);
      return { publicKey };
    } finally {
      wipe(kp.privateKey);
    }
  },

  /**
   * Trusted dealer: generates the master key and every share inside this one
   * call, self-checks them, seals each to its recipient and returns only
   * ciphertexts and the public fingerprint. Nothing secret is persisted.
   */
  async qdDeal(req) {
    requireUnlocked();
    touch();
    const out = await dealShares({
      walletId: req.walletId,
      keygenId: req.keygenId,
      threshold: req.threshold,
      parties: req.parties,
      membershipVersion: req.membershipVersion,
      recipients: req.recipients.map((r) => ({
        participantId: r.participantId,
        partyIndex: r.partyIndex,
        publicKey: fromBase64Url(r.publicKey),
      })),
    });
    return {
      fingerprint: out.fingerprint,
      envelopes: out.envelopes.map((e) => ({
        participantId: e.participantId,
        partyIndex: e.partyIndex,
        enc: toBase64Url(e.enc),
        ct: toBase64Url(e.ct),
      })),
    };
  },

  /** Opens this device's envelope, verifies the share against the promised context, stores it encrypted. */
  async qdAcceptShare(req) {
    requireUnlocked();
    requireShareStore();
    touch();
    const { enc, ct, ...context } = req;
    const sk = await shareStore.recipientPrivateKey(req.keygenId);
    let share: Uint8Array | undefined;
    try {
      share = await openShareEnvelope(sk, context, { enc: fromBase64Url(enc), ct: fromBase64Url(ct) });
      await shareStore.putShare({ ...context, storedAt: new Date().toISOString() }, share);
    } finally {
      wipe(sk, share);
    }
    await shareStore.deleteRecipientKey(req.keygenId);
    return { fingerprint: req.fingerprint, partyIndex: req.partyIndex };
  },

  /**
   * Backup file of this device's own share (never another participant's).
   * Needs the wallet password again, like revealing the recovery phrase, and
   * a separate backup password that encrypts the file. Only ciphertext and
   * public context leave the worker.
   */
  async qdExportShareBackup({ walletId, password, backupPassword }) {
    requireUnlocked();
    await verifyAgainstVault(password);
    if (backupPassword === password) throw new OpError('BACKUP_PASSWORD_REUSED', 'Use a backup password different from your wallet password');
    if (!shareStore.unlocked) await shareStore.unlock(password);
    touch();
    const info = await shareStore.shareInfo(walletId);
    if (!info) throw new OpError('NO_SHARE', 'This device holds no key share for this wallet');
    const bytes = await shareStore.shareBytes(walletId);
    try {
      const file = await encryptShareBackup(info, bytes, backupPassword);
      return { file: JSON.stringify(file, null, 2) };
    } catch (e) {
      if (e instanceof VaultError && e.code === 'WEAK_PASSWORD') throw new OpError('WEAK_PASSWORD', e.message);
      throw e;
    } finally {
      wipe(bytes);
    }
  },

  /**
   * Backup of this device's share that opens with the wallet password (the
   * share store's Argon2id key, through HKDF). Needs no password: the result
   * is ciphertext exactly as guessable as the share store this origin can
   * already read from IndexedDB.
   */
  async qdAutoShareBackup({ walletId }) {
    requireUnlocked();
    requireShareStore();
    touch();
    return { file: JSON.stringify(await shareStore.walletPasswordBackup(walletId), null, 2) };
  },

  /**
   * Restores this participant's share from a backup file. Refused unless the
   * file is for the wallet's current key and this participant's index, and
   * the decrypted share matches that key's fingerprint.
   */
  async qdRestoreShareBackup({ file, backupPassword, expected }) {
    requireUnlocked();
    requireShareStore();
    touch();
    const parsed = parseShareBackup(file);
    assertBackupIsFor(parsed, expected);
    const { context, share } = await decryptShareBackup(parsed, backupPassword);
    try {
      await shareStore.putShare({ ...context, storedAt: new Date().toISOString() }, share);
    } finally {
      wipe(share);
    }
    return { fingerprint: context.fingerprint, partyIndex: context.partyIndex };
  },

  // ---- account and shared-wallet recovery (ADR 0025) ----

  async recoveryPublicKey() {
    const r = requireRecovery();
    touch();
    return { spki: toBase64Url(r.key.spki) };
  },

  async signRecoverChallenge({ message, origin, challengeId, nonce, deviceSpki }) {
    const r = requireRecovery();
    touch();
    if (origin !== self.location.origin) throw new OpError('BAD_CHALLENGE', 'Recovery challenge is for another site');
    const expected = { origin, challengeId, nonce, deviceSpki: fromBase64Url(deviceSpki), recoverySpki: r.key.spki };
    if (!isExpectedRecoverMessage(message, expected)) throw new OpError('BAD_CHALLENGE', 'Unexpected recovery challenge');
    return { signature: toBase64Url(signRecovery(r.key.secret, message)) };
  },

  async signRecoveryEnrol({ origin, userId, deviceId, issuedAt }) {
    const r = requireRecovery();
    touch();
    if (origin !== self.location.origin) throw new OpError('BAD_CHALLENGE', 'Enrolment is for another site');
    const uuid = /^[0-9a-f-]{36}$/;
    if (!uuid.test(userId) || !uuid.test(deviceId) || !Number.isInteger(issuedAt)) throw new OpError('BAD_REQUEST', 'Invalid enrolment');
    const message = enrolMessage(origin, userId, deviceId, r.key.spki, issuedAt);
    return { recoveryPublicKey: toBase64Url(r.key.spki), signature: toBase64Url(signRecovery(r.key.secret, message)) };
  },

  async qdShareEscrow({ walletId }) {
    const r = requireRecovery();
    requireShareStore();
    touch();
    const info = await shareStore.shareInfo(walletId);
    if (!info) throw new OpError('NO_SHARE', 'No key share for this wallet on this device');
    const share = await shareStore.shareBytes(walletId);
    try {
      const { storedAt: _storedAt, ...context } = info;
      const escrow = encryptShareEscrow(context, share, r.shareEscrowKey);
      return { escrow: JSON.stringify(escrow), keygenId: context.keygenId, partyIndex: context.partyIndex };
    } finally {
      wipe(share);
    }
  },

  async nativePolicyEscrow(req) {
    const r = requireRecovery();
    requireShareStore();
    touch();
    const { policyId, plain } =
      req.chain === 'bitcoin' ? await bitcoinWorker.escrow.exportPlain(req.policy) : await hederaWorker.escrow.exportPlain(req.policy);
    try {
      return { policyId, escrow: JSON.stringify(encryptPolicyEscrow(req.chain, policyId, plain, r.policyEscrowKey)) };
    } finally {
      wipe(plain);
    }
  },

  async nativePolicyEscrows() {
    const r = requireRecovery();
    requireShareStore();
    touch();
    const out: { chain: 'bitcoin' | 'hedera'; policyId: string; walletId: string; escrow: string }[] = [];
    const each = async (chain: 'bitcoin' | 'hedera', walletId: string, plainOf: () => Promise<{ policyId: string; plain: Uint8Array }>) => {
      const { policyId, plain } = await plainOf();
      try {
        out.push({ chain, policyId, walletId, escrow: JSON.stringify(encryptPolicyEscrow(chain, policyId, plain, r.policyEscrowKey)) });
      } finally {
        wipe(plain);
      }
    };
    for (const policy of await bitcoinWorker.escrow.listPolicies()) {
      try {
        await each('bitcoin', policy.context.walletId, () => bitcoinWorker.escrow.exportPlain(policy));
      } catch {
        // A policy without a local share (e.g. archived) has nothing to escrow.
      }
    }
    for (const policy of await hederaWorker.escrow.listPolicies()) {
      try {
        await each('hedera', policy.context.walletId, () => hederaWorker.escrow.exportPlain(policy));
      } catch {
        // As above.
      }
    }
    return out;
  },

  async signSeatRelink({ origin, userId, deviceId, deviceSpki, issuedAt }) {
    const r = requireRecovery();
    touch();
    if (origin !== self.location.origin) throw new OpError('BAD_CHALLENGE', 'Re-link is for another site');
    const uuid = /^[0-9a-f-]{36}$/;
    if (!uuid.test(userId) || !uuid.test(deviceId) || !Number.isInteger(issuedAt)) throw new OpError('BAD_REQUEST', 'Invalid re-link');
    return { signature: toBase64Url(signRecovery(r.key.secret, seatRelinkMessage(origin, userId, deviceId, fromBase64Url(deviceSpki), issuedAt))) };
  },

  async pwEnrolStart({ password }) {
    requireUnlocked();
    touch();
    const contents = await verifyAgainstVault(password);
    if (!isRecoveryPasswordStrong(password)) {
      throw new OpError('WEAK_RECOVERY_PASSWORD', 'For password login, use at least 12 characters mixing letters, numbers and symbols');
    }
    const c = await opaqueClient();
    const { clientRegistrationState, registrationRequest } = c.startRegistration({ password });
    clearPasswordRuns();
    pwEnrol = { state: clientRegistrationState, password, mnemonic: contents.mnemonic };
    passwordTimer = setTimeout(clearPasswordRuns, 90_000);
    return { registrationRequest };
  },

  async pwEnrolFinish({ username, serverIdentity, registrationResponse }) {
    requireUnlocked();
    touch();
    const run = pwEnrol;
    pwEnrol = null;
    if (!run) throw new OpError('BAD_REQUEST', 'Start password registration first');
    const c = await opaqueClient();
    const { registrationRecord, exportKey } = c.finishRegistration({
      password: run.password, registrationResponse, clientRegistrationState: run.state,
      identifiers: { client: username, server: serverIdentity }, keyStretching: PW_KSF,
    });
    const key = fromBase64Url(exportKey);
    try {
      return { registrationRecord, bundle: sealRecoveryBundle(run.mnemonic, username, key) };
    } finally {
      wipe(key);
    }
  },

  async pwLoginStart({ password }) {
    clearPasswordRuns();
    const c = await opaqueClient();
    const { clientLoginState, startLoginRequest } = c.startLogin({ password });
    pwLogin = { state: clientLoginState, password };
    passwordTimer = setTimeout(clearPasswordRuns, 90_000);
    return { startLoginRequest };
  },

  async pwLoginFinish({ username, serverIdentity, loginResponse }) {
    const run = pwLogin;
    if (!run) throw new OpError('BAD_REQUEST', 'Start the login first');
    const c = await opaqueClient();
    if (run !== pwLogin || run.exportKey) throw new OpError('BAD_REQUEST', 'Start the login again');
    const done = c.finishLogin({
      clientLoginState: run.state, loginResponse, password: run.password,
      identifiers: { client: username, server: serverIdentity }, keyStretching: PW_KSF,
    });
    if (!done) {
      pwLogin = null;
      throw new OpError('WRONG_PASSWORD', 'Wrong username or password');
    }
    run.exportKey = fromBase64Url(done.exportKey);
    return { finishLoginRequest: done.finishLoginRequest };
  },

  async pwRestore({ username, bundle }) {
    const run = pwLogin;
    pwLogin = null;
    if (!run?.exportKey) throw new OpError('BAD_REQUEST', 'Log in first');
    let mnemonic: string;
    try {
      mnemonic = openRecoveryBundle(bundle, username, run.exportKey);
    } catch {
      throw new OpError('BUNDLE_INVALID', 'The recovery data could not be opened');
    } finally {
      wipe(run.exportKey);
    }
    return handlers.import({ mnemonic, password: run.password });
  },

  async restoreNativePolicyEscrow({ escrow, chain, policyId }) {
    const r = requireRecovery();
    requireShareStore();
    touch();
    const parsed = parsePolicyEscrow(escrow, { chain, policyId });
    const plain = decryptPolicyEscrow(parsed, r.policyEscrowKey);
    // importPlain validates the policy against this phrase's keys and wipes plain.
    if (parsed.chain === 'bitcoin') await bitcoinWorker.escrow.importPlain(parsed.policyId, plain);
    else await hederaWorker.escrow.importPlain(parsed.policyId, plain);
    return { chain: parsed.chain, policyId: parsed.policyId };
  },

  async qdRestoreShareEscrow({ escrow, expected }) {
    const r = requireRecovery();
    requireShareStore();
    touch();
    const parsed = parseShareEscrow(escrow);
    const c = parsed.context;
    if (c.walletId !== expected.walletId || c.keygenId !== expected.keygenId || c.fingerprint !== expected.fingerprint ||
      c.participantId !== expected.participantId || c.partyIndex !== expected.partyIndex) {
      throw new ShareProvisioningError('BACKUP_WRONG_KEY', 'This escrow is not for the wallet\'s current key and this participant');
    }
    const { context, share } = decryptShareEscrow(parsed, r.shareEscrowKey);
    try {
      await shareStore.putShare({ ...context, storedAt: new Date().toISOString() }, share);
    } finally {
      wipe(share);
    }
    return { fingerprint: context.fingerprint, partyIndex: context.partyIndex };
  },

  // ---- shared-wallet networked signing (QD-Wallet Alg. 4) ----

  /** pk_j for an account: derived from this device's share (RandPK); public. */
  async qdAccountKey({ walletId, derivationIndex }) {
    requireUnlocked();
    requireShareStore();
    touch();
    const info = await shareStore.shareInfo(walletId);
    if (!info) throw new OpError('NO_SHARE', 'This device holds no key share for this wallet');
    const bytes = await shareStore.shareBytes(walletId);
    try {
      const pk = new QdParty(decodeKeyShare(bytes)).publicKey(derivationIndex);
      return {
        publicKey: toBase64Url(encodePublicKey(pk)),
        publicKeyHash: toHex(publicKeyHash(pk)),
        keygenId: info.keygenId,
        partyIndex: info.partyIndex,
      };
    } finally {
      wipe(bytes);
    }
  },

  async qdSignRound(req) {
    requireUnlocked();
    requireShareStore();
    touch();
    const bad = (m: string) => new OpError('SIGNING_REFUSED', m);
    if (
      !/^[0-9a-f]{64}$/.test(req.sid) ||
      !/^0x[0-9a-f]{64}$/i.test(req.message) ||
      !/^0x[0-9a-f]{64}$/i.test(req.publicKeyHash)
    ) {
      throw bad('Malformed signing request');
    }
    const sid = fromHexBytes(req.sid);
    const msg = fromHexBytes(req.message.slice(2));
    try {
      if (req.round === 1) {
        if (signingParties.has(req.sessionId)) throw bad('Round 1 already produced for this session');
        const info = await shareStore.shareInfo(req.walletId);
        if (!info || info.keygenId !== req.keygenId)
          throw new OpError('NO_SHARE', 'This device holds no share of this session’s key');
        if (!req.act.includes(info.partyIndex)) throw bad('This device is not a selected signer');
        const bytes = await shareStore.shareBytes(req.walletId);
        let party: QdParty;
        try {
          party = new QdParty(decodeKeyShare(bytes));
        } finally {
          wipe(bytes);
        }
        // The session must be for the account key this share actually controls.
        if (toHex(publicKeyHash(party.publicKey(req.derivationIndex))) !== req.publicKeyHash.toLowerCase()) {
          throw bad('Session public key does not match this device’s account key');
        }
        await burnRaccoonSid(req.sid);
        const r1 = party.round1({ sid, act: req.act, derivationIndex: req.derivationIndex, msg });
        signingParties.set(req.sessionId, { party, sid, act: [...req.act], walletId: req.walletId });
        return { payload: toBase64Url(encodeRound1(r1)) };
      }
      const st = signingParties.get(req.sessionId);
      if (!st || st.walletId !== req.walletId || toHex(st.sid).slice(2) !== req.sid) {
        throw new OpError('SIGNER_STATE_LOST', 'This device no longer holds the round state for this session');
      }
      if (req.inputs.length !== st.act.length) throw bad('Wrong number of round inputs');
      const inputs = req.inputs.map(fromBase64Url);
      if (req.round === 2) {
        const r2 = st.party.round2(
          st.sid,
          inputs.map((b, k) => decodeRound1(st.act[k]!, b)),
        );
        return { payload: toBase64Url(encodeRound2(r2, st.act)) };
      }
      signingParties.delete(req.sessionId); // round 3 consumes r_j
      const r3 = st.party.round3(
        st.sid,
        inputs.map((b, k) => decodeRound2(st.act[k]!, b, st.act)),
      );
      return { payload: toBase64Url(encodeRound3(r3)) };
    } catch (e) {
      if (e instanceof SigningError) {
        signingParties.delete(req.sessionId);
        throw new OpError('PROTOCOL_ABORT', e.message);
      }
      if (e instanceof OpError) throw e;
      signingParties.delete(req.sessionId);
      throw new OpError('PROTOCOL_ABORT', 'Malformed round message');
    }
  },

  async qdForgetSession({ sessionId }) {
    signingParties.delete(sessionId);
  },

  // ---- distributed key generation (ADR 0027) ------------------------------
  // The party's state (r_i, seeds, t_i, then the combined share) is sealed in
  // the share store between rounds; msk_i exists only inside qdDkgRound3.

  async qdDkgRound1({ c, index }) {
    requireUnlocked();
    requireShareStore();
    touch();
    const existing = await shareStore.dkgState(c.keygenId);
    if (existing) return { commitR: dkgCommitmentR(c, existing) };
    const out = dkgRound1(c, index);
    await shareStore.putDkgState(c.walletId, c.keygenId, out.state);
    wipe(out.state);
    return { commitR: out.commitR };
  },

  async qdDkgRound2({ c }) {
    requireUnlocked();
    requireShareStore();
    return dkgRound2(c, await dkgStateOf(c.keygenId));
  },

  async qdDkgRound3({ c, commitsR, rs, recipientKeys }) {
    requireUnlocked();
    requireShareStore();
    touch();
    const out = await dkgRound3(c, await dkgStateOf(c.keygenId), commitsR, rs, recipientKeys.map(fromBase64Url));
    await shareStore.putDkgState(c.walletId, c.keygenId, out.state);
    wipe(out.state);
    return { commitT: out.commitT, envelopes: out.envelopes };
  },

  async qdDkgRevealT({ c }) {
    requireUnlocked();
    requireShareStore();
    return dkgRound4Reveal(c, await dkgStateOf(c.keygenId));
  },

  async qdDkgCombine({ c, commitsT, ts, incoming }) {
    requireUnlocked();
    requireShareStore();
    touch();
    const sk = await shareStore.recipientPrivateKey(c.keygenId);
    try {
      const out = await dkgRound4Combine(c, await dkgStateOf(c.keygenId), commitsT, ts, incoming, sk);
      await shareStore.putDkgState(c.walletId, c.keygenId, out.state);
      wipe(out.state);
      return { fingerprint: out.fingerprint, trialPublicKey: out.trialPublicKey, incomingDigest: out.incomingDigest };
    } finally {
      wipe(sk);
    }
  },

  /** R5: the sid, message and derivation index are derived here, never taken from the caller. */
  async qdDkgTrialRound({ c, fingerprint, setIndex, act, round, inputs }) {
    requireUnlocked();
    requireShareStore();
    touch();
    const bad = (m: string) => new OpError('SIGNING_REFUSED', m);
    const state = await dkgStateOf(c.keygenId);
    const mine = dkgCombined(c, state);
    if (!mine || mine.fingerprint !== fingerprint) throw bad('The trial is for a different key than this device combined');
    if (!Number.isInteger(setIndex) || setIndex < 0 || act.length !== c.threshold) throw bad('Malformed trial request');
    const sid = dkgTrialSid(c.keygenId, setIndex);
    const msg = dkgTrialMessage(c.keygenId, fingerprint);
    const key = `${c.keygenId}/${setIndex}`;
    try {
      if (round === 1) {
        if (dkgTrialParties.has(key)) throw bad('Round 1 already produced for this trial');
        const party = new QdParty(dkgShare(c, state));
        if (!act.includes(party.index)) throw bad('This device is not in this trial set');
        await burnRaccoonSid(toHex(sid).slice(2));
        const r1 = party.round1({ sid, act, derivationIndex: DKG_TRIAL_DERIVATION_INDEX, msg });
        dkgTrialParties.set(key, party);
        return { payload: toBase64Url(encodeRound1(r1)) };
      }
      const party = dkgTrialParties.get(key);
      if (!party) throw new OpError('SIGNER_STATE_LOST', 'This device no longer holds the trial state; restart the key generation');
      if (inputs.length !== act.length) throw bad('Wrong number of round inputs');
      const bytes = inputs.map(fromBase64Url);
      if (round === 2) return { payload: toBase64Url(encodeRound2(party.round2(sid, bytes.map((b, k) => decodeRound1(act[k]!, b))), act)) };
      dkgTrialParties.delete(key);
      return { payload: toBase64Url(encodeRound3(party.round3(sid, bytes.map((b, k) => decodeRound2(act[k]!, b, act))))) };
    } catch (e) {
      if (e instanceof SigningError) {
        dkgTrialParties.delete(key);
        throw new OpError('PROTOCOL_ABORT', e.message);
      }
      throw e;
    }
  },

  /** After the server verified every trial signature: store the share like a received one. */
  async qdDkgFinish({ c, participantId, fingerprint }) {
    requireUnlocked();
    requireShareStore();
    touch();
    const state = await dkgStateOf(c.keygenId);
    const mine = dkgCombined(c, state);
    if (!mine || mine.fingerprint !== fingerprint) throw new OpError('SHARE_MISMATCH', 'The server reports a different key than this device combined');
    const key = dkgShare(c, state);
    const bytes = encodeKeyShare(key);
    try {
      await shareStore.putShare(
        {
          walletId: c.walletId, keygenId: c.keygenId, participantId, partyIndex: key.index, threshold: c.threshold, parties: c.parties,
          membershipVersion: c.membershipVersion, fingerprint, storedAt: new Date().toISOString(),
        },
        bytes,
      );
    } finally {
      wipe(bytes);
      key.share.forEach((p) => p.fill(0));
    }
    await shareStore.deleteDkgState(c.keygenId);
    await shareStore.deleteRecipientKey(c.keygenId).catch(() => undefined);
    return { incomingDigest: mine.incomingDigest };
  },

  /** Independent check on this device: the coordinator's signature verifies under this device's own pk_j. */
  async qdVerifySignature({ walletId, derivationIndex, message, signature }) {
    requireUnlocked();
    requireShareStore();
    const bytes = await shareStore.shareBytes(walletId);
    try {
      const pk = new QdParty(decodeKeyShare(bytes)).publicKey(derivationIndex);
      return raccoonVerify(pk, fromHexBytes(message.replace(/^0x/, '')), decodeSignature(fromBase64Url(signature)));
    } catch {
      return false;
    } finally {
      wipe(bytes);
    }
  },
};

function fromHexBytes(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16));
}

function post(msg: VaultResponseMsg): void {
  self.postMessage(msg);
}

self.onmessage = async (ev: MessageEvent<VaultRequestMsg>) => {
  const { id, op, args } = ev.data;
  const handler = handlers[op] as ((a: unknown) => Promise<unknown>) | undefined;
  try {
    if (!handler) throw new OpError('UNKNOWN_OP', 'Unknown operation');
    if (!navigator.locks) throw new OpError('STORAGE_ERROR', 'Exclusive wallet storage access is unavailable');
    const result = await navigator.locks.request('chamelo:vault:operation:v1', async () => {
      if (!storageReady) {
        await consolidateShares(kv, sharesKv);
        backedUp = (await kv.get<boolean>('backedUp')) === true;
        storageReady = true;
      }
      if (keyring && (!sessionSalt || sessionSalt !== (await loadVault())?.kdf.salt)) {
        lock();
        post({ event: 'locked' });
        throw new OpError('LOCKED', 'Wallet credentials changed');
      }
      return handler(args);
    });
    post({ id, ok: true, result });
  } catch (e) {
    const known = e instanceof OpError || e instanceof SignerError || e instanceof VaultError || e instanceof ShareProvisioningError;
    const code = known ? e.code : 'INTERNAL';
    // Messages are fixed strings from our own code; never include inputs or key material.
    const message = known ? e.message : 'Internal error';
    post({ id, ok: false, error: { code, message } });
  }
};
