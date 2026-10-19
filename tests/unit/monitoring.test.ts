import { describe,it,expect } from 'vitest';
import { availability,compare,freshness,meaningfulPrice,summarise,type Snapshot,type Window } from '@/lib/monitoring/engine';
const now=new Date('2026-10-19T12:00:00Z');
export function snapshot(age=0, patch:Partial<Snapshot>={}):Snapshot {
 const at=new Date(+now-age*86400000).toISOString();
 const price=(value:number)=>({value,at,source:'capture',provenance:'DIRECTLY OBSERVED',currency:'GBP'});
 return {version:1,at,currency:'GBP',sourcePrice:price(10),soldPrice:price(20),askingPrice:price(22),askingLow:price(19),askingHigh:price(25),ownPrice:price(21),availability:{value:'IN_STOCK',at,source:'capture',provenance:'DIRECTLY OBSERVED'},profit:5,margin:25,demand:60,competition:5,opportunity:70,confidence:75,momentum:50,verdict:'SELL',minMargin:15,excludesPostage:false,...patch};
}
describe('monitoring comparison',()=>{
 it('ignores penny noise but detects economically meaningful price changes',()=>{
  expect(meaningfulPrice(10,10.01)).toBe(false);expect(meaningfulPrice(1,1.1)).toBe(true);
  const a=snapshot(1),b=snapshot();b.sourcePrice.value=12;b.soldPrice.value=22;
  expect(compare(a,b).map(e=>e.kind)).toEqual(['SOURCE_PRICE_INCREASE','MARKET_PRICE_INCREASE']);
  expect(compare(b,a)).toEqual([]);
 });
 it('never compares currencies, source scopes or item prices against buyer totals',()=>{
  const a=snapshot(1),b=snapshot();b.sourcePrice.value=15;b.sourcePrice.currency='EUR';b.soldPrice.value=25;b.soldPrice.provenance='IMPORTED SEARCH-LEVEL';
  expect(compare(a,b)).toEqual([]);
 });
 it('retains source and timestamps on stock transitions, including UNKNOWN',()=>{
  const a=snapshot(1),b=snapshot();b.availability.value='OUT_OF_STOCK';expect(compare(a,b)[0]).toMatchObject({kind:'AVAILABILITY_CHANGED',before:'IN_STOCK',after:'OUT_OF_STOCK',source:'capture',at:b.at});
  b.availability.value='UNKNOWN';expect(compare(a,b)[0].after).toBe('UNKNOWN');
 });
 it('provider failure, missing availability and low stock have distinct meanings',()=>{
  expect(availability('out_of_stock',true)).toBe('UNKNOWN');expect(availability(null)).toBe('NOT_MEASURED');expect(availability('unknown')).toBe('UNKNOWN');expect(availability('limited')).toBe('LOW_STOCK');expect(availability('low_stock')).toBe('LOW_STOCK');
 });
 it('uses evidence age, not the time the summary was checked',()=>{
  const b=snapshot();b.availability.at=snapshot(9).at;b.sourcePrice.at=snapshot(9).at;
  expect(freshness(b.sourcePrice,now)).toBe('STALE');expect(summarise([b],now).availability).toBe('STALE');expect(summarise([b],now).actions).toContain('RESEARCH REFRESH REQUIRED');
 });
 it.each(['24H','7D','30D','3M'] as Window[])('requires real window coverage for %s',window=>{
  const required={'24H':1,'7D':7,'30D':30,'3M':90}[window];
  expect(summarise([snapshot(required-.1),snapshot()],now,window).covered).toBe(false);
  expect(summarise([snapshot(required+.1),snapshot()],now,window).covered).toBe(true);
 });
 it('eight days never becomes thirty days of history',()=>expect(summarise([snapshot(8),snapshot()],now,'30D').trend).toBe('INSUFFICIENT_HISTORY'));
 it('trend labels do not overwrite verdicts, including SELL deteriorating and AVOID improving',()=>{
  const a=snapshot(31),sell=snapshot(0,{opportunity:60});expect(summarise([a,sell],now).trend).toBe('DETERIORATING');expect(sell.verdict).toBe('SELL');
  const avoid=snapshot(0,{opportunity:80,verdict:'AVOID',profit:-1});const s=summarise([a,avoid],now);expect(s.trend).toBe('IMPROVING');expect(s.latest?.verdict).toBe('AVOID');expect(s.actions).toContain('PRICE ACTION REQUIRED');expect(s.radar).toBe('GAINING MOMENTUM');
 });
 it('reports stable, mixed trends and insufficient unknown metrics separately',()=>{
  expect(summarise([snapshot(31),snapshot()],now).trend).toBe('STABLE');
  expect(summarise([snapshot(31),snapshot(0,{opportunity:80,margin:20})],now).trend).toBe('NEEDS_ATTENTION');
  expect(summarise([snapshot(31,{opportunity:null,margin:null,momentum:null}),snapshot(0,{opportunity:null,margin:null,momentum:null})],now).trend).toBe('INSUFFICIENT_HISTORY');
 });
 it('detects margin threshold crossings and action states without executing writes',()=>{
  const a=snapshot(1,{margin:15.1}),b=snapshot(0,{margin:14.9,competition:9,verdict:'WATCH'});b.availability.value='OUT_OF_STOCK';
  expect(compare(a,b).map(e=>e.kind)).toEqual(['AVAILABILITY_CHANGED','MARGIN_DROPPED','VERDICT_CHANGED','COMPETITION_CHANGED']);
  expect(summarise([a,b],now).actions).toEqual(['STOCK ACTION REQUIRED','PRICE ACTION REQUIRED','RESEARCH REFRESH REQUIRED']);
 });
 it('does not present old snapshots as new opportunities',()=>{expect(summarise([snapshot(40,{verdict:'WATCH'}),snapshot(32)],now).radar).toBe(null);});
});
