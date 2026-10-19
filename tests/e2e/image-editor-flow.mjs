import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const base=process.env.BASE_URL ?? 'http://localhost:3002';assert(['localhost','127.0.0.1'].includes(new URL(base).hostname));
const out=process.env.E2E_OUT ?? '.e2e/image-editor';fs.mkdirSync(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
const context=await browser.newContext({viewport:{width:1440,height:1000}});const page=await context.newPage();let checks=0;
const pass=s=>{checks++;console.log('PASS '+s);};
try{
 await page.goto(base+'/signup');await page.locator('#email').fill(`image-${Date.now()}@example.invalid`);await page.locator('#password').fill('disposable-image-check');await page.locator('form button[type=submit]').click();await page.waitForURL('**/dashboard');await page.goto(base+'/studio/creative');
 const fixture=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=200;c.height=100;const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,200,100);ctx.fillStyle='red';ctx.fillRect(75,25,50,50);return c.toDataURL('image/png').split(',')[1];});
 const bytes=Buffer.from(fixture,'base64');fs.writeFileSync(path.join(out,'editor-fixture.png'),bytes);
 let posts=0;page.on('request',r=>{if(r.method()==='POST')posts++;});
 const editor=page.getByTestId('local-image-editor');await page.getByLabel('Choose an image to edit').setInputFiles({name:'test-product.png',mimeType:'image/png',buffer:bytes});await editor.getByAltText('Original uploaded product').waitFor();
 await page.getByLabel('Output longest side (px)').fill('400');await page.getByRole('button',{name:'Apply edits',exact:true}).click();await page.getByRole('link',{name:'Download edited PNG',exact:true}).waitFor();
 let download=page.waitForEvent('download');await page.getByRole('link',{name:'Download original',exact:true}).click();assert.deepEqual(fs.readFileSync(await (await download).path()),bytes);pass('original download preserves all source bytes');
 const dims=await page.getByAltText('Edited product preview — review before export').evaluate(img=>({width:img.naturalWidth,height:img.naturalHeight}));assert.deepEqual(dims,{width:400,height:200});pass('proportional resize produces actual output dimensions');
 await page.getByLabel('Remove a plain background connected to the image edge').check();await page.getByRole('button',{name:'Apply edits',exact:true}).click();await page.getByRole('link',{name:'Download edited PNG',exact:true}).waitFor();
 async function alphas(){await page.waitForFunction(()=>{const img=document.querySelector('img[alt="Edited product preview — review before export"]');return img?.complete && img.naturalWidth>0;});return page.getByAltText('Edited product preview — review before export').evaluate(img=>{const c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;const x=c.getContext('2d');x.drawImage(img,0,0);return {edge:x.getImageData(0,0,1,1).data[3],centre:x.getImageData(c.width/2,c.height/2,1,1).data[3]};});}
 assert.deepEqual(await alphas(),{edge:0,centre:255});pass('background removed without removing the test product');
 await page.getByLabel('Fill transparent areas with white').check();await page.getByLabel('Crop left %').fill('25');await page.getByLabel('Crop right %').fill('25');await page.getByRole('button',{name:'Apply edits',exact:true}).click();await page.getByRole('link',{name:'Download edited PNG',exact:true}).waitFor();assert.deepEqual(await alphas(),{edge:255,centre:255});
 download=page.waitForEvent('download');await page.getByRole('link',{name:'Download edited PNG',exact:true}).click();const output=fs.readFileSync(await (await download).path());assert.equal(output.readUInt32BE(16),400);assert.equal(output.readUInt32BE(20),400);pass('crop and white fill export a real square PNG');
 for(const [width,height] of [[1440,1000],[390,844],[393,852],[430,932]]){await page.setViewportSize({width,height});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));if(process.env.AXE_PATH){await page.addScriptTag({path:process.env.AXE_PATH});const v=await page.evaluate(async()=> (await window.axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}})).violations);assert.deepEqual(v.map(x=>x.id),[]);}await page.screenshot({path:path.join(out,`${width}-editor.png`),fullPage:true});pass(`${width}px editor and accessibility`);}
 await page.getByRole('button',{name:'Reset to original'}).click();assert.equal(await page.getByRole('link',{name:'Download edited PNG',exact:true}).count(),0);assert.equal(await page.getByLabel('Crop left %').inputValue(),'0');assert.equal(posts,0);pass('reset clears edits and editing never uploads the photo');
 console.log(`IMAGE EDITOR FLOW: ${checks} checks passed`);
}finally{await browser.close();}
