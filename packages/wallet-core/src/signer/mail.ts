import { getAddress, hashTypedData, isAddress, zeroAddress, type Hex } from 'viem';

const types = {
  Person: [{ name: 'name', type: 'string' }, { name: 'wallet', type: 'address' }],
  Mail: [{ name: 'from', type: 'Person' }, { name: 'to', type: 'Person' }, { name: 'contents', type: 'string' }],
} as const;
const domainFields = [
  { name: 'name', type: 'string' }, { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' },
];

function record(input: unknown, fields: string[]): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).length !== fields.length || fields.some(key => !Object.hasOwn(input, key))) {
    throw Error('Unsupported typed data structure');
  }
  return input as Record<string, unknown>;
}
function text(input: unknown, max = 48) {
  if (typeof input !== 'string' || !/^[ -~]+$/.test(input) || input.trim() !== input || input.length > max)
    throw Error('Invalid typed text');
  return input;
}
function address(input: unknown) {
  if (typeof input !== 'string' || !isAddress(input) || input === zeroAddress) throw Error('Invalid address');
  return getAddress(input);
}
function person(input: unknown) {
  const data = record(input, ['name', 'wallet']);
  return { name: text(data.name), wallet: address(data.wallet) };
}

// The worker independently reconstructs this allowlisted schema. Never accept a caller-supplied digest.
export function reviewMail(json: string, sender: Hex) {
  if (typeof json !== 'string' || json.length > 4096) throw Error('Invalid typed data');
  const data = record(JSON.parse(json), ['types', 'primaryType', 'domain', 'message']);
  const schema = record(data.types, ['EIP712Domain', 'Person', 'Mail']);
  for (const [key, expected] of Object.entries({ ...types, EIP712Domain: domainFields })) {
    const fields = schema[key];
    if (!Array.isArray(fields) || fields.length !== expected.length) throw Error('Unsupported typed data');
    expected.forEach(({ name, type }, i) => {
      const field = record(fields[i], ['name', 'type']);
      if (field.name !== name || field.type !== type) throw Error('Unexpected typed field');
    });
  }
  const d = record(data.domain, ['name', 'version', 'chainId', 'verifyingContract']);
  if (data.primaryType !== 'Mail' || ![11155111, '11155111', '0xaa36a7'].includes(d.chainId as string))
    throw Error('Unsupported type or network');
  const domain = { name: text(d.name), version: text(d.version), chainId: 11155111, verifyingContract: address(d.verifyingContract) };
  const m = record(data.message, ['from', 'to', 'contents']);
  const message = { from: person(m.from), to: person(m.to), contents: text(m.contents, 200) };
  if (message.from.wallet !== getAddress(sender)) throw Error('Wrong signer');
  const digest = hashTypedData({ types, domain, primaryType: 'Mail', message });
  return { domain, message, digest };
}
