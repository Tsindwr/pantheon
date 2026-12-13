// Disposable authenticated settlement acceptance. No hosted target is accepted.
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {spawnSync} from "node:child_process";
import {createClient} from "@supabase/supabase-js";
import {assessStandardAbility} from "@sunderttrpg/abilities";
import {computeAbilitySummary,marketCostToBeats} from "@sunderttrpg/experience-market";
import {makeCompatibilityFixtures} from "./ability-edge-compatibility/fixtures.mjs";
import {settleAbilityFromIntent} from "../src/application/experience/ability-settlement.ts";
const url="http://127.0.0.1:55521",db="supabase_db_cmsecb05rt";
assert.equal(process.env.CM_SEC_RT_URL,url);
assert.ok(process.env.CM_SEC_RT_ANON&&process.env.CM_SEC_RT_SERVICE);
function docker(args){
 const r=spawnSync("docker",args,{encoding:"utf8",windowsHide:true,timeout:30000});
 assert.equal(r.status,0,"Fixture Docker operation failed");return r.stdout.trim();
}
assert.match(docker(["port",db,"5432/tcp"]),/:55522\b/);
assert.match(docker(["port","supabase_kong_cmsecb05rt","8000/tcp"]),/:55521\b/);
const sql=s=>docker(["exec",db,"psql","-X","-q","-A","-t","-U","postgres","-d","postgres","-v","ON_ERROR_STOP=1","-c",s]);
const q=x=>"'"+String(x).replaceAll("'","''")+"'";
const client=key=>createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
const admin=client(process.env.CM_SEC_RT_SERVICE);
const ok=(r,label)=>{assert.equal(r.error,null,label+": "+(r.error?.code||""));return r.data};
const actors={};
const run=randomUUID();
for(const name of ["owner","gm","player","admin"]){
 const email=name+"-"+run+"@example.invalid",password=randomUUID()+"Aa1!";
 const actor=ok(await admin.auth.admin.createUser({email,password,email_confirm:true}),"Create synthetic user").user;
 const c=client(process.env.CM_SEC_RT_ANON);
 const session=ok(await c.auth.signInWithPassword({email,password}),"Synthetic sign in").session;
 actors[name]={id:actor.id,c,token:session.access_token};
}
try{
 const {owner,gm,player}=actors;
 const administrator=actors.admin;
 sql("UPDATE public.user_profiles SET user_type='admin' WHERE user_id="+q(administrator.id));
 const ability=randomUUID(),second=randomUUID(),draft=randomUUID();
 async function seedAbility(id,publish){
  const fixture=makeCompatibilityFixtures().find(x=>x.name==="complete-action");
  const nodes=structuredClone(fixture.nodes),summary=computeAbilitySummary(nodes);
  const computed=Object.fromEntries(["total","paid","focus","flipside","body","isAction","flipsideBudgetStrings","flipsideBudgetEnhancements","warnings","notes"].map(k=>[k,summary[k]]));
  const document={version:2,abilityId:id,title:"Compatibility Test Ability",abilityKind:"action",
   activationProfile:{actionEconomyId:summary.actionEconomyId,resetConditionId:summary.resetConditionId},
   graph:{nodes,edges:[]},card:structuredClone(fixture.card),computed};
  const assessment=await assessStandardAbility(document);
  assert.equal(assessment.eligible,true,"Fixture must be valid");
  sql("INSERT INTO public.abilities(id,owner_id,title,ability_kind,ability_json,card_json,status) VALUES ("+
    [q(id),q(owner.id),q(document.title),q(document.abilityKind),q(JSON.stringify(document)),q(JSON.stringify(document.card)),q("draft")].join(",")+");");
  if(publish)ok(await admin.rpc("approve_ability_draft_atomic",{p_request_id:randomUUID(),p_ability_id:id,p_expected_revision:1,p_actor_id:administrator.id,p_validation_result:assessment}),"Publish actual assessed fixture");
  return marketCostToBeats(assessment.canonicalComputed.paid);
 }
 const price=await seedAbility(ability,true);assert.ok(price>0&&price<1000);
 await seedAbility(second,true);await seedAbility(draft,false);
 const campaign=randomUUID(),personal=randomUUID(),shared=randomUUID(),legacy=randomUUID();
 sql("INSERT INTO public.campaigns(id,owner_id,name) VALUES ("+q(campaign)+","+q(gm.id)+",'Settlement fixture');"+
  "INSERT INTO public.campaign_members(campaign_id,user_id,role) VALUES "+[[campaign,gm.id,"gm"],[campaign,owner.id,"player"],[campaign,player.id,"player"]].map(x=>"("+x.map(q).join(",")+")").join(",")+";");
 for(const [id,ids] of [[personal,[]],[shared,[]],[legacy,[ability]]]){
  const sheet={experience:{beats:0,strings:0,milestones:0,zeniths:1},abilityIds:ids,header:{level:1}};
  const arr=ids.length?"ARRAY["+ids.map(x=>q(x)+"::uuid").join(",")+"]":"'{}'::uuid[]";
  sql("INSERT INTO public.character_sheets(id,owner_id,created_by_user_id,name,level,sheet_json,ability_ids) VALUES ("+
   [q(id),q(owner.id),q(owner.id),q("Settlement fixture"),"1",q(JSON.stringify(sheet)),arr].join(",")+");");
 }
 ok(await owner.c.rpc("custody_assign_character",{p_campaign_id:campaign,p_character_sheet_id:shared,p_expected_revision:0}),"Assign shared");
 for(const id of [personal,shared,legacy])sql("SELECT progression_private.enroll(id,custody_revision,sheet_json,ability_ids) FROM public.character_sheets WHERE id="+q(id));
 const service={
  verifyUser:async token=>{const r=await admin.auth.getUser(token);return r.error||r.data.user.is_anonymous?null:r.data.user.id},
  invoke:async params=>{const r=await admin.rpc("settle_character_ability",params);if(r.error)throw r.error;return r.data}
 };
 const request=(id,scope,custodyRevision,progressionRevision,abilityId=ability,operation="purchase",refundPolicy="refund")=>({characterId:id,campaignId:scope,custodyRevision,progressionRevision,requestId:randomUUID(),abilityId,operation,refundPolicy});
 const settle=(actor,req)=>settleAbilityFromIntent(service,actor.token,req);
 const state=id=>JSON.parse(sql("SELECT jsonb_build_object('balance',experience_beats,'revision',progression_revision,'ids',ability_ids,'mirror',sheet_json->'abilityIds') FROM public.character_sheets WHERE id="+q(id)));
 const req=request(personal,null,0,0);
 const denied=await owner.c.rpc("settle_character_ability",{p_actor:owner.id,p_character:personal,p_campaign:null,p_custody:0,p_revision:0,p_request:req.requestId,p_ability:ability,p_operation:"purchase",p_refund:"refund"});
 assert.equal(denied.error?.code,"42501");
 await assert.rejects(settle(player,req),e=>e?.code==="42501");
 await assert.rejects(settle(owner,{...req,price:0}),/Invalid settlement request/);
 await assert.rejects(settle(owner,request(personal,null,0,0,draft)),e=>e?.code==="P0001");
 const purchased=await settle(owner,req);
 assert.equal(purchased.paidBeats,price);assert.equal(purchased.balanceBeats,1000-price);
 assert.deepEqual(state(personal),{balance:1000-price,revision:1,ids:[ability],mirror:[ability]});
 assert.deepEqual(await settle(owner,req),purchased);
 await assert.rejects(settle(owner,{...req,abilityId:second}),e=>e?.code==="P0001");
 await assert.rejects(settle(owner,request(personal,null,0,0,second)),e=>e?.code==="P0001");
 console.log("PASS authenticated purchase, canonical price, direct browser denial, replay and conflicting request");
 const refunded=await settle(owner,request(personal,null,0,1,ability,"removal"));
 assert.equal(refunded.deltaBeats,price);assert.equal(refunded.balanceBeats,1000);
 assert.deepEqual(state(personal),{balance:1000,revision:2,ids:[],mirror:[]});
 await settle(owner,request(personal,null,0,2));
 const forgone=await settle(owner,request(personal,null,0,3,ability,"removal","forgo"));
 assert.equal(forgone.deltaBeats,0);assert.equal(forgone.balanceBeats,1000-price);
 assert.equal(sql("SELECT count(*) FROM progression_private.receipts WHERE character_id="+q(personal)),"4");
 await assert.rejects(settle(owner,request(legacy,null,0,0,ability,"removal")),e=>e?.code==="P0001");
 console.log("PASS actual paid refund, explicit forfeiture and legacy provenance denial");
 await assert.rejects(settle(player,request(shared,campaign,1,0)),e=>e?.code==="42501");
 const ownerPurchase=await settle(owner,request(shared,campaign,1,0));
 const gmPurchase=await settle(gm,request(shared,campaign,1,1,second));
 assert.equal(gmPurchase.balanceBeats,1000-2*price);
 assert.equal(sql("SELECT authority FROM progression_private.receipts WHERE character_id="+q(shared)+" AND request_id="+q(ownerPurchase.requestId)),"character_owner");
 assert.equal(sql("SELECT authority FROM progression_private.receipts WHERE character_id="+q(shared)+" AND request_id="+q(gmPurchase.requestId)),"campaign_owner");
 assert.equal(sql("SELECT count(*) FROM progression_private.receipts WHERE character_id="+q(shared)+" AND actor_id="+q(gm.id)+" AND owner_id="+q(owner.id)),"1");
 console.log("PASS ordinary owner and GM purchases, actual actor attribution, no extra approval");
 // Prepared snapshot must be rejected after a character change, even by the trusted service.
 const stale=request(personal,null,0,4,second);
 const params={p_actor:owner.id,p_character:personal,p_campaign:null,p_custody:0,p_revision:4,p_request:stale.requestId,p_ability:second,p_operation:"purchase",p_refund:"refund"};
 const prepared=await service.invoke(params);
 await assert.rejects(service.invoke({...params,p_snapshot:{...prepared.snapshot,level:20},p_price:price}),e=>e?.message==="progression_snapshot_conflict");
 const adjustment=ok(await owner.c.rpc("adjust_character_experience",{p_character:personal,p_campaign:null,p_custody:0,p_revision:4,p_request:randomUUID(),p_denomination:"beats",p_amount:1}),"Adjust between evaluation and settlement");
 assert.equal(adjustment.revision,5);
 await assert.rejects(service.invoke({...params,p_snapshot:prepared.snapshot,p_price:price}),e=>e?.code==="P0001");
 assert.equal(state(personal).revision,5);assert.deepEqual(state(personal).ids,[]);
 console.log("PASS snapshot integrity and stale settlement denial");
 const r1=request(personal,null,0,5),r2=request(personal,null,0,5,second);
 const concurrent=await Promise.allSettled([settle(owner,r1),settle(owner,r2)]);
 assert.equal(concurrent.filter(x=>x.status==="fulfilled").length,1);
 assert.equal(state(personal).revision,6);assert.equal(state(personal).ids.length,1);
 assert.equal(state(personal).balance,1001-2*price);
 console.log("PASS concurrent settlement exactly one winner");

 const third=randomUUID(),fourth=randomUUID(),fifth=randomUUID();
 await seedAbility(third,true);await seedAbility(fourth,true);await seedAbility(fifth,true);
 const grantReq=request(personal,null,0,6,third,"grant");
 const beforeGrant=state(personal);
 const granted=await settle(owner,grantReq);
 assert.equal(granted.deltaBeats,0);assert.equal(granted.paidBeats,0);assert.equal(granted.balanceBeats,beforeGrant.balance);
 assert.equal(sql("SELECT method||'|'||coalesce(paid_beats::text,'-') FROM progression_private.acquisitions WHERE character_id="+q(personal)+" AND ability_id="+q(third)),"grant|-");
 assert.deepEqual(await settle(owner,grantReq),granted);
 await assert.rejects(settle(owner,{...grantReq,operation:"purchase"}),e=>e?.code==="P0001");
 await assert.rejects(settle(owner,request(personal,null,0,7,third,"removal")),e=>e?.code==="P0001");
 await assert.rejects(settle(owner,request(shared,campaign,1,2,third,"grant")),e=>e?.code==="42501");
 // Promote the unrelated player to a real non-owner GM, then revoke role.
 sql("UPDATE public.campaign_members SET role='gm' WHERE campaign_id="+q(campaign)+" AND user_id="+q(player.id));
 const gmGrantReq=request(shared,campaign,1,2,third,"grant");
 const gmGrant=await settle(player,gmGrantReq);
 assert.equal(gmGrant.balanceBeats,1000-2*price);
 assert.equal(sql("SELECT authority FROM progression_private.receipts WHERE request_id="+q(gmGrantReq.requestId)),"campaign_gm");
 const gmPurchaseReq=request(shared,campaign,1,3,fourth);
 const nonOwnerPurchase=await settle(player,gmPurchaseReq);
 assert.equal(nonOwnerPurchase.balanceBeats,1000-3*price);
 const delayed=request(shared,campaign,1,4,fifth,"grant");
 const grantParams={p_actor:player.id,p_character:shared,p_campaign:campaign,p_custody:1,p_revision:4,p_request:delayed.requestId,p_ability:fifth,p_operation:"grant",p_refund:"refund"};
 const delayedSnapshot=await service.invoke(grantParams);
 sql("UPDATE public.campaign_members SET role='player' WHERE campaign_id="+q(campaign)+" AND user_id="+q(player.id));
 await assert.rejects(service.invoke({...grantParams,p_snapshot:delayedSnapshot.snapshot,p_price:0}),e=>e?.code==="42501");
 await assert.rejects(settle(player,gmGrantReq),e=>e?.code==="42501");
 assert.equal(state(shared).revision,4);
 console.log("PASS explicit grants, actual non-owner GM, revocation and replay denial");
 // Real journal failure after writes: no balance, ability assignment or acquisition may survive.
 const rollbackReq=request(personal,null,0,7,fourth);
 const before=state(personal);
 sql("CREATE FUNCTION progression_private.fixture_reject_settlement_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.request_id="+q(rollbackReq.requestId)+" THEN RAISE EXCEPTION 'fixture_settlement_rollback' USING ERRCODE='P0001'; END IF; RETURN NEW; END; $$; CREATE TRIGGER fixture_reject_settlement_receipt BEFORE INSERT ON progression_private.receipts FOR EACH ROW EXECUTE FUNCTION progression_private.fixture_reject_settlement_receipt();");
 try{
  await assert.rejects(settle(owner,rollbackReq),e=>e?.message==="fixture_settlement_rollback");
  assert.deepEqual(state(personal),before);
  assert.equal(sql("SELECT count(*) FROM progression_private.acquisitions WHERE character_id="+q(personal)+" AND ability_id="+q(fourth)),"0");
  assert.equal(sql("SELECT count(*) FROM progression_private.receipts WHERE request_id="+q(rollbackReq.requestId)),"0");
 }finally{sql("DROP TRIGGER fixture_reject_settlement_receipt ON progression_private.receipts; DROP FUNCTION progression_private.fixture_reject_settlement_receipt();")}
 const retry=await settle(owner,rollbackReq);assert.equal(retry.revision,8);
 console.log("PASS forced settlement journal failure rolls back acquisition, balance and revision");
 // Exercise the actual bundled HTTP handler using real Auth and PostgREST.
 const {createSettlementHandler}=await import("../supabase/functions/settle-character-ability/rules.mjs");
 const handler=createSettlementHandler(service);
 const httpReq=request(personal,null,0,8,fifth,"grant");
 const response=await handler(new Request("http://localhost/settle",{method:"POST",headers:{authorization:"Bearer "+owner.token,"content-type":"application/json"},body:JSON.stringify(httpReq)}));
 assert.equal(response.status,200);
 const body=await response.json();assert.equal(body.receipt.operation,"grant");assert.equal(body.receipt.revision,9);assert.equal(body.receipt.deltaBeats,0);
 const replayResponse=await handler(new Request("http://localhost/settle",{method:"POST",headers:{authorization:"Bearer "+owner.token,"content-type":"application/json"},body:JSON.stringify(httpReq)}));
 assert.deepEqual(await replayResponse.json(),body);
 if(process.env.CM_EXP_EDGE==="1"){
  const edgeUrl=url+"/functions/v1/settle-character-ability";
  const edgeAbility=randomUUID();await seedAbility(edgeAbility,true);
  const edgeIntent=request(personal,null,0,9,edgeAbility,"grant");
  const edgeHeaders={authorization:"Bearer "+owner.token,apikey:process.env.CM_SEC_RT_ANON,"content-type":"application/json"};
  const newEdge=await fetch(edgeUrl,{method:"POST",headers:edgeHeaders,body:JSON.stringify(edgeIntent)});
  assert.equal(newEdge.status,200,"Local Edge gateway grant");
  const newEdgeBody=await newEdge.json();assert.equal(newEdgeBody.receipt.operation,"grant");assert.equal(newEdgeBody.receipt.revision,10);assert.equal(newEdgeBody.receipt.deltaBeats,0);
  assert.equal(state(personal).revision,10);
  const edgeReplay=await fetch(edgeUrl,{method:"POST",headers:edgeHeaders,body:JSON.stringify(edgeIntent)});
  assert.equal(edgeReplay.status,200);assert.deepEqual(await edgeReplay.json(),newEdgeBody);
  const invalid=await fetch(edgeUrl,{method:"POST",headers:edgeHeaders,body:JSON.stringify({...edgeIntent,price:0})});
  assert.equal(invalid.status,400);
  const edgeRes=await fetch(edgeUrl,{method:"POST",headers:{authorization:"Bearer "+owner.token,apikey:process.env.CM_SEC_RT_ANON,"content-type":"application/json"},body:JSON.stringify(httpReq)});
  assert.equal(edgeRes.status,200,"Local Edge gateway replay");
  assert.deepEqual(await edgeRes.json(),body);
  const denied=await fetch(edgeUrl,{method:"POST",headers:{authorization:"Bearer "+player.token,apikey:process.env.CM_SEC_RT_ANON,"content-type":"application/json"},body:JSON.stringify(httpReq)});
  assert.equal(denied.status,403,"Edge outsider denial");
  console.log("CM_EXP_EDGE_RUNTIME_QUALIFIED");
 }
 console.log("PASS bundled HTTP handler with actual Auth and REST");

 // The database must recheck publication evidence on commit, not merely the character revision.
 const driftAbility=randomUUID();await seedAbility(driftAbility,true);
 const current=state(personal);
 const driftReq=request(personal,null,0,current.revision,driftAbility);
 const driftParams={p_actor:owner.id,p_character:personal,p_campaign:null,p_custody:0,p_revision:current.revision,p_request:driftReq.requestId,p_ability:driftAbility,p_operation:"purchase",p_refund:"refund"};
 const driftSnapshot=await service.invoke(driftParams);
 // Publication evidence is immutable even to the fixture administrator.
 const deniedDelete=spawnSync("docker",["exec",db,"psql","-X","-q","-A","-t","-U","postgres","-d","postgres","-v","ON_ERROR_STOP=1","-c","DELETE FROM public.ability_publication_events WHERE ability_id="+q(driftAbility)],{encoding:"utf8",windowsHide:true,timeout:30000});
 assert.notEqual(deniedDelete.status,0);
 assert.match(deniedDelete.stderr,/Ability approval audit is immutable/i);
 assert.equal(sql("SELECT count(*) FROM public.ability_publication_events WHERE ability_id="+q(driftAbility)),"1");
 const altered=structuredClone(driftSnapshot.snapshot);
 altered.catalog.find(r=>r.id===driftAbility).publication.digest="0".repeat(64);
 await assert.rejects(service.invoke({...driftParams,p_snapshot:altered,p_price:price}),e=>e?.message==="progression_snapshot_conflict");
 assert.deepEqual(state(personal),current);
 assert.equal(sql("SELECT count(*) FROM progression_private.receipts WHERE request_id="+q(driftReq.requestId)),"0");
 console.log("PASS immutable publication evidence and altered catalog snapshot denial");
 console.log("CM_EXP_B01_SETTLEMENT_API_QUALIFIED");
 const {runAwardAcceptance}=await import("./progression-awards.acceptance.mjs");
 await runAwardAcceptance({sql,q,ok,actors,campaign});
 const {runEditorAcceptance}=await import("./scoped-editor.acceptance.mjs");
 await runEditorAcceptance({sql,q,ok,actors,campaign});
}finally{await Promise.allSettled(Object.values(actors).map(a=>a.c.auth.signOut({scope:"local"})))}
