import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { createLibraryCampaignService } from "../src/application/library/services.ts";

const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
const db=read("src/lib/supabase/db.ts");
const marker="export async function removeCampaignMember(";
const at=db.indexOf(marker);
assert.ok(at>=0);
const rest=db.slice(at);
const next=rest.indexOf("\nexport ",marker.length);
const source=(next<0?rest:rest.slice(0,next)).replace("export async","async");
const fn=stripTypeScriptTypes(source);
function adapter(rpc) {
    return runInNewContext(fn+"\nremoveCampaignMember",{supabase:{rpc}});
}

test("departure uses one authoritative RPC with exact scope",async()=>{
    const calls=[];
    const remove=adapter(async(...args)=>{calls.push(args);return {data:true,error:null};});
    assert.equal(await remove("campaign","member"),true);
    assert.equal(JSON.stringify(calls),JSON.stringify([["remove_campaign_member",{p_campaign_id:"campaign",p_user_id:"member"}]]));
});
test("no-op departure remains distinct from removed membership",async()=>{
    assert.equal(await adapter(async()=>({data:false,error:null}))("campaign","member"),false);
});
test("database denial is propagated without retry",async()=>{
    const denied=new Error("custody_campaign_owner_required");
    let calls=0;
    const remove=adapter(async()=>{calls++;return {data:null,error:denied};});
    await assert.rejects(()=>remove("campaign","member"),e=>e===denied);
    assert.equal(calls,1);
});
test("unrecognized response is rejected without retry",async()=>{
    let calls=0;
    const remove=adapter(async()=>{calls++;return {data:null,error:null};});
    await assert.rejects(()=>remove("campaign","member"),/Invalid membership departure response/);
    assert.equal(calls,1);
});
test("application service preserves repository outcome and scope",async()=>{
    const calls=[];
    const service=createLibraryCampaignService({removeCampaignMember:async(...args)=>{calls.push(args);return false;}});
    assert.equal(await service.removeCampaignMember("campaign","member"),false);
    assert.deepEqual(calls,[["campaign","member"]]);
});
test("repository delegates to the established database adapter without direct roster deletion",()=>{
    const repo=read("src/infrastructure/library/supabase-library-campaign-repository.ts");
    assert.match(repo,/async removeCampaignMember\(campaignId, userId\)\s*\{\s*return removeCampaignMember\(campaignId, userId\);/);
    assert.doesNotMatch(repo,/\.rpc\s*\(/);
    assert.match(read("src/application/library/repositories.ts"),/removeCampaignMember\(campaignId: string, userId: string\): Promise<boolean>/);
});
