'use client';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatUnits, type HederaChain } from '@qd/blockchain';
import { useEffect, useRef, useState } from 'react';
import { useMeta, useSession } from '@/lib/store';
import { vault } from '@/lib/vault-client';
import { holding, ownedSerials, prepareHts } from '@/lib/hts-policy';
import { tokenHistory, reconcile, type PendingHts } from '@/lib/hts-records';
import { submitHts } from '@/lib/hts-submit';
import { tokenRelationships } from '@/lib/hts';

export function HederaTokens({ chain, account, index }: { chain: HederaChain; account: string; index: number }) {
  const network = 'hedera-' + chain;
  const storage = 'chamelo:hts:v1:' + network + ':' + account;
  const saved = useMeta(s => s.importedTokens[network]);
  const setToken = useMeta(s => s.setToken);
  const [input, setInput] = useState('');
  const [token, select] = useState('');
  const [recipient, setRecipient] = useState('');
  const [amount, setAmount] = useState('');
  const [message, report] = useState('');
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<PendingHts | null>(null);
  const running = useRef(false);
  const alive = useRef(true);
  const qc = useQueryClient();
  useEffect(() => {
    alive.current = true;
    function restore() {
      try { setPending(JSON.parse(localStorage.getItem(storage) ?? 'null')); }
      catch { report('Cannot read pending transfers. Signing unavailable.'); }
    }
    restore();
    window.addEventListener('storage', restore);
    return () => { alive.current = false; window.removeEventListener('storage', restore); };
  }, [storage]);
  const detail = useQuery({
    queryKey: ['hts-token', chain, account, token], enabled: !!token, retry: false,
    queryFn: () => holding(chain, account, token),
  });
  const history = useInfiniteQuery({
    queryKey: ['hts-history', chain, account, token], enabled: !!detail.data && !!token, retry: false,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => tokenHistory(chain, account, token, pageParam),
    getNextPageParam: page => page.next,
  });
  const movements = history.data?.pages.flatMap(page => page.items) ?? [];
  const asset = detail.isError ? undefined : detail.data;
  const serials = useQuery({ queryKey: ['hts-nfts', chain, account], enabled: false,
    queryFn: () => ownedSerials(chain, account), retry: false });
  const field = 'w-full rounded-xl border border-line bg-sunken p-3';
  const button = 'rounded-xl border border-line px-3 py-2 disabled:opacity-50';
  function choose(id: string) {
    select(id);
    setRecipient('');
    setAmount('');
    report('');
    void qc.invalidateQueries({ queryKey: ['hts-token', chain, account, id] });
  }
  async function check(p: PendingHts) {
    const result = await reconcile(p);
    if (JSON.parse(localStorage.getItem(storage) ?? 'null')?.hash === p.hash) localStorage.removeItem(storage);
    setPending(null);
    report((p.receipt ? 'Receipt and Mirror' : 'Mirror record only') + ' · ' + result.status + ' · ' +
      p.transactionId + ' · Fee ' + formatUnits(result.fee, 8) + ' test HBAR');
    for (const key of ['hts-relationships', 'hts-token', 'hts-history', 'holdings', 'activity'])
      void qc.invalidateQueries({ queryKey: [key] });
    void query.refetch();
    if (p.nftSerial !== undefined) void serials.refetch();
  }
  async function run() {
    if (running.current || chain !== 'testnet') return;
    running.current = true;
    setBusy(true);
    report('Checking Testnet…');
    let submitted = !!pending;
    try {
      if (pending) { await check(pending); return; }
      if (!asset || !navigator.locks) throw Error('Token details or browser transaction lock unavailable');
      await navigator.locks.request(storage, { ifAvailable: true }, async lock => {
        const guard = () => {
          const state = useMeta.getState();
          const session = useSession.getState();
          if (!lock || localStorage.getItem(storage)) throw Error('Resolve the pending transaction first');
          if (!alive.current || state.selectedIndex !== index || state.networkId !== network ||
              session.status !== 'unlocked' || !session.backedUp) throw Error('Unlock and back up the selected wallet first');
        };
        guard();
        const { publicKey } = await vault.call('hederaPublicKey', { index });
        const p = await prepareHts(account, publicKey, token, asset.relationship ? recipient.trim() : null,
          amount, asset.decimals, asset.nft);
        guard();
        if (asset.symbol !== p.symbol) throw Error('Token symbol changed. Refresh first.');
        if (!window.confirm([
          'Hedera Testnet · ' + (p.recipient ? asset.nft ? 'Send NFT?' : 'Send tokens?' : 'Associate token?'),
          'Individual account and fee payer ' + account, 'Token ' + token + ' · ' + p.symbol + ' · ' + p.decimals + ' decimals',
          p.nftSerial ? 'Transfer serial #' + p.nftSerial + ' to ' + p.recipient + '. No allowance granted.' :
          p.recipient ? 'Send ' + formatUnits(BigInt(p.amount), p.decimals) + ' (' + p.amount + ' units) to ' + p.recipient :
            'Association only. KYC or freeze restrictions may still apply.',
          p.automatic ? 'Sender pays for recipient auto-association.' : 'No automatic association expected.',
          'Custom token fees: none. Verify the token ID independently.',
          'Estimated fee ' + formatUnits(BigInt(p.estimate), 8) + ' test HBAR',
          'Maximum network fee ' + formatUnits(BigInt(p.maxFee), 8) + ' test HBAR. Failed transactions can incur fees.',
        ].join('\n'))) { report('Cancelled'); return; }
        const record = await submitHts(p, index, guard, value => {
          localStorage.setItem(storage, JSON.stringify(value));
          submitted = true;
          setPending(value);
          report('Waiting for receipt and Mirror indexing…');
        });
        if ('rejection' in record) {
          if (JSON.parse(localStorage.getItem(storage) ?? 'null')?.hash === record.hash) localStorage.removeItem(storage);
          setPending(null);
          report('Node rejected the transaction before consensus · ' + record.rejection);
          return;
        }
        setAmount('');
        await check(record);
      });
    } catch (error) {
      report(submitted ? 'Unreconciled. Check the transaction ID before retrying. Do not resend.' :
        error instanceof Error ? error.message : 'Review unavailable');
    } finally { running.current = false; setBusy(false); }
  }
  const query = useQuery({
    queryKey: ['hts-relationships', chain, account],
    queryFn: ({ signal }) => tokenRelationships(chain, account, signal),
    enabled: false, retry: false,
  });
  return <section className="mb-4 rounded-3xl border border-line bg-surface p-4 text-sm">
    <h2 className="font-semibold">Hedera tokens · {chain === 'testnet' ? 'individual Testnet' : 'read only'}</h2>
    <p className="my-2 text-muted">Check associated token balances and NFT counts for {account} on {chain}. Mirror Node updates may lag.</p>
    <button className="rounded-xl border border-line px-3 py-2" disabled={query.isFetching}
      onClick={() => void query.refetch()}>{query.isFetching ? 'Checking…' : 'Check token balances'}</button>
    <div aria-live="polite">
      {query.isError ? <p>Token balances unavailable. Try again later.</p> : query.data && !query.isFetching && <>
        {!query.data.tokens.length && <p>No associations returned.</p>}
        {query.data.tokens.map(row => <p className="mt-2 break-all" key={row.token}>
          <button disabled={busy} className="underline" onClick={() => choose(row.token)}>{row.token}</button> · {row.amount ?? 'Balance unavailable'}{row.automatic && ' · Auto-associated'}
          {row.frozen && ' · Frozen'}{row.kycRequired && ' · KYC required'}
        </p>)}
        {query.data.more && <p>Showing the first 25 associations only.</p>}
      </>}
    </div>
    <fieldset disabled={busy} className="mt-4 space-y-3">
      <button className={button} disabled={serials.isFetching} onClick={() => void serials.refetch()}>Discover NFTs · first 100</button>
      {serials.isError ? <p>NFT list unavailable</p> : serials.data?.map(row =>
        <button className={button} key={row.token + ':' + row.serial}
          onClick={() => { choose(row.token); setAmount(row.serial); }}>{row.token} #{row.serial}</button>)}
      {serials.data?.length === 0 && <p>No NFTs returned.</p>}
      <input className={field} aria-label="Token ID" placeholder="Token ID · 0.0.…" value={input} onChange={e => setInput(e.target.value)} />
      <button className={button} disabled={!input.trim()} onClick={() => choose(input.trim())}>Inspect token</button>
      {saved?.map(id => <button key={id} className={button} onClick={() => choose(id)}>{id}</button>)}
      {detail.isFetching && <p>Checking token…</p>}
      {detail.isError && <p>Unable to verify token metadata and balance.</p>}
      {asset && <>
        <p className="break-all">{asset.name} ({asset.symbol}) · {asset.token} · {asset.decimals} decimals</p>
        <p>Verify the ID independently. Anyone can copy a name or symbol.</p>
        <button className={button} disabled={!saved?.includes(token) && (saved?.length ?? 0) >= 20}
          onClick={() => setToken(network, token, !saved?.includes(token))}>
          {saved?.includes(token) ? 'Hide saved token' : 'Import on this network'}</button>
        <p>{asset.relationship ? 'Associated · ' + formatUnits(asset.relationship.balance, asset.decimals) +
          ' ' + asset.symbol : 'Not associated'}</p>
        {!asset.active && <p>Paused or unavailable</p>}
        {!asset.feeFree && <p>Read only · custom fees or royalties are present, changeable or unknown.</p>}
        {asset.relationship?.frozen && <p>Frozen or freeze status unknown</p>}
        {asset.relationship?.needsKyc && <p>KYC unavailable or required</p>}
        {chain === 'testnet' && !pending && asset.active && asset.feeFree &&
          !asset.relationship?.frozen && !asset.relationship?.needsKyc && <>
          {asset.relationship && <>
            <input className={field} placeholder="Recipient account · 0.0.…" aria-label="Recipient account" value={recipient} onChange={e => setRecipient(e.target.value)} />
            <input className={field} placeholder={asset.nft ? 'NFT serial number' : 'Token amount'} aria-label={asset.nft ? 'NFT serial number' : 'Token amount'} inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} />
          </>}
          <button className={button} onClick={() => void run()}>{asset.relationship ? 'Review transfer' : 'Review association'}</button>
        </>}
        <h3>Token movements · newest first</h3>
        {history.isError ? <p>History unavailable</p> : history.isPending ? <p>Loading…</p> :
          movements.length ? movements.map(row => <p key={row.time + ':' + row.serial} className="break-all">
            {row.serial && <>#{row.serial} · {row.amount < 0 ? 'To' : 'From'} {row.peer} · </>}
            {formatUnits(row.amount, asset.decimals)} {asset.symbol} · {row.id}</p>) : <p>No matching movements in this window.</p>}
        {history.hasNextPage && <button className={button} disabled={history.isFetching}
          onClick={() => void history.fetchNextPage()}>Check 100 older account transactions</button>}
      </>}
      {pending && chain === 'testnet' && <p className="break-all">{pending.transactionId} · {pending.receipt ?? 'Receipt unknown'}
        <button className={button} onClick={() => void run()}>Check Mirror record</button></p>}
    </fieldset>
    <p className="break-all" role="status">{message}</p>
  </section>;
}
