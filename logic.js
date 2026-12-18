// Pure logic, shared with offline tests.
export function validGtin(s){return /^\d{14}$/.test(s||"")&&[...s].reverse().reduce((n,c,i)=>n+Number(c)*(i%2===1?3:1),0)%10===0}
export function lookup(gtin,catalog){
 if(!validGtin(gtin)||!gtin.startsWith("0880"))return {name:"약품명 확인 필요",certainty:"코드 미지원"};
 const exact=gtin.slice(4,13),base=gtin.slice(4,12)+"0";const a=catalog[exact],b=catalog[base];
 if(a&&b&&exact!==base&&(a[0]!==b[0]||a[1]!==b[1]))return {name:"약품명 확인 필요",certainty:"복수 후보",codes:exact+" / "+base};
 const found=a||b;return found?{name:found[0],maker:found[1],certainty:"코드 추정 매칭",code:a?exact:base}:{name:"미등록 약품",certainty:"코드 미매칭",code:base};
}
export function dateKey(now=new Date()){return new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Seoul",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(now).filter(p=>p.type!=="literal").reduce((a,p)=>({...a,[p.type]:p.value}),{})}
export function remaining(expiry,now=new Date()){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(expiry||""))return null;
 const ts=Date.parse(expiry+"T00:00:00Z");if(!Number.isFinite(ts)||new Date(ts).toISOString().slice(0,10)!==expiry)return null;
 const k=dateKey(now);return Math.round((ts-Date.parse(k.year+"-"+k.month+"-"+k.day+"T00:00:00Z"))/86400000);
}
export function verdict(days,threshold=90){return days===null?"UNKNOWN":days<0?"EXPIRED":days<=threshold?"SOON":"OK"}
export const labels={OK:"정상",SOON:"임박",EXPIRED:"기한 경과",UNKNOWN:"확인 필요"};
