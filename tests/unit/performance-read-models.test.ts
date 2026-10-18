import { describe, it, expect, vi } from 'vitest';
import { createTestDb } from '../helpers/test-db';
import { demoAnalysis } from '../helpers/analysis-fixture';
import { schema } from '@/lib/db/client';
import { buildDossiers } from '@/lib/services/analyst/dossier-service';
import { loadCatalog } from '@/lib/services/analyst/tools';
import { queryProfileLogger } from '@/lib/db/profile';

describe('Checkpoint D latest stored analysis', () => {
  it('selects one latest result per product, retains recent order and isolates owners', async () => {
    const {db,close}=await createTestDb();
    try {
      const now=new Date();
      const result=await demoAnalysis('B0DEMO0002',undefined,now);
      const [a,b]=await db.insert(schema.users).values([{email:'perf-a@example.com'},{email:'perf-b@example.com'}]).returning();
      const products=await db.insert(schema.products).values([a,a,b].map((u,i)=>({userId:u.id,title:`Product ${i}`,sourceMarketplace:'AMAZON_UK',sourceProductId:`PERF${i}`,sourceUrl:`https://example.com/${i}`,isDemo:true,dataSource:'demo'}))).returning();
      for(const [i,p] of products.entries()) {
        for(let age=0;age<4;age++) {
          const at=new Date(now.getTime()-(age*10+i)*1000);
          await db.insert(schema.productAnalysis).values({userId:p.userId,productId:p.id,isDemo:true,dataConfidence:result.dataConfidence.score,verdict:result.verdict.code,opportunityScore:100-age,result:{...result,calculatedAt:at.toISOString()},calculatedAt:at});
        }
      }
      const bundle=await buildDossiers(db,a.id,{now});
      expect(bundle.total).toBe(2);
      expect(bundle.catalog.map(x=>x.productId)).toEqual(products.slice(0,2).map(x=>x.id));
      expect(bundle.catalog.map(x=>x.opportunity)).toEqual([100,100]);
      expect(bundle.results.size).toBe(2);
      expect((await buildDossiers(db,b.id,{now,productIds:[products[0].id]})).dossiers).toEqual([]);
      const catalog=await loadCatalog(db,a.id,now);
      expect(catalog.products.map(x=>x.productId)).toEqual(products.slice(0,2).map(x=>x.id));
    }finally{await close();}
  });
  it('profiling is opt-in and never logs SQL or parameter values',()=>{
    vi.stubEnv('ARBITRA_DB_PROFILE','');expect(queryProfileLogger()).toBeUndefined();
    vi.stubEnv('ARBITRA_DB_PROFILE','1');const spy=vi.spyOn(console,'info').mockImplementation(()=>{});
    try{queryProfileLogger()!.logQuery('select secret_column from private_table where key = $1',['do-not-log']);
      const emitted=String(spy.mock.calls[0][0]);expect(emitted).not.toMatch(/secret_column|private_table|do-not-log/);expect(JSON.parse(emitted).shape).toMatch(/^[a-f0-9]{16}$/);
    }finally{spy.mockRestore();vi.unstubAllEnvs();}
  });
});
