'use client';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { checkWalletRemoval } from '@/lib/wallet-removal';
import { forgetDevice } from '@/lib/api';
import { reportEvent } from '@/lib/sync';
import { toast, useMeta } from '@/lib/store';
import { vault } from '@/lib/vault-client';
import { Button } from '@/components/ui/button';
import { Sheet } from '@/components/ui/sheet';

export function RemoveWalletSheet({
  open,
  onOpenChange,
  restore = false,
}: {
  open: boolean;
  onOpenChange: (value: boolean) => void;
  restore?: boolean;
}) {
  const [confirm, setConfirm] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const confirmationWord = restore ? 'RESTORE' : 'REMOVE';
  const safety = useQuery({
    queryKey: ['wallet-removal-safety'],
    queryFn: checkWalletRemoval,
    enabled: open,
    retry: false,
    staleTime: 0,
  });
  const allowed = safety.isSuccess && !safety.isFetching && safety.data.length === 0;
  useEffect(() => {
    if (!open) {
      setConfirm('');
      setAcknowledged(false);
    }
  }, [open]);
  async function remove() {
    if (!allowed || confirm !== confirmationWord || !acknowledged || busy) return;
    setBusy(true);
    try {
      // Recheck immediately before deletion. The worker also checks local signing records.
      const blockers = await checkWalletRemoval();
      if (blockers.length) {
        await safety.refetch();
        return;
      }
      await reportEvent('wallet_wiped');
      await vault.call('wipe');
      // Do not revoke or delete device identity if the worker refused removal.
      await forgetDevice();
      useMeta.getState().reset();
      // A fresh document clears memory and avoids the old page's vault guard
      // overriding the explicitly selected recovery destination.
      window.location.replace(restore ? '/onboarding/import' : '/onboarding');
    } catch {
      toast.error(
        'Wallet removal stopped',
        'The recovery safety checks or removal could not be completed. Keep this browser and try again.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet
      open={open}
      onOpenChange={(value) => !busy && onOpenChange(value)}
      dismissible={!busy}
      title={restore ? 'Restore an individual wallet' : 'Remove wallet from this device?'}
      description="This deletes the local wallet, saved transaction records and this device’s sign-in identity. It does not move funds or remove you from a shared group."
    >
      <div className="space-y-4">
        {safety.isPending || safety.isFetching ? (
          <p role="status">Checking signing records and shared-wallet participation…</p>
        ) : safety.isError ? (
          <div role="alert" className="rounded-xl bg-warning-soft p-3 text-sm">
            <p>
              Removal is blocked because recovery safety could not be verified. Connect to Chamelo
              services and retry.
            </p>
            <Button variant="secondary" className="mt-3" onClick={() => void safety.refetch()}>
              Retry safety check
            </Button>
          </div>
        ) : safety.data?.length ? (
          <div role="alert" className="space-y-3 rounded-xl bg-warning-soft p-3 text-sm">
            <p className="font-semibold">Keep this device for signing and recovery</p>
            {safety.data.map((reason) => (
              <p key={reason}>{reason}</p>
            ))}
            <p>
              Verify that account recovery restores your shared membership and signing backups on a replacement device before removing this device.
            </p>
          </div>
        ) : (
          <p className="text-sm text-muted">
            No shared-wallet participation or protected signing records were found. Your individual
            keys can be restored with the correct recovery phrase. Local preferences, account links
            and saved history may need to be set up again.
          </p>
        )}
        <label className="flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            checked={acknowledged}
            disabled={!allowed || busy}
            onChange={(event) => setAcknowledged(event.target.checked)}
            className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--qd-primary)]"
          />
          I have my recovery phrase stored safely and understand what will be deleted.
        </label>
        <label htmlFor="wipe" className="block text-sm">
          Type <strong>{confirmationWord}</strong> to confirm
        </label>
        <input
          id="wipe"
          value={confirm}
          onChange={(event) => setConfirm(event.target.value)}
          disabled={!allowed || busy}
          autoComplete="off"
          className="h-12 w-full rounded-xl border border-line-strong bg-surface px-4 outline-none focus:border-primary"
        />
        <Button
          variant="danger"
          block
          size="lg"
          disabled={!allowed || !acknowledged || confirm !== confirmationWord}
          loading={busy}
          onClick={() => void remove()}
        >
          {restore ? 'Remove wallet and restore' : 'Remove wallet'}
        </Button>
      </div>
    </Sheet>
  );
}
