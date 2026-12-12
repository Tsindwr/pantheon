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
 console.log("CM_EXP_B01_SETTLEMENT_API_QUALIFIED");
}finally{await Promise.allSettled(Object.values(actors).map(a=>a.c.auth.signOut({scope:"local"})))}
