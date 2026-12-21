import {initializeApp} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";
import {getAuth,signInWithEmailAndPassword,signOut,setPersistence,browserLocalPersistence,indexedDBLocalPersistence,inMemoryPersistence,onAuthStateChanged} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import {initializeFirestore,memoryLocalCache,collection,doc,query,orderBy,where,onSnapshot,getDocsFromServer,getDocFromServer,setDoc,updateDoc,runTransaction,serverTimestamp} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js";
import {remaining,verdict,labels,outcomeLabels,kd,shard,product,packLabel,groupStock,canUndo,canReturn,dayOf,dayBounds,shiftDay} from "./logic.js?v=6.7";
const config={apiKey:"AIzaSyCPJyaHdcUpb1HWUIuCyFUPrKjaNT0v3_w",authDomain:"pharmscan-d32d2.firebaseapp.com",projectId:"pharmscan-d32d2",storageBucket:"pharmscan-d32d2.firebasestorage.app",messagingSenderId:"334153431417",appId:"1:334153431417:web:0a5e2ed9fe224aecb8d7a8"};
const app=initializeApp(config),auth=getAuth(app),db=initializeFirestore(app,{localCache:memoryLocalCache()});
const UID="f4RBVb03P0QPBaQljb0IobA7idm1",$=id=>document.getElementById(id), E=(t,c,s)=>{const e=document.createElement(t);if(c)e.className=c;if(s!==undefined)e.textContent=s;return e};
const btn=(s,fn,cls)=>{const b=E("button",cls,s);b.onclick=fn;return b};
const ref=(c,id)=>doc(db,c,id), info=s=>{$("notice").textContent=s;$("notice").hidden=!s};
let events=[],units=[],returns=[],warnings=[],catalog=new Map(),legacy=new Map(),shards=new Map(),lookups=new Map(),retryAfter=new Map(),missing=new Set(),suppliers=[],warningDays=90,period=90,filter="all",tab="live",subs=[],connected=new Set(),session=0,modalType="",soundCtx=null,soundOn=false,warningId="",wakeLock=null,modalBusy=false;
let historyDay=dayOf(),followToday=true,historyReady=false,historyLoading=true,historyError="",historyUnsub=null,historyGeneration=0;
const defaults=["동원약품","지오영","정원약품","부광메디카","지오팜","기존 재고"].map((name,i)=>({id:"supplier"+i,name,active:true}));
const asTime=t=>t?.toDate?new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",dateStyle:"short",timeStyle:"short"}).format(t.toDate()):"—";
const clock=()=>{$("clock").textContent=new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",dateStyle:"short",timeStyle:"short"}).format(new Date())};
clock();updateDateControls();setInterval(()=>{clock();if(auth.currentUser){refreshDay();render()}},30000);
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
}
function chooseDay(day){
 const today=dayOf();
 if(!dayBounds(day)||day>today){updateDateControls();return}
 followToday=day===today;
 if(day!==historyDay||historyError){
  historyDay=day;updateDateControls();
  if(historyReady)listenHistory();
  else render();
 }else updateDateControls();
}
$("historyDate").onchange=()=>chooseDay($("historyDate").value);
$("prevDay").onclick=()=>chooseDay(shiftDay(historyDay,-1));
$("nextDay").onclick=()=>chooseDay(shiftDay(historyDay,1));
$("todayDay").onclick=()=>chooseDay(dayOf());
document.addEventListener("visibilitychange",()=>{if(auth.currentUser&&document.visibilityState==="visible")refreshDay()});
function play(){if(!soundOn||!soundCtx)return;try{[0,.22,.44].forEach(t=>{const o=soundCtx.createOscillator(),g=soundCtx.createGain();o.frequency.value=740;o.connect(g);g.connect(soundCtx.destination);g.gain.value=.15;o.start(soundCtx.currentTime+t);o.stop(soundCtx.currentTime+t+.16)})}catch{}}
$("sound").onclick=async()=>{try{soundCtx||=new AudioContext();await soundCtx.resume();soundOn=!soundOn;$("sound").textContent=soundOn?"경고음 끄기":"경고음 켜기";if(soundOn)play()}catch{info("경고음 사용 불가")}};
setInterval(()=>{if(warningId&&warnings.find(w=>w.id===warningId)?.status==="EXPIRED")play()},3500);
async function wake(){try{if(document.visibilityState==="visible"&&navigator.wakeLock&&(!wakeLock||wakeLock.released))wakeLock=await navigator.wakeLock.request("screen")}catch{}}
document.addEventListener("visibilitychange",()=>{if(auth.currentUser)wake()});document.addEventListener("click",()=>{if(auth.currentUser)wake()});
function status(){const good=connected.size>=5&&navigator.onLine;$("conn").textContent=good?"실시간 연결":"서버 확인 필요";$("conn").className="tag "+(good?"ok":"bad")}
window.addEventListener("online",status);window.addEventListener("offline",status);
function switchTab(t){tab=t;for(const id of ["live","stock","returns","settings"])$(id).hidden=id!==t;document.querySelectorAll("[data-tab]").forEach(b=>b.classList.toggle("active",b.dataset.tab===t));render()}
document.querySelectorAll("[data-tab]").forEach(b=>b.onclick=()=>switchTab(b.dataset.tab));
const itemOf=gtin=>{const code=kd(gtin),p=catalog.get(code);if(p)return p;const candidate=missing.has(gtin)&&code?(legacy.get(code.slice(3,11)+"0")||legacy.get(code.slice(3,12))):null;return {name:candidate?candidate.name+" (기존 목록 후보)":missing.has(gtin)?"미등록 약품":"약품 정보 조회 중",code:code||gtin}};
function lookup(gtin){const code=kd(gtin);if(!code||catalog.has(code)||missing.has(gtin)||lookups.has(code)||(retryAfter.get(code)||0)>Date.now())return;
 const token=session;const s=shard(code);
 if(!shards.has(s))shards.set(s,fetch("catalog/"+s+".json?v=20261130").then(r=>{if(!r.ok)throw Error("DB 조회 실패");return r.json()}).catch(e=>{shards.delete(s);throw e}));
 const task=(async()=>{try{const a=(await shards.get(s))[code];if(token!==session)return;if(!a){missing.add(gtin);return}
 const p=product(code,a);catalog.set(code,p);try{await setDoc(ref("ps6Catalog",code),p)}catch(e){info("약품 정보 캐시 저장 실패: "+e.code)}
 }catch(e){retryAfter.set(code,Date.now()+10000);info("GitHub 약품 DB 조회 실패 · 네트워크 복구 후 다시 확인")}finally{if(token===session){lookups.delete(code);render()}}})();
 lookups.set(code,task)
}
function nameCell(gtin){const p=itemOf(gtin),v=E("div");v.append(E("div","medicine",p.name),E("div","sub",packLabel(p)+(p.cancelled?" · 취소품목":"")));return v}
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
function renderLive(){const rows=events.filter(x=>!["PENDING","PENDING_UNKNOWN","CANCELLED"].includes(x.outcome));const hero=$("hero"),latest=rows[0];heroNameObserver?.disconnect();heroNameWidth=0;hero.replaceChildren();hero.className="hero "+(latest?rowClass(latest.outcome):"hero-empty");
 if(latest){const p=itemOf(latest.gtin),ident=E("div","hero-ident"),details=E("div","hero-details"),expiry=E("div","hero-expiry"),supplier=E("div","hero-supplier");
 const name=E("strong","hero-name",p.name);name.title=p.name;ident.append(name,E("div","hero-pack",packLabel(p)));
 expiry.append(E("span","hero-label","사용기한"),E("strong","hero-date",latest.expiry||"미확인"));
 supplier.append(E("span","hero-label","입고처"),E("strong","hero-vendor",latest.supplier||"미확인"));
 details.append(expiry,supplier);
 hero.append(E("span","hero-kind", (outcomeLabels[latest.outcome]||latest.outcome)+(latest.undone?" · 취소됨":"")),ident,details);
 if(historyDay!==dayOf())hero.classList.add("historic");
 fitHeroName();heroNameObserver?.observe(ident);
 }else hero.append(historyLoading?"처리내역 조회 중":historyError?"처리내역 조회 실패":historyDay===dayOf()?"스캔 대기 중":"선택한 날짜의 처리내역 없음");
 $("history").replaceChildren(...rows.map(e=>{const tr=E("tr",rowClass(e.outcome));td(tr,(outcomeLabels[e.outcome]||e.outcome)+(e.undone?" · 취소됨":""));td(tr,nameCell(e.gtin));td(tr,e.expiry);td(tr,e.supplier||"—");td(tr,asTime(e.updatedAt));const b=E("div");if(["IN","OUT","RETURN"].includes(e.outcome)&&!e.undone)b.append(btn("취소",()=>askUndo(e)));td(tr,b);return tr}));
 if(!rows.length){const tr=E("tr"),cell=E("td","history-empty",historyLoading?"조회 중…":historyError?"조회 실패 · 새로고침하거나 날짜를 다시 선택하세요.":"선택한 날짜에 처리내역이 없습니다.");cell.colSpan=6;tr.append(cell);$("history").append(tr)}
 $("liveInfo").textContent=historyLoading?"조회 중":historyError?"조회 실패":(historyDay===dayOf()?"오늘 ":"선택일 ")+rows.length+"건";
}
function renderStock(){const ds=units.map(u=>({...u,days:remaining(u.expiry)}));$("totalStock").textContent=ds.length+"통";$("soonStock").textContent=ds.filter(u=>u.days!==null&&u.days>=0&&u.days<=period).length+"통";$("expiredStock").textContent=ds.filter(u=>u.days!==null&&u.days<0).length+"통";
 const q=$("stockSearch").value.trim().toLowerCase();const chosen=ds.filter(u=>filter==="all"||filter==="soon"&&u.days!==null&&u.days>=0&&u.days<=period||filter==="expired"&&u.days!==null&&u.days<0).filter(u=>[u.gtin,kd(u.gtin),itemOf(u.gtin).name].join(" ").toLowerCase().includes(q));
 $("stockFilter").textContent=filter==="all"?"전체":filter==="soon"?"임박 "+period+"일 이내":"경과";
 document.querySelectorAll("[data-filter]").forEach(b=>b.classList.toggle("selected",b.dataset.filter===filter));
 $("stockRows").replaceChildren(...groupStock(chosen).map(g=>{const d=remaining(g.expiry),s=verdict(d,period),tr=E("tr",s==="SOON"?"soon":s==="EXPIRED"?"expired":"");td(tr,nameCell(g.gtin));td(tr,g.units.length+"통");td(tr,g.expiry||"미확인");td(tr,labels[s]);td(tr,btn("상세",()=>stockDetail(g)));return tr}));
}
function showModal(type,content){modalType=type;$("modalContent").replaceChildren(...content);$("modal").hidden=false}
function closeModal(){if(modalBusy)return;modalType="";$("modal").hidden=true;renderWarnings()}
function stockDetail(g){let t=E("table","detailtable"),h=E("tr");for(const n of ["제조번호","일련번호","사용기한","입고처","입고일"])h.append(E("th","",n));t.append(h);for(const u of g.units.sort((a,b)=>a.expiry.localeCompare(b.expiry))){let r=E("tr");for(const s of [u.lot||"—",u.serial||(u.tracking==="MANUAL"?"수량 관리":"—"),u.expiry,u.supplier,asTime(u.inDate)])td(r,s);t.append(r)}showModal("detail",[E("h2","",itemOf(g.gtin).name),E("p","",packLabel(itemOf(g.gtin))+" · "+g.units.length+"통"),t,btn("닫기",closeModal)])}
function renderReturns(){const root=$("returnContent");root.replaceChildren();$("pendingCount").textContent=returns.length?String(returns.length):"";if(!returns.length){root.append("반품 모드에서 QR을 스캔하세요.");return}
 const e=returns[0],d=remaining(e.expiry),s=verdict(d,warningDays);root.append(E("span","tag","반품 확정 대기 · "+returns.length+"건"),E("h2","",itemOf(e.gtin).name+"  "+packLabel(itemOf(e.gtin))));
 const grid=E("div","returngrid"),supplier=E("div"),expiry=E("div",s==="EXPIRED"?"expired":s==="SOON"?"soon":"ok");supplier.append(E("div","","반품 거래처"),E("strong","",e.supplier||"거래처 미확인"),E("div","","입고일 "+asTime(e.inDate)));expiry.append(E("div","",labels[s]),E("strong","",d===null?"미확인":d<0?Math.abs(d)+"일 경과":"D-"+d),E("div","","사용기한 "+e.expiry));grid.append(supplier,expiry);root.append(grid,E("p","sub","LOT "+(e.lot||"없음")+"  |  SN "+(e.serial||"없음")+"  |  "+e.device));
 const actions=E("div","returnactions");actions.append(btn("취소",()=>finishReturn(e,false)),btn("반품 확정",()=>finishReturn(e,true)));if(e.outcome==="PENDING_UNKNOWN"){actions.lastElementChild.disabled=true;root.append(E("p","sub","입고 기록 없음 · 반품 확정 불가"))}if(modalBusy)for(const b of actions.children)b.disabled=true;root.append(actions)
}
async function finishReturn(e,confirm){if(modalBusy)return;modalBusy=true;renderReturns();try{await runTransaction(db,async tx=>{const er=ref("ps6Events",e.id),ur=ref("ps6Units",e.unitId),es=await tx.get(er),us=await tx.get(ur);const ev={id:e.id,...es.data()},u=us.data();if(ev.outcome==="PENDING_UNKNOWN"&&!confirm){tx.update(er,{outcome:"CANCELLED",updatedAt:serverTimestamp()});return}if(!canReturn(ev,u))throw Error("이미 처리됐거나 재고가 변경되었습니다");tx.update(er,{outcome:confirm?"RETURN":"CANCELLED",updatedAt:serverTimestamp()});tx.update(ur,{state:confirm?"RETURNED":"STOCK",reservation:"",lastEvent:confirm?e.id:u.lastEvent,updatedAt:serverTimestamp()})});info(confirm?"반품 확정 완료":"반품 요청 취소")}
 catch(err){info("반품 처리 실패: "+err.message)}finally{modalBusy=false;renderReturns()}}
