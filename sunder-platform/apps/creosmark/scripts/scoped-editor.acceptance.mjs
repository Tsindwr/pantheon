// Only invoked in the disposable acceptance stack.
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createScopedEditorOperations} from "../src/lib/supabase/scoped-editor-operations.ts";
import {createAwardOperations} from "../src/lib/supabase/award-operations.ts";
export async function runEditorAcceptance({sql,q,ok,actors,campaign}){
 assert.equal(process.env.CM_SEC_RT_URL,"http://127.0.0.1:55521");
 const {owner,gm,player}=actors,characterId=randomUUID(),goalId=randomUUID();
 const sheet={header:{name:"Before",playerName:"Player",level:1},experience:{beats:0,strings:2,milestones:0,zeniths:0},abilityIds:[],goals:[{id:goalId,title:"Original",tier:"minor",reward:"string"}]};
 sql("INSERT INTO public.character_sheets(id,owner_id,created_by_user_id,name,player_name,sheet_json,ability_ids) VALUES ("+[q(characterId),q(owner.id),q(owner.id),q("Before"),q("Player"),q(JSON.stringify(sheet)),"'{}'::uuid[]"].join(",")+");");
 ok(await owner.c.rpc("custody_assign_character",{p_campaign_id:campaign,p_character_sheet_id:characterId,p_expected_revision:0}),"Assign editor fixture");
 sql("SELECT progression_private.enroll(id,custody_revision,sheet_json,ability_ids) FROM public.character_sheets WHERE id="+q(characterId));
 const scope={characterId,campaignId:campaign,custodyRevision:1},editor=createScopedEditorOperations(owner.c),gmEditor=createScopedEditorOperations(gm.c),outsider=createScopedEditorOperations(player.c),awards=createAwardOperations(owner.c),decisions=createAwardOperations(gm.c);
 const req=(rev,patch)=>({...scope,progressionRevision:rev,requestId:randomUUID(),patch});
 const state=()=>JSON.parse(sql("SELECT jsonb_build_object('balance',experience_beats,'revision',progression_revision,'sheet',sheet_json,'name',name) FROM public.character_sheets WHERE id="+q(characterId)));
 const intent=req(0,{name:"Changed"});
 await assert.rejects(outsider.edit(intent),e=>e?.code==="42501");
 const receipt=await editor.edit(intent);assert.equal(receipt.balanceBeats,20);assert.equal(receipt.revision,1);
 assert.deepEqual(await editor.edit(intent),receipt);
 await assert.rejects(editor.edit({...intent,patch:{name:"Conflicting"}}),e=>e?.code==="P0001");
 const direct=await owner.c.from("character_sheets").update({sheet_json:sheet}).eq("id",characterId);
 assert.equal(direct.error?.code,"42501");
 const concurrent=await Promise.allSettled([editor.edit(req(1,{name:"Owner edit"})),gmEditor.edit(req(1,{name:"GM edit"}))]);
 assert.equal(concurrent.filter(r=>r.status==="fulfilled").length,1);assert.equal(state().revision,2);assert.equal(state().balance,20);
 const claim=await awards.transactGoal({...scope,progressionRevision:2,requestId:randomUUID(),goalId,action:"submit"});
 assert.equal(claim.goalVersion,1);
 const edit=await editor.edit(req(3,{goal:{id:goalId,title:"Updated",notes:"Context"}}));
 assert.equal(edit.goalVersion,2);assert.deepEqual(edit.supersededClaimIds,[claim.claimId]);
 const history=await awards.listCurrentGoals(scope);
 assert.equal(history[0].status,"superseded");assert.equal(history[0].supersededByEdit,true);assert.equal(history[0].goalVersion,1);
 await assert.rejects(decisions.transactGoal({...scope,progressionRevision:4,requestId:randomUUID(),goalId,action:"approve",claimId:claim.claimId}),e=>e?.message==="goal_claim_not_pending");
 const next=await awards.transactGoal({...scope,progressionRevision:4,requestId:randomUUID(),goalId,action:"submit"});
 assert.equal(next.goalVersion,2);
 const before=state(),rollback=req(5,{goal:{id:goalId,title:"Should roll back"}});
 sql("CREATE FUNCTION progression_private.fixture_reject_editor_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.request_id="+q(rollback.requestId)+" THEN RAISE EXCEPTION 'fixture_editor_rollback' USING ERRCODE='P0001'; END IF; RETURN NEW; END; $$; CREATE TRIGGER fixture_reject_editor_receipt BEFORE INSERT ON progression_private.receipts FOR EACH ROW EXECUTE FUNCTION progression_private.fixture_reject_editor_receipt();");
 try{
  await assert.rejects(editor.edit(rollback),e=>e?.message==="fixture_editor_rollback");
  assert.deepEqual(state(),before);
  assert.equal((await awards.listCurrentGoals(scope)).find(r=>r.claimId===next.claimId).status,"pending");
  assert.equal(sql("SELECT version FROM progression_private.goal_versions WHERE character_id="+q(characterId)+" AND goal_id="+q(goalId)),"2");
 }finally{sql("DROP TRIGGER fixture_reject_editor_receipt ON progression_private.receipts; DROP FUNCTION progression_private.fixture_reject_editor_receipt();")}
 const race=await Promise.allSettled([editor.edit(req(5,{goal:{id:goalId,title:"New edit"}})),decisions.transactGoal({...scope,progressionRevision:5,requestId:randomUUID(),goalId,action:"approve",claimId:next.claimId})]);
 assert.equal(race.filter(r=>r.status==="fulfilled").length,1);const final=state();assert.equal(final.revision,6);
 const current=(await awards.listCurrentGoals(scope)).find(r=>r.claimId===next.claimId);
 if(race[0].status==="fulfilled"){assert.equal(current.status,"superseded");assert.equal(final.balance,20);assert.equal(final.sheet.goals[0].title,"New edit")}
 else{assert.equal(current.status,"approved");assert.equal(final.balance,30);assert.equal(final.sheet.goals[0].title,"Updated")}
 console.log("CM_EXP_SCOPED_EDITOR_API_QUALIFIED");
}
