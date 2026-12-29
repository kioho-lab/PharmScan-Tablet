import {initializeApp} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";
import {getAuth,signInWithEmailAndPassword,signOut,setPersistence,browserLocalPersistence,indexedDBLocalPersistence,inMemoryPersistence,onAuthStateChanged} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import {initializeFirestore,memoryLocalCache,Timestamp,collection,doc,query,orderBy,where,limit,onSnapshot,getDocsFromServer,getDocFromServer,setDoc,updateDoc,runTransaction,serverTimestamp} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js";
import {remaining,verdict,labels,outcomeLabels,kd,shard,product,packLabel,groupStock,canUndo,canReturn,dayOf,dayBounds,shiftDay} from "./logic.js?v=6.10";
import {displayDrugName} from "./drug-name.js?v=6.14";
import {dailyUsage} from "./daily-usage.js?v=6.16";
import {takeReturnNotice} from "./return-notice.js?v=6.16";
import {usageProductKey} from "./product-aliases.js?v=6.13";
import {StockCache,StockSync} from "./stock-sync.js?v=6.11";
import {outApprovalTransition} from "./out-approval.js?v=6.17";
import {groupHistory,historyGroupKey,historyEligible,historyVisible as isHistoryVisible,sortHistoryDetail,latestHistoryBatch} from "./history-groups.js?v=6.19";
const config={apiKey:"AIzaSyCPJyaHdcUpb1HWUIuCyFUPrKjaNT0v3_w",authDomain:"pharmscan-d32d2.firebaseapp.com",projectId:"pharmscan-d32d2",storageBucket:"pharmscan-d32d2.firebasestorage.app",messagingSenderId:"334153431417",appId:"1:334153431417:web:0a5e2ed9fe224aecb8d7a8"};
const app=initializeApp(config),auth=getAuth(app),db=initializeFirestore(app,{localCache:memoryLocalCache()});
const UID="f4RBVb03P0QPBaQljb0IobA7idm1",$=id=>document.getElementById(id), E=(t,c,s)=>{const e=document.createElement(t);if(c)e.className=c;if(s!==undefined)e.textContent=s;return e};
const btn=(s,fn,cls)=>{const b=E("button",cls,s);b.onclick=fn;return b};
const ref=(c,id)=>doc(db,c,id), info=s=>{$("notice").textContent=s;$("notice").hidden=!s};
let events=[],units=[],returns=[],warnings=[],catalog=new Map(),legacy=new Map(),shards=new Map(),lookups=new Map(),retryAfter=new Map(),missing=new Set(),suppliers=[],warningDays=90,period=90,filter="all",tab="live",subs=[],connected=new Set(),session=0,modalType="",soundCtx=null,soundOn=false,warningId="",wakeLock=null,modalBusy=false;
const historySelected=new Set(), detailSelected=new Set(), historyDetailSelected=new Set();
let historyDetailIds=null;
let historyDetailKey=null,historyDetailWork=false,historyDetailQuery="",historyDetailDay="",historyDetailSignature=null;
const locallyUndone=new Set();
let detailGtin=null, detailIds=null;
const PAGE=50;let historyVisible=PAGE,stockVisible=PAGE,historyTotal=0,stockTotal=0;
const historyNodes=new Map(),stockNodes=new Map();
let heroSignature=null,warningSignature=null,returnSignature=null,renderJob=0,legacyPromise=null,stockRevision=0,stockComputed=null,stockGroupsCache=null,productRevision=0;
const stockById=new Map();
let stockSync=null,stockSyncState=null;
const stockCacheName="pharmdesk-stock-v1-"+config.projectId+"-"+UID;
let dayKey=dayOf(),expiryCache=new Map();
const timeFmt=new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",dateStyle:"short",timeStyle:"short"});
function daysCached(expiry){if(!expiryCache.has(expiry))expiryCache.set(expiry,remaining(expiry));return expiryCache.get(expiry)}
function syncDay(){const day=dayOf();if(day!==dayKey){dayKey=day;expiryCache.clear();stockComputed=null;stockGroupsCache=null;return true}return false}
function resetHistoryWindow(){historyVisible=PAGE;historyNodes.clear();heroSignature=null;$("history").replaceChildren();$("live").querySelector(".listwrap").scrollTop=0}
function resetStockWindow(){stockVisible=PAGE;$("stock").querySelector(".listwrap").scrollTop=0}
function moreHistory(){if(historyVisible<historyTotal){historyVisible+=PAGE;renderLive()}}
function moreStock(){if(stockVisible<stockTotal){stockVisible+=PAGE;renderStock()}}
$("historyMore").onclick=moreHistory;$("stockMore").onclick=moreStock;
for(const [id,more] of [["live",moreHistory],["stock",moreStock]]){
 const scroll=$(id).querySelector(".listwrap");
 scroll.addEventListener("scroll",()=>{if(scroll.scrollTop>0&&scroll.scrollHeight-scroll.scrollTop-scroll.clientHeight<80)more()},{passive:true});
}
function reconcile(tbody,cache,items,key,signature,make,update){
 const keep=new Set();
 for(let i=0;i<items.length;i++){
  const item=items[i],id=key(item),sig=signature(item);keep.add(id);
  let entry=cache.get(id);
  if(!entry||entry.sig!==sig){const node=make(item);if(entry?.node.parentNode===tbody)entry.node.replaceWith(node);entry={sig,node};cache.set(id,entry)}
  if(update)update(entry.node,item);
  if(tbody.children[i]!==entry.node)tbody.insertBefore(entry.node,tbody.children[i]||null);
 }
 for(const [id,e] of cache)if(!keep.has(id)){e.node.remove();cache.delete(id)}
 while(tbody.children.length>items.length)tbody.lastElementChild.remove();
}
function productSignature(gtin){const p=itemOf(gtin);return [p.name,packLabel(p),p.cancelled]}
function scheduleRender(){if(renderJob)return;const token=session;renderJob=requestAnimationFrame(()=>{renderJob=0;if(token===session)render()})}

