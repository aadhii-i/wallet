import { afterEach, expect, it, vi } from 'vitest';
import { TransactionId, AccountId, Transaction, Client, type TransactionResponse } from '@hashgraph/sdk';
import { submitHts } from './hts-submit';
import { vault } from './vault-client';
vi.mock('./vault-client', () => ({ vault: { call: vi.fn() } }));
import { ConfirmationRegistry, generateMnemonic, HDKeyring } from '@qd/wallet-core';
import { signedHtsMatches } from '@qd/hedera';
import { signIndividualHts } from './hts-worker';
import { htsBytes, validateHts, type HtsIntent } from '@qd/hedera';
import { authorizeHts, estimateHts, hasSlot, holding, prepareHts, nftRow } from './hts-policy';
import { tokenHistory, verifyRecord, mirrorId } from './hts-records';

function intent(): HtsIntent {
  const from = '0.0.11846347';
  return { kind: 'hedera-hts', network: 'testnet', from, token: '0.0.11846917', symbol: 'CAU6743',
    decimals: 2, recipient: '0.0.98', automatic: false, amount: '1', maxFee: '10000000',
    transactionId: TransactionId.generate(AccountId.fromString(from)).toString() };
}
it('rebuilds an exact HTS body', () => {
  const p = intent();
  validateHts({ ...p, estimate: '1', transactionBytes: htsBytes(p) });
});
it.runIf(process.env.HTS_READ_TEST === '1')('estimates unsigned fees on Testnet Mirror only', async () => {
  const estimate = await estimateHts(intent());
  expect(BigInt(estimate)).toBeGreaterThan(0n);
  console.log('Unsigned Mirror estimate in tinybars', estimate);
}, 16000);

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
function setup() {
  const p = intent();
  const owner = { account: p.from, deleted: false, balance: { balance: 600000000 },
    key: { _type:'ECDSA_SECP256K1', key: 'public' } };
  const dest = { account: p.recipient, deleted:false, receiver_sig_required:false, max_automatic_token_associations:-1 };
  const token = { token_id:p.token, name:'Token', symbol:p.symbol, decimals:'2', deleted:false, type:'FUNGIBLE_COMMON',
    custom_fees:{fixed_fees:[] as unknown[],fractional_fees:[]}, fee_schedule_key:null as unknown,
    kyc_key:null, freeze_key:null, freeze_default:false, pause_status:'UNPAUSED' };
  const row = { token_id:p.token, decimals:2, balance:1001, kyc_status:'NOT_APPLICABLE', freeze_status:'NOT_APPLICABLE' };
  const source = [row];
  const receiver = [{ ...row }];
  const fees = { total:10001 };
  vi.stubGlobal('fetch', vi.fn(async (url: string, options: RequestInit) => {
    expect(url.startsWith('https://testnet.mirrornode.hedera.com/api/v1/')).toBe(true);
    if (url.includes('/network/fees?mode=STATE')) {
      expect(options.method).toBe('POST');
      return Response.json(fees);
    }
    if (url.endsWith('/exchangerate')) return Response.json({current_rate:{expiration_time:2100000000, cent_equivalent:3, hbar_equivalent:1}});
    if (url.endsWith('/tokens/' + p.token)) return Response.json(token);
    if (url.endsWith('/nfts/9')) return Response.json({account_id:p.from,token_id:p.token,serial_number:9,deleted:false});
    if (url.includes('/tokens?token.id=' + p.token)) return Response.json({
      tokens:url.includes('/' + p.from + '/') ? source : receiver, links:{next:null},
    });
    if (url.endsWith('/' + p.from)) return Response.json(owner);
    if (url.endsWith('/' + p.recipient)) return Response.json(dest);
    throw Error('Unexpected endpoint');
  }));
  return { p, owner, dest, token, row, source, receiver, fees,
    transfer: (input = '10.01') => prepareHts(p.from, 'public', p.token, p.recipient, input, 2) };
}
it('checks the worker snapshot, fee rounding and exact amounts', async () => {
  const f = setup();
  const p = await f.transfer();
  expect(p.amount).toBe('1001');
  expect(p.estimate).toBe('3334');
  await authorizeHts(p, 'public');
  await expect(authorizeHts(p, 'different')).rejects.toThrow(/key/);
  f.fees.total *= 2;
  await expect(authorizeHts(p, 'public')).rejects.toThrow(/changed/);
  f.fees.total = 0;
  await expect(f.transfer()).rejects.toThrow(/Fee/);
});
it('binds association to the sender and rejects re-association', async () => {
  const { p, source } = setup();
  const associate = () => prepareHts(p.from, 'public', p.token, null, '', 2);
  await expect(associate()).rejects.toThrow(/unassociated/);
  source.length = 0;
  const review = await associate();
  expect(review.amount).toBe('0');
  await authorizeHts(review, 'public');
});
it('checks automatic capacity, rejects partial pages and binds fee cap', async () => {
  const f = setup();
  f.receiver.length = 0;
  expect(await f.transfer()).toMatchObject({automatic:true, maxFee:'500000000'});
  f.dest.max_automatic_token_associations = 0;
  await expect(f.transfer()).rejects.toThrow(/capacity/);
  const page = { tokens:[{automatic_association:true}], links:{next:null} };
  expect(hasSlot(1, page)).toBe(false);
  expect(hasSlot(2, page)).toBe(true);
  expect(hasSlot(2, { ...page, links:{next:'/more'} })).toBe(false);
});
it.each(['10.02','0','-1','1,5','1.111','1e1'])('refuses invalid or unaffordable %s', async value => {
  await expect(setup().transfer(value)).rejects.toThrow();
});
it.each(['kyc','freeze','paused','deleted','fee','mutable','unknown','nft','receiver','hbar','wrong token','unsafe balance'])(
  'blocks %s', async problem => {
    const f = setup();
    switch (problem) {
      case 'kyc': f.receiver[0]!.kyc_status = 'REVOKED'; break;
      case 'freeze': f.row.freeze_status = 'FROZEN'; break;
      case 'paused': f.token.pause_status = 'PAUSED'; break;
      case 'deleted': f.token.deleted = true; break;
      case 'fee': f.token.custom_fees.fixed_fees.push({}); break;
      case 'mutable': f.token.fee_schedule_key = {}; break;
      case 'unknown': Reflect.deleteProperty(f.token, 'custom_fees'); break;
      case 'nft': f.token.type = 'NON_FUNGIBLE_UNIQUE'; break;
      case 'receiver': f.dest.receiver_sig_required = true; break;
      case 'hbar': f.owner.balance.balance = 1; break;
      case 'wrong token': f.token.token_id = '0.0.99'; break;
      case 'unsafe balance': f.row.balance = 2 ** 64; break;
    }
    await expect(f.transfer()).rejects.toThrow();
  });
