import Link from 'next/link';
import { monitoringFor, portfolioMonitoring } from '@/lib/services/monitoring/service';
import { summarise } from '@/lib/monitoring/engine';
import { MonitoringHistory } from './history';
export async function ProductMonitoring({userId,productId}:{userId:string;productId:string}) {
  const summaries=await monitoringFor(userId,[productId]).catch(()=>null);
  if(!summaries)return <p role="status" className="text-xs text-muted-foreground">Monitoring is temporarily unavailable. Your current research is still shown.</p>;
  return <MonitoringHistory productId={productId} initial={summaries.get(productId)??summarise([])}/>;
}
export async function MonitoringOverview({userId,now}:{userId:string;now:number}) {
  const rows=await portfolioMonitoring(userId).catch(()=>null);
  if(!rows)return <p role="status" className="text-xs">Monitoring summary is temporarily unavailable.</p>;
    const recent=rows.filter(r=>r.summary.latest&&now-Date.parse(r.summary.latest.at)<=7*86400000);
    const counts=[['Price changes',recent.filter(r=>r.summary.changes.some(c=>c.kind.includes('PRICE'))).length],['Stock changes',recent.filter(r=>r.summary.changes.some(c=>c.kind==='AVAILABILITY_CHANGED')).length],['Products deteriorating',rows.filter(r=>r.summary.trend==='DETERIORATING').length],['Products improving',rows.filter(r=>r.summary.trend==='IMPROVING').length]] as const;
    const attention=rows.filter(r=>r.summary.actions.length);
    return <section className="surface-panel space-y-3 rounded-lg p-4" aria-label="Monitoring overview"><h2 className="font-semibold">Monitoring</h2><p className="text-xs text-muted-foreground">Latest change per product in 7 days · trends over 30D · up to 100 recently updated products</p><dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">{counts.map(([label,n])=><div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="text-lg font-semibold">{n}</dd></div>)}</dl><details><summary className="min-h-11 cursor-pointer py-2 text-sm">Action required · {attention.length}</summary><ul className="space-y-2">{attention.slice(0,10).map(r=><li key={r.id}><Link className="block min-h-11 text-sm hover:underline" href={`/products/${r.id}`}>{r.title}<span className="block text-xs text-warn">{r.summary.actions.join(' · ')}</span></Link></li>)}</ul>{!attention.length&&<p className="text-xs">No recorded monitoring actions. Products without snapshots need their first analysis or capture.</p>}</details></section>;
}
