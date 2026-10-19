'use client';
import { useState } from 'react';
import { api } from '@/lib/client-api';
import { freshness, WINDOWS, type Window, type Snapshot, type MonitoringSummary } from '@/lib/monitoring/engine';
import { MonitoringSummaryView } from './summary';
interface Response {summary:MonitoringSummary;history:Array<{id:string;snapshot:Snapshot}>;nextOffset:number|null}
export function MonitoringHistory({productId,initial}:{productId:string;initial:MonitoringSummary}) {
  const [summary,setSummary]=useState(initial),[rows,setRows]=useState<Response['history']>([]),[next,setNext]=useState<number|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[opened,setOpened]=useState(false);
  async function load(window:Window,offset=0){setBusy(true);setError('');try{const r=await api<Response>(`/api/products/${productId}/monitoring?window=${window}&offset=${offset}`);setSummary(r.summary);setRows(old=>offset?[...old,...r.history]:r.history);setNext(r.nextOffset);}catch{setError('History could not refresh. Your saved summary is still shown.');}finally{setBusy(false);}}
  return <section className="surface-panel mx-auto max-w-4xl space-y-3 rounded-lg p-4" aria-label="Product monitoring" data-testid="product-monitoring">
    <h2 className="font-semibold">Monitoring & changes</h2>
    <div className="flex flex-wrap gap-2" aria-label="Monitoring time window">{Object.keys(WINDOWS).map(w=><button key={w} className="min-h-11 rounded border border-border px-3 text-sm aria-pressed:border-core" aria-pressed={summary.window===w} disabled={busy} onClick={()=>void load(w as Window)}>{w}</button>)}</div>
    <MonitoringSummaryView summary={summary}/>
    {busy&&<p role="status" className="text-xs">Loading saved history…</p>}{error&&<p role="alert" className="text-xs text-warn">{error}</p>}
    <details onToggle={e=>{if(e.currentTarget.open&&!opened){setOpened(true);void load(summary.window);}}}>
      <summary className="min-h-11 cursor-pointer py-3 text-sm">Observation history & provenance</summary>
      <ol className="space-y-3">{rows.map(({id,snapshot:s})=><li key={id} className="rounded border border-border p-3 text-xs space-y-2">
        <p>{new Date(s.at).toLocaleString('en-GB')} · Decision at observation: {s.verdict.replaceAll('_',' ')}</p>
        <p>Profit {s.profit==null?'Not measured':`${s.currency} ${s.profit.toFixed(2)}`} · Margin {s.margin==null?'Not measured':`${s.margin.toFixed(1)}%`}{s.excludesPostage?' · excludes your postage':''}</p>
        <p>Opportunity {s.opportunity??'—'} · Confidence {s.confidence??'—'} · Demand {s.demand??'—'} · Momentum {s.momentum??'—'} · Sellers {s.competition??'—'}</p>
        {(['sourcePrice','soldPrice','askingPrice','askingLow','askingHigh','ownPrice','availability'] as const).map(key=><p key={key} className="break-words">{({sourcePrice:'Source price',soldPrice:'Typical sold price',askingPrice:'Active asking price',askingLow:'Active asking low',askingHigh:'Active asking high',ownPrice:'Own listing price',availability:'Availability'})[key]}: {s[key].value??'NOT MEASURED'} {key==='availability'?'':s[key].currency} · {s[key].source} · {s[key].provenance} · {freshness(s[key],new Date()).replaceAll('_',' ')} · {s[key].at?new Date(s[key].at!).toLocaleString('en-GB'):'Not measured'}</p>)}
      </li>)}</ol>
      {opened&&!busy&&!rows.length&&<p className="text-xs">No monitoring snapshots recorded yet.</p>}
      {next!==null&&<button className="min-h-11 px-3 underline" disabled={busy} onClick={()=>void load(summary.window,next)}>Load older observations</button>}
    </details>
  </section>;
}
