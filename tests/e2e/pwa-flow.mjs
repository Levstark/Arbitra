import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE??'playwright');
const base=process.env.BASE_URL??'http://localhost:3002';assert(['localhost','127.0.0.1'].includes(new URL(base).hostname));
const out=process.env.E2E_OUT??'.e2e/pwa';fs.mkdirSync(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});const context=await browser.newContext();const page=await context.newPage();let checks=0;const pass=s=>{checks++;console.log('PASS '+s);};
try {
 const response=await page.goto(base+'/manifest.webmanifest');assert.equal(response.status(),200);const manifest=JSON.parse(await response.text());assert.equal(manifest.display,'standalone');assert.equal(manifest.start_url,'/dashboard');for(const icon of manifest.icons){const r=await context.request.get(base+icon.src);assert.equal(r.status(),200);const b=await r.body();assert.equal(b.readUInt32BE(16),Number(icon.sizes.split('x')[0]));}pass('public manifest and correctly sized icons');
 const sw=await context.request.get(base+'/sw.js');assert.equal(sw.status(),200);assert.match(sw.headers()['cache-control'],/no-store/);pass('worker public and not HTTP cached');
 await page.goto(base+'/login');await page.evaluate(()=>navigator.serviceWorker.ready);await page.reload();await page.waitForFunction(()=>!!navigator.serviceWorker.controller);pass('production worker controls the page');
 await page.goto(base+'/dashboard');assert.match(page.url(),/login/);pass('online authentication still enforced');
 const cached=await page.evaluate(async()=>{const keys=await caches.keys();return (await Promise.all(keys.map(async k=>(await (await caches.open(k)).keys()).map(r=>new URL(r.url).pathname)))).flat();});assert.deepEqual(cached,['/offline.html']);pass('cache contains no account or authentication data');
 await context.setOffline(true);await page.goto(base+'/dashboard');await page.getByRole('heading',{name:"You're offline"}).waitFor();assert.equal(await page.getByRole('textbox').count(),0);pass('offline navigation shows public notice without editable private data');
 for(const [width,height] of [[1440,1000],[390,844],[393,852],[430,932]]) {await page.setViewportSize({width,height});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));if(process.env.AXE_PATH){await page.addScriptTag({path:process.env.AXE_PATH});const violations=await page.evaluate(async()=>(await window.axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}})).violations);assert.deepEqual(violations.map(v=>v.id),[]);}await page.screenshot({path:path.join(out,`${width}-offline.png`),fullPage:true});pass(`${width}px offline layout and accessibility`);}
 await context.setOffline(false);await page.getByRole('link',{name:'Try Command Center again'}).click();await page.waitForURL('**/login**');pass('reconnection returns to authenticated online flow');console.log(`PWA FLOW: ${checks} checks passed`);
}finally{await browser.close();}
