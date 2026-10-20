import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import manifest from '@/app/manifest';
function harness(offline=false) {
 const listeners:Record<string,(e:unknown)=>void>={}; const added:string[]=[]; const removed:string[]=[];
 const cache={add:async(r:Request)=>{added.push(r.url);},match:async()=>new Response('public offline notice')};
 vm.runInNewContext(readFileSync('public/sw.js','utf8'),{self:{addEventListener:(n:string,f:(e:unknown)=>void)=>{listeners[n]=f;},location:{origin:'https://arbitra.test'},clients:{claim:async()=>{}}},caches:{open:async()=>cache,keys:async()=>['unrelated-cache','arbitra-offline-v0','arbitra-offline-v1'],delete:async(k:string)=>{removed.push(k);}},Request:class extends Request{constructor(u:string,o?:RequestInit){super(new URL(u,'https://arbitra.test'),o);}},Response,URL,fetch:async()=>{if(offline)throw Error('offline');return new Response('private account data');}});
 return {listeners,added,removed};
}
describe('public-only PWA',()=>{
 it('installs only a public offline document and cleans only obsolete owned caches',async()=>{const h=harness();let work:Promise<unknown>;h.listeners.install({waitUntil:(p:Promise<unknown>)=>{work=p;}});await work!;expect(h.added).toEqual(['https://arbitra.test/offline.html']);h.listeners.activate({waitUntil:(p:Promise<unknown>)=>{work=p;}});await work!;expect(h.removed).toEqual(['arbitra-offline-v0']);});
 it('passes API, writes and cross-origin requests through untouched',()=>{const h=harness(true);for(const request of [{method:'POST',mode:'navigate',url:'https://arbitra.test/actions'},{method:'GET',mode:'cors',url:'https://arbitra.test/api/products'},{method:'GET',mode:'navigate',url:'https://other.test'}])h.listeners.fetch({request,respondWith:()=>{throw Error('must not intercept');}});});
 it('does not cache private navigation responses; offline navigation receives only the public notice',async()=>{for(const offline of [false,true]){const h=harness(offline);let result:Promise<Response>;h.listeners.fetch({request:{method:'GET',mode:'navigate',url:'https://arbitra.test/products/private'},respondWith:(p:Promise<Response>)=>{result=p;}});expect(await (await result!).text()).toBe(offline?'public offline notice':'private account data');expect(h.added).toEqual([]);}});
 it('defines standalone launch and required icon sizes',()=>{expect(manifest()).toMatchObject({start_url:'/dashboard',display:'standalone',scope:'/'});expect(manifest().icons?.map(i=>i.sizes)).toEqual(['192x192','512x512']);});
});
