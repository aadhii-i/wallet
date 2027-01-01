'use client';
import { useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'motion/react';
import { ShieldAlert, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { WalletHeader } from '@/components/wallet/header';
import { ActionRow, BalanceHero } from '@/components/wallet/balance';
import { AssetDetails } from '@/components/wallet/asset-details';
import { AssetList } from '@/components/wallet/asset-list';
import { ActivityList } from '@/components/wallet/activity-list';
import { ReceiveSheet } from '@/components/wallet/receive-sheet';
import { useAccountAddress, useActivity, useNetwork, useValuedHoldings } from '@/lib/hooks';
import { useSelectedAccount, useSession } from '@/lib/store';
import { t } from '@/components/ui/motion';

export default function HomePage() {
  const account = useSelectedAccount();
  const address = useAccountAddress();
  const network = useNetwork();
  const { holdings, valued, totalCents } = useValuedHoldings(address);
  const activity = useActivity(account);
  const [assetId, setAssetId] = useState<string | null>(null);
  const [receive, setReceive] = useState(false);
  const backedUp = useSession((s) => s.backedUp);
  // Account links belong to the selected HD account and Hedera ledger.
  const needsHederaSetup = network.family === 'hedera' && !!account && !address;

  return (
    <>
      <div className="mb-5">
        <h1 className="mb-3 text-2xl font-semibold tracking-tight sm:text-3xl">Overview</h1>
        <WalletHeader />
      </div>
      <AnimatePresence>
        {!backedUp && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={t.base}
          >
            <Link
              href="/onboarding/backup"
              className="mt-2 flex items-center gap-3 rounded-2xl border border-warning/40 bg-warning-soft px-4 py-3 text-sm"
            >
              <ShieldAlert size={20} className="shrink-0 text-warning" />
              <span>
                <strong>Back up your wallet.</strong> Without your recovery phrase you could lose
                access to your funds.
              </span>
            </Link>
          </motion.div>
        )}
      </AnimatePresence>
      {needsHederaSetup && (
        <section aria-label="Hedera account setup" className="mt-5 flex flex-col gap-4 rounded-3xl border border-line bg-surface p-5 sm:flex-row sm:items-center sm:p-6">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary-soft text-primary" aria-hidden>
            <Wallet size={23} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold">Fund your Hedera account</h2>
            <p className="mt-1 text-sm text-muted">
              Open your receive address and fund it on {network.name}. The account appears after the funding transfer is confirmed.
            </p>
          </div>
          <Button onClick={() => setReceive(true)} className="shrink-0">Show receive address</Button>
        </section>
      )}
      <div className="mt-5 grid items-start gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] xl:gap-6">
        <div className="grid min-w-0 gap-4 xl:gap-6">
          <section className="wallet-balance-card min-w-0 rounded-3xl border border-line bg-surface px-5 sm:px-8">
            <motion.div
              key={`${account?.index}-${network.id}`}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={t.base}
            >
              <BalanceHero
                valued={valued}
                totalCents={totalCents}
                loading={holdings.isLoading}
                error={holdings.isError}
                fetching={holdings.isFetching}
                onRefresh={() => void holdings.refetch()}
                network={network}
                address={address}
              />
            </motion.div>
            <ActionRow onReceive={() => setReceive(true)} />
          </section>
          <section className="min-w-0 rounded-3xl border border-line bg-surface p-4 sm:p-6">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className="font-semibold">Your assets</h2>
              <Link href="/assets" className="text-sm font-semibold text-primary">
                View all assets
              </Link>
            </div>
            <p className="mb-2 text-xs text-muted">{network.name}</p>
            <AssetList
              valued={valued?.slice(0, 4)}
              loading={holdings.isLoading}
              error={holdings.isError}
              onRetry={() => void holdings.refetch()}
              onSelect={(holding) => setAssetId(holding.asset.id)}
            />
          </section>
        </div>
        <section className="min-w-0 rounded-3xl border border-line bg-surface p-4 sm:p-6">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="font-semibold">Recent activity</h2>
            <Link href="/activity" className="text-sm font-semibold text-primary">
              View all activity
            </Link>
          </div>
          {activity.remote.isError && (
            <p role="status" className="mb-3 text-sm text-muted">
              Network history is unavailable. Only saved activity can be shown.
            </p>
          )}
          <ActivityList
            items={activity.items.slice(0, 4)}
            loading={activity.isLoading}
            network={network}
          />
        </section>
      </div>
      <AssetDetails
        holding={valued?.find((holding) => holding.asset.id === assetId)}
        network={network}
        items={activity.items}
        loading={activity.isLoading}
        historyUnavailable={activity.remote.isError}
        onClose={() => setAssetId(null)}
        onReceive={() => setReceive(true)}
      />
      <ReceiveSheet key={network.id} open={receive} onOpenChange={setReceive} />
    </>
  );
}