it('verifies signed hash, receipt, exact debit and credit, and charged fee', () => {
  const p = { ...intent(), hash:'hash', receipt:'SUCCESS' };
  const row = { transaction_id:mirrorId(p.transactionId), transaction_hash:p.hash, name:'CRYPTOTRANSFER', nonce:0,
    scheduled:false, result:'SUCCESS', charged_tx_fee:12, consensus_timestamp:'1.0',
    transfers:[{account:p.from, amount:-12, is_approval:false}],
    token_transfers:[{token_id:p.token,account:p.from,amount:-1,is_approval:false},
      {token_id:p.token,account:p.recipient!,amount:1,is_approval:false}] };
  expect(verifyRecord(p,[row]).fee).toBe(12n);
  for (const change of [{transaction_hash:'other'}, {result:'FAIL_INVALID'}, {charged_tx_fee:13},
    {token_transfers:row.token_transfers.slice(1)}, {transfers:[...row.transfers,...row.transfers]}])
    expect(() => verifyRecord(p,[{...row,...change}])).toThrow();
});
it.runIf(process.env.HTS_READ_TEST === '1')('reads public metadata, relationship and token history', async () => {
  const p = intent();
  const asset = await holding('testnet', p.from, p.token);
  expect(asset.decimals).toBe(2);
  expect(asset.relationship).not.toBeNull();
  const rows = await tokenHistory('testnet', p.from, p.token);
  console.log('Mirror relationship and matching movements', asset.relationship?.balance.toString(), rows.items.length);
}, 30000);

