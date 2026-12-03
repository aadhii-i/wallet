'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'motion/react';
import { EyeOff, Lock, ShieldAlert } from 'lucide-react';
import { checkPasswordStrength, isRecoveryPasswordStrong, makeAccountMeta, normalizeRecoveryUsername } from '@qd/wallet-core';
import { useVaultGate } from '@/lib/gate';
import { useMeta, useSession, toast } from '@/lib/store';
import { PasswordRecoveryError, enrolPasswordRecovery } from '@/lib/password-recovery';
import { reportEvent, syncWithBackend } from '@/lib/sync';
import { vault } from '@/lib/vault-client';
import { Button } from '@/components/ui/button';
import { OnboardingFrame, PasswordInput, StrengthMeter, TextInput } from '@/features/onboarding/shared';
import { stepVariants, t } from '@/components/ui/motion';

const POINTS = [
  { icon: Lock, title: 'Protect your recovery phrase', body: '12 secret words restore your individual wallet keys. Anyone who has them can take funds controlled by those keys. Shared wallets additionally need signing-share backups and device recovery.' },
  { icon: EyeOff, title: 'Keep it offline and private', body: 'Write it down on paper. Never type it into a website, share it, or store it in screenshots or cloud notes.' },
  { icon: ShieldAlert, title: 'Keep your recovery access safe', body: 'Keep an offline phrase backup even if you enable password login. Losing both your phrase and recovery access can permanently lock you out.' },
];

export default function CreateWallet() {
  const { ready } = useVaultGate('no-vault-or-unlocked');
  const router = useRouter();
  const [step, setStep] = useState<1 | 2>(1);
  const [understood, setUnderstood] = useState(false);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [username, setUsername] = useState('');
  const strength = checkPasswordStrength(pw);
  const mismatch = pw2.length > 0 && pw !== pw2;
  // ADR 0025: an optional username turns on "Log in with password" on other devices.
  const wantsLogin = username.trim().length > 0;
  const recoveryName = wantsLogin ? normalizeRecoveryUsername(username) : undefined;
  const usernameError = wantsLogin && !recoveryName ? 'Use 3–32 letters, digits, “.”, “_” or “-”.' : null;
  const loginPasswordOk = !wantsLogin || isRecoveryPasswordStrong(pw);
  const canCreate = strength.ok && pw === pw2 && !usernameError && loginPasswordOk;

  if (!ready) return null;

  const create = async () => {
    setBusy('Creating your wallet…');
    const password = pw;
    try {
      const { address } = await vault.call('create', { password, words: 12 });
      useMeta.getState().reset();
      useMeta.getState().setAccounts([makeAccountMeta(0, address)]);
      useSession.getState().set({ status: 'unlocked', backedUp: false });
      void reportEvent('wallet_created');
    } catch {
      toast.error('Couldn’t create wallet', 'Please try again.');
      setBusy(null);
      return;
    }
    if (recoveryName) {
      setBusy('Setting up password login…');
      try {
        await syncWithBackend(); // creates the account and enrols the recovery phrase
        const name = await enrolPasswordRecovery(recoveryName, password);
        toast.success('Password login is on', `On another device, choose “Log in with password” and use ${name}.`);
      } catch (e) {
        const why = e instanceof PasswordRecoveryError ? e.message : 'You are offline or the server is unavailable.';
        toast.error('Password login not set up', `${why} You can set it up later in Settings → Recovery.`);
      }
    }
    router.replace('/onboarding/backup');
  };

  return (
    <OnboardingFrame step={step} total={4}>
      <AnimatePresence mode="wait" custom={1} initial={false}>
        {step === 1 ? (
          <motion.div key="1" custom={1} variants={stepVariants} initial="enter" animate="center" exit="exit" transition={t.base} className="flex flex-1 flex-col">
            <h1 className="text-2xl font-bold">Before you start</h1>
            <p className="mt-1 text-muted">Three things every self-custody wallet owner should know.</p>
            <ul className="mt-6 space-y-3">
              {POINTS.map((p, i) => (
                <motion.li key={p.title} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...t.base, delay: 0.08 * i }} className="flex gap-4 rounded-2xl border border-line bg-surface p-4">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary">
                    <p.icon size={20} />
                  </span>
                  <span>
                    <span className="block font-semibold">{p.title}</span>
                    <span className="block text-sm text-muted">{p.body}</span>
                  </span>
                </motion.li>
              ))}
            </ul>
            <label className="mt-6 flex cursor-pointer items-start gap-3 text-sm">
              <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} className="mt-0.5 h-5 w-5 accent-[var(--qd-primary)]" />
              I understand I must keep my recovery phrase and recovery access safe.
            </label>
            <div className="mt-auto pt-8">
              <Button block size="lg" disabled={!understood} onClick={() => setStep(2)}>
                Continue
              </Button>
            </div>
          </motion.div>
        ) : (
          <motion.form
            key="2"
            custom={1}
            variants={stepVariants}
            initial="enter"
            animate="center"
            exit="exit"
            transition={t.base}
            className="flex flex-1 flex-col"
            onSubmit={(e) => {
              e.preventDefault();
              if (canCreate) void create();
            }}
          >
            <h1 className="text-2xl font-bold">Create a password</h1>
            <p className="mb-6 mt-1 text-muted">This unlocks Chamelo on this device. Add a username to also log in with it on other devices.</p>
            <PasswordInput id="pw" label="New password" value={pw} onChange={setPw} autoFocus />
            <StrengthMeter password={pw} />
            <PasswordInput id="pw2" label="Confirm password" value={pw2} onChange={setPw2} error={mismatch ? 'Passwords don’t match' : null} />
            <TextInput
              id="username"
              label="Username (optional)"
              value={username}
              onChange={setUsername}
              error={usernameError ?? (wantsLogin && pw && !loginPasswordOk ? 'For password login, use at least 12 characters mixing letters, numbers and symbols.' : null)}
              hint="Lets you log in on another device with this username and password. No email or personal details."
            />
            {wantsLogin && (
              <p className="text-xs text-subtle">
                Anyone who learns this username and password can restore your wallet, so choose a strong, unique password. Your recovery phrase still works too.
              </p>
            )}
            <div className="mt-auto pt-8">
              <Button type="submit" block size="lg" disabled={!canCreate} loading={!!busy} loadingText={busy ?? undefined}>
                Create wallet
              </Button>
            </div>
          </motion.form>
        )}
      </AnimatePresence>
    </OnboardingFrame>
  );
}
