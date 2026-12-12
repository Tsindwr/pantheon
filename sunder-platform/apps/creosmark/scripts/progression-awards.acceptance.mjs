// Only called by the disposable settlement harness; fixture evidence is not a production resolver.
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {quoteGoalClaimSubmission,quoteGoalClaimDecision,quoteTestBeatAward,beatsToExperience} from "@sunderttrpg/experience-market";
import {createAwardOperations} from "../src/lib/supabase/award-operations.ts";
export async function runAwardAcceptance({sql,q,ok,actors,campaign}){
 assert.equal(process.env.CM_SEC_RT_URL,"http://127.0.0.1:55521");
 const {owner,gm,player}=actors, characterId=randomUUID();
 const goals=[{id:"minor:fixture",title:"Repeatable",tier:"minor",reward:"string"},{id:"major:fixture",title:"Once",tier:"major",reward:"milestone"},{id:"heroic:fixture",title:"Heroic",tier:"heroic",reward:"zenith"}];
 const sheet={experience:{beats:0,strings:0,milestones:0,zeniths:0},abilityIds:[],goals};
 sql("INSERT INTO public.character_sheets(id,owner_id,created_by_user_id,name,sheet_json,ability_ids) VALUES ("+[q(characterId),q(owner.id),q(owner.id),q("Award fixture"),q(JSON.stringify(sheet)),"'{}'::uuid[]"].join(",")+");");
 ok(await owner.c.rpc("custody_assign_character",{p_campaign_id:campaign,p_character_sheet_id:characterId,p_expected_revision:0}),"Assign award fixture");
 sql("SELECT progression_private.enroll(id,custody_revision,sheet_json,ability_ids) FROM public.character_sheets WHERE id="+q(characterId));
 const scope={characterId,campaignId:campaign,custodyRevision:1};
 const ops=createAwardOperations(owner.c),gmOps=createAwardOperations(gm.c),otherOps=createAwardOperations(player.c);
 const request=(rev,goalId,action,claimId)=>({...scope,progressionRevision:rev,requestId:randomUUID(),goalId,action,...(claimId?{claimId}:{})});
 const state=()=>JSON.parse(sql("SELECT jsonb_build_object('balance',experience_beats,'revision',progression_revision,'goals',sheet_json->'goals') FROM public.character_sheets WHERE id="+q(characterId)));
 const history=async()=> (await ops.listCurrentGoals(scope)).map(r=>({id:r.claimId,characterId,goalId:r.goalId,goalVersion:1,tier:r.tier,status:r.status}));
 const snapshot=goal=>({characterId,id:goal.id,version:1,tier:goal.tier});
 let rev=0,balance=0;
 for(const goal of goals){
  const submission=request(rev,goal.id,"submit");
  const expected=quoteGoalClaimSubmission({goal:snapshot(goal),history:await history()});
  assert.equal(expected.status,"ready");
  const submitted=await ops.transactGoal(submission);
  assert.equal(submitted.status,"pending");assert.equal(submitted.revision,++rev);assert.equal(submitted.balanceBeats,balance);
  assert.deepEqual(submitted.supersededClaimIds,expected.supersedeRequestIds);
  const decision=request(rev,goal.id,"approve",submitted.claimId);
  await assert.rejects(ops.transactGoal(decision),e=>e?.code==="42501");
  await assert.rejects(otherOps.transactGoal(decision),e=>e?.code==="42501");
  const quote=quoteGoalClaimDecision({goal:snapshot(goal),requestId:submitted.claimId,history:await history(),actorUserId:gm.id,scope:{kind:"campaign",campaignId:campaign,authorizedGmUserIds:[gm.id]},decision:"approve",balance:beatsToExperience(balance)});
  assert.equal(quote.status,"ready");
  const approved=await gmOps.transactGoal(decision);
  balance+=quote.awardBeats;assert.equal(approved.balanceBeats,balance);assert.equal(approved.deltaBeats,quote.awardBeats);assert.equal(approved.revision,++rev);
  assert.deepEqual(await gmOps.transactGoal(decision),approved);
 }
 assert.equal(balance,1110);
 assert.equal(state().goals[1].completed,true);assert.equal(state().goals[2].completed,true);
 await assert.rejects(otherOps.listCurrentGoals(scope),e=>e?.code==="42501");
 console.log("PASS Goal submission/decision API parity with canonical shared rules");
 const minor=goals[0],pending=await ops.transactGoal(request(rev,minor.id,"submit"));rev++;
 const d1=request(rev,minor.id,"approve",pending.claimId),d2=request(rev,minor.id,"approve",pending.claimId);
 const race=await Promise.allSettled([gmOps.transactGoal(d1),gmOps.transactGoal(d2)]);
 assert.equal(race.filter(x=>x.status==="fulfilled").length,1);rev++;balance+=10;
 assert.equal(state().balance,balance);assert.equal(state().revision,rev);
 const next=await ops.transactGoal(request(rev,minor.id,"submit"));rev++;
 const rollback=request(rev,minor.id,"approve",next.claimId),before=state();
 sql("CREATE FUNCTION progression_private.fixture_reject_award_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.request_id="+q(rollback.requestId)+" THEN RAISE EXCEPTION 'fixture_award_rollback' USING ERRCODE='P0001'; END IF; RETURN NEW; END; $$; CREATE TRIGGER fixture_reject_award_receipt BEFORE INSERT ON progression_private.receipts FOR EACH ROW EXECUTE FUNCTION progression_private.fixture_reject_award_receipt();");
 try{
  await assert.rejects(gmOps.transactGoal(rollback),e=>e?.message==="fixture_award_rollback");
  assert.deepEqual(state(),before);
  assert.equal((await history()).find(r=>r.id===next.claimId).status,"pending");
 }finally{sql("DROP TRIGGER fixture_reject_award_receipt ON progression_private.receipts; DROP FUNCTION progression_private.fixture_reject_award_receipt();")}
 const retry=await gmOps.transactGoal(rollback);rev++;balance+=10;assert.equal(retry.balanceBeats,balance);
 console.log("PASS competing Goal decisions and forced journal rollback");
 const observed=[];
 for(const outcome of ["mixed","failure","miff","success","crit"]){
  const testId=randomUUID(),intent={...scope,progressionRevision:rev,requestId:randomUUID(),testId};
  await assert.rejects(ops.consumeVerifiedTest(intent),e=>e?.code==="42501");
  // Privileged disposable fixture only, no evidence issuer or public outcome submission exists.
  sql("INSERT INTO progression_private.verified_tests(character_id,test_id,actor_id,campaign_id,custody_revision,progression_revision,final_outcome,resolver_version,evidence_digest) VALUES ("+[q(characterId),q(testId),q(owner.id),q(campaign),1,rev,q(outcome),q("fixture-only"),q("a".repeat(64))].join(",")+");");
  await assert.rejects(gmOps.consumeVerifiedTest(intent),e=>e?.code==="42501");
  const quote=quoteTestBeatAward({characterId,testId,finalSuccessLevel:outcome,previouslyAwardedTestIds:observed,balance:beatsToExperience(balance)});
  const r=await ops.consumeVerifiedTest(intent);
  balance+=quote.awardBeats;rev++;observed.push(testId);
  assert.equal(r.deltaBeats,quote.awardBeats);assert.equal(r.balanceBeats,balance);assert.equal(r.revision,rev);
  assert.deepEqual(await ops.consumeVerifiedTest(intent),r);
  await assert.rejects(ops.consumeVerifiedTest({...intent,progressionRevision:rev,requestId:randomUUID()}),e=>e?.message==="test_already_consumed");
 }
 assert.equal(state().balance,balance);assert.equal(state().revision,rev);
 assert.equal(sql("SELECT count(*) FROM progression_private.test_awards WHERE character_id="+q(characterId)),"5");
 console.log("PASS verified Test consumption parity, zero awards, replay and fabricated identity denial");

 const testId=randomUUID(),intent={...scope,progressionRevision:rev,requestId:randomUUID(),testId};
 sql("INSERT INTO progression_private.verified_tests(character_id,test_id,actor_id,campaign_id,custody_revision,progression_revision,final_outcome,resolver_version,evidence_digest) VALUES ("+[q(characterId),q(testId),q(owner.id),q(campaign),1,rev,q("mixed"),q("fixture-only"),q("b".repeat(64))].join(",")+");");
 const concurrent=await Promise.all([ops.consumeVerifiedTest(intent),ops.consumeVerifiedTest(intent)]);
 assert.deepEqual(concurrent[0],concurrent[1]);rev++;balance++;
 assert.equal(state().balance,balance);assert.equal(state().revision,rev);
 assert.equal(sql("SELECT count(*) FROM progression_private.test_awards WHERE character_id="+q(characterId)),"6");
 console.log("PASS simultaneous identical verified Test consumption produces one award");
 console.log("CM_EXP_GOAL_TEST_AWARD_API_QUALIFIED");
}
