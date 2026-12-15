import { bytesToHex, decryptPolicyEscrow, encryptPolicyEscrow, wipe, type PolicyEscrow } from '@qd/wallet-core';
import { bitcoinPolicyId, type BitcoinSharedPolicy } from '@qd/bitcoin';
import { ledgerState, type BitcoinLedger } from './bitcoin-ledger';
import type { openKv } from './idb';

// Worker only. Reuse the phrase-derived policy key so changing the vault password
// cannot orphan payment records. A local ID cannot equal a remote policy fingerprint.
export function privateBitcoinKv(raw: ReturnType<typeof openKv>, secret: () => Uint8Array) {
  const encoder = new TextEncoder();
  async function context(key:string) {
    if (!/^(bitcoin-channel|bitcoin-policy|bitcoin-shared-ledger|bitcoin-round)\|/.test(key)) throw Error('Invalid Bitcoin record');
    return 'local-v1:' + bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(key))));
  }
  function seal(id:string, value:unknown) {
    const plain=encoder.encode(JSON.stringify(value));
    try { return encryptPolicyEscrow('bitcoin',id,plain,secret()); }
    finally { wipe(plain); }
  }
  function encrypted(value:unknown): value is PolicyEscrow {
    return !!value && typeof value==='object' && 'format' in value;
  }
  function read<T>(key:string,id:string,value:unknown):T | undefined {
    if (value===undefined) return undefined;
    if (encrypted(value)) {
      if (value.format!=='qd-wallet-policy-escrow' || value.chain!=='bitcoin' || value.policyId!==id ||
          value.v!==1 || value.cipher.alg!=='aes-256-gcm') throw Error('Wrong Bitcoin record context');
      const plain=decryptPolicyEscrow(value,secret());
      try { return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(plain)) as T; }
      finally { wipe(plain); }
    }
    // Pre-upgrade local records were public. Never treat those as a live approval.
    if (!value || typeof value!=='object') throw Error('Unreadable Bitcoin record');
    if (key.startsWith('bitcoin-channel|')) throw Error('Unencrypted channel state');
    if (key.startsWith('bitcoin-policy|')) {
      if (bitcoinPolicyId(value as BitcoinSharedPolicy)!==key.split('|').at(-1)) throw Error('Stored policy mismatch');
    } else if (key.startsWith('bitcoin-shared-ledger|')) {
      ledgerState(value as BitcoinLedger);
    } else if (!('payload' in value) || typeof value.payload!=='string') throw Error('Invalid saved round');
    return value as T;
  }
  async function update<T>(key:string, change:(old:T|undefined)=>T) {
    const id=await context(key);
    let result:T;
    await raw.update<unknown>(key, old=>{
      result=change(read<T>(key,id,old));
      return seal(id,result);
    });
    return result!;
  }
  return {
    keys:raw.keys,
    update,
    async get<T>(key:string) {
      const id=await context(key);
      const value=await raw.get<unknown>(key);
      if (value===undefined || encrypted(value)) return read<T>(key,id,value);
      // Re-read inside the write transaction. Abort leaves the original intact.
      return update<T>(key,old=>{
        if (old===undefined) throw Error('Bitcoin record disappeared during upgrade');
        return old;
      });
    },
    async set(key:string,value:unknown) {
      await raw.set(key,seal(await context(key),value));
    },
  };
}
