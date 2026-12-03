'use client';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, KeyRound, UserRound } from 'lucide-react';
import { isRecoveryPasswordStrong, normalizeRecoveryUsername } from '@qd/wallet-core';
import { forgetDevice, getApi } from '@/lib/api';
import { PasswordRecoveryError, enrolPasswordRecovery } from '@/lib/password-recovery';
import { restoreAfterRecovery } from '@/lib/recovery';
import { toast, useSession } from '@/lib/store';
import { syncWithBackend } from '@/lib/sync';
import { Button } from '@/components/ui/button';
import { Sheet } from '@/components/ui/sheet';
import { PasswordInput, TextInput } from '@/features/onboarding/shared';

function when(iso?: string): string {
  return iso ? new Date(iso).toLocaleDateString() : '';
}

/** Settings → Recovery (ADR 0025): how this account can be recovered on another device. */
export function RecoverySettings() {
  const qc = useQueryClient();
  const online = useSession((s) => s.apiOnline);
  const conflict = useSession((s) => s.recoveryConflict);
  const status = useQuery({ queryKey: ['recovery-status'], queryFn: async () => (await getApi()).recoveryStatus(), retry: false });
  const [enable, setEnable] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: ['recovery-status'] });

  const switchAccount = async () => {
    setBusy('switch');
    try {
      // This browser's account is a duplicate; a fresh device key joins the phrase's account.
      await forgetDevice();
      await syncWithBackend();
      const report = await restoreAfterRecovery();
      useSession.getState().set({ recoveryConflict: false });
      toast.success('Switched to your original account', report.relinkedWallets ? `Moved ${report.relinkedWallets} shared wallet(s) to this device.` : undefined);
      refresh();
    } catch {
      toast.error('Couldn’t switch account', 'Check your connection and try again.');
    } finally {
      setBusy(null);
    }
  };

  const disable = async () => {
    setBusy('disable');
    try {
      await (await getApi()).disablePasswordRecovery();
      toast.success('Password login turned off', 'Only your recovery phrase can restore this wallet now.');
      refresh();
    } catch {
      toast.error('Couldn’t turn off password login');
    } finally {
      setBusy(null);
    }
  };

  const seed = status.data?.seed;
  const password = status.data?.password;
  return (
    <>
      {conflict && (
        <div className="flex items-start gap-3 px-4 py-3.5 text-sm" role="alert">
          <AlertTriangle size={18} className="mt-0.5 shrink-0 text-warning" />
          <div className="flex-1">
            <p className="font-medium">This browser uses a different account than your recovery phrase</p>
            <p className="mt-0.5 text-muted">It was set up before account recovery existed. Switch to keep everything in your original account.</p>
            <Button size="sm" className="mt-2" loading={busy === 'switch'} onClick={() => void switchAccount()}>
              Switch to my original account
            </Button>
          </div>
        </div>
      )}
      <div className="flex items-center gap-3 px-4 py-3.5">
        <span className="text-muted">
          <KeyRound size={18} />
        </span>
        <span className="flex-1 font-medium">Recovery phrase</span>
        <span className="text-sm text-muted">{!online || !status.data ? '…' : seed?.enrolled ? 'Restores this account' : 'Setting up…'}</span>
      </div>
      <div className="flex items-center gap-3 px-4 py-3.5">
        <span className="text-muted">
          <UserRound size={18} />
        </span>
        <div className="flex-1">
          <p className="font-medium">Log in with password</p>
          <p className="text-sm text-muted">
            {password?.enabled
              ? `On · ${password.username ?? ''}${password.lastUsedAt ? ` · last used ${when(password.lastUsedAt)}` : ''}`
              : 'Off · only your recovery phrase restores this wallet'}
          </p>
        </div>
        {password?.enabled ? (
          <Button size="sm" variant="secondary" loading={busy === 'disable'} onClick={() => void disable()}>
            Turn off
          </Button>
        ) : (
          <Button size="sm" disabled={!online || !seed?.enrolled} onClick={() => setEnable(true)}>
            Turn on
          </Button>
        )}
      </div>
      <EnablePasswordSheet
        open={enable}
        onOpenChange={setEnable}
        onDone={() => {
          setEnable(false);
          refresh();
        }}
      />
    </>
  );
}

function EnablePasswordSheet({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; onDone: () => void }) {
  const [username, setUsername] = useState('');
  const [pw, setPw] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const name = normalizeRecoveryUsername(username);
  const weak = pw.length > 0 && !isRecoveryPasswordStrong(pw);
  return (
    <Sheet
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          setPw('');
          setError(null);
        }
        onOpenChange(o);
      }}
      title="Log in with password"
      description="Choose a username. On another device, your username and wallet password restore this wallet, its accounts and its shared wallets."
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name || weak) return;
          setBusy(true);
          setError(null);
          try {
            const u = await enrolPasswordRecovery(name, pw);
            toast.success('Password login is on', `Use ${u} and your wallet password on another device.`);
            setPw('');
            onDone();
          } catch (err) {
            setError(err instanceof PasswordRecoveryError ? err.message : 'Wrong password, or the server is unavailable.');
          } finally {
            setBusy(false);
          }
        }}
      >
        <TextInput
          id="recovery-username"
          label="Username"
          value={username}
          onChange={setUsername}
          autoFocus
          error={username && !name ? 'Use 3–32 letters, digits, “.”, “_” or “-”.' : null}
          hint="No email or personal details. Usernames are not case-sensitive."
        />
        <PasswordInput id="recovery-pw" label="Wallet password" value={pw} onChange={setPw} autoComplete="current-password" error={weak ? 'For password login, use a wallet password of at least 12 characters mixing letters, numbers and symbols. Change it under Security first.' : error} />
        <p className="mb-4 text-xs text-subtle">
          Anyone who learns this username and password can restore your wallet and move its funds. Use a strong password you don’t use anywhere else.
        </p>
        <Button type="submit" block size="lg" disabled={!name || !pw || weak} loading={busy} loadingText="Setting up…">
          Turn on password login
        </Button>
      </form>
    </Sheet>
  );
}
