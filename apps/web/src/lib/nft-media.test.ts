import { expect, it, vi, afterEach } from 'vitest';
import { gateway, nftPreview } from './nft-media';

const cid='b'+'a'.repeat(58);
const json=(value:unknown)=>'data:application/json;base64,'+btoa(JSON.stringify(value));
afterEach(()=>vi.unstubAllGlobals());
it('never follows arbitrary URLs, scripts, HTML, SVG or traversal paths',async()=>{
  const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
  for(const uri of ['javascript:alert(1)','data:text/html;base64,AA==','https://127.0.0.1/',
    'https://ipfs.io@evil.example/ipfs/'+cid,'ipfs://'+cid+'/../x','ipfs://'+cid+'/%2e%2e',
    'data:image/svg+xml;base64,PHN2Zz4=']) {
    await expect(nftPreview(json({image:uri}),1n)).rejects.toThrow();
  }
  expect(fetch).not.toHaveBeenCalled();
  expect((await nftPreview(json({name:'<script>alert(1)</script>'}),1n)).name).toBe('Unnamed collectible');
  await expect(nftPreview(json({name:'x'.repeat(66000)}),1n)).rejects.toThrow();
});
it('pins the gateway, refuses redirects and drops credentials and referrers',async()=>{
  const request=vi.fn(async()=>Response.json({name:'Item 1'}));vi.stubGlobal('fetch',request);
  expect((await nftPreview('ipfs://'+cid,1n)).name).toBe('Item 1');
  expect(request).toHaveBeenCalledWith(gateway('ipfs://'+cid),expect.objectContaining({
    credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'}));
});
