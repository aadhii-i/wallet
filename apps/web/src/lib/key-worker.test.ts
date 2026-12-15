import { afterEach, expect, it, vi } from 'vitest';
import type { VaultOp } from './vault-protocol';

const dbs = new Map<string, Map<string, unknown>>();
let interrupt = false;
vi.mock('./idb', () => ({
  openKv(name: string) {
    const db = dbs.get(name) ?? new Map<string, unknown>();
    dbs.set(name, db);
    return {
      get: async (key: string) => structuredClone(db.get(key)),
      set: async (key: string, value: unknown) => db.set(key, structuredClone(value)),
      atomicSet: async (entries: [string, unknown][]) => {
        if (interrupt) throw Error('abort');
        for (const [key, value] of structuredClone(entries)) db.set(key, value);
      },
    };
  },
}));
afterEach(() => vi.unstubAllGlobals());

it('fails closed across interrupted rotation, login cancellation and stale worker sessions', { timeout: 90000 }, async () => {
  let response: { ok: boolean; error?: { code: string }; result?: { storeUnlocked?: boolean } };
  const worker = {
    crypto,
    postMessage(message: typeof response & { id?: number }) { if (message.id) response = message; },
    onmessage: async (_event: unknown) => {},
  };
  vi.stubGlobal('self', worker);
  vi.stubGlobal('navigator', { locks: { request: (_: string, run: () => Promise<unknown>) => run() } });
  await import('./key-worker');
  async function send(op: VaultOp, args?: unknown) {
    await worker.onmessage({ data: { id: 1, op, args } });
    return response.ok ? 'OK' : response.error?.code;
  }
  const password = crypto.randomUUID() + 'Ab2!';
  const newPassword = crypto.randomUUID() + 'Cd3!';
  expect(await send('create', { password, words: 12 })).toBe('OK');
  expect(await send('qdShareUnlock', { password })).toBe('OK');
  const db = dbs.get('qd-vault')!;
  const original = structuredClone(db);
  interrupt = true;
  expect(await send('changePassword', { oldPassword: password, newPassword })).toBe('INTERNAL');
  expect(db).toEqual(original);
  await (await import('@serenity-kit/opaque')).ready;
  expect(await send('pwLoginStart', { password })).toBe('OK');
  await send('lock');
  expect(await send('pwLoginFinish', {})).toBe('BAD_REQUEST');
  expect(await send('issueConfirmation', {})).toBe('LOCKED');
  expect(await send('unlock', { password })).toBe('OK');
  interrupt = false;
  expect(await send('changePassword', { oldPassword: password, newPassword })).toBe('OK');
  await send('lock');
  expect(await send('unlock', { password })).toBe('WRONG_PASSWORD');
  expect(await send('unlock', { password: newPassword })).toBe('OK');
  expect(await send('qdShareStatus', { walletId: 'unused' })).toBe('OK');
  expect(response!.result?.storeUnlocked).toBe(true);
  db.set('vault', original.get('vault'));
  expect(await send('issueConfirmation', {})).toBe('LOCKED');
  db.delete('vault');
  expect(await send('create', { password, words: 12 })).toBe('STORAGE_ERROR');
});
