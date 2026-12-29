// Read-only aggregation for the selected date. No inventory or Firestore writes.
const completed=new Set(["IN","OUT","RETURN"]);
export const historyEligible=e=>completed.has(e.outcome)&&!e.undone;
export const historyVisible=e=>!["PENDING","PENDING_UNKNOWN","PENDING_OUT","CANCELLED"].includes(e.outcome);
const stamp=e=>e.updatedAt?.toMillis?.()??0;
export const newestFirst=(a,b)=>stamp(b)-stamp(a)||String(b.id).localeCompare(String(a.id));
export function historyGroupKey(e,work=false,productKey=x=>x){
 if(work&&e.workId&&["IN","OUT","RETURN","BLOCKED"].includes(e.outcome))return "work:"+JSON.stringify([e.workId,e.outcome,e.supplierId||e.supplier||""]);
 // Non-stock events remain separate audit records, never count as units.
 if(!completed.has(e.outcome)||!e.gtin)return "event:"+e.id;
 return "product:"+JSON.stringify([e.outcome,productKey(e.gtin)]);
}
export function groupHistory(rows,{work=false,productKey=x=>x}={}){
 const map=new Map();
 for(const e of rows.filter(historyVisible).sort(newestFirst)){
  const id=historyGroupKey(e,work,productKey);
  if(!map.has(id))map.set(id,{id,latest:e,outcome:e.outcome,gtin:e.gtin,items:[],count:0});
  const g=map.get(id);g.items.push(e);if(historyEligible(e))g.count++;
 }
 return [...map.values()];
}
export function sortHistoryDetail(rows){
 return [...rows].sort((a,b)=>String(a.supplier||"").localeCompare(String(b.supplier||""),"ko")||String(a.expiry||"").localeCompare(String(b.expiry||""))||newestFirst(a,b));
}


// Latest continuous scan batch, separate from the day's product totals.
// A work ID can cover multiple hours; split by product/mode and server-time gap.
// Ignore unrelated simultaneous activity on other phones.
export const RECENT_SCAN_GAP_MS=30_000;
export function latestHistoryBatch(rows,{productKey=x=>x,gapMs=RECENT_SCAN_GAP_MS}={}){
 const sorted=rows.filter(historyVisible).sort(newestFirst);
 const latest=sorted[0];
 if(!latest)return null;
 const id=historyGroupKey(latest,false,productKey);
 const result={id,latest,outcome:latest.outcome,gtin:latest.gtin,items:[latest],count:Number(historyEligible(latest))};
 if(!completed.has(latest.outcome)||!latest.gtin)return result;
 let prev=latest;
 for(const e of sorted.slice(1)){
  if(latest.device&&e.device&&e.device!==latest.device)continue;
  if((e.workId||"")!==(latest.workId||""))break;
  if(!completed.has(e.outcome)) {
   // Non-stock audit records do not add units or split an active scan run.
   continue;
  }
  if(historyGroupKey(e,false,productKey)!==id)break;
  if(!prev.updatedAt?.toMillis||!e.updatedAt?.toMillis||stamp(prev)-stamp(e)>gapMs)break;
  result.items.push(e);
  if(historyEligible(e))result.count++;
  prev=e;
 }
 return result;
}
