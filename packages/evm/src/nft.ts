import { encodeFunctionData, getAddress, isAddress, parseAbi, parseEventLogs, zeroAddress,
  type Address, type PublicClient, type Log, type Hex } from 'viem';

const abi = parseAbi([
  'function supportsInterface(bytes4) view returns (bool)',
  'function ownerOf(uint256) view returns (address)',
  'function balanceOf(address,uint256) view returns (uint256)',
  'function getApproved(uint256) view returns (address)',
  'function isApprovedForAll(address,address) view returns (bool)',
  'function tokenURI(uint256) view returns (string)',
  'function uri(uint256) view returns (string)',
  'function approve(address,uint256)',
  'function setApprovalForAll(address,bool)',
  'function safeTransferFrom(address,address,uint256)',
  'function safeTransferFrom(address,address,uint256,uint256,bytes)',
  'event Transfer(address indexed from,address indexed to,uint256 indexed id)',
  'event TransferSingle(address indexed operator,address indexed from,address indexed to,uint256 id,uint256 value)',
  'event TransferBatch(address indexed operator,address indexed from,address indexed to,uint256[] ids,uint256[] values)',
  'event Approval(address indexed owner,address indexed approved,uint256 indexed id)',
  'event ApprovalForAll(address indexed owner,address indexed operator,bool approved)',
]);

export function nftNumber(text: string) {
  if (typeof text !== 'string' || !/^(0|[1-9][0-9]{0,77})$/.test(text) || BigInt(text) >= 1n << 256n)
    throw Error('Expected an exact unsigned token ID or quantity');
  return BigInt(text);
}
function address(text: string) {
  if (!isAddress(text, {strict:true}) || getAddress(text) === zeroAddress) throw Error('Invalid NFT address');
  return getAddress(text);
}
export type NftAction = 'transfer' | 'clear' | 'revoke';
export type NftQuery = { collection:string; owner:string; id:string; operator?:string };
export type NftRequest = NftQuery & { action:NftAction; recipient?:string; quantity?:string };

export async function inspectNft(client: PublicClient, q: NftQuery) {
  const collection = address(q.collection), owner = address(q.owner), id = nftNumber(q.id);
  const contract = { address:collection, abi };
  const supports = (code: Hex) => client.readContract({...contract,functionName:'supportsInterface',args:[code]});
  const [erc165, invalid, unique, multi] = await Promise.all([
    supports('0x01ffc9a7'),supports('0xffffffff'),supports('0x80ac58cd'),supports('0xd9b67a26')]);
  if (!erc165 || invalid || unique === multi) throw Error('Unverified or ambiguous NFT standard');
  const operator = q.operator ? address(q.operator) : undefined;
  const [balance, approved, authorized] = await Promise.all([
    unique ? client.readContract({...contract,functionName:'ownerOf',args:[id]}).then(a=>getAddress(a) === owner ? 1n : 0n)
      : client.readContract({...contract,functionName:'balanceOf',args:[owner,id]}),
    unique ? client.readContract({...contract,functionName:'getApproved',args:[id]}) : zeroAddress,
    operator ? client.readContract({...contract,functionName:'isApprovedForAll',args:[owner,operator]}) : false,
  ]);
  return {collection,owner,id,standard:unique ? 'ERC-721' as const : 'ERC-1155' as const,
    balance,approved:getAddress(approved),operator,authorized};
}
export type NftInfo = Awaited<ReturnType<typeof inspectNft>>;

export async function nftUri(client: PublicClient, info:NftInfo) {
  const uri = await client.readContract({abi,address:info.collection,
    functionName:info.standard === 'ERC-721' ? 'tokenURI' : 'uri',args:[info.id]});
  return uri.replaceAll('{id}',info.id.toString(16).padStart(64,'0'));
}

