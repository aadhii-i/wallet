'use client';
import type { VaultOps, VaultOp, VaultRequestMsg, VaultResponseMsg } from './vault-protocol';

export class VaultClientError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'VaultClientError';
  }
}

type Pending = { resolve: (v: unknown) => void; reject: (e: unknown) => void; timer: ReturnType<typeof setTimeout>; op: VaultOp };
const EPOCH = 'chamelo:lock:v1';

/** UI-thread handle to the KeyWorker. Holds no secrets itself. */
export class VaultClient {
  private worker: Worker | undefined;
  private seq = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly lockListeners = new Set<() => void>();
  private epoch: string | null = null;
  private watching = false;
  private channel?: BroadcastChannel;

  private stop(code = 'LOCKED') {
    const old = this.worker;
    this.worker = undefined;
    old?.terminate();
    for (const request of this.pending.values()) {
      clearTimeout(request.timer);
      request.reject(new VaultClientError(code, 'Wallet session ended. Check saved operations before retrying.'));
    }
    this.pending.clear();
    this.lockListeners.forEach(listener => listener());
  }

  private synchronize() {
    const current = localStorage.getItem(EPOCH);
    if (current !== this.epoch) {
      this.epoch = current;
      if (this.worker) this.stop();
    }
  }

  private notifyPeers() {
    const epoch = crypto.randomUUID();
    try {
      localStorage.setItem(EPOCH, epoch);
    } catch (error) {
      // Notify active tabs even at quota. Still report the missing durable marker.
      if (typeof BroadcastChannel !== 'undefined') {
        const channel = this.channel ?? new BroadcastChannel(EPOCH);
        channel.postMessage('lock');
        if (!this.channel) channel.close();
      }
      throw error;
    }
    this.epoch = epoch;
  }

  private ensure(): Worker {
    if (!this.watching) {
      if (typeof BroadcastChannel !== 'undefined') {
        this.channel = new BroadcastChannel(EPOCH);
        this.channel.onmessage = () => this.stop();
      }
      window.addEventListener('storage', event => {
        if (event.key === EPOCH || event.key === null) this.synchronize();
      });
      window.addEventListener('pageshow', () => this.synchronize());
      this.watching = true;
    }
    this.synchronize();
    if (!this.worker) {
      const worker = this.worker = new Worker(new URL('./key-worker.ts', import.meta.url), { type: 'module', name: 'qd-key-worker' });
      worker.onerror = worker.onmessageerror = () => {
        if (worker === this.worker) this.stop('WORKER_FAILED');
      };
      this.worker.onmessage = (ev: MessageEvent<VaultResponseMsg>) => {
        if (worker !== this.worker) return;
        try { this.synchronize(); } catch { this.stop('STORAGE_ERROR'); }
        if (worker !== this.worker) return;
        const msg = ev.data;
        if ('event' in msg) {
          if (msg.event === 'locked') {
            this.stop();
            this.notifyPeers();
          }
          return;
        }
        const p = this.pending.get(msg.id);
        if (!p) return;
        clearTimeout(p.timer);
        this.pending.delete(msg.id);
        if (msg.ok && (p.op === 'changePassword' || p.op === 'wipe')) {
          try { this.notifyPeers(); } catch {
            this.stop('STORAGE_ERROR');
            p.reject(new VaultClientError('STORAGE_ERROR', 'Check the wallet state before retrying.'));
            return;
          }
        }
        if (msg.ok) p.resolve(msg.result);
        else p.reject(new VaultClientError(msg.error.code, msg.error.message));
      };
    }
    return this.worker;
  }

  call<K extends VaultOp>(op: K, ...args: VaultOps[K]['req'] extends void ? [] : [VaultOps[K]['req']]): Promise<VaultOps[K]['res']> {
    if (op === 'lock') {
      this.stop();
      try { this.notifyPeers(); } catch { return Promise.reject(new VaultClientError('STORAGE_ERROR', 'Lock other tabs manually.')); }
      return Promise.resolve(undefined as VaultOps[K]['res']);
    }
    let w: Worker;
    try { w = this.ensure(); } catch {
      this.stop('WORKER_FAILED');
      return Promise.reject(new VaultClientError('WORKER_FAILED', 'Secure wallet runtime unavailable'));
    }
    const id = this.seq++;
    const msg: VaultRequestMsg<K> = { id, op, args: args[0] as VaultOps[K]['req'] };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.worker === w && this.pending.has(id)) this.stop('WORKER_TIMEOUT');
      }, 120_000);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer, op });
      try { w.postMessage(msg); } catch { this.stop('WORKER_FAILED'); }
    });
  }

  onAutoLock(listener: () => void): () => void {
    this.lockListeners.add(listener);
    return () => this.lockListeners.delete(listener);
  }
}

export const vault = new VaultClient();
