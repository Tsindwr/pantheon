import assert from "node:assert/strict";
import test from "node:test";
import {createSettlementHandler} from "../supabase/functions/settle-character-ability/rules.mjs";
const id="6e120000-0000-4000-8000-000000000031",actor="6e120000-0000-4000-8000-000000000001";
const intent={characterId:id,campaignId:null,custodyRevision:0,progressionRevision:0,requestId:id,abilityId:id,operation:"grant"};
const receipt={characterId:id,requestId:id,abilityId:id,operation:"grant",revision:1,balanceBeats:0,deltaBeats:0,paidBeats:0,storyPointDelta:0,refundPolicy:"refund"};
const call=(body=JSON.stringify(intent),extra={})=>new Request("http://localhost/settle",{method:"POST",headers:{authorization:"Bearer synthetic.jwt.token","content-type":"application/json"},body,...extra});
test("bundled handler rejects malformed and oversized requests before invoking service",async()=>{
 const deny=createSettlementHandler({verifyUser:assert.fail,invoke:assert.fail});
 for(const [req,status] of [[new Request("http://localhost/settle"),405],[call("{}",{headers:{"content-type":"application/json"}}),401],[call("{}",{headers:{authorization:"Bearer synthetic.jwt.token"}}),415],[call("{"),400],[call(JSON.stringify({...intent,price:0})),400],[call(JSON.stringify({...intent,actorId:actor})),400],[call(" ".repeat(4097)),413],[call("{}",{headers:{authorization:"Bearer synthetic.jwt.token","content-type":"application/json","content-length":"4097"}}),413]])assert.equal((await deny(req)).status,status);
 assert.equal((await deny(new Request("http://localhost/settle",{method:"OPTIONS"}))).status,204);
});
test("handler authenticates verified actor and returns only historical receipt",async()=>{
 let verified=0,invoked=0;
 const handler=createSettlementHandler({verifyUser:async token=>{assert.equal(token,"synthetic.jwt.token");verified++;return actor},invoke:async params=>{invoked++;assert.equal(params.p_actor,actor);return {receipt}}});
 const result=await handler(call());
 assert.equal(result.status,200);assert.equal(result.headers.get("cache-control"),"no-store");
 assert.deepEqual(await result.json(),{ok:true,receipt});assert.equal(verified,1);assert.equal(invoked,1);
 const noAuth=createSettlementHandler({verifyUser:async()=>null,invoke:assert.fail});
 assert.equal((await noAuth(call())).status,401);
});
test("database failure details and service secrets are not exposed",async()=>{
 for(const [failure,status] of [[{code:"42501",message:"private"},403],[{code:"P0001",message:"private"},409],[{code:"22023",message:"private"},422],[new Error("private"),503]]){
  const handler=createSettlementHandler({verifyUser:async()=>actor,invoke:async()=>{throw failure}});
  const response=await handler(call());assert.equal(response.status,status);assert.doesNotMatch(await response.text(),/private|snapshot|actorId/);
 }
});
