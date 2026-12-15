// Separate domain from DKG envelopes. All participants compare the roster digest
// independently before trusting any directory supplied by the coordinator.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { gcm } from '@noble/ciphers/aes.js';
import { bytesToHex, utf8ToBytes, fromBase64Url, toBase64Url } from '../encoding';
import { hpke, XWING_PUBLIC_KEY_BYTES, XWING_ENC_BYTES } from './envelope';

export type BitcoinPeer = { id: string; kem: string; verify: string };
export type BitcoinRoute = { from: string; kind: string; session: string };
export type BitcoinPacket = { v: 'btc-private-1'; roster: string; iv: string;
  boxes: [string,string][]; data: string; signature: string };
const encode = (x: unknown) => utf8ToBytes(JSON.stringify(x));
export const bitcoinChannelHash = (x: unknown) => bytesToHex(sha256(encode(x)));
const domain = 'Chamelo/BitcoinChannel/v1';
export function bitcoinChannelRoot(seed: Uint8Array) {
  return hkdf(sha256, seed, undefined, utf8ToBytes(domain), 32);
}
function decode(s: string, length?: number) {
  if (typeof s !== 'string' || s.length > 1400000) throw Error('Invalid Bitcoin channel field');
  const bytes = fromBase64Url(s);
  if ((length !== undefined && bytes.length !== length) || toBase64Url(bytes) !== s)
    throw Error('Invalid Bitcoin channel encoding');
  return bytes;
}
export function bitcoinRoster(scope: string, directory: BitcoinPeer[]) {
  if (!Array.isArray(directory) || directory.length < 2 || directory.length > 32)
    throw Error('Invalid Bitcoin participant count');
  const peers = directory.map(({id, kem, verify}) => {
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) throw Error('Invalid participant');
    decode(kem, XWING_PUBLIC_KEY_BYTES);
    decode(verify, 1952);
    return { id, kem, verify };
  }).sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  for (const field of ['id','kem','verify'] as const)
    if (new Set(peers.map(p=>p[field])).size !== peers.length) throw Error('Duplicate Bitcoin identity');
  return { peers, digest: bitcoinChannelHash([domain, scope, peers.map(p=>[p.id,p.kem,p.verify])]) };
}

export async function bitcoinChannel(root: Uint8Array, scope: string, id: string) {
  const suite = hpke();
  const derive = (label: string) => hkdf(sha256, root, undefined, encode([domain,scope,id,label]),32);
  const seed = derive('ML-DSA-65'), ikm = derive('XWing');
  const keys = ml_dsa65.keygen(seed);
  seed.fill(0);
  const pair = await suite.kem.deriveKeyPair(ikm).finally(()=>ikm.fill(0));
  const peer = { id, kem: toBase64Url(new Uint8Array(await suite.kem.serializePublicKey(pair.publicKey))),
    verify: toBase64Url(keys.publicKey) };
  let closed = false;
  function bind(directory: BitcoinPeer[], route: BitcoinRoute) {
    if (closed) throw Error('Bitcoin channel locked');
    const {peers,digest} = bitcoinRoster(scope,directory);
    const sender = peers.find(p=>p.id===route.from);
    if (!sender || !peers.some(p=>p.id===id && p.kem===peer.kem && p.verify===peer.verify))
      throw Error('Unrecognized Bitcoin identity');
    const header = [domain,scope,digest,route.from,route.kind,route.session];
    return { peers, digest, sender, header };
  }
  return {
    peer,
    close() { closed=true; keys.secretKey.fill(0); },
    async seal(directory: BitcoinPeer[], route: BitcoinRoute, value: unknown): Promise<BitcoinPacket> {
      const {peers,digest,header} = bind(directory,route);
      if (route.from !== id) throw Error('Cannot send as another participant');
      const plain = encode(value), key = randomBytes(32), iv = randomBytes(12);
      try {
        if (plain.length > 780000) throw Error('Bitcoin payload exceeds private relay limit');
        const data = toBase64Url(gcm(key,iv,encode(header)).encrypt(plain));
        const boxes: [string,string][] = [];
        for (const p of peers) {
          const recipientPublicKey = await suite.kem.deserializePublicKey(decode(p.kem));
          const {enc,ct} = await suite.seal({recipientPublicKey, info:encode([...header,p.id])},key);
          boxes.push([toBase64Url(new Uint8Array(enc)),toBase64Url(new Uint8Array(ct))]);
        }
        if (closed) throw Error('Bitcoin channel locked');
        const nonce = toBase64Url(iv);
        const signature = toBase64Url(ml_dsa65.sign(encode([header,nonce,boxes,data]),keys.secretKey));
        return {v:'btc-private-1',roster:digest,iv:nonce,boxes,data,signature};
      } finally { key.fill(0); plain.fill(0); }
    },
    async open(directory: BitcoinPeer[], route: BitcoinRoute, packet: BitcoinPacket) {
      const {peers,digest,sender,header} = bind(directory,route);
      if (packet.v !== 'btc-private-1' || packet.roster !== digest || !Array.isArray(packet.boxes) ||
          packet.boxes.length !== peers.length || !packet.boxes.every(b=>Array.isArray(b)&&b.length===2) ||
          !ml_dsa65.verify(decode(packet.signature,3309),encode([header,packet.iv,packet.boxes,packet.data]),decode(sender.verify)))
        throw Error('Unauthenticated Bitcoin message');
      const box = packet.boxes[peers.findIndex(p=>p.id===id)]!;
      const key = new Uint8Array(await suite.open({recipientKey:pair.privateKey,enc:decode(box[0],XWING_ENC_BYTES),
        info:encode([...header,id])},decode(box[1],48)));
      try {
        if (closed) throw Error('Bitcoin channel locked');
        const plain = gcm(key,decode(packet.iv,12),encode(header)).decrypt(decode(packet.data));
        try { return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(plain)) as unknown; }
        finally { plain.fill(0); }
      } finally { key.fill(0); }
    },
  };
}
