// Disposable Creosmark PostgreSQL qualification. Never targets an existing database.
import {spawnSync} from 'node:child_process';
import {readdirSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';

const container='supabase_db_cm_sec_b02';
const image='public.ecr.aws/supabase/postgres:17.6.1.054';
const root=fileURLToPath(new URL('../',import.meta.url));
const cwd=fileURLToPath(new URL('./',import.meta.url));
function run(command,args,options={}){
 const r=spawnSync(command,args,{encoding:'utf8',windowsHide:true,maxBuffer:8*1024*1024,timeout:options.timeout??120000,
    cwd:options.cwd??cwd,env:options.env??process.env});
 if(r.error)throw r.error;
 return r;
}
function requireSuccess(r,label){
 if(r.status!==0)throw Error(label+' failed: '+(r.stderr||r.stdout));
 return r.stdout.trim();
}
const docker=(...args)=>run('docker',args);
const invoke=(...args)=>requireSuccess(docker(...args),args[0]);
function confirm(){
 const labels=JSON.parse(invoke('inspect','--format','{{json .Config.Labels}}',container));
 assert.equal(labels['cmsec.fixture'],'b02');
 assert.equal(invoke('inspect','--format','{{.HostConfig.NetworkMode}}',container),'none');
}
const psql=(...args)=>docker('exec',container,'psql','-X','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1',...args);
assert.match(process.version,/^v24\./,'Node 24 required');
assert.ok(!invoke('ps','-a','--format','{{.Names}}').split(/\r?\n/).includes(container),
 'Fixture container already exists; do not overwrite another session');
let owned=false;
try{
 invoke('run','--pull','never','--detach','--network','none','--name',container,'--label','cmsec.fixture=b02',
  '--env','POSTGRES_PASSWORD=ark-fixture-only',image);
 owned=true;confirm();
 let ready=false;
 for(let i=0;i<30;i++){
  if(docker('exec',container,'pg_isready','-h','127.0.0.1','-U','postgres','-d','postgres').status===0){
   const r=psql('-Atc',"SELECT to_regclass('auth.users') IS NOT NULL AND to_regprocedure('auth.uid()') IS NOT NULL;");
   if(r.status===0&&r.stdout.trim()==='t'){ready=true;break;}
  }
  await new Promise(r=>setTimeout(r,2000));
 }
 assert.ok(ready,'Fixture database is not ready');
 const migrations=join(root,'supabase','migrations'), tests=join(root,'supabase','tests','database');
 invoke('cp',migrations,container+':/tmp/ark-migrations');
 invoke('cp',tests,container+':/tmp/ark-tests');
 const files=dir=>readdirSync(dir).filter(f=>f.endsWith('.sql')).sort();
 // Historical database-only fixture lacks Realtime service migrations. B05 full-stack runner covers current schema.
 for(const f of files(migrations).filter(f=>f<="20261212172253_cm_sec_invitation_claim_unclaim.sql")){
  requireSuccess(psql('-f','/tmp/ark-migrations/'+f),'migration '+f);
  console.log('APPLIED '+f);
 }
 let total=0;
 for(const f of files(tests).filter(f=>!["roll_write_authority_test.sql","progression_foundation_test.sql","progression_awards_test.sql","progression_editor_test.sql"].includes(f))){
  const output=requireSuccess(psql('-At','-f','/tmp/ark-tests/'+f),'test '+f);
  const plan=[...output.matchAll(/^1\.\.(\d+)\s*$/gm)];
  const passed=[...output.matchAll(/^ok /gm)].length;
  assert.equal(plan.length,1,output);
  assert.equal(passed,Number(plan[0][1]),output);
  assert.doesNotMatch(output,/^not ok |^# Looks like|# SKIP|# TODO/im);
  total+=passed;console.log(f+': '+passed+'/'+plan[0][1]);
 }
 console.log('PGTAP_TOTAL='+total);
 const custody=run(process.execPath,['--test',join(cwd,'custody-departure-concurrency.acceptance.mjs')]);
 console.log(requireSuccess(custody,'Custody concurrency'));
 const campaign=run(process.execPath,['--test',join(root,'scripts','campaign-creation-concurrency.test.mjs')],
  {cwd:root,env:{...process.env,CREOSMARK_TEST_DB_CONTAINER:container}});
 console.log(requireSuccess(campaign,'Campaign concurrency'));
 console.log('CM_SEC_B04_HISTORICAL_DB_QUALIFIED');
}finally{
 if(owned){confirm();invoke('rm','-f','-v',container);console.log('FIXTURE_REMOVED');}
}
