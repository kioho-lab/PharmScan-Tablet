// Read-only reconstruction from the authoritative stock and event journal.
export function millis(v){if(v==null)return NaN;if(typeof v.toMillis==="function")return v.toMillis();if(v instanceof Date)return +v;return typeof v==="number"?v:Date.parse(v)}
const changes={IN:1,OUT:-1,RETURN:-1};
// 0–3 units are always critical; otherwise 4–9 are critical only below 30%.
export function usageLevel(opening,current){
 if(current===null||!Number.isFinite(current)||current>=10)return "normal";
 return current<=3||Number.isFinite(opening)&&opening>0&&current*10<opening*3?"critical":"watch";
}
export function dailyUsage(units,events,start,end,{originals=new Map(),today=false,productKey=gtin=>gtin}={}){
 start=millis(start);end=millis(end);
 const byId=new Map(events.map(e=>[e.id,e])), audits=new Map(), rows=new Map(), missing=new Set(), present=new Set(units.map(u=>u.id));
 for(const e of events)if(e.outcome==="UNDO"&&e.originalEvent)audits.set(e.originalEvent,e);
 for(const e of events){
  const t=millis(e.updatedAt);
  if(e.outcome!=="OUT"||!e.gtin||!(t>=start&&t<end))continue;
  const undo=millis(audits.get(e.id)?.updatedAt??e.undoAt);
  if(e.undone&&(!Number.isFinite(undo)||undo<end))continue;
  if(Number.isFinite(undo)&&undo<end)continue;
  const key=productKey(e.gtin);
  if(!rows.has(key))rows.set(key,{gtin:e.gtin,key,codes:new Set(),used:0,stock:0,delta:0,after:0,uncertain:false});
  const r=rows.get(key);r.codes.add(e.gtin);r.used++;
 }
 for(const u of units){const r=rows.get(productKey(u.gtin));if(r){r.stock++;r.codes.add(u.gtin)}}
 const last=new Map();
 for(const e of events){
  const r=rows.get(productKey(e.gtin)),t=millis(e.updatedAt);
  if(!r||!(t>=start))continue;
  r.codes.add(e.gtin);
  let d=changes[e.outcome];
  if(e.outcome==="UNDO"){
   const o=byId.get(e.originalEvent)||originals.get(e.originalEvent);
   if(!o){if(e.originalEvent)missing.add(e.originalEvent);r.uncertain=true;continue}
   if(o.gtin!==e.gtin||o.unitId!==e.unitId||!changes[o.outcome]){r.uncertain=true;continue}
   d=-changes[o.outcome];
  }
  if(!d)continue;
  if(e.outcome!=="UNDO"&&e.undone&&!audits.has(e.id)){r.uncertain=true}
  r.delta+=d;if(t>=end)r.after+=d;
  if(!e.unitId){r.uncertain=true;continue}
  const prev=last.get(e.unitId);
  if(!prev||prev.t<t)last.set(e.unitId,{t,d,r});
  else if(prev.t===t&&prev.d!==d){r.uncertain=true;prev.r.uncertain=true}
 }
 for(const [id,v] of last)if(present.has(id)!==(v.d>0))v.r.uncertain=true;
 return {missingOriginals:[...missing],rows:[...rows.values()].map(r=>{
  const op=r.stock-r.delta,close=r.stock-r.after;
  const uncertain=r.uncertain||op<0||close<0;
  const opening=uncertain?null:op,current=today?r.stock:uncertain?null:close;
  const ratio=opening>0&&current!==null?current/opening:null;
  const level=usageLevel(opening,current);
  return {gtin:r.gtin,key:r.key,codes:[...r.codes].sort(),used:r.used,opening,current,ratio,level,uncertain};
 })};
}
