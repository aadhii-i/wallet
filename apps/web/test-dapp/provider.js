const wallet = 'http://localhost:3000';
const pending = new Map();
const listeners = new Map();
let account;
let hash;
let sequence = 0;
function emit(name, data) {
  for (const handler of listeners.get(name) ?? []) handler(data);
}
const provider = {
  on(name, handler) {
    if (!listeners.has(name)) listeners.set(name, new Set());
    listeners.get(name).add(handler);
    return this;
  },
  removeListener(name, handler) {
    listeners.get(name)?.delete(handler);
    return this;
  },
  async request({ method, params = [] }) {
    if (method === 'eth_accounts') return account ? [account] : [];
    if (method === 'eth_chainId') return '0xaa36a7';
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(Object.assign(Error('Timed out'), { code: 4900 }));
      }, 60000);
      pending.set(id, { resolve, reject, timer, method });
      parent.postMessage({ id, method, params }, wallet);
    });
  },
};
window.addEventListener('message', event => {
  if (event.source !== parent || event.origin !== wallet || !event.data) return;
  const { id, error, result, type } = event.data;
  if (type === 'disconnect') {
    account = hash = undefined;
    emit('accountsChanged', []);
    emit('disconnect', Object.assign(Error('Disconnected'), { code: 4900 }));
    return;
  }
  const task = pending.get(id);
  if (!task) return;
  pending.delete(id);
  clearTimeout(task.timer);
  if (error) return task.reject(Object.assign(Error('Declined or invalid'), { code: 4001 }));
  if (task.method === 'eth_requestAccounts') {
    account = result[0];
    emit('connect', { chainId: '0xaa36a7' });
    emit('accountsChanged', result);
  }
  task.resolve(result);
});
const detail = Object.freeze({ provider, info: {
  uuid: crypto.randomUUID(), name: 'Chamelo local', rdns: 'local.chamelo.wallet',
  icon: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
} });
function announce() {
  window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail }));
}
window.addEventListener('eip6963:requestProvider', announce);
announce();

const output = document.querySelector('output');
provider.on('disconnect', () => { output.textContent = 'Disconnected'; });
function button(id, action) {
  document.getElementById(id).onclick = async () => {
    try { output.textContent = JSON.stringify(await action()); }
    catch (error) { output.textContent = error.message; }
  };
}
button('connect', () => provider.request({ method: 'eth_requestAccounts' }));
button('sign', () => {
  const text = 'Sepolia checkout demonstration ' + crypto.randomUUID();
  const hex = Array.from(new TextEncoder().encode(text), b => b.toString(16).padStart(2, '0')).join('');
  return provider.request({ method: 'personal_sign', params: ['0x' + hex, account] });
});
button('pay', async () => {
  const value = BigInt(document.getElementById('amount').value);
  hash = await provider.request({ method: 'eth_sendTransaction', params: [{
    from: account, to: document.getElementById('recipient').value, chainId: '0xaa36a7', value: '0x' + value.toString(16),
  }] });
  return hash;
});
button('receipt', async () => {
  const receipt = await provider.request({ method: 'eth_getTransactionReceipt', params: [hash] });
  return receipt ? { hash, status: receipt.status } : 'Pending';
});
