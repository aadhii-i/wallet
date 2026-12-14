import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from '@playwright/test';
import ts from 'typescript';
const source=await readFile(new URL('../src/lib/nft-media.ts',import.meta.url),'utf8');
const js=ts.transpileModule(source,{compilerOptions:{
  target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,
}}).outputText;
const browser=await chromium.launch();
try {
  const page=await browser.newPage();
  const requests=[];
  await page.route('**/*',route=>{requests.push(route.request().url());return route.abort();});
  const result=await page.evaluate(async code=>{
    const {nftPreview}=await import(URL.createObjectURL(new Blob([code],{type:'text/javascript'})));
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=4;
    const raw=canvas.toDataURL('image/png');
    const preview=image=>nftPreview('data:application/json;base64,'+btoa(JSON.stringify({
      image,name:'<img src=x onerror=alert(1)>',animation_url:'https://invalid.example/',
    })),1n);
    const item=await preview(raw);
    const img=new Image();
    img.src=item.src;
    await img.decode();
    const rejected=await Promise.all(['javascript:alert(1)','data:image/svg+xml;base64,PHN2Zz4=',
      'data:image/png;base64,'+btoa('<html></html>'),'http://localhost/'].map(uri=>preview(uri).then(()=>false,()=>true)));
    return [img.width,img.height,item.name,...rejected];
  },js);
  assert.deepEqual(result,[4,4,'Unnamed collectible',true,true,true,true]);
  assert.deepEqual(requests,[]);
  console.log(browser.version(),'PNG re-encode and 4 hostile sources passed. Zero network requests.');
} finally { await browser.close(); }
