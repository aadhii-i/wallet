// Disposable local test only. Browser contexts have real worker, crypto and HTTP
// state. The runner carries fixture recovery material in memory, never to the API.
// Never enable traces, persistent profiles or request body logging for this run.
import {createHash} from 'node:crypto';
import {chromium} from '@playwright/test';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {bech32} from '../../../node_modules/.pnpm/@scure+base@2.4.0/node_modules/@scure/base/index.js';
const root=resolve(process.argv[2]);
const cookie=readFileSync(resolve(root,'core/regtest/.cookie'),'utf8').trim();
async function rpc(method,...params){
 const res=await fetch('http://127.0.0.1:28443/',{method:'POST',headers:{Authorization:'Basic '+Buffer.from(cookie).toString('base64')},body:JSON.stringify({jsonrpc:'2.0',method,params,id:1})});
 const {result,error}=await res.json();if(error)throw Error('Core '+method+' '+error.code);return result;
}
function check(x,label){if(!x)throw Error(label)}
check((await rpc('getblockchaininfo')).chain==='regtest' && (await rpc('getnetworkinfo')).version===320100,'Core version or chain');
const server=createServer((req,res)=>{
 const path=req.url==='/'?'index.html':req.url.slice(1);
 if(!/^(index.html|app.js|assets\/[a-zA-Z0-9_-]+\.js)$/.test(path)){res.writeHead(404).end();return}
 res.setHeader('content-type',path.endsWith('.js')?'text/javascript':'text/html');
 res.end(readFileSync(resolve(root,'site',path)));
});
await new Promise(ok=>server.listen(23100,'127.0.0.1',ok));
const browser=await chromium.launch({headless:true,args:['--disable-background-timer-throttling']});
console.log('Chromium',browser.version());
const calls=[], relay=[], sizes={}, needles=[],responses=[],pending=[];
const bytes={dkgUp:0,dkgDown:0,relayDown:0};
let lostResponses=0,phase='setup',previous;
const historyRows=[];
function observe(text){
 responses.push(text);
 if(!text.startsWith('{'))return;
 const obj=JSON.parse(text);
 for(const m of (Array.isArray(obj.messages)?obj.messages:[obj])){
   if(typeof m?.payload==='string')responses.push(Buffer.from(m.payload,'base64url').toString());
 }
}
const traffic={},payloads={},dkg={raw:0,repeat:0,rows:0},roundBytes={};
function measurePost(kind,inner,body,payload){
 const pkt=JSON.parse(inner);
 const s=payloads[kind]??={n:0,plain:0,crypto:0,packet:0,outer:0,httpBody:0};
 const len=v=>Buffer.from(v,'base64url').length;
 s.n++;
 if(kind==='channel')s.crypto+=len(pkt.verify)+len(pkt.kem);
 else {
   s.plain+=len(pkt.data)-16;
   s.crypto+=len(pkt.signature)+len(pkt.iv)+16+pkt.boxes.flat().reduce((n,b)=>n+len(b),0);
 }
 s.packet+=Buffer.byteLength(inner);
 s.outer+=payload.length;
 s.httpBody+=Buffer.byteLength(body);
}
function measureGet(url,method,b,seen){
 const session=url.searchParams.get('session');
 const group=method==='POST'?'ack':['enrollment','allocations','recent'].includes(session)?session:'signing';
 const s=traffic[group]??={calls:0,bytes:0,rows:0,repeatRows:0,repeatBytes:0,unchanged:0};
 s.calls++;s.bytes+=b.length;
 if(method!=='GET')return;
 const {messages}=JSON.parse(b);
 let fresh=false;
 for(const m of messages){
   s.rows++;
   if(seen.has(m.id)){s.repeatRows++;s.repeatBytes+=Buffer.byteLength(JSON.stringify(m))}
   else {seen.add(m.id);fresh=true}
 }
 if(!fresh)s.unchanged++;
}
async function collect(ps){
 for(const p of ps)for(const [k,v] of Object.entries(await run(p,'stats')))roundBytes[k]=(roundBytes[k]??0)+v;
}
let stage='boot';
async function page(){
 const seen=new Set(), dkgSeen=new Set();
 const ctx=await browser.newContext();
 const p=await ctx.newPage();
 p.on('pageerror',e=>console.log('page error',e.name));
 p.on('request',req=>{
  const url=new URL(req.url());
  if(url.port!=='28181')return;
  const body=req.postData()??'';
  calls.push(body);if(phase==='dkg')bytes.dkgUp+=Buffer.byteLength(body);
  if(url.pathname.includes('/bitcoin/') && body){
    const {kind,payload}=JSON.parse(body),inner=Buffer.from(payload,'base64url').toString();
    measurePost(kind,inner,body,payload);
    relay.push(inner);sizes[kind]=(sizes[kind]??0)+Buffer.byteLength(body);
  }
 });
 p.on('response',r=>{
   const url=new URL(r.url()),step=phase;
   if(url.port==='28181' && r.status()===200 && r.request().method()!=='OPTIONS' && (step==='dkg' || url.pathname.includes('/bitcoin/'))){
     pending.push(Promise.race([r.body(),new Promise((_,fail)=>setTimeout(fail,4000).unref())]).then(b=>{
       if(step==='dkg')bytes.dkgDown+=b.length;
       if(url.pathname.includes('/bitcoin/')){
         bytes.relayDown+=b.length;
         measureGet(url,r.request().method(),b,seen);
       }else if(step==='dkg' && url.pathname.includes('/dkg/') && r.request().method()==='GET'){
         for(const m of JSON.parse(b).messages??[]){
           const raw=Buffer.from(m.payload,'base64url');
           const key=createHash('sha256').update(url.pathname).update(raw).digest('hex');
           dkg.rows++;dkg.raw+=raw.length;
           if(dkgSeen.has(key))dkg.repeat+=raw.length;
           dkgSeen.add(key);
         }
       }
       observe(b.toString());
     }).catch(()=>{lostResponses++}));
   }
 });
 p.on('response',r=>{if(r.status()>=400 && r.status()!==401 && r.status()!==404)console.log('HTTP',r.status(),new URL(r.url()).pathname.split('/').at(-1))});
 await p.goto('http://127.0.0.1:23100/');
 await p.waitForFunction(()=>!!window.q,null,{timeout:8000});
 return p;
}
const run=async(p,op,arg)=>{
 stage=op;
 const r=await p.evaluate(async([op,arg])=>{try{return {value:await window.q[op](arg)}}catch(e){return {error:[e.name,e.code]}}},[op,arg]);
 if(r.error)throw Error(op+' '+r.error.join(' '));return r.value;
};
const same=a=>{check(a.length && a[0] && a.every(x=>x===a[0]),'mismatch '+stage);return a[0]};
const reg=a=>bech32.encode('bcrt',bech32.decode(a).words);
const sats=v=>Math.round(v*1e8);
const mine=(n,address)=>rpc('generatetoaddress',n,reg(address));
let t=Date.now(),rounds=0;
try {
 const users=[],ids=[];
 for(let i=0;i<3;i++){const p=await page();users.push(p);ids.push(await run(p,'init'));console.log('initialized',i)}
 check(new Set(ids).size===3,'independence');
 const [a,b,c]=users,id=await run(a,'create');
 for(const [p,n] of [[b,'Two'],[c,'Three']])await run(p,'join',[await run(a,'invite',[id,n]),n]);
 const all=(ps,op,arg)=>Promise.all(ps.map(p=>run(p,op,arg)));
 phase='dkg';t=Date.now();check(String(await run(a,'start',id))==='2,3','DKG threshold');
 for(;rounds<100;rounds++){
   const states=await all(users,'step',id);
   if(states.every(s=>s==='complete'))break;
   check(!states.includes('failed'),'DKG failed');
 }
 phase='enroll';check(rounds<100,'DKG timeout');console.log('DKG ms',Date.now()-t,rounds);
 const participants=[];for(const p of users)participants.push(await run(p,'setup',id));
 await all(users,'publish');
 const digest=same(await all(users,'digest'));
 await all(users,'pin',digest);
 await all(users,'enroll');
 const policy=same(await all(users,'policy'));
 await all(users,'accept');
 const parties=await all(users,'verify');console.log('pinned',parties);
 needles.push(...await run(a,'pins'));
 const idx=await run(a,'reserve');await all(users,'sync');
 const paths=await all(users,'derive',idx);
 const addr=same(paths.map(x=>x.address));console.log('derive ms',paths.map(x=>x.ms));
 const miner=await run(c,'address',42),recipient=await run(c,'address',41);
 const [block]=await mine(1,addr);
 await mine(100,miner);
 const funding=(await rpc('getblock',block)).tx[0];
 console.log('funding',funding);
 async function coin(txid,vout,branch,addressIndex,script){
   const o=await rpc('gettxout',txid,vout);
   check(o.confirmations>0 && o.scriptPubKey.hex===script,'unspent script');
   return {txid,vout,branch,addressIndex,scriptPubKey:script,confirmations:o.confirmations,coinbase:o.coinbase,value:sats(o.value),previousTx:await rpc('getrawtransaction',txid,false)};
 }
 const first=await coin(funding,0,0,idx,paths[0].script);
 const active=parties.slice(0,2).sort((a,b)=>a-b);
 async function spend(ps,input,amount){
  const start=Date.now(),[one,two]=ps;
  const plan=await run(one,'propose',{coin:input,recipient,amount,active});
  await all(ps,'sync');same(await all(ps,'load',plan.id));
  console.log('tamper/rebind',await run(two,'tamper'));
  console.log('replay',await run(one,'approve'),'insufficient',await run(one,'insufficient'));
  await run(two,'approve');
  const tm=Date.now(),times=[];
  for(const n of [1,2,3])times.push(await all(ps,'round',n));
  const verify=await all(ps,'combine');
  console.log('Raccoon ms',Date.now()-tm,'worker',times,'verify',verify);
  console.log('substitution',await run(one,'substitute'));
  if(previous)console.log('previous Raccoon approval rejected',await run(one,'replayApproval',previous));
  previous=await run(one,'previous');
  await all(ps,'sign');
  const tx=await run(one,'finalize');
  check(await rpc('sendrawtransaction',tx.raw)===tx.txid,'broadcast');
  const [mined]=await mine(1,miner);
  const output=await rpc('gettxout',tx.txid,0);
  check(output.confirmations===1 && output.scriptPubKey.address===reg(recipient)&&sats(output.value)===amount,'recipient');
  const change=await coin(tx.txid,1,1,plan.index,plan.changeScript);
  check((await rpc('gettxout',input.txid,input.vout))===null,'spent');
  const history=await run(one,'confirmed',tx.txid);
  const ms=Date.now()-start;
  const detail=await rpc('getrawtransaction',tx.txid,2);
  const convert=o=>({address:o.scriptPubKey.address,script:o.scriptPubKey.hex,value:String(sats(o.value))});
  const record={branch:input.branch,index:input.addressIndex,changeIndex:plan.index,id:plan.id,
    tx:{txid:detail.txid,confirmations:detail.confirmations,status:detail.confirmations?'confirmed':'pending',
    inputs:detail.vin.map(i=>convert(i.prevout)),outputs:detail.vout.map(convert),fee:String(sats(detail.fee))}};
  check(await run(one,'history',record)===String(amount),'history amount');
  historyRows.push(record);
  needles.push(tx.raw,...await run(one,'markers'));
  console.log('confirmed',JSON.stringify({txid:tx.txid,mined,amount,change:change.value,fee:input.value-change.value-amount,history,ms}));
  return change;
 }
 const next=await spend([a,b],first,55000);
 console.log('checking response bodies',pending.length);await Promise.all(pending);
 await collect(users);
 const backups=await all([a,b],'backup');
 for(const p of [a,b])await p.context().close();
 const fresh=[];
 for(const [i,backup] of backups.entries()){
   const p=await page();fresh.push(p);
   check(await run(p,'init',backup)===ids[i],'account recovery');
   check(await run(p,'setup',id)===participants[i],'seat');
   check(await run(p,'digest')===digest,'roster');
   await run(p,'pin',digest);
   check(await run(p,'policy')===policy,'policy recovery');
   check(await run(p,'verify')===parties[i],'party');
   needles.push(backup.mnemonic,backup.password);
 }
 check(await run(fresh[0],'history',historyRows[0])==='55000','restored history');
 console.log('replacement profiles ready');
 await spend(fresh,next,65000);
 const outsider=await page();await run(outsider,'init');
 console.log('nonmember',await run(outsider,'outside',[id,await run(c,'account')]));
 const recipientTotal=await rpc('scantxoutset','start',['addr('+reg(recipient)+')']);
 check(recipientTotal.success && sats(recipientTotal.total_amount)===120000,'total');
 console.log('recipient sats',sats(recipientTotal.total_amount));
 await Promise.all(pending);
 await collect(fresh);
 console.log('metrics',JSON.stringify({traffic,payloads,roundBytes,dkg}));
 console.log('body bytes',bytes,'unread responses',lostResponses);
 const log=readFileSync(resolve(root,'api.log'),'utf8').replaceAll('\0','');
 const leaks=[...relay,...calls,...responses,log,readFileSync(resolve(root,'pg.log'),'utf8')].filter(x=>needles.some(n=>x.includes(n))).length;
 console.log('relay upload',Object.values(sizes).reduce((a,b)=>a+b,0));console.log('API requests',calls.length,'relay posts',relay.length,'bytes',sizes,'marker hits',leaks);
 check(leaks===0 && lostResponses===0,'privacy scan');
} catch(e){console.error('failed',stage,e.message.replace(/[a-zA-Z0-9_-]{35,}/g,'[redacted]').slice(0,210));process.exitCode=1}
finally{await browser.close();server.close()}
