const C='worldos-v3';
self.addEventListener('install',e=>{self.skipWaiting()});
self.addEventListener('activate',e=>{
  e.waitUntil((async()=>{
    const ks=await caches.keys();
    await Promise.all(ks.filter(k=>k!==C).map(k=>caches.delete(k)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(u.pathname.startsWith('/api/')||e.request.method!=='GET') return;
  // 网络优先，离线才用缓存
  e.respondWith((async()=>{
    try{
      const r=await fetch(e.request);
      const c=await caches.open(C); c.put(e.request,r.clone());
      return r;
    }catch{
      const hit=await caches.match(e.request);
      return hit||new Response('offline',{status:503});
    }
  })());
});
