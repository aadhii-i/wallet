import { getAddress, hexToBytes, isAddress, zeroAddress, type Hex } from 'viem';

export const chain = 'eip155:11155111';
export const methods = ['personal_sign', 'eth_signTypedData_v4', 'eth_sendTransaction', 'eth_getTransactionReceipt'];
export class RequestError extends Error {
  constructor(readonly code: number, message: string) { super(message); }
}
export const localOrigin = 'http://127.0.0.1:5174';
export const connectionsEnabled = process.env.NODE_ENV === 'development' ||
  process.env.NEXT_PUBLIC_ENABLE_SEPOLIA_CONNECT === 'true';

function invalid(): never {
  throw new RequestError(-32602, 'Invalid or unsupported request');
}

export function payment(to: unknown, value: bigint, address: string) {
  if (typeof to !== 'string' || !isAddress(to) || to === zeroAddress ||
      to.toLowerCase() === address.toLowerCase() || value <= 0n || value >= 1n << 256n) invalid();
  return { kind: 'payment' as const, to: getAddress(to), value };
}

export function parsePayment(uri: string, address: string) {
  const match = /^ethereum:(?:pay-)?(0x[\da-fA-F]{40})@11155111\?value=(\d{1,78})$/.exec(uri);
  if (!match || match[0] !== uri) invalid();
  return payment(match[1], BigInt(match[2]!), address);
}

export function parseRequest(method: string, params: unknown, address: string) {
  if (!Array.isArray(params)) invalid();
  const [input, account] = params;
  const matches = (value: unknown) => typeof value === 'string' && isAddress(value) &&
    value.toLowerCase() === address.toLowerCase();
  if (method === 'eth_signTypedData_v4' && params.length === 2 && matches(input) && typeof account === 'string') {
    return { kind: 'typed' as const, json: account };
  }
  if (method === 'personal_sign' && params.length === 2 && matches(account) &&
      typeof input === 'string' && /^0x(?:[a-fA-F0-9]{2}){1,256}$/.test(input)) {
    const message = new TextDecoder('utf8', { fatal: true, ignoreBOM: true }).decode(hexToBytes(input as Hex));
    // Single-line, human-readable text only. Exclude internal ownership challenges.
    if (!/^[ -~]+$/.test(message) || message.trim() !== message || /chamelo|qd.?wallet/i.test(message)) invalid();
    return { kind: 'message' as const, message, bytes: input as Hex };
  }
  if (params.length !== 1) invalid();
  if (method === 'eth_getTransactionReceipt' && typeof input === 'string' && /^0x[\da-fA-F]{64}$/.test(input)) {
    return { kind: 'receipt' as const, hash: input as Hex };
  }
  if (method !== 'eth_sendTransaction' || !input || typeof input !== 'object' ||
      Object.keys(input).some(key => !['from','to','value','chainId','data'].includes(key)) ||
      !matches(input.from) || (input.chainId !== undefined && !['0xaa36a7', 11155111, '11155111'].includes(input.chainId)) ||
      (input.data !== undefined && input.data !== '0x') ||
      typeof input.value !== 'string' || !/^0x[1-9a-fA-F][\da-fA-F]{0,63}$/.test(input.value)) invalid();
  return payment(input.to, BigInt(input.value), address);
}
