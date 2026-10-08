// Redacted release scan. Secret values are used only for comparisons and never printed.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
for(const file of ['.env.local','.env']) if(fs.existsSync(file))process.loadEnvFile(file);
const allowed=new Set(['NEXT_PUBLIC_SUPABASE_URL','NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY']);
const publicLeaks=Object.keys(process.env).filter(k=>k.startsWith('NEXT_PUBLIC_')&&!allowed.has(k)&&/KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|CLIENT_ID/.test(k)&&process.env[k]);
const secrets=Object.entries(process.env).filter(([k,v])=>!k.startsWith('NEXT_PUBLIC_')&&/KEY|SECRET|PASSWORD|TOKEN|DATABASE_URL/.test(k)&&v&&v.length>=12).map(([,v])=>v);
if(process.env.DATABASE_URL){try{const p=decodeURIComponent(new URL(process.env.DATABASE_URL).password);if(p.length>=8)secrets.push(p);}catch{}}
const patterns=[/sk-(?:proj|svcacct)-[A-Za-z0-9_-]{40,}/g,/AKIA[0-9A-Z]{16}/g,/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g];
const findings=[];let files=0,blobs=0;
function scan(buffer,name){files++;if(secrets.some(v=>buffer.includes(Buffer.from(v))))findings.push({path:name,kind:'configured-secret'});const text=buffer.toString('utf8');if(patterns.some(p=>{p.lastIndex=0;return p.test(text)}))findings.push({path:name,kind:'credential-pattern'});}
const tracked=execFileSync('git',['ls-files','--cached','--others','--exclude-standard','-z']).toString().split('\0').filter(Boolean);
for(const f of tracked)if(fs.existsSync(f)&&fs.statSync(f).isFile())scan(fs.readFileSync(f),f);
function tree(dir){if(!fs.existsSync(dir))return;for(const e of fs.readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,e.name);if(e.isDirectory())tree(p);else if(e.isFile())scan(fs.readFileSync(p),p);}}
for(const d of ['.next/static','.next/dev/static','.next/server/app'])tree(d);
if(process.env.SCAN_LOG_DIR)tree(process.env.SCAN_LOG_DIR);
const objectLines=execFileSync('git',['rev-list','--objects','--all'],{maxBuffer:30*1024*1024}).toString().split('\n');
for(const line of objectLines){const [oid,...p]=line.split(' ');if(!oid||!p.length)continue;const type=execFileSync('git',['cat-file','-t',oid]).toString().trim();if(type!=='blob')continue;blobs++;const b=execFileSync('git',['cat-file','blob',oid],{maxBuffer:50*1024*1024});if(secrets.some(v=>b.includes(Buffer.from(v))))findings.push({path:`history:${p.join(' ')}`,kind:'configured-secret'});for(const pattern of patterns){pattern.lastIndex=0;if(pattern.test(b.toString('utf8')))findings.push({path:`history:${p.join(' ')}`,kind:'credential-pattern'});}}
const ignored=execFileSync('git',['check-ignore','.env.local']).toString().trim()==='.env.local';
console.log(JSON.stringify({filesScanned:files,historyBlobsScanned:blobs,envLocalIgnored:ignored,unsafePublicVariableNames:publicLeaks,findings},null,2));
if(findings.length||publicLeaks.length||!ignored)process.exitCode=1;
