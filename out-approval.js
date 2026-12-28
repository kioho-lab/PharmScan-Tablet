// A pending request reserves a single stock unit. Never approve expired stock.
export function outApprovalTransition(event, unit, approve, now=Date.now()){
 if(!event||!unit||event.mode!=="OUT"||event.outcome!=="PENDING_OUT"||event.acknowledged!==false||unit.state!=="STOCK"||unit.reservation!==event.id||unit.lastEvent!==event.prevEvent||unit.gtin!==event.gtin||unit.expiry!==event.expiry)throw Error("이미 처리됐거나 재고가 변경되었습니다.");
 const expiry=unit.expiryEnd?.toMillis?.();
 if(approve&&(!Number.isFinite(expiry)||now>=expiry))throw Error("유효기간 경과 또는 미확인 · 출고 불가");
 return {event:{outcome:approve?"OUT":"CANCELLED",acknowledged:true},unit:{state:approve?"USED":"STOCK",reservation:"",lastEvent:approve?event.id:unit.lastEvent}};
}