it('uses the HD worker callback, rejects replay and aborts if locked during preflight', async () => {
  const { owner, p } = setup();
  const keyring = await HDKeyring.fromMnemonic(generateMnemonic());
  try {
    const confirmations = new ConfirmationRegistry();
    const unlocked = () => ({ keyring, confirmations });
    owner.key.key = keyring.hederaPublicKey(0);
    const review = await prepareHts(p.from, owner.key.key, p.token, p.recipient, '1', 2);
    const ticket = confirmations.issue(review);
    const result = await signIndividualHts(unlocked, review, ticket, 0);
    expect(signedHtsMatches(review, Buffer.from(result.signedBytes, 'base64'), owner.key.key)).toBe(true);
    await expect(signIndividualHts(unlocked, review, ticket, 0)).rejects.toThrow();
    const pending = signIndividualHts(unlocked, review, confirmations.issue(review), 0);
    keyring.lock();
    await expect(pending).rejects.toThrow(/locked/i);
  } finally { keyring.lock(); }
});
it('reconciles a chargeable failure without ever reporting a transfer', () => {
  const p = { ...intent(), hash:'hash', receipt:'TOKEN_IS_PAUSED' };
  const row = { transaction_id:mirrorId(p.transactionId), transaction_hash:p.hash, name:'CRYPTOTRANSFER',
    nonce:0, scheduled:false, result:p.receipt, charged_tx_fee:12, consensus_timestamp:'1.0',
    transfers:[{account:p.from, amount:-12, is_approval:false}], token_transfers:[] };
  expect(verifyRecord(p,[row])).toEqual({fee:12n,status:p.receipt});
});

it.each([true, false])('offline SDK submission boundary, association=%s', async associate => {
  const f = setup();
  if (associate) f.source.length = 0;
  const keyring = await HDKeyring.fromMnemonic(generateMnemonic());
  const confirmations = new ConfirmationRegistry();
  const close = vi.fn();
  // No real client or transport. All values below are regression fixtures.
  vi.spyOn(Client, 'forTestnet').mockReturnValue({ close } as unknown as Client);
  const persisted: string[] = [];
  const execute = vi.spyOn(Transaction.prototype, 'execute').mockImplementation(async function(this: Transaction) {
    expect(persisted).toEqual(['pending']);
    const query = { setValidateStatus: () => query, execute: async () => ({status:'SUCCESS'}) };
    return {transactionId: this.transactionId, transactionHash: await this.getTransactionHash(),
      getReceiptQuery: () => query} as unknown as TransactionResponse;
  });
  try {
    const pub = keyring.hederaPublicKey(0);
    f.owner.key.key = pub;
    const payload = await prepareHts(f.p.from, pub, f.p.token, associate ? null : f.p.recipient, '1', 2);
    const ticket = confirmations.issue(payload);
    vi.mocked(vault.call).mockResolvedValueOnce(ticket)
      .mockResolvedValueOnce(await signIndividualHts(() => ({keyring,confirmations}), payload, ticket, 0))
      .mockResolvedValueOnce({publicKey:pub});
    await submitHts(payload, 0, () => undefined, record => persisted.push(record.receipt ?? 'pending'));
    expect(execute).toHaveBeenCalledOnce();
    expect(persisted).toEqual(['pending','SUCCESS']);
    expect(close).toHaveBeenCalledOnce();
  } finally { keyring.lock(); }
});

it.runIf(process.env.HTS_READ_TEST === '1')('estimates an unsigned association through Mirror only', async () => {
  const from = '0.0.98';
  const estimate = await estimateHts({ ...intent(), recipient:null, amount:'0', from, maxFee:'500000000',
    transactionId:TransactionId.generate(AccountId.fromString(from)).toString() });
  expect(BigInt(estimate)).toBeGreaterThan(0n);
  console.log('Unsigned association estimate in tinybars', estimate);
}, 16000);
it('checks association receipts against the signed hash and excludes unrelated movements', () => {
  const p = { ...intent(), recipient:null, amount:'0', hash:'signed', receipt:'SUCCESS' };
  const row = { transaction_id:mirrorId(p.transactionId), transaction_hash:p.hash, name:'TOKENASSOCIATE',
    nonce:0, scheduled:false, result:p.receipt, charged_tx_fee:12, consensus_timestamp:'1.0',
    transfers:[{account:p.from, amount:-12, is_approval:false}], token_transfers:[] };
  expect(verifyRecord(p,[row]).status).toBe('SUCCESS');
  expect(() => verifyRecord(p,[{...row,token_transfers:[{
    account:p.from, token_id:p.token, amount:-1, is_approval:false,
  }]}])).toThrow();
});
it('preserves exact JSON int64 history, filtering other accounts and tokens', async () => {
  const p = intent();
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({transactions:[{
    result:'SUCCESS', transaction_id:mirrorId(p.transactionId), consensus_timestamp:'1.0',
    token_transfers:[{account:p.from,token_id:p.token,amount:'large'},
      {account:p.recipient,token_id:p.token,amount:4}, {account:p.from,token_id:'0.0.999',amount:5}],
  }]}).replace('"large"', '-9007199254740993'))));
  const history = await tokenHistory('testnet',p.from,p.token);
  expect(history.items[0]?.amount).toBe(-9007199254740993n);
});

