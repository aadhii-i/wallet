'use client';
import { useQuery } from '@tanstack/react-query';
import { getApi } from './api';
import { vault } from './vault-client';
import { hederaPublicKeysMatch } from './hedera-link';

/** A numeric ID is not enough: verify the selected ledger and this wallet's key. */
export async function checkHederaMainnetReadiness(accountId: string, index: number) {
  const account = await (await getApi()).hederaAccountInfo(accountId, 'mainnet');
  const { publicKey } = await vault.call('hederaPublicKey', { index });
  if (
    account.network !== 'mainnet' ||
    account.accountId !== accountId ||
    account.deleted !== false ||
    account.receiverSignatureRequired !== false ||
    account.key.type !== 'ECDSA_SECP256K1' ||
    !hederaPublicKeysMatch(account.key.key, publicKey)
  )
    throw new Error(
      'The mainnet account, ownership or supported receiving policy could not be verified.',
    );
  return { accountId, index, checkedAt: Date.now() };
}
export function useHederaMainnetReadiness(
  accountId: string | undefined,
  index: number | undefined,
  enabled = true,
) {
  const query = useQuery({
    queryKey: ['hedera-mainnet-readiness', accountId, index],
    queryFn: () => checkHederaMainnetReadiness(accountId!, index!),
    enabled: enabled && !!accountId && index !== undefined,
    staleTime: 0,
    refetchInterval: 30000,
    retry: false,
  });
  return {
    ...query,
    ready:
      query.isSuccess &&
      !query.isFetching &&
      query.data.accountId === accountId &&
      query.data.index === index &&
      Date.now() - query.data.checkedAt < 30000,
  };
}
