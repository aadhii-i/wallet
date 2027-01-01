'use client';
/**
 * Distributed key generation (ADR 0027), web side: DkgPartyOps backed by the
 * vault worker. Every secret stays in the worker (sealed in the share store
 * between rounds); this file only passes public values and ciphertexts.
 */
import { fromB64url, type DkgPartyOps } from '@qd/rpc';
import { vault } from './vault-client';

export const vaultDkgOps: DkgPartyOps = {
  async encryptionKey(c, participantId) {
    const { publicKey } = await vault.call('qdPrepareKeygen', { walletId: c.walletId, keygenId: c.keygenId, participantId });
    return fromB64url(publicKey);
  },
  round1: (c, index) => vault.call('qdDkgRound1', { c, index }),
  round2: (c) => vault.call('qdDkgRound2', { c }),
  round3: (c, commitsR, rs, recipientKeys) => vault.call('qdDkgRound3', { c, commitsR, rs, recipientKeys }),
  revealT: (c) => vault.call('qdDkgRevealT', { c }),
  combine: (c, commitsT, ts, incoming) => vault.call('qdDkgCombine', { c, commitsT, ts, incoming }),
  trialRound: (c, fingerprint, setIndex, attempt, act, round, inputs) => vault.call('qdDkgTrialRound', { c, fingerprint, setIndex, attempt, act, round, inputs }),
  finish: (c, participantId, fingerprint) => vault.call('qdDkgFinish', { c, participantId, fingerprint }),
};
