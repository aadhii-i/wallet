import { execFileSync, spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, it } from 'vitest';
import { createWalletClient, http, type Hex } from 'viem';
import { foundry } from 'viem/chains';
import { mnemonicToAccount } from 'viem/accounts';
import { createNetworkRegistry } from '@qd/blockchain';
import { HDKeyring, HDSigner } from '@qd/wallet-core';
import { EvmAdapter, recentNfts, inspectNft, verifyNftReceipt, type NftRequest, type EvmUnsignedTx } from '../src';

const source = `
pragma solidity 0.8.28;
contract Six {
  bool multi;
  address holder;
  address approved;
  address operator;
  mapping(address => uint256) balances;
  event Transfer(address indexed from,address indexed to,uint indexed id);
  event TransferSingle(address indexed operator,address indexed from,address indexed to,uint id,uint value);
  event Approval(address indexed owner,address indexed approved,uint indexed id);
  event ApprovalForAll(address indexed owner,address indexed operator,bool approved);
  constructor(bool many,address delegate) {
    multi=many; operator=delegate; holder=msg.sender; approved=delegate; balances[msg.sender]=5;
    if(many) emit TransferSingle(msg.sender,address(0),msg.sender,7,5);
    else emit Transfer(address(0),msg.sender,7);
  }
  function supportsInterface(bytes4 id) external view returns(bool) {
    return id==0x01ffc9a7 || (multi ? id==0xd9b67a26 : id==0x80ac58cd);
  }
  function ownerOf(uint id) external view returns(address){require(id==7);return holder;}
  function balanceOf(address a,uint id) external view returns(uint){return id==7 ? balances[a] : 0;}
  function getApproved(uint) external view returns(address){return approved;}
  function isApprovedForAll(address a,address b) external view returns(bool){return a==holder && b==operator;}
  function approve(address a,uint id) external {
    require(!multi && msg.sender==holder && a==address(0)); approved=a; emit Approval(holder,a,id);
  }
  function setApprovalForAll(address a,bool flag) external {
    require(!flag && a==operator && msg.sender==holder); operator=address(0); emit ApprovalForAll(holder,a,false);
  }
  function safeTransferFrom(address a,address b,uint id) external {
    require(!multi && msg.sender==holder && a==holder && id==7); holder=b; emit Transfer(a,b,id);
  }
  function safeTransferFrom(address a,address b,uint id,uint n,bytes calldata) external {
    require(multi && msg.sender==a && id==7); balances[a]-=n; balances[b]+=n; emit TransferSingle(msg.sender,a,b,id,n);
  }
}`;

it.runIf(process.env.ANVIL_BIN && process.env.SOLC_BIN)('NFT discovery, revocation and delivery on isolated Anvil', async () => {
  const compiled = JSON.parse(execFileSync(process.env.SOLC_BIN!, ['--standard-json'], {
    encoding: 'utf8', input: JSON.stringify({ language: 'Solidity', sources: { 'Six.sol': { content: source } },
      settings: { outputSelection: { '*': { '*': ['evm.bytecode.object'] } } } }),
  }));
  const bytecode = ('0x' + compiled.contracts['Six.sol'].Six.evm.bytecode.object) as Hex;
  const network = createNetworkRegistry({ includeLocal: true }).require('anvil');
  if (network.family !== 'evm') throw Error();
  const node = spawn(process.env.ANVIL_BIN!, ['--host', '127.0.0.1', '--port', '18559', '--silent'], { stdio: 'ignore' });
  const phrase = 'test test test test test test test test test test test junk';
  const keys = await HDKeyring.fromMnemonic(phrase);
  try {
    const transport = http('http://127.0.0.1:18559', { retryCount: 0 });
    const base = new EvmAdapter({ network, transport });
    await delay(750);
    expect(node.exitCode).toBeNull();
    await base.getChainStatus();
    const wallet = createWalletClient({ transport, chain: foundry, account: mnemonicToAccount(phrase) });
    let adapter = base;
    const owner = keys.evmAddress(0), recipient = keys.evmAddress(1);
    const signer = new HDSigner(keys);
    async function submit(unsigned: EvmUnsignedTx) {
      const payload = adapter.signingPayload(unsigned);
      const sig = await signer.sign({ account: { id: 'local', hdIndex: 0 }, payload,
        confirmation: signer.confirmations.issue(payload) });
      const id = await adapter.broadcastTransaction(adapter.assembleSigned(unsigned, sig));
      const result = await adapter.waitForFinal(id);
      expect(result.status).toBe('confirmed');
      console.log('Local Anvil', id, result.fee?.toString(), 'wei');
      return id as Hex;
    }
    for (const multi of [false,true]) {
      const hash = await wallet.deployContract({abi:[{type:'constructor',inputs:[{type:'bool'},{type:'address'}],stateMutability:'nonpayable'}],
        bytecode,args:[multi,recipient]});
      const collection = (await base.client.waitForTransactionReceipt({hash})).contractAddress!;
      // Deployment used a separate client. Start a fresh nonce tracker for each collection.
      adapter = new EvmAdapter({network,transport});
      const q = {collection,owner,id:'7',operator:recipient};
      expect((await recentNfts(base.client,owner)).some(m=>m.collection.toLowerCase()===collection.toLowerCase() && m.id===7n)).toBe(true);
      expect((await inspectNft(base.client,q)).authorized).toBe(true);
      await expect(base.prepareNft({...q,action:'transfer',quantity:'6',recipient})).rejects.toThrow();
      async function execute(req:NftRequest) {
        const plan = await adapter.prepareNft(req);
        const tx = await submit(plan.unsigned);
        await verifyNftReceipt(base.client,tx,plan.info,req);
      }
      if (!multi) await execute({...q,action:'clear'});
      await execute({...q,action:'revoke'});
      await execute({...q,action:'transfer',quantity:multi?'3':'1',recipient});
      expect((await inspectNft(base.client,{...q,owner:recipient})).balance).toBe(multi?3n:1n);
      expect((await recentNfts(base.client,owner,collection)).length).toBe(2);
    }
  } finally { keys.lock(); node.kill(); }
},45000);
