import { it, expect } from 'vitest';
import type { ActivityItem } from '@qd/shared-types';
import { mergeActivity } from './activity-merge';

it('keeps multiple token events, removes a local placeholder and excludes another network', () => {
  const item: ActivityItem = {
    networkId: 'a', assetId: 'a:token', hash: '0xab', direction: 'out', from: 'me', to: 'you',
    amount: '1', status: 'confirmed', flags: [], timestamp: '2026-12-13T00:00:00Z',
  };
  const merged = mergeActivity('a', [{ ...item, status: 'pending' }, { ...item, hash: '0xcd' }],
    [item, { ...item, amount: '2' }, { ...item, networkId: 'b' }]);
  expect(merged.map(i => [i.hash, i.amount])).toEqual([['0xab', '1'], ['0xab', '2'], ['0xcd', '1']]);
});
