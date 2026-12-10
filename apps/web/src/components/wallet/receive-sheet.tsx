'use client';
import type { HederaChain } from '@qd/blockchain';
import { hederaMirror } from '@/lib/hedera-network';
import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import QRCode from 'qrcode';
import Link from 'next/link';
import { ExternalLink, Share2 } from 'lucide-react';
import type { ApiClient } from '@qd/rpc';
import { btcDerivationPath, evmDerivationPath, hederaDerivationPath } from '@qd/wallet-core';
import { useAccountAddress, useNetwork } from '@/lib/hooks';
import { toast, useMeta, useSelectedAccount } from '@/lib/store';
import { vault } from '@/lib/vault-client';
import { getApi } from '@/lib/api';
import { validateHederaAccountId } from '@/lib/hedera-api';
import {
  createAndRegisterHederaAccount,
  createStaleGuard,
  describeHederaError,
  findRemoteAccount,
  registerExistingHederaAccount,
  type HederaCreateDeps,
  type HederaRegistrationDeps,
  type StaleGuard,
} from '@/lib/hedera-link';
import {
  buildAndSubmitHederaAccountCreate,
  getHederaAccountBalance,
  hederaAccountExplorerUrl,
  verifyHederaAccountOwnership,
} from '@/lib/hedera-transfer';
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
  const address = useAccountAddress();
  const bitcoin = useBitcoinReadiness(
    network.family === 'bitcoin' ? network.bitcoin.chain : undefined,
    open,
  );
  const hederaMainnet = network.family === 'hedera' && network.hedera.chain === 'mainnet';
  const mainnet = useHederaMainnetReadiness(
    hederaMainnet ? address : undefined,
    account?.index,
    open,
  );
  const canReceive =
    (network.family !== 'bitcoin' || bitcoin.ready) &&
    (!hederaMainnet || !address || mainnet.ready);
  const receivingAddress = canReceive ? address : undefined;
  const btcAddressType = useMeta((s) => s.btcAddressType);
  const setBtcAddressType = useMeta((s) => s.setBtcAddressType);
  const setHederaAccountId = useMeta((s) => s.setHederaAccountId);
  const [qr, setQr] = useState<{ address: string; url: string } | null>(null);
  const [hederaInput, setHederaInput] = useState('');
  const [hederaRegistering, setHederaRegistering] = useState(false);
  const [walletPubKey, setWalletPubKey] = useState<string | null>(null);
  const [createPayerId, setCreatePayerId] = useState('');
  const [createPayerKey, setCreatePayerKey] = useState('');
  const [creatingAccount, setCreatingAccount] = useState(false);
  const [createdAccount, setCreatedAccount] = useState<{
    accountId: string;
    transactionId: string;
    hdIndex: number;
    linked: boolean;
  } | null>(null);
  const [retryingRegistration, setRetryingRegistration] = useState(false);
  const [accountBalance, setAccountBalance] = useState<{ tinybars: bigint; hbar: string } | null>(
    null,
  );
  const [balanceLoading, setBalanceLoading] = useState(false);
  const [creationReviewed, setCreationReviewed] = useState(false);
  const [creationAcknowledged, setCreationAcknowledged] = useState(false);

  const isHedera = network.family === 'hedera';
  const accountIndex = account?.index;

  // One guard for all "show the public key" requests: a response for an older
  // account selection must never overwrite the current one.
  const pubKeyGuardRef = useRef<StaleGuard | null>(null);
  if (pubKeyGuardRef.current === null) pubKeyGuardRef.current = createStaleGuard();

  useEffect(() => {
    setCreatePayerKey('');
    setCreationReviewed(false);
    setCreationAcknowledged(false);
  }, [open, accountIndex, hederaChain]);

  // Derive and show the wallet's Hedera public key when the sheet opens.
  useEffect(() => {
    const guard = pubKeyGuardRef.current!;
    if (!open || !isHedera || accountIndex === undefined) {
      guard.invalidate();
      setWalletPubKey(null);
      return;
    }
    const token = guard.begin();
    setWalletPubKey(null);
    void vault
      .call('hederaPublicKey', { index: accountIndex })
      .then((r) => {
        if (guard.isCurrent(token)) setWalletPubKey(r.publicKey);
      })
      .catch(() => {
        if (guard.isCurrent(token)) setWalletPubKey(null);
      });
    return () => guard.invalidate();
  }, [open, isHedera, accountIndex]);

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

  async function createHederaAccount() {
    if (!account || !creationReviewed || !creationAcknowledged) return;
    if (!validateHederaAccountId(createPayerId.trim())) return;
    if (!createPayerKey.trim()) return;
    // Resolve the index once; the key is derived fresh for this same index
    // immediately before the transaction is submitted.
    const hdIndex = account.index;
    setCreatingAccount(true);
    try {
      const api = await getApi();
      await api.ensureSession();
      const walletApiId = useMeta.getState().walletApiId;
      const deps: HederaCreateDeps = {
        ...registrationDeps(api, walletApiId, hederaChain),
        createOnChain: (args) =>
          buildAndSubmitHederaAccountCreate({ ...args, network: hederaChain }),
      };
      const created = await createAndRegisterHederaAccount(
        {
          hdIndex,
          payerAccountId: createPayerId.trim(),
          payerPrivateKeyHex: createPayerKey.trim(),
        },
        deps,
      );

      setCreatedAccount({
        accountId: created.newAccountId,
        transactionId: created.transactionId,
        hdIndex: created.hdIndex,
        linked: created.linked,
      });

      if (created.linked) {
        setHederaAccountId(created.hdIndex, created.newAccountId, hederaChain);
        toast.success('Hedera account created and linked', created.newAccountId);
        setCreatePayerId('');
        void fetchAccountBalance(created.newAccountId);
      } else {
        // The account exists on-chain. Keep its ID for recovery;
        // never submit another CREATE ACCOUNT automatically.
        toast.error(
          'Account created on-chain, but registration failed',
          created.registrationError?.description ??
            `Account ${created.newAccountId} was created. Retry registration below.`,
        );
      }
    } catch (e) {
      const info = describeHederaError(e, 'create');
      toast.error(info.title, info.description);
    } finally {
      // Never let the payer private key persist in state, even on error.
      setCreatePayerKey('');
      setCreatingAccount(false);
    }
  }

  async function retryRegistration() {
    if (!createdAccount || createdAccount.linked) return;
    const { accountId, hdIndex } = createdAccount;
    setRetryingRegistration(true);
    try {
      const api = await getApi();
      await api.ensureSession();
      const walletApiId = useMeta.getState().walletApiId;
      await registerExistingHederaAccount(
        { hdIndex, accountId },
        registrationDeps(api, walletApiId, hederaChain),
      );
      setHederaAccountId(hdIndex, accountId, hederaChain);
      setCreatedAccount((prev) =>
        prev && prev.accountId === accountId ? { ...prev, linked: true } : prev,
      );
      toast.success('Hedera account linked', accountId);
      void fetchAccountBalance(accountId);
    } catch (e) {
      // Still unlinked; keep the created account ID and transaction ID.
      const info = describeHederaError(e, 'register');
      toast.error(info.title, info.description);
    } finally {
      setRetryingRegistration(false);
    }
  }

  async function fetchAccountBalance(accountId: string) {
    setBalanceLoading(true);
    try {
      const bal = await getHederaAccountBalance(accountId, hederaMirror(hederaChain));
      setAccountBalance(bal);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Balance lookup failed';
      toast.error('Could not load balance', msg);
    } finally {
      setBalanceLoading(false);
    }
  }

  if (!account) return null;
  if (hederaMainnet && address && !mainnet.ready)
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
      dismissible={!creatingAccount && !hederaRegistering}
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
        {/* Hedera: no address until account ID is registered */}
        {isHedera && !address ? (
          <div className="mb-4 w-full space-y-3">
            <div className="rounded-2xl bg-sunken px-4 py-4 text-sm text-muted text-center space-y-1">
              <p className="font-semibold text-ink">No Hedera Account ID linked</p>
              <p>
                Create or link a {hederaChain === 'mainnet' ? 'Mainnet' : 'Testnet'} account controlled by
                this wallet before receiving HBAR. An unrelated existing Hedera account cannot be
                linked.
              </p>
              <p>
                We will check that the account’s public key matches this wallet. Never enter a
                recovery phrase or private key in the account ID field.
              </p>
            </div>
            <details
              className="rounded-2xl border border-line px-4 py-4 text-left text-sm"
              onToggle={(event) => {
                if (!event.currentTarget.open) {
                  setCreatePayerKey('');
                  setCreationReviewed(false);
                  setCreationAcknowledged(false);
                }
              }}
            >
              <summary className="cursor-pointer font-medium">
                Create a new Hedera account
              </summary>
              <p className="my-3 text-muted">
                This option needs the private key of another funded account. Only use an account you
                control. Its key authorizes the creation fee and any initial funding. Linking an
                existing matching account below does not require a private key.
              </p>
              {!creationReviewed ? (
                <div className="space-y-3">
                  <label className="block">
                    Payer account ID
                    <input
                      type="text"
                      value={createPayerId}
                      onChange={(event) => setCreatePayerId(event.target.value)}
                      placeholder="Payer account ID (0.0.x)"
                      className="mt-1 h-12 w-full rounded-xl border border-line bg-surface px-3 font-mono"
                    />
                  </label>
                  <label className="block">
                    Payer private key
                    <input
                      type="password"
                      value={createPayerKey}
                      onChange={(event) => setCreatePayerKey(event.target.value)}
                      placeholder="Payer private key"
                      autoComplete="off"
                      className="mt-1 h-12 w-full rounded-xl border border-line bg-surface px-3 font-mono"
                    />
                  </label>
                  <Button
                    block
                    disabled={
                      !validateHederaAccountId(createPayerId.trim()) ||
                      !createPayerKey.trim() ||
                      !walletPubKey
                    }
                    onClick={() => setCreationReviewed(true)}
                  >
                    Review account creation
                  </Button>
                </div>
              ) : (
                <div className="space-y-3 rounded-xl bg-sunken p-3">
                  <h3 className="font-semibold">Review account creation</h3>
                  <p>Network: {network.name}</p>
                  <p>
                    Payer: <span className="font-mono">{createPayerId.trim()}</span>
                  </p>
                  <p>New account: controlled by {account.name} in this wallet.</p>
                  <p>
                    Maximum creation fee: 1 HBAR.{' '}
                    {hederaChain === 'mainnet'
                      ? 'Real HBAR will be spent. Initial funding is zero; fund the new account separately after creation.'
                      : 'The payer also supplies 10 test HBAR as initial funding.'}
                  </p>
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      checked={creationAcknowledged}
                      onChange={(event) => setCreationAcknowledged(event.target.checked)}
                      className="mt-1 h-5 w-5 shrink-0"
                    />
                    I control this payer and approve the fee and initial funding shown above.
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      variant="secondary"
                      disabled={creatingAccount}
                      onClick={() => {
                        setCreationReviewed(false);
                        setCreationAcknowledged(false);
                      }}
                    >
                      Edit
                    </Button>
                    <Button
                      disabled={!creationAcknowledged}
                      loading={creatingAccount}
                      onClick={createHederaAccount}
                    >
                      Confirm creation
                    </Button>
                  </div>
                </div>
              )}
            </details>
            <h3 className="pt-2 text-left font-semibold">Link an existing account</h3>
            {walletPubKey && (
              <details className="rounded-2xl border border-line px-4 py-3 text-left text-sm">
                <summary className="cursor-pointer font-medium">
                  How to create a matching account
                </summary>
                <p className="my-3 text-muted">
                  Give this public key to the service or person creating your Hedera account. A
                  public key can be shared; your recovery phrase must remain private. After
                  creation, enter the account ID below.
                </p>
                <p className="font-semibold">Your wallet&apos;s Hedera public key</p>
                <div className="mt-2 flex items-center gap-2">
                  <span className="min-w-0 flex-1 break-all font-mono text-xs">{walletPubKey}</span>
                  <CopyButton value={walletPubKey} />
                </div>
              </details>
            )}
            <label htmlFor="hedera-link-id" className="block text-left text-sm font-medium">
              Account ID
            </label>
            <input
              type="text"
              id="hedera-link-id"
              value={hederaInput}
              onChange={(e) => setHederaInput(e.target.value)}
              placeholder="0.0.12345"
              className="w-full rounded-2xl border border-line bg-surface px-4 py-3 font-mono text-sm outline-none focus:border-primary"
            />
            <Button
              block
              disabled={!validateHederaAccountId(hederaInput.trim()) || hederaRegistering}
              loading={hederaRegistering}
              onClick={registerHederaAccount}
            >
              Link account
            </Button>
            {network.faucetUrl && (
              <p className="text-center text-xs text-muted">
                Need a Testnet account?{' '}
                <a
                  href={network.faucetUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary hover:underline inline-flex items-center gap-1"
                >
                  Get one free <ExternalLink size={11} />
                </a>
              </p>
            )}

            <div className="space-y-2">
              {' '}
              {createdAccount && createdAccount.hdIndex === account.index && (
                <div className="space-y-2">
                  <p
                    className={`text-[12px] ${createdAccount.linked ? 'text-success' : 'text-ink'}`}
                  >
                    New account{' '}
                    <a
                      href={hederaAccountExplorerUrl(createdAccount.accountId, hederaChain)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-mono underline hover:no-underline"
                    >
                      {createdAccount.accountId}
                    </a>{' '}
                    {createdAccount.linked
                      ? 'created and linked.'
                      : 'was created on-chain, but backend registration failed.'}
                  </p>
                  <p className="text-[11px] text-muted">
                    Transaction ID:{' '}
                    <span className="font-mono">{createdAccount.transactionId}</span>
                  </p>
                  {!createdAccount.linked && (
                    <div className="rounded-xl border border-line bg-surface px-3 py-2 space-y-2">
                      <p className="text-[11px] text-muted">
                        The account exists on the selected network. Retry registration with the same
                        account ID — no new account will be created.
                      </p>
                      <Button block loading={retryingRegistration} onClick={retryRegistration}>
                        Retry registration
                      </Button>
                    </div>
                  )}
                  {createdAccount.linked && (
                    <>
                      {/* Balance */}
                      <div className="flex items-center justify-between px-3 py-2 rounded-xl border border-line bg-surface">
                        <span className="text-[12px] text-muted">HBAR balance</span>
                        <span className="text-[12px] font-mono">
                          {balanceLoading
                            ? '…'
                            : accountBalance
                              ? `${accountBalance.hbar} HBAR`
                              : '—'}
                        </span>
                      </div>
                      <Link
                        href="/send"
                        onClick={() => onOpenChange(false)}
                        className="text-sm font-semibold text-primary underline"
                      >
                        Review a HBAR transfer
                      </Link>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        ) : (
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
        )}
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
              Do not send funds until a matching Hedera account is linked and its receiving details
              are available.
            </>
          )}
        </p>
        {address && network.faucetUrl && (
          <div className="mb-4 w-full rounded-xl bg-primary-soft px-3 py-2 text-left text-[13px] text-ink">
            <p className="mb-1 font-semibold">Need free test {network.nativeCurrency.symbol}?</p>
            <p>
              Copy the address above, paste it into the{' '}
              <a
                href={network.faucetUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
              >
                {network.shortName} faucet <ExternalLink size={12} />
              </a>{' '}
              and request funds. Test funds have no real value. Your balance updates automatically
              once they arrive.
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
