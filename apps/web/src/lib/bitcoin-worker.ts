/** Native Bitcoin shared custody. Private material stays in this worker module. */
import { createBitcoinChannel } from './bitcoin-channel';
import {
  type HDKeyring,
  type ConfirmationRegistry,
  type QdShareStore,
  type ShareInfo,
  bytesToHex,
  wipe,
} from '@qd/wallet-core';
import {
  bitcoinPolicyId,
  bitcoinWireText,
  bitcoinWireBytes,
  signBitcoinEnrollment,
  bitcoinEnrollmentConsent,
  sharedBitcoinMessage,
  signSharedBitcoin,
  reviewSharedBitcoin,
  finalizeSharedBitcoin,
  verifyBitcoinApproval,
  psbtOutpoints,
  bitcoinSigningSid,
  validateSharedBitcoinProposal,
  verifySavedBitcoinPartial,
  verifySavedBitcoinTransaction,
  type BitcoinConsent,
  type BitcoinApproval,
  type BitcoinSharedPolicy,
  type SharedBitcoinProposal,
} from '@qd/bitcoin';
import {
  QdParty,
  decodeKeyShare,
  masterKeyFingerprint,
  encodePublicKey,
  encodeRound1,
  encodeRound2,
  encodeRound3,
  decodeRound1,
  decodeRound2,
  type KeyShare,
} from '@qd/qd-crypto';
import { openKv } from './idb';
import { privateBitcoinKv } from './bitcoin-private';
import { BITCOIN_GAP, BITCOIN_SCAN_LIMIT, ledgerState, recordDiscovery, reserveBitcoin, type BitcoinLedger } from './bitcoin-ledger';
import type { VaultOps } from './vault-protocol';

export interface BitcoinSharedRecord {
  proposal: SharedBitcoinProposal;
  message: string;
  consent?: BitcoinConsent;
  approval?: BitcoinApproval;
  partial?: string;
  final?: { txid: string; raw: string; vsize: number };
  status: 'pending' | 'submitted' | 'confirmed';
}
export interface BitcoinSharedState extends BitcoinLedger {
  offers?: Record<string, string>;
  peerReceive?: Record<string,number>;
  receiveNext?: number;
  receiveUsed?: number;
  records?: Record<string, BitcoinSharedRecord>;
}

function changeOffers(state: BitcoinSharedState) {
  const offers = state.offers ?? {};
  if (typeof offers !== 'object' || Array.isArray(offers)) throw Error('Invalid change offers');
  for (const [i, digest] of Object.entries(offers))
    if (!/^(0|[1-9][0-9]{0,3})$/.test(i) || typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest))
      throw Error('Invalid change offer');
  return offers;
}

function changeCandidate(state: BitcoinSharedState, party: number, count: number) {
  const offers = changeOffers(state);
  let i = state.next;
  while (i < BITCOIN_SCAN_LIMIT && i <= state.highestUsed + BITCOIN_GAP) {
    if (i % count === party - 1 && !offers[i]) return i;
    i++;
  }
  return null;
}

// Legacy proposals can still use any fresh index within the recovery window.
function reserveShared(state: BitcoinSharedState, p: SharedBitcoinProposal, points: string[], message: string) {
  const i = p.changeIndex;
  if (i !== null) {
    const owner = changeOffers(state)[i];
    if (i < state.next || (owner && owner !== message)) throw Error('Stale or conflicting Bitcoin change');
  }
  return reserveBitcoin({ ...state, next: i ?? state.next }, p.id, points, i ?? undefined, !!p.migration) as BitcoinSharedState;
}

