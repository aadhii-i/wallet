'use client';
import { ActivityList } from '@/components/wallet/activity-list';
import { WalletHeader } from '@/components/wallet/header';
import { useActivity, useNetwork } from '@/lib/hooks';
import { useSelectedAccount } from '@/lib/store';

export default function ActivityPage() {
  const account = useSelectedAccount();
  const network = useNetwork();
  const activity = useActivity(account);
  return (
    <>
      <WalletHeader />
      <h1 className="mb-1 mt-4 text-2xl font-bold">Activity</h1>
      <p className="mb-5 text-sm text-muted">
        Transactions on {network.name} for the selected account.
      </p>
      {activity.remote.isError && (
        <p role="status" className="mb-4 rounded-xl bg-warning-soft p-3 text-sm">
          Network history is unavailable. Only saved activity is shown.{' '}
          <button
            type="button"
            className="font-semibold underline"
            onClick={() => void activity.remote.refetch()}
          >
            Retry history
          </button>
        </p>
      )}
      <ActivityList items={activity.items} loading={activity.isLoading} network={network} />
    </>
  );
}
