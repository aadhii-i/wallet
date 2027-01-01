'use client';
import type { HederaChain } from '@qd/blockchain';
import { hederaMirror } from '@/lib/hedera-network';
import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import QRCode from 'qrcode';
import { ExternalLink, Share2 } from 'lucide-react';
import type { ApiClient } from '@qd/rpc';
import { btcDerivationPath, evmDerivationPath, hederaDerivationPath } from '@qd/wallet-core';
import { useAccountAddress, useNetwork } from '@/lib/hooks';
import { toast, useMeta, useSelectedAccount } from '@/lib/store';
import { vault } from '@/lib/vault-client';
import { getApi } from '@/lib/api';
import { validateHederaAccountId } from '@/lib/hedera-api';
import {
  describeHederaError,
  findRemoteAccount,
  registerExistingHederaAccount,
  type HederaRegistrationDeps,
} from '@/lib/hedera-link';
import { verifyHederaAccountOwnership } from '@/lib/hedera-transfer';
import { useHederaPersonalAccount } from '@/lib/use-hedera-personal-account';
import { Button } from '../ui/button';
import { ChunkedAddress, CopyButton, Identicon } from '../ui/identity';
import { Sheet } from '../ui/sheet';
import { Skeleton } from '../ui/spinner';
import { t } from '../ui/motion';
import { useHederaMainnetReadiness } from '@/lib/use-hedera-mainnet-readiness';
import { useBitcoinReadiness } from '@/lib/use-bitcoin-readiness';

/**
 * Builds the registration dependencies for one operation. `walletApiId` is
 * captured by the caller so every lookup in that operation is scoped to the
 * same wallet.
 */
function registrationDeps(
  api: ApiClient,
  walletApiId: string | undefined,
  chain: HederaChain = 'testnet',
): HederaRegistrationDeps {
  return {
    getRemoteAccount: async (hdIndex) => {
      const { wallets } = await api.wallets();
      return findRemoteAccount(wallets, walletApiId, hdIndex);
    },
    derivePublicKey: async (hdIndex) => {
      const { publicKey } = await vault.call('hederaPublicKey', { index: hdIndex });
      return publicKey;
    },
    verifyOwnership: (accountId, publicKeyHex) =>
      verifyHederaAccountOwnership(accountId, publicKeyHex, hederaMirror(chain)),
    register: async (accountApiId, accountId, publicKeyHex) => {
      await api.registerHederaAddress(accountApiId, accountId, publicKeyHex, chain);
    },
  };
}

