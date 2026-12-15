// One instance per authenticated session. Only transport rows are retained.
// The caller still authenticates each packet and reviews the entire transcript.
type Row = { payload: string };
type Batch = { messages: Row[]; base?: number; cursor?: string };
type Entry = { rows: Row[]; cursor: string; size: number };
const limit = 8 * 1024 * 1024;

export class MessageSync {
  private entries = new Map<string,Entry>();
  private active = new Map<string,Promise<Row[]>>();
  private size = 0;

  async read<T extends Row>(path: string, fetch: (url:string)=>Promise<Batch>,
    eligible: (message:T)=>boolean): Promise<T[]> {
    let task = this.active.get(path);
    if (!task) {
      task = this.load(path, fetch, eligible).finally(()=>this.active.delete(path));
      this.active.set(path,task);
    }
    // Both wire formats contain only scalar fields. Never expose mutable rows.
    return (await task).map(row=>({...row} as T));
  }

  private async load<T extends Row>(path: string, fetch:(url:string)=>Promise<Batch>,
    eligible:(message:T)=>boolean) {
    const prior = this.entries.get(path);
    const query = path + (path.includes('?') ? '&' : '?') + 'sync=1' +
      (prior ? '&cursor=' + prior.cursor : '');
    const {messages,base,cursor} = await fetch(query);
    if (!Array.isArray(messages) || messages.some(row=>typeof row?.payload!=='string'))
      throw Error('Invalid relay response');
    if (base===undefined && cursor===undefined) return messages; // pre-sync server
    if (base!==0 && (!prior || base!==prior.rows.length)) throw Error('Invalid relay prefix');
    const rows = base===0 ? messages : prior!.rows.concat(messages);
    if (typeof cursor!=='string' || !/^[0-9]+\.[a-f0-9]{64}$/.test(cursor) ||
        cursor.split('.')[0]!==String(rows.length)) throw Error('Invalid relay cursor');
    if (prior && this.entries.delete(path)) this.size-=prior.size;
    const size=rows.reduce((sum,row)=>sum+row.payload.length+512,0);
    if (size<=limit && rows.every(row=>eligible(row as T))) {
      this.entries.set(path,{rows,cursor,size});
      this.size+=size;
      while (this.size>limit || this.entries.size>32) {
        const oldest=this.entries.keys().next().value!;
        this.size-=this.entries.get(oldest)!.size;
        this.entries.delete(oldest);
      }
    }
    return rows;
  }
}
