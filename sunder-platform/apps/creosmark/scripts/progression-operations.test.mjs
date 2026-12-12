import assert from "node:assert/strict";
import test from "node:test";
import {createProgressionOperations} from "../src/lib/supabase/progression-operations.ts";
const request={characterId:"6e110000-0000-4000-8000-000000000021",campaignId:null,custodyRevision:4,progressionRevision:2,requestId:"6e110000-0000-4000-8000-000000000101",denomination:"strings",amount:-2};
const receipt={characterId:request.characterId,requestId:request.requestId,revision:3,balanceBeats:80,deltaBeats:-20,storyPointDelta:0};
test("adjustment invokes one protected RPC with exact scope and stable request",async()=>{
 const calls=[];const ops=createProgressionOperations({rpc:async(...args)=>{calls.push(args);return {data:receipt,error:null}}});
 assert.deepEqual(await ops.adjustExperience(request),receipt);
 assert.deepEqual(calls,[["adjust_character_experience",{p_character:request.characterId,p_campaign:null,p_custody:4,p_revision:2,p_request:request.requestId,p_denomination:"strings",p_amount:-2}]]);
});
test("malformed requests and unsafe conversion never invoke RPC",async()=>{
 const ops=createProgressionOperations({rpc:()=>assert.fail("Unexpected RPC")});
 for(const change of [{amount:0},{amount:1.5},{amount:Number.MAX_SAFE_INTEGER},{requestId:"bad"},{custodyRevision:-1},{progressionRevision:Number.MAX_SAFE_INTEGER},{denomination:"invalid"},{campaignId:"bad"}])
  await assert.rejects(ops.adjustExperience({...request,...change}),/Invalid Experience/);
});
test("ambiguous response and denial propagate without automatic retries",async()=>{
 const denial=Error("response lost");let calls=0;
 const ops=createProgressionOperations({rpc:async()=>{calls++;return {data:null,error:denial}}});
 await assert.rejects(ops.adjustExperience(request),e=>e===denial);assert.equal(calls,1);
});
test("receipt identity, revision, canonical delta and balance are verified",async()=>{
 for(const change of [{requestId:"wrong"},{characterId:"wrong"},{revision:4},{balanceBeats:-1},{deltaBeats:20},{storyPointDelta:1},{balanceBeats:1.5}]){
  const ops=createProgressionOperations({rpc:async()=>({data:{...receipt,...change},error:null})});
  await assert.rejects(ops.adjustExperience(request),/Invalid Experience receipt/);
 }
});
test("campaign adjustment reports actual capped Loom effect",async()=>{
 const input={...request,campaignId:"6e110000-0000-4000-8000-000000000010",amount:3};
 const output={...receipt,deltaBeats:30,balanceBeats:130,storyPointDelta:2};
 const ops=createProgressionOperations({rpc:async()=>({data:output,error:null})});
 assert.deepEqual(await ops.adjustExperience(input),output);
});
