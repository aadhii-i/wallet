import { expect, it } from 'vitest';
import { toHex } from 'viem';
import { parsePayment, parseRequest } from './dapp';

const from = '0x1111111111111111111111111111111111111111';
const to = '0x2222222222222222222222222222222222222222';
const tx = { from, to, value: '0x10', chainId: '0xaa36a7' };

it('binds URI and JSON requests to the same Sepolia amount', () => {
  expect(parsePayment('ethereum:' + to + '@11155111?value=16', from))
    .toEqual(parseRequest('eth_sendTransaction', [tx], from));
  expect(() => parsePayment('ethereum:' + to + '@1?value=16', from)).toThrow();
});

it('rejects account substitution, calldata, malformed amounts and other networks', () => {
  for (const change of [{ from: to }, { to: from }, { to: 'bad' }, { value: '0x0' },
    { chainId: '0x1' }, { data: '0xdeadbeef' }, { gas: '0x1' }, { value: '0x01' }]) {
    expect(() => parseRequest('eth_sendTransaction', [{ ...tx, ...change }], from)).toThrow();
  }
});

it('permits readable personal messages and rejects raw signing, hidden text and internal proofs', () => {
  expect(parseRequest('personal_sign', [toHex('Checkout'), from], from)).toMatchObject({ message: 'Checkout' });
  for (const text of ['QDWallet-Address|v1|', 'x\u202ey', 'line\nbreak']) {
    expect(() => parseRequest('personal_sign', [toHex(text), from], from)).toThrow();
  }
  expect(() => parseRequest('eth_sign', [from, toHex('Checkout')], from)).toThrow();
});