let historyKind="all",historyText="",historyGrouped=false;
const normHistory=v=>String(v??"").toLowerCase().replace(/\s+/g,"");
function historyMatches(e,q,kind){
 if(kind!=="all"&&e.outcome!==kind&&!(kind==="OUT"&&e.outcome==="BLOCKED")&&!(kind===e.mode&&e.outcome==="UNDO"))return false;
 if(!q)return true;
 const p=itemOf(e.gtin);
 return [p.name,displayDrugName(p.name),packLabel(p),e.gtin,kd(e.gtin),e.supplier,e.lot,e.serial,e.device].some(x=>normHistory(x).includes(q));
}
function setHistoryFilters(){
 historySelected.clear();resetHistoryWindow();renderLive();
}
$("historySearch").oninput=()=>{historyText=normHistory($("historySearch").value);setHistoryFilters()};
for(const b of document.querySelectorAll("[data-history-kind]"))b.onclick=()=>{
 historyKind=b.dataset.historyKind;
 for(const x of document.querySelectorAll("[data-history-kind]")){const chosen=x===b;x.classList.toggle("active",chosen);x.setAttribute("aria-pressed",String(chosen))}
 setHistoryFilters()
};
$("historyGroup").onclick=()=>{historyGrouped=!historyGrouped;$("historyGroup").setAttribute("aria-pressed",String(historyGrouped));setHistoryFilters()};
function groupedHistory(rows,work=historyGrouped){return groupHistory(rows,{work,productKey:usageProductKey})}
function historyRows(){return events.filter(isHistoryVisible).map(e=>locallyUndone.has(e.id)&&!e.undone?{...e,undone:true}:e)}
function getHistoryDetail(){
 if(historyDetailDay!==historyDay)return [];
 return historyRows().filter(e=>(historyDetailIds?historyDetailIds.has(e.id):historyGroupKey(e,historyDetailWork,usageProductKey)===historyDetailKey)&&historyMatches(e,historyDetailQuery,"all"));
}
function openHistoryDetail(group,work=historyGrouped,query=historyText,recent=false){
 if(modalBusy)return;historyDetailIds=recent?new Set(group.items.map(e=>e.id)):null;historyDetailKey=group.id;historyDetailWork=work;historyDetailQuery=query;historyDetailDay=historyDay;historyDetailSelected.clear();historyDetailSignature=null;renderHistoryDetail(true)
}
function renderHistoryDetail(force=false){
 if(!historyDetailKey||modalBusy)return;
 const rows=sortHistoryDetail(getHistoryDetail()),valid=new Set(rows.filter(historyEligible).map(e=>e.id));
 for(const id of historyDetailSelected)if(!valid.has(id))historyDetailSelected.delete(id);
 const codes=new Set(rows.map(e=>usageProductKey(e.gtin))),first=rows[0],kind=first?.outcome,kindLabel=outcomeLabels[kind]||"처리",multi=codes.size>1;
 const sig=JSON.stringify([historyDetailKey,rows.map(e=>[e.id,e.undone,e.supplier,e.expiry,e.lot,e.serial,e.updatedAt?.toMillis(),...productSignature(e.gtin)]),[...historyDetailSelected]]);
 if(!force&&modalType==="history-detail"&&sig===historyDetailSignature)return;
 historyDetailSignature=sig;
 const oldScroll=modalType==="history-detail"?$("modalContent").querySelector(".detail-scroll")?.scrollTop||0:0;
 const title=E("div","detail-title");title.append(E("h2","",first&&!multi?displayDrugName(itemOf(first.gtin).name):"작업별 처리내역"),E("p","sub",(first&&!multi?packLabel(itemOf(first.gtin))+" · ":"")+kindLabel+" · "+valid.size+"개"+(rows.length!==valid.size?" / 기록 "+rows.length+"건":"")+" · "+historyDetailDay+(historyDetailIds?" · 이번 처리":"")+(historyDetailQuery?" · 검색 일치":"")));
 const toolbar=E("div","detail-toolbar"),count=E("strong"),selectAll=btn("전체 선택",()=>{for(const id of valid)historyDetailSelected.add(id);renderHistoryDetail(true)}),clear=btn("선택 해제",()=>{historyDetailSelected.clear();renderHistoryDetail(true)}),bulk=btn("선택 "+kindLabel+" 취소",()=>{const chosen=getHistoryDetail().filter(e=>historyDetailSelected.has(e.id)&&historyEligible(e));if(chosen.length)confirmBatch(chosen,"history-detail")},"danger");
 function update(){historyDetailSignature=null;count.textContent=historyDetailSelected.size+"개 선택";bulk.textContent="선택 "+kindLabel+" 취소 ("+historyDetailSelected.size+")";bulk.disabled=!historyDetailSelected.size||modalBusy;clear.disabled=!historyDetailSelected.size||modalBusy;selectAll.disabled=!valid.size||historyDetailSelected.size===valid.size||modalBusy}
 toolbar.append(count,selectAll,clear,bulk,btn("닫기",closeModal));
 const wrap=E("div","detail-scroll"),table=E("table","detailtable history-detail-table"),thead=E("thead"),h=E("tr"),body=E("tbody");
 for(const n of [...(multi?["약품명 / 규격"]:[]),"제조번호","일련번호","사용기한","입고처","처리시간","선택 / 취소"])h.append(E("th","",n));thead.append(h);table.append(thead,body);wrap.append(table);
 for(const e of rows){
  const tr=E("tr",e.undone?"history-cancelled":"");if(multi)td(tr,nameCell(e.gtin));
  for(const v of [e.lot||"—",e.serial||(e.tracking==="MANUAL"?"수량 관리":"—"),e.expiry||"—",e.supplier||"미확인",asTime(e.updatedAt)])td(tr,v);
  const actions=E("div","row-actions");if(historyEligible(e))actions.append(selectionCheck(tr,e.id,historyDetailSelected,update),btn("취소",()=>confirmBatch([e],"history-detail"),"danger-outline"));else actions.append(E("span","sub",e.undone?"취소됨":outcomeLabels[e.outcome]||e.outcome));
  td(tr,actions);body.append(tr);
 }
 if(!rows.length){const tr=E("tr"),cell=E("td","","표시할 처리 기록이 없습니다.");cell.colSpan=6+(multi?1:0);tr.append(cell);body.append(tr)}
 update();showModal("history-detail",[title,toolbar,wrap]);wrap.scrollTop=oldScroll;historyDetailSignature=sig;
}
let historyDay=dayOf(),followToday=true,historyReady=false,historyLoading=true,historyError="",historyUnsub=null,historyGeneration=0;
const defaults=["동원약품","지오영","정원약품","부광메디카","지오팜","기존 재고"].map((name,i)=>({id:"supplier"+i,name,active:true}));
const asTime=t=>t?.toDate?timeFmt.format(t.toDate()):"—";
const clock=()=>{$("clock").textContent=timeFmt.format(new Date())};
clock();updateDateControls();setInterval(()=>{clock();if(auth.currentUser){refreshDay();if(syncDay())render();else if(retryAfter.size)render()}},30000);
function updateDateControls(){
 const today=dayOf();
 $("historyDate").max=today;
 if($("historyDate").value!==historyDay)$("historyDate").value=historyDay;
 $("nextDay").disabled=historyDay>=today;
 $("todayDay").classList.toggle("is-today",historyDay===today);
 $("todayDay").setAttribute("aria-pressed",String(historyDay===today));
}
function refreshDay(){
 const today=dayOf();
 if(followToday&&historyDay!==today)chooseDay(today);
 else updateDateControls();
 if(tab==="usage")refreshUsageDay();
}
function chooseDay(day){
 const today=dayOf();
 if(!dayBounds(day)||day>today){updateDateControls();return}
 followToday=day===today;
 if(day!==historyDay||historyError){
  historySelected.clear();resetHistoryWindow();historyDay=day;updateDateControls();
  if(historyReady)listenHistory();
  else render();
 }else updateDateControls();
}
$("historyDate").onchange=()=>chooseDay($("historyDate").value);
$("prevDay").onclick=()=>chooseDay(shiftDay(historyDay,-1));
$("nextDay").onclick=()=>chooseDay(shiftDay(historyDay,1));
$("todayDay").onclick=()=>chooseDay(dayOf());
document.addEventListener("visibilitychange",()=>{if(auth.currentUser&&document.visibilityState==="visible"){refreshDay();if(syncDay())render()}});
function play(){if(!soundOn||soundCtx?.state!=="running")return;try{[0,.22,.44].forEach(t=>{const o=soundCtx.createOscillator(),g=soundCtx.createGain();o.frequency.value=740;o.connect(g);g.connect(soundCtx.destination);g.gain.value=.15;o.start(soundCtx.currentTime+t);o.stop(soundCtx.currentTime+t+.16)})}catch{}}
const announcedReturns=new Set(),announcedOut=new Set();
function speakNotice(phrase){
 try{
  if(!("speechSynthesis" in window)||!("SpeechSynthesisUtterance" in window)){play();return}
  const speech=new SpeechSynthesisUtterance(phrase);speech.lang="ko-KR";speech.rate=0.95;
  const korean=window.speechSynthesis.getVoices().find(v=>/^ko(?:[-_]|$)/i.test(v.lang));
  if(korean)speech.voice=korean;
  speech.onerror=e=>{if(!["canceled","interrupted"].includes(e.error))play()};
  window.speechSynthesis.speak(speech);
 }catch{play()}
}
function announceReturns(){
 if(!soundOn||!connected.has("returns"))return false;
 const phrases=takeReturnNotice(returns,announcedReturns);
 for(const phrase of phrases)speakNotice(phrase);
 return !!phrases.length;
}
function announceOut(e){
 if(!soundOn||!connected.has("alerts")||e?.outcome!=="PENDING_OUT"||announcedOut.has(e.id))return false;
 announcedOut.add(e.id);speakNotice("유효기간 임박 약품입니다. 출고하시겠습니까?");return true;
}
const SOUND_PREF="pharmdesk-sound-enabled";
let soundWanted=true;try{soundWanted=localStorage.getItem(SOUND_PREF)!=="off"}catch{}
function syncSound(){
 const was=soundOn;soundOn=soundWanted&&soundCtx?.state==="running"&&auth.currentUser?.uid===UID;
 $("sound").textContent=!soundWanted?"경고음 켜기":soundOn?"경고음 끄기":"경고음 대기";
 $("sound").title=soundWanted&&!soundOn?"브라우저 제한 · 화면을 한번 터치하면 활성화됩니다":"경고음 설정";
 if(soundOn&&!was){const r=announceReturns(),o=announceOut(warnings.find(e=>e.outcome==="PENDING_OUT"));if(!r&&!o&&warnings.length)play()}
}
function activateSound(){
 if(!soundWanted||auth.currentUser?.uid!==UID){syncSound();return}
 try{
  if(!soundCtx||soundCtx.state==="closed"){soundCtx=new (window.AudioContext||window.webkitAudioContext)();soundCtx.addEventListener("statechange",syncSound)}
  syncSound();if(soundCtx.state!=="running")soundCtx.resume().then(syncSound).catch(syncSound);
 }catch{syncSound()}
}
$("sound").onclick=()=>{
 if(soundWanted&&!soundOn){activateSound();return}
 soundWanted=!soundWanted;try{localStorage.setItem(SOUND_PREF,soundWanted?"on":"off")}catch{}
 if(soundWanted)activateSound();else{syncSound();window.speechSynthesis?.cancel()}
};
for(const type of ["click","pointerup","keydown"])document.addEventListener(type,e=>{if(!e.target.closest?.("#sound")&&soundWanted&&!soundOn)activateSound()},{capture:true});
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible")activateSound()});
setInterval(()=>{if(warningId&&warnings.find(w=>w.id===warningId)?.status==="EXPIRED")play()},3500);
async function wake(){try{if(document.visibilityState==="visible"&&navigator.wakeLock&&(!wakeLock||wakeLock.released))wakeLock=await navigator.wakeLock.request("screen")}catch{}}
document.addEventListener("visibilitychange",()=>{if(auth.currentUser)wake()});document.addEventListener("click",()=>{if(auth.currentUser)wake()});
function status(){const good=connected.size>=5&&navigator.onLine;$("conn").textContent=good?"실시간 연결":stockSyncState?.savedAt?"저장 재고 · 동기화 확인":"서버 확인 필요";$("conn").className="tag "+(good?"ok":"bad")}
window.addEventListener("online",()=>{status();renderWarnings();if(tab==="usage")scheduleRender()});window.addEventListener("offline",()=>{status();renderWarnings();if(tab==="usage")scheduleRender()});
function switchTab(t,resetSearch=true){if(tab!==t)historySelected.clear();if(tab==="usage"&&t!=="usage")stopUsage();tab=t;if(resetSearch){if(t==="live"){$("historySearch").value="";historyText="";historySelected.clear();resetHistoryWindow()}else if(t==="stock"){$("stockSearch").value="";resetStockWindow()}else if(t==="usage"){$("usageSearch").value="";$("usage").querySelector(".listwrap").scrollTop=0}}for(const id of ["live","stock","returns","usage","settings"])$(id).hidden=id!==t;document.querySelectorAll("[data-tab]").forEach(b=>b.classList.toggle("active",b.dataset.tab===t));render()}
document.querySelectorAll("[data-tab]").forEach(b=>b.onclick=()=>switchTab(b.dataset.tab));
const itemOf=gtin=>{const code=kd(gtin),p=catalog.get(code);if(p)return p;const candidate=missing.has(gtin)&&code?(legacy.get(code.slice(3,11)+"0")||legacy.get(code.slice(3,12))):null;return {name:candidate?candidate.name+" (기존 목록 후보)":missing.has(gtin)?"미등록 약품":"약품 정보 조회 중",code:code||gtin}};
const CATALOG_CACHE="pharmdesk-master-20261130";
const lookupQueue=[];let lookupActive=0;
async function fetchShard(s){
 const url=new URL("catalog/"+s+".json?v=20261130",location.href).href;
 let cache=null;
 try{if("caches" in window){cache=await caches.open(CATALOG_CACHE);const hit=await cache.match(url);if(hit){try{return await hit.json()}catch{await cache.delete(url)}}}}catch{}
 const response=await fetch(url);if(!response.ok)throw Error("DB 조회 실패");
 const copy=response.clone(),data=await response.json();
 if(cache)cache.put(url,copy).catch(()=>{});
 return data
}
async function loadLegacy(token){
 if(!legacyPromise)legacyPromise=(async()=>{try{const old=await getDocsFromServer(collection(db,"catalogChunks"));if(token!==session)return;old.forEach(d=>{for(const p of d.data().items||[])legacy.set(p.code,p)})}catch(e){if(token===session)legacyPromise=null;throw e}})();
 await legacyPromise
}
async function lookupOne(gtin,code,token){
 const s=shard(code);let shardFailed=false;
 try{
  if(!shards.has(s))shards.set(s,fetchShard(s).catch(e=>{shards.delete(s);throw e}));
  let a;try{a=(await shards.get(s))[code]}catch{shardFailed=true}
  if(token!==session)return;
  if(a){catalog.set(code,product(code,a));retryAfter.delete(code);return}
  // Historical/server master fallback is read only for a missing/failed public record.
  const cached=await getDocFromServer(ref("ps6Catalog",code));
  if(token!==session)return;
  if(cached.exists()&&cached.data()?.name){catalog.set(code,cached.data());retryAfter.delete(code);return}
  if(shardFailed)throw Error("DB 조회 실패");
  await loadLegacy(token);if(token!==session)return;missing.add(gtin);retryAfter.delete(code)
 }catch(e){if(token===session){retryAfter.set(code,Date.now()+10000);info("약품 DB 조회 실패 · 네트워크 복구 후 다시 확인")}}
}
function pumpLookups(){
 while(lookupActive<4&&lookupQueue.length){const {gtin,code,token}=lookupQueue.shift();if(token!==session)continue;lookupActive++;
  lookupOne(gtin,code,token).finally(()=>{lookupActive--;if(token===session){lookups.delete(code);productRevision++;scheduleRender()}pumpLookups()})
 }
}
function lookup(gtin,priority=false){
 const code=kd(gtin);if(!code||catalog.has(code)||missing.has(gtin)||(retryAfter.get(code)||0)>Date.now())return;
 if(lookups.has(code)){if(priority){const i=lookupQueue.findIndex(x=>x.code===code&&x.token===session);if(i>0)lookupQueue.unshift(...lookupQueue.splice(i,1))}return}
 lookups.set(code,true);const task={gtin,code,token:session};if(priority)lookupQueue.unshift(task);else lookupQueue.push(task);pumpLookups()
}
function nameCell(gtin){const p=itemOf(gtin),v=E("div");v.append(E("div","medicine",displayDrugName(p.name)),E("div","sub",packLabel(p)+(p.cancelled?" · 취소품목":"")));return v}
function td(tr,content){const e=E("td");e.append(content instanceof Node?content:document.createTextNode(String(content??"—")));tr.append(e)}
function rowClass(o){return ({IN:"in",OUT:"out",RETURN:"return",BLOCKED:"blocked",UNDO:"undo"})[o]||""}
// Fit the entire latest medicine name to the actual width, not a character count.
let heroNameWidth=0;
function fitHeroName(){
 const name=$("hero").querySelector(".hero-name");
 if(!name||!name.clientWidth)return;
 const width=name.clientWidth;heroNameWidth=width;
 name.style.fontSize="";name.style.whiteSpace="nowrap";
 const max=parseFloat(getComputedStyle(name).fontSize),min=Math.min(max,14);
 const range=document.createRange();range.selectNodeContents(name);
 const fits=()=>range.getBoundingClientRect().width<=width;
 if(fits())return;
 // Keep the full name readable. Only exceptionally narrow screens/very long names wrap.
 name.style.fontSize=min+"px";
 if(!fits()){name.style.whiteSpace="normal";return}
 let low=min,high=max;
 for(let i=0;i<12&&high-low>.1;i++){
  const mid=(low+high)/2;name.style.fontSize=mid+"px";
  if(fits())low=mid;else high=mid;
 }
 name.style.fontSize=Math.floor(low*10)/10+"px";
}
const heroNameObserver=typeof ResizeObserver==="function"?new ResizeObserver(()=>{
 const name=$("hero").querySelector(".hero-name");
 const width=name?.clientWidth||0;
 if(width!==heroNameWidth){heroNameWidth=width;if(width)fitHeroName()}
}):null;
window.addEventListener("resize",fitHeroName);
document.fonts?.ready.then(fitHeroName);
document.fonts?.addEventListener("loadingdone",fitHeroName);
function selectionCheck(tr,id,selected,update){
 const c=E("input","row-check");c.type="checkbox";c.checked=selected.has(id);c.setAttribute("aria-label","기록 선택");tr.classList.add("selectable");tr.classList.toggle("selected-row",c.checked);
 function set(v){if(modalBusy){c.checked=selected.has(id);return}if(v)selected.add(id);else selected.delete(id);c.checked=v;tr.classList.toggle("selected-row",v);update()}
 c.onchange=()=>set(c.checked);
 tr.onclick=e=>{if(!e.target.closest("button,input"))set(!selected.has(id))};
 return c
}
function updateHistorySelection(){
 $("historySelection").hidden=!historySelected.size;
 $("historySelected").textContent=historySelected.size+"건 선택";
 $("bulkUndo").textContent="선택 취소 ("+historySelected.size+")";
 $("bulkUndo").disabled=modalBusy;
}
$("clearHistorySelection").onclick=()=>{historySelected.clear();renderLive()};
$("bulkUndo").onclick=()=>{const chosen=events.filter(e=>historySelected.has(e.id)&&historyEligible(e));if(chosen.length)confirmBatch(chosen,"history")};
function renderLive(){
 if(tab!=="live")return;
 const allRows=historyRows(),latest=latestHistoryBatch(allRows,{productKey:usageProductKey}),hero=$("hero");
 if(historyText)for(const e of allRows)lookup(e.gtin);
 const rows=allRows.filter(e=>historyMatches(e,historyText,historyKind)),display=groupedHistory(rows);
 historyTotal=display.length;const visible=display.slice(0,historyVisible);
 const searching=!!historyText&&allRows.some(e=>{const code=kd(e.gtin);return code&&!catalog.has(code)&&!missing.has(e.gtin)});
 if(latest)lookup(latest.gtin,true);for(const g of visible)for(const gtin of new Set(g.items.map(e=>e.gtin)))lookup(gtin);
 const label=g=>outcomeLabels[g.outcome]||g.outcome;
 const quantity=(g,tag,cls)=>{
  const units=["IN","OUT","RETURN"].includes(g.outcome),node=E(tag,cls);
  node.append(document.createTextNode(String(units?g.count:g.items.length)),E("span","quantity-unit",units?"개":"건"));
  return node
 };
 const hs=JSON.stringify([historyDay,historyLoading,historyError,latest?.id,latest?.latest.id,latest?.count,latest?.items.map(e=>e.id),latest&&productSignature(latest.gtin)]);
 if(hs!==heroSignature){
  heroSignature=hs;heroNameObserver?.disconnect();heroNameWidth=0;hero.replaceChildren();hero.className="hero "+(latest?rowClass(latest.outcome):"hero-empty");
  if(latest){const p=itemOf(latest.gtin),ident=E("div","hero-ident"),name=E("strong","hero-name",displayDrugName(p.name));name.title=displayDrugName(p.name);ident.append(name,E("div","hero-pack",packLabel(p)));
   const total=E("div","hero-recent-total");total.append(E("span","hero-recent-label","이번 처리"),quantity(latest,"strong","hero-quantity"));
   hero.append(E("span","hero-kind",label(latest)),ident,total);hero.onclick=()=>openHistoryDetail(latest,false,"",true);
   if(historyDay!==dayOf())hero.classList.add("historic");fitHeroName();heroNameObserver?.observe(ident)
  }else{hero.onclick=null;hero.append(historyLoading?"처리내역 조회 중":historyError?"처리내역 조회 실패":historyDay===dayOf()?"스캔 대기 중":"선택한 날짜의 처리내역 없음")}
 }
 const tbody=$("history");
 reconcile(tbody,historyNodes,visible,g=>g.id,g=>JSON.stringify([g.outcome,g.count,g.items.length,[...new Set(g.items.map(e=>usageProductKey(e.gtin)))],...productSignature(g.gtin)]),g=>{
   const tr=E("tr",rowClass(g.outcome)+" history-product-row"),names=new Set(g.items.map(i=>usageProductKey(i.gtin)));
   td(tr,label(g));td(tr,names.size===1?nameCell(g.gtin):E("strong","medicine",names.size+"품목 · 작업 묶음"));
   const qty=quantity(g,"div","history-quantity");if(g.items.length>g.count&&["IN","OUT","RETURN"].includes(g.outcome))qty.append(E("span","sub","취소 "+(g.items.length-g.count)+"개"));td(tr,qty);
   td(tr,btn("상세 ›",()=>openHistoryDetail(g),"history-detail-button"));return tr
 },(tr,g)=>{tr.onclick=e=>{if(!e.target.closest("button,input"))openHistoryDetail(g)};tr.querySelector("button").onclick=()=>openHistoryDetail(g)});
 if(!rows.length){const tr=E("tr"),cell=E("td","history-empty",historyLoading?"조회 중…":historyError?"조회 실패 · 새로고침하거나 날짜를 다시 선택하세요.":searching?"약품명 확인 중…":historyText||historyKind!=="all"?"검색 결과 없음":"선택한 날짜에 처리내역이 없습니다.");cell.colSpan=4;tr.append(cell);tbody.append(tr)}
 $("liveInfo").textContent=historyLoading?"조회 중":historyError?"조회 실패":(historyText||historyKind!=="all")?("검색 "+rows.length+" / "+allRows.length+"건"+(searching?" · 확인 중":"")):(historyDay===dayOf()?"오늘 ":"선택일 ")+allRows.length+"건";
 $("historyMoreBar").hidden=display.length<=historyVisible;$("historyShown").textContent=visible.length+" / "+display.length+"개 묶음 표시";
 if(modalType==="history-detail"&&!modalBusy)renderHistoryDetail();
}
function bucket(d,threshold){return d===null?0:d<0?2:d<=threshold?1:0}
function updateStockStat(cache,id,next){
 const old=cache.map.get(id);
 if(old){const b=bucket(old.days,cache.period);if(b===1)cache.soon--;if(b===2)cache.expired--;cache.map.delete(id)}
 if(next){const value={...next,days:daysCached(next.expiry)},b=bucket(value.days,cache.period);cache.map.set(id,value);if(b===1)cache.soon++;if(b===2)cache.expired++}
 cache.ds=null
}
function applyStockChanges(change){
 syncDay();
 if(change.replace){stockById.clear();for(const row of change.rows)stockById.set(row.id,row);stockComputed=null}
 else for(const [id,next] of change.changes){if(next)stockById.set(id,next);else stockById.delete(id);if(stockComputed)updateStockStat(stockComputed,id,next)}
 units=[...stockById.values()];stockRevision++;
 if(stockComputed)stockComputed.rev=stockRevision;stockGroupsCache=null;
 if(tab==="stock")renderStock();if(tab==="usage")scheduleRender();if(modalType==="detail"&&!modalBusy)renderDetail();
}
function stockSyncStatus(state){
 stockSyncState=state;
 if(state.live)connected.add("stock");else connected.delete("stock");
 const mode=({loading:"저장 재고 확인 중",cached:"마지막 저장 재고 · 서버 확인 중",bootstrap:"전체 재고 동기화 중",syncing:"변경분 동기화 중",delta:"변경분 실시간 동기화",fallback:"전체 실시간 조회 모드",error:"재고 동기화 실패"})[state.mode]||"재고 확인 중";
 const stampText=state.savedAt?(" · 기기 저장 "+timeFmt.format(new Date(state.savedAt))):"";
 $("stockSyncInfo").textContent=(state.note||mode)+stampText;
 $("stockSyncSettings").textContent=mode+" · "+state.count+"통 · 이번 수신 "+state.received+"건"+stampText+(state.note?" · "+state.note:"")+(state.cache?"":" · 기기 저장 사용 불가");
 $("stockResync").disabled=["loading","bootstrap"].includes(state.mode);
 status();renderWarnings();if(tab==="usage")scheduleRender();
}
function startStockSync(){
 const token=session,base=collection(db,"ps6Units"),fullQ=query(base,where("state","==","STOCK"));
 const row=d=>({...d.data(),id:d.id});
 const adapt=s=>({fromCache:s.metadata.fromCache,pending:s.metadata.hasPendingWrites,get rows(){return s.docs.map(row)},get changes(){return s.docChanges().map(c=>({id:c.doc.id,row:row(c.doc),removed:c.type==="removed"}))}});
 const transport={
  latest:async()=>{const s=await getDocsFromServer(query(base,orderBy("updatedAt","desc"),limit(1)));return s.docs[0]?.data()?.updatedAt||null},
  full:async()=>{const s=await getDocsFromServer(fullQ);if(s.metadata.fromCache||s.metadata.hasPendingWrites)throw Error("서버 확인 필요");return s.docs.map(row)},
  watch:(cursor,next,error)=>{const q=cursor?query(base,where("updatedAt",">=",new Timestamp(cursor.seconds,cursor.nanoseconds)),orderBy("updatedAt")):query(base,orderBy("updatedAt"));return onSnapshot(q,{includeMetadataChanges:true},s=>next(adapt(s)),error)},
  watchFull:(next,error)=>onSnapshot(fullQ,{includeMetadataChanges:true},s=>next(adapt(s)),error)
 };
 stockSync=new StockSync({cache:new StockCache(stockCacheName,(s,n)=>new Timestamp(s,n)),transport,onRows:c=>{if(token===session)applyStockChanges(c)},onStatus:s=>{if(token===session)stockSyncStatus(s)}});
 stockSync.start();
}
$("stockResync").onclick=()=>{if(!stockSync||modalBusy)return;if(confirm("서버에서 전체 재고를 다시 조회해 패드 저장본을 정리할까요? Firebase 데이터는 변경하지 않습니다."))stockSync.start(true)};
function stockStats(){
 syncDay();
 if(!stockComputed||stockComputed.rev!==stockRevision||stockComputed.period!==period){
  stockComputed={rev:stockRevision,period,map:new Map(),ds:null,soon:0,expired:0};
  for(const u of units)updateStockStat(stockComputed,u.id,u)
 }
 if(!stockComputed.ds)stockComputed.ds=[...stockComputed.map.values()];
 return stockComputed
}
function renderStock(){
 if(tab!=="stock")return;
 const {ds,soon,expired}=stockStats();$("totalStock").textContent=ds.length+"통";$("soonStock").textContent=soon+"통";$("expiredStock").textContent=expired+"통";
 // All product names are resolved so searches include items outside the visible window.
 for(const g of new Set(ds.map(u=>u.gtin)))lookup(g);
 const q=$("stockSearch").value.trim().toLowerCase();
 const groupKey=JSON.stringify([stockRevision,dayKey,period,filter,q,q?productRevision:0]);
 if(!stockGroupsCache||stockGroupsCache.key!==groupKey){
  const chosen=ds.filter(u=>filter==="all"||filter==="soon"&&u.days!==null&&u.days>=0&&u.days<=period||filter==="expired"&&u.days!==null&&u.days<0).filter(u=>!q||[u.gtin,kd(u.gtin),itemOf(u.gtin).name,displayDrugName(itemOf(u.gtin).name)].join(" ").toLowerCase().includes(q));
  stockGroupsCache={key:groupKey,groups:groupStock(chosen)}
 }
 const groups=stockGroupsCache.groups,visible=groups.slice(0,stockVisible);stockTotal=groups.length;
 $("stockFilter").textContent=(filter==="all"?"전체":filter==="soon"?"임박 "+period+"일 이내":"경과")+(q&&ds.some(u=>!catalog.has(kd(u.gtin))&&!missing.has(u.gtin))?" · 약품명 조회 중":"");
 document.querySelectorAll("[data-filter]").forEach(b=>b.classList.toggle("selected",b.dataset.filter===filter));
 reconcile($("stockRows"),stockNodes,visible,g=>g.gtin,g=>JSON.stringify([g.units.length,g.expiry,verdict(daysCached(g.expiry),period),...productSignature(g.gtin)]),g=>{const s=verdict(daysCached(g.expiry),period),tr=E("tr",s==="SOON"?"soon":s==="EXPIRED"?"expired":"");td(tr,nameCell(g.gtin));td(tr,g.units.length+"통");td(tr,g.expiry||"미확인");td(tr,labels[s]);td(tr,btn("상세",()=>stockDetail(g)));return tr},(tr,g)=>{tr.querySelector("button").onclick=()=>stockDetail(g)});
 $("stockMoreBar").hidden=groups.length<=stockVisible;$("stockShown").textContent=visible.length+" / "+groups.length+"품목 표시";
}
function showModal(type,content){modalType=type;$("modalContent").classList.toggle("stock-detail",["detail","history-detail"].includes(type));$("modalContent").replaceChildren(...content);$("modal").hidden=false}
function closeModal(){if(modalBusy)return;modalType="";detailSelected.clear();detailGtin=null;detailIds=null;historyDetailSelected.clear();historyDetailKey=null;historyDetailIds=null;historyDetailSignature=null;$("modal").hidden=true;renderWarnings()}
function stockDetail(g){
 detailGtin=g.gtin;detailIds=new Set(g.units.map(u=>u.id));detailSelected.clear();renderDetail()
}
function currentDetailUnits(){return units.filter(u=>u.gtin===detailGtin&&detailIds?.has(u.id)).sort((a,b)=>a.expiry.localeCompare(b.expiry))}
function renderDetail(){
 const rows=currentDetailUnits(),valid=new Set(rows.filter(u=>!u.reservation).map(u=>u.id));for(const id of detailSelected)if(!valid.has(id))detailSelected.delete(id);
 const title=E("div","detail-title");title.append(E("h2","",displayDrugName(itemOf(detailGtin).name)),E("p","sub",packLabel(itemOf(detailGtin))+" · "+rows.length+"통"));
 const toolbar=E("div","detail-toolbar"),count=E("strong"),clear=btn("선택 해제",()=>{detailSelected.clear();renderDetail()}),bulk=btn("선택 삭제",()=>{const chosen=currentDetailUnits().filter(u=>detailSelected.has(u.id)&&!u.reservation);if(chosen.length)confirmBatch(chosen,"detail")},"danger");
 function update(){count.textContent=detailSelected.size+"통 선택";bulk.textContent="선택 삭제 ("+detailSelected.size+")";bulk.disabled=!detailSelected.size||modalBusy;clear.disabled=!detailSelected.size||modalBusy}
 toolbar.append(count,clear,bulk,btn("닫기",closeModal));
 const wrap=E("div","detail-scroll"),t=E("table","detailtable"),thead=E("thead"),h=E("tr"),tbody=E("tbody");for(const n of ["제조번호","일련번호","사용기한","입고처","입고일","선택 / 삭제"])h.append(E("th","",n));thead.append(h);t.append(thead,tbody);wrap.append(t);
 for(const u of rows){const r=E("tr");for(const s of [u.lot||"—",u.serial||(u.tracking==="MANUAL"?"수량 관리":"—"),u.expiry,u.supplier,asTime(u.inDate)])td(r,s);
 const b=E("div","row-actions");if(!u.reservation){b.append(selectionCheck(r,u.id,detailSelected,update),btn("삭제",()=>confirmBatch([u],"detail"),"danger-outline"))}else b.append(E("span","sub","승인 대기"));td(r,b);tbody.append(r)}
 if(!rows.length){const r=E("tr"),cell=E("td","","남은 재고가 없습니다.");cell.colSpan=6;r.append(cell);tbody.append(r)}
 update();showModal("detail",[title,toolbar,wrap])
}
function renderReturns(){const root=$("returnContent"),first=returns[0],sig=JSON.stringify([returns.length,first?.id,first?.expiry,first?.supplier,first?.outcome,dayOf(),warningDays,modalBusy,first&&productSignature(first.gtin)]);if(sig===returnSignature&&root.childNodes.length)return;returnSignature=sig;root.replaceChildren();$("pendingCount").textContent=returns.length?String(returns.length):"";if(!returns.length){root.append("반품 모드에서 QR을 스캔하세요.");return}
 const e=returns[0],d=remaining(e.expiry),s=verdict(d,warningDays);root.append(E("span","tag","반품 확정 대기 · "+returns.length+"건"),E("h2","",displayDrugName(itemOf(e.gtin).name)+"  "+packLabel(itemOf(e.gtin))));
 const grid=E("div","returngrid"),supplier=E("div"),expiry=E("div",s==="EXPIRED"?"expired":s==="SOON"?"soon":"ok");supplier.append(E("div","","반품 거래처"),E("strong","",e.supplier||"거래처 미확인"),E("div","","입고일 "+asTime(e.inDate)));expiry.append(E("div","",labels[s]),E("strong","",d===null?"미확인":d<0?Math.abs(d)+"일 경과":"D-"+d),E("div","","사용기한 "+e.expiry));grid.append(supplier,expiry);root.append(grid,E("p","sub","LOT "+(e.lot||"없음")+"  |  SN "+(e.serial||"없음")+"  |  "+e.device));
 const actions=E("div","returnactions");actions.append(btn("취소",()=>finishReturn(e,false)),btn("반품 확정",()=>finishReturn(e,true)));if(e.outcome==="PENDING_UNKNOWN"){actions.lastElementChild.disabled=true;root.append(E("p","sub","입고 기록 없음 · 반품 확정 불가"))}if(modalBusy)for(const b of actions.children)b.disabled=true;root.append(actions)
}
async function finishReturn(e,confirm){if(modalBusy)return;modalBusy=true;renderReturns();try{await runTransaction(db,async tx=>{const er=ref("ps6Events",e.id),ur=ref("ps6Units",e.unitId),es=await tx.get(er),us=await tx.get(ur);const ev={id:e.id,...es.data()},u=us.data();if(ev.outcome==="PENDING_UNKNOWN"&&!confirm){tx.update(er,{outcome:"CANCELLED",updatedAt:serverTimestamp()});return}if(!canReturn(ev,u))throw Error("이미 처리됐거나 재고가 변경되었습니다");tx.update(er,{outcome:confirm?"RETURN":"CANCELLED",updatedAt:serverTimestamp()});tx.update(ur,{state:confirm?"RETURNED":"STOCK",reservation:"",lastEvent:confirm?e.id:u.lastEvent,updatedAt:serverTimestamp()})});info(confirm?"반품 확정 완료":"반품 요청 취소")}
 catch(err){info("반품 처리 실패: "+err.message)}finally{modalBusy=false;renderReturns()}}
