'use client';
import { ApiClient, ApiError, generateDeviceKeyPair, webCryptoDeviceKey, type DeviceKey } from '@qd/rpc';
import type { Session } from '@qd/shared-types';
import { openKv } from './idb';
import { vault } from './vault-client';

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8080';

const deviceDb = openKv('qd-device');

/** Loads or creates this browser's non-extractable device key (spec §22). */
async function loadDeviceKey(): Promise<{ key: DeviceKey; fresh: boolean }> {
  let pair = await deviceDb.get<CryptoKeyPair>('deviceKey');
  const fresh = !pair;
  if (!pair) {
    pair = await generateDeviceKeyPair();
    await deviceDb.set('deviceKey', pair);
  }
  return { key: webCryptoDeviceKey(pair), fresh };
}

let clientPromise: Promise<ApiClient> | undefined;

export function getApi(): Promise<ApiClient> {
  clientPromise ??= loadDeviceKey().then(
    ({ key: deviceKey, fresh }) =>
      new ApiClient({
        baseUrl: API_URL,
        clientType: 'web',
        platform: 'web',
        deviceKey,
        expectedOrigin: window.location.origin,
        deviceLabel: browserLabel(),
        freshDevice: fresh,
        resolveAccount,
      }),
  );
  return clientPromise;
}

/**
 * ADR 0025: this browser's device key has no account. The account belongs to
 * the recovery phrase, so recover the account of the unlocked phrase (the
 * device joins it; other devices stay signed in here, the Recover screen
 * offers signing them out), and register a NEW account only when no account
 * uses this phrase. A locked or missing vault cannot decide: NEEDS_ACCOUNT.
 */
async function resolveAccount(client: ApiClient): Promise<Session> {
  let recoveryPublicKey: string;
  try {
    ({ spki: recoveryPublicKey } = await vault.call('recoveryPublicKey'));
  } catch {
    throw new ApiError(401, 'NEEDS_ACCOUNT');
  }
  try {
    const { session } = await client.recoverAccount({
      recoveryPublicKey,
      signRecovery: async (challenge) => (await vault.call('signRecoverChallenge', challenge)).signature,
      revokeOtherDevices: false,
    });
    return session;
  } catch (e) {
    if (e instanceof ApiError && e.status === 404 && e.code === 'NO_ACCOUNT_FOR_PHRASE') return client.registerAccount();
    throw e;
  }
}

/**
 * Makes sure the account can be recovered with this wallet's phrase. Returns
 * 'other-account' when the phrase already belongs to ANOTHER account (this
 * browser was registered separately before ADR 0025): the UI then offers to
 * switch to that account.
 */
export async function ensureRecoveryEnrolled(): Promise<'enrolled' | 'other-account'> {
  const api = await getApi();
  const status = await api.recoveryStatus();
  if (status.seed.enrolled) return 'enrolled';
  try {
    await api.enrolRecoveryKey((p) => vault.call('signRecoveryEnrol', p));
    return 'enrolled';
  } catch (e) {
    if (e instanceof ApiError && e.code === 'RECOVERY_KEY_IN_USE') return 'other-account';
    throw e;
  }
}

/**
 * Sign this device out server-side, then forget its key (used when wiping the wallet).
 * Without the server-side revoke, the refresh cookie would outlive the wallet and the
 * next wallet on this browser could attach to the previous user (audit finding 4).
 */
export async function forgetDevice(): Promise<void> {
  try {
    const api = await getApi();
    const deviceId = api.currentSession?.deviceId ?? (await api.ensureSession()).deviceId;
    await api.revokeDevice(deviceId).catch(() => undefined);
    await api.logout().catch(() => undefined);
  } catch {
    /* offline: the key is still destroyed locally; the session expires server-side */
  }
  await deviceDb.clear();
  clientPromise = undefined;
}

function browserLabel(): string {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Linux/.test(ua) ? 'Linux' : '';
  return `${browser}${os ? ` on ${os}` : ''}`;
}