function askUndo(e){showModal("undo",[E("h2","","처리 취소"),nameCell(e.gtin),E("p","",outcomeLabels[e.outcome]+" 처리 기록을 취소할까요? 완료된 후속 작업이 남아 있거나 반품 대기 중이면 취소할 수 없습니다."),btn("닫기",closeModal),btn("취소 확정",()=>undo(e),"primary")])}
async function undo(e){if(modalBusy)return;modalBusy=true;try{await runTransaction(db,async tx=>{const er=ref("ps6Events",e.id),ur=ref("ps6Units",e.unitId),es=await tx.get(er),us=await tx.get(ur),ev={id:e.id,...es.data()},u=us.data();let lastUndo=null,reversed=null;
 if(ev.outcome==="IN"&&u?.state==="STOCK"&&!u.reservation&&u.lastEvent&&u.lastEvent!==ev.id){
  const ls=await tx.get(ref("ps6Events",u.lastEvent));
  if(ls.exists()){lastUndo={...ls.data(),id:ls.id};if(lastUndo.outcome==="UNDO"&&lastUndo.originalEvent){const rs=await tx.get(ref("ps6Events",lastUndo.originalEvent));if(rs.exists())reversed={...rs.data(),id:rs.id}}}
 }
 if(!canUndo(ev,u,lastUndo,reversed))throw Error("이미 취소되었거나 완료된 후속 작업 / 반품 대기가 존재합니다");const rr=doc(collection(db,"ps6Events"));tx.set(rr,{...ev,id:rr.id,outcome:"UNDO",mode:"UNDO",undone:false,originalEvent:e.id,acknowledged:true,updatedAt:serverTimestamp()});tx.update(er,{undone:true,undoAt:serverTimestamp(),undoEvent:rr.id,acknowledged:true});tx.update(ur,{state:e.outcome==="IN"?"VOID":"STOCK",reservation:"",lastEvent:rr.id,updatedAt:serverTimestamp()})});info("처리 취소 완료")}
 catch(err){info("취소 실패: "+err.message)}finally{modalBusy=false;closeModal()}}
