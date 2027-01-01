'use client';
import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { motion } from 'motion/react';
import { useVaultGate, refreshVaultStatus } from '@/lib/gate';
import { toast, useMeta, useSession } from '@/lib/store';
import { reportEvent } from '@/lib/sync';
import { vault, VaultClientError } from '@/lib/vault-client';
import { Button } from '@/components/ui/button';
import { RemoveWalletSheet } from '@/features/security/remove-wallet-sheet';
import { AuthFrame } from '@/features/auth/auth-frame';
import { LockKeyhole } from 'lucide-react';
import { PasswordInput } from '@/features/onboarding/shared';
import { t } from '@/components/ui/motion';
import { reconcileWithVault } from '@/lib/accounts';

function Unlock() {
  const { ready } = useVaultGate('locked');
  const router = useRouter();
  const next = useSearchParams().get('next');
  const [pw, setPw] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(0);
  const [lockedUntil, setLockedUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [resetOpen, setResetOpen] = useState(false);
  const [fails, setFails] = useState(0);

  useEffect(() => {
    void vault.call('status').then((s) => setLockedUntil(s.lockedUntil));
  }, []);
  useEffect(() => {
    if (lockedUntil <= now) return;
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [lockedUntil, now]);

  if (!ready) return null;
  const waiting = lockedUntil > now;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pw || waiting) return;
    setBusy(true);
    setError(null);
    try {
      await vault.call('unlock', { password: pw });
      setPw('');
      useSession.getState().set({ status: 'unlocked' });
      await refreshVaultStatus();
      await vault.call('setAutoLock', { minutes: useMeta.getState().autoLockMinutes });
      // Stored account metadata must match what this phrase derives before anything is shown.
      if ((await reconcileWithVault()) === 'rebuilt') toast.info('Accounts reloaded from your wallet', 'Use Add account to restore more accounts from your phrase.');
      router.replace(next && next.startsWith('/') && !next.startsWith('//') ? next : '/home');
    } catch (err) {
      const code = err instanceof VaultClientError ? err.code : 'INTERNAL';
      setError(code === 'WRONG_PASSWORD' ? 'Incorrect password' : code === 'TOO_MANY_ATTEMPTS' ? 'Too many attempts. Please wait.' : 'Couldn’t unlock. Try again.');
      setShake((s) => s + 1);
      setFails((f) => {
        if (f + 1 === 5) void reportEvent('unlock_failed_burst');
        return f + 1;
      });
      const s = await vault.call('status');
      setLockedUntil(s.lockedUntil);
      setNow(Date.now());
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <AuthFrame>
        <motion.form onSubmit={submit} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={t.base}>
          <h1>Welcome <br /><span>back</span></h1>
          <p className="text-muted">Unlock your wallet to continue.</p>
          <motion.div key={shake} animate={shake ? { x: [0, -6, 6, -4, 4, 0] } : {}} transition={{ duration: 0.35 }}>
            <PasswordInput id="unlock-pw" label="Password" value={pw} onChange={setPw} autoFocus autoComplete="current-password" error={error} />
          </motion.div>
          {waiting && <p className="text-sm text-muted">Try again in {Math.ceil((lockedUntil - now) / 1000)}s</p>}
          <div className="mt-6">
            <Button type="submit" block size="lg" disabled={!pw || waiting} loading={busy} loadingText="Unlocking…">
              <LockKeyhole size={17} aria-hidden /> Unlock
            </Button>
          </div>
          <button type="button" onClick={() => setResetOpen(true)} className="mt-3 text-sm font-medium text-primary hover:underline">
            Forgot password? Restore with recovery phrase
          </button>
          {fails >= 3 && <p className="mt-2 text-center text-xs text-subtle">Chamelo can’t reset your password. Your phrase restores individual wallet keys; shared signing has additional recovery requirements.</p>}
          <Link href="/welcome" className="text-subtle hover:underline">Explore Chamelo</Link>
        </motion.form>
      </AuthFrame>
      <RemoveWalletSheet restore open={resetOpen} onOpenChange={setResetOpen} />
    </>
  );
}

export default function UnlockPage() {
  return (
    <Suspense>
      <Unlock />
    </Suspense>
  );
}
