import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { pair, savedSessions } from './pair';
import { chain } from './dapp';

const topic = '1'.repeat(64);
const pairingTopic = '2'.repeat(64);
const origin = 'https://checkout.example';
const account = '0x' + '3'.repeat(40);
const verifyContext = { verified: { origin, validation: 'VALID', isScam: false } };
const sessions: Record<string, unknown> = {};
const wallet = Object.assign(new EventEmitter(), {
  pair: vi.fn(),
  approveSession: vi.fn(async ({ namespaces }) => {
    const session = { topic, namespaces, peer: { metadata: { url: origin } }, expiry: Date.now() / 1000 + 300 };
    sessions[topic] = session;
    return session;
  }),
  getActiveSessions: () => sessions,
  getPendingSessionRequests: () => [{ topic, id: 23 }],
  respondSessionRequest: vi.fn(),
  disconnectSession: vi.fn(async () => { delete sessions[topic]; }),
});
wallet.respondSessionRequest.mockResolvedValue(undefined);
vi.mock('@walletconnect/core', () => ({ Core: class {} }));
vi.mock('@reown/walletkit', () => ({ WalletKit: { init: async () => wallet } }));

it('enforces verified permissions, suspends, restores after approval and revokes', async () => {
  vi.stubEnv('NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID', '0'.repeat(32));
  vi.stubGlobal('location', { origin: 'http://localhost:3000' });
  const store = new Map();
  vi.stubGlobal('localStorage', { getItem: store.get.bind(store), setItem: store.set.bind(store), removeItem: store.delete.bind(store) });
  const execute = vi.fn(async () => 'result');
  const approve = vi.fn(() => true);
  const end = vi.fn();
  const uri = 'wc:' + pairingTopic + '@2?relay-protocol=irn&symKey=' + 'a'.repeat(64);
  const stop = await pair(uri, account, approve, execute, end);
  const ns = { eip155: { chains: [chain], methods: ['personal_sign'], events: [] } };
  wallet.emit('session_proposal', { id: 1, verifyContext, params: {
    pairingTopic, proposer: { metadata: { url: origin } }, requiredNamespaces: ns,
  } });
  await vi.waitFor(() => expect(wallet.approveSession).toHaveBeenCalledOnce());
  await Promise.resolve();
  const params = { chainId: chain, request: { method: 'personal_sign', params: [] } };
  const event = { topic, verifyContext, params };
  wallet.emit('session_request', { ...event, id: 2, params: { ...params, chainId: 'eip155:1' } });
  wallet.emit('session_request', { ...event, id: 3, verifyContext: { verified: { ...verifyContext.verified, isScam: true } } });
  wallet.emit('session_request', { ...event, id: 4, params: { ...params, request: { method: 'eth_sendTransaction' } } });
  expect(execute).not.toHaveBeenCalled();
  wallet.emit('session_request', { ...event, id: 7, params: {
    ...params, request: { ...params.request, expiryTimestamp: 1 },
  } });
  expect(execute).not.toHaveBeenCalled();
  wallet.emit('session_request', { ...event, id: 5 });
  expect(execute).toHaveBeenCalledOnce();
  stop(false);
  expect(await savedSessions(account)).toHaveLength(1);
  expect(await savedSessions('another account')).toHaveLength(0);
  wallet.emit('session_request', { ...event, id: 6 });
  expect(execute).toHaveBeenCalledOnce();
  const revoke = await pair(topic, account, approve, execute, end);
  expect(approve).toHaveBeenCalledTimes(2);
  expect(wallet.respondSessionRequest).toHaveBeenCalledWith(expect.objectContaining({
    response: expect.objectContaining({ id: 23, error: expect.objectContaining({ code: 4100 }) }),
  }));
  revoke();
  await vi.waitFor(() => expect(wallet.disconnectSession).toHaveBeenCalledOnce());
  expect(await savedSessions(account)).toEqual([]);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
