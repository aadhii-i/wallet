import type { WalletKitTypes } from '@reown/walletkit';
import { chain, methods, RequestError } from './dapp';

async function initialize() {
  const projectId = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID;
  if (!projectId || !/^[a-f0-9]{32}$/i.test(projectId)) throw Error();
  const { Core } = await import('@walletconnect/core');
  const { WalletKit } = await import('@reown/walletkit');
  return WalletKit.init({
    core: new Core({ projectId, logger: 'silent', telemetryEnabled: false }),
    metadata: { name: 'Chamelo', description: 'Sepolia development wallet', url: location.origin, icons: [] },
  });
}
let kit: ReturnType<typeof initialize> | undefined;

async function getWallet() {
  try {
    return await (kit ??= initialize());
  } catch {
    kit = undefined;
    throw new RequestError(4900, 'WalletConnect unavailable. Check the project ID and relay connection.');
  }
}

const revoked = (topic: string) => 'chamelo.revoked.' + topic;
const reason = { code: 6000, message: 'Disconnected' };

export async function savedSessions(address: string) {
  const wallet = await getWallet();
  return Object.values(wallet.getActiveSessions()).flatMap(session => {
    const ns = session.namespaces.eip155;
    if (!ns || !ns.accounts.includes(chain + ':' + address)) return [];
    if (localStorage.getItem(revoked(session.topic)) || session.expiry * 1000 <= Date.now()) {
      void wallet.disconnectSession({ topic: session.topic, reason }).catch(() => {});
      return [];
    }
    return [{ topic: session.topic, origin: new URL(session.peer.metadata.url).origin, expiry: session.expiry }];
  });
}

export async function forget(topic: string) {
  localStorage.setItem(revoked(topic), '1');
  const wallet = await getWallet();
  if (wallet.getActiveSessions()[topic]) await wallet.disconnectSession({ topic, reason });
  // Keep the revocation visible to other tabs even after this SDK instance disconnects.
}

