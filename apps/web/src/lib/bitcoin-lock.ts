export function withBitcoinSubmission<T>(network: string, hash: string, submit: () => Promise<T>) {
  if (!navigator.locks) throw Error('Cross-tab payment lock unavailable');
  const key = 'chamelo:btc:' + network + ':' + hash.replace(/^0x/i, '').toLowerCase();
  return navigator.locks.request(key, { ifAvailable: true }, async lock => {
    if (!lock) throw Error('Another tab is submitting this payment');
    return submit();
  });
}
