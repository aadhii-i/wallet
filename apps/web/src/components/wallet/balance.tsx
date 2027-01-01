'use client';
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowDownLeft, ArrowUpRight, ExternalLink, Eye, EyeOff, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { formatDisplay, formatUsdCents, isWalletError, type Network } from '@qd/blockchain';
import { useMeta } from '@/lib/store';
import { useChainStatus, type ValuedHolding } from '@/lib/hooks';
import { Skeleton } from '../ui/spinner';
import { t } from '../ui/motion';
import { NetworkDot } from './network-sheet';

/** Eases a displayed number toward the target; used for balance count-up. */
function useCountUp(target: number, ms = 600): number {
  const [value, setValue] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    const start = performance.now();
    const origin = from.current;
    if (origin === target || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      from.current = target;
      setValue(target);
      return;
    }
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / ms);
      const eased = 1 - Math.pow(1 - p, 3);
      setValue(origin + (target - origin) * eased);
      if (p < 1) raf = requestAnimationFrame(tick);
      else from.current = target;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return value;
}

export function BalanceHero({
  valued,
  totalCents,
  loading,
  error,
  fetching,
  onRefresh,
  network,
  address,
}: {
  valued: ValuedHolding[] | undefined;
  totalCents: bigint | null;
  loading: boolean;
  error: boolean;
  fetching: boolean;
  onRefresh: () => void;
  network: Network;
  /** The account whose balance is shown; same address the RPC query uses. */
  address: string | undefined;
}) {
  const nativeSymbol = network.nativeCurrency.symbol;
  const hidden = useMeta((s) => s.hideBalances);
  const toggle = useMeta((s) => s.toggleHideBalances);
  const native = valued?.find((h) => h.asset.kind === 'native');
  const chain = useChainStatus();
  const chainError = isWalletError(chain.error) ? chain.error : null;
  const showFiat = totalCents !== null && (valued?.some((h) => h.usdCents !== null) ?? false);
  const cents = useCountUp(showFiat ? Number(totalCents) : 0);

  let primary: React.ReactNode;
  if (network.family === 'hedera' && !address) primary = 'Balance unavailable until account confirmation';
  else if (loading)
    primary = (
      <span role="status" className="flex flex-col items-start gap-2">
        <Skeleton className="h-12 w-48 rounded-xl" />
        <span className="text-sm font-normal text-muted">Loading balance...</span>
      </span>
    );
  else if (error && !valued)
    primary = <span className="text-2xl font-semibold text-muted">{chainError?.code === 'CHAIN_MISMATCH' ? 'Wrong network' : `Unable to load ${network.shortName} balance`}</span>;
  else if (hidden) primary = <span aria-label="Balance hidden">••••••</span>;
  else if (network.family === 'hedera' && native?.balance == null) primary = 'Balance unavailable';
  else if (showFiat) primary = formatUsdCents(BigInt(Math.round(cents)));
  else primary = `${formatDisplay(native?.balance ?? 0n, native?.asset.decimals ?? 18, 5)} ${nativeSymbol}`;

  return (
    <section aria-label={`Balance on ${network.name}`} className="flex flex-col items-start pb-6 pt-7 text-left">
      <div className="mb-1 flex items-center gap-1 text-sm text-muted">
        <span>Balance on {network.name}</span>
        <button type="button" onClick={toggle} aria-label={hidden ? 'Show balances' : 'Hide balances'} className="inline-flex h-7 w-7 items-center justify-center rounded-full hover:bg-surface-hover">
          {hidden ? <EyeOff size={15} /> : <Eye size={15} />}
        </button>
        <button type="button" onClick={onRefresh} aria-label="Refresh balances" className="inline-flex h-7 w-7 items-center justify-center rounded-full hover:bg-surface-hover">
          <motion.span animate={{ rotate: fetching ? 360 : 0 }} transition={fetching ? { repeat: Infinity, duration: 0.9, ease: 'linear' } : t.fast} className="inline-flex">
            <RefreshCw size={14} />
          </motion.span>
        </button>
      </div>
      <div className="tabular max-w-full break-words text-[clamp(1.75rem,7vw,3.4rem)] font-bold leading-tight tracking-tight" aria-live="polite">
        {primary}
      </div>
      {showFiat && !hidden && native && (
        <div className="tabular mt-1 text-sm text-muted">
          {formatDisplay(native.balance ?? 0n, native.asset.decimals, 5)} {nativeSymbol}
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[13px] text-muted">
        <NetworkDot network={network} size={14} />
        <span>{network.name}</span>
        {chainError && <span className="text-danger">· {chainError.userTitle}</span>}
        {address && network.explorer && (
          <>
            <span aria-hidden>·</span>
            <a href={network.explorer.addressUrl(address)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold text-primary hover:underline">
              Open in Explorer <ExternalLink size={12} />
            </a>
          </>
        )}
      </div>
    </section>
  );
}

export function ActionRow({ onReceive }: { onReceive: () => void }) {
  return (
    <div className="mb-6 grid w-full max-w-sm grid-cols-2 gap-3">
      <Action href="/send" icon={<ArrowUpRight size={22} />} label="Send" primary />
      <Action onClick={onReceive} icon={<ArrowDownLeft size={22} />} label="Receive" />
    </div>
  );
}

function Action({ href, onClick, icon, label, primary }: { href?: string; onClick?: () => void; icon: React.ReactNode; label: string; primary?: boolean }) {
  const className = 'flex min-h-12 min-w-0 items-center justify-center gap-2 rounded-xl px-3 text-sm font-semibold motion-safe:transition-colors';
  const appearance = primary
    ? 'chamelo-primary'
    : 'border border-line-strong bg-surface text-ink hover:bg-surface-hover';
  const content = (
    <>
      <span aria-hidden="true">{icon}</span>
      {label}
    </>
  );
  if (href) return <Link href={href} className={`${className} ${appearance}`}>{content}</Link>;
  return <motion.button type="button" onClick={onClick} whileTap={{ scale: 0.97 }} transition={t.fast} className={`${className} ${appearance}`}>{content}</motion.button>;
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { value: T; label: string }[] }) {
  return (
    <div role="tablist" className="relative mb-2 flex border-b border-line">
      {items.map((i) => (
        <button
          key={i.value}
          role="tab"
          type="button"
          aria-selected={value === i.value}
          onClick={() => onChange(i.value)}
          className={`relative flex-1 pb-3 pt-1 text-[15px] font-semibold transition-colors ${value === i.value ? 'text-ink' : 'text-subtle hover:text-muted'}`}
        >
          {i.label}
          <AnimatePresence>{value === i.value && <motion.span layoutId="tabs-underline" className="absolute inset-x-6 -bottom-px h-0.5 rounded-full bg-primary" transition={t.snappy} />}</AnimatePresence>
        </button>
      ))}
    </div>
  );
}
