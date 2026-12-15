import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Transaction } from '@scure/btc-signer';
import { ConfirmationRegistry, HDKeyring, QdShareStore, bytesToHex, type ShareInfo } from '@qd/wallet-core';
import { sharedDkg, withSharedRegtest, regAddress } from '../../../../packages/bitcoin/test/shared-fixture';
import { bitcoinChannelRoot, derivePolicyEscrowKey, mnemonicToSeedBytes, fromHex } from '@qd/wallet-core';
import { encodeKeyShare, masterKeyFingerprint } from '@qd/qd-crypto';
import * as B from '@qd/bitcoin';
import { createBitcoinWorker } from './bitcoin-worker';
import type { openKv } from './idb';

function memoryKv(): ReturnType<typeof openKv> {
  const data = new Map<string, unknown>();
  let queue: Promise<unknown> = Promise.resolve();
  return {
    atomicSet: async entries => {
      for (const [key, value] of structuredClone(entries)) data.set(key, value);
    },
    clear: async () => {
      data.clear();
    },
    keys: async () => [...data.keys()],
    get: async <T>(key: string) => structuredClone(data.get(key)) as T | undefined,
    set: async (key, value) => {
      data.set(key, structuredClone(value));
      return key;
    },
    del: async (key) => {
      data.delete(key);
    },
    update<T>(key: string, fn: (value: T | undefined) => T): Promise<T> {
      const run = queue.then(() => {
        const result = fn(structuredClone(data.get(key)) as T | undefined);
        data.set(key, structuredClone(result));
        return structuredClone(result);
      });
      queue = run.catch(() => undefined);
      return run;
    },
  };
}
const context = {
  walletId: '11111111-1111-4111-8111-111111111111',
  accountId: '22222222-2222-4222-8222-222222222222',
  keygenId: '33333333-3333-4333-8333-333333333333',
  membershipVersion: 3,
  network: 'testnet4' as const,
};
const phrase = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const PW = 'Bitcoin-backup-test-only-42';
let shares: Awaited<ReturnType<typeof sharedDkg>>;
let policy: B.BitcoinSharedPolicy, coin: B.SharedBitcoinCoin;
const devices: Awaited<ReturnType<typeof device>>[] = [];
async function device(index: number, passphrase = `bitcoin-worker-${index}`, blank = false) {
  const keys = await HDKeyring.fromMnemonic(phrase, passphrase),
    kv = memoryKv(),
    confirmations = new ConfirmationRegistry(),
    store = new QdShareStore(memoryKv(), { allowWeakKdfForTests: true, kdf: { m: 256, t: 1, p: 1 } }),
    used = new Set<string>();
  await store.unlock(PW);
  const info: ShareInfo = {
    walletId: context.walletId,
    keygenId: context.keygenId,
    membershipVersion: 3,
    participantId: `44444444-4444-4444-8444-44444444444${index}`,
    partyIndex: index + 1,
    threshold: 2,
    parties: 3,
    fingerprint: blank ? "" : bytesToHex(masterKeyFingerprint(shares[index]!)),
    storedAt: new Date().toISOString(),
  };
  if (!blank) await store.putShare(info, encodeKeyShare(shares[index]!));
  const seed = await mnemonicToSeedBytes(phrase, passphrase);
  const localKey = derivePolicyEscrowKey(seed), channelKey = bitcoinChannelRoot(seed);
  seed.fill(0);
  const worker = createBitcoinWorker({
    channelKey: () => channelKey,
    policyKey: () => localKey,
    kv,
    unlocked: () => ({ keyring: keys, confirmations }),
    store,
    requireShares: () => {
      if (!store.unlocked) throw new Error('locked');
    },
    touch: () => {},
    burn: async (sid) => {
      if (used.has(sid)) throw new Error('used');
      used.add(sid);
    },
    usedSids: async () => [...used],
    mergeSids: async (sids) => {
      sids.forEach((s) => used.add(s));
    },
  });
  return { keys, store, kv, worker, ops: worker.handlers, confirmations, used, info };
}
const confirm = (d: (typeof devices)[number], message: string) =>
  d.confirmations.issue({ kind: 'bitcoin-shared', policyId: B.bitcoinPolicyId(policy), message });
const proposal = () =>
  B.makeSharedBitcoinProposal(
    policy,
    [coin],
    devices[0]!.keys.btcAddress(9, 'p2wpkh', 'testnet4'),
    40000n,
    2,
    0,
    [1, 2],
  );
