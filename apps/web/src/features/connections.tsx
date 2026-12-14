'use client';
import { useEffect, useRef, useState } from 'react';
import { formatEther, getAddress, type Hex } from 'viem';
import { useEvmAdapter, useNetwork } from '@/lib/hooks';
import { useMeta, useSelectedAccount, useSession } from '@/lib/store';
import { vault } from '@/lib/vault-client';
import { getApi } from '@/lib/api';
import { useQueryClient } from '@tanstack/react-query';
import { localOrigin, methods, parsePayment, parseRequest, RequestError } from '@/lib/dapp';
import { forget, pair, savedSessions } from '@/lib/pair';
import { reviewMail } from '@qd/wallet-core';

export function Connections() {
  const account = useSelectedAccount();
  const network = useNetwork();
  const unlocked = useSession(s => s.status === 'unlocked' && s.backedUp);
  return account && network.id === 'sepolia' && unlocked
    ? <Panel key={account.address} address={getAddress(account.address)} index={account.index} />
    : <p>Choose an individual account and Ethereum Sepolia in the wallet header. Back up and unlock your wallet to connect.</p>;
}

function Panel({ address, index }: { address: Hex; index: number }) {
  const adapter = useEvmAdapter();
  const queries = useQueryClient();
  const frame = useRef<HTMLIFrameElement>(null);
  const [input, setInput] = useState('');
  const [status, setStatus] = useState('Disconnected');
  const [demo, setDemo] = useState(false);
  const [sessions, setSessions] = useState<Awaited<ReturnType<typeof savedSessions>>>([]);
  const [connected, setConnected] = useState('');
  function report(error: unknown) {
    setStatus(previous => previous.startsWith('Submitting') && !(error instanceof RequestError) ? previous :
      error instanceof RequestError ? error.message : 'Request failed. Check the network and wallet.');
  }
  function refresh() {
    void savedSessions(address).then(setSessions).catch(report);
  }
  const disconnect = useRef(() => {});
  const submit = useRef(async (_uri: string) => {});

  useEffect(() => {
    let alive = true;
    let busy = false;
    let epoch = 0;
    let origin = '';
    let expires = 0;
    const initialClose = (_remove?: boolean) => {};
    let close = initialClose;
    const hashes = new Set<string>();
    const current = () => {
      const meta = useMeta.getState();
      const session = useSession.getState();
      return alive && session.status === 'unlocked' && session.backedUp &&
        meta.networkId === 'sepolia' && meta.selectedIndex === index &&
        meta.accounts.some(a => a.index === index && a.address.toLowerCase() === address.toLowerCase());
    };
    function revoke(remove = true) {
      epoch++;
      expires = 0;
      origin = '';
      hashes.clear();
      const stop = close;
      close = initialClose;
      stop(remove);
      frame.current?.contentWindow?.postMessage({ type: 'disconnect' }, localOrigin);
      if (alive) {
        setConnected('');
        setSessions([]);
        setStatus('Disconnected');
      }
    }
    disconnect.current = revoke;
    function connect(site: string, permissions = methods) {
      if (!current() || origin || busy || !window.confirm(site + '\nConnect ' + address +
        ' on Sepolia for up to 10 minutes?\nRequested permissions\n' + permissions.join('\n'))) return false;
      if (!current()) return false;
      origin = site;
      expires = Date.now() + 600000;
      setConnected(site);
      setStatus('Connected to ' + site);
      return true;
    }
    async function execute(site: string, method: string, params: unknown, deadline = Infinity, authorized = () => true) {
      const version = epoch;
      function check() {
        if (!current() || !authorized() || version !== epoch || Date.now() >= deadline ||
            (site && (site !== origin || Date.now() >= expires))) throw new RequestError(4100, 'Locked, disconnected or expired');
      }
      check();
      if (busy) throw new RequestError(-32002, 'Another request is pending');
      busy = true;
      try {
        const request = site ? parseRequest(method, params, address) : parsePayment(String(params), address);
        const account = { id: 'hd-' + index, hdIndex: index };
        const title = (site || 'Pasted payment URI') + '\nEthereum Sepolia · 11155111\nFrom ' + address + '\n';
        if (request.kind === 'message' || request.kind === 'typed') {
          let description;
          try {
            description = request.kind === 'typed'
              ? 'Sign EIP-712 Mail? This signature can be replayed.\n' + JSON.stringify(reviewMail(request.json, address), null, 2)
              : 'Sign this exact text? This may grant access on other networks.\n\n' + request.message;
          } catch {
            throw new RequestError(-32602, 'Only validated Sepolia EIP-712 Mail messages are supported');
          }
          if (!window.confirm(title + description)) throw new RequestError(4001, 'Signature declined');
          const payload = request.kind === 'typed'
            ? { kind: 'evm-typed-mail' as const, from: address, json: request.json }
            : { kind: 'evm-personal-message' as const, from: address, message: request.bytes };
          check();
          const confirmation = await vault.call('issueConfirmation', { payload });
          check();
          const result = await vault.call('sign', { account, payload, confirmation });
          check();
          if (result.kind !== 'evm-personal' && result.kind !== 'evm-typed-mail') throw Error();
          return result.signature;
        }
        await adapter.getChainStatus();
        check();
        if (request.kind === 'receipt') {
          if (!hashes.has(request.hash)) throw Error();
          const receipt = await adapter.client.request({ method: 'eth_getTransactionReceipt', params: [request.hash] });
          check();
          return receipt;
        }
        const asset = adapter.listAssets().find(a => a.kind === 'native')!;
        const intent = { from: address, to: request.to, asset, amount: request.value };
        const code = await adapter.client.request({ method: 'eth_getCode', params: [request.to, 'latest'] });
        if (code !== '0x') throw new RequestError(4200, 'Only verified empty-code destinations are supported');
        const quote = await adapter.estimateFee(intent);
        const fee = quote.options.market;
        const unsigned = await adapter.buildTransaction(intent, fee);
        const review = adapter.describe(unsigned);
        if (review.amount !== request.value || getAddress(review.to) !== request.to ||
            unsigned.warnings.length || unsigned.tx.chainId !== 11155111)
          throw new RequestError(4100, 'Transaction review mismatch or nonce warning');
        if (await adapter.getBalance(address) < request.value + fee.maxFee)
          throw new RequestError(-32000, 'Insufficient Sepolia ETH for amount and maximum fee');
        check();
        if (!window.confirm(title + 'Send ' + formatEther(request.value) + ' ETH to\n' + request.to +
          '\nMaximum fee ' + formatEther(fee.maxFee) + ' ETH\nMaximum total ' + formatEther(request.value + fee.maxFee) +
          ' ETH\nNonce ' + unsigned.tx.nonce + ' · No calldata')) throw new RequestError(4001, 'Payment declined');
        await adapter.getChainStatus();
        const payload = adapter.signingPayload(unsigned);
        check();
        const confirmation = await vault.call('issueConfirmation', { payload });
        check();
        if (Date.now() - quote.quotedAt > 30000) throw new RequestError(-32000, 'Fee quote expired. Request a fresh payment.');
        const sig = await vault.call('sign', { account, payload, confirmation });
        check();
        const signed = adapter.assembleSigned(unsigned, sig);
        if (alive) setStatus('Submitting ' + signed.hash + '. Check history before retrying.');
        const hash = await adapter.broadcastTransaction(signed, check).catch(error => {
          if (error instanceof RequestError) throw error;
          throw new RequestError(-32000, 'Broadcast unconfirmed. Check ' + signed.hash + ' before retrying.');
        });
        const tx = { hash, networkId: 'sepolia', from: address, to: request.to, assetId: asset.id,
          amount: request.value.toString(), createdAt: Date.now(), nonce: unsigned.tx.nonce };
        useMeta.getState().upsertLocalTx({ ...tx, status: 'pending' });
        const accountId = useMeta.getState().accounts.find(a => a.index === index &&
          a.address.toLowerCase() === address.toLowerCase())?.apiId;
        if (accountId && useSession.getState().apiOnline) {
          void getApi().then(api => api.trackTransaction({ accountId, networkId: tx.networkId,
            hash, from: address, to: tx.to, amount: tx.amount, assetId: tx.assetId, nonce: tx.nonce }))
            .catch(() => undefined);
        }
        void adapter.waitForFinal(hash).then(final => {
          if (!useMeta.getState().localTxs.some(item => item.hash === hash)) return;
          useMeta.getState().upsertLocalTx({ ...tx, status: final.status,
            ...(final.fee !== undefined ? { fee: final.fee.toString() } : {}) });
          void queries.invalidateQueries({ queryKey: ['holdings'] });
          if (alive) setStatus(hash + ' · ' + final.status);
        }).catch(() => {});
        check();
        if (site) hashes.add(hash);
        setStatus('Pending ' + hash);
        return hash;
      } catch (error) {
        if (error && typeof error === 'object' && 'code' in error && error.code === 'CHAIN_MISMATCH') {
          const mismatch = new RequestError(4901, 'RPC network mismatch. Select Ethereum Sepolia.');
          if (alive && version === epoch) report(mismatch);
          throw mismatch;
        }
        if (alive && version === epoch) report(error);
        throw error;
      } finally {
        busy = false;
      }
    }

    function receive(event: MessageEvent) {
      if (event.origin !== localOrigin || event.source !== frame.current?.contentWindow || !event.data) return;
      const { id, method, params } = event.data;
      if (!Number.isSafeInteger(id) || typeof method !== 'string') return;
      const reply = (result: unknown, error = false) =>
        frame.current?.contentWindow?.postMessage({ id, result, error }, localOrigin);
      if (method === 'eth_requestAccounts') {
        if (origin || close !== initialClose) return reply(null, true);
        return connect(localOrigin) ? reply([address]) : reply(null, true);
      }
      void execute(localOrigin, method, params).then(result => reply(result), () => reply(null, true));
    }
    submit.current = async uri => {
      if (uri.startsWith('wc:') || /^[a-f0-9]{64}$/.test(uri)) {
        revoke();
        const version = epoch;
        setStatus('Waiting for verified proposal');
        const stop = await pair(uri, address, (site, permissions) => version === epoch && connect(site, permissions),
          (site, method, params, deadline, authorized) => {
            if (version !== epoch) throw Error();
            return execute(site, method, params, deadline, authorized);
          }, () => { if (version === epoch) revoke(); });
        if (version === epoch) close = stop;
        else stop();
      } else await execute('', '', uri);
    };
    if (process.env.NODE_ENV === 'development') window.addEventListener('message', receive);
    const timer = setInterval(() => { if (origin && Date.now() >= expires) revoke(); }, 1000);
    return () => {
      alive = false;
      revoke(false);
      clearInterval(timer);
      window.removeEventListener('message', receive);
    };
  }, [address, index, adapter, queries]);

  return <section className="my-6 space-y-4 rounded-2xl border border-line p-4">
    <h2 className="font-semibold">Individual wallet · Sepolia</h2>
    <p className="break-all text-sm">{address}</p>
    {connected ? <p className="break-all">Connected to {connected}</p> : <>
      <button onClick={refresh}>Find saved WalletConnect sessions</button>
      {sessions.map(session => <div key={session.topic} className="space-x-3">
        <p>{session.origin} · expires {new Date(session.expiry * 1000).toLocaleString()}</p>
        <button onClick={() => void submit.current(session.topic).catch(report)}>Review and resume</button>
        <button onClick={() => void forget(session.topic).then(refresh).catch(report)}>Revoke</button>
      </div>)}
    </>}
    <input className="w-full rounded-xl bg-sunken p-3" type="password" autoComplete="off"
      placeholder="WalletConnect or ethereum: URI" value={input} onChange={e => setInput(e.target.value)} />
    <div className="flex flex-wrap gap-4">
      <button onClick={() => {
        setInput('');
        void submit.current(input).catch(report);
      }}>Review URI</button>
      <button onClick={() => disconnect.current()}>Disconnect</button>
      {process.env.NODE_ENV === 'development' &&
        <button onClick={() => { disconnect.current(); setDemo(!demo); }}>Toggle local test app</button>}
    </div>
    <p role="status" className="break-all">{status}</p>
    {process.env.NODE_ENV === 'development' && demo && <iframe ref={frame} title="Local test app" onLoad={() => disconnect.current()} sandbox="allow-scripts allow-same-origin"
      className="h-80 w-full" src={localOrigin} />}
  </section>;
}
