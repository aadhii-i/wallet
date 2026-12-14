// Test-only browser entry. Never serve in the application. All account and
// signing operations use the same worker and IndexedDB as Chamelo.
import {classifyBitcoinTransaction} from '../src/lib/bitcoin-history';
import {vault} from '../src/lib/vault-client';
import {getApi,ensureRecoveryEnrolled} from '../src/lib/api';
import {vaultDkgOps} from '../src/lib/dkg-ops';
import {dkgStep,fromB64url} from '@qd/rpc';
import * as B from '@qd/bitcoin';
import {bytesToHex} from '@qd/wallet-core';
const api=await getApi(), call=(op,args)=>vault.call(op,args);
const confirm=(policyId,message=policyId)=>call('issueConfirmation',{payload:{kind:'bitcoin-shared',policyId,message}});
let wallet,room,policy,policyId,peers,proposal,approval,password;
const decoded=m=>JSON.parse(new TextDecoder().decode(fromB64url(m.payload)));
const read=async session=>(await api.bitcoinSharedMessages(wallet.id,room.context.accountId,session)).messages;
// Only aggregate lengths leave the page. Never report signing bytes.
const roundBytes={};
async function post(kind,session,value){
 if(/^r[123]$/.test(kind))roundBytes[kind]=(roundBytes[kind]??0)+atob(value.payload.replaceAll('-','+').replaceAll('_','/')).length;
 const {walletId,accountId,keygenId,membershipVersion}=room.context;
 const route={kind,session,from:room.participant};
 const packet=kind==='channel'?value:await call('btcSharedSeal',{...room,route,value});
 await api.postBitcoinShared(walletId,accountId,keygenId,membershipVersion,kind,session,packet);
}
const open=(m,packet=decoded(m))=>call('btcSharedOpen',{...room,route:{kind:m.kind,from:m.from,session:m.session},packet});
const messages=async(kind,session=proposal.id)=>Promise.all((await read(session)).filter(m=>m.kind===kind).map(m=>open(m)));
window.q={
 stats:()=>roundBytes,
 async init(input){
   password=input?.password??'Z!9a'+crypto.randomUUID();
   if(input) await call('import',{mnemonic:input.mnemonic,password});
   else await call('create',{password,words:12});
   await call('qdShareUnlock',{password});
   await api.ensureSession();
   if(!input){if(await ensureRecoveryEnrolled()!=='enrolled')throw Error('recovery enrollment');}
   else {
     const result=await api.relinkSeats(async p=>(await call('signSeatRelink',p)).signature);
     if(!result.relinkedWallets.includes(input.walletId))throw Error('seat recovery');
     await call('btcSharedImport',{walletId:input.walletId,backup:input.backup,password});
   }
   return api.currentSession.userId;
 },
 create:async()=> (await api.createSharedWallet('Private Bitcoin QA','One')).id,
 invite:async([id,name])=>(await api.createInvitation(id,name)).code,
 join:async([code,name])=>{await api.acceptInvitation(code,name)},
 start:async id=>{const k=await api.startKeyGeneration(id,'dkg');return [k.threshold,k.parties]},
 step:async id=>(await dkgStep(api,vaultDkgOps,id)).state,
 status:async id=>(await api.sharedWallet(id)).key.status,
 async setup(id){
   wallet=await api.sharedWallet(id);
   if(!wallet.accounts.length){await api.createSharedAccount(id,'Bitcoin');wallet=await api.sharedWallet(id);}
   room={context:{walletId:id,accountId:wallet.accounts[0].id,keygenId:wallet.key.keyGenerationId,membershipVersion:wallet.policy.membershipVersion,network:'testnet4'},participant:wallet.me.id};
   return room.participant;
 },
 async publish(){await post('channel','enrollment',(await call('btcSharedDirectory',room)).peer)},
 async digest(){peers=(await read('enrollment')).filter(m=>m.kind==='channel').map(decoded);return (await call('btcSharedDirectory',{...room,peers})).digest},
 async pin(d){await call('btcSharedDirectory',{...room,peers,confirmation:await confirm(d)})},
 async enroll(){
   const index=wallet.accounts[0].derivationIndex;
   const payload=B.bitcoinEnrollmentConsent(room.context,room.participant,index);
   const entry=await call('btcSharedEnroll',{context:room.context,participantId:room.participant,derivationIndex:index,confirmation:await call('issueConfirmation',{payload})});
   await post('enrollment','enrollment',entry);
 },
 async policy(){
   policy=B.createBitcoinPolicy(await messages('enrollment','enrollment'));
   policyId=B.bitcoinPolicyId(policy);
   return policyId;
 },
 async accept(){await call('btcSharedPin',{policy,confirmation:await confirm(policyId)});await post('policy','enrollment',{policyId})},
 async verify(){const pins=await messages('policy','enrollment');if(pins.length!==3||pins.some(v=>v.policyId!==policyId))throw Error('policy');return policy.members.find(m=>m.participantId===room.participant).partyIndex},
 async backup(){return {walletId:wallet.id,password,mnemonic:await call('revealPhrase',{password}),backup:await call('btcSharedExport',{policy})}},
};

