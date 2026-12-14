import { describe, expect, it } from 'vitest';
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, getAddress, parseAbi, zeroAddress, type Log } from 'viem';
import { nftNumber, nftCall, nftMovements, type NftInfo } from '../src/nft';

const owner=getAddress('0x'+'1'.repeat(40)), collection=getAddress('0x'+'2'.repeat(40));
const operator=getAddress('0x'+'3'.repeat(40));
const info:NftInfo={collection,owner,operator,approved:operator,authorized:true,id:0n,balance:1n,standard:'ERC-721'};
const base={collection,owner,operator,id:'0'};
const abi=parseAbi([
  'function approve(address,uint256)',
  'function setApprovalForAll(address,bool)',
  'event TransferBatch(address indexed operator,address indexed from,address indexed to,uint256[] ids,uint256[] values)',
]);
describe('NFT authorization boundary',()=>{
  it.each(['-1','00','+1','1e3','3.0','0x01','',String(1n<<256n)])('rejects %s',value=>{
    expect(()=>nftNumber(value)).toThrow();
  });
  it('preserves uint256 and never enables a delegate',()=>{
    expect(nftNumber(String((1n<<256n)-1n))).toBe((1n<<256n)-1n);
    expect(decodeFunctionData({abi,data:nftCall(info,{...base,action:'clear'}).data}).args).toEqual([zeroAddress,0n]);
    expect(decodeFunctionData({abi,data:nftCall(info,{...base,action:'revoke'}).data}).args).toEqual([operator,false]);
    expect(()=>nftCall(info,{...base,operator:collection,action:'revoke'})).toThrow();
  });
  it('blocks wrong owners, recipients, collections and excess quantities',()=>{
    const request={...base,action:'transfer' as const,recipient:operator,quantity:'1'};
    for(const edit of [{owner:operator},{collection:operator},{id:'1'},{recipient:owner},{recipient:zeroAddress},
      {recipient:collection},{quantity:'2'},{quantity:'0'}]) expect(()=>nftCall(info,{...request,...edit})).toThrow();
  });
  it('expands ERC-1155 batch movements without rounding or inventing missing amounts',()=>{
    const topics=encodeEventTopics({abi,eventName:'TransferBatch',args:{from:owner,to:operator,operator}});
    const batch=(values:bigint[])=>nftMovements([{address:collection,topics,
      data:encodeAbiParameters([{type:'uint256[]'},{type:'uint256[]'}],[[0n,1n<<200n],values])} as Log]);
    expect(batch([1n,5n]).map(m=>[m.id,m.quantity])).toEqual([[0n,1n],[1n<<200n,5n]]);
    expect(()=>batch([1n])).toThrow();
  });
});
