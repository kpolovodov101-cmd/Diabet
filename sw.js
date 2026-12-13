const cacheName='level-static-13';
// Only bundled files. Never store user data, API responses, uploads or credentials.
const paths=['/plus.css','/plus.js','/access.js','/nutrition.js','/zxing.js','/about.html','/about.js','/privacy.html','/','/Level.html','/level.css','/base.css','/app.js','/care.js','/care.css','/meter.webp','/doctor.webp','/welcome.webp','/meal.webp','/plan.webp','/manrope-cyrillic-wght-normal.woff2','/manrope-latin-wght-normal.woff2','/knowledge.js','/ui.js','/studio.css','/dashboard.js','/level-features.js','/level-food-catalog.json','/manifest.webmanifest','/icon192.png','/icon512.png','/level-icon.svg','/favicon.png','/apple-touch-icon.png','/safari-pinned-tab.svg'];
self.addEventListener('install',event=>event.waitUntil(caches.open(cacheName).then(cache=>cache.addAll(paths))));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
 for(const key of await caches.keys())if(key.startsWith('level-static-')&&key!==cacheName)await caches.delete(key);
 await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
 const url=new URL(event.request.url);
 if(event.request.method!=='GET'||url.origin!==location.origin||!paths.includes(url.pathname))return;
 event.respondWith((async()=>{
   const saved=await caches.open(cacheName);
   const asset=await saved.match(url.pathname);
   try{
     const fresh=await fetch(event.request);
     if(!fresh.ok && fresh.status>=500 && asset)return asset;
     return fresh;
   }
   catch(error){if(asset)return asset;throw error}
 })());
});
