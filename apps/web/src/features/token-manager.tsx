'use client';

import { useEffect, useRef, useState } from 'react';
import { getAddress, isAddress, type Hex } from 'viem';
import { formatUnits, parseUnits, type Asset } from '@qd/blockchain';
import { useEvmAdapter } from '@/lib/hooks';
import { useMeta, useSession, type AccountMeta } from '@/lib/store';
import { vault } from '@/lib/vault-client';

export function TokenManager({ account }: { account: AccountMeta }) {
  const adapter = useEvmAdapter();
  const network = adapter.network;
  const owner = getAddress(account.address);
  const saved = useMeta(state => state.importedTokens[network.id]);
  const setToken = useMeta(state => state.setToken);
  const [contract, setContract] = useState('');
  const [candidates, setCandidates] = useState<Hex[]>([]);
  const [tokenId, setTokenId] = useState('');
  const [spender, setSpender] = useState('');
  const [amount, setAmount] = useState('');
  const [status, setStatus] = useState('');
  const [hash, setHash] = useState('');
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const generation = useRef(0);
  const tokens = adapter.listAssets().filter(asset => asset.kind === 'erc20');
  const token = tokens.find(asset => asset.id === tokenId);
  const field = 'w-full rounded-xl border border-line bg-sunken p-3';
  const button = 'rounded-xl border border-line px-3 py-2 font-medium disabled:opacity-50';

  useEffect(() => () => { generation.current++; }, [adapter, owner]);

  async function run(action: (check: () => void) => Promise<string>) {
    if (running.current) return;
    const version = generation.current;
    const check = () => {
      const meta = useMeta.getState();
      if (version !== generation.current || meta.networkId !== network.id ||
          meta.selectedIndex !== account.index || useSession.getState().status !== 'unlocked' ||
          !meta.accounts.some(a => a.index === account.index && a.address === account.address))
        throw Error('Wallet selection changed');
    };
    running.current = true;
    setBusy(true);
    setStatus('Checking ' + network.name + '…');
    try {
      check();
      setStatus(await action(check));
    } catch {
      setStatus('Could not verify or complete this action. Check the contract, network, fee balance and token amount.');
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  function inspect(input: string) {
    void run(async check => {
      const { asset, balance } = await adapter.inspectToken(input.trim(), owner);
      check();
      if (tokens.some(item => item.id === asset.id)) return 'Already listed on this network.';
      if ((saved?.length ?? 0) >= 20) return 'Remove an imported token first. This wallet supports 20 per network.';
      const accepted = window.confirm(['Import unverified ERC-20 on ' + network.name + '?',
        asset.contract, asset.name + ' (' + asset.symbol + ')', 'Decimals ' + asset.decimals,
        'Balance ' + formatUnits(balance, asset.decimals), 'Names and symbols can be copied. Verify the contract independently.'].join('\n'));
      if (!accepted) return 'Import cancelled.';
      check();
      setToken(network.id, asset.contract!, true);
      setContract('');
      return 'Imported ' + asset.symbol + '.';
    });
  }

  function manage(asset: Asset, mode: 'inspect' | 'approve' | 'revoke') {
    void run(async check => {
      if (!isAddress(spender.trim())) return 'Enter a valid spender address.';
      const target = getAddress(spender.trim());
      const current = await adapter.allowance(asset, owner, target);
      const display = (value: bigint) => formatUnits(value, asset.decimals) + ' ' + asset.symbol;
      if (mode === 'inspect') return 'Current allowance for ' + target + ' is ' + display(current);
      if (!useSession.getState().backedUp) return 'Back up your wallet before signing.';
      if (mode === 'approve' && current !== 0n) return 'Revoke the current allowance and wait for confirmation first.';
      if (mode === 'revoke' && current === 0n) return 'No allowance to revoke.';
      const value = mode === 'revoke' ? 0n : parseUnits(amount, asset.decimals);
      if (mode === 'approve' && value <= 0n) return 'Enter a positive spending limit.';
      const { unsigned, previous, fee, quotedAt } = await adapter.prepareApproval(asset, owner, target, value);
      check();
      const details = [mode === 'revoke' ? 'Revoke spending permission?' : 'Allow this spender to take tokens without further approval?',
        network.name + ' · chain ' + network.chainId, 'Owner ' + owner,
        (asset.verified ? 'Token ' : 'Unverified token ') + asset.contract,
        'Spender ' + target, 'Current ' + display(previous), 'New limit ' + display(value),
        'Base units ' + value, 'Fee budget ' + formatUnits(fee.maxFee, network.nativeCurrency.decimals) +
          ' ' + network.nativeCurrency.symbol, 'Nonce ' + unsigned.tx.nonce];
      if (!window.confirm(details.join('\n'))) return 'Cancelled.';
      if (await adapter.allowance(asset, owner, target) !== previous) return 'Allowance changed. Review again.';
      const guard = () => {
        check();
        if (!useSession.getState().backedUp || Date.now() - quotedAt > 30000) throw Error('Review expired');
      };
      guard();
      const payload = adapter.signingPayload(unsigned);
      const confirmation = await vault.call('issueConfirmation', { payload });
      guard();
      const signature = await vault.call('sign', {
        account: { id: account.apiId ?? 'hd-' + account.index, hdIndex: account.index }, payload, confirmation,
      });
      guard();
      const signed = adapter.assembleSigned(unsigned, signature);
      setHash(signed.hash);
      try {
        await adapter.broadcastTransaction(signed, guard);
        setStatus('Waiting for confirmation…');
        const final = await adapter.waitForFinal(signed.hash);
        if (final.status === 'failed') return 'Transaction reverted. Network fees may still apply.';
        if (final.status !== 'confirmed') return 'Confirmation pending. Check the transaction before retrying.';
        const actual = await adapter.allowance(asset, owner, target);
        return 'Confirmed. Current allowance is ' + display(actual);
      } catch {
        return 'Outcome unknown. Check the transaction hash and allowance before retrying.';
      }
    });
  }

  return <details className="mb-4 rounded-2xl border border-line bg-surface p-4">
    <summary className="cursor-pointer font-semibold">Manage ERC-20 tokens and allowances</summary>
    <fieldset disabled={busy} className="mt-4 space-y-3">
      <label className="block">Token contract on {network.name}
        <input className={field} value={contract} placeholder="0x…" onChange={e => setContract(e.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2">
        <button className={button} onClick={() => inspect(contract)}>Review import</button>
        <button className={button} onClick={() => void run(async check => {
          const results = await adapter.recentTokens(owner);
          check();
          setCandidates(results);
          return 'Found ' + results.length + ' unlisted incoming contracts in the last 2,000 blocks. Events can be spam.';
        })}>Scan recent transfers</button>
      </div>
      {candidates.map(address => <button key={address} className="block break-all text-left text-sm underline"
        onClick={() => inspect(address)}>Inspect {address}</button>)}
      {saved?.map(address => <button key={address} className="block break-all text-left text-sm"
        onClick={() => setToken(network.id, address, false)}>Hide {address}</button>)}
      <label className="block">Spending permissions
        <select className={field} value={tokenId} onChange={e => { setTokenId(e.target.value); setAmount(''); setStatus(''); }}>
          <option value="">Select token</option>
          {tokens.map(item => <option key={item.id} value={item.id}>{item.symbol} · {item.contract}</option>)}
        </select>
      </label>
      {token && <>
        <input aria-label="Spender" placeholder="Spender address" className={field} value={spender}
          onChange={e => { setSpender(e.target.value); setStatus(''); }} />
        <input aria-label="Spending limit" placeholder={'Limit in ' + token.symbol} className={field} value={amount}
          onChange={e => setAmount(e.target.value)} />
        <div className="flex flex-wrap gap-2">
          <button className={button} onClick={() => manage(token, 'inspect')}>Check allowance</button>
          <button className={button} onClick={() => manage(token, 'approve')}>Review limit</button>
          <button className={button} onClick={() => manage(token, 'revoke')}>Review revocation</button>
        </div>
      </>}
    </fieldset>
    <p role="status" className="mt-2 break-all">{status}</p>
    {hash && <p className="break-all text-sm">Last approval transaction {hash}</p>}
  </details>;
}