function askUndo(e){showModal("undo",[E("h2","","처리 취소"),nameCell(e.gtin),E("p","",outcomeLabels[e.outcome]+" 처리 기록을 취소할까요? 완료된 후속 작업이 남아 있거나 승인 대기 중이면 취소할 수 없습니다."),btn("닫기",closeModal),btn("취소 확정",()=>undo(e),"primary")])}
// Reuse the existing audit-preserving undo transaction for both screens.
const sameStamp=(a,b)=>!!a&&!!b&&typeof a.isEqual==="function"&&a.isEqual(b);
async function undoRecord(e,expectedUnit=null){
 await runTransaction(db,async tx=>{
 const er=ref("ps6Events",e.id),ur=ref("ps6Units",e.unitId),es=await tx.get(er),us=await tx.get(ur);
 if(!es.exists()||!us.exists())throw Error("처리 기록 또는 재고 없음");
 const ev={id:e.id,...es.data()},u=us.data();let lastUndo=null,reversed=null;
 if(ev.unitId!==e.unitId)throw Error("재고 정보 불일치");
 if(expectedUnit&&(u.state!=="STOCK"||u.reservation||u.lastEvent!==expectedUnit.lastEvent||!sameStamp(u.inDate,expectedUnit.inDate)))throw Error("재고 상태 변경 · 다시 선택하세요");
 if(ev.outcome==="IN"&&u.state==="STOCK"&&!u.reservation&&u.lastEvent&&u.lastEvent!==ev.id){
  const ls=await tx.get(ref("ps6Events",u.lastEvent));
  if(ls.exists()){lastUndo={...ls.data(),id:ls.id};if(lastUndo.outcome==="UNDO"&&lastUndo.originalEvent){const rs=await tx.get(ref("ps6Events",lastUndo.originalEvent));if(rs.exists())reversed={...rs.data(),id:rs.id}}}
 }
 if(!canUndo(ev,u,lastUndo,reversed))throw Error("이미 취소되었거나 후속 작업 / 승인 대기가 존재합니다");
 const rr=doc(collection(db,"ps6Events"));
 tx.set(rr,{...ev,id:rr.id,outcome:"UNDO",mode:"UNDO",undone:false,originalEvent:e.id,acknowledged:true,updatedAt:serverTimestamp()});
 tx.update(er,{undone:true,undoAt:serverTimestamp(),undoEvent:rr.id,acknowledged:true});
 tx.update(ur,{state:ev.outcome==="IN"?"VOID":"STOCK",reservation:"",lastEvent:rr.id,updatedAt:serverTimestamp()})
 })
}
async function undo(e){if(modalBusy)return;modalBusy=true;try{await undoRecord(e);historySelected.delete(e.id);info("처리 취소 완료")}catch(err){info("취소 실패: "+err.message)}finally{modalBusy=false;closeModal();renderLive()}}
async function originalReceipt(u){
 // Only the active admission cycle is eligible, even when an OUT/RETURN was undone.
 const current=await getDocFromServer(ref("ps6Events",u.lastEvent));
 if(current.exists()&&current.data().outcome==="IN"&&!current.data().undone&&current.data().unitId===u.id&&sameStamp(current.data().inDate,u.inDate))return {id:current.id,unitId:u.id};
 const result=await getDocsFromServer(query(collection(db,"ps6Events"),where("unitId","==",u.id)));
 const matches=result.docs.filter(d=>{const e=d.data();return e.outcome==="IN"&&!e.undone&&sameStamp(e.inDate,u.inDate)});
 if(matches.length!==1)throw Error("유효한 원래 입고 기록을 찾을 수 없습니다");
 return {id:matches[0].id,unitId:u.id}
}
function confirmBatch(items,kind){
 if(modalBusy||!items.length)return;const detail=kind==="detail";
 const inHistory=kind==="history-detail",goBack=()=>detail?renderDetail():inHistory?renderHistoryDetail(true):closeModal();
 const operation=inHistory?items[0].outcome:null,label=operation?outcomeLabels[operation]+" 취소":"일괄 처리 취소";
 const effect=operation==="IN"?"개의 입고를 취소합니다. 해당 수량은 재고에서 제외됩니다.":operation==="OUT"||operation==="RETURN"?"개의 "+outcomeLabels[operation]+"를 취소합니다. 해당 수량은 재고로 복구됩니다.":"건의 처리 기록을 취소할까요?";
 showModal("batch-confirm",[E("h2","",detail?"재고 삭제":label),E("p","",items.length+(detail?"통을 재고에서 제외할까요?":effect)),E("p","sub","취소 이력을 남기며, 이후 작업이 있거나 승인 대기 중인 항목은 제외합니다."),btn("돌아가기",goBack),btn(detail?"삭제 확정":inHistory?label+" 확정":"취소 확정",()=>runBatch(items,kind),"danger")]);
}
async function runBatch(items,kind){
 if(modalBusy)return;modalBusy=true;const token=session,detail=kind==="detail",failed=[];let ok=0;
 const progress=E("p","","0 / "+items.length+" 처리 중…");showModal("batch-running",[E("h2","","처리 중"),progress,E("p","sub","완료될 때까지 화면을 닫지 마세요.")]);
 for(let i=0;i<items.length;i++){
  const e=items[i];if(token!==session)break;
  try{if(detail){const original=await originalReceipt(e);await undoRecord(original,e);detailSelected.delete(e.id);detailIds?.delete(e.id)}else{await undoRecord(e);locallyUndone.add(e.id);historySelected.delete(e.id);historyDetailSelected.delete(e.id)}ok++}
  catch(err){failed.push({e,message:err.message})}
  progress.textContent=(i+1)+" / "+items.length+" 처리 중…";
 }
 modalBusy=false;if(token!==session)return;
 const result=ok+"건 완료"+(failed.length?", "+failed.length+"건 제외/실패":"");
 info(result);renderLive();
 const content=[E("h2","","처리 결과"),E("p","",result)];
 if(failed.length){const list=E("ul","batch-errors");for(const f of failed)list.append(E("li","",displayDrugName(itemOf(f.e.gtin).name)+" · "+(f.e.serial||f.e.id)+" · "+f.message));content.push(list)}
 content.push(btn("확인",()=>{if(detail)renderDetail();else if(kind==="history-detail")renderHistoryDetail(true);else closeModal()},"primary"));showModal("batch-result",content)
}
let outApprovalBusy=false, outApprovalError="";
function clearWarning(id){
 warnings=warnings.filter(w=>w.id!==id);warningId="";warningSignature=null;outApprovalError="";
 if(modalType==="warning"){modalType="";$("modal").hidden=true}
}
async function finishOut(e,approve){
 if(modalBusy||outApprovalBusy||!connected.has("alerts")||!navigator.onLine)return;
 const token=session;modalBusy=true;outApprovalBusy=true;outApprovalError="";renderWarnings();
 try{
  await runTransaction(db,async tx=>{
   const er=ref("ps6Events",e.id),ur=ref("ps6Units",e.unitId),es=await tx.get(er),us=await tx.get(ur);
   if(!es.exists()||!us.exists())throw Error("처리 기록 또는 재고를 찾을 수 없습니다.");
   const p=outApprovalTransition({id:e.id,...es.data()},us.data(),approve);
   tx.update(er,{...p.event,updatedAt:serverTimestamp(),ackAt:serverTimestamp()});
   tx.update(ur,{...p.unit,updatedAt:serverTimestamp()});
  });
  if(token===session){clearWarning(e.id);info(approve?"출고 승인 완료 · 재고 차감":"출고 취소 완료 · 재고 유지")}
 }catch(err){if(token===session){outApprovalError="처리 실패: "+err.message;info(outApprovalError)}}
 finally{outApprovalBusy=false;modalBusy=false;if(token===session){warningSignature=null;renderWarnings()}}
}
function renderWarnings(){
 const pending=warnings.filter(e=>e.outcome==="PENDING_OUT").length;
 $("outPending").hidden=!pending;$("outPending").textContent="출고 대기 "+pending+"통";
 const e=warnings.find(e=>e.outcome==="PENDING_OUT")||warnings[0];
 if(e?.outcome==="PENDING_OUT")announceOut(e);
 if(modalType&&modalType!=="warning")return;
 if(e)lookup(e.gtin,true);
 if(!e){warningSignature=null;outApprovalError="";if(modalType==="warning"){modalType="";$("modal").hidden=true}warningId="";return}
 const online=connected.has("alerts")&&navigator.onLine,request=e.outcome==="PENDING_OUT",d=remaining(e.expiry),expired=e.status==="EXPIRED"||d===null||d<0;
 const sig=JSON.stringify([e.id,e.expiry,e.status,e.outcome,dayOf(),online,modalBusy,outApprovalError,pending,...productSignature(e.gtin)]);
 if(warningId!==e.id){warningId=e.id;outApprovalError="";if(!request)play()}
 if(request)announceOut(e);
 if(modalType==="warning"&&sig===warningSignature)return;warningSignature=sig;
 const s=expired?"expired":"soon",g=E("div","alertgrid"),n=E("div");
 n.append(E("strong","",displayDrugName(itemOf(e.gtin).name)),E("p","",packLabel(itemOf(e.gtin))),E("div","sub","사용기한 "+e.expiry));
 if(request)n.append(E("div","sub","입고처 "+(e.supplier||"미확인")+" · 일련번호 "+(e.serial||"없음")));
 g.append(n,E("div","days "+s,d===null?"미확인":d<0?Math.abs(d)+"일 경과":"D-"+d));
 if(request){
  const actions=E("div","out-approval-actions"),cancel=btn("출고 취소",()=>finishOut(e,false),"danger"),approve=btn("출고 승인",()=>finishOut(e,true),"primary");
  cancel.disabled=modalBusy||!online;approve.disabled=cancel.disabled||expired;
  actions.append(cancel,approve);
  showModal("warning",[E("div","alerttitle "+s,expired?"유효기간 경과 · 출고 불가":"유효기간 임박 · 출고 승인"),g,
   E("p","",expired?"출고할 수 없습니다. 요청을 취소하세요.":"사용기한을 확인한 후 출고하시겠습니까? 승인 전에는 재고가 차감되지 않습니다."),
   E("div","sub","승인 기준 "+(e.approvalDays??90)+"일 이하 · 대기 "+pending+"통"),E("p","sub",!online?"서버 연결을 확인하세요.":outApprovalBusy?"처리 중…":outApprovalError),actions]);return;
 }
 const acknowledge=btn("확인",async()=>{try{await updateDoc(ref("ps6Events",e.id),{acknowledged:true,ackAt:serverTimestamp()});clearWarning(e.id);renderWarnings()}catch(err){info("경고 확인 실패: "+err.code)}},"primary");acknowledge.disabled=!online||modalBusy;
 showModal("warning",[E("div","alerttitle "+s,e.status==="EXPIRED"?"유효기간 경과 · 출고 차단":"유효기간 임박"),g,E("p","",e.status==="EXPIRED"?"출고되지 않았습니다. 약품을 확인하세요.":"이미 처리된 출고 경고 기록입니다."),acknowledge])
}
$("outPending").onclick=()=>{if(!modalBusy&&(!modalType||modalType==="warning")){warningSignature=null;renderWarnings()}};
let usageDay=dayOf(),usageFollow=true,usageSource="",usageUnsub=null,usageGeneration=0,usageReady=false,usageError="",usageEvents=[],usageOriginals=new Map(),usageRequested=new Set(),usageSort="current",usageAsc=true;
const usageRowsCache=new Map();
function usageControls(){
 const today=dayOf();
 $("usageDate").max=today;$("usageDate").value=usageDay;
 $("usageNext").disabled=usageDay>=today;
 $("usageToday").classList.toggle("is-today",usageDay===today);
 $("usageToday").setAttribute("aria-pressed",String(usageDay===today));
}
function stopUsage(){
 usageGeneration++;usageUnsub?.();usageUnsub=null;usageSource="";usageReady=false;usageError="";usageEvents=[];usageOriginals.clear();usageRequested.clear();
}
function usageSubscribe(){
 if(tab!=="usage"||!auth.currentUser)return;
 const source=usageDay===dayOf()&&historyDay===usageDay?"shared":"range:"+usageDay;
 if(source===usageSource)return;
 stopUsage();usageSource=source;
 if(source==="shared"){scheduleRender();return}
 const token=session,generation=usageGeneration,{start}=dayBounds(usageDay);
 const q=query(collection(db,"ps6Events"),where("updatedAt",">=",start),orderBy("updatedAt","desc"));
 usageUnsub=onSnapshot(q,{includeMetadataChanges:true},s=>{
  if(token!==session||generation!==usageGeneration)return;
  usageReady=!s.metadata.fromCache&&!s.metadata.hasPendingWrites;
  usageEvents=unpack(s);usageError="";scheduleRender();
 },e=>{if(token!==session||generation!==usageGeneration)return;usageReady=false;usageError=e.code||"조회 실패";scheduleRender()});
}
function refreshUsageDay(){
 if(usageFollow&&usageDay!==dayOf())usageDay=dayOf();
 usageControls();usageSubscribe();
}
function chooseUsageDay(day){
 if(!dayBounds(day)||day>dayOf()){usageControls();return}
 usageFollow=day===dayOf();usageDay=day;
 if(usageError)stopUsage();
 refreshUsageDay();renderUsage();
}
function usageMessage(message){
 usageRowsCache.clear();const tr=E("tr"),td=E("td","usage-empty",message);td.colSpan=4;tr.append(td);$("usageRows").replaceChildren(tr);
}
function renderUsage(){
 if(tab!=="usage")return;
 refreshUsageDay();
 const today=usageDay===dayOf(),shared=usageSource==="shared";
 $("usageCurrentLabel").title=today?"실시간 전체 재고":"선택 날짜 종료 시점의 전체 재고";
 for(const b of document.querySelectorAll("[data-usage-sort]")){
  const k=b.dataset.usageSort,label=({name:"약품명 / 규격",opening:"시작 재고",used:"사용량",current:"남은 재고"})[k];
  b.textContent=label+(usageSort===k?(usageAsc?" ↑":" ↓"):"");b.parentElement.setAttribute("aria-sort",usageSort===k?(usageAsc?"ascending":"descending"):"none");
 }
 const error=shared?historyError:usageError;
 if(error){$("usageInfo").textContent="조회 실패";usageMessage("날짜를 다시 선택해 주세요. ("+error+")");return}
 if(!navigator.onLine||!stockSyncState?.live||!(shared?connected.has("events")&&!historyLoading:usageReady)){
  $("usageInfo").textContent="서버 확인 중";usageMessage("재고와 처리내역 동기화 중…");return
 }
 const {start,end}=dayBounds(usageDay);
 const result=dailyUsage(units,shared?events:usageEvents,start,end,{originals:usageOriginals,today,productKey:usageProductKey});
 const token=session,generation=usageGeneration;
 for(const id of result.missingOriginals)if(!usageRequested.has(id)){
  usageRequested.add(id);
  getDocFromServer(ref("ps6Events",id)).then(s=>{
   if(token===session&&generation===usageGeneration&&s.exists())usageOriginals.set(id,{...s.data(),id:s.id});
  }).catch(()=>{}).finally(()=>{if(token===session&&generation===usageGeneration)scheduleRender()});
 }
 for(const r of result.rows)lookup(r.gtin,true);
 const q=normHistory($("usageSearch").value);
 const filtered=result.rows.filter(r=>{const p=itemOf(r.gtin);return [p.name,displayDrugName(p.name),packLabel(p),...r.codes,...r.codes.map(kd)].some(v=>normHistory(v).includes(q))});
 filtered.sort((a,b)=>{
  const av=usageSort==="name"?displayDrugName(itemOf(a.gtin).name):a[usageSort],bv=usageSort==="name"?displayDrugName(itemOf(b.gtin).name):b[usageSort];
  if(av==null||bv==null)return av==null?(bv==null?0:1):-1;
  const cmp=typeof av==="string"?av.localeCompare(bv,"ko"):av-bv;
  return (usageAsc?cmp:-cmp)||a.gtin.localeCompare(b.gtin);
 });
 const watchCount=result.rows.filter(r=>r.level==="watch").length,criticalCount=result.rows.filter(r=>r.level==="critical").length;
 $("usageInfo").replaceChildren(document.createTextNode((q?filtered.length+" / ":"")+result.rows.length+"품목 · "),E("span","usage-watch-label","주의 "+watchCount),document.createTextNode(" · "),E("span","usage-critical-label","부족 "+criticalCount));
 if(result.rows.some(r=>r.uncertain))$("usageInfo").append(" · 일부 수량 확인 필요");
 $("usageInfo").title="주의: 4~9통 · 부족: 3통 이하 또는 10통 미만이며 시작 재고 대비 30% 미만";
 if(!filtered.length){usageMessage(q?"검색 결과가 없습니다.":"해당 날짜의 출고 약품이 없습니다.");return}
 if(!usageRowsCache.size)$("usageRows").replaceChildren();
 reconcile($("usageRows"),usageRowsCache,filtered,r=>r.key,r=>JSON.stringify([r,productSignature(r.gtin)]),r=>{
  const tr=E("tr",r.level==="critical"?"usage-low":r.level==="watch"?"usage-watch":"");td(tr,nameCell(r.gtin));
  td(tr,r.opening===null?"—":r.opening+"통");td(tr,r.used+"통");
  const current=E("div","",r.current===null?"—":r.current+"통");
  if(r.ratio!==null)current.append(E("span","usage-ratio",r.ratio<.3&&Math.round(r.ratio*100)===30?"30% 미만":Math.round(r.ratio*100)+"%"));
  td(tr,current);return tr;
 });
}
$("usageDate").onchange=()=>chooseUsageDay($("usageDate").value);
$("usagePrev").onclick=()=>chooseUsageDay(shiftDay(usageDay,-1));
$("usageNext").onclick=()=>chooseUsageDay(shiftDay(usageDay,1));
$("usageToday").onclick=()=>chooseUsageDay(dayOf());
$("usageSearch").oninput=renderUsage;
for(const b of document.querySelectorAll("[data-usage-sort]"))b.onclick=()=>{const k=b.dataset.usageSort;usageAsc=usageSort===k?!usageAsc:k!=="used";usageSort=k;renderUsage()};
usageControls();

