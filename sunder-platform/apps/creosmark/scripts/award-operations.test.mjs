import assert from "node:assert/strict";
import test from "node:test";
import {createAwardOperations} from "../src/lib/supabase/award-operations.ts";
const characterId="6e130000-0000-4000-8000-000000000021",requestId="6e130000-0000-4000-8000-000000000101",claimId="6e130000-0000-4000-8000-000000000102",testId="6e130000-0000-4000-8000-000000000201";
const base={characterId,campaignId:null,custodyRevision:0,progressionRevision:2,requestId};
const goal={...base,goalId:"origin:minor",action:"approve",claimId};
const receipt={characterId,requestId,claimId,goalId:goal.goalId,action:"approve",status:"approved",tier:"minor",revision:3,balanceBeats:10,deltaBeats:10,storyPointDelta:0,supersededClaimIds:[]};
test("Goal adapter exact intent and canonical receipt, no caller tier or reward",async()=>{
 const calls=[];const ops=createAwardOperations({rpc:async(...a)=>{calls.push(a);return {data:receipt,error:null}}});
 assert.deepEqual(await ops.transactGoal(goal),receipt);
 assert.deepEqual(calls,[["transact_goal_claim",{p_character:characterId,p_campaign:null,p_custody:0,p_revision:2,p_request:requestId,p_goal:"origin:minor",p_action:"approve",p_claim:claimId}]]);
});
test("Goal adapter denies malformed input and fabricated receipt",async()=>{
 const denied=createAwardOperations({rpc:assert.fail});
 for(const change of [{action:"approve",claimId:undefined},{action:"submit",claimId},{goalId:""},{progressionRevision:-1},{requestId:"bad"}])
  await assert.rejects(denied.transactGoal({...goal,...change}),/Invalid/);
 for(const change of [{deltaBeats:100},{claimId:requestId},{revision:4},{storyPointDelta:1},{status:"pending"},{tier:"flaw"}]){
  const ops=createAwardOperations({rpc:async()=>({data:{...receipt,...change},error:null})});
  await assert.rejects(ops.transactGoal(goal),/Invalid/);
 }
});
test("Test consumer passes only identity and revision; never an outcome or award amount",async()=>{
 const calls=[];const r={characterId,requestId,testId,revision:3,balanceBeats:11,deltaBeats:1,storyPointDelta:0,resolverVersion:"fixture"};
 const ops=createAwardOperations({rpc:async(...a)=>{calls.push(a);return {data:r,error:null}}});
 assert.deepEqual(await ops.consumeVerifiedTest({...base,testId,finalOutcome:"miff",beatsAwarded:999}),r);
 assert.deepEqual(calls,[["consume_verified_test_award",{p_character:characterId,p_campaign:null,p_custody:0,p_revision:2,p_request:requestId,p_test:testId}]]);
});
test("Test receipt cannot fabricate a reward or silently retry a failure",async()=>{
 const r={characterId,requestId,testId,revision:3,balanceBeats:11,deltaBeats:10,storyPointDelta:0,resolverVersion:"fixture"};
 await assert.rejects(createAwardOperations({rpc:async()=>({data:r,error:null})}).consumeVerifiedTest({...base,testId}),/Invalid Test/);
 let calls=0;const error=Error("lost");
 await assert.rejects(createAwardOperations({rpc:async()=>{calls++;return {data:null,error}}}).consumeVerifiedTest({...base,testId}),e=>e===error);assert.equal(calls,1);
});
test("current claim list uses exact scope and rejects duplicates",async()=>{
 const claim={claimId,goalId:"origin:minor",tier:"minor",status:"pending",submittedBy:characterId,submittedAt:"2026-12-12T00:00:00Z",decidedBy:null,decidedAt:null,supersededBy:null};
 const ops=createAwardOperations({rpc:async(name,args)=>{assert.equal(name,"list_current_goal_claims");assert.deepEqual(args,{p_character:characterId,p_campaign:null,p_custody:0});return {data:[claim],error:null}}});
 assert.deepEqual(await ops.listCurrentGoals(base),[claim]);
 await assert.rejects(createAwardOperations({rpc:async()=>({data:[claim,claim],error:null})}).listCurrentGoals(base),/Invalid Goal claim list/);
});