it('pages history using only the validated consensus timestamp on the selected ledger', async () => {
  const p = intent();
  const fetch = vi.fn(async (_url: string) => Response.json({transactions:[
    { consensus_timestamp:'1797131583.858653290', token_transfers:[], result:'SUCCESS' },
  ], links:{next:'https://invalid.example/'}}));
  vi.stubGlobal('fetch',fetch);
  const first = await tokenHistory('testnet',p.from,p.token);
  expect(first.next).toBe('1797131583.858653290');
  await expect(tokenHistory('testnet',p.from,p.token,first.next)).rejects.toThrow(/advance/);
  expect(fetch.mock.calls[1]![0]).toContain('&timestamp=lt:1797131583.858653290');
  await expect(tokenHistory('testnet',p.from,p.token,'../bad')).rejects.toThrow(/cursor/);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('checks NFT ownership and immutable zero royalties before signing', async () => {
  const {p,token,row,receiver} = setup();
  const item={account_id:p.from,token_id:p.token,serial_number:9,deleted:false};
  expect(()=>nftRow(item,p.recipient!)).toThrow();
  expect(()=>nftRow({...item,deleted:true},p.from)).toThrow();
  expect(()=>nftRow({...item,serial_number:Number.MAX_SAFE_INTEGER+1},p.from)).toThrow();
  Object.assign(token,{type:'NON_FUNGIBLE_UNIQUE',decimals:'0'});
  row.decimals = receiver[0]!.decimals = 0;
  const prepare = () => prepareHts(p.from,'public',p.token,p.recipient,'9',0,true);
  await expect(prepare()).rejects.toThrow();
  Object.assign(token.custom_fees,{royalty_fees:[]});
  Reflect.deleteProperty(token.custom_fees,'fractional_fees');
  const request = await prepare();
  await authorizeHts(request,'public');
  receiver[0]!.freeze_status='FROZEN';
  await expect(authorizeHts(request,'public')).rejects.toThrow();
  receiver[0]!.freeze_status='NOT_APPLICABLE';
  receiver[0]!.kyc_status='REVOKED';
  await expect(authorizeHts(request,'public')).rejects.toThrow();
  receiver[0]!.kyc_status='NOT_APPLICABLE';
  token.pause_status='PAUSED';
  await expect(authorizeHts(request,'public')).rejects.toThrow();
  token.pause_status='UNPAUSED';
  expect(() => validateHts({...request,nftSerial:'10'})).toThrow();
  Object.assign(token.custom_fees,{royalty_fees:[{fallback_fee:{amount:1}}]});
  await expect(authorizeHts(request,'public')).rejects.toThrow();
  const transfer = {token_id:p.token,serial_number:9,is_approval:false,sender_account_id:p.from,receiver_account_id:p.recipient!};
  const record = {transaction_id:mirrorId(request.transactionId),transaction_hash:'hash',nonce:0,scheduled:false,
    consensus_timestamp:'1',name:'CRYPTOTRANSFER',result:'SUCCESS',charged_tx_fee:2,token_transfers:[],
    transfers:[{account:p.from,amount:-2,is_approval:false}],nft_transfers:[transfer]};
  expect(verifyRecord({...request,hash:'hash'},[record]).status).toBe('SUCCESS');
  transfer.serial_number++;
  expect(() => verifyRecord({...request,hash:'hash'},[record])).toThrow();
});
