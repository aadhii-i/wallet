// Isolated IndexedDB and origin. No account, RPC, or persisted browser profile.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { chromium } from '@playwright/test';

const modules = new Map(await Promise.all(['idb','vault-client','vault-storage'].map(async name => {
  const source = await readFile(new URL('../src/lib/' + name + '.ts', import.meta.url), 'utf8');
  return ['/' + name, ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
  }}).outputText];
})));
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const origin = 'http://localhost:18764';
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/') return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
    const body = modules.get(url.pathname);
    return body ? route.fulfill({contentType:'text/javascript',body}) : route.abort();
  });
  const open = async () => {
    const page = await context.newPage();
    await page.goto(origin);
    await page.evaluate(async () => {
      for (const path of ['/idb','/vault-storage','/vault-client'])
        Object.assign(window, await import(path));
      window.Worker = class {
        postMessage({id}) { window.reply = () => this.onmessage({data:{id,ok:true,result:'late'}}); }
        terminate() { window.stopped = true; }
      };
    });
    return page;
  };
  const [a,b] = await Promise.all([open(),open()]);
  assert.deepEqual(await a.evaluate(async () => {
    const db = openKv('target'), old = openKv('legacy'), key = 'qdShareStore';
    const fixture = {v:1,shares:{},recipientKeys:{},check:'old',kdf:{}};
    await old.set(key,fixture);
    await db.set('vault','old');
    const failed = promise => promise.then(() => false, () => true);
    const results = [await failed(consolidateShares(db,{...old,update:async()=>{throw Error('crash');}}))];
    results.push((await old.get(key)).check, (await db.get(key)).check);
    await db.set(key,{...fixture,check:'different'});
    results.push(await failed(consolidateShares(db,old)));
    await db.set(key,fixture);
    await consolidateShares(openKv('target'),old);
    const entries = [['vault','new'],[key,{...fixture,check:'new'}]];
    const snapshot = async () => {
      const reopened = openKv('target');
      results.push(await reopened.get('vault'), (await reopened.get(key)).check);
    };
    const put = IDBObjectStore.prototype.put;
    for (const sync of [true,false]) {
      IDBObjectStore.prototype.put = function(value,k) {
        if (k === key && sync) throw new DOMException('quota','QuotaExceededError');
        const req = put.call(this,value,k);
        if (k === key) req.onsuccess = () => this.transaction.abort();
        return req;
      };
      try { results.push(await failed(db.atomicSet(entries))); }
      finally { IDBObjectStore.prototype.put = put; }
      await snapshot();
    }
    await db.atomicSet(entries);
    await snapshot();
    return results;
  }), [true,'old','old',true,true,'old','old',true,'old','old','new','new']);
  await b.evaluate(() => { window.pending = vault.call('status').catch(e=>e.code); });
  await a.evaluate(() => vault.call('lock'));
  await b.waitForFunction(() => window.stopped, null, {timeout:3000});
  assert.equal(await b.evaluate(() => { window.reply(); return window.pending; }), 'LOCKED');
  await b.evaluate(() => {
    window.stopped = false;
    window.pending = vault.call('status').catch(e=>e.code);
  });
  assert.equal(await a.evaluate(async () => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw new DOMException('quota','QuotaExceededError'); };
    try { return await vault.call('lock').catch(e=>e.code); }
    finally { Storage.prototype.setItem = write; }
  }), 'STORAGE_ERROR');
  await b.waitForFunction(() => window.stopped, null, {timeout:3000});
  assert.equal(await b.evaluate(() => window.pending), 'LOCKED');
  await b.clock.install();
  await b.evaluate(() => {
    window.stopped = false;
    window.pending = vault.call('status').catch(e=>e.code);
  });
  await b.clock.fastForward(120001);
  assert.deepEqual(await b.evaluate(async () => [window.stopped,await window.pending]),[true,'WORKER_TIMEOUT']);
  console.log(browser.version(), 'migration, conflict, rollback, cross-tab lock, late response and timeout passed');
} finally {
  await browser.close();
}