const message=()=>bytesToHex(B.sharedBitcoinMessage(policy,proposal));
async function reject(fn){
 try{await fn()} catch(e){return e.code??e.name}
 throw Error('unexpected acceptance');
}
let savedConfirmation;
Object.assign(window.q,{
 async reserve(){
   const {issued:index}=await call('btcSharedPlan',{policy,issueReceive:true});
   await post('allocation',crypto.randomUUID(),{policyId,branch:0,index});
   return index;
 },
 async derive(index){
   const start=performance.now(),o=B.sharedBitcoinOutput(policy,0,index);
   return {address:o.address,script:bytesToHex(o.script),ms:performance.now()-start};
 },
 async address(index){return (await call('btcAddress',{index,network:'testnet4',addressType:'p2wpkh'})).address},
 async sync(){
   const events=(await read('allocations')).map(m=>({route:{from:m.from,session:m.session,kind:m.kind},packet:decoded(m)}));
   return call('btcSharedAllocations',{policy,events});
 },
 async propose({coin,recipient,amount,active}){
   const {candidate}=await call('btcSharedPlan',{policy});
   proposal=B.makeSharedBitcoinProposal(policy,[{...coin,value:BigInt(coin.value)}],recipient,BigInt(amount),2,candidate,active);
   await call('btcSharedOffer',{policy,proposal});
   await post('allocation',crypto.randomUUID(),{policyId,branch:1,index:candidate,message:message()});
   await post('proposal',proposal.id,proposal);
   return {id:proposal.id,index:candidate,changeScript:bytesToHex(B.sharedBitcoinOutput(policy,1,candidate).script)};
 },
 async load(id){
   [proposal]=await messages('proposal',id);
   B.reviewSharedBitcoin(policy,proposal);
   return message();
 },
 async tamper(){
   const m=(await read(proposal.id)).find(m=>m.kind==='proposal'),packet=decoded(m);
   packet.data=(packet.data[0]==='A'?'B':'A')+packet.data.slice(1);
   return [await reject(()=>open(m,packet)),await reject(()=>open({...m,session:crypto.randomUUID()}))];
 },
 async approve(){
   savedConfirmation=await confirm(policyId,message());
   const consent=await call('btcSharedApprove',{policy,proposal,confirmation:savedConfirmation});
   await post('approve',proposal.id,consent);
   return reject(()=>call('btcSharedApprove',{policy,proposal,confirmation:savedConfirmation}));
 },
 async insufficient(){return reject(async()=>call('btcSharedRound',{policy,proposal,consents:await messages('approve'),round:1,inputs:[]}))},
 async round(n){
   const consents=await messages('approve'),inputs=n===1?[]:await messages('r'+(n-1));
   const t=performance.now();
   const out=await call('btcSharedRound',{policy,proposal,consents,round:n,inputs});
   const elapsed=performance.now()-t;
   await post('r'+n,proposal.id,out);
   return elapsed;
 },
 async combine(){
   const [r1,r2,r3,consents]=await Promise.all(['r1','r2','r3','approve'].map(k=>messages(k)));
   approval=B.combineBitcoinApproval(policy,proposal,r1,r2,r3,Date.now(),consents);
   const t=performance.now(); B.verifyBitcoinApproval(policy,proposal,approval);
   return performance.now()-t;
 },
 async substitute(){
   B.verifyBitcoinApproval(policy,proposal,approval);
   return reject(()=>call('btcSharedNativeSign',{policy,proposal:{...proposal,amount:String(BigInt(proposal.amount)+1n)},approval}));
 },
 previous:()=>approval,
 async replayApproval(previous){
   if(previous.message===message())throw Error('same approval');
   const code=await reject(()=>call('btcSharedNativeSign',{policy,proposal,approval:previous}));
   await reject(()=>B.verifyBitcoinApproval(policy,proposal,previous));
   return code;
 },
 async markers(){return [proposal.psbt,proposal.recipient,approval.signature,...(await messages('partial')).map(x=>x.partial)]},
 async history({tx,branch,index,changeIndex,id}){
   const source=B.sharedBitcoinOutput(policy,branch,index),change=B.sharedBitcoinOutput(policy,1,changeIndex);
   if(tx.inputs[0].script!==bytesToHex(source.script)||tx.outputs[1].script!==bytesToHex(change.script))throw Error('history scripts');
   const item=classifyBitcoinTransaction(tx,new Set([tx.inputs[0].address,tx.outputs[1].address]),{hash:tx.txid});
   const saved=await call('btcSharedSaved',{policy,id});
   if(saved.final?.txid!==tx.txid || saved.proposal.amount!==item.amount || item.direction!=='out' || item.status!=='confirmed')
     throw Error('history mismatch');
   await call('btcSharedReconcile',{policy,id,txid:tx.txid,status:item.status});
   return item.amount;
 },
 async sign(){
   const partial=await call('btcSharedNativeSign',{policy,proposal,approval});
   await post('partial',proposal.id,partial);
 },
 async finalize(){
   const partials=(await messages('partial')).map(p=>p.partial);
   const result=await call('btcSharedFinalize',{policy,proposal,approval,partials});
   return {txid:result.txid,raw:result.raw,vsize:result.vsize};
 },
 async confirmed(txid){
   await post('final',proposal.id,{txid});
   await call('btcSharedReconcile',{policy,id:proposal.id,txid,status:'confirmed'});
   const state=await call('btcSharedStatus',{policy});
   const saved=await call('btcSharedSaved',{policy,id:proposal.id});
   if(saved.final.txid!==txid || state.records[proposal.id].status!=='confirmed')throw Error('history');
   return Object.keys(state.records).length;
 },
 async outside([walletId,accountId]){return reject(()=>api.bitcoinSharedMessages(walletId,accountId))},
 account:()=>room.context.accountId,
 pins:()=>policy.members.map(m=>m.xpub),
});