type Device=typeof devices[number];
const room=(d:Device)=>({context,participant:d.info.participantId});
const directory=async (participants:Device[])=>Promise.all(participants.map(async d=>
  (await d.ops.btcSharedDirectory(room(d))).peer));
async function pinDirectory(d:Device, peers:Awaited<ReturnType<typeof directory>>) {
  const req={...room(d),peers};
  const {digest}=await d.ops.btcSharedDirectory(req);
  const confirmation=d.confirmations.issue({kind:'bitcoin-shared',policyId:digest!,message:digest!});
  await d.ops.btcSharedDirectory({...req,confirmation});
  return digest;
}
async function deliver<T>(sender:Device,receiver:Device,kind:string,session:string,value:T):Promise<T>{
  const route={from:sender.info.participantId,kind,session};
  const packet=await sender.ops.btcSharedSeal({...room(sender),route,value});
  const wire=JSON.stringify(packet);
  expect(Math.ceil(wire.length*4/3)).toBeLessThan(1400000);
  if(kind==='proposal') expect(wire.includes((value as B.SharedBitcoinProposal).psbt)).toBe(false);
  if(kind==='enrollment') expect(wire.includes((value as B.BitcoinEnrollment).xpub)).toBe(false);
  return await receiver.ops.btcSharedOpen({...room(receiver),route,packet:JSON.parse(wire)}) as T;
}
beforeAll(async () => {
  shares = await sharedDkg(context);
  for (let i = 0; i < 3; i++) devices.push(await device(i));
  const peers=await directory(devices);
  expect(new Set(await Promise.all(devices.map(d=>pinDirectory(d,peers)))).size).toBe(1);
  policy = B.createBitcoinPolicy(
    await Promise.all(
      devices.map(async (d,i) => deliver(d,devices[(i+1)%3]!,'enrollment','enrollment',await d.ops.btcSharedEnroll({ confirmation: d.confirmations.issue(B.bitcoinEnrollmentConsent(context,d.info.participantId,7)), context, participantId: d.info.participantId, derivationIndex: 7 }))),
    ),
  );
  for (const d of devices) await d.ops.btcSharedPin({ policy, confirmation: confirm(d, B.bitcoinPolicyId(policy)) });
  const output = B.sharedBitcoinOutput(policy, 0, 0),
    funding = new Transaction({ allowUnknownInputs: true });
  funding.addInput({ txid: '11'.repeat(32), index: 0 });
  funding.addOutput({ amount: 100000n, script: output.script });
  funding.updateInput(0, { finalScriptSig: new Uint8Array([0]) });
  coin = {
    txid: funding.id,
    vout: 0,
    value: 100000n,
    scriptPubKey: bytesToHex(output.script),
    confirmations: 6,
    branch: 0,
    addressIndex: 0,
    previousTx: bytesToHex(funding.toBytes(true, false)),
  };
});
it('rejects malicious relay substitution, outsiders and cross-route replay with idempotent redelivery',async()=>{
  const [a,b,c]=devices as [Device,Device,Device];
  const peers=await directory(devices);
  const route={kind:'policy',from:a.info.participantId,session:'enrollment'};
  const value={policyId:B.bitcoinPolicyId(policy)};
  const packet=await a.ops.btcSharedSeal({...room(a),route,value});
  const open=(d:Device,p=packet,r=route)=>d.ops.btcSharedOpen({...room(d),route:r,packet:p});
  expect(await open(b)).toEqual(value);
  expect(await open(b)).toEqual(value);
  expect(await a.ops.btcSharedSeal({...room(a),route,value})).toEqual(packet);
  await expect(open(b,packet,{...route,from:c.info.participantId})).rejects.toThrow();
  await expect(open(b,packet,{...route,kind:'enrollment'})).rejects.toThrow();
  await expect(open(b,{...packet,data:'A'+packet.data.slice(1)+'A'})).rejects.toThrow();
  await expect(open(b,{...packet,boxes:[...packet.boxes].reverse()})).rejects.toThrow();
  await expect(a.ops.btcSharedSeal({...room(a),route,value:{policyId:'changed'}})).rejects.toThrow(/Conflicting/);
  const outsider=await device(1,'wrong phrase');
  try {
    const fake=await directory([a,outsider,c]);
    await expect(b.ops.btcSharedDirectory({...room(b),peers:fake})).rejects.toThrow(/substituted/);
    await expect(a.ops.btcSharedDirectory({...room(a),peers:fake})).rejects.toThrow(/changed/);
    await expect(pinDirectory(outsider,peers)).rejects.toThrow();
    const restored=await device(0,undefined,true);
    try {
      const backup=await a.ops.btcSharedExport({policy});
      await restored.ops.btcSharedImport({walletId:context.walletId,backup,password:PW});
      await expect(pinDirectory(restored,fake)).rejects.toThrow(/changed/);
      await pinDirectory(restored,peers);
      expect(await open(restored)).toEqual(value);
    } finally {restored.worker.lock();restored.store.lock();restored.keys.lock();}
    await pinDirectory(outsider,fake);
    await expect(open(outsider)).rejects.toThrow();
    await expect(b.ops.btcSharedOpen({...room(b),context:{...context,membershipVersion:4},route,packet})).rejects.toThrow();
  } finally {outsider.worker.lock();outsider.keys.lock();outsider.store.lock();}
});
it('privately republishes legacy enrollments without changing the funded policy',async()=>{
  const policyId=B.bitcoinPolicyId(policy);
  const copies=await Promise.all(devices.map(async (d,i)=>{
    const entry=policy.members.find(m=>m.participantId===d.info.participantId)!;
    return (await deliver(d,devices[(i+1)%3]!,'attest','enrollment',{policyId,entry})).entry;
  }));
  const recovered=B.createBitcoinPolicy(copies);
  expect(B.bitcoinPolicyId(recovered)).toBe(policyId);
  expect(B.sharedBitcoinOutput(recovered,0,0).address).toBe(B.sharedBitcoinOutput(policy,0,0).address);
  await expect(deliver(devices[0]!,devices[1]!,'attest','enrollment',{policyId,entry:copies[1]})).rejects.toThrow();
});
it('requires scoped one-use enrollment consent and wipes native callback bytes on failure',async()=>{
  const d=devices[0]!, participantId=d.info.participantId;
  const issue=()=>d.confirmations.issue(B.bitcoinEnrollmentConsent(context,participantId,7));
  await expect(d.ops.btcSharedEnroll({context,participantId,derivationIndex:8,confirmation:issue()})).rejects.toThrow();
  const args={context,participantId,derivationIndex:7,confirmation:issue()};
  await d.ops.btcSharedEnroll(args);
  await expect(d.ops.btcSharedEnroll(args)).rejects.toThrow();
  let retained:Uint8Array|undefined;
  expect(()=>d.keys.withBtcSharedPrivateKey(context,1,2,k=>{retained=k;throw Error('abort');})).toThrow('abort');
  expect(retained).toEqual(new Uint8Array(32));
});
it('allocates independent change lanes and burns a published offer before signing',async()=>{
  const d=await device(0);
  try {
    await d.ops.btcSharedPin({policy,confirmation:confirm(d,B.bitcoinPolicyId(policy))});
    expect(await Promise.all(devices.map(async x=>(await x.ops.btcSharedPlan({policy})).candidate))).toEqual([0,1,2]);
    const p=proposal();
    await d.ops.btcSharedOffer({policy,proposal:p});
    await expect(d.ops.btcSharedOffer({policy,proposal:p})).rejects.toThrow(/allocated/);
    expect((await d.ops.btcSharedPlan({policy})).candidate).toBe(3);
    const peers=await directory(devices);
    await pinDirectory(d,peers);
    const route={from:d.info.participantId,kind:'allocation',session:crypto.randomUUID()};
    const packet=await d.ops.btcSharedSeal({...room(d),route,value:{policyId:B.bitcoinPolicyId(policy),branch:1,index:0,
      message:bytesToHex(B.sharedBitcoinMessage(policy,p))}});
    const clone=await device(0);
    try {
      await clone.ops.btcSharedPin({policy,confirmation:confirm(clone,B.bitcoinPolicyId(policy))});
      await pinDirectory(clone,peers);
      await clone.ops.btcSharedAllocations({policy,events:[{route,packet}]});
      expect((await clone.ops.btcSharedPlan({policy})).candidate).toBe(3);
      const peer=await device(1);
      try {
        await peer.ops.btcSharedPin({policy,confirmation:confirm(peer,B.bitcoinPolicyId(policy))});
        await pinDirectory(peer,peers);
        await peer.ops.btcSharedAllocations({policy,events:[{route,packet}]});
        expect((await peer.ops.btcSharedPlan({policy})).candidate).toBe(1);
        const replacement=B.makeSharedBitcoinProposal(policy,[coin],p.recipient,39000n,2,0,[1,2]);
        await expect(peer.ops.btcSharedApprove({policy,proposal:replacement,
          confirmation:confirm(peer,bytesToHex(B.sharedBitcoinMessage(policy,replacement)))})).rejects.toThrow(/conflicting/);
        const wrongRoute={...route,session:crypto.randomUUID()};
        const wrongSlot=await d.ops.btcSharedSeal({...room(d),route:wrongRoute,value:{policyId:B.bitcoinPolicyId(policy),branch:0,index:2}});
        await expect(peer.ops.btcSharedAllocations({policy,events:[{route:wrongRoute,packet:wrongSlot}]})).rejects.toThrow(/allocation/);
      } finally { peer.worker.lock();peer.keys.lock();peer.store.lock(); }
    }finally{clone.worker.lock();clone.store.lock();clone.keys.lock();}
    const other=B.makeSharedBitcoinProposal(policy,[coin],p.recipient,39000n,2,0,[1,2]);
    await expect(d.ops.btcSharedApprove({policy,proposal:other,
      confirmation:confirm(d,bytesToHex(B.sharedBitcoinMessage(policy,other)))})).rejects.toThrow(/conflicting/);
    const backup=await d.ops.btcSharedExport({policy});
    const restored=await device(0,undefined,true);
    try {
      await restored.ops.btcSharedImport({walletId:context.walletId,backup,password:PW});
      expect((await restored.ops.btcSharedPlan({policy})).candidate).toBe(3);
    } finally {restored.worker.lock();restored.store.lock();restored.keys.lock();}
  } finally {d.worker.lock();d.store.lock();d.keys.lock();}
});
afterAll(() => {
  for (const d of devices) {
    d.worker.lock();
    d.keys.lock();
    d.store.lock();
  }
});