function render(){
 if(!auth.currentUser)return;
 if(warnings[0])lookup(warnings[0].gtin,true);
 if(returns[0])lookup(returns[0].gtin,true);
 if(tab==="live")renderLive();else if(tab==="stock")renderStock();else if(tab==="returns")renderReturns();else if(tab==="usage")renderUsage();
 $("pendingCount").textContent=returns.length?String(returns.length):"";renderWarnings();$("catCount").textContent=catalog.size.toLocaleString()
}
$("stockSearch").oninput=()=>{resetStockWindow();renderStock()};document.querySelectorAll("[data-filter]").forEach(b=>b.onclick=()=>{filter=b.dataset.filter;resetStockWindow();renderStock()});$("period").onchange=()=>{period=Number($("period").value);$("customPeriod").value="";filter="soon";resetStockWindow();renderStock()};$("customPeriod").oninput=()=>{const d=Number($("customPeriod").value);if(d>=1&&d<=730){period=d;filter="soon";resetStockWindow();renderStock()}};
function renderSuppliers(){const root=$("suppliers");root.replaceChildren(...suppliers.map((s,i)=>{const r=E("div","supplierrow"+(s.active===false?" inactive":""));r.append(E("strong","",s.name),btn("↑",()=>changeSupplier("up",i)),btn("↓",()=>changeSupplier("down",i)),btn("수정",()=>changeSupplier("edit",i)),btn(s.active===false?"사용 재개":"사용 중지",()=>changeSupplier("toggle",i)));return r}))}
async function changeSupplier(action,i){let name="";if(action==="add")name=$("supplierName").value.trim();if(action==="edit")name=(prompt("입고처 이름",suppliers[i].name)||"").trim();if(["add","edit"].includes(action)&&!name)return;
 try{await runTransaction(db,async tx=>{const r=ref("ps6Settings","main"),s=await tx.get(r),a=(s.data()?.suppliers||defaults).map(x=>({...x}));if(action!=="add"&&a[i]?.id!==suppliers[i]?.id)throw Error("목록이 변경되었으니 다시 시도하세요");if(action==="add")a.push({id:crypto.randomUUID(),name,active:true});if(action==="edit")a[i].name=name;if(action==="toggle")a[i].active=a[i].active===false;if(action==="up"&&i>0)[a[i-1],a[i]]=[a[i],a[i-1]];if(action==="down"&&i<a.length-1)[a[i],a[i+1]]=[a[i+1],a[i]];if(a.some((x,j)=>a.some((y,k)=>k!==j&&x.name===y.name)))throw Error("동일 이름이 있습니다");tx.set(r,{suppliers:a},{merge:true})});$("supplierName").value=""}catch(e){info("입고처 변경 실패: "+e.message)}}
