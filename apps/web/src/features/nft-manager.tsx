'use client';
import { useEffect, useRef, useState } from 'react';
import { getAddress, isHash, zeroAddress, type Hex } from 'viem';
import { formatUnits } from '@qd/blockchain';
import { inspectNft, nftUri, recentNfts, verifyNftReceipt, type NftAction, type NftInfo, type NftRequest } from '@qd/evm';
import { useEvmAdapter } from '@/lib/hooks';
import { useMeta, useSession, type AccountMeta } from '@/lib/store';
import { nftPreview } from '@/lib/nft-media';
import { vault } from '@/lib/vault-client';

type Pending = {hash:Hex; request:NftRequest; balance:string; standard:string};
const field = 'w-full rounded-xl border border-line bg-sunken p-3';
const button = 'rounded-xl border border-line px-3 py-2 disabled:opacity-50';

export function NftManager({account}:{account:AccountMeta}) {
  const adapter=useEvmAdapter(), network=adapter.network, owner=getAddress(account.address);
  const scope='nft:'+network.id+':'+owner;
  const storage='chamelo:pending:'+scope;
  const saved=useMeta(s=>s.importedTokens[scope]);
  const setToken=useMeta(s=>s.setToken);
  const [collection,setCollection]=useState(''), [id,setId]=useState(''), [operator,setOperator]=useState('');
  const [recipient,setRecipient]=useState(''), [quantity,setQuantity]=useState('1');
  const [info,setInfo]=useState<NftInfo>(), [preview,setPreview]=useState<{name:string;src?:string}>();
  const [items,setItems]=useState<Awaited<ReturnType<typeof recentNfts>>>([]);
  const [message,report]=useState(''), [hash,setHash]=useState(''), [pending,setPending]=useState(false);
  const [busy,setBusy]=useState(false), running=useRef(false), generation=useRef(0);
  useEffect(()=>{
    function restore() {
      try {
        const raw=localStorage.getItem(storage);
        setPending(raw!==null);
        if (raw) { const h=JSON.parse(raw).hash; if (typeof h==='string' && isHash(h)) setHash(h); }
      } catch { setPending(true); report('Check saved transactions before signing.'); }
    }
    restore(); window.addEventListener('storage',restore);
    return ()=>{generation.current++;window.removeEventListener('storage',restore);};
  },[adapter,storage]);
  function reset() {
    setInfo(undefined);setPreview(undefined);setRecipient('');setQuantity('1');report('');
  }
  function query() { return {owner,collection:collection.trim(),id:id.trim(),operator:operator.trim()}; }
  async function run(task:(guard:()=>void)=>Promise<string>) {
    if (running.current) return;
    const version=generation.current;
    const guard=()=>{
      const meta=useMeta.getState(),session=useSession.getState();
      if (version!==generation.current || session.status!=='unlocked' || meta.networkId!==network.id ||
          meta.selectedIndex!==account.index || !meta.accounts.some(a=>a.index===account.index && a.address===account.address))
        throw Error('Wallet changed');
    };
    running.current=true;setBusy(true);report('Verifying on '+network.name+'…');
    try {
      guard();await adapter.getChainStatus();guard();
      const result=await task(guard);guard();report(result);
    } catch {
      report('Unable to verify this request. Check network, ownership, permissions and fee balance. Only embedded or IPFS JSON and PNG previews are supported.');
    } finally {running.current=false;setBusy(false);}
  }
  async function finish(record:Pending,guard:()=>void) {
    const {hash,request}=record;
    if (!isHash(hash) || request.owner!==owner) throw Error('Invalid record');
    const final=await adapter.waitForFinal(hash,{timeoutMs:45000});
    guard();
    if (final.status!=='failed' && final.status!=='confirmed') return 'Pending. Check again before resending.';
    if (final.status==='confirmed') {
      const current=await inspectNft(adapter.client,request);
      if (current.standard!==record.standard) throw Error('Collection changed');
      const after=await verifyNftReceipt(adapter.client,hash,{...current,balance:BigInt(record.balance)},request);
      guard();setInfo(after);setCollection(request.collection);setId(request.id);setOperator(request.operator??'');
      setPreview(undefined);setItems([]);
    }
    if (JSON.parse(localStorage.getItem(storage)??'null')?.hash===hash) {
      localStorage.removeItem(storage);setPending(false);
    }
    return final.status==='failed'?'Reverted. Fees may apply.':'Confirmed. Event and current state verified.';
  }
  function review(action:NftAction) {
    if (!info) return;
    const request={...query(),action,recipient:recipient.trim(),quantity};
    void run(async check=>navigator.locks.request(storage,{ifAvailable:true},async lock=>{
      function guard() {
        check();
        if (!lock || localStorage.getItem(storage) || !useSession.getState().backedUp) throw Error('Signing unavailable');
      }
      guard();
      const plan=await adapter.prepareNft(request);
      const same=(x:NftInfo)=>x.standard===info.standard && x.balance===info.balance && x.approved===info.approved &&
        x.authorized===info.authorized && x.operator===info.operator && x.collection===info.collection && x.id===info.id;
      if (!same(plan.info)) return 'Ownership or permission changed. Inspect again.';
      const operation=action==='transfer'?'Send '+quantity+' to '+getAddress(request.recipient):
        action==='clear'?'Remove token approval for '+info.approved:'Revoke ALL collection access for '+info.operator;
      guard();
      if (!window.confirm([operation+'?',network.name+' · chain '+network.chainId,'From '+owner,
        info.standard+' '+info.collection+' #'+info.id,'Current balance '+info.balance,
        'No new permission. Unverified contracts can misrepresent behavior.',
        'Maximum fee '+formatUnits(plan.fee.maxFee,network.nativeCurrency.decimals)+' '+network.nativeCurrency.symbol,
        'Nonce '+plan.unsigned.tx.nonce].join('\n'))) return 'Cancelled.';
      const fresh=()=>{guard();if(Date.now()-plan.quotedAt>30000) throw Error('Review expired');};
      fresh();await adapter.getChainStatus();
      if (!same(await inspectNft(adapter.client,request)) ||
          await adapter.client.getTransactionCount({address:owner,blockTag:'pending'})!==plan.unsigned.tx.nonce)
        return 'State changed. Inspect again.';
      fresh();
      const payload=adapter.signingPayload(plan.unsigned);
      const confirmation=await vault.call('issueConfirmation',{payload});
      fresh();
      const sig=await vault.call('sign',{payload,confirmation,account:{id:account.apiId??'hd-'+account.index,hdIndex:account.index}});
      const signed=adapter.assembleSigned(plan.unsigned,sig);
      fresh();
      const record={hash:signed.hash as Hex,request,balance:String(info.balance),standard:info.standard};
      localStorage.setItem(storage,JSON.stringify(record));
      setHash(record.hash);setPending(true);
      try {
        await adapter.broadcastTransaction(signed,check);
        return await finish(record,check);
      } catch {return 'Unreconciled. Check the hash and collection before retrying. Do not resend.';}
    }));
  }
  function scan(history:boolean) {
    void run(async guard=>{
      const rows=await recentNfts(adapter.client,owner,history?getAddress(collection.trim()):undefined);
      guard();setItems(rows.slice(0,50));
      return 'Last 500 blocks · showing '+Math.min(50,rows.length)+' of '+rows.length+' movements. Inspect to confirm ownership.';
    });
  }
  const key=info?.collection.toLowerCase()+':'+info?.id;
  return <details className="mb-4 rounded-2xl border border-line bg-surface p-4 text-sm">
    <summary className="cursor-pointer font-semibold">Collectibles · ERC-721 and ERC-1155</summary>
    <fieldset disabled={busy} className="mt-4 space-y-3 break-all">
      <p>{network.name} · {owner}</p>
      <button className={button} onClick={()=>scan(false)}>Discover recent incoming NFTs</button>
      {saved?.map(item=><button className={button} key={item} onClick={()=>{
        const [c,i]=item.split(':');reset();setCollection(c??'');setId(i??'');setOperator('');
      }}>{item}</button>)}
      <input className={field} aria-label="NFT contract" placeholder="Collection contract" value={collection} onChange={e=>{reset();setCollection(e.target.value);}}/>
      <input className={field} aria-label="Token ID" placeholder="Token ID (decimal)" value={id} onChange={e=>{reset();setId(e.target.value);}}/>
      <input className={field} aria-label="Operator" placeholder="Optional operator address to check" value={operator} onChange={e=>{reset();setOperator(e.target.value);}}/>
      <button className={button} onClick={()=>void run(async guard=>{
        reset();const result=await inspectNft(adapter.client,query());guard();setInfo(result);
        return 'Verify the collection address independently. Contract responses are untrusted.';
      })}>Inspect ownership and permissions</button>
      <button className={button} disabled={!collection} onClick={()=>scan(true)}>Collection history</button>
      {items.map((m,i)=><p key={i}><button className="underline" onClick={()=>{
        reset();setCollection(m.collection);setId(String(m.id));setOperator('');
      }}>{m.collection} #{String(m.id)}</button> · {String(m.quantity)} · {m.from} → {m.to} · {m.hash}</p>)}
      {info && <>
        <p>{info.standard} · {info.collection} #{String(info.id)} · Owned {String(info.balance)}</p>
        {info.operator && <p>{info.operator} · collection permission {info.authorized?'granted':'absent'}</p>}
        {info.authorized && <button className={button} disabled={pending} onClick={()=>review('revoke')}>Review operator revocation</button>}
        {info.balance>0n && <>
          <button className={button} disabled={!saved?.includes(key) && (saved?.length??0)>=50}
            onClick={()=>setToken(scope,key,!saved?.includes(key))}>{saved?.includes(key)?'Hide NFT':'Import NFT'}</button>
          <button className={button} onClick={()=>void run(async guard=>{
            const data=await nftPreview(await nftUri(adapter.client,info),info.id);
            guard();setPreview(data);return 'Unverified metadata';
          })}>Load preview · ipfs.io may see your IP</button>
          {preview && <p>{preview.name}{preview.src && <img alt="Unverified collectible" width={160} src={preview.src}/>}</p>}
          {info.standard==='ERC-721' && <p>Token approval · {info.approved===zeroAddress?'none':info.approved}</p>}
          {info.approved!==zeroAddress && <button className={button} disabled={pending} onClick={()=>review('clear')}>Review token approval removal</button>}
          <input className={field} placeholder="Recipient address" aria-label="NFT recipient" value={recipient} onChange={e=>setRecipient(e.target.value)}/>
          {info.standard==='ERC-1155' && <input className={field} aria-label="Quantity" value={quantity} onChange={e=>setQuantity(e.target.value)}/>}
          <button className={button} disabled={pending||!recipient} onClick={()=>review('transfer')}>Review safe transfer</button>
        </>}
      </>}
      {hash && <p>Transaction · {hash}</p>}
      {pending && <button className={button} onClick={()=>void run(guard=>finish(JSON.parse(localStorage.getItem(storage)!),guard))}>Check saved transaction</button>}
    </fieldset>
    <p role="status">{message}</p>
  </details>;
}
