'use client';

import { useQuery } from '@tanstack/react-query';
import type { HederaChain } from '@qd/blockchain';
import { hederaEvmAlias, type HederaAliasAccount } from '@qd/hedera';
import { discoverHederaAlias } from './hedera-network';
import { readLinkedHederaAccount } from './hedera-link';
import { useMeta, useSession } from './store';
import { vault } from './vault-client';

export function useHederaPersonalAccount(chain: HederaChain | undefined, index: number | undefined) {
  const accountAddress = useMeta(s => s.accounts.find(account => account.index === index)?.address);
  const unlocked = useSession(s => s.status === 'unlocked');
  const linkedId = useMeta(s => chain ? readLinkedHederaAccount(s.hederaAccountIds, index, chain) : undefined);
  const enabled = !!chain && index !== undefined && !!accountAddress && unlocked && !linkedId;
  const key = useQuery({
    queryKey: ['hedera-derived-public-key', accountAddress, index],
    enabled,
    staleTime: Infinity,
    retry: false,
    queryFn: async () => (await vault.call('hederaPublicKey', { index: index! })).publicKey,
  });
  const publicKey = enabled ? key.data : undefined;
  const alias = publicKey ? hederaEvmAlias(publicKey) : undefined;
  const discovery = useQuery<HederaAliasAccount | null>({
    queryKey: ['hedera-alias', chain, alias],
    enabled: enabled && !!alias,
    refetchInterval: query => query.state.data?.state === 'active' ? 30_000 : 8_000,
    retry: false,
    queryFn: ({ signal }) => discoverHederaAlias(chain!, publicKey!, signal),
  });
  const discovered = enabled && alias && !discovery.isError ? discovery.data : undefined;
  return {
    alias,
    linkedId,
    accountId: linkedId ?? discovered?.accountId,
    state: linkedId ? 'linked' : discovered?.state ?? (discovered === null ? 'awaiting-funding' : 'checking'),
    error: enabled ? key.error ?? discovery.error : null,
    refresh: () => key.isError ? key.refetch() : discovery.refetch(),
  };
}