export function ReceiveSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const account = useSelectedAccount();
  const network = useNetwork();
  const hederaChain = network.family === 'hedera' ? network.hedera.chain : 'testnet';
  const chainAddress = useAccountAddress();
  const personal = useHederaPersonalAccount(network.family === 'hedera' ? hederaChain : undefined, account?.index);
  const address = network.family === 'hedera' ? personal.linkedId ?? (personal.error ? undefined : personal.alias) : chainAddress;
  const bitcoin = useBitcoinReadiness(
    network.family === 'bitcoin' ? network.bitcoin.chain : undefined,
    open,
  );
  const hederaMainnet = network.family === 'hedera' && network.hedera.chain === 'mainnet';
  const mainnet = useHederaMainnetReadiness(
    hederaMainnet ? personal.linkedId : undefined,
    account?.index,
    open,
  );
  const canReceive =
    (network.family !== 'bitcoin' || bitcoin.ready) &&
    (!hederaMainnet || !personal.linkedId || mainnet.ready);
  const receivingAddress = canReceive ? address : undefined;
  const btcAddressType = useMeta((s) => s.btcAddressType);
  const setBtcAddressType = useMeta((s) => s.setBtcAddressType);
  const setHederaAccountId = useMeta((s) => s.setHederaAccountId);
  const [qr, setQr] = useState<{ address: string; url: string } | null>(null);
  const [hederaInput, setHederaInput] = useState('');
  const [hederaRegistering, setHederaRegistering] = useState(false);
  const isHedera = network.family === 'hedera';

  useEffect(() => {
    setQr(null);
    if (!open || !receivingAddress) return;
    let cancelled = false;
    QRCode.toDataURL(receivingAddress, {
      margin: 1,
      width: 440,
      errorCorrectionLevel: 'M',
      color: { dark: '#070B14', light: '#FFFFFF' },
    })
      .then((url) => {
        if (!cancelled) setQr({ address: receivingAddress, url });
      })
      .catch(() => {
        if (!cancelled) setQr(null);
      });
    return () => {
      cancelled = true;
    };
  }, [open, receivingAddress]);

  async function registerHederaAccount() {
    const accountId = hederaInput.trim();
    if (!account || !validateHederaAccountId(accountId)) return;
    // Resolve the index once; every step of this operation uses it.
    const hdIndex = account.index;
    setHederaRegistering(true);
    try {
      const api = await getApi();
      await api.ensureSession();
      const walletApiId = useMeta.getState().walletApiId;
      await registerExistingHederaAccount(
        { hdIndex, accountId },
        registrationDeps(api, walletApiId, hederaChain),
      );
      setHederaAccountId(hdIndex, accountId, hederaChain);
      toast.success('Hedera account linked', accountId);
      setHederaInput('');
    } catch (e) {
      const info = describeHederaError(e, 'link');
      toast.error(info.title, info.description);
    } finally {
      setHederaRegistering(false);
    }
  }

  if (!account) return null;
  if (hederaMainnet && personal.linkedId && !mainnet.ready)
    return (
      <Sheet open={open} onOpenChange={onOpenChange} title="Receive on Hedera Mainnet">
        <p role="status">
          {mainnet.isFetching
            ? 'Checking mainnet account ownership…'
            : 'The mainnet connection, account ownership or receiving policy could not be verified. The receiving address is hidden.'}
        </p>
        <Button disabled={mainnet.isFetching} onClick={() => void mainnet.refetch()}>
          Retry network check
        </Button>
      </Sheet>
    );
  if (network.family === 'bitcoin' && !canReceive)
    return (
      <Sheet open={open} onOpenChange={onOpenChange} title={`Receive on ${network.name}`}>
        <section aria-label="Bitcoin receive unavailable" className="space-y-3">
          <p role="status" className="text-sm text-muted">
            {bitcoin.isFetching
              ? `Checking the ${network.name} connection and current fees…`
              : 'This Bitcoin network is not ready. The connection, network identity or current fees could not be verified. Receiving addresses are hidden to avoid funding an unavailable setup.'}
          </p>
          <Button
            block
            variant="secondary"
            disabled={bitcoin.isFetching}
            onClick={() => void bitcoin.refetch()}
          >
            Retry network check
          </Button>
        </section>
      </Sheet>
    );

  const path =
    network.family === 'bitcoin'
      ? btcDerivationPath(account.index, btcAddressType, network.bitcoin.chain)
      : network.family === 'hedera'
        ? hederaDerivationPath(account.index)
        : evmDerivationPath(account.index);
  const canChooseBtcType = network.family === 'bitcoin' && network.bitcoin.addressTypes.length > 1;

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      dismissible={!hederaRegistering}
      title={`Receive on ${network.name}`}
    >
      <div className="flex flex-col items-center text-center">
        <div className="mb-3 flex w-full items-center gap-3 rounded-2xl border border-line bg-surface px-3 py-2.5 text-left">
          {address && <Identicon address={address} size={30} />}
          <div className="min-w-0 flex-1">
            <div className="truncate font-semibold">{account.name}</div>
            <div className="text-xs text-muted">{network.name}</div>
          </div>
          {network.kind !== 'mainnet' && (
            <span className="rounded-full bg-warning-soft px-2 py-1 text-xs font-semibold">
              {network.kind === 'testnet' ? 'Testnet' : 'Local'}
            </span>
          )}
        </div>
        {canChooseBtcType && (
          <div className="mb-3 w-full rounded-xl bg-sunken px-3 py-2.5 text-left">
            <div role="radiogroup" aria-label="Bitcoin address type" className="flex gap-2">
              {(['p2wpkh', 'p2tr'] as const).map((type) => (
                <button
                  key={type}
                  type="button"
                  role="radio"
                  aria-checked={btcAddressType === type}
                  onClick={() => setBtcAddressType(type)}
                  className={`flex-1 rounded-lg px-2 py-1.5 text-[13px] font-semibold transition-colors ${
                    btcAddressType === type
                      ? 'bg-primary text-on-primary'
                      : 'bg-surface text-muted hover:text-ink'
                  }`}
                >
                  {type === 'p2wpkh' ? 'SegWit (BIP-84)' : 'Taproot (BIP-86)'}
                </button>
              ))}
            </div>
            <p className="mt-2 text-[12px] leading-5 text-subtle">
              {btcAddressType === 'p2wpkh'
                ? 'Default. Native SegWit hides your public key until you spend.'
                : 'Opt-in. Key-path spends reveal your public key on-chain, and Taproot signatures are not post-quantum.'}
            </p>
          </div>
        )}
        {isHedera && !personal.linkedId && (
          <div className="mb-4 w-full rounded-2xl bg-sunken p-4 text-left text-sm" role="status">
            {personal.error ? (
              <>
                <p>Unable to verify the {network.name} account. {personal.error.message}</p>
                <Button variant="secondary" onClick={() => void personal.refresh()}>Retry account check</Button>
              </>
            ) : personal.state === 'active' ? (
              <p>Account active · {personal.accountId}</p>
            ) : personal.state === 'hollow' ? (
              <p>Funding confirmed · {personal.accountId}. Your first successful outgoing payment completes account activation.</p>
            ) : personal.state === 'awaiting-funding' ? (
              <p>Awaiting funding. Send HBAR on {network.name} to this address to create your account. Detection may take a short time after the transfer confirms.</p>
            ) : (
              <p>{address ? 'Checking the network for initial funding…' : 'Preparing your Hedera receive address…'}</p>
            )}
          </div>
        )}
        {isHedera && !personal.linkedId && !personal.accountId && (
          <details className="mb-4 w-full rounded-xl border border-line p-4 text-left text-sm">
            <summary className="cursor-pointer font-medium">Link an existing account</summary>
            <label htmlFor="hedera-link-id" className="mt-3 block">Hedera Account ID</label>
            <input id="hedera-link-id" value={hederaInput} onChange={(e) => setHederaInput(e.target.value)}
              placeholder="0.0.12345" className="my-2 h-12 w-full rounded-xl border border-line px-3 font-mono" />
            <Button block disabled={!validateHederaAccountId(hederaInput.trim()) || hederaRegistering}
              loading={hederaRegistering} onClick={registerHederaAccount}>Verify and link</Button>
          </details>
        )}
        <>
            <div className="relative mb-4 aspect-square w-44 max-w-full sm:w-52 rounded-3xl bg-white p-3 shadow-sm ring-1 ring-line">
              {address && qr && qr.address === address ? (
                <motion.img
                  initial={{ opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={t.base}
                  src={qr.url}
                  alt={`QR code for ${address}`}
                  className="h-full w-full"
                />
              ) : (
                <Skeleton className="h-full w-full" />
              )}
            </div>
            <div className="mb-3 w-full rounded-2xl bg-sunken px-4 py-3 text-left">
              <p className="mb-1 text-xs font-semibold text-muted">Receiving address</p>
              {address ? (
                <ChunkedAddress address={address} className="block min-w-0" />
              ) : (
                <Skeleton className="h-6 w-full" />
              )}
            </div>
            {address && <CopyButton key={address} value={address} showLabel className="chamelo-primary mb-4 w-full" />}
          </>
        <details className="mb-3 text-xs text-subtle">
          <summary className="cursor-pointer">Technical account details</summary>
          <p className="mt-2">
            Derivation path <span className="font-mono">{path}</span>
          </p>
        </details>
        <p className="mb-4 rounded-xl bg-warning-soft px-3 py-2 text-[13px] text-ink">
          {address ? (
            <>
              Only send <strong>{network.name}</strong> assets to this address. Check the selected
              network before transferring.
            </>
          ) : (
            <>
              Wait for a receiving address before sending funds.
            </>
          )}
        </p>
        {address && network.faucetUrl && (
          <div className="mb-4 w-full rounded-xl bg-primary-soft px-3 py-2 text-left text-[13px] text-ink">
            <p className="mb-1 font-semibold">Need free test {network.nativeCurrency.symbol}?</p>
            <p>
              Open the{' '}
              <a
                href={network.faucetUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
              >
                {network.shortName} faucet <ExternalLink size={12} />
              </a>{' '}
              and request funds. {isHedera && !personal.accountId
                ? 'If the faucet requires a numeric account ID, first fund this address from another Hedera Testnet wallet.'
                : 'Use the receiving details shown above.'}{' '}
              Test funds have no real value.
            </p>
          </div>
        )}
        {address && typeof navigator !== 'undefined' && 'share' in navigator && (
          <Button
            variant="secondary"
            block
            onClick={() =>
              navigator.share({ text: address }).catch(() => toast.info('Sharing cancelled'))
            }
          >
            <Share2 size={18} /> Share address
          </Button>
        )}
      </div>
    </Sheet>
  );
}