export function nftCall(info:NftInfo, q:NftRequest) {
  const {collection:to,owner,id,operator,balance,approved,authorized,standard} = info;
  const single = standard === 'ERC-721';
  if (address(q.owner)!==owner || address(q.collection)!==to || nftNumber(q.id)!==id)
    throw Error('NFT changed');
  const call = {to,value:0n};
  if (q.action === 'revoke' && authorized && operator && operator === address(q.operator ?? ''))
    return {...call,data:encodeFunctionData({abi,functionName:'setApprovalForAll',args:[operator,false]})};
  if (q.action === 'clear' && single && balance === 1n && approved !== zeroAddress)
    return {...call,data:encodeFunctionData({abi,functionName:'approve',args:[zeroAddress,id]})};
  if (q.action !== 'transfer') throw Error('Permission is absent or unsupported');
  const dest = address(q.recipient ?? ''), quantity = nftNumber(q.quantity ?? '');
  if (dest === owner || dest === to || !quantity || quantity > balance || (single && quantity !== 1n))
    throw Error('Invalid NFT recipient or quantity');
  return {...call,data: single ? encodeFunctionData({abi,functionName:'safeTransferFrom',args:[owner,dest,id]})
    : encodeFunctionData({abi,functionName:'safeTransferFrom',args:[owner,dest,id,quantity,'0x']})};
}

export function nftMovements(logs:Log[]) {
  return parseEventLogs({abi,logs,strict:true}).flatMap(log=>{
    if (log.eventName === 'Approval' || log.eventName === 'ApprovalForAll') return [];
    const base = {collection:getAddress(log.address),from:getAddress(log.args.from),to:getAddress(log.args.to),
      hash:log.transactionHash,block:log.blockNumber,index:log.logIndex};
    if (log.eventName === 'TransferBatch') {
      const {ids,values}=log.args;
      if (ids.length !== values.length || ids.length > 256) throw Error('Invalid or oversized batch');
      return ids.map((id,i)=>({...base,id,quantity:values[i]!,standard:'ERC-1155'}));
    }
    return [{...base,id:log.args.id,quantity:log.eventName === 'Transfer' ? 1n : log.args.value,
      standard:log.eventName === 'Transfer' ? 'ERC-721' : 'ERC-1155'}];
  });
}

export async function recentNfts(client:PublicClient, owner:Address, collection?:Address) {
  const end = await client.getBlockNumber({cacheTime:0});
  const range = {fromBlock:end>499n ? end-499n : 0n,toBlock:end,strict:true,
    ...(collection ? {address:address(collection)} : {})};
  const logs = await Promise.all(abi.filter(e=>e.type==='event' &&
    (e.name==='Transfer' || e.name==='TransferSingle' || e.name==='TransferBatch')).flatMap(event=>
    (collection ? [{from:address(owner)},{to:address(owner)}] : [{to:address(owner)}])
      .map(args=>client.getLogs({...range,event,args}))));
  const unique = new Map(logs.flat().filter(l=>!l.removed).map(l=>[l.transactionHash+':'+l.logIndex,l]));
  return nftMovements([...unique.values()]).filter(m=>m.from===address(owner)||m.to===address(owner))
    .sort((a,b)=>Number(b.block!-a.block!) || b.index!-a.index!);
}

export async function verifyNftReceipt(client:PublicClient, hash:Hex, before:NftInfo, req:NftRequest) {
  const receipt = await client.getTransactionReceipt({hash});
  if (receipt.transactionHash !== hash || receipt.status !== 'success') throw Error('NFT transaction failed');
  const logs = receipt.logs.filter(l=>getAddress(l.address)===before.collection);
  const events = parseEventLogs({abi,logs,strict:true});
  const after = await inspectNft(client,req);
  const {owner,id,operator,standard}=before;
  if (after.standard!==standard) throw Error('Collection changed');
  const moves = nftMovements(logs);
  if (events.some(e=>(e.eventName==='ApprovalForAll' && e.args.approved) ||
      (e.eventName==='Approval' && e.args.approved!==zeroAddress))) throw Error('Unexpected approval event');
  if (req.action === 'transfer') {
    const amount = nftNumber(req.quantity!);
    const m = moves[0];
    if (moves.length===1 && m && m.standard===standard && m.from===owner && m.to===address(req.recipient!) &&
        m.id===id && m.quantity===amount && after.balance===before.balance-amount) {
      const receiver=await inspectNft(client,{...req,owner:m.to,operator:''});
      if (receiver.standard===standard && receiver.balance>=amount) return after;
    }
  } else if (!moves.length && events.some(e=>req.action==='clear'
    ? e.eventName==='Approval' && e.args.id===id && getAddress(e.args.owner)===owner &&
      e.args.approved===zeroAddress && after.approved===zeroAddress
    : e.eventName==='ApprovalForAll' && getAddress(e.args.owner)===owner &&
      getAddress(e.args.operator)===operator && !e.args.approved && !after.authorized)) return after;
  throw Error('Receipt or current NFT state does not match the review');
}
