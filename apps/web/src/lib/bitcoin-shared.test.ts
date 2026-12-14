import {expect,it,vi} from 'vitest';
import {scanSharedBranch} from './bitcoin-shared';
vi.mock('./bitcoin-api',()=>({}));
vi.mock('./api',()=>({}));
vi.mock('./vault-client',()=>({}));

it('recovers legacy address zero, participant lanes and deposits on the gap boundary', async()=>{
  const used=new Set(['0','19','39']);
  const hits=await scanSharedBranch(0,1,String,async address=>used.has(address));
  expect(hits.highest).toBe(39);
  expect(hits.paths.map(p=>p.index)).toEqual([0,19,39]);
  expect(hits.paths.every(p=>p.branch===0)).toBe(true);
});
it('scans through saved cursors and never substitutes empty results on network failure',async()=>{
  const change=await scanSharedBranch(1,42,String,async address=>address==='41');
  expect(change.paths).toEqual([{branch:1,index:41,address:'41'}]);
  await expect(scanSharedBranch(0,1,String,async()=>{throw Error('offline');})).rejects.toThrow(/offline/);
  await expect(scanSharedBranch(0,10001,String,async()=>false)).rejects.toThrow();
});