export async function pair(uri: string, address: string, approve: (site: string, permissions: string[]) => boolean,
  execute: (site: string, method: string, params: unknown, deadline: number, authorized: () => boolean) => Promise<unknown>, ended: () => void) {
  const match = /^wc:([a-f0-9]{64})@2\?([^#\s]{1,2048})$/.exec(uri);
  const restoring = /^[a-f0-9]{64}$/.test(uri);
  if (!restoring) {
    if (!match) throw Error();
    const fields = new URLSearchParams(match[2]);
    if (fields.getAll('symKey').length !== 1 || fields.getAll('relay-protocol').length !== 1 ||
        !/^[a-f0-9]{64}$/.test(fields.get('symKey') ?? '') || fields.get('relay-protocol') !== 'irn') throw Error();
  }
  const wallet = await getWallet();
  let topic = '';
  let site = '';
  let stopped = false;
  let proposed = restoring;
  let active = false;
  const permitted = new Set<string>();
  const seen = new Set<number>();
  async function proposal({ id, params, verifyContext }: WalletKitTypes.SessionProposal) {
    if (!match || params.pairingTopic !== match[1] || stopped || proposed) return;
    proposed = true;
    try {
      const verified = verifyContext?.verified;
      site = new URL(params.proposer.metadata.url).origin;
      if (!site.startsWith('https://') || verified?.validation !== 'VALID' || verified.isScam ||
          verified.origin !== site) throw Error();
      const required = params.requiredNamespaces;
      for (const [key, ns] of Object.entries(required)) {
        if (key !== 'eip155' || ns.chains?.some(c => c !== chain) ||
            ns.methods.some(m => !methods.includes(m)) ||
            ns.events.some(e => !['accountsChanged','chainChanged'].includes(e))) throw Error();
      }
      const optional = params.optionalNamespaces?.eip155;
      for (const method of [...(required.eip155?.methods ?? []), ...(optional?.methods ?? [])]) {
        if (methods.includes(method)) permitted.add(method);
      }
      if (!permitted.size || ![required.eip155, optional].some(ns => ns?.chains?.includes(chain)) ||
          !approve(site, [...permitted])) throw Error();
      const session = await wallet.approveSession({ id, namespaces: { eip155: {
        chains: [chain], accounts: [chain + ':' + address], methods: Array.from(permitted),
        events: ['accountsChanged','chainChanged'],
      } } });
      topic = session.topic;
      active = !stopped;
      if (stopped) await forget(topic);
    } catch {
      await wallet.rejectSession({ id, reason: { code: 5000, message: 'Rejected' } }).catch(() => {});
      ended();
    }
  }
  async function request(event: WalletKitTypes.SessionRequest) {
    if (!active || !topic || event.topic !== topic || stopped) return;
    const { id, params, verifyContext } = event;
    const verified = verifyContext?.verified;
    let response;
    try {
      if (seen.has(id)) return;
      if (params.chainId !== chain) throw new RequestError(4901, 'Wrong network');
      if (!valid() || !permitted.has(params.request.method) ||
          verified?.origin !== site || verified.validation !== 'VALID' || verified.isScam ||
          !(wallet.getActiveSessions()[topic]!.expiry > Date.now() / 1000)) throw new RequestError(4100, 'Unauthorized');
      seen.add(id);
      const expiry = params.request.expiryTimestamp ?? Math.floor(Date.now() / 1000) + 60;
      if (!Number.isSafeInteger(expiry)) throw Error();
      const deadline = Math.min(wallet.getActiveSessions()[topic]!.expiry, expiry) * 1000;
      if (deadline <= Date.now()) throw new RequestError(4100, 'Expired request');
      const result = await execute(site, params.request.method, params.request.params, deadline, valid);
      response = { id, jsonrpc: '2.0' as const, result };
    } catch (error) {
      const failure = error instanceof RequestError ? error : new RequestError(-32603, 'Wallet request failed');
      response = { id, jsonrpc: '2.0' as const, error: { code: failure.code, message: failure.message } };
    }
    await wallet.respondSessionRequest({ topic, response }).catch(ended);
  }
  function deleted(event: WalletKitTypes.SessionDelete) {
    if (event.topic === topic) ended();
  }
  function valid() {
    const session = wallet.getActiveSessions()[topic];
    const ns = session?.namespaces.eip155;
    return !stopped && !!session && !!ns && !localStorage.getItem(revoked(topic)) &&
      session.expiry * 1000 > Date.now() && new URL(session.peer.metadata.url).origin === site &&
      ns.accounts.length === 1 && ns.accounts[0] === chain + ':' + address &&
      [...permitted].every(method => ns.methods.includes(method));
  }
  const timer = setInterval(() => {
    if (topic && !valid()) ended();
  }, 1000);
  function stop(remove = true) {
    clearInterval(timer);
    stopped = true;
    wallet.off('session_proposal', proposal);
    wallet.off('session_request', request);
    wallet.off('session_delete', deleted);
    if (topic && remove) void forget(topic).catch(() => {});
  }
  wallet.on('session_proposal', proposal);
  wallet.on('session_request', request);
  wallet.on('session_delete', deleted);
  try {
    if (restoring) {
      topic = uri;
      const session = wallet.getActiveSessions()[topic]!;
      site = new URL(session.peer.metadata.url).origin;
      for (const method of session.namespaces.eip155!.methods) {
        if (methods.includes(method)) permitted.add(method);
      }
      if (!site.startsWith('https://') || !valid() || !permitted.size || !approve(site, [...permitted]))
        throw new RequestError(4001, 'Session restoration declined');
      const queued = wallet.getPendingSessionRequests();
      active = true;
      for (const pending of queued) {
        if (pending.topic === topic) {
          seen.add(pending.id);
          await wallet.respondSessionRequest({ topic, response: { id: pending.id, jsonrpc: '2.0',
            error: { code: 4100, message: 'Wallet was inactive. Submit a fresh request.' } } });
        }
      }
    } else await wallet.pair({ uri });
    return stop;
  } catch (error) {
    stop(false);
    throw error;
  }
}
