/** Monitoring compares recorded canonical facts. It never computes a commercial verdict. */
export const WINDOWS = { '24H': 1, '7D': 7, '30D': 30, '3M': 90 } as const;
export type Window = keyof typeof WINDOWS;
export type Availability = 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK' | 'UNKNOWN' | 'NOT_MEASURED';
export interface Fact<T> { value: T | null; at: string | null; source: string; provenance: string; currency?: string }
export interface Snapshot {
  version: 1; at: string; currency: string;
  sourcePrice: Fact<number>; soldPrice: Fact<number>; askingPrice: Fact<number>; askingLow: Fact<number>; askingHigh: Fact<number>; ownPrice: Fact<number>;
  availability: Fact<Availability>;
  profit: number | null; margin: number | null; demand: number | null; competition: number | null; opportunity: number | null; confidence: number | null; momentum: number | null;
  verdict: string; minMargin: number; excludesPostage: boolean;
}
export type EventKind = 'SOURCE_PRICE_INCREASE' | 'SOURCE_PRICE_DECREASE' | 'MARKET_PRICE_INCREASE' | 'MARKET_PRICE_DECREASE' | 'AVAILABILITY_CHANGED' | 'MARGIN_DROPPED' | 'MARGIN_IMPROVED' | 'VERDICT_CHANGED' | 'COMPETITION_CHANGED';
export interface Change { kind: EventKind; at: string; before: number | string | null; after: number | string | null; detail: string; source: string; provenance: string }
export type Trend = 'IMPROVING' | 'STABLE' | 'DETERIORATING' | 'NEEDS_ATTENTION' | 'INSUFFICIENT_HISTORY';
export type Action = 'PRICE ACTION REQUIRED' | 'STOCK ACTION REQUIRED' | 'RESEARCH REFRESH REQUIRED';
const DAY = 86400000;
export const round = (n: number) => Math.round(n * 100) / 100;
export function freshness(f: Fact<unknown>, now: Date): 'FRESH' | 'STALE' | 'NOT_MEASURED' {
  if (!f.at || f.value === null || !Number.isFinite(Date.parse(f.at))) return 'NOT_MEASURED';
  return now.getTime() - Date.parse(f.at) > 7 * DAY ? 'STALE' : 'FRESH';
}
export function availability(value: string | null | undefined, failed = false): Availability {
  if (failed) return 'UNKNOWN';
  if (value == null) return 'NOT_MEASURED';
  return ({ in_stock: 'IN_STOCK', out_of_stock: 'OUT_OF_STOCK', low_stock: 'LOW_STOCK', limited: 'LOW_STOCK' } as const)[value as 'in_stock'] ?? 'UNKNOWN';
}
export function meaningfulPrice(before: number, after: number) { return Math.abs(after - before) >= Math.max(0.1, Math.abs(before) * 0.02); }
export function compare(a: Snapshot, b: Snapshot): Change[] {
  const events: Change[] = [];
  const add = (kind: EventKind, before: Change['before'], after: Change['after'], detail: string, fact?: Fact<unknown>) => events.push({kind, before, after, detail, at:b.at, source:fact?.source ?? 'Arbitra authoritative case', provenance:fact?.provenance ?? 'INFERRED'});
  if (Date.parse(b.at) <= Date.parse(a.at)) return events;
  for (const [key,prefix] of [['sourcePrice','SOURCE'],['soldPrice','MARKET']] as const) {
    const x=a[key], y=b[key];
    if(x.value !== null && y.value !== null && x.currency === y.currency && x.source === y.source && x.provenance === y.provenance && freshness(x,new Date(a.at))==='FRESH' && freshness(y,new Date(b.at))==='FRESH' && y.at !== x.at && meaningfulPrice(x.value,y.value))
      add(`${prefix}_PRICE_${y.value>x.value?'INCREASE':'DECREASE'}`,x.value,y.value,`${prefix==='SOURCE'?'Source price':'Typical sold price'} ${y.value>x.value?'↑':'↓'} ${y.currency ?? b.currency} ${Math.abs(round(y.value-x.value)).toFixed(2)}`,y);
  }
  if(a.availability.value!==null && b.availability.value!==null && a.availability.value!==b.availability.value && b.availability.at!==a.availability.at)
    add('AVAILABILITY_CHANGED',a.availability.value,b.availability.value,`Availability: ${a.availability.value.replaceAll('_',' ')} → ${b.availability.value.replaceAll('_',' ')}`,b.availability);
  if(a.currency===b.currency && a.excludesPostage===b.excludesPostage && a.margin!==null && b.margin!==null && (Math.abs(b.margin-a.margin)>=2 || (a.margin>=b.minMargin)!==(b.margin>=b.minMargin)))
    add(b.margin>a.margin?'MARGIN_IMPROVED':'MARGIN_DROPPED',a.margin,b.margin,`Margin ${b.margin>a.margin?'improved':'deteriorated'} ${round(b.margin-a.margin)} percentage points`);
  if(a.verdict!==b.verdict) add('VERDICT_CHANGED',a.verdict,b.verdict,`Decision: ${a.verdict} → ${b.verdict}`);
  if(a.competition!==null && b.competition!==null && Math.abs(b.competition-a.competition)>=Math.max(2,a.competition*.2)) add('COMPETITION_CHANGED',a.competition,b.competition,`Competing sellers: ${a.competition} → ${b.competition}`);
  return events;
}
export function summarise(history: Snapshot[], now=new Date(), window:Window='30D') {
  const sorted=history.filter(s=>s.version===1 && Date.parse(s.at)<=now.getTime()).sort((a,b)=>a.at.localeCompare(b.at));
  const latest=sorted.at(-1) ?? null, previous=sorted.at(-2) ?? null;
  const boundary=now.getTime()-WINDOWS[window]*DAY;
  const baseline=[...sorted].reverse().find(s=>Date.parse(s.at)<=boundary) ?? null;
  const covered=Boolean(baseline && latest && latest!==baseline && now.getTime()-Date.parse(latest.at)<=Math.min(WINDOWS[window],7)*DAY);
  const changes=latest && previous?compare(previous,latest):[];
  if(latest && previous) for(const [key,prefix] of [['sourcePrice','SOURCE_PRICE'],['soldPrice','MARKET_PRICE']] as const) {
    if(previous[key].value!==null)continue;
    const trusted=[...sorted.slice(0,-1)].reverse().find(s=>s[key].value!==null);
    if(trusted)changes.push(...compare(trusted,latest).filter(e=>e.kind.startsWith(prefix)));
  }
  const actions:Action[]=[];
  let trend:Trend='INSUFFICIENT_HISTORY';
  if(latest) {
    const stock=freshness(latest.availability,now)==='FRESH'?latest.availability.value:null;
    if(stock==='OUT_OF_STOCK'||stock==='LOW_STOCK')actions.push('STOCK ACTION REQUIRED');
    if((latest.profit!==null && latest.profit<0)||(latest.margin!==null && latest.margin<latest.minMargin)||changes.some(e=>e.kind==='SOURCE_PRICE_INCREASE'||e.kind==='MARGIN_DROPPED'))actions.push('PRICE ACTION REQUIRED');
    const verdictRank:Record<string,number>={SELL:0,WATCH:1,RESEARCH_REQUIRED:2,AVOID:3};
    const needsResearch=changes.some(e=>(e.kind==='COMPETITION_CHANGED'&&Number(e.after)>Number(e.before))||(e.kind==='VERDICT_CHANGED'&&(verdictRank[String(e.after)]??2)>(verdictRank[String(e.before)]??2)));
    if(needsResearch||freshness(latest.sourcePrice,now)!=='FRESH'||freshness(latest.soldPrice,now)!=='FRESH'||freshness(latest.availability,now)!=='FRESH'||stock==='UNKNOWN'||stock==='NOT_MEASURED')actions.push('RESEARCH REFRESH REQUIRED');
    if(covered && baseline && latest.currency===baseline.currency && latest.excludesPostage===baseline.excludesPostage && ((latest.opportunity!==null&&baseline.opportunity!==null)||(latest.margin!==null&&baseline.margin!==null)||(latest.momentum!==null&&baseline.momentum!==null))) {
      const deltas=[latest.opportunity!==null&&baseline.opportunity!==null? (latest.opportunity-baseline.opportunity)/3:0,latest.margin!==null&&baseline.margin!==null?(latest.margin-baseline.margin)/2:0,latest.momentum!==null&&baseline.momentum!==null?(latest.momentum-baseline.momentum)/5:0];
      const positive=deltas.some(d=>d>=1),negative=deltas.some(d=>d<=-1);
      trend=positive&&!negative?'IMPROVING':negative&&!positive?'DETERIORATING':positive&&negative?'NEEDS_ATTENTION':'STABLE';
      if(stock==='OUT_OF_STOCK')trend='NEEDS_ATTENTION';
    }
  }
  return {latest,previous,changes,actions,trend,window,covered,firstAt:sorted[0]?.at??null,count:sorted.length,availability:latest?(freshness(latest.availability,now)==='STALE'?'STALE':latest.availability.value??'NOT_MEASURED'):'NOT_MEASURED',radar:covered && trend==='IMPROVING'?'GAINING MOMENTUM' as const:covered && trend==='DETERIORATING'?'LOSING MOMENTUM' as const:latest && previous && now.getTime()-Date.parse(latest.at)<=7*DAY && freshness(latest.soldPrice,now)==='FRESH' && latest.verdict==='SELL' && previous.verdict!=='SELL'?'NEW OPPORTUNITY' as const:null};
}
export type MonitoringSummary = ReturnType<typeof summarise>;
