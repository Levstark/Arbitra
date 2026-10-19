import { isUuid } from "@/lib/validation/ids";
import { loadMarketHistory } from "../market/market-intelligence-service";
import { cleanObservations } from "@/lib/market/observations";
import { priceIntelligence } from "@/lib/market/price";
import 'server-only';
import { and, desc, eq, inArray, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import { getDb, schema, type Db } from '@/lib/db/client';
import { realEvidence } from '@/lib/data-policy';
import { getProductCase } from '../analyst/product-case-service';
import { decisionFromVerdict } from '@/lib/analyst/decision';
import { availability, summarise, type Fact, type Snapshot, type Window } from '@/lib/monitoring/engine';
import { AppError } from '@/lib/api/errors';

/** Called only after successful evidence mutations, never by a page read. Snapshot is write-once. */
export async function recordMonitoring(db: Db, userId: string, productId: string, observationId: string, now: Date) {
  const pc=await getProductCase(userId,productId,now,db);
  if(!pc || pc.result.isDemo) return;
  const d=pc.case.d, p=pc.result.product, supplier=d.evidence?.supplier, market=d.evidence?.market, research=d.evidence?.research;
  const currency=d.currency;
  const fact=<T>(value:T|null,at:string|null,source:string,provenance:string,cur=currency):Fact<T>=>({value,at,source,provenance,currency:cur});
  const supplierAt=supplier?.observedAt ?? p.checkedAt;
  const source=supplier ? (supplier.viaCompanion?'Browser Companion':'Supplier import') : p.source;
  const provenance=supplier ? (supplier.viaCompanion?'DIRECTLY OBSERVED':'IMPORTED') : 'STORED PROVIDER OBSERVATION';
  const sold=market?.priceBasis==='sold'?market.typicalPrice:research?.avgSoldPrice ?? null;
  const soldAt=market?.priceBasis==='sold'?market.latestObservedAt:research?.observedAt ?? null;
  const history=(await loadMarketHistory(db,userId,[productId],now)).get(productId);
  const active=history?priceIntelligence([],cleanObservations(history.snapshots,history.rows,{now}).active,now,30):null;
  const activeAt=history?.snapshots.filter(s=>s.kind==='search'||s.kind==='listing').map(s=>s.capturedAt).sort().at(-1)??null;
  const hasActivePrice=active?.median != null;
  const askingAt=hasActivePrice?activeAt:pc.result.calculatedAt;
  const askingSource=hasActivePrice?'Browser Companion active results':d.marketSource ?? 'unavailable';
  const snapshot:Snapshot={version:1,at:now.toISOString(),currency,
    sourcePrice:fact(supplier?.price ?? p.price.value,supplierAt,source,provenance,supplier?.currency ?? currency),
    soldPrice:fact(sold,soldAt,market?.priceBasis==='sold'?'Browser Companion sold results':'Product Research import',market?.priceBasis==='sold'?(market.typicalPriceIncludesPostage?'OBSERVED BUYER TOTAL':'OBSERVED ITEM PRICE'):'IMPORTED SEARCH-LEVEL',market?.priceBasis==='sold'?'GBP':research?.currency ?? currency),
    askingPrice:fact(active?.median ?? pc.result.competition.medianPrice,askingAt,askingSource,'ACTIVE ASKING PRICE',hasActivePrice?'GBP':currency),
    askingLow:fact(active?.low ?? pc.result.competition.lowestPrice,askingAt,askingSource,'ACTIVE ASKING PRICE',hasActivePrice?'GBP':currency),
    askingHigh:fact(active?.high ?? pc.result.competition.highestPrice,askingAt,askingSource,'ACTIVE ASKING PRICE',hasActivePrice?'GBP':currency),
    ownPrice:fact(d.ownListing?.price ?? null,d.ownListing?.observedAt ?? null,'Seller Hub import','OWN STORE VERIFIED',d.ownListing?.currency ?? currency),
    availability:fact(availability(supplier?.stockStatus ?? p.availability.value),supplierAt,source,provenance),
    profit:d.profit.netProfit,margin:d.profit.marginPct,demand:d.scores.demand.score,competition:market?.competition.sellers ?? d.market.uniqueSellers,
    opportunity:d.opportunity.score,confidence:pc.case.confidence.score,momentum:d.scores.momentum.score,verdict:decisionFromVerdict(pc.case.verdict.code),minMargin:pc.settings.minMarginPct,excludesPostage:d.profit.ownPostage==null,
  };
  await db.update(schema.productObservations).set({monitoring:snapshot}).where(and(eq(schema.productObservations.id,observationId),eq(schema.productObservations.userId,userId),eq(schema.productObservations.productId,productId),isNull(schema.productObservations.monitoring)));
}
export async function tryRecordMonitoring(db:Db,userId:string,productId:string,observationId:string|undefined,now:Date) {
  if(!observationId)return;
  try {await recordMonitoring(db,userId,productId,observationId,now);} catch {console.warn(JSON.stringify({event:'monitoring-record-failed'}));}
}

/** At most 100 records per product and 100 products, using one batched query. Older history is paginated separately. */
export async function monitoringFor(userId:string, productIds:string[], now=new Date(), window:Window='30D',dbIn?:Db) {
  const db=dbIn??await getDb(), ids=[...new Set(productIds)].slice(0,100);
  if(!ids.length)return new Map<string,ReturnType<typeof summarise>>();
  const o=schema.productObservations,p=schema.products;
  const ranked=db.select({productId:o.productId,snapshot:o.monitoring,rank:sql<number>`row_number() over (partition by ${o.productId} order by ${o.observedAt} desc, ${o.id} desc)`.as('rank')}).from(o).innerJoin(p,eq(o.productId,p.id)).where(and(eq(o.userId,userId),eq(p.userId,userId),realEvidence(p.isDemo),realEvidence(o.isDemo),inArray(o.productId,ids),isNotNull(o.monitoring))).as('ranked_monitoring');
  const rows=await db.select().from(ranked).where(lte(ranked.rank,100));
  const grouped=new Map<string,Snapshot[]>();
  for(const row of rows){const list=grouped.get(row.productId)??[];list.push(row.snapshot as Snapshot);grouped.set(row.productId,list);}
  return new Map([...grouped].map(([id,history])=>[id,summarise(history,now,window)]));
}
export async function monitoringHistory(userId:string,productId:string,offset=0,dbIn?:Db) {
  if(!isUuid(productId))throw new AppError("NOT_FOUND","Product not found.");
  const db=dbIn??await getDb();
  const [owned]=await db.select({id:schema.products.id}).from(schema.products).where(and(eq(schema.products.userId,userId),eq(schema.products.id,productId),realEvidence(schema.products.isDemo))).limit(1);
  if(!owned)throw new AppError('NOT_FOUND','Product not found.');
  return db.select({id:schema.productObservations.id,snapshot:schema.productObservations.monitoring}).from(schema.productObservations).where(and(eq(schema.productObservations.userId,userId),eq(schema.productObservations.productId,productId),isNotNull(schema.productObservations.monitoring))).orderBy(desc(schema.productObservations.observedAt),desc(schema.productObservations.id)).limit(21).offset(offset);
}
export async function portfolioMonitoring(userId:string) {
  const db=await getDb();
  const products=await db.select({id:schema.products.id,title:schema.products.title}).from(schema.products).where(and(eq(schema.products.userId,userId),realEvidence(schema.products.isDemo))).orderBy(desc(schema.products.updatedAt)).limit(100);
  const summaries=await monitoringFor(userId,products.map(p=>p.id),new Date(),'30D',db);
  return products.map(p=>({...p,summary:summaries.get(p.id)??summarise([])}));
}