describe('Bitcoin worker release hardening', () => {
  it('reserves different receive lanes, never repeats an index, and stops before a recovery gap', async () => {
    const issue = (i: number) => devices[i]!.ops.btcSharedPlan({policy, issueReceive:true});
    expect((await Promise.all([issue(0),issue(0),issue(1),issue(2)])).map(x=>x.issued)).toEqual([1,4,2,3]);
    for (const expected of [6,9,12,15,18]) expect((await issue(2)).issued).toBe(expected);
    await expect(issue(2)).rejects.toThrow(/gap/);
    await devices[2]!.ops.btcSharedPlan({policy,receiveUsed:18});
    expect((await issue(2)).issued).toBe(21);
  }, 30000);
  it('requires local consent and rejects coordinator substitutions of signer randomness', async () => {
    const p = proposal(),
      d = devices[0]!,
      message = bytesToHex(B.sharedBitcoinMessage(policy, p));
    await expect(d.ops.btcSharedRound({ policy, proposal: p, consents: [], round: 1, inputs: [] })).rejects.toThrow(
      /approve/,
    );
    const own = await d.ops.btcSharedApprove({ policy, proposal: p, confirmation: confirm(d, message) });
    d.worker.lock();
    await expect(d.ops.btcSharedRound({policy,proposal:p,round:1,inputs:[],consents:[own,{from:2,nonce:'33'.repeat(32)}]}))
      .rejects.toThrow(/approve/);
    expect(await d.ops.btcSharedApprove({policy,proposal:p,confirmation:confirm(d,message)})).toEqual(own);
    await expect(
      d.ops.btcSharedRound({
        policy,
        proposal: p,
        consents: [
          { from: 1, nonce: '22'.repeat(32) },
          { from: 2, nonce: '33'.repeat(32) },
        ],
        round: 1,
        inputs: [],
      }),
    ).rejects.toThrow(/randomness/);
    const stale = await d.ops.btcSharedExport({ policy }),
      restored = await device(0, undefined, true);
    try {
      await restored.ops.btcSharedImport({ walletId:context.walletId, backup: stale, password: PW });
      const fresh = await restored.ops.btcSharedApprove({
        policy,
        proposal: p,
        confirmation: confirm(restored, message),
      });
      expect(fresh.nonce).not.toBe(own.nonce);
      expect(bytesToHex(B.bitcoinSigningSid(policy, p, [fresh, { from: 2, nonce: '33'.repeat(32) }]))).not.toBe(
        bytesToHex(B.bitcoinSigningSid(policy, p, [own, { from: 2, nonce: '33'.repeat(32) }])),
      );
    } finally {
      restored.worker.lock();
      restored.store.lock();
      restored.keys.lock();
    }
  });
  it('persists a real quorum transaction and restores it without releasing inputs or reusing change', { timeout: 30_000 }, async () => {
    let p!: B.SharedBitcoinProposal, final!: { txid: string; raw: string; vsize: number };
    for (let attempt = 0; attempt < 16; attempt++) {
      p = proposal();
      const message = bytesToHex(B.sharedBitcoinMessage(policy, p));
      const consents = await Promise.all(
        devices
          .slice(0, 2)
          .map((d) => d.ops.btcSharedApprove({ policy, proposal: p, confirmation: confirm(d, message) })),
      );
      const r1 = await Promise.all(
        devices.slice(0, 2).map((d) => d.ops.btcSharedRound({ policy, proposal: p, consents, round: 1, inputs: [] })),
      );
      const r2 = await Promise.all(
        devices.slice(0, 2).map((d) => d.ops.btcSharedRound({ policy, proposal: p, consents, round: 2, inputs: r1 })),
      );
      const replay = (inputs:B.BitcoinRound[]) => devices[0]!.ops.btcSharedRound({policy,proposal:p,consents,round:2,inputs});
      expect(await replay([...r1].reverse())).toEqual(r2[0]);
      await expect(replay([{...r1[0]!,payload:'AA=='},r1[1]!])).rejects.toThrow(/prior Bitcoin round/);
      await expect(replay([r1[0]!,{...r1[1]!,payload:'AA=='}])).rejects.toThrow(/transcript/);
      const r3 = await Promise.all(
        devices.slice(0, 2).map((d) => d.ops.btcSharedRound({ policy, proposal: p, consents, round: 3, inputs: r2 })),
      );
      let approval: B.BitcoinApproval;
      try {
        approval = B.combineBitcoinApproval(policy, p, r1, r2, r3, Date.now(), consents);
      } catch (error) {
        if (attempt === 15) throw error;
        continue;
      }
      const partials = await Promise.all(
        devices.slice(0, 2).map((d) => d.ops.btcSharedNativeSign({ policy, proposal: p, approval })),
      );
      final = await devices[0]!.ops.btcSharedFinalize({
        policy,
        proposal: p,
        approval,
        partials: partials.map((p) => p.partial),
      });
      break;
    }
    expect(B.verifySavedBitcoinTransaction(policy, p, final.raw).txid).toBe(final.txid);
    const saved = await Promise.all((await devices[0]!.kv.keys()).map(k=>devices[0]!.kv.get(k)));
    expect(saved.length).toBeGreaterThan(2);
    expect(saved.every(row=>(row as {format:string}).format==='qd-wallet-policy-escrow')).toBe(true);
    const exposed = JSON.stringify(saved);
    expect([p.psbt, final.raw, ...policy.members.map(m=>m.xpub)].some(s=>exposed.includes(s))).toBe(false);
    const d = devices[0]!,
      backup = await d.ops.btcSharedExport({ policy }),
      restored = await device(0, undefined, true);
    try {
      await expect(restored.ops.btcSharedImport({walletId:crypto.randomUUID(), backup, password:PW})).rejects.toThrow();
      expect(await restored.kv.keys()).toEqual([]);
      await restored.ops.btcSharedImport({ walletId:context.walletId, backup, password: PW });
      const state = await restored.ops.btcSharedStatus({ policy });
      await expect(restored.ops.btcSharedApprove({policy,proposal:p,
        confirmation:confirm(restored,bytesToHex(B.sharedBitcoinMessage(policy,p)))})).rejects.toThrow(/saved-payment/);
      expect(state.next).toBe(1);
      expect((await restored.ops.btcSharedPlan({policy})).receiveNext).toBe((await d.ops.btcSharedPlan({policy})).receiveNext);
      expect(Object.values(state.reservations)).toContain(p.id);
      expect(Object.keys(state.records[p.id]!.proposal).sort()).toEqual(['amount','id','recipient']);
      vi.useFakeTimers();
      vi.setSystemTime(p.expiresAt + 60000);
      expect((await restored.ops.btcSharedSaved({ policy, id: p.id })).final?.txid).toBe(final.txid);
      vi.useRealTimers();
      await restored.ops.btcSharedReconcile({ policy, id: p.id, txid: final.txid, status: 'confirmed' });
      expect(Object.values((await restored.ops.btcSharedStatus({ policy })).reservations)).toContain(p.id);
      const plain = await d.store.openBitcoinBackup(backup, PW),
        edited = JSON.parse(new TextDecoder().decode(plain));
      plain.fill(0);
      const unsigned=await device(0);
      try {
        await unsigned.ops.btcSharedPin({policy,confirmation:confirm(unsigned,B.bitcoinPolicyId(policy))});
        await unsigned.ops.btcSharedApprove({policy,proposal:p,confirmation:confirm(unsigned,bytesToHex(B.sharedBitcoinMessage(policy,p)))});
        await unsigned.ops.btcSharedImport({walletId:context.walletId,backup,password:PW});
        expect((await unsigned.ops.btcSharedSaved({policy,id:p.id})).final?.txid).toBe(final.txid);
      } finally {unsigned.worker.lock();unsigned.store.lock();unsigned.keys.lock();}
      edited.state.records[p.id].final.raw = '00';
      const tampered = await d.store.sealBitcoinBackup(
        backup.policyId,
        new TextEncoder().encode(JSON.stringify(edited)),
      );
      await expect(restored.ops.btcSharedImport({ walletId:context.walletId, backup: tampered, password: PW })).rejects.toThrow();
      await expect(restored.ops.btcSharedImport({ walletId:context.walletId, backup, password: 'wrong test password' })).rejects.toThrow();
      await expect(restored.store.openHederaBackup(backup, PW)).rejects.toThrow();
    } finally {
      vi.useRealTimers();
      restored.worker.lock();
      restored.keys.lock();
      restored.store.lock();
    }
    const wrong = await device(0, 'another-native-wallet');
    try {
      await expect(wrong.ops.btcSharedImport({ walletId:context.walletId, backup, password: PW })).rejects.toThrow(/another native wallet/);
    } finally {
      wrong.worker.lock();
      wrong.keys.lock();
      wrong.store.lock();
    }
  });
});

