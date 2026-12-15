'use client';
import { useState } from 'react';
import { AssetDetails } from '@/components/wallet/asset-details';
import { TokenManager } from '@/features/token-manager';
import { NftManager } from '@/features/nft-manager';
import { HederaTokens } from '@/features/hedera-tokens';
import { ReceiveSheet } from '@/components/wallet/receive-sheet';
import { useSelectedAccount } from '@/lib/store';
import { AssetList } from '@/components/wallet/asset-list';
import { WalletHeader } from '@/components/wallet/header';
import { useAccountAddress, useValuedHoldings, useActivity, useNetwork } from '@/lib/hooks';

export default function AssetsPage() {
  const address = useAccountAddress();
  const { holdings, valued } = useValuedHoldings(address);
  const network = useNetwork();
  const account = useSelectedAccount();
  const activity = useActivity(account);
  const [assetId, setAssetId] = useState<string | null>(null);
  const [receive, setReceive] = useState(false);
  const [search, setSearch] = useState('');
  const [showZero, setShowZero] = useState(false);
  const filtered = valued?.filter(
    (holding) =>
      (showZero || !holding.asset.verified || holding.asset.kind === 'native' || (holding.balance ?? 0n) > 0n) &&
      `${holding.asset.name} ${holding.asset.symbol}`
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  return (
    <>
      <WalletHeader />
      <h1 className="mb-2 mt-4 text-2xl font-bold">Assets</h1>
      <p className="mb-5 text-sm text-muted">
        Your assets on {network.name}. Select an asset to see its balance, activity and payment
        options.
      </p>
      {network.family === 'evm' && account && <TokenManager key={network.id + account.address} account={account} />}
      {network.family === 'evm' && account && <NftManager key={network.id + account.address} account={account} />}
      {network.family === 'hedera' && address && account && <HederaTokens key={network.id + address + account.index} chain={network.hedera.chain} account={address} index={account.index} />}
      <div className="rounded-3xl border border-line bg-surface p-4 sm:p-6">
        <label htmlFor="asset-search" className="mb-2 block text-sm font-medium">
          Find an asset
        </label>
        <input
          id="asset-search"
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Name or symbol"
          className="mb-3 h-12 w-full rounded-xl border border-line bg-surface px-3 outline-none focus:border-primary"
        />
        <label className="mb-4 flex items-center gap-2 text-sm text-muted">
          <input
            type="checkbox"
            checked={showZero}
            onChange={(event) => setShowZero(event.target.checked)}
            className="h-4 w-4"
          />
          Show assets with zero balance
        </label>
        <AssetList
          valued={filtered}
          includeZeroBalances
          emptyHint={false}
          loading={holdings.isLoading}
          error={holdings.isError}
          onRetry={() => void holdings.refetch()}
          onSelect={(holding) => setAssetId(holding.asset.id)}
        />
        {!holdings.isLoading && !holdings.isError && filtered?.length === 0 && (
          <p className="py-6 text-center text-sm text-muted">
            No assets match this search. Try another name or show zero balances.
          </p>
        )}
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
