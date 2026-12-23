// Read-only local replica. Firestore remains authoritative; no data is uploaded.
const SCHEMA=1;
const stamp=t=>t&&Number.isInteger(t.seconds)&&Number.isInteger(t.nanoseconds)&&t.nanoseconds>=0&&t.nanoseconds<1e9?{seconds:t.seconds,nanoseconds:t.nanoseconds}:null;
export const compareStamp=(a,b)=>!a?(!b?0:-1):!b?1:(a.seconds-b.seconds||a.nanoseconds-b.nanoseconds);
const maxStamp=(a,b)=>compareStamp(a,b)<0?b:a;
const timestampFields=["inDate","expiryEnd","updatedAt"];
function pack(row){const data={...row};for(const k of timestampFields){if(data[k]!=null)data[k]=stamp(data[k]);}return data}
function unpack(row,makeTimestamp){const data={...row};for(const k of timestampFields){if(data[k]!=null){const t=stamp(data[k]);if(!t)throw Error("Invalid timestamp");data[k]=makeTimestamp(t.seconds,t.nanoseconds)}}return data}
const req=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error||Error("IndexedDB request failed"))});
const done=t=>new Promise((resolve,reject)=>{t.oncomplete=resolve;t.onabort=t.onerror=()=>reject(t.error||Error("IndexedDB transaction failed"))});
const openDB=name=>new Promise((resolve,reject)=>{
 const r=indexedDB.open(name,1);r.onupgradeneeded=()=>{const d=r.result;d.createObjectStore("units",{keyPath:"id"});d.createObjectStore("meta")};
 r.onsuccess=()=>{const d=r.result;d.onversionchange=()=>d.close();resolve(d)};r.onerror=()=>reject(r.error);r.onblocked=()=>reject(Error("Local database blocked"));
});
export class StockCache{
 constructor(name,makeTimestamp){this.name=name;this.makeTimestamp=makeTimestamp;this.db=null;this.rev=null}
 async open(){if(!this.db)this.db=await openDB(this.name);return this.db}
 async load(){
  const d=await this.open(),t=d.transaction(["units","meta"],"readonly"),end=done(t);
  const [meta,rows]=await Promise.all([req(t.objectStore("meta").get("state")),req(t.objectStore("units").getAll()),end]);
  this.rev=meta?.rev??null;
  if(!meta||meta.schema!==SCHEMA||meta.count!==rows.length||!Number.isFinite(meta.savedAt)||(meta.cursor!==null&&!stamp(meta.cursor)))return null;
  const valid=rows.every(r=>r&&typeof r.id==="string"&&r.state==="STOCK"&&typeof r.gtin==="string");if(!valid)return null;
  return {rows:rows.map(r=>unpack(r,this.makeTimestamp)),cursor:meta.cursor,savedAt:meta.savedAt};
 }
 // CAS protects two same-origin tabs: never mix a cursor from one replica with rows from another.
 async save(changes,cursor,count,replace=false){
  const d=await this.open(),t=d.transaction(["units","meta"],"readwrite"),end=done(t),meta=t.objectStore("meta"),units=t.objectStore("units");
  let conflict=false,newRev;
  const r=meta.get("state");
  r.onsuccess=()=>{
   const old=r.result?.rev??null;
   if(old!==this.rev){conflict=true;t.abort();return}
   newRev=globalThis.crypto?.randomUUID?.()||Date.now()+"-"+Math.random();
   if(replace)units.clear();
   for(const [id,row] of changes)if(row)units.put(pack(row));else units.delete(id);
   meta.put({schema:SCHEMA,rev:newRev,cursor:stamp(cursor),count,savedAt:Date.now()},"state");
  };
  try{await end}catch(e){if(conflict)throw Error("다른 창에서 재고를 저장 중");throw e}
  this.rev=newRev;
 }
 close(){if(this.db){this.db.close();this.db=null}}
 async clear(){const d=await this.open(),t=d.transaction(["units","meta"],"readwrite"),end=done(t);t.objectStore("units").clear();t.objectStore("meta").delete("state");await end;this.rev=null;this.close()}
}
// Transport contract: latest() finds server's latest updatedAt before full(),
// full() fetches active STOCK, watch() listens to ALL states since inclusive cursor.
// A server snapshot, not client wall clock, advances the cursor.
export class StockSync{
 constructor({cache,transport,onRows,onStatus,rotationMs=300000}){
  Object.assign(this,{cache,transport,onRows,onStatus,rotationMs});this.rows=new Map();this.cursor=null;this.anchor=null;this.generation=0;this.watchEpoch=0;this.stopWatch=null;this.timer=null;this.storeEnabled=true;this.pendingWrites=Promise.resolve();this.savedAt=0;this.received=0;this.mode="idle";this.live=false;
 }
 status(mode,live=false,note=""){this.mode=mode;this.live=live;this.onStatus({mode,live,note,count:this.rows.size,received:this.received,savedAt:this.savedAt,cursor:this.cursor,cache:this.storeEnabled})}
 resetWatch(){this.watchEpoch++;if(this.stopWatch)this.stopWatch();this.stopWatch=null;if(this.timer)clearInterval(this.timer);this.timer=null}
 stop(){this.generation++;this.resetWatch()}
 async close(){this.stop();await this.pendingWrites.catch(()=>{});this.cache.close()}
 persist(change,cursor,count,replace,g){
  if(!this.storeEnabled)return Promise.resolve();
  // Copy small changes and capture cursor/count as a single atomic IndexedDB transaction.
  const snapshot=[...change],at=stamp(cursor);
  this.pendingWrites=this.pendingWrites.then(async()=>{
   if(!this.storeEnabled||g!==this.generation)return;
   try{await this.cache.save(snapshot,at,count,replace);if(g===this.generation){this.savedAt=Date.now();this.status(this.mode,this.live)}}
   catch(e){if(g===this.generation){this.storeEnabled=false;this.status(this.mode,this.live,"기기 저장 불가 · 다음 실행 시 전체 조회")}}
  });return this.pendingWrites
 }
 replaceRows(rows){this.rows=new Map(rows.filter(r=>r.state==="STOCK").map(r=>[r.id,r]));this.onRows({replace:true,rows:[...this.rows.values()]})}
 async start(force=false){
  const g=++this.generation;this.resetWatch();this.received=0;this.status("loading");
  // Await previous committed writes before reading or rebuilding a snapshot.
  await this.pendingWrites.catch(()=>{});if(g!==this.generation)return;
  let cached=null;
  try{cached=await this.cache.load();this.storeEnabled=true}catch(e){this.storeEnabled=false}
  if(g!==this.generation)return;
  if(cached){this.cursor=cached.cursor;this.savedAt=cached.savedAt;this.replaceRows(cached.rows);this.status("cached")}
  if(cached&&!force){this.listenDelta(g);return}
  try{
   this.status("bootstrap");
   // Boundary read BEFORE fetching full stock closes the bootstrap race.
   const before=stamp(await this.transport.latest());if(g!==this.generation)return;
   const rows=await this.transport.full();if(g!==this.generation)return;
   this.received+=rows.length;this.cursor=before;this.replaceRows(rows);
   await this.persist(this.rows,this.cursor,this.rows.size,true,g);if(g!==this.generation)return;
   this.listenDelta(g);
  }catch(e){if(g!==this.generation)return;this.startFallback(g,"전체 조회 실패 · 재연결 대기")}
 }
 listenDelta(g){
  if(g!==this.generation)return;this.resetWatch();const epoch=this.watchEpoch;this.anchor=this.cursor;let authoritative=false;
  this.status("syncing");
  this.stopWatch=this.transport.watch(this.anchor,s=>{
   if(g!==this.generation||epoch!==this.watchEpoch)return;
   if(s.fromCache||s.pending){authoritative=false;this.status("cached");return}
   const list=authoritative?s.changes:s.rows.map(row=>({row,removed:false,id:row.id}));authoritative=true;
   const mutations=new Map();
   for(const c of list){
    const row=c.row,id=c.id||row?.id;if(!id)continue;
    if(c.removed){ // Hard deletes are prohibited by Firestore rules; live removal still handled.
     if(this.rows.delete(id))mutations.set(id,null);continue;
    }
    if(!row)continue;
    this.cursor=maxStamp(this.cursor,stamp(row.updatedAt));this.received++;
    if(row.state==="STOCK"){this.rows.set(id,row);mutations.set(id,row)}
    else if(this.rows.delete(id))mutations.set(id,null);
   }
   if(mutations.size)this.onRows({replace:false,changes:mutations});
   this.status("delta",true);
   if(list.length)this.persist(mutations,this.cursor,this.rows.size,false,g);
  },e=>{if(g===this.generation&&epoch===this.watchEpoch)this.startFallback(g,"변경분 조회 실패 · 전체 실시간 조회로 전환")});
  this.timer=setInterval(()=>{if(this.live&&compareStamp(this.cursor,this.anchor)>0)this.listenDelta(g)},this.rotationMs);
 }
 startFallback(g,note){
  if(g!==this.generation)return;this.resetWatch();const epoch=this.watchEpoch;this.status("fallback",false,note);
  this.stopWatch=this.transport.watchFull(s=>{if(g!==this.generation||epoch!==this.watchEpoch)return;if(s.fromCache||s.pending){this.status("cached");return}this.replaceRows(s.rows);this.received+=s.rows.length;this.status("fallback",true,"전체 조회 모드 · 설정에서 재동기화 가능")},e=>{if(g===this.generation&&epoch===this.watchEpoch)this.status("error",false,"서버 조회 실패 · 저장된 재고 확인 필요")});
 }
}
