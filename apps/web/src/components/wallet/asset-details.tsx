'use client';
import Link from 'next/link';
import { formatDisplay, formatUsdCents, type Network } from '@qd/blockchain';
import type { ActivityItem } from '@qd/shared-types';
import type { ValuedHolding } from '@/lib/hooks';
import { useMeta } from '@/lib/store';
import { Button } from '../ui/button';
import { TokenIcon } from '../ui/identity';
import { Sheet } from '../ui/sheet';
import { ActivityList } from './activity-list';

/** Selecting an asset inspects it; sending always requires a separate action. */
export function AssetDetails({
  holding,
  network,
  items,
  loading,
  historyUnavailable,
  onClose,
  onReceive,
}: {
  holding: ValuedHolding | undefined;
  network: Network;
  items: ActivityItem[];
  loading: boolean;
  historyUnavailable: boolean;
  onClose: () => void;
  onReceive: () => void;
}) {
  const hidden = useMeta((state) => state.hideBalances);
  return (
    <Sheet
      open={!!holding}
      onOpenChange={(open) => !open && onClose()}
      title={holding?.asset.name ?? 'Asset details'}
    >
      {holding && (
        <div className="space-y-5">
          <div className="flex flex-col items-center gap-2 text-center">
            <TokenIcon symbol={holding.asset.symbol} />
            <p className="text-sm text-muted">On {network.name}</p>
            <p className="tabular break-all text-2xl font-bold">
              {hidden
                ? '••••'
                : holding.balance === null
                  ? 'Balance unavailable'
                  : `${formatDisplay(holding.balance, holding.asset.decimals)} ${holding.asset.symbol}`}
            </p>
            {!hidden && holding.usdCents !== null && (
              <p className="text-muted">{formatUsdCents(holding.usdCents)}</p>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Link
              href={`/send?asset=${encodeURIComponent(holding.asset.id)}`}
              onClick={onClose}
              className="flex min-h-12 items-center justify-center rounded-full bg-primary font-semibold text-on-primary"
            >
              Send
            </Link>
            <Button
              variant="secondary"
              onClick={() => {
                onClose();
                onReceive();
              }}
            >
              Receive
            </Button>
          </div>
          <section>
            <h3 className="mb-2 font-semibold">Recent activity</h3>
            {historyUnavailable && (
              <p role="status" className="mb-3 text-sm text-muted">
                Network history is unavailable. Only saved activity can be shown.
              </p>
            )}
            <ActivityList
              items={items.filter((item) => item.assetId === holding.asset.id)}
              loading={loading}
              network={network}
            />
          </section>
        </div>
      )}
    </Sheet>
  );
}
