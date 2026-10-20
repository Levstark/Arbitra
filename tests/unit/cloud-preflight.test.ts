import { expect, it } from 'vitest';
// @ts-expect-error Script is also used directly by the host, outside the application bundle.
import { cloudPreflight } from '../../scripts/cloud-preflight.mjs';
const valid={NODE_ENV:'production',APP_URL:'https://arbitra.example',DATABASE_URL:'postgresql://user:private-password@db.example/db?sslmode=require',AUTH_MODE:'local',SESSION_SECRET:'s'.repeat(32),ENCRYPTION_KEY:Buffer.alloc(32,7).toString('base64'),DATA_MODE:'live'};
it('permits a configured real-evidence host without marketplace or paid AI keys',()=>{expect(cloudPreflight(valid).ready).toBe(true);});
it('rejects missing persistent storage, insecure origin and unsafe production secrets',()=>{const r=cloudPreflight({});expect(r.ready).toBe(false);expect(r.errors.length).toBeGreaterThanOrEqual(4);});
it('blocks demo, TLS bypass, unsafe public credentials and unencrypted database config',()=>{for(const change of [{DATA_MODE:'demo'},{ALLOW_DEMO_DATA:'true'},{NODE_TLS_REJECT_UNAUTHORIZED:'0'},{NEXT_PUBLIC_OPENAI_KEY:'sentinel-secret'},{DATABASE_URL:'postgres://user:secret@db.example/db?sslmode=disable'},{APP_URL:'http://localhost:3000'}])expect(cloudPreflight({...valid,...change}).ready).toBe(false);});
it('reports only fixed explanations, never credentials or private origins',()=>{const result=JSON.stringify(cloudPreflight({...valid,NEXT_PUBLIC_PRIVATE_TOKEN:'do-not-print',OBSIDIAN_API_KEY:'vault-secret'}));for(const secret of ['do-not-print','vault-secret',valid.DATABASE_URL,valid.SESSION_SECRET,valid.ENCRYPTION_KEY])expect(result).not.toContain(secret);expect(result).toContain('Obsidian');});
it('requires both Inngest keys when that runner is selected',()=>{expect(cloudPreflight({...valid,JOB_RUNNER:'inngest'}).ready).toBe(false);});
