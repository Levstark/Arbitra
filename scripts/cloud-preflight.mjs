import { pathToFileURL } from 'node:url';

// Static readiness checks only. Never connects, deploys, prints values or rotates keys.
export function cloudPreflight(source) {
  const errors=[], warnings=[];
  const value=k=>(source[k]??'').trim();
  const parse=k=>{try{return new URL(value(k));}catch{return null;}};
  const publicHttps=u=>u?.protocol==='https:' && !u.username && !u.password && !['localhost','127.0.0.1','[::1]'].includes(u.hostname);
  const app=parse('APP_URL');
  if(!publicHttps(app)||app.pathname!=='/'||app.search||app.hash)errors.push('APP_URL must be the public HTTPS origin.');
  const db=parse('DATABASE_URL');
  if(!db||!['postgres:','postgresql:'].includes(db.protocol)||['localhost','127.0.0.1','[::1]'].includes(db.hostname))errors.push('DATABASE_URL must point to persistent hosted Postgres; ephemeral PGlite is not supported by this cloud checklist.');
  if(db&&['disable','allow','prefer'].includes(db.searchParams.get('sslmode')))errors.push('DATABASE_URL must not allow an unencrypted remote database connection.');
  const key=value('ENCRYPTION_KEY');
  if(!/^[A-Za-z0-9+/]+={0,2}$/.test(key)||Buffer.from(key,'base64').length!==32)errors.push('ENCRYPTION_KEY must be a base64-encoded 32-byte key. Preserve the existing key when using existing encrypted credentials.');
  const mode=value('AUTH_MODE')|| (value('NEXT_PUBLIC_SUPABASE_URL')&&value('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY')?'supabase':'local');
  if(mode==='supabase'){
    if(!publicHttps(parse('NEXT_PUBLIC_SUPABASE_URL'))||!value('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY'))errors.push('Supabase auth requires its public HTTPS URL and publishable key.');
    warnings.push('Verify the Supabase Site URL and auth callback allowlist for the deployed origin.');
  }else if(mode!=='local'||value('SESSION_SECRET').length<32)errors.push('Local auth requires a stable SESSION_SECRET of at least 32 characters.');
  if(value('NODE_ENV')!=='production')errors.push('NODE_ENV must be production.');
  if(value('DATA_MODE')==='demo'||/^(1|true|yes|on)$/i.test(value('ALLOW_DEMO_DATA')))errors.push('Cloud real-evidence deployment must not enable demo data.');
  if(value('NODE_TLS_REJECT_UNAUTHORIZED')==='0')errors.push('TLS verification must remain enabled.');
  const publicAllowed=new Set(['NEXT_PUBLIC_SUPABASE_URL','NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY']);
  if(Object.keys(source).some(k=>k.startsWith('NEXT_PUBLIC_')&&!publicAllowed.has(k)&&/KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|CLIENT_ID/i.test(k)&&value(k)))errors.push('A credential-like NEXT_PUBLIC_ variable would expose secrets in the client bundle.');
  if(value('OBSIDIAN_API_KEY')||value('OBSIDIAN_API_URL')||value('OBSIDIAN_CA_CERT_PATH'))warnings.push('Omit Mac-only Obsidian credentials and paths from the cloud environment; cloud localhost is not this Mac.');
  if(value('ANALYST_LLM_PROVIDER')==='ollama')warnings.push('Ollama requires a reachable authorised server; cloud localhost is not this Mac.');
  if(value('JOB_RUNNER')==='inngest'){
    if(!value('INNGEST_EVENT_KEY')||!value('INNGEST_SIGNING_KEY'))errors.push('Inngest jobs require event and signing keys.');
  }else warnings.push('Inline jobs cannot promise unattended completion on sleeping or restarting hosts.');
  warnings.push('This check does not verify connectivity, migrations, RLS, provider terms, backups, capacity or browser workflows. Run deployed QA before release.');
  return {ready:errors.length===0,errors,warnings};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const result=cloudPreflight(process.env);console.log(JSON.stringify(result,null,2));if(!result.ready)process.exitCode=1;
}
