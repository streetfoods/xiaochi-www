const V='xc-135a9d65e52c-f5cc934d1afd';
const SHELL=['/','/index.html','/404.html','/assets/style.css','/assets/js/entry.js','/assets/vendor/leaflet/leaflet.js','/assets/vendor/leaflet/leaflet.css','/assets/vendor/leaflet/layers.png','/assets/vendor/leaflet/layers-2x.png','/assets/vendor/leaflet/marker-icon.png','/assets/vendor/leaflet/marker-icon-2x.png','/assets/vendor/leaflet/marker-shadow.png','/assets/vendor/leaflet.markercluster/leaflet.markercluster.js','/assets/vendor/leaflet.markercluster/MarkerCluster.css','/assets/vendor/leaflet.markercluster/MarkerCluster.Default.css','/assets/vendor/leaflet.markercluster/m.png','/assets/vendor/qrcode.js','/favicon.svg','/manifest.webmanifest'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==V).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);
  if(u.origin!==location.origin)return;
  if(u.pathname.startsWith('/data/'))return;
  if(u.pathname==='/sw.js')return;
  e.respondWith((u.pathname==='/'||u.pathname.endsWith('.html'))?nf(e.request):cf(e.request))});
async function nf(r){const c=await caches.open(V);try{const f=await fetch(r);if(f.ok)c.put(r,f.clone());return f}catch(e){const m=await c.match(r);return m||Response.error()}}
async function cf(r){const c=await caches.open(V);const m=await c.match(r);if(m)return m;const f=await fetch(r);if(f.ok)c.put(r,f.clone());return f}