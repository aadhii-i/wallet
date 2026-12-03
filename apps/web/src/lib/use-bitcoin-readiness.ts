'use client';
import { useQuery } from '@tanstack/react-query';
import type { BitcoinChain } from '@qd/blockchain';
import { checkBitcoinReadiness } from './bitcoin-readiness';

/** Never reuse another network's successful check or treat stale data as ready. */
export function useBitcoinReadiness(chain: BitcoinChain | undefined, enabled = true) {
  const query = useQuery({
    queryKey: ['bitcoin-readiness', chain],
    queryFn: () => checkBitcoinReadiness(chain!),
    enabled: enabled && chain !== undefined,
    staleTime: 0,
    refetchInterval: 30_000,
    retry: false,
  });
  return {
    ...query,
    ready:
      !!chain &&
      query.data?.chain === chain &&
      query.isSuccess &&
      !query.isFetching &&
      Date.now() - query.data.checkedAt < 30_000,
  };
}