function receiveState(state: BitcoinSharedState) {
  const next = state.receiveNext ?? 1, used = state.receiveUsed ?? -1;
  if (!Number.isSafeInteger(next) || next < 1 || next > BITCOIN_SCAN_LIMIT ||
      !Number.isSafeInteger(used) || used < -1 || used >= next || next > used + BITCOIN_GAP + 1)
    throw Error('Invalid Bitcoin receive cursor');
  return { next, used };
}
type Deps = {
  channelKey: () => Uint8Array;
  policyKey: () => Uint8Array;
  kv?: ReturnType<typeof openKv>;
  unlocked: () => { keyring: HDKeyring; confirmations: ConfirmationRegistry };
  store: QdShareStore;
  requireShares: () => void;
  burn: (sid: string) => Promise<void>;
  usedSids: () => Promise<string[]>;
  mergeSids: (sids: string[]) => Promise<void>;
  touch: () => void;
};
type Names = Extract<keyof VaultOps, `btcShared${string}`>;
type Handlers = { [K in Names]: (args: VaultOps[K]['req']) => Promise<VaultOps[K]['res']> };
const fromHexBytes = (value: string) => Uint8Array.from(value.match(/.{2}/g) ?? [], (b) => parseInt(b, 16));
export function createBitcoinWorker(deps: Deps) {
  const btcKv = privateBitcoinKv(deps.kv ?? openKv('qd-bitcoin'), deps.policyKey);
  const channel = createBitcoinChannel(btcKv,deps.channelKey,()=>deps.unlocked().confirmations);
  const liveApprovals = new Map<string,string>();
  const bitcoinParties = new Map<
    string,
    { party: QdParty; key: KeyShare; message: string; expiresAt: number; stage: 1 | 2 }
  >();
  function clearBitcoinKey(key: KeyShare): void {
    key.share.forEach((p) => p.fill(0));
    key.seedsOut.forEach((s) => s.fill(0));
    key.seedsIn.forEach((s) => s.fill(0));
    key.chaincode.fill(0);
  }
  function bitcoinPolicyKey(id: string): string {
    return `bitcoin-policy|${deps.unlocked().keyring.evmAddress(0)}|${id}`;
  }
  /** Every native policy pinned for this wallet on this device (ADR 0025 policy escrow). */
  async function listPolicies(): Promise<BitcoinSharedPolicy[]> {
    const prefix = bitcoinPolicyKey('');
    const out: BitcoinSharedPolicy[] = [];
    for (const key of await btcKv.keys()) {
      if (!key.startsWith(prefix)) continue;
      const policy = await btcKv.get<BitcoinSharedPolicy>(key);
      if (policy) out.push(policy);
    }
    return out;
  }
  function bitcoinSharedLedger(id: string): string {
    return `bitcoin-shared-ledger|${deps.unlocked().keyring.evmAddress(0)}|${id}`;
  }
  async function bitcoinMaterial(policy: BitcoinSharedPolicy, pinned = true) {
    deps.requireShares();
    deps.touch();
    for (const [id, state] of bitcoinParties) {
      if (state.expiresAt <= Date.now()) {
        clearBitcoinKey(state.key);
        bitcoinParties.delete(id);
      }
    }
    const { keyring } = deps.unlocked(),
      id = bitcoinPolicyId(policy);
    if (pinned) {
      const local = await btcKv.get<BitcoinSharedPolicy>(bitcoinPolicyKey(id));
      if (!local || bitcoinPolicyId(local) !== id)
        throw new Error('Compare and confirm the Bitcoin policy safety number first');
    }
    const slot = pinned ? `bitcoin:${id}` : policy.context.walletId;
    const info = await deps.store.shareInfo(slot);
    if (
      !info ||
      info.keygenId !== policy.context.keygenId ||
      info.membershipVersion !== policy.context.membershipVersion ||
      info.threshold !== policy.raccoonThreshold ||
      info.parties !== policy.members.length
    )
      throw new Error('This Bitcoin policy does not match the local Raccoon share');
    const member = policy.members.find((m) => m.partyIndex === info.partyIndex);
    if (!member || member.participantId !== info.participantId || member.xpub !== keyring.btcSharedRoot(policy.context))
      throw new Error('This device is not an enrolled native signer');
    const bytes = await deps.store.shareBytes(slot);
    let key: KeyShare;
    try {
      key = decodeKeyShare(bytes);
    } finally {
      wipe(bytes);
    }
    const party = new QdParty(key);
    if (
      key.index !== info.partyIndex ||
      bitcoinWireText(encodePublicKey(party.publicKey(policy.derivationIndex))) !== policy.raccoonPublicKey
    ) {
      clearBitcoinKey(key);
      throw new Error('Bitcoin Raccoon public key mismatch');
    }
    return { id, info, party, key, member };
  }
  async function requireBitcoinApproval(policy: BitcoinSharedPolicy, proposal: SharedBitcoinProposal): Promise<string> {
    reviewSharedBitcoin(policy, proposal);
    const message = Array.from(sharedBitcoinMessage(policy, proposal), (b) => b.toString(16).padStart(2, '0')).join('');
    const saved = (await btcKv.get<BitcoinSharedState>(bitcoinSharedLedger(proposal.policyId)))?.records?.[proposal.id];
    if (saved?.message !== message || !saved.consent || liveApprovals.get(message) !== saved.consent.nonce)
      throw new Error('Review and approve this Bitcoin proposal on this device');
    return message;
  }

  /**
   * The plaintext of this policy's recovery backup: sealed under the wallet
   * password by btcSharedExport, or escrowed under the recovery phrase (ADR 0025).
   * The caller wipes it.
   */
  async function exportPlain(policy: BitcoinSharedPolicy): Promise<{ policyId: string; plain: Uint8Array }> {
    const m = await bitcoinMaterial(policy);
    let bytes: Uint8Array | undefined, plain: Uint8Array | undefined; // plain is returned; the caller wipes it
    try {
      bytes = await deps.store.shareBytes(`bitcoin:${m.id}`);
      const state = ledgerState(await btcKv.get<BitcoinSharedState>(bitcoinSharedLedger(m.id))) as BitcoinSharedState;
      if (Object.keys(state.signed).some((id) => !state.records?.[id]?.partial))
        throw new Error('Finish legacy signed proposals on this device before exporting a complete recovery backup');
      plain = new TextEncoder().encode(
        JSON.stringify({
          version: 1,
          policy,
          info: m.info,
          channelDigest:await channel.anchor({context:policy.context,participant:m.info.participantId}),
          share: bitcoinWireText(bytes),
          state,
          sids: await deps.usedSids(),
        }),
      );
      return { policyId: m.id, plain };
    } finally {
      clearBitcoinKey(m.key);
      if (bytes) wipe(bytes);
    }
  }
  /**
   * Validates and installs a recovery backup's plaintext for policyId, whether
   * it came from a password backup or a phrase escrow (ADR 0025). Wipes plain.
   */
  async function importPlain(policyId: string, plain: Uint8Array, expectedWallet?: string) {
    let bytes: Uint8Array | undefined, key: KeyShare | undefined;
    try {
      const data = JSON.parse(new TextDecoder().decode(plain)) as {
        version: number;
        policy: BitcoinSharedPolicy;
        info: ShareInfo;
        share: string;
        channelDigest?:string;
        state: BitcoinSharedState;
        sids: string[];
      };
      const id = bitcoinPolicyId(data.policy),
        member = data.policy.members.find((m) => m.partyIndex === data.info.partyIndex);
      if (
        data.version !== 1 ||
        (expectedWallet !== undefined && data.policy.context.walletId !== expectedWallet) ||
        id !== policyId ||
        !member ||
        member.participantId !== data.info.participantId ||
        member.xpub !== deps.unlocked().keyring.btcSharedRoot(data.policy.context) ||
        data.info.walletId !== data.policy.context.walletId ||
        data.info.keygenId !== data.policy.context.keygenId ||
        data.info.membershipVersion !== data.policy.context.membershipVersion ||
        data.info.threshold !== data.policy.raccoonThreshold ||
        data.info.parties !== data.policy.members.length ||
        !Array.isArray(data.sids) ||
        data.sids.length > 100000 ||
        data.sids.some((s) => typeof s !== 'string' || !/^[0-9a-f]{64}$/.test(s))
      )
        throw new Error('Recovery backup belongs to another native wallet or policy');
      bytes = bitcoinWireBytes(data.share);
      key = decodeKeyShare(bytes);
      if (
        key.index !== data.info.partyIndex || bytesToHex(masterKeyFingerprint(key)) !== data.info.fingerprint ||
        bitcoinWireText(encodePublicKey(new QdParty(key).publicKey(data.policy.derivationIndex))) !==
          data.policy.raccoonPublicKey
      )
        throw new Error('Recovered Raccoon share does not match this Bitcoin policy');
      const state = ledgerState(data.state) as BitcoinSharedState;
      changeOffers(state);
      if (Object.keys(state.records ?? {}).length > 1000 || Object.keys(state.reservations).length > 100000)
        throw new Error('Bitcoin recovery metadata is oversized');
      for (const [recordId, r] of Object.entries(state.records ?? {})) {
        const auditTime = Math.min(Date.now(), r.proposal.expiresAt - 1);
        if (
          recordId !== r.proposal.id ||
          r.proposal.policyId !== id ||
          bytesToHex(sharedBitcoinMessage(data.policy, r.proposal, auditTime)) !== r.message
        )
          throw new Error('Invalid recovered Bitcoin payment');
        if (r.partial || r.final) {
          if (!r.approval) throw new Error('Missing recovered Raccoon authorization');
          verifyBitcoinApproval(data.policy, r.proposal, r.approval, auditTime);
          for (const point of psbtOutpoints(r.proposal.psbt))
            if (state.reservations[point] !== recordId) {
              const owner = state.records?.[state.reservations[point]!];
              if (
                !r.proposal.migration ||
                !owner ||
                (!owner.partial && !owner.final) ||
                !psbtOutpoints(owner.proposal.psbt).includes(point)
              )
                throw new Error('Missing signed-input reservation');
            }
          if (r.proposal.changeIndex !== null && state.next <= r.proposal.changeIndex)
            throw new Error('Recovery would reuse a signed change address');
        }
        if (r.partial) verifySavedBitcoinPartial(data.policy, r.proposal, r.partial, data.info.partyIndex);
        if (r.final && verifySavedBitcoinTransaction(data.policy, r.proposal, r.final.raw).txid !== r.final.txid)
          throw new Error('Recovered Bitcoin transaction ID mismatch');
      }
      for (const [recordId, signed] of Object.entries(state.signed)) {
        const r = state.records?.[recordId];
        if (!r?.partial || signed.raw !== r.partial)
          throw new Error('Legacy signed metadata requires its original device and proposal');
      }
      for (const [point, owner] of Object.entries(state.reservations))
        if (!/^[0-9a-f]{64}:[0-9]{1,10}$/.test(point) || !state.records?.[owner])
          throw new Error('Invalid recovered coin reservation');
      // Validate everything before installing the share. Atomic cursor/reservation
      // merge is conservative across tabs. Import never revives an old consent.
      if(data.channelDigest!==undefined)
        await channel.anchor({context:data.policy.context,participant:data.info.participantId},data.channelDigest);
      await deps.mergeSids(data.sids);
      await btcKv.update<BitcoinSharedState>(bitcoinSharedLedger(id), (previous) => {
        const current = ledgerState(previous) as BitcoinSharedState;
        for (const [point, owner] of Object.entries(state.reservations))
          if (current.reservations[point] && current.reservations[point] !== owner)
            throw new Error('Recovery conflicts with a local signed payment');
        for (const [i, digest] of Object.entries(changeOffers(current)))
          if (state.offers?.[i] && state.offers[i] !== digest) throw Error('Conflicting recovered change offers');
        const records: Record<string, BitcoinSharedRecord> = Object.fromEntries(
          Object.entries(state.records ?? {}).map(([key, record]) => [
            key,
            { ...record, consent: undefined, status: 'pending' },
          ]),
        );
        for (const [key, record] of Object.entries(current.records ?? {})) {
          if (records[key] && records[key]!.message !== record.message)
            throw new Error('Recovery proposal conflicts with local history');
          const restored = records[key];
          if (restored?.final && record.final && restored.final.raw !== record.final.raw)
            throw Error('Recovery conflicts with finalized payment');
          if (restored?.partial && record.partial && restored.partial !== record.partial)
            throw Error('Recovery conflicts with native signature');
          records[key] = restored ? { ...record, consent: undefined,
            final: record.final ?? restored.final, partial: record.partial ?? restored.partial,
            approval: record.approval ?? restored.approval } : record;
        }
        return {
          ...current,
          offers: { ...state.offers, ...changeOffers(current) },
          peerReceive: Object.fromEntries(data.policy.members.map(({partyIndex:i})=>[i,
            Math.max(current.peerReceive?.[i]??-1,state.peerReceive?.[i]??-1)])),
          receiveNext: Math.max(receiveState(current).next, receiveState(state).next),
          receiveUsed: Math.max(receiveState(current).used, receiveState(state).used),
          next: Math.max(current.next, state.next),
          highestUsed: Math.max(current.highestUsed, state.highestUsed),
          reservations: { ...state.reservations, ...current.reservations },
          signed: { ...state.signed, ...current.signed },
          records,
        };
      });
      await deps.store.putBitcoinArchive(id, data.info, bytes);
      await btcKv.set(bitcoinPolicyKey(id), data.policy);
      liveApprovals.clear();
      return { policyId: id };
    } finally {
      if (key) clearBitcoinKey(key);
      if (bytes) wipe(bytes);
      wipe(plain);
    }
  }
  const handlers: Handlers = {
    async btcSharedDirectory(req) {
      if(req.confirmation) {
        deps.requireShares();
        const c=req.context;
        const active=await deps.store.shareInfo(c.walletId);
        const archived=(await listPolicies()).find(p=>p.context.walletId===c.walletId &&
          p.context.accountId===c.accountId && p.context.keygenId===c.keygenId &&
          p.context.membershipVersion===c.membershipVersion);
        const info=archived ? await deps.store.shareInfo('bitcoin:'+bitcoinPolicyId(archived)) : active;
        if (!info || info.participantId!==req.participant || info.keygenId!==c.keygenId ||
            info.membershipVersion!==c.membershipVersion || info.parties!==req.peers?.length ||
            (archived && !archived.members.every(m=>req.peers!.some(p=>p.id===m.participantId))))
          throw Error('Private roster does not match local Bitcoin membership');
      }
      return channel.directory(req);
    },
    btcSharedSeal: channel.seal,
    btcSharedOpen: channel.open,
    async btcSharedAllocations({policy,events}) {
      const m=await bitcoinMaterial(policy);
      try {
        const participant=m.info.participantId;
        if(events.length>512) throw Error("Too many Bitcoin allocations");
        let receive=-1;
        const peerReceive:Record<string,number>={};
        const offers:Record<string,string>={};
        for (const {route,packet} of events) {
          const author=policy.members.find(member=>member.participantId===route.from);
          if(route.kind!=='allocation' || !author) throw Error('Invalid allocation sender');
          const v=await channel.open({context:policy.context,participant,route,packet}) as
            {policyId:string;branch:number;index:number;message?:string};
          if(v.policyId!==m.id || !Number.isSafeInteger(v.index) || v.index<0 || v.index>=BITCOIN_SCAN_LIMIT ||
             (v.branch!==0 && v.branch!==1) || (v.index-(1-v.branch))%policy.members.length!==author.partyIndex-1)
            throw Error('Invalid participant allocation');
          if(v.branch===0) {
            peerReceive[author.partyIndex]=Math.max(peerReceive[author.partyIndex]??-1,v.index);
            if(route.from===participant) receive=Math.max(receive,v.index);
          }
          else {
            if(!v.message || !/^[a-f0-9]{64}$/.test(v.message) || (offers[v.index] && offers[v.index]!==v.message))
              throw Error('Conflicting change announcements');
            offers[v.index]=v.message;
          }
        }
        if(events.length) await btcKv.update<BitcoinSharedState>(bitcoinSharedLedger(m.id),old=>{
          const state=ledgerState(old) as BitcoinSharedState;
          for(const [i,hash] of Object.entries(offers))
            if(state.offers?.[i] && state.offers[i]!==hash) throw Error('Conflicting local change reservation');
          for(const [party,index] of Object.entries(state.peerReceive??{}))
            peerReceive[party]=Math.max(peerReceive[party]??-1,index);
          const next={...state,peerReceive,receiveNext:Math.max(receiveState(state).next,receive+1),offers:{...state.offers,...offers}};
          receiveState(next);
          return next;
        });
        return events.length;
      } finally {clearBitcoinKey(m.key);}
    },
    async btcSharedEnroll({ context, participantId, derivationIndex, confirmation }) {
      deps.unlocked().confirmations.consume(confirmation, bitcoinEnrollmentConsent(context, participantId, derivationIndex));
      const { keyring } = deps.unlocked();
      deps.requireShares();
      deps.touch();
      const info = await deps.store.shareInfo(context.walletId);
      if (
        !info ||
        info.keygenId !== context.keygenId ||
        info.membershipVersion !== context.membershipVersion ||
        info.participantId !== participantId ||
        context.network !== 'testnet4'
      )
        throw new Error('Shared Bitcoin enrollment context mismatch');
      const bytes = await deps.store.shareBytes(context.walletId);
      let key: KeyShare;
      try {
        key = decodeKeyShare(bytes);
      } finally {
        wipe(bytes);
      }
      try {
        const entry = {
          ...context,
          participantId,
          partyIndex: info.partyIndex,
          derivationIndex,
          threshold: info.threshold,
          parties: info.parties,
          xpub: keyring.btcSharedRoot(context),
          raccoonPublicKey: bitcoinWireText(encodePublicKey(new QdParty(key).publicKey(derivationIndex))),
        };
        return keyring.withBtcSharedPrivateKey(context, 0, 0, (privateKey) => signBitcoinEnrollment(entry, privateKey));
      } finally {
        clearBitcoinKey(key);
      }
    },
    async btcSharedPin({ policy, confirmation }) {
      const material = await bitcoinMaterial(policy, false);
      try {
        deps.unlocked().confirmations.consume(confirmation, {
          kind: 'bitcoin-shared',
          policyId: material.id,
          message: material.id,
        });
        await deps.store.archiveBitcoinShare(material.id, policy.context.walletId);
        await btcKv.set(bitcoinPolicyKey(material.id), policy);
        return { policyId: material.id };
      } finally {
        clearBitcoinKey(material.key);
      }
    },
    async btcSharedPlan({ policy, highestUsed, receiveUsed, issueReceive }) {
      const material = await bitcoinMaterial(policy);
      try {
        const key = bitcoinSharedLedger(material.id);
        let issued: number | undefined;
        const state = highestUsed === undefined && receiveUsed === undefined && !issueReceive
          ? ledgerState(await btcKv.get<BitcoinSharedState>(key)) as BitcoinSharedState
          : await btcKv.update<BitcoinSharedState>(key, value => {
            const current = ledgerState(value) as BitcoinSharedState;
            const prior = receiveState(current);
            if (receiveUsed !== undefined && (!Number.isSafeInteger(receiveUsed) || receiveUsed < -1 ||
                receiveUsed >= BITCOIN_SCAN_LIMIT)) throw Error('Invalid receive discovery');
            const used = Math.max(prior.used, receiveUsed ?? -1);
            let next = Math.max(prior.next, used + 1);
            if (issueReceive) {
              // Reserve index zero for historical deposits and migration. Separate participant lanes.
              while ((next - 1) % policy.members.length !== material.info.partyIndex - 1) next++;
              if (next >= BITCOIN_SCAN_LIMIT || next > used + BITCOIN_GAP)
                throw Error('Receive gap full. Wait for an issued address to receive funds and refresh.');
              issued = next++;
            }
            return { ...(highestUsed === undefined ? current : recordDiscovery(current, highestUsed)),
              receiveNext: next, receiveUsed: used };
          });
        return { next: state.next, candidate: changeCandidate(state, material.info.partyIndex, policy.members.length), receiveNext: receiveState(state).next, issued, unavailable: Object.keys(state.reservations) };
      } finally {
        clearBitcoinKey(material.key);
      }
    },
    async btcSharedOffer({ policy, proposal }) {
      reviewSharedBitcoin(policy, proposal);
      const i = proposal.changeIndex;
      if (proposal.version !== 2 || i === null || proposal.migration) throw Error('Expected a fresh change proposal');
      const message = bytesToHex(sharedBitcoinMessage(policy, proposal));
      const material = await bitcoinMaterial(policy);
      try {
        await btcKv.update<BitcoinSharedState>(bitcoinSharedLedger(material.id), value => {
          const state = ledgerState(value) as BitcoinSharedState;
          if (i !== changeCandidate(state, material.info.partyIndex, policy.members.length))
            throw Error('Change already allocated or outside recovery gap. Refresh before proposing.');
          return { ...state, offers: { ...state.offers, [i]: message } };
        });
        return true;
      } finally { clearBitcoinKey(material.key); }
    },
    async btcSharedApprove({ policy, proposal, confirmation }) {
      reviewSharedBitcoin(policy, proposal);
      const material = await bitcoinMaterial(policy);
      try {
        const message = Array.from(sharedBitcoinMessage(policy, proposal), (b) => b.toString(16).padStart(2, '0')).join(
          '',
        );
        deps.unlocked().confirmations.consume(confirmation, { kind: 'bitcoin-shared', policyId: material.id, message });
        if (proposal.version !== 2)
          throw new Error('Create a fresh Bitcoin proposal to use the current signing protocol');
        let consent: BitcoinConsent = {
          from: material.info.partyIndex,
          nonce: bytesToHex(crypto.getRandomValues(new Uint8Array(32))),
        };
        await btcKv.update<BitcoinSharedState>(bitcoinSharedLedger(material.id), (previous) => {
          const state = ledgerState(previous) as BitcoinSharedState,
            old = state.records?.[proposal.id];
          if (proposal.changeIndex !== null && !old?.partial && !old?.final) {
            const owner = changeOffers(state)[proposal.changeIndex];
            if (proposal.changeIndex < state.next || (owner && owner !== message))
              throw Error('Stale or conflicting Bitcoin change');
          }
          if (old) {
            if (old.message !== message) throw new Error('Proposal identifier already used; create a fresh proposal');
            if (old.consent) {
              consent = old.consent;
              return state;
            }
            if (old.partial || old.final) throw new Error('Use saved-payment recovery for an already signed proposal');
            return { ...state, records: { ...state.records, [proposal.id]: { ...old, consent, status: 'pending' } } };
          }
          if (Object.keys(state.records ?? {}).length >= 1000)
            throw new Error('Bitcoin payment storage capacity reached; export recovery data');
          return {
            ...state,
            records: { ...state.records, [proposal.id]: { proposal, message, consent, status: 'pending' } },
          };
        });
        deps.unlocked();
        liveApprovals.set(message, consent.nonce);
        return { message, ...consent };
      } finally {
        clearBitcoinKey(material.key);
      }
    },
    async btcSharedRound({ policy, proposal, consents, round, inputs }) {
      const message = await requireBitcoinApproval(policy, proposal),
        consent = (await btcKv.get<BitcoinSharedState>(bitcoinSharedLedger(proposal.policyId)))?.records?.[proposal.id]
          ?.consent,
        sid = bytesToHex(bitcoinSigningSid(policy, proposal, consents)),
        stateKey = `${bitcoinPolicyKey(proposal.policyId)}|${proposal.id}|${sid}`;
      if (proposal.version !== 2 || !consent || consents.find((c) => c.from === consent.from)?.nonce !== consent.nonce)
        throw new Error('Bitcoin signer consent randomness mismatch');
      if (![1, 2, 3].includes(round) || inputs.length !== (round === 1 ? 0 : proposal.active.length))
        throw Error('Unexpected Bitcoin signing round or participant count');
      const transcript = round === 1 ? [] : proposal.active.map(from => {
        const found = inputs.filter(input => input.from === from);
        if (found.length !== 1 || typeof found[0]!.payload !== 'string') throw Error('Incomplete Raccoon round');
        return found[0]!.payload;
      });
      const digest = bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256',
        new TextEncoder().encode(JSON.stringify([sid, round, transcript])))));
      type StoredRound = { from: number; payload: string; digest: string };
      const roundKey = (n: number) => `bitcoin-round|${stateKey}|${n}`;
      if (round !== 1) {
        const mine = await btcKv.get<StoredRound>(roundKey(round - 1));
        if (!mine || mine.from !== consent.from || mine.payload !== transcript[proposal.active.indexOf(consent.from)])
          throw Error('Coordinator changed this device’s prior Bitcoin round');
      }
      const cached = await btcKv.get<StoredRound>(roundKey(round));
      if (cached) {
        if (cached.digest !== digest || cached.from !== consent.from) throw Error('Bitcoin round transcript changed');
        return { from: cached.from, payload: cached.payload };
      }
      const material = await bitcoinMaterial(policy);
      const index = material.info.partyIndex;
      if (!proposal.active.includes(index)) {
        clearBitcoinKey(material.key);
        throw new Error('This device is not a selected Raccoon signer');
      }
      try {
        if (round === 1) {
          if (bitcoinParties.size >= 8) throw new Error('Too many active Bitcoin signing sessions');
          await deps.burn(sid);
          const output = material.party.round1({
            sid: fromHexBytes(sid),
            act: proposal.active,
            derivationIndex: policy.derivationIndex,
            msg: fromHexBytes(message),
          });
          bitcoinParties.set(stateKey, {
            party: material.party,
            key: material.key,
            message,
            expiresAt: proposal.expiresAt,
            stage: 1,
          });
          const result = { from: index, payload: bitcoinWireText(encodeRound1(output)) };
          await btcKv.set(roundKey(round), { ...result, digest });
          return result;
        }
        clearBitcoinKey(material.key);
        const state = bitcoinParties.get(stateKey);
        if (!state || state.message !== message || state.stage !== round - 1)
          throw new Error('Bitcoin signing state was lost; start a fresh proposal');
        const ordered = transcript.map(bitcoinWireBytes);
        if (round === 2) {
          const output = state.party.round2(
            fromHexBytes(sid),
            ordered.map((b, i) => decodeRound1(proposal.active[i]!, b)),
          );
          state.stage = 2;
          const result = { from: index, payload: bitcoinWireText(encodeRound2(output, proposal.active)) };
          await btcKv.set(roundKey(round), { ...result, digest });
          return result;
        }
        const output = state.party.round3(
          fromHexBytes(sid),
          ordered.map((b, i) => decodeRound2(proposal.active[i]!, b, proposal.active)),
        );
        const result = { from: index, payload: bitcoinWireText(encodeRound3(output)) };
        bitcoinParties.delete(stateKey);
        clearBitcoinKey(state.key);
        await btcKv.set(roundKey(round), { ...result, digest });
        return result;
      } catch (error) {
        const state = bitcoinParties.get(stateKey);
        if (state) {
          clearBitcoinKey(state.key);
          bitcoinParties.delete(stateKey);
        }
        clearBitcoinKey(material.key);
        throw error;
      }
    },
    async btcSharedNativeSign({ policy, proposal, approval }) {
      const message = await requireBitcoinApproval(policy, proposal);
      const material = await bitcoinMaterial(policy);
      try {
        verifyBitcoinApproval(policy, proposal, approval);
        let partial = '';
        const points = psbtOutpoints(proposal.psbt),
          ledgerKey = bitcoinSharedLedger(material.id);
        await btcKv.update<BitcoinSharedState>(ledgerKey, (value) => {
          const previous = ledgerState(value) as BitcoinSharedState;
          const local = previous.records?.[proposal.id];
          if (!local?.consent || local.message !== message || local.consent.from !== material.info.partyIndex ||
              liveApprovals.get(message) !== local.consent.nonce) throw Error('Review this Bitcoin payment again');
          if (local.partial) {
            verifySavedBitcoinPartial(policy,proposal,local.partial,material.info.partyIndex);
            partial = local.partial;
            return previous;
          }
          const state = reserveShared(previous, proposal, points, message);
          const record = state.records?.[proposal.id];
          if (!record?.consent) throw new Error('Missing local Bitcoin approval');
          partial = signSharedBitcoin(policy, proposal, approval, material.info.partyIndex, (branch, index, fn) =>
            deps.unlocked().keyring.withBtcSharedPrivateKey(policy.context, branch, index, fn),
          );
          return {
            ...state,
            signed: { ...state.signed, [proposal.id]: { txid: proposal.id, raw: partial, createdAt: Date.now() } },
            records: { ...state.records, [proposal.id]: { ...record, partial, approval } },
          };
        });
        return { partial, from: material.info.partyIndex };
      } finally {
        clearBitcoinKey(material.key);
      }
    },
    async btcSharedFinalize({ policy, proposal, approval, partials }) {
      const material = await bitcoinMaterial(policy);
      try {
        const message = await requireBitcoinApproval(policy, proposal);
        const finalized = finalizeSharedBitcoin(policy, proposal, approval, partials);
        await btcKv.update<BitcoinSharedState>(bitcoinSharedLedger(material.id), (previous) => {
          let state = ledgerState(previous) as BitcoinSharedState;
          const record = state.records?.[proposal.id],
            points = psbtOutpoints(proposal.psbt);
          if (!record?.consent || record.message !== message || liveApprovals.get(message) !== record.consent.nonce)
            throw new Error('Review this Bitcoin payment again');
          if (!points.every((point) => state.reservations[point] === proposal.id))
            state = reserveShared(state, proposal, points, record.message);
          return { ...state, records: { ...state.records, [proposal.id]: { ...record, final: finalized, approval } } };
        });
        return finalized;
      } finally {
        clearBitcoinKey(material.key);
      }
    },
    async btcSharedStatus({ policy }) {
      const m = await bitcoinMaterial(policy);
      try {
        const state = ledgerState(await btcKv.get<BitcoinSharedState>(bitcoinSharedLedger(m.id))) as BitcoinSharedState;
        const records = Object.fromEntries(Object.entries(state.records ?? {}).map(([id, record]) => {
          const { amount, recipient } = record.proposal;
          return [id, { proposal: { id, amount, recipient }, status: record.status }];
        }));
        return { next: state.next, reservations: state.reservations, records };
      } finally {
        clearBitcoinKey(m.key);
      }
    },
    async btcSharedSaved({ policy, id }) {
      const m = await bitcoinMaterial(policy);
      try {
        const record = (await btcKv.get<BitcoinSharedState>(bitcoinSharedLedger(m.id)))?.records?.[id];
        if (!record) throw new Error('Saved Bitcoin payment not found');
        const auditTime = Math.min(Date.now(), record.proposal.expiresAt - 1);
        validateSharedBitcoinProposal(policy, record.proposal, auditTime);
        if (record.final) {
          if (!record.approval) throw new Error('Missing saved Raccoon authorization');
          verifyBitcoinApproval(policy, record.proposal, record.approval, auditTime);
          const final = verifySavedBitcoinTransaction(policy, record.proposal, record.final.raw);
          if (final.txid !== record.final.txid) throw new Error('Saved Bitcoin transaction ID mismatch');
          return { proposal: record.proposal, final };
        }
        return { proposal: record.proposal };
      } finally {
        clearBitcoinKey(m.key);
      }
    },
    async btcSharedReconcile({ policy, id, txid, status }) {
      const m = await bitcoinMaterial(policy);
      try {
        if (!['pending', 'confirmed'].includes(status)) throw new Error('Invalid Bitcoin transaction status');
        await btcKv.update<BitcoinSharedState>(bitcoinSharedLedger(m.id), (previous) => {
          const state = ledgerState(previous) as BitcoinSharedState,
            record = state.records?.[id];
          if (!record?.final || record.final.txid !== txid) throw new Error('Result does not match the saved payment');
          // Never release signed inputs or rewind change: an old signature can
          // remain usable after local expiry or a Bitcoin reorganization.
          return {
            ...state,
            records: {
              ...state.records,
              [id]: { ...record, status: status === 'confirmed' ? 'confirmed' : 'submitted' },
            },
          };
        });
      } finally {
        clearBitcoinKey(m.key);
      }
    },
    async btcSharedExport({ policy }) {
      const { policyId, plain } = await exportPlain(policy);
      try {
        return await deps.store.sealBitcoinBackup(policyId, plain);
      } finally {
        wipe(plain);
      }
    },
    async btcSharedImport({ backup, password, walletId }) {
      if (!walletId) throw Error("Select a shared wallet before importing");
      deps.unlocked();
      deps.requireShares();
      deps.touch();
      const plain = await deps.store.openBitcoinBackup(backup, password);
      return importPlain(backup.policyId, plain, walletId);
    },
  };
  return {
    handlers,
    /** ADR 0025 policy escrow: the same plaintext and validation as the password backups. */
    escrow: { exportPlain, importPlain, listPolicies },
    lock() {
      channel.lock();
      liveApprovals.clear();
      for (const state of bitcoinParties.values()) clearBitcoinKey(state.key);
      bitcoinParties.clear();
    },
  };
}
