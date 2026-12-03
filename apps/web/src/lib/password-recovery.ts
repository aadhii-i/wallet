'use client';
/**
 * Username + password recovery, web side (ADR 0025 path B). The vault worker
 * runs the OPAQUE client; this module only relays its messages to the API.
 */
import { ApiError } from '@qd/rpc';
import { normalizeRecoveryUsername } from '@qd/wallet-core';
import { getApi } from './api';
import { vault } from './vault-client';

export class PasswordRecoveryError extends Error {
  constructor(
    readonly code: 'INVALID_USERNAME' | 'USERNAME_TAKEN' | 'WEAK_RECOVERY_PASSWORD' | 'WRONG_CREDENTIALS' | 'LOCKED' | 'UNAVAILABLE' | 'FAILED',
    message: string,
    readonly lockedUntil?: string,
  ) {
    super(message);
  }
}

function lockedFrom(e: ApiError): PasswordRecoveryError {
  const until = (e.problem as { lockedUntil?: string } | undefined)?.lockedUntil;
  return new PasswordRecoveryError('LOCKED', 'Too many attempts for this username. Try again later, or use your recovery phrase.', until);
}

/**
 * Turns on password login for the signed-in account, with the wallet password.
 * The account's recovery phrase must already be enrolled (sync does that).
 */
export async function enrolPasswordRecovery(rawUsername: string, password: string): Promise<string> {
  const username = normalizeRecoveryUsername(rawUsername);
  if (!username) throw new PasswordRecoveryError('INVALID_USERNAME', 'Use 3–32 letters, digits, “.”, “_” or “-”.');
  const api = await getApi();
  const { registrationRequest } = await vault.call('pwEnrolStart', { password }).catch((e: { code?: string; message?: string }) => {
    if (e?.code === 'WEAK_RECOVERY_PASSWORD') throw new PasswordRecoveryError('WEAK_RECOVERY_PASSWORD', e.message ?? 'Password too weak');
    throw e;
  });
  try {
    const { registrationResponse, serverIdentity } = await api.passwordRegisterStart(username, registrationRequest);
    const { registrationRecord, bundle } = await vault.call('pwEnrolFinish', { username, serverIdentity, registrationResponse });
    await api.passwordRegisterFinish(username, registrationRecord, bundle);
    return username;
  } catch (e) {
    if (e instanceof ApiError && e.code === 'USERNAME_TAKEN') throw new PasswordRecoveryError('USERNAME_TAKEN', 'This username is taken. Choose another one.');
    if (e instanceof ApiError && e.status === 404) throw new PasswordRecoveryError('UNAVAILABLE', 'Password login is not enabled on this server.');
    throw e;
  }
}

/**
 * Rebuilds the wallet on this device from the phrase escrowed for username +
 * password (the vault gets this password). Returns account 0's address. The
 * caller then runs finishRecovery, which joins the phrase's account.
 */
export async function loginWithPassword(rawUsername: string, password: string): Promise<string> {
  const username = normalizeRecoveryUsername(rawUsername) ?? rawUsername.trim().toLowerCase();
  const api = await getApi();
  try {
    const { startLoginRequest } = await vault.call('pwLoginStart', { password });
    const { loginId, loginResponse, serverIdentity } = await api.passwordLoginStart(username, startLoginRequest);
    let finishLoginRequest: string;
    try {
      ({ finishLoginRequest } = await vault.call('pwLoginFinish', { username, serverIdentity, loginResponse }));
    } catch {
      throw new PasswordRecoveryError('WRONG_CREDENTIALS', 'Wrong username or password.');
    }
    const { grant } = await api.passwordLoginFinish(loginId, finishLoginRequest);
    const bundle = await api.passwordBundle(grant);
    return (await vault.call('pwRestore', { username, bundle })).address;
  } catch (e) {
    if (e instanceof PasswordRecoveryError) throw e;
    if (e instanceof ApiError && e.code === 'LOCKED') throw lockedFrom(e);
    if (e instanceof ApiError && (e.code === 'INVALID_CREDENTIALS' || e.code === 'INVALID_USERNAME')) {
      throw new PasswordRecoveryError('WRONG_CREDENTIALS', 'Wrong username or password.');
    }
    if (e instanceof ApiError && e.status === 404) throw new PasswordRecoveryError('UNAVAILABLE', 'Password login is not enabled on this server.');
    throw e;
  }
}