function renderWarnings(){if(modalType&&modalType!=="warning")return;const e=warnings[0];if(!e){if(modalType==="warning"){modalType="";$("modal").hidden=true}warningId="";return}
 if(warningId!==e.id){warningId=e.id;play();}const d=remaining(e.expiry),s=e.status==="EXPIRED"?"expired":"soon",g=E("div","alertgrid"),n=E("div");n.append(E("strong","",itemOf(e.gtin).name),E("p","",packLabel(itemOf(e.gtin))),E("div","sub","사용기한 "+e.expiry));g.append(n,E("div","days "+s,d===null?"미확인":d<0?Math.abs(d)+"일 경과":"D-"+d));
 showModal("warning",[E("div","alerttitle "+s,e.status==="EXPIRED"?"유효기간 경과 · 출고 차단":"유효기간 임박"),g,E("p","",e.status==="EXPIRED"?"출고되지 않았습니다. 약품을 확인하세요.":"사용기한을 확인하세요."),btn("확인",async()=>{try{await updateDoc(ref("ps6Events",e.id),{acknowledged:true,ackAt:serverTimestamp()});if(warningId===e.id){warningId="";modalType="";$("modal").hidden=true;warnings=warnings.filter(w=>w.id!==e.id);renderWarnings()}}catch(err){info("경고 확인 실패: "+err.code)}},"primary")])
}
function render(){if(!auth.currentUser)return;const need=new Set([...events,...units,...returns,...warnings].map(x=>x.gtin).filter(Boolean));for(const g of need)lookup(g);renderLive();renderStock();renderReturns();renderWarnings();$("catCount").textContent=catalog.size.toLocaleString()}
$("stockSearch").oninput=renderStock;document.querySelectorAll("[data-filter]").forEach(b=>b.onclick=()=>{filter=b.dataset.filter;renderStock()});$("period").onchange=()=>{period=Number($("period").value);$("customPeriod").value="";filter="soon";renderStock()};$("customPeriod").oninput=()=>{const d=Number($("customPeriod").value);if(d>=1&&d<=730){period=d;filter="soon";renderStock()}};
function renderSuppliers(){const root=$("suppliers");root.replaceChildren(...suppliers.map((s,i)=>{const r=E("div","supplierrow"+(s.active===false?" inactive":""));r.append(E("strong","",s.name),btn("↑",()=>changeSupplier("up",i)),btn("↓",()=>changeSupplier("down",i)),btn("수정",()=>changeSupplier("edit",i)),btn(s.active===false?"사용 재개":"사용 중지",()=>changeSupplier("toggle",i)));return r}))}
async function changeSupplier(action,i){let name="";if(action==="add")name=$("supplierName").value.trim();if(action==="edit")name=(prompt("입고처 이름",suppliers[i].name)||"").trim();if(["add","edit"].includes(action)&&!name)return;
 try{await runTransaction(db,async tx=>{const r=ref("ps6Settings","main"),s=await tx.get(r),a=(s.data()?.suppliers||defaults).map(x=>({...x}));if(action!=="add"&&a[i]?.id!==suppliers[i]?.id)throw Error("목록이 변경되었으니 다시 시도하세요");if(action==="add")a.push({id:crypto.randomUUID(),name,active:true});if(action==="edit")a[i].name=name;if(action==="toggle")a[i].active=a[i].active===false;if(action==="up"&&i>0)[a[i-1],a[i]]=[a[i],a[i-1]];if(action==="down"&&i<a.length-1)[a[i],a[i+1]]=[a[i+1],a[i]];if(a.some((x,j)=>a.some((y,k)=>k!==j&&x.name===y.name)))throw Error("동일 이름이 있습니다");tx.set(r,{suppliers:a},{merge:true})});$("supplierName").value=""}catch(e){info("입고처 변경 실패: "+e.message)}}
