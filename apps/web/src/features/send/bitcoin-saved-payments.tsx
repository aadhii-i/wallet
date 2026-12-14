'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { formatUnits, type BitcoinAddressType, type BitcoinNetwork } from '@qd/blockchain';
import { inspectPayment, retryReview } from '@qd/bitcoin';
import { bitcoinGuard, withBitcoinSubmission } from '@/lib/bitcoin-submission';
import { bitcoinWalletScope } from '@/lib/bitcoin-wallet';
import { createBitcoinDataSource } from '@/lib/bitcoin-api';
import { vault } from '@/lib/vault-client';
import { toast, useMeta } from '@/lib/store';
import { Button } from '@/components/ui/button';

/** Explicit retry of already approved, persisted bytes. Never creates a new signature. */
export function BitcoinSavedPayments({
  account,
  from,
  network,
  addressType,
}: {
  account: number;
  from: string;
  network: BitcoinNetwork;
  addressType: BitcoinAddressType;
}) {
  const [busy, setBusy] = useState<string>();
  const [page, setPage] = useState(0);
  const saved = useQuery({
    queryKey: ['bitcoin-saved-payments', from, account, network.id, addressType, page],
    refetchInterval: 15_000,
    queryFn: async () => {
      const plan = await vault.call('btcChangePlan', { account, network: network.bitcoin.chain, addressType });
      const source = createBitcoinDataSource(network.bitcoin.chain);
      const pending = [];
      for (const payment of plan.pending.sort((a, b) => b.createdAt - a.createdAt).slice(page * 20, (page + 1) * 20)) {
        const status = await inspectPayment(source, payment).catch(() => ({ state: 'unknown' as const }));
        if (status.state !== 'confirmed') pending.push({ ...payment, status });
        const meta = useMeta.getState();
        const local = meta.localTxs.find(row => row.networkId === network.id && row.hash === payment.txid && row.from === from);
        if (local && ['confirmed', 'pending', 'dropped', 'replaced', 'failed'].includes(status.state) &&
            local.status !== status.state) {
          meta.upsertLocalTx({ ...local, status: status.state as typeof local.status });
        }
      }
      return { pending, count: plan.pending.length };
    },
  });
  if (saved.isError)
    return (
      <p role="status" className="mb-4 text-sm text-muted">
        Saved Bitcoin payments could not be checked. Refresh before retrying an earlier send.
      </p>
    );
  if (!saved.data?.count) return null;
  return (
    <section aria-label="Saved Bitcoin payments" className="mb-4 rounded-2xl border border-line-strong p-4">
      <h2 className="font-semibold">Saved signed payments</h2>
      <p className="mb-3 text-sm text-muted">
        These payments were already approved. Retrying sends the same transaction, without creating another payment.
      </p>
      {saved.data.pending.length === 0 && <p className="text-sm text-muted">Payments on this page are confirmed.</p>}
      {saved.data.pending.map((payment) => (
        <div key={payment.txid} className="mb-2 flex items-center justify-between gap-3">
          <div className="min-w-0 break-all text-xs">
            <p>{payment.txid}</p>
            <p>{payment.status.state === 'unseen' ? 'Not indexed · outcome unknown' :
              payment.status.state === 'conflict' ? 'Conflicting spend in mempool' :
              payment.status.state === 'replaced' ? 'Confirmed competing spend' : payment.status.state}</p>
            {'spender' in payment.status && <p>{payment.status.spender} · {payment.status.confirmations} confirmations</p>}
          </div>
          <Button
            size="sm"
            variant="secondary"
            disabled={!!busy || !['unseen','dropped'].includes(payment.status.state)}
            loading={busy === payment.txid}
            onClick={async () => {
              setBusy(payment.txid);
              try {
                await withBitcoinSubmission(network.id, payment.txid, async () => {
                  const guard = () => bitcoinGuard(network.id, account, addressType, from);
                  guard();
                  const chain = network.bitcoin.chain;
                  const source = createBitcoinDataSource(chain);
                  const scope = bitcoinWalletScope(account, chain, addressType, source);
                  const { addresses } = await scope.discover();
                  const plan = await vault.call('btcChangePlan', { account, network: chain, addressType });
                  if (addresses[0]?.address !== from || !plan.pending.some(p => p.txid === payment.txid && p.raw === payment.raw))
                    throw Error('Saved payment changed');
                  const review = await retryReview(source, chain, payment, addresses.map(a => a.address), new Set(plan.unavailable));
                  guard();
                  if (!window.confirm(['Rebroadcast original signed transaction on ' + network.name + '?',
                    payment.txid, 'Recipient ' + review.to, formatUnits(review.amount,8) + ' BTC',
                    'Change ' + formatUnits(review.change,8) + ' BTC', 'Fee ' + review.fee + ' sats',
                    'A missing lookup does not prove the payment was dropped.'].join('\n'))) return;
                  const status = await inspectPayment(source, payment);
                  if (status.state !== 'unseen' && status.state !== 'dropped') throw Error('Spend status changed');
                  const returned = await source.broadcast(payment.raw, guard);
                  if (returned.toLowerCase() !== payment.txid) throw Error('Transaction mismatch');
                  toast.success('Original bytes resubmitted', 'Waiting for network confirmation.');
                });
                void saved.refetch();
              } catch {
                toast.error(
                  'Could not confirm submission',
                  'The saved transaction and its input reservations have been retained.',
                );
              } finally {
                setBusy(undefined);
              }
            }}
          >
            Retry submission
          </Button>
        </div>
      ))}
      <div className="mt-2 flex gap-2">
        {page > 0 && (
          <Button size="sm" variant="ghost" onClick={() => setPage((p) => p - 1)}>
            Newer
          </Button>
        )}
        {(page + 1) * 20 < saved.data.count && (
          <Button size="sm" variant="ghost" onClick={() => setPage((p) => p + 1)}>
            Older
          </Button>
        )}
      </div>
    </section>
  );
}
