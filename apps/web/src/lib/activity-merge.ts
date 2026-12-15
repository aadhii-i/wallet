import type { ActivityItem } from '@qd/shared-types';

export function mergeActivity(networkId: string, local: ActivityItem[], remote: ActivityItem[]) {
  const key = (item: ActivityItem) => item.hash.toLowerCase() + '|' + item.assetId.toLowerCase();
  // A receipt can carry multiple transfers of the same token. Only remove local placeholders.
  const indexed = remote.filter(item => item.networkId === networkId).map(item => ({ ...item, flags: item.flags ?? [] }));
  const seen = new Set(indexed.map(key));
  return [...indexed, ...local.filter(item => item.networkId === networkId && !seen.has(key(item)))]
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
}
