'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { motion } from 'motion/react';
import { makeAccountMeta } from '@qd/wallet-core';
import { discoverRestoredAccounts } from '@/lib/accounts';
import { finishRecovery } from '@/lib/finish-recovery';
import { useVaultGate } from '@/lib/gate';
import { PasswordRecoveryError, loginWithPassword } from '@/lib/password-recovery';
import { useMeta, useSession, toast } from '@/lib/store';
import { reportEvent } from '@/lib/sync';
import { Button } from '@/components/ui/button';
import { AuthFrame } from '@/features/auth/auth-frame';
import { ArrowRight } from 'lucide-react';
import { PasswordInput, TextInput } from '@/features/onboarding/shared';
import { t } from '@/components/ui/motion';

/**
 * Log in with username + password (ADR 0025 path B). The vault worker runs
 * OPAQUE: the password never leaves this device and the server cannot learn
 * it. On success the wallet is rebuilt from the phrase escrowed for this
 * account, and the account, shared wallets and shares are restored.
 */
export default function PasswordLogin() {
  const { ready } = useVaultGate('no-vault-or-unlocked');
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!ready) return null;

  const submit = async () => {
    setError(null);
    setBusy('Checking your password…');
    const password = pw;
    let address: string;
    try {
      address = await loginWithPassword(username, password);
    } catch (e) {
      setBusy(null);
      if (e instanceof PasswordRecoveryError) {
        setError(
          e.code === 'LOCKED' && e.lockedUntil
            ? `Too many attempts. Try again after ${new Date(e.lockedUntil).toLocaleTimeString()}, or use your recovery phrase.`
            : e.message,
        );
      } else {
        setError('Couldn’t log in. Check your connection and try again.');
      }
      return;
    }
    setPw('');
    useMeta.getState().reset();
    useMeta.getState().setAccounts([makeAccountMeta(0, address)]);
    useSession.getState().set({ status: 'unlocked', backedUp: true });
    setBusy('Restoring your accounts…');
    try {
      const { accounts } = await discoverRestoredAccounts();
      useMeta.getState().setAccounts(accounts);
    } catch {
      // Account 1 is restored; Add account restores more from the same phrase.
    }
    setBusy('Restoring your shared wallets…');
    try {
      await finishRecovery(password);
    } catch {
      toast.info('Shared wallets not restored yet', 'They are restored the next time you are online.');
    }
    void reportEvent('wallet_imported');
    router.replace('/onboarding/recovered');
  };

  return (
    <AuthFrame>
      <motion.form
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={t.base}
        onSubmit={(e) => {
          e.preventDefault();
          if (username.trim() && pw) void submit();
        }}
      >
        <h1>Log in with <br /><span>password</span></h1>
        <p className="text-muted">Enter your Chamelo username and password to restore your wallet on this device.</p>
        <TextInput id="username" label="Username" value={username} onChange={setUsername} autoFocus />
        <PasswordInput id="pw" label="Password" value={pw} onChange={setPw} autoComplete="current-password" />
        <p className="min-h-5 text-sm text-danger" role="alert" aria-live="polite">
          {error}
        </p>
        <div className="mt-2">
          <Button type="submit" block size="lg" disabled={!username.trim() || !pw} loading={!!busy} loadingText={busy ?? undefined}>
            Log in <ArrowRight size={18} aria-hidden />
          </Button>
        </div>
        <Link href="/onboarding/import" className="mt-3 text-sm font-medium text-primary hover:underline">
          Forgot password? Use your recovery phrase
        </Link>
      </motion.form>
    </AuthFrame>
  );
}
