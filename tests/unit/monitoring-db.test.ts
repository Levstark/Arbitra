import {describe,it,expect} from 'vitest';
import {eq} from 'drizzle-orm';
import {createTestDb} from '../helpers/test-db';
import {demoAnalysis} from '../helpers/analysis-fixture';
import {schema} from '@/lib/db/client';
import {recordMonitoring,monitoringFor,monitoringHistory} from '@/lib/services/monitoring/service';
import {recordProductObservation,recordImportObservation} from '@/lib/services/intelligence/observation-service';
import type {Snapshot} from '@/lib/monitoring/engine';
import {getProductCase} from '@/lib/services/analyst/product-case-service';
import {decisionFromVerdict} from '@/lib/analyst/decision';
describe('monitoring persistence and ownership',()=>{
 it('uses canonical decisions, writes once, appends imports, and isolates every read and write',async()=>{
  const {db,close}=await createTestDb();try{
   const [a,b]=await db.insert(schema.users).values([{email:'monitor-a@example.com'},{email:'monitor-b@example.com'}]).returning();
   const [p]=await db.insert(schema.products).values({userId:a.id,title:'Recorded product',sourceMarketplace:'AMAZON_UK',sourceProductId:'B0MONITOR1',sourceUrl:'https://example.com/product',dataSource:'user',isDemo:false}).returning();
   const now=new Date();const result=await demoAnalysis('B0DEMO0002',undefined,now);result.isDemo=false;
   const [analysis]=await db.insert(schema.productAnalysis).values({userId:a.id,productId:p.id,result,verdict:result.verdict.code,dataConfidence:result.dataConfidence.score,isDemo:false,calculatedAt:now}).returning();
   await db.insert(schema.ownListingSnapshots).values({userId:a.id,productId:p.id,dedupeKey:'monitor-own',itemId:'123',title:'Own listing',price:24,currency:'USD',observedAt:now,provenance:{}});
   const first=await recordProductObservation(db,{userId:a.id,productId:p.id,analysisId:analysis.id,result,now});
   const history=await monitoringHistory(a.id,p.id,0,db);expect(history).toHaveLength(1);
   const snapshot=history[0].snapshot as Snapshot;expect(snapshot.version).toBe(1);
   expect(snapshot.verdict).toBe(decisionFromVerdict((await getProductCase(a.id,p.id,now,db))!.case.verdict.code));
   expect(snapshot.sourcePrice).toMatchObject({currency:'GBP'});expect(snapshot.ownPrice).toMatchObject({value:24,currency:'USD',provenance:'OWN STORE VERIFIED'});
   await recordMonitoring(db,a.id,p.id,first.observation.id!,new Date(+now+1000));
   expect((await monitoringHistory(a.id,p.id,0,db))[0].snapshot).toEqual(snapshot);
   await recordImportObservation(db,{userId:a.id,productId:p.id,importId:null,now:new Date(+now+2000)});
   expect(await monitoringHistory(a.id,p.id,0,db)).toHaveLength(2);
   expect((await monitoringFor(a.id,[p.id],new Date(+now+3000),'24H',db)).get(p.id)?.trend).toBe('INSUFFICIENT_HISTORY');
   expect((await monitoringFor(b.id,[p.id],new Date(),'30D',db)).size).toBe(0);
   await expect(monitoringHistory(b.id,p.id,0,db)).rejects.toMatchObject({code:'NOT_FOUND'});
   await recordMonitoring(db,b.id,p.id,first.observation.id!,now);
   expect((await monitoringHistory(a.id,p.id,0,db)).find(r=>r.id===first.observation.id)?.snapshot).toEqual(snapshot);
   const rows=await db.select().from(schema.productObservations).where(eq(schema.productObservations.productId,p.id));expect(rows.every(r=>r.userId===a.id)).toBe(true);
  }finally{await close();}
 });
});
