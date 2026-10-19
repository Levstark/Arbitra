import { freshness, type MonitoringSummary } from '@/lib/monitoring/engine';
export function MonitoringSummaryView({summary:s,nowIso=new Date().toISOString()}:{summary:MonitoringSummary;nowIso?:string}) {
  const latest=s.latest;
  const money=(v:number|null|undefined,currency=latest?.currency??'GBP')=>v==null?'Not measured':`${currency} ${v.toFixed(2)}`;
  return <div className="space-y-2 text-sm" data-testid="monitoring-summary">
    <p className="font-medium">Performance: {s.trend.replaceAll('_',' ')}</p>
    <p className="text-xs text-muted-foreground">{s.window}: {s.covered?'Recorded endpoints available — sampled history, not continuous coverage':'INSUFFICIENT HISTORY — no complete observation span for this window'}</p>
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <div><dt className="text-xs text-muted-foreground">Source price</dt><dd>{money(latest?.sourcePrice.value,latest?.sourcePrice.currency)}</dd></div>
      <div><dt className="text-xs text-muted-foreground">Typical sold price</dt><dd>{money(latest?.soldPrice.value,latest?.soldPrice.currency)}</dd></div>
      <div><dt className="text-xs text-muted-foreground">Profit / margin</dt><dd>{money(latest?.profit)} / {latest?.margin==null?'—':`${latest.margin.toFixed(1)}%`}</dd></div>
      <div><dt className="text-xs text-muted-foreground">Availability</dt><dd>{s.availability.replaceAll('_',' ')}</dd></div>
    </dl>
    {latest?.excludesPostage&&<p className="text-xs text-muted-foreground">Profit excludes your postage cost.</p>}
    {s.changes.length>0&&<ul className="space-y-1 text-xs">{s.changes.slice(0,4).map(e=><li key={e.kind}>{e.detail}</li>)}</ul>}
    {s.actions.length>0&&<p className="text-xs text-warn">{s.actions.join(' · ')}</p>}
    {latest?<p className="text-xs text-muted-foreground">Recorded {new Date(latest.at).toLocaleString('en-GB')} · Source evidence {freshness(latest.sourcePrice,new Date(nowIso)).replaceAll('_',' ')} · {latest.sourcePrice.source} · {latest.sourcePrice.provenance}. No automatic marketplace updates.</p>:<p className="text-xs text-muted-foreground">Monitoring history starts with your next analysis, import or capture. Existing evidence is preserved; past decisions are not reconstructed.</p>}
  </div>;
}
