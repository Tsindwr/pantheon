import assert from "node:assert/strict";
import test from "node:test";
import {createScopedEditorOperations,validateEditorPatch} from "../src/lib/supabase/scoped-editor-operations.ts";
import {readStoredProgression} from "../src/application/character-sheet/stored-progression.ts";
const id="6e140000-0000-4000-8000-000000000021",rid="6e140000-0000-4000-8000-000000000101",goal="6e140000-0000-4000-8000-000000000031";
const scope={characterId:id,campaignId:null,custodyRevision:0,progressionRevision:2,requestId:rid};
const receipt={characterId:id,requestId:rid,revision:3,balanceBeats:20,deltaBeats:0,storyPointDelta:0,goalId:null,goalVersion:null,supersededClaimIds:[]};
test("scoped editor sends only explicit patch and expected revisions",async()=>{
 const calls=[];const ops=createScopedEditorOperations({rpc:async(...args)=>{calls.push(args);return {data:receipt,error:null}}});
 assert.deepEqual(await ops.edit({...scope,patch:{name:"New Name"}}),receipt);
 assert.deepEqual(calls,[["edit_enrolled_character",{p_character:id,p_campaign:null,p_custody:0,p_revision:2,p_request:rid,p_patch:{name:"New Name"}}]]);
});
test("scoped patch validation excludes arbitrary fields, derived IDs and reward changes",async()=>{
 for(const p of [{},{experience:{}},{abilityIds:[]},{name:""},{name:"x".repeat(257)},{goal:{id:goal,title:"x",tier:"heroic"}},{goal:{id:goal,completed:true}},{goal:{id:"archetype:first:heroic-goal",title:"x"}},{name:"x",goal:{id:goal,title:"x"}}]){
  assert.equal(validateEditorPatch(p),false);
  await assert.rejects(createScopedEditorOperations({rpc:assert.fail}).edit({...scope,patch:p}),/Invalid scoped/);
 }
 assert.equal(validateEditorPatch({playerName:""}),true);assert.equal(validateEditorPatch({goal:{id:goal,notes:""}}),true);
});
test("scoped receipt preserves Goal identity, version and zero balance effect",async()=>{
 const r={...receipt,goalId:goal,goalVersion:2,supersededClaimIds:[rid]};
 assert.deepEqual(await createScopedEditorOperations({rpc:async()=>({data:r,error:null})}).edit({...scope,patch:{goal:{id:goal,title:"x"}}}),r);
 for(const change of [{goalVersion:1},{goalId:rid},{deltaBeats:1},{revision:4},{supersededClaimIds:["bad"]}]){
  await assert.rejects(createScopedEditorOperations({rpc:async()=>({data:{...r,...change},error:null})}).edit({...scope,patch:{goal:{id:goal,title:"x"}}}),/Invalid/);
 }
});
test("canonical metadata preserves legacy compatibility and fails closed for partial state",()=>{
 assert.equal(readStoredProgression({}),undefined);
 assert.equal(readStoredProgression({progression_revision:null,experience_beats:null}),undefined);
 assert.deepEqual(readStoredProgression({custody_revision:"2",progression_revision:"3",experience_beats:"20"}),{kind:"enrolled",custodyRevision:2,progressionRevision:3,balanceBeats:20});
 for(const row of [{custody_revision:0,progression_revision:1},{custody_revision:0,experience_beats:0},{custody_revision:0,progression_revision:-1,experience_beats:2},{custody_revision:null,progression_revision:0,experience_beats:0}])assert.deepEqual(readStoredProgression(row),{kind:"invalid"});
});
