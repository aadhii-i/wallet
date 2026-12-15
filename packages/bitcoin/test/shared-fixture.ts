import { spawn } from 'node:child_process';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import { bech32 } from '@scure/base';
import {
  generateRecipientKeyPair, dkgRound1, dkgRound2, dkgRound3,
  dkgRound4Reveal, dkgRound4Combine, dkgShare,
} from '@qd/wallet-core';
import type { BitcoinSharedContext } from '@qd/wallet-core';
import { expect } from 'vitest';

export async function sharedDkg(context: BitcoinSharedContext) {
  const c = { ...context, threshold: 2, parties: 3 };
  const recipients = await Promise.all([1,2,3].map(() => generateRecipientKeyPair()));
  const r1 = recipients.map((_, i) => dkgRound1(c, i + 1));
  const rs = r1.map(x => dkgRound2(c, x.state).r);
  const r3 = await Promise.all(r1.map(x => dkgRound3(c, x.state, r1.map(r => r.commitR), rs,
    recipients.map(k => k.publicKey))));
  const envs = r3.flatMap((r,i) => r.envelopes.map(e => ({from:i+1,...e})));
  const ts = r3.map(x => dkgRound4Reveal(c, x.state).t);
  const combined = await Promise.all(r3.map((r,i) => dkgRound4Combine(c,r.state,r3.map(x=>x.commitT),ts,
    envs.filter(e=>e.to===i+1),recipients[i]!.privateKey)));
  expect(new Set(combined.map(x=>x.fingerprint)).size).toBe(1);
  return combined.map(x => dkgShare(c,x.state));
}

export const regAddress = (address: string) => {
  const decoded = bech32.decode(address as `tb1${string}`);
  return bech32.encode('bcrt', decoded.words);
};

type Rpc = <T = unknown>(method:string, params?:unknown[])=>Promise<T>;
export async function withSharedRegtest(run:(rpc:Rpc)=>Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'qd-bitcoin-regtest-'));
  const port = 25000 + Math.floor(Math.random() * 15000);
  const proc = spawn(
    process.env.BITCOIND_BIN!,
    [
      '-regtest',
      '-server=1',
      '-listen=0',
      '-dnsseed=0',
      '-discover=0',
      '-connect=0',
      '-printtoconsole=0',
      `-datadir=${directory}`,
      `-rpcport=${port}`,
    ],
    { stdio: 'ignore', windowsHide: true },
  );
  let startupError: Error | undefined;
  proc.on('error', (error) => {
    startupError = error;
  });
  const rpc = async <T = unknown>(method: string, params: unknown[] = []): Promise<T> => {
    const cookie = (await readFile(join(directory, 'regtest', '.cookie'), 'utf8')).trim();
    const response = await fetch(`http://127.0.0.1:${port}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Basic ${Buffer.from(cookie).toString('base64')}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    const data = (await response.json()) as { result: T; error?: { message: string } };
    if (data.error) throw new Error(data.error.message);
    return data.result;
  };

  try {
    for (let attempt = 0; ; attempt++) {
      if (startupError) throw startupError;
      try {
        expect((await rpc<{ chain: string }>('getblockchaininfo')).chain).toBe('regtest');
        break;
      } catch (error) {
        if (attempt >= 100) throw error;
        await new Promise((r) => setTimeout(r, 100));
      }
    }

    await run(rpc);
  } finally {
    try {
      await rpc('stop');
    } catch {}
    if (proc.exitCode === null)
      await Promise.race([new Promise((r) => proc.once('exit', r)), new Promise((r) => setTimeout(r, 3000))]);
    if (proc.exitCode === null) proc.kill();
    const resolved = await realpath(directory),
      temporary = await realpath(tmpdir());
    if (!resolved.startsWith(resolve(temporary) + sep) || !basename(resolved).startsWith('qd-bitcoin-regtest-'))
      throw new Error('Unsafe temporary cleanup path');
    await rm(resolved, { recursive: true, force: true });
  }
}
