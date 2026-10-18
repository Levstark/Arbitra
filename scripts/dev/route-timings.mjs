import fs from 'node:fs';
import assert from 'node:assert/strict';
const {chromium} = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base=process.env.BASE_URL;
assert(['localhost','127.0.0.1'].includes(new URL(base).hostname),'Local isolated benchmark only');
assert(process.env.DATA_MODE==='demo' && process.env.DATABASE_URL==='', 'Disposable demo server required');
const health=await fetch(base+'/api/health',{signal:AbortSignal.timeout(10000)}).then(r=>r.json());
assert(health.database==='pglite','Benchmark refuses a PostgreSQL/Supabase server');
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
const context=await browser.newContext({viewport:{width:1440,height:900}});
const page=await context.newPage();
page.setDefaultTimeout(20000);
try {
 await page.goto(base+'/signup');
 await page.locator('#email').fill(`perf-${Date.now()}@example.com`);
 await page.locator('#password').fill('local-performance-only');
 await page.locator('form button[type=submit]').click();
 await page.waitForURL('**/dashboard');
 const ids=[];
 for(let n=1;n<=4;n++) {
 const r=await page.request.post(base+'/api/analyse-product',{data:{url:`https://www.amazon.co.uk/dp/B0DEMO000${n}`},timeout:30000});
 assert(r.ok(),`Seed failed ${r.status()}`); const j=await r.json(); ids.push(j.data?.productId??j.productId);
 }
 const routes=['/dashboard','/discover',`/products/${ids[0]}`,'/sellers','/pulse','/scanner','/watchlist',`/studio/listing?product=${ids[0]}`,'/studio/bulk','/analyst','/agents','/data','/settings'];
 const result=[];
 for(const route of routes){
 const samples=[];
 for(let i=0;i<3;i++){
 const t=performance.now();const r=await page.goto(base+route,{waitUntil:'load'});assert(r.ok(),`${route} ${r.status()}`);
 await page.locator('main').waitFor();
 await page.waitForFunction(()=>document.querySelector('main')?.innerText.trim().length>40);
 const meaningfulMs=Math.round(performance.now()-t);
 const timing=await page.evaluate(()=>{const n=performance.getEntriesByType('navigation')[0]; const js=performance.getEntriesByType('resource').filter(r=>r.name.includes('.js'));return {ttfbMs:Math.round(n.responseStart-n.requestStart),documentMs:Math.round(n.responseEnd-n.requestStart),jsBytes:js.reduce((a,r)=>a+r.encodedBodySize,0)};});
 samples.push({meaningfulMs,...timing});
 }
 result.push({route:route.replace(ids[0],':product'),samples});console.log(JSON.stringify(result.at(-1)));
 }
 fs.writeFileSync(process.env.PERF_OUT??'/tmp/arbitra-route-timings.json',JSON.stringify({catalogue:'4 fictional demo products, fresh account; local PGlite; three full navigations; first sample cold route, remaining warm',results:result},null,2));
}finally{await browser.close();}
