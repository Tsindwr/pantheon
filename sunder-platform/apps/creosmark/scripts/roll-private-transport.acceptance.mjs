// CM-SEC-B05 actual private Broadcast adversarial acceptance.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
const container='supabase_db_cmsecb05rt',url='http://127.0.0.1:55521';
assert.equal(process.env.CM_SEC_RT_URL,url);
const {createClient}=createRequire(process.env.CM_SEC_RT_SDK_PACKAGE||new URL('../package.json',import.meta.url))('@supabase/supabase-js');
function docker(args){const r=spawnSync('docker',args,{encoding:'utf8',timeout:30000,windowsHide:true});assert.equal(r.status,0,r.stderr);return r.stdout.trim();}
assert.equal(docker(['inspect','--format','{{.Name}}',container]),'/'+container);
assert.match(docker(['port',container,'5432/tcp']),/:55522\b/);
assert.match(docker(['port','supabase_kong_cmsecb05rt','8000/tcp']),/:55521\b/);
const sql=s=>docker(['exec',container,'psql','-X','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-Atc',s]);
assert.equal(sql("select count(*) from pg_publication_tables where schemaname='public' and tablename='roll_events'"),'0');
const q=x=>"'"+x.replaceAll("'","''")+"'";
const client=key=>createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
const admin=client(process.env.CM_SEC_RT_SERVICE),clients=[],actors={},run=randomUUID();
const ok=(r,label)=>{assert.equal(r.error,null,label+': '+(r.error?.message||''));return r.data};
async function waitFor(fn,label,ms=15000){const end=Date.now()+ms;while(Date.now()<end){if(fn())return;await delay(100)}throw Error('Timeout '+label)}
const topic=(campaign,user)=>'cm-roll:v1:'+campaign+':'+user;
async function join(c,t,privateChannel=true,expected=true){
 const received=[];const ch=c.channel(t,{config:{private:privateChannel,broadcast:{ack:true}}}).on('broadcast',{event:'refresh'},m=>received.push(m.payload));
 const status=await new Promise(resolve=>{const timer=setTimeout(()=>resolve('NO_STATUS'),15000);ch.subscribe(s=>{if(['SUBSCRIBED','CHANNEL_ERROR','TIMED_OUT','CLOSED'].includes(s)){clearTimeout(timer);resolve(s)}})});
 if(expected)assert.equal(status,'SUBSCRIBED','Authorized private subscription');
 else assert.equal(status,'CHANNEL_ERROR','Unauthorized private subscription must be explicitly denied');
 return {ch,received};
}
async function insert(name,campaign,visibility,label){
 const a=actors[name];const tag=run+':'+label;
 ok(await a.c.from('roll_events').insert({campaign_id:campaign,character_sheet_id:a.sheet,author_user_id:a.id,character_name:'Fixture',skill_test_label:tag,visibility,base_d20:10,final_success_level:'fixture',roll_json:{fixture:run}}),'Insert');
 return ok(await a.c.from('roll_events').select('id').eq('skill_test_label',tag).single(),'Author lookup').id;
}
async function history(c,campaign){return ok(await c.from('roll_events').select('skill_test_label').eq('campaign_id',campaign),'History').map(r=>r.skill_test_label);}
try {
 for(const name of ['author','gm','player','outsider']){
  const email=name+'-'+run+'@example.invalid',password=randomUUID()+'Aa1!';
  const user=ok(await admin.auth.admin.createUser({email,password,email_confirm:true}),'Create fixture').user;
  const c=client(process.env.CM_SEC_RT_ANON);clients.push(c);
  const session=ok(await c.auth.signInWithPassword({email,password}),'Sign in').session;
  await c.realtime.setAuth(session.access_token);actors[name]={id:user.id,c,sheet:randomUUID()};
 }
 const a=actors.author,g=actors.gm,p=actors.player,o=actors.outsider,campaign=randomUUID(),other=randomUUID();
 sql("insert into public.campaigns(id,owner_id,name) values ("+q(campaign)+","+q(g.id)+",'Privacy'),("+q(other)+","+q(o.id)+",'Control');"+
 "insert into public.campaign_members(campaign_id,user_id,role) values "+[[campaign,a.id,'player'],[campaign,g.id,'gm'],[campaign,p.id,'player'],[other,o.id,'gm'],[other,p.id,'player']].map(row=>'('+row.map(q).join(',')+')').join(',')+";"+
 "insert into public.character_sheets(id,owner_id,created_by_user_id,name,sheet_json) values "+[a,g,o].map(x=>'('+[x.sheet,x.id,x.id,'Fixture','{}'].map(q).join(',')+')').join(',')+";"+
 "insert into public.campaign_character_sheets(campaign_id,character_sheet_id) values "+[[campaign,a.sheet],[campaign,g.sheet],[other,o.sheet]].map(row=>'('+row.map(q).join(',')+')').join(',')+";");
 const anon=client(process.env.CM_SEC_RT_ANON);clients.push(anon);
 const feeds={author:await join(a.c,topic(campaign,a.id)),gm:await join(g.c,topic(campaign,g.id)),player:await join(p.c,topic(campaign,p.id)),other:await join(o.c,topic(other,o.id)),playerOther:await join(p.c,topic(other,p.id))};
 await join(o.c,topic(campaign,a.id),true,false);
 await join(p.c,topic(campaign,g.id),true,false);
 await join(o.c,topic(campaign,o.id),true,false);
 await join(anon,topic(campaign,a.id),true,false);
 console.log('PASS explicit private subscription denial');
 const publicClient=client(process.env.CM_SEC_RT_ANON);clients.push(publicClient);
 const publicSpy=await join(publicClient,topic(campaign,a.id),false,true);
 let ready=false;
 for(let attempt=0;attempt<8;attempt++){
  const old=['author','gm','player'].map(n=>feeds[n].received.length);
  await insert('author',campaign,'everyone','ready-'+attempt);
  try{await waitFor(()=>['author','gm','player'].every((n,i)=>feeds[n].received.length>old[i]),'Everyone readiness',2500);ready=true;break}catch{}
 }
 assert.ok(ready,'Missing positive controls');
 await delay(1000);
 async function verify(action,expected,label){
  const old=Object.fromEntries(Object.entries(feeds).map(([n,f])=>[n,f.received.length]));
  await action();
  await waitFor(()=>expected.every(n=>feeds[n].received.length>old[n]),label);
  await delay(650);
  for(const [n,f] of Object.entries(feeds))assert.equal(f.received.length-old[n],expected.includes(n)?1:0,label+' '+n);
 }
 let selfId,gmId;
 await verify(async()=>{selfId=await insert('author',campaign,'self','self')},['author'],'Self');
 await verify(async()=>{gmId=await insert('author',campaign,'gm','gm')},['author','gm'],'GM');
 await verify(()=>insert('gm',campaign,'self','gm-self'),['gm'],'GM Self');
 await verify(()=>insert('outsider',other,'everyone','other'),['other','playerOther'],'Other campaign');
 for(const [name,x] of Object.entries({author:a,gm:g,player:p,outsider:o})){
  const h=await history(x.c,campaign);
  assert.equal(h.includes(run+':self'),name==='author');
  assert.equal(h.includes(run+':gm'),['author','gm'].includes(name));
 }
 assert.equal(publicSpy.received.length,0,'Public twin must not receive private notifications');
 console.log('PASS visibility, cross-campaign isolation and private/public separation');
 const old=feeds.author.received.length;
 const result=await feeds.author.ch.send({type:'broadcast',event:'refresh',payload:{forged:true}});
 assert.notEqual(result,'ok','Private client send must be rejected');
 await delay(700);
 assert.equal(feeds.author.received.length,old);
 console.log('FORGED_PRIVATE_SEND_RESULT='+result);
 // Assert catalog exclusion and attempt an unauthorized direct CDC subscription.
 const deletes=[];const cdc=o.c.channel('cm-cdc-'+run).on('postgres_changes',{event:'DELETE',schema:'public',table:'roll_events'},m=>deletes.push(m));
 await new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('CDC join timeout')),15000);cdc.subscribe(s=>{if(s==='SUBSCRIBED'){clearTimeout(t);resolve()}else if(s==='CHANNEL_ERROR'){clearTimeout(t);resolve()}})});
 await verify(async()=>{ok(await a.c.from('roll_events').delete().eq('id',selfId),'Delete self')},['author'],'Delete Self');
 await verify(async()=>{ok(await a.c.from('roll_events').delete().eq('id',gmId),'Delete GM')},['author','gm'],'Delete GM');
 assert.equal(deletes.length,0,'No deleted roll identities through CDC');
 assert.equal(publicSpy.received.length,0);
 // Realtime may attach its own opaque message identifier. Verify it against
 // the persisted transport envelope and never accept a roll identifier.
 const transportIds=new Set();
 for(const f of Object.values(feeds))for(const payload of f.received){
  assert.ok(payload && typeof payload==='object');
  assert.ok(Object.keys(payload).every(k=>k==='id'),'No roll fields in notification');
  if(payload.id!==undefined){
   assert.match(payload.id,/^[0-9a-f-]{36}$/i);
   assert.ok(![selfId,gmId].includes(payload.id),'Roll identifier exposed');
   transportIds.add(payload.id);
  }
 }
 if(transportIds.size){
  const ids=[...transportIds].map(q).join(',');
  assert.equal(sql("select count(*) from realtime.messages where id in ("+ids+") and (payload-'id')='{}'::jsonb"),String(transportIds.size),'Transport identifiers must belong to empty message envelopes');
  assert.equal(sql("select count(*) from public.roll_events where id in ("+ids+")"),'0');
 }
 console.log('PASS no roll identifiers or roll fields in notification; transport envelope IDs verified');
 console.log('PASS deletion privacy');
 // A client keeps its subscription during promotion and demotion; only
 // current database authority determines recipients.
 sql("UPDATE public.campaign_members SET role='gm' WHERE campaign_id="+q(campaign)+" AND user_id="+q(p.id));
 await verify(()=>insert('author',campaign,'gm','promoted'),['author','gm','player'],'Promoted GM');
 sql("UPDATE public.campaign_members SET role='player' WHERE campaign_id="+q(campaign)+" AND user_id="+q(p.id));
 await verify(()=>insert('author',campaign,'gm','demoted'),['author','gm'],'Demoted GM');
 assert.ok(!(await history(p.c,campaign)).includes(run+':promoted'));
 console.log('PASS current GM authority on already connected channel');
 await p.c.removeChannel(feeds.player.ch);
 feeds.player=await join(p.c,topic(campaign,p.id));
 await verify(()=>insert('author',campaign,'everyone','reconnect'),['author','gm','player'],'Reconnect');
 console.log('PASS authorized reconnect');
 ok(await g.c.rpc('remove_campaign_member',{p_campaign_id:campaign,p_user_id:p.id}),'Revoke player');
 await verify(()=>insert('author',campaign,'everyone','revoked'),['author','gm'],'Live revocation');
 await verify(()=>insert('outsider',other,'everyone','control'),['other','playerOther'],'Revoked member remains connected elsewhere');
 assert.deepEqual(await history(p.c,campaign),[]);
 await p.c.removeChannel(feeds.player.ch);
 await join(p.c,topic(campaign,p.id),true,false);
 console.log('PASS live departure and reconnect denial');
 // Supabase send may catch a permission error and return normally. Measure effects,
 // not just command status. This synthetic attempt commits only in this disposable fixture.
 const marker=randomUUID(),before=feeds.gm.received.length;
 const resultSql=spawnSync('docker',['exec',container,'psql','-X','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-Atc',"BEGIN; SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claim.sub="+q(a.id)+"; SELECT realtime.send(jsonb_build_object('forged',"+q(marker)+"),'refresh',"+q(topic(campaign,g.id))+",true); COMMIT;"],{encoding:'utf8',timeout:30000,windowsHide:true});
 assert.ok([0,1,2,3].includes(resultSql.status),'Direct SQL attempt must finish');
 await delay(850);
 assert.equal(sql("select count(*) from realtime.messages where payload->>'forged'="+q(marker)),'0','Direct client-role send persisted a forged message');
 assert.equal(feeds.gm.received.length,before,'Direct client-role send delivered a forged message');
 console.log('PASS direct SQL send has no persistent or delivery effect; exit='+resultSql.status);
 const privateBefore=feeds.author.received.length;
 await publicSpy.ch.send({type:'broadcast',event:'refresh',payload:{forged:true}});
 await delay(700);
 assert.equal(feeds.author.received.length,privateBefore,'Public twin spoof must not reach private recipient');
 console.log('PASS public twin cannot forge private notification');
 console.log('CM_SEC_B05_PRIVATE_TRANSPORT_QUALIFIED');
} finally {await Promise.allSettled(clients.map(async c=>{await c.removeAllChannels();c.realtime.disconnect()}))}