it('migrates legacy public records in place, rejects ciphertext swaps and preserves rotation access',async()=>{
  const d=await device(1);
  try {
    await d.ops.btcSharedPin({policy,confirmation:confirm(d,B.bitcoinPolicyId(policy))});
    const key=(await d.kv.keys()).find(k=>k.startsWith('bitcoin-policy|'))!;
    const ledger=key.replace('bitcoin-policy|','bitcoin-shared-ledger|');
    await d.kv.set(key,policy);
    await d.kv.set(ledger,{version:1,next:4,highestUsed:3,reservations:{},signed:{}});
    expect((await d.ops.btcSharedPlan({policy})).next).toBe(4);
    const sealed=await d.kv.get(key);
    expect(JSON.stringify(sealed).includes(policy.members[0]!.xpub)).toBe(false);
    await d.store.rekey('Updated-test-password-42!');
    expect((await d.ops.btcSharedPlan({policy})).next).toBe(4);
    await d.kv.set(ledger,sealed);
    await expect(d.ops.btcSharedPlan({policy})).rejects.toThrow(/context/);
  } finally {d.worker.lock();d.store.lock();d.keys.lock();}
},30000);

it.runIf(process.env.BITCOIND_BIN)('mines a fresh payment signed only by two replacement DKG devices', {timeout:120000},async()=>{
  const replacements:typeof devices=[];
  try {
    const peers=await directory(devices);
    for(const i of [0,1]) {
      const old=await device(i);
      await old.ops.btcSharedPin({policy,confirmation:confirm(old,B.bitcoinPolicyId(policy))});
      await pinDirectory(old,peers);
      const reserved=await old.ops.btcSharedPlan({policy,issueReceive:true});
      const backup=await old.ops.btcSharedExport({policy});
      const route={kind:'allocation',session:crypto.randomUUID(),from:old.info.participantId};
      const issued=(await old.ops.btcSharedPlan({policy,issueReceive:true})).issued!;
      const packet=await old.ops.btcSharedSeal({...room(old),route,value:{branch:0,index:issued,policyId:backup.policyId}});
      old.worker.lock();old.store.lock();old.keys.lock();
      const d=await device(i,undefined,true);
      replacements.push(d);
      expect(await d.store.shareInfo('bitcoin:'+backup.policyId)).toBeUndefined();
      expect(await d.kv.keys()).toEqual([]);
      await d.ops.btcSharedImport({walletId:context.walletId,backup,password:PW});
      await pinDirectory(d,peers);
      for(let retry=0;retry<2;retry++) await d.ops.btcSharedAllocations({policy,events:[{route,packet}]});
      expect((await d.ops.btcSharedPlan({policy,issueReceive:true})).issued).toBe(reserved.issued!+6);
    }
    await withSharedRegtest(async rpc=>{
      const receive=B.sharedBitcoinOutput(policy,0,7);
      const [block]=await rpc<string[]>('generatetoaddress',[1,regAddress(receive.address)]);
      const recipient=replacements[0]!.keys.btcAddress(12,'p2wpkh','testnet4');
      const miner=regAddress(replacements[1]!.keys.btcAddress(14,'p2wpkh','testnet4'));
      await rpc('generatetoaddress',[100,miner]);
      const funding=(await rpc<{tx:string[]}>('getblock',[block,1])).tx[0]!;
      const previousTx=await rpc<string>('getrawtransaction',[funding,false,block]);
      const value=Transaction.fromRaw(fromHex(previousTx),{allowUnknownInputs:true,allowUnknownOutputs:true}).getOutput(0).amount!;
      const input:B.SharedBitcoinCoin={txid:funding,vout:0,value,confirmations:101,coinbase:true,branch:0,
        addressIndex:7,scriptPubKey:bytesToHex(receive.script),previousTx};
      for(let attempt=0;attempt<16;attempt++){
        const proposer=replacements[1]!;
        const index=(await proposer.ops.btcSharedPlan({policy})).candidate!;
        expect(index).toBe(1+attempt*3);
        const original=B.makeSharedBitcoinProposal(policy,[input],recipient,55000n,2,index,[1,2]);
        const p=await deliver(proposer,replacements[0]!,'proposal',original.id,original);
        expect(p).toEqual(original);
        const relay=<T>(kind:string,values:T[])=>Promise.all(values.map((value,i)=>
          deliver(replacements[i]!,replacements[1-i]!,kind,p.id,value)));
        await proposer.ops.btcSharedOffer({policy,proposal:p});
        const message=bytesToHex(B.sharedBitcoinMessage(policy,p));
        const consents=await relay('approve',await Promise.all(replacements.map(d=>d.ops.btcSharedApprove({policy,proposal:p,confirmation:confirm(d,message)}))));
        const run=(round:1|2|3,inputs:B.BitcoinRound[])=>Promise.all(replacements.map(d=>
          d.ops.btcSharedRound({policy,proposal:p,consents,round,inputs}))).then(values=>relay('r'+round,values));
        const r1=await run(1,[]),r2=await run(2,r1),r3=await run(3,r2);
        let approval:B.BitcoinApproval;
        try {approval=B.combineBitcoinApproval(policy,p,r1,r2,r3,Date.now(),consents);}
        catch(error){if(attempt===15) throw error;continue;}
        const partials=await relay('partial',await Promise.all(replacements.map(d=>d.ops.btcSharedNativeSign({policy,proposal:p,approval}))));
        const tx=await replacements[0]!.ops.btcSharedFinalize({policy,proposal:p,approval,partials:partials.map(x=>x.partial)});
        expect(await rpc('sendrawtransaction',[tx.raw])).toBe(tx.txid);
        const [mined]=await rpc<string[]>('generatetoaddress',[1,miner]);
        const dest=await rpc<{confirmations:number;value:number}>('gettxout',[tx.txid,0]);
        expect(dest.confirmations).toBe(1);
        expect(Math.round(dest.value*1e8)).toBe(55000);
        expect((await rpc<{scriptPubKey:{hex:string}}>('gettxout',[tx.txid,1])).scriptPubKey.hex)
          .toBe(bytesToHex(B.sharedBitcoinOutput(policy,1,index).script));
        console.log('Replacement DKG quorum',tx.txid,mined,tx.vsize,p.maxFee,index);
        return;
      }
      throw Error('No completed quorum');
    });
  } finally {for(const d of replacements){d.worker.lock();d.store.lock();d.keys.lock();}}
});
