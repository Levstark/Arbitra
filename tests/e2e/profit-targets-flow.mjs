import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base=process.env.BASE_URL ?? 'http://localhost:3002';
assert(['localhost','127.0.0.1'].includes(new URL(base).hostname));
const out=process.env.E2E_OUT ?? '.e2e/profit-targets';fs.mkdirSync(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
const context=await browser.newContext({viewport:{width:1440,height:1000}});
const page=await context.newPage();let checks=0;
const pass=(s)=>{checks++;console.log('PASS '+s);};
try {
 await page.goto(base+'/signup');await page.locator('#email').fill(`targets-${Date.now()}@example.invalid`);await page.locator('#password').fill('disposable-targets-check');await page.locator('form button[type=submit]').click();await page.waitForURL('**/dashboard');
 await page.goto(base+'/calculator');const targets=page.getByTestId('pricing-targets');
 await page.locator('#pc-supplierPrice').fill('10');await page.locator('#pc-supplierShipping').fill('0');await page.locator('#pi-shippingCost').fill('2');await page.locator('#pi-packagingCost').fill('1');await page.locator('#pc-otherCosts').fill('0');await page.locator('#pi-targetMargin').fill('20');await page.locator('#pi-targetProfit').fill('3');
 assert((await targets.innerText()).includes('£21.03'));pass('target margin solves without a sale price using configured fees and all entered costs');
 await page.locator('#pi-shippingCost').fill('');assert((await targets.innerText()).includes('Unknown costs are not free'));assert(!(await targets.innerText()).includes('Price meeting both targets'));pass('missing own postage blocks a complete target quote');
 await page.locator('#pi-shippingCost').fill('2');await page.locator('#pc-supplierShipping').fill('');assert((await targets.innerText()).includes('Unknown costs are not free'));pass('missing supplier delivery remains unknown');
 await page.locator('#pc-supplierShipping').fill('0');await page.locator('#pi-targetMargin').fill('90');assert((await targets.innerText()).includes('unreachable'));pass('unreachable targets are explicit');
 await page.locator('#pi-targetMargin').fill('100');assert((await targets.innerText()).includes('not including'));pass('invalid margin is rejected');
 await page.locator('#pi-targetMargin').fill('20');await page.locator('#pc-salePrice').fill('30');
 for(const [width,height] of [[1440,1000],[390,844],[393,852],[430,932]]) {
  await page.setViewportSize({width,height});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  if(process.env.AXE_PATH){await page.addScriptTag({path:process.env.AXE_PATH});const violations=await page.evaluate(async()=> (await window.axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}})).violations);assert.deepEqual(violations.map(v=>v.id),[]);}
  await page.screenshot({path:path.join(out,`${width}-targets.png`),fullPage:true});pass(`${width}px targets and accessibility`);
 }
 await page.reload();assert.equal(await page.locator('#pi-targetMargin').inputValue(),'15');pass('what-if targets do not overwrite saved settings');
 console.log(`PROFIT TARGETS FLOW: ${checks} checks passed`);
}finally{await browser.close();}
