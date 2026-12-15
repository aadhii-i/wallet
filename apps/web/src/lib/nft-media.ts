// No remote URL is assigned to an element. Downloads require a user gesture.
export function gateway(uri:string) {
  const match = /^(?:ipfs:\/\/|https:\/\/ipfs\.io\/ipfs\/)(Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{30,110})((?:\/[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}){0,8})$/.exec(uri);
  if (!match || uri.length > 512) throw Error('Unsupported IPFS address');
  return 'https://ipfs.io/ipfs/' + match[1] + match[2];
}
async function load(uri:string, mime:string, limit:number) {
  const prefix = 'data:' + mime + ';base64,';
  if (uri.startsWith(prefix)) {
    if (uri.length > prefix.length + 4*Math.ceil(limit/3)) throw Error('Oversized data');
    const data = atob(uri.slice(prefix.length));
    if (data.length>limit) throw Error('Oversized data');
    return Uint8Array.from(data,c=>c.charCodeAt(0));
  }
  const res = await fetch(gateway(uri),{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
    signal:AbortSignal.timeout(8000),cache:'no-store'});
  if (!res.ok || res.headers.get('content-type')?.split(';')[0]!==mime || !res.body ||
    Number(res.headers.get('content-length'))>limit) throw Error('Unexpected content');
  const reader=res.body.getReader(), out=new Uint8Array(limit);
  let used=0;
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if (done) return out.slice(0,used);
      if (used+value.length>limit) throw Error('Oversized content');
      out.set(value,used); used+=value.length;
    }
  } finally { await reader.cancel(); }
}

export async function nftPreview(uri:string, id:bigint) {
  const raw = await load(uri,'application/json',65536);
  const obj:unknown = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));
  if (!obj || typeof obj!=='object' || Array.isArray(obj)) throw Error('Invalid metadata');
  const name='name' in obj && typeof obj.name==='string' && /^[a-zA-Z0-9 .,()_#-]{1,80}$/.test(obj.name)
    ? obj.name : 'Unnamed collectible';
  if (!('image' in obj) || typeof obj.image!=='string') return {name};
  const bytes = await load(obj.image.replaceAll('{id}',id.toString(16).padStart(64,'0')),'image/png',1048576);
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.length);
  if (bytes.length<33 || view.getBigUint64(0)!==0x89504e470d0a1a0an || view.getUint32(8)!==13 ||
      view.getUint32(12)!==0x49484452 || !view.getUint32(16) || !view.getUint32(20) ||
      view.getUint32(16)>2048 || view.getUint32(20)>2048) throw Error('Invalid or oversized PNG');
  // Decode one frame and discard ancillary chunks, animation and trailing bytes.
  const image=await createImageBitmap(new Blob([Uint8Array.from(bytes)],{type:'image/png'}));
  try {
    const canvas=document.createElement('canvas');
    canvas.width=image.width; canvas.height=image.height;
    canvas.getContext('2d')!.drawImage(image,0,0);
    return {name,src:canvas.toDataURL('image/png')};
  } finally { image.close(); }
}