$("addSupplier").onclick=()=>changeSupplier("add");$("saveWarning").onclick=async()=>{const d=Number($("warningDays").value);if(!Number.isInteger(d)||d<0||d>730)return info("0~730일을 입력하세요.");try{await setDoc(ref("ps6Settings","main"),{warningDays:d},{merge:true});info("경고 기준 저장 완료 · 스마트폰은 다음 작업에서 갱신")}catch(e){info("저장 실패: "+e.code)}};
function listen(q,key,fn){const token=session;subs.push(onSnapshot(q,{includeMetadataChanges:true},s=>{if(token!==session)return;if(!s.metadata.fromCache)connected.add(key);else connected.delete(key);status();fn(s);render()},e=>{connected.delete(key);status();info("실시간 조회 실패: "+key+" "+e.code)}))}
const unpack=s=>s.docs.map(d=>({id:d.id,...d.data()}));
function listenHistory(){
 const token=session,generation=++historyGeneration;
 if(historyUnsub)historyUnsub();
 historyUnsub=null;events=[];historyError="";historyLoading=true;
 connected.delete("events");status();render();
 const {start,end}=dayBounds(historyDay);
 // Indexed range query on updatedAt; no recent-100 global cap or extra server read of other days.
 const q=query(collection(db,"ps6Events"),where("updatedAt",">=",start),where("updatedAt","<",end),orderBy("updatedAt","desc"));
 historyUnsub=onSnapshot(q,{includeMetadataChanges:true},s=>{
  if(token!==session||generation!==historyGeneration)return;
  if(!s.metadata.fromCache){connected.add("events");historyLoading=false;}else connected.delete("events");
  events=unpack(s);status();render();
 },e=>{
  if(token!==session||generation!==historyGeneration)return;
  connected.delete("events");historyLoading=false;historyError=e.code||e.message||"조회 오류";status();render();
 });
}
async function init(){const token=session;try{const s=await getDocFromServer(ref("ps6Settings","main"));if(!s.exists())await setDoc(ref("ps6Settings","main"),{warningDays:90,suppliers:defaults},{merge:true});const c=await getDocsFromServer(collection(db,"ps6Catalog"));if(token!==session)return;c.forEach(d=>catalog.set(d.id,d.data()));try{const old=await getDocsFromServer(collection(db,"catalogChunks"));old.forEach(d=>{for(const p of d.data().items||[])legacy.set(p.code,p)})}catch{}if(token!==session)return;
 historyReady=true;listenHistory();
 listen(query(collection(db,"ps6Units"),where("state","==","STOCK")),"stock",s=>{units=unpack(s)});
 listen(query(collection(db,"ps6Events"),where("outcome","in",["PENDING","PENDING_UNKNOWN"])),"returns",s=>{const before=returns.length;returns=unpack(s).sort((a,b)=>(a.updatedAt?.toMillis()||0)-(b.updatedAt?.toMillis()||0));if(!before&&returns.length&&!s.metadata.fromCache)switchTab("returns")});
 listen(query(collection(db,"ps6Events"),where("acknowledged","==",false)),"alerts",s=>{warnings=unpack(s).filter(e=>["SOON","EXPIRED"].includes(e.status)&&!e.undone).sort((a,b)=>(a.updatedAt?.toMillis()||0)-(b.updatedAt?.toMillis()||0))});
 listen(ref("ps6Settings","main"),"settings",s=>{suppliers=s.data()?.suppliers||defaults;warningDays=s.data()?.warningDays??90;$("warningDays").value=warningDays;renderSuppliers()});
 }catch(e){info("초기 연결 실패: "+e.message)}}
$("diag").onclick=async()=>{const t="Pharm Desk V0.6.7\n연결 "+$("conn").textContent+"\n재고 "+units.length+" / 조회일 "+historyDay+" / 처리내역 "+events.length+" / 반품 대기 "+returns.length+" / 약품 "+catalog.size;try{await navigator.clipboard.writeText(t);info("진단 복사 완료")}catch{prompt("진단 정보",t)}};
// Persist only Firebase Authentication. Firestore remains memory-only.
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
 session++;historyGeneration++;
 if(historyUnsub)historyUnsub();historyUnsub=null;
 historyReady=false;historyLoading=true;historyError="";historyDay=dayOf();followToday=true;updateDateControls();
 subs.forEach(f=>f());subs=[];connected.clear();events=[];units=[];returns=[];warnings=[];suppliers=[];
 catalog.clear();missing.clear();lookups.clear();retryAfter.clear();legacy.clear();
 warningId="";modalType="";$("modal").hidden=true;info("");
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
 switchTab("live");wake();init();
 if(!persistentAuth)info("브라우저 저장 제한으로 재실행 시 로그인해야 합니다.");
});
