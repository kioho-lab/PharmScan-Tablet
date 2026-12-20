/* Network-first navigation only. Never cache Firebase, credentials, inventory or old app bundles. */
self.addEventListener("install",()=>self.skipWaiting());
self.addEventListener("activate",e=>e.waitUntil(self.clients.claim()));
self.addEventListener("fetch",e=>{
 if(e.request.mode!=="navigate"||new URL(e.request.url).origin!==self.location.origin)return;
 e.respondWith(fetch(e.request,{cache:"no-cache"}).catch(()=>new Response(
  '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Pharm Desk</title><style>body{font:18px system-ui,sans-serif;padding:2rem;color:#20332c;background:#f1f4f2}button{font:inherit;color:white;background:#146d56;border:0;border-radius:8px;padding:.7rem 1rem}</style><h1>Pharm Desk</h1><p>인터넷 연결을 확인한 후 다시 실행해 주세요.</p><button onclick="location.reload()">다시 연결</button></html>',
  {status:503,headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}}
 )));
});
