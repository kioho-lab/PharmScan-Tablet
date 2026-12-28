// Only authoritative, pending requests are eligible. Dedupe for this page session.
export function takeReturnNotice(rows,seen){
 const fresh=rows.filter(r=>r.id&&!seen.has(r.id)&&["PENDING","PENDING_UNKNOWN"].includes(r.outcome));
 for(const r of fresh)seen.add(r.id);
 const phrases=[];
 if(fresh.some(r=>r.outcome==="PENDING"))phrases.push("반품 승인하시겠습니까?");
 if(fresh.some(r=>r.outcome==="PENDING_UNKNOWN"))phrases.push("입고 기록이 없는 반품 요청입니다. 확인해 주세요.");
 return phrases;
}
