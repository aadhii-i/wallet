'use client';
import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronDown, Lock, MoreVertical, QrCode, Shield } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useAccountAddress, useNetwork } from '@/lib/hooks';
import { toast, useSelectedAccount, useSession } from '@/lib/store';
import { vault } from '@/lib/vault-client';
import { Identicon, CopyButton, shortAddress } from '../ui/identity';
import { AccountSheet } from './account-sheet';
import { NetworkSheet, NetworkDot } from './network-sheet';
import { ReceiveSheet } from './receive-sheet';
import { t } from '../ui/motion';
import { useHederaMainnetReadiness } from '@/lib/use-hedera-mainnet-readiness';
import { useHederaPersonalAccount } from '@/lib/use-hedera-personal-account';
import { useBitcoinReadiness } from '@/lib/use-bitcoin-readiness';

export function WalletHeader() {
  const account = useSelectedAccount();
  const chainAddress = useAccountAddress();
  const network = useNetwork();
  const personal = useHederaPersonalAccount(network.family === 'hedera' ? network.hedera.chain : undefined, account?.index);
  const address = network.family === 'hedera' ? personal.linkedId ?? (personal.error ? undefined : personal.alias) : chainAddress;
  const bitcoin = useBitcoinReadiness(network.family === 'bitcoin' ? network.bitcoin.chain : undefined);
  const hederaMainnet = network.family === 'hedera' && network.hedera.chain === 'mainnet';
  const hedera = useHederaMainnetReadiness(hederaMainnet ? personal.linkedId : undefined, account?.index);
  const canReceive = (network.family !== 'bitcoin' || bitcoin.ready) && (!hederaMainnet || !personal.linkedId || hedera.ready);
  const [sheet, setSheet] = useState<'account' | 'network' | 'receive' | null>(null);
  const [menu, setMenu] = useState(false);
  const router = useRouter();

  return (
    <header className="relative mb-2 flex items-center justify-between gap-2">
      <button
        type="button"
        onClick={() => setSheet('network')}
        className="inline-flex h-9 max-w-[38%] items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 text-[13px] font-medium hover:bg-surface-hover"
        aria-label={`Network: ${network.name}. Change network`}
      >
        <NetworkDot network={network} />
        <span className="truncate">{network.shortName}</span>
        <ChevronDown size={14} className="shrink-0 text-subtle" />
      </button>

      <div className="flex min-w-0 flex-1 flex-col items-center">
        <button
          type="button"
          onClick={() => setSheet('account')}
          className="inline-flex h-9 min-w-0 items-center gap-2 rounded-full px-2 hover:bg-surface-hover"
          aria-label={`Account: ${account?.name}. Switch account`}
        >
          {address && <Identicon address={address} size={22} />}
          <AnimatePresence mode="wait" initial={false}>
            <motion.span key={account?.index} className="truncate text-[15px] font-semibold" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={t.fast}>
              {account?.name ?? '—'}
            </motion.span>
          </AnimatePresence>
          <ChevronDown size={16} className="shrink-0 text-subtle" />
        </button>
        {address && canReceive && (
          <div className="-mt-0.5 flex max-w-full items-center whitespace-nowrap text-xs text-subtle">
            <span className="truncate font-mono">{shortAddress(address, network.family === 'bitcoin' ? 6 : 4, 4)}</span>
            <CopyButton value={address} className="h-7 w-7" />
          </div>
        )}
        {network.family === 'bitcoin' && !canReceive && <span role="status" className="text-xs text-subtle">{bitcoin.isFetching ? 'Checking network…' : 'Bitcoin connection unavailable'}</span>}
        {hederaMainnet && personal.linkedId && !hedera.ready && <span role="status" className="text-xs text-subtle">{hedera.isFetching ? 'Checking mainnet account…' : 'Mainnet account unavailable'}</span>}
      </div>

      <div className="relative flex w-[38%] justify-end">
        <button type="button" aria-label="Wallet menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)} className="inline-flex h-9 w-9 items-center justify-center rounded-full text-muted hover:bg-surface-hover hover:text-ink">
          <MoreVertical size={20} />
        </button>
        <AnimatePresence>
          {menu && (
            <>
              <button aria-hidden tabIndex={-1} className="fixed inset-0 z-30 cursor-default" onClick={() => setMenu(false)} />
              <motion.div
                role="menu"
                initial={{ opacity: 0, scale: 0.95, y: -4 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.97, transition: t.exit }}
                transition={t.fast}
                style={{ transformOrigin: 'top right' }}
                className="absolute right-0 top-11 z-40 w-56 overflow-hidden rounded-2xl border border-line bg-elevated p-1.5 shadow-xl"
              >
                <MenuItem icon={<QrCode size={18} />} onClick={() => { setMenu(false); setSheet('receive'); }}>Account details</MenuItem>
                <MenuItem icon={<Shield size={18} />} onClick={() => { setMenu(false); router.push('/security'); }}>Security & privacy</MenuItem>
                <MenuItem
                  icon={<Lock size={18} />}
                  onClick={async () => {
                    setMenu(false);
                    try {
                      await vault.call('lock');
                    } catch {
                      toast.error('This tab is locked', 'Could not confirm the lock in other tabs. Close them manually.');
                    } finally {
                      useSession.getState().set({ status: 'locked' });
                    }
                  }}
                >
                  Lock wallet
                </MenuItem>
              </motion.div>
            </>
          )}
        </AnimatePresence>
      </div>

      <AccountSheet open={sheet === 'account'} onOpenChange={(o) => setSheet(o ? 'account' : null)} />
      <NetworkSheet open={sheet === 'network'} onOpenChange={(o) => setSheet(o ? 'network' : null)} />
      <ReceiveSheet key={network.id} open={sheet === 'receive'} onOpenChange={(o) => setSheet(o ? 'receive' : null)} />
    </header>
  );
}

function MenuItem({ icon, children, onClick }: { icon: React.ReactNode; children: React.ReactNode; onClick: () => void }) {
  return (
    <button type="button" role="menuitem" onClick={onClick} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium hover:bg-surface-hover">
      <span className="text-muted">{icon}</span>
      {children}
    </button>
  );
}