$("addSupplier").onclick=()=>changeSupplier("add");$("saveWarning").onclick=async()=>{const d=Number($("warningDays").value);if(!Number.isInteger(d)||d<0||d>730)return info("0~730일을 입력하세요.");try{await setDoc(ref("ps6Settings","main"),{warningDays:d},{merge:true});info("경고 기준 저장 완료 · 스마트폰은 다음 작업에서 갱신")}catch(e){info("저장 실패: "+e.code)}};
$("saveOutApproval").onclick=async()=>{const raw=$("outApprovalDays").value.trim(),d=Number(raw);if(!raw||!Number.isInteger(d)||d<0||d>730)return info("0~730일을 입력하세요.");try{await setDoc(ref("ps6Settings","main"),{outApprovalDays:d},{merge:true});info("출고 승인 기준 저장 완료 · "+d+"일 이하")}catch(e){info("저장 실패: "+e.code)}};
function listen(q,key,fn){const token=session;let first=true;subs.push(onSnapshot(q,{includeMetadataChanges:true},s=>{
 if(token!==session)return;const was=connected.has(key);if(!s.metadata.fromCache)connected.add(key);else connected.delete(key);status();
 const changed=first||!s.docChanges||s.docChanges().length>0;first=false;if(!changed&&was===connected.has(key))return;
 fn(s);
 if(key==="alerts"){if(warnings[0])lookup(warnings[0].gtin,true);renderWarnings()}
 else if(key==="returns"){if(returns[0])lookup(returns[0].gtin,true);$("pendingCount").textContent=returns.length?String(returns.length):"";if(tab==="returns")renderReturns()}
 else if(key==="stock"&&tab==="stock")renderStock()
 },e=>{if(token!==session)return;connected.delete(key);status();if(key==="alerts")renderWarnings();info("실시간 조회 실패: "+key+" "+e.code)}))}
