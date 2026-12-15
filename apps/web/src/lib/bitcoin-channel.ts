import { bitcoinChannel, bitcoinChannelHash, bitcoinRoster, type BitcoinPeer, type BitcoinRoute,
  type BitcoinPacket, type ConfirmationRegistry } from '@qd/wallet-core';
import type { BitcoinRoom, VaultOps } from './vault-protocol';
import type { privateBitcoinKv } from './bitcoin-private';

const phases = ['proposal','approve','r1','r2','r3','partial','final','allocation'];
function scope({context:c}: BitcoinRoom) {
  if (c.network !== 'testnet4' || !Number.isSafeInteger(c.membershipVersion) ||
      ![c.walletId,c.accountId,c.keygenId].every(s=>typeof s==='string' && /^[a-f0-9-]{36}$/.test(s)))
    throw Error('Invalid Bitcoin room');
  return bitcoinChannelHash([c.network,c.walletId,c.accountId,c.keygenId,c.membershipVersion]);
}
type Slot = { hash:string; packet?:BitcoinPacket };
type Pin = { digest:string; peers:BitcoinPeer[] };
export function createBitcoinChannel(kv: ReturnType<typeof privateBitcoinKv>, root:()=>Uint8Array,
  registry:()=>ConfirmationRegistry) {
  const cache = new Map<string,ReturnType<typeof bitcoinChannel>>();
  function local(room:BitcoinRoom) {
    const key = scope(room);
    if (!/^[0-9a-f-]{36}$/.test(room.participant)) throw Error('Invalid participant');
    const secret=root();
    const index=key+room.participant;
    if (!cache.has(index)) {
      if(cache.size>=32) throw Error('Lock and reopen the wallet to reset private sessions');
      cache.set(index,bitcoinChannel(secret,key,room.participant));
    }
    return cache.get(index)!;
  }
  function prefix(room:BitcoinRoom, peer:BitcoinPeer) {
    return 'bitcoin-channel|'+scope(room)+'|'+bitcoinChannelHash(peer);
  }
  async function directory(req:VaultOps['btcSharedDirectory']['req']) {
    const {peer} = await local(req);
    const key=prefix(req,peer);
    const current=await kv.get<Pin>(key);
    if (!req.peers) return {peer,pinned:!!current};
    const group=bitcoinRoster(scope(req),req.peers);
    if (!group.peers.some(p=>p.id===peer.id && p.verify===peer.verify && p.kem===peer.kem))
      throw Error('Relay substituted your Bitcoin channel identity');
    const restored=await kv.get<{digest:string}>(key+'|anchor');
    if ((current && current.digest!==group.digest) || (restored && restored.digest!==group.digest)) throw Error('Bitcoin participant keys changed');
    if (req.confirmation) {
      registry().consume(req.confirmation,{kind:'bitcoin-shared',policyId:group.digest,message:group.digest});
      await kv.update<Pin>(key,old=>{
        if(old && old.digest!==group.digest) throw Error('Conflicting private roster');
        return group;
      });
    }
    return {peer,digest:group.digest,pinned:!!current || !!req.confirmation};
  }
  async function prepare(req:BitcoinRoom & {route:BitcoinRoute}) {
    const channel=await local(req), key=prefix(req,channel.peer), pin=await kv.get<Pin>(key);
    if(!pin) throw Error('Compare private channel fingerprints first');
    const {kind,session,from}=req.route;
    if (!(session==='enrollment' ? ['enrollment','policy','attest'].includes(kind) :
      phases.includes(kind) && /^[a-f0-9-]{36}$/.test(session))) throw Error('Invalid private Bitcoin route');
    const slot=key+'|'+bitcoinChannelHash([kind,session,kind==='proposal'?'*':from]);
    return {channel,peers:pin.peers,slot};
  }
  function validate(route:BitcoinRoute,value:unknown) {
    if(!value || typeof value!=='object' || Array.isArray(value)) throw Error('Invalid private message');
    const v=value as Record<string,unknown>;
    if ((route.kind==='proposal' && v.id!==route.session) ||
        (route.kind==='attest' && ((v.entry as {participantId?:string})?.participantId!==route.from ||
          typeof v.policyId!=='string' || !/^[a-f0-9]{64}$/.test(v.policyId))) ||
        (route.kind==='enrollment' && v.participantId!==route.from)) throw Error('Bitcoin author or session mismatch');
    return bitcoinChannelHash([route.from,value]);
  }
  async function remember(slot:string, hash:string, packet?:BitcoinPacket) {
    const old=await kv.get<Slot>(slot);
    if(old?.hash===hash && (!packet || old.packet)) return old;
    return kv.update<Slot>(slot,prior=>{
      if(prior && prior.hash!==hash) throw Error('Conflicting private Bitcoin message');
      return prior?.packet ? prior : {hash,packet};
    });
  }
  async function seal(req:VaultOps['btcSharedSeal']['req']) {
    const {channel,peers,slot}=await prepare(req);
    const hash=validate(req.route,req.value);
    const packet=await channel.seal(peers,req.route,req.value);
    return (await remember(slot,hash,packet)).packet!;
  }
  async function open(req:VaultOps['btcSharedOpen']['req']) {
    const {channel,peers,slot}=await prepare(req);
    const value=await channel.open(peers,req.route,req.packet);
    await remember(slot,validate(req.route,value),req.route.from===req.participant?req.packet:undefined);
    return value;
  }
  // Authenticated recovery may constrain the next comparison but cannot
  // silently approve a new roster on a replacement device.
  async function anchor(room:BitcoinRoom, expected?:string) {
    const {peer}=await local(room);
    const key=prefix(room,peer);
    const pinned=await kv.get<Pin>(key);
    const saved=await kv.get<{digest:string}>(key+'|anchor');
    if(expected!==undefined) {
      if(typeof expected!=='string' || !/^[a-f0-9]{64}$/.test(expected) ||
        (pinned && pinned.digest!==expected)) throw Error('Recovered private roster conflicts with this device');
      await kv.update<{digest:string}>(key+'|anchor',old=>{
        if(old && old.digest!==expected) throw Error('Conflicting recovery roster');
        return {digest:expected};
      });
    }
    return pinned?.digest ?? saved?.digest;
  }
  return {directory,seal,open,anchor,lock(){
    for(const item of cache.values()) void item.then(x=>x.close(),()=>{});
    cache.clear();
  }};
}
