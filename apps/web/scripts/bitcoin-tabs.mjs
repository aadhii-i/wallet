// Isolated origin and browser context. No wallet, RPC, or persistent profile.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { chromium } from '@playwright/test';

const modules = await Promise.all(['idb', 'bitcoin-ledger', 'bitcoin-lock'].map(async name => {
  const source = await readFile(new URL('../src/lib/' + name + '.ts', import.meta.url), 'utf8');
  return ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
  }}).outputText;
}));
const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.route('**/*', route => route.request().url() === 'http://localhost:18763/'
    ? route.fulfill({ status:200, contentType:'text/html', body:'<!doctype html><title>Bitcoin isolation</title>' })
    : route.abort());
  const open = async () => {
    const page = await context.newPage();
    await page.goto('http://localhost:18763/');
    await page.evaluate(async scripts => {
      for (const source of scripts) Object.assign(window, await import(URL.createObjectURL(
        new Blob([source], {type:'text/javascript'}))));
      window.db = window.openKv('tab-regression');
    }, modules);
    return page;
  };
  const [a,b] = await Promise.all([open(),open()]);
  const reserve = (page, id) => page.evaluate(id => window.db.update('account', previous => {
    const state = window.reserveBitcoin(previous, id, ['coin:0'], 0);
    state.signed[id] = { txid:id, raw:'fixture', createdAt:1 };
    return state;
  }), id);
  const race = await Promise.allSettled([reserve(a,'first'),reserve(b,'second')]);
  assert.equal(race.filter(r => r.status === 'fulfilled').length, 1);
  assert.match(String(race.find(r => r.status === 'rejected').reason), /reserved/);
  const hold = a.evaluate(() => window.withBitcoinSubmission('btc-testnet4','0xAB',
    () => new Promise(resolve => { window.release = resolve; })));
  await a.waitForFunction(() => !!window.release);
  await assert.rejects(b.evaluate(() => window.withBitcoinSubmission('btc-testnet4','ab',async () => 1)), /Another tab/);
  assert.equal(await b.evaluate(() => window.withBitcoinSubmission('btc-mainnet','ab',async () => 2)), 2);
  await a.evaluate(() => window.release());
  await hold;
  await Promise.all([a.close(), b.close()]);
  const reopened = await open();
  const restored = await reopened.evaluate(() => window.db.get('account'));
  assert.equal(restored.next,1);
  assert.deepEqual(Object.keys(restored.signed),[restored.reservations['coin:0']]);
  assert.equal(await reopened.evaluate(() => window.withBitcoinSubmission('btc-testnet4','ab',async () => 3)),3);
  console.log('PASS Chromium',browser.version(),'one atomic reservation, interrupted submission recovery and scoped locks');
} finally { await browser.close(); }
