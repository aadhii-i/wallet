'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { motion } from 'motion/react';
import { CheckCircle2, Laptop, TriangleAlert } from 'lucide-react';
import { getApi } from '@/lib/api';
import { clearRecoverySummary, readRecoverySummary, type RecoverySummary } from '@/lib/finish-recovery';
import { useVaultGate } from '@/lib/gate';
import { toast } from '@/lib/store';
import { Button } from '@/components/ui/button';
import { OnboardingFrame } from '@/features/onboarding/shared';
import { t } from '@/components/ui/motion';

/**
 * "Your account is back" (ADR 0025): what was restored, and the other devices
 * signed in to this account, which are signed out by default.
 */
export default function Recovered() {
  const { ready } = useVaultGate('unlocked');
  const router = useRouter();
  const [summary, setSummary] = useState<RecoverySummary | null | undefined>(undefined);
  const [signOutOthers, setSignOutOthers] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const s = readRecoverySummary();
    // A new phrase with no account and nothing to restore: the normal finish.
    if (!s || (s.relinkedWallets === 0 && s.shares === 0 && s.policies === 0 && s.otherDevices.length === 0 && s.problems.length === 0)) {
      clearRecoverySummary();
      router.replace('/onboarding/done');
      return;
    }
    setSummary(s);
  }, [router]);

  if (!ready || !summary) return null;

  const done = async () => {
    setBusy(true);
    if (signOutOthers && summary.otherDevices.length > 0) {
      const api = await getApi();
      const results = await Promise.allSettled(summary.otherDevices.map((d) => api.revokeDevice(d.id)));
      const failed = results.filter((r) => r.status === 'rejected').length;
      if (failed) toast.error('Some devices are still signed in', 'Sign them out in Settings → Devices.');
      else toast.success('Other devices signed out');
    }
    clearRecoverySummary();
    router.replace('/home');
  };

  const items = [
    summary.relinkedWallets > 0 && `Moved your place in ${summary.relinkedWallets} shared wallet${summary.relinkedWallets === 1 ? '' : 's'} to this device`,
    summary.shares > 0 && `Restored ${summary.shares} shared-wallet key share${summary.shares === 1 ? '' : 's'}`,
    summary.policies > 0 && `Restored ${summary.policies} Bitcoin or Hedera shared account${summary.policies === 1 ? '' : 's'}`,
  ].filter(Boolean) as string[];

  return (
    <OnboardingFrame>
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={t.base} className="flex flex-1 flex-col">
        <CheckCircle2 size={48} className="mx-auto mt-4 text-success" strokeWidth={1.6} aria-hidden />
        <h1 className="mt-4 text-center text-2xl font-bold">Your account is back</h1>
        <p className="mx-auto mt-2 max-w-xs text-center text-muted">This device is now signed in to your existing account, with your wallets and history.</p>

        {items.length > 0 && (
          <ul className="mt-6 space-y-2 text-sm">
            {items.map((text) => (
              <li key={text} className="flex items-start gap-2">
                <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-success" aria-hidden /> {text}
              </li>
            ))}
          </ul>
        )}

        {summary.problems.length > 0 && (
          <div className="mt-5 rounded-xl border border-line bg-sunken p-3 text-sm" role="status">
            <p className="flex items-center gap-2 font-medium">
              <TriangleAlert size={16} className="text-warning" aria-hidden /> Some items need attention
            </p>
            <ul className="mt-1.5 list-disc pl-5 text-muted">
              {summary.problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
            <p className="mt-1.5 text-xs text-subtle">You can restore a share later from its shared wallet, with a backup file.</p>
          </div>
        )}

        {summary.otherDevices.length > 0 && (
          <div className="mt-6">
            <h2 className="text-sm font-semibold">Other devices signed in</h2>
            <ul className="mt-2 divide-y divide-line rounded-xl border border-line">
              {summary.otherDevices.map((d) => (
                <li key={d.id} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                  <Laptop size={16} className="text-muted" aria-hidden />
                  <span className="flex-1">{d.label || 'Device'}</span>
                  <span className="text-xs text-subtle">last seen {new Date(d.lastSeenAt).toLocaleDateString()}</span>
                </li>
              ))}
            </ul>
            <label className="mt-3 flex cursor-pointer items-start gap-3 text-sm">
              <input type="checkbox" className="mt-0.5 h-5 w-5 accent-[var(--qd-primary)]" checked={signOutOthers} onChange={(e) => setSignOutOthers(e.target.checked)} />
              <span>
                <strong>Sign out all other devices.</strong> Recommended if you lost a device or think someone else may have access.
              </span>
            </label>
          </div>
        )}

        <div className="mt-auto pt-8">
          <Button block size="lg" loading={busy} loadingText="Finishing…" onClick={() => void done()}>
            Continue
          </Button>
        </div>
      </motion.div>
    </OnboardingFrame>
  );
}