const unpack=s=>s.docs.map(d=>({id:d.id,...d.data()}));
function listenHistory(){
 const token=session,generation=++historyGeneration;
 if(historyUnsub)historyUnsub();
 historyUnsub=null;events=[];resetHistoryWindow();historyError="";historyLoading=true;
 connected.delete("events");status();render();
 const {start,end}=dayBounds(historyDay);
 // Indexed range query on updatedAt; no recent-100 global cap or extra server read of other days.
 const q=query(collection(db,"ps6Events"),where("updatedAt",">=",start),where("updatedAt","<",end),orderBy("updatedAt","desc"));
 historyUnsub=onSnapshot(q,{includeMetadataChanges:true},s=>{
  if(token!==session||generation!==historyGeneration)return;
  if(!s.metadata.fromCache){connected.add("events");historyLoading=false;}else connected.delete("events");
  const changed=historyLoading||!s.docChanges||s.docChanges().length>0;
  if(changed||!events.length){events=unpack(s);for(const e of events)if(e.undone)locallyUndone.delete(e.id);}status();if(tab==="live")renderLive();if(tab==="usage"&&usageSource==="shared")scheduleRender();
 },e=>{
  if(token!==session||generation!==historyGeneration)return;
  connected.delete("events");historyLoading=false;historyError=e.code||e.message||"조회 오류";status();render();
 });
}
async function init(){
 const token=session;
 // Subscribe immediately rather than waiting for full catalog reads.
 historyReady=true;listenHistory();
 startStockSync();
 listen(query(collection(db,"ps6Events"),where("outcome","in",["PENDING","PENDING_UNKNOWN"])),"returns",s=>{const before=returns.length;returns=unpack(s).sort((a,b)=>(a.updatedAt?.toMillis()||0)-(b.updatedAt?.toMillis()||0));if(!s.metadata.fromCache){if(!before&&returns.length&&!modalType)switchTab("returns",false);announceReturns()}});
 listen(query(collection(db,"ps6Events"),where("acknowledged","==",false)),"alerts",s=>{warnings=unpack(s).filter(e=>["SOON","EXPIRED"].includes(e.status)&&!e.undone).sort((a,b)=>(a.updatedAt?.toMillis()||0)-(b.updatedAt?.toMillis()||0))});
 listen(ref("ps6Settings","main"),"settings",s=>{suppliers=s.data()?.suppliers||defaults;warningDays=s.data()?.warningDays??90;$("warningDays").value=warningDays;$("outApprovalDays").value=s.data()?.outApprovalDays??90;renderSuppliers()});
 try{const s=await getDocFromServer(ref("ps6Settings","main"));if(token===session&&!s.exists())await setDoc(ref("ps6Settings","main"),{warningDays:90,outApprovalDays:90,suppliers:defaults})}catch(e){if(token===session)info("설정 연결 실패: "+e.message)}
}
$("diag").onclick=async()=>{const t="Pharm Desk V0.6.18\n연결 "+$("conn").textContent+"\n재고 "+units.length+" / 조회일 "+historyDay+" / 처리내역 "+events.length+" / 반품 대기 "+returns.length+" / 약품 "+catalog.size+"\n재고 동기화 "+$("stockSyncSettings").textContent;try{await navigator.clipboard.writeText(t);info("진단 복사 완료")}catch{prompt("진단 정보",t)}};
// Firestore SDK remains memory-only; the trusted device holds a separate stock replica.
// One history sentinel keeps Android Back inside the PWA until the user confirms.
const guardKey="pharmDeskBackGuard";let exiting=false;
function armBack(){if(!history.state?.[guardKey])history.pushState({[guardKey]:true},"",location.href)}
function backWithinApp(){
 if(modalBusy){info("처리 중 · 완료 후 다시 시도하세요");return}
 if(modalType==="warning"){info("경고 내용을 먼저 확인하세요");return}
 if(["batch-confirm","batch-result"].includes(modalType)){if(detailGtin){renderDetail();return}if(historyDetailKey){renderHistoryDetail(true);return}}
 if(modalType){closeModal();return}
 if(tab!=="live"&&!$("app").hidden){switchTab("live");return}
 showModal("exit",[E("h2","","Pharm Desk 종료"),E("p","","프로그램을 종료하시겠습니까?"),btn("계속 사용",closeModal),btn("종료",confirmExit,"primary")])
}
function confirmExit(){
 if(modalBusy)return;closeModal();exiting=true;
 // Installed Chrome PWAs may allow closing; browsers can refuse script-close.
 try{window.close()}catch{}
 if(history.length>2)history.go(-2);
 else history.back();
 setTimeout(()=>{if(document.visibilityState==="visible"){exiting=false;armBack();info("종료가 제한된 환경에서는 안드로이드 홈 버튼으로 나가세요.")}},800)
}
armBack();
window.addEventListener("popstate",()=>{if(exiting)return;armBack();backWithinApp()});
document.addEventListener("pointerup",()=>{if(!exiting)armBack()},{passive:true});
let authReady=false,loginBusy=false,logoutBusy=false,persistentAuth=false,deniedAccount=false;
$("loginForm").onsubmit=async e=>{
 e.preventDefault();if(!authReady||loginBusy)return;
 loginBusy=true;deniedAccount=false;$("loginButton").disabled=true;$("loginError").textContent="로그인 중…";
 try{
  await signInWithEmailAndPassword(auth,$("email").value.trim(),$("pw").value);
  $("pw").value="";
 }catch(e){$("loginError").textContent="로그인 실패: "+(e.code||e.message)}
 finally{loginBusy=false;$("loginButton").disabled=!authReady}
};
$("logout").onclick=async()=>{
 if(logoutBusy)return;logoutBusy=true;$("logout").disabled=true;
 try{await signOut(auth)}catch(e){info("로그아웃 실패 · 다시 시도하세요")}
 finally{logoutBusy=false;$("logout").disabled=false}
};
// Same-origin browser and installed PWA can restore the SDK-managed session.
try{await setPersistence(auth,browserLocalPersistence);persistentAuth=true}
catch{
 try{await setPersistence(auth,indexedDBLocalPersistence);persistentAuth=true}
 catch{try{await setPersistence(auth,inMemoryPersistence)}catch{}}
}
$("loginHint").textContent=persistentAuth?"로그아웃하기 전까지 이 브라우저에 로그인 상태를 유지합니다.":"브라우저 저장 제한으로 로그인 상태를 유지할 수 없습니다.";
onAuthStateChanged(auth,async u=>{
 session++;historyGeneration++;stopUsage();usageDay=dayOf();usageFollow=true;usageRowsCache.clear();$("usageRows").replaceChildren();$("usageSearch").value="";usageControls();
 const oldStock=stockSync;stockSync=null;stockSyncState=null;
 if(oldStock){oldStock.stop();oldStock.close().then(()=>{if(!u)new StockCache(stockCacheName,(s,n)=>new Timestamp(s,n)).clear().catch(()=>{})}).catch(()=>{})}
 $("stockSyncInfo").textContent="재고 확인 중";$("stockSyncSettings").textContent="재고 동기화 확인 중";$("stockResync").disabled=true;
 if(historyUnsub)historyUnsub();historyUnsub=null;
 historyReady=false;historyLoading=true;historyError="";historyDay=dayOf();followToday=true;updateDateControls();
 subs.forEach(f=>f());subs=[];connected.clear();events=[];units=[];returns=[];warnings=[];suppliers=[];announcedReturns.clear();announcedOut.clear();$("outPending").hidden=true;outApprovalError="";window.speechSynthesis?.cancel();syncSound();
 catalog.clear();missing.clear();lookups.clear();retryAfter.clear();legacy.clear();legacyPromise=null;lookupQueue.length=0;stockById.clear();stockRevision++;stockComputed=null;stockGroupsCache=null;warningSignature=null;returnSignature=null;productRevision++;expiryCache.clear();resetHistoryWindow();resetStockWindow();stockNodes.clear();$("stockRows").replaceChildren();if(renderJob){cancelAnimationFrame(renderJob);renderJob=0}
 warningId="";modalType="";locallyUndone.clear();historyDetailKey=null;historyDetailIds=null;historyDetailSignature=null;historyDetailSelected.clear();historySelected.clear();detailSelected.clear();detailGtin=null;detailIds=null;updateHistorySelection();$("modal").hidden=true;info("");
 $("authLoading").hidden=true;
 const allowed=!!u&&u.uid===UID;
 $("login").hidden=allowed;$("app").hidden=!allowed;$("logout").hidden=!allowed;$("sound").hidden=!allowed;
 authReady=!u||allowed;$("loginButton").disabled=!authReady||loginBusy;
 $("conn").className="tag";$("conn").textContent=allowed?"서버 연결 중…":"로그인 필요";
 if(!allowed){
  wakeLock?.release().catch(()=>{});
  for(const id of ["history","stockRows","returnContent","hero","modalContent","suppliers"])document.getElementById(id)?.replaceChildren();
  $("pw").value="";
  if(u){deniedAccount=true;$("loginError").textContent="허가되지 않은 계정";try{await signOut(auth)}catch{$("loginError").textContent="허가되지 않은 계정 · 브라우저를 다시 열어 주세요"}}
  else $("loginError").textContent=deniedAccount?"허가되지 않은 계정":"";
  return;
 }
 deniedAccount=false;$("loginError").textContent="";$("pw").value="";
 switchTab("live");wake();activateSound();init();
 if(!persistentAuth)info("브라우저 저장 제한으로 재실행 시 로그인해야 합니다.");
});
