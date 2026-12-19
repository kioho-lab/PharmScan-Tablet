export const VERSION="2026-11-30";
export const dayOf=(now=new Date())=>{
 const parts=Object.fromEntries(new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Seoul",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(now).map(x=>[x.type,x.value]));
 return parts.year+"-"+parts.month+"-"+parts.day;
};
// A selected calendar day in Korea corresponds to exactly [00:00 KST, next 00:00 KST).
export function dayBounds(day){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day||""))return null;
 const t=Date.parse(day+"T00:00:00+09:00");
 if(!Number.isFinite(t)||dayOf(new Date(t))!==day)return null;
 return {start:new Date(t),end:new Date(t+86400000)};
}
export function shiftDay(day,n){
 const b=dayBounds(day);
 return b?dayOf(new Date(b.start.getTime()+n*86400000)):null;
}
export function remaining(expiry,now=new Date()){
 if(!/^\d{4}-\d\d-\d\d$/.test(expiry||""))return null;
 const d=Date.parse(expiry+"T00:00:00Z");if(!Number.isFinite(d)||new Date(d).toISOString().slice(0,10)!==expiry)return null;
 const p=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Seoul",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(now);
 const date=Object.fromEntries(p.map(x=>[x.type,x.value]));return Math.round((d-Date.UTC(+date.year,+date.month-1,+date.day))/86400000);
}
export function verdict(d,t=90){return d===null?"UNKNOWN":d<0?"EXPIRED":d<=t?"SOON":"OK"}
export const labels={EXPIRED:"사용기한 경과",SOON:"사용기한 임박",OK:"정상",UNKNOWN:"사용기한 확인 필요"};
export const outcomeLabels={IN:"입고",OUT:"출고",RETURN:"반품",PENDING:"반품 대기",CANCELLED:"반품 취소",BLOCKED:"출고 차단",UNDO:"처리 취소"};
export function kd(gtin){return /^0\d{13}$/.test(gtin||"")?gtin.slice(1):null}
export function shard(code){return String(Number(code.slice(-6))%64).padStart(3,"0")}
export function product(code,a){return {code,name:a[0],maker:a[1],spec:a[2],qty:a[3],form:a[4],pack:a[5],representative:a[6],insurance:a[7],cancelled:a[8],version:VERSION}}
export const packLabel=p=>!p?.qty||p.qty==="0"?"규격 미확인":p.qty+({정:"T",캡슐:"C"}[p.form]||" "+(p.form||"개"))+(p.pack?" · "+p.pack:"");
export function groupStock(units){const m=new Map();for(const u of units){if(u.state!=="STOCK")continue;const k=u.gtin;if(!m.has(k))m.set(k,{gtin:k,units:[],expiry:u.expiry});const g=m.get(k);g.units.push(u);if(u.expiry&&(!g.expiry||u.expiry<g.expiry))g.expiry=u.expiry}return [...m.values()].sort((a,b)=>(a.expiry||"9999").localeCompare(b.expiry||"9999"))}
// Timestamp identity identifies the original IN cycle, including data written by V0.6.
function sameInDate(a,b){return !!a&&!!b&&typeof a.isEqual==="function"&&a.isEqual(b)}
export function canUndo(event,unit,lastUndo=null,reversed=null){
 if(!unit||unit.reservation||event.undone||({IN:"STOCK",OUT:"USED",RETURN:"RETURNED"}[event.outcome]!==unit.state))return false;
 if(unit.lastEvent===event.id)return true;
 // A prior IN may be undone only when the stock was restored by a confirmed OUT/RETURN undo of this same IN cycle.
 return event.outcome==="IN"&&event.id!==unit.lastEvent&&!!event.unitId&&
  sameInDate(event.inDate,unit.inDate)&&lastUndo?.id===unit.lastEvent&&lastUndo.outcome==="UNDO"&&
  lastUndo.unitId===event.unitId&&sameInDate(lastUndo.inDate,unit.inDate)&&
  reversed?.id===lastUndo.originalEvent&&reversed.unitId===event.unitId&&
  ["OUT","RETURN"].includes(reversed.outcome)&&reversed.undone===true&&reversed.undoEvent===lastUndo.id&&
  sameInDate(reversed.inDate,unit.inDate);
}
export function canReturn(event,unit){return !!unit&&unit.state==="STOCK"&&unit.reservation===event.id&&event.outcome==="PENDING"}
