import { execFileSync, spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, it } from 'vitest';
import { createWalletClient, http, type Hex } from 'viem';
import { foundry } from 'viem/chains';
import { mnemonicToAccount } from 'viem/accounts';
import { createNetworkRegistry, parseUnits } from '@qd/blockchain';
import { HDKeyring, HDSigner } from '@qd/wallet-core';
import { EvmAdapter, type EvmUnsignedTx } from '../src';

const source = `
pragma solidity 0.8.28;
contract Six {
  string public constant name = "Local Six";
  string public constant symbol = "SIX";
  uint8 public constant decimals = 6;
  mapping(address => uint256) public balanceOf;
  mapping(address => mapping(address => uint256)) public allowance;
  event Transfer(address indexed from, address indexed to, uint256 value);
  event Approval(address indexed owner, address indexed spender, uint256 value);
  constructor() {
    balanceOf[msg.sender] = 5000000;
    emit Transfer(address(0), msg.sender, 5000000);
  }
  function approve(address spender, uint256 value) external returns (bool) {
    allowance[msg.sender][spender] = value;
    emit Approval(msg.sender, spender, value);
    return true;
  }
  function transfer(address to, uint256 value) external returns (bool) {
    if (value == 7) return false;
    balanceOf[msg.sender] -= value;
    balanceOf[to] += value;
    emit Transfer(msg.sender, to, value);
    return true;
  }
}`;

it.runIf(process.env.ANVIL_BIN && process.env.SOLC_BIN)('discovers, transfers, approves and revokes on isolated Anvil', async () => {
  const compiled = JSON.parse(execFileSync(process.env.SOLC_BIN!, ['--standard-json'], {
    encoding: 'utf8', input: JSON.stringify({ language: 'Solidity', sources: { 'Six.sol': { content: source } },
      settings: { outputSelection: { '*': { '*': ['evm.bytecode.object'] } } } }),
  }));
  const bytecode = ('0x' + compiled.contracts['Six.sol'].Six.evm.bytecode.object) as Hex;
  const network = createNetworkRegistry({ includeLocal: true }).require('anvil');
  if (network.family !== 'evm') throw Error();
  const node = spawn(process.env.ANVIL_BIN!, ['--host', '127.0.0.1', '--port', '18549', '--silent'], { stdio: 'ignore' });
  const phrase = 'test test test test test test test test test test test junk';
  const keys = await HDKeyring.fromMnemonic(phrase);
  try {
    const transport = http('http://127.0.0.1:18549', { retryCount: 0 });
    const base = new EvmAdapter({ network, transport });
    await delay(750);
    expect(node.exitCode).toBeNull();
    await base.getChainStatus();
    const wallet = createWalletClient({ transport, chain: foundry, account: mnemonicToAccount(phrase) });
    const hash = await wallet.deployContract({ abi: [], bytecode });
    const receipt = await base.client.waitForTransactionReceipt({ hash });
    const contract = receipt.contractAddress!;
    const from = keys.evmAddress(0);
    const to = keys.evmAddress(1);
    const { asset, balance } = await base.inspectToken(contract, from);
    expect(balance).toBe(5000000n);
    expect(asset).toMatchObject({ decimals: 6, verified: false, symbol: 'SIX' });
    expect(await base.recentTokens(from)).toContain(asset.contract);
    const adapter = new EvmAdapter({ network, transport, extraAssets: [asset] });
    const signer = new HDSigner(keys);
    async function submit(unsigned: EvmUnsignedTx) {
      const payload = adapter.signingPayload(unsigned);
      const sig = await signer.sign({ account: { id: 'local', hdIndex: 0 }, payload,
        confirmation: signer.confirmations.issue(payload) });
      const id = await adapter.broadcastTransaction(adapter.assembleSigned(unsigned, sig));
      const result = await adapter.waitForFinal(id);
      expect(result.status).toBe('confirmed');
      console.log('Local Anvil', id, result.fee?.toString(), 'wei');
      return id;
    }
    const amount = parseUnits('1.000001', asset.decimals);
    const intent = { from, to, amount, asset };
    await adapter.simulateTokenTransfer(intent);
    await expect(adapter.simulateTokenTransfer({ ...intent, amount: 7n })).rejects.toThrow(/simulation/);
    const quote = await adapter.estimateFee(intent);
    const unsigned = await adapter.buildTransaction(intent, quote.options.market);
    expect(adapter.describe(unsigned).amount).toBe(1000001n);
    const transferHash = await submit(unsigned);
    expect(await adapter.hasTransferEvent(transferHash, intent)).toBe(true);
    expect(await adapter.hasTransferEvent(transferHash, { ...intent, amount: 1n })).toBe(false);
    expect(await adapter.getTokenBalance(to, asset)).toBe(1000001n);
    expect(await adapter.getTokenBalance(from, asset)).toBe(3999999n);
    await submit((await adapter.prepareApproval(asset, from, to, 123n)).unsigned);
    expect(await adapter.allowance(asset, from, to)).toBe(123n);
    await expect(adapter.prepareApproval(asset, from, to, 456n)).rejects.toThrow(/Revoke/);
    await submit((await adapter.prepareApproval(asset, from, to, 0n)).unsigned);
    expect(await adapter.allowance(asset, from, to)).toBe(0n);
  } finally {
    keys.lock();
    node.kill();
  }
}, 45000);
