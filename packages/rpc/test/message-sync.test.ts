import { expect, it, vi } from 'vitest';
import { MessageSync } from '../src/message-sync';

const batch=(base:number,...values:string[])=>({
  base,cursor:(base+values.length)+'.'+'a'.repeat(64),
  messages:values.map(payload=>({payload})),
});
it('coalesces simultaneous reads and preserves full isolated transcripts for verification',async()=>{
  const sync=new MessageSync();
  const get=vi.fn().mockResolvedValueOnce(batch(0,'a')).mockResolvedValueOnce(batch(1,'b'))
    .mockResolvedValueOnce(batch(2)).mockResolvedValueOnce(batch(0,'reset'));
  const read=()=>sync.read('/room?session=1',get,()=>true);
  const [a,b]=await Promise.all([read(),read()]);
  expect(get).toHaveBeenCalledTimes(1);
  a[0]!.payload='mutated';
  expect(b[0]!.payload).toBe('a');
  expect(await read()).toEqual([{payload:'a'},{payload:'b'}]);
  expect(get.mock.calls[1]![0]).toContain('&cursor=1.');
  expect(await read()).toEqual([{payload:'a'},{payload:'b'}]);
  expect(await read()).toEqual([{payload:'reset'}]);
});
it('never returns stale data on authorization failure, malformed deltas or cross-room requests',async()=>{
  const sync=new MessageSync();
  const get=vi.fn().mockResolvedValueOnce(batch(0,'a')).mockRejectedValueOnce(Error('revoked'))
    .mockResolvedValueOnce(batch(3)).mockResolvedValueOnce(batch(1,'wrong'));
  await sync.read('/one',get,()=>true);
  await expect(sync.read('/one',get,()=>true)).rejects.toThrow('revoked');
  await expect(sync.read('/one',get,()=>true)).rejects.toThrow('prefix');
  await expect(sync.read('/two',get,()=>true)).rejects.toThrow('prefix');
  expect(get.mock.calls[3]![0]).not.toContain('cursor=');
});
it('does not retain excluded records or assume legacy servers support deltas',async()=>{
  const sync=new MessageSync();
  const get=vi.fn().mockResolvedValueOnce(batch(0,'legacy')).mockResolvedValue({messages:[{payload:'full'}]});
  await sync.read('/one',get,()=>false);
  for(let i=0;i<2;i++) expect(await sync.read('/one',get,()=>true)).toEqual([{payload:'full'}]);
  expect(get.mock.calls.every(([url])=>!url.includes('cursor='))).toBe(true);
});
