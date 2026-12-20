/* Keep installation separate from the inventory/Firebase logic. No session or inventory data stored by the PWA. */
(()=>{
 const install=document.getElementById("installPwa"),state=document.getElementById("installState");
 let pending=null;
 const installed=()=>window.matchMedia("(display-mode: standalone)").matches||window.matchMedia("(display-mode: fullscreen)").matches;
 function update(){
  if(installed()){install.hidden=true;state.textContent="설치형 앱으로 실행 중";}
  else{install.hidden=false;state.textContent="주소창 없이 앱처럼 열기";}
 }
 window.addEventListener("beforeinstallprompt",e=>{e.preventDefault();pending=e;update()});
 window.addEventListener("appinstalled",()=>{pending=null;install.hidden=true;state.textContent="설치 완료 · 홈 화면에서 Pharm Desk을 실행하세요."});
 install.addEventListener("click",async()=>{
  if(pending){const event=pending;pending=null;try{await event.prompt();const choice=await event.userChoice;state.textContent=choice.outcome==="accepted"?"설치 진행 중 · 홈 화면을 확인하세요.":"설치를 취소했습니다."}catch{state.textContent="Chrome 메뉴 ⋮ → 앱 설치 또는 홈 화면에 추가를 선택하세요."}}
  else state.textContent="Chrome 메뉴 ⋮ → 앱 설치 또는 홈 화면에 추가를 선택하세요.";
 });
 update();
 if("serviceWorker" in navigator)navigator.serviceWorker.register("./sw.js",{updateViaCache:"none"}).catch(()=>{});
})();
