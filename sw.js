/* MijnSerenity 8.32.11 - scrollherstel voor kosten en formulieren */
const CACHE_NAME='mijnserenity-8.32.11';
const BUILD='8.32.11';
const TOKEN='832090';
const CORE=[
  '/',
  '/index.html',
  '/basisdashboard.css?v=832110',
  '/basisdashboard.js?v=832110',
  '/auth-bootstrap.js?v=832110',
  '/start-dashboard-71510.js?v=832110',
  '/ha-live-bridge.js?v=832110',
  '/technical-live-sync.js?v=832110',
  `/technical-event-photos-8327.js?v=${TOKEN}`,
  `/technical-event-photos-8327.css?v=${TOKEN}`,
  '/boat-intelligence-maintenance-8328.js?v=832080',
  '/boat-intelligence-maintenance-8328.css?v=832080',
  `/voyage-plan-core.js?v=${TOKEN}`,
  `/voyage-plan.js?v=${TOKEN}`,
  `/voyage-plan.css?v=${TOKEN}`,
  `/voyage-share-rich-83250.js?v=${TOKEN}`,
  `/voyage-share-rich-83250.css?v=${TOKEN}`,
  `/knrm-help.js?v=${TOKEN}`,
  `/knrm-help.css?v=${TOKEN}`,
  `/start-dashboard-8285.js?v=${TOKEN}`,
  `/global-dashboard-nav-8290.js?v=${TOKEN}`,
  `/contessa-start-icon-8290.js?v=${TOKEN}`,
  `/dashboard-unified-71919-loader.js?v=${TOKEN}`,
  '/approved-dashboard-8263.js?v=832110',
  `/approved-dashboard-live-8264.js?v=${TOKEN}`,
  `/vrm-embed-8312.js?v=${TOKEN}`,
    `/victron-tank-alarm-8278.js?v=${TOKEN}`,
  `/settings-notifications-8279.js?v=${TOKEN}`,
  `/serenity-alarm-notifications-71826.js?v=${TOKEN}`,
  `/dashboard-buttons-8265.js?v=${TOKEN}`,
  `/ai-quick-command-8267.js?v=${TOKEN}`,
  `/rws-water-temp-8233.js?v=${TOKEN}`,
  `/receipt-ocr-fix-8234.js?v=${TOKEN}`,
  `/receipt-ai-first.js?v=${TOKEN}`,
  '/serenity-dashboard-boat-20260909.webp?v=8264',
  '/serenity-dashboard-boat-20260926.webp?v=831000',
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png'
];
async function fresh(request){return fetch(request,{cache:'no-store'})}
async function put(cache,key,response){try{if(response&&response.ok)await cache.put(key,response.clone())}catch(_){}}
self.addEventListener('install',event=>{event.waitUntil((async()=>{const cache=await caches.open(CACHE_NAME);await Promise.all(CORE.map(async path=>{try{const response=await fresh(path);await put(cache,path,response)}catch(_){}}));await self.skipWaiting()})())});
self.addEventListener('activate',event=>{event.waitUntil((async()=>{const keys=await caches.keys();await Promise.all(keys.filter(k=>k.startsWith('mijnserenity-')&&k!==CACHE_NAME).map(k=>caches.delete(k)));await self.clients.claim()})())});
self.addEventListener('message',event=>{if(event.data?.type==='SKIP_WAITING')self.skipWaiting()});
async function networkFirst(request,fallback){const cache=await caches.open(CACHE_NAME);try{const response=await fresh(request);if(response.ok){await put(cache,request,response);if(fallback)await put(cache,fallback,response)}return response}catch(_){return(await caches.match(request,{ignoreSearch:false}))||(fallback?await caches.match(fallback):null)||new Response('MijnSerenity kon niet worden geladen.',{status:503,headers:{'content-type':'text/plain; charset=utf-8'}})}}
async function staleWhileRevalidate(request){const cached=await caches.match(request,{ignoreSearch:false});const update=fresh(request).then(async response=>{if(response.ok){const cache=await caches.open(CACHE_NAME);await put(cache,request,response)}return response}).catch(()=>null);return cached||(await update)||new Response('',{status:503})}
const CRITICAL=new Set([
  '/voyage-plan-core.js','/voyage-plan.js','/voyage-plan.css','/voyage-share-rich-83250.js','/voyage-share-rich-83250.css',
  '/knrm-help.js','/knrm-help.css','/basisdashboard.js','/basisdashboard.css','/ha-live-bridge.js','/technical-live-sync.js',
  '/auth-bootstrap.js','/boat-intelligence-maintenance-8328.js','/boat-intelligence-maintenance-8328.css','/start-dashboard-71510.js','/start-dashboard-8285.js','/global-dashboard-nav-8290.js','/contessa-start-icon-8290.js','/dashboard-unified-71919-loader.js','/approved-dashboard-8263.js','/approved-dashboard-live-8264.js','/vrm-embed-8312.js','/victron-tank-alarm-8278.js','/settings-notifications-8279.js','/serenity-alarm-notifications-71826.js','/dashboard-buttons-8265.js','/ai-quick-command-8267.js','/rws-water-temp-8233.js','/receipt-reader-pro.js','/receipt-ocr-fix-8234.js','/receipt-ai-first.js','/serenity-dashboard-boat-20260909.webp','/serenity-dashboard-boat-20260926.webp'
]);
self.addEventListener('fetch',event=>{const request=event.request;if(request.method!=='GET')return;const url=new URL(request.url);if(url.origin!==self.location.origin)return;if(url.pathname.startsWith('/api/')||url.pathname.startsWith('/.netlify/functions/')||url.pathname.startsWith('/victron-gui/'))return;if(request.mode==='navigate'){event.respondWith(networkFirst(request,'/index.html'));return}if(CRITICAL.has(url.pathname)){event.respondWith(networkFirst(request));return}if(url.pathname.endsWith('.js')||url.pathname.endsWith('.css')||url.pathname==='/manifest.json'){event.respondWith(staleWhileRevalidate(request));return}event.respondWith(staleWhileRevalidate(request))});
function pushPayload(event){if(!event.data)return{};try{return event.data.json()||{}}catch(_){}try{return{body:event.data.text()}}catch(_){return{}}}
self.addEventListener('push',event=>{const payload=pushPayload(event);const level=String(payload.level||'warning').toLowerCase()==='critical'?'critical':'warning';const title=String(payload.title||(level==='critical'?'🚨 SERENITY ALARM':'⚠️ Serenity waarschuwing'));const body=String(payload.body||payload.text||'Controleer MijnSerenity.');const url=String(payload.url||'/?alarm=1');event.waitUntil(self.registration.showNotification(title,{body,icon:'/icon-192.png',badge:'/favicon-64.png',tag:String(payload.tag||`serenity-${level}-alarm`),renotify:true,requireInteraction:level==='critical',silent:false,vibrate:level==='critical'?[300,120,300,120,500]:[180,80,180],data:{...payload,url,level}}))});
self.addEventListener('notificationclick',event=>{event.notification.close();const target=new URL(String(event.notification?.data?.url||'/?alarm=1'),self.location.origin).href;event.waitUntil((async()=>{const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});for(const client of windows){try{if('navigate'in client)await client.navigate(target);client.postMessage({type:'mijnserenity-open-alarm',data:event.notification?.data||{}});if('focus'in client)return client.focus()}catch(_){}}return self.clients.openWindow?self.clients.openWindow(target):null})())});
