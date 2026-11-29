import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root=new URL('../',import.meta.url);
const read=relative=>fs.readFileSync(new URL(relative,root),'utf8');
const exists=relative=>fs.existsSync(new URL(relative,root));

const html=read('index.html');
const localReferences=[...html.matchAll(/(?:src|href)=["']([^"']+)["']/g)]
  .map(match=>match[1])
  .filter(reference=>!/^(?:https?:|data:|mailto:|tel:|#)/i.test(reference))
  .map(reference=>reference.split('?')[0].replace(/^\//,''))
  .filter(Boolean);

const missing=[...new Set(localReferences)].filter(reference=>!exists(reference));
assert.deepEqual(missing,[],`Ontbrekende lokale HTML-bestanden: ${missing.join(', ')}`);

const serviceWorker=read('sw.js');
const cachedFiles=[...serviceWorker.matchAll(/["'`]\/?([^"'`?]+\.(?:js|css|png|jpg|jpeg|webp|svg|ico|json|webmanifest))(?:\?v=[^"'`]*)?["'`]/gi)]
  .map(match=>match[1]);
const missingCached=[...new Set(cachedFiles)].filter(reference=>
  !fs.existsSync(path.resolve(new URL(root).pathname,reference))
);
assert.deepEqual(missingCached,[],`Ontbrekende cachebestanden: ${missingCached.join(', ')}`);

const startDashboard=read('start-dashboard-71510.js');
assert.match(startDashboard,/const BUILD='8\.32\.11'/);
assert.match(startDashboard,/msSerenityBasisStart/);
assert.match(read('basisdashboard.js'),/mijnserenity:dashboard-ready/);

const dashboardCompatibility=read('dashboard-unified-71919-loader.js');
assert.match(dashboardCompatibility,/__msDashboardCompat8278/);
assert.match(dashboardCompatibility,/start-dashboard-71510\.js/);
assert.doesNotMatch(dashboardCompatibility,/approved-dashboard-8263\.js/,
  'De oude 71919-loader mag geen tweede dashboardrenderer meer starten.');

assert.match(serviceWorker,/const BUILD='8\.32\.11'/);
assert.match(serviceWorker,/basisdashboard\.js\?v=832110/);
assert.match(serviceWorker,/basisdashboard\.css\?v=832110/);

const nativeBridgeSource=read('native-src/bridge.ts');
assert.match(nativeBridgeSource,/webAppOrigin = 'https:\/\/mijnserenity\.nl'/);
assert.match(nativeBridgeSource,/startsWith\('\/api\/'\)/);

const capacitorConfig=read('capacitor.config.ts');
assert.match(capacitorConfig,/CapacitorHttp:\s*\{\s*enabled:\s*true/s);

const builtIndex=read('www/index.html');
const builtBootstrap=read('www/auth-bootstrap.js');
const builtBridge=read('www/native-app-bridge.js');
assert.equal(read('www/basisdashboard.js'),read('basisdashboard.js'));
assert.equal(read('www/basisdashboard.css'),read('basisdashboard.css'));
assert.match(builtIndex,/basisdashboard\.js\?v=832110/);
assert.match(builtIndex,/<meta\s+name="mijnserenity-build"\s+content="8\.32\.11"/i);
assert.match(builtIndex,/window\.MIJSERENITY_BUILD='8\.32\.11';/);
assert.match(builtIndex,/auth-bootstrap\.js\?v=832110/);
assert.match(builtIndex,/start-dashboard-71510\.js\?v=832110/);
assert.match(builtIndex,/<body[^>]*>\s*<script src="native-app-bridge\.js"><\/script>/i);
assert.match(builtBootstrap,/const BUILD='8\.32\.11';/);
assert.match(builtBootstrap,/const VERSION='832110';/);
assert.match(builtBridge,/mijnserenity\.nl/);

const retiredNativeAssets=[
  'futuristic-analog-7140.js','futuristic-analog-7140.css',
  'dashboard-analog-7141.js','dashboard-analog-7141.css',
  'start-cockpit-7144.js','start-cockpit-7144.css'
];
for(const asset of retiredNativeAssets){
  assert.equal(exists(`www/${asset}`),false,`Oud dashboardbestand zit nog in native build: ${asset}`);
  assert.equal(builtIndex.includes(asset),false,`Native index verwijst nog naar oud dashboardbestand: ${asset}`);
}

console.log(`Statische appbestanden: OK (${new Set(localReferences).size} HTML, ${new Set(cachedFiles).size} cache)`);
console.log('Fase-1 native/web pariteit: OK (dashboard 8.32.11, native API bridge actief)');
console.log('Fase-2 oude code: OK (één Start-renderer, legacy dashboardassets niet in native build)');
