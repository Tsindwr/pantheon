import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {stripTypeScriptTypes} from "node:module";
import {runInNewContext} from "node:vm";
import test from "node:test";
import {createLibraryCampaignService} from "../src/application/library/services.ts";
const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
const ids=Array.from({length:4},(_,i)=>"6e040000-0000-4000-8000-"+String(i+1).padStart(12,"0"));
const [campaign,sheet,invite,request]=ids;
function adapter(name,rpc,auth=async()=>{}) {
    const source=read("src/lib/supabase/db.ts");
    const start=source.indexOf("export async function "+name+"(");
    assert.ok(start>=0);
    const rest=source.slice(start);
    const next=rest.indexOf("\nexport ",1);
    const code=stripTypeScriptTypes((next<0?rest:rest.slice(0,next)).replace("export async","async"));
    return runInNewContext(code+"\n"+name,{supabase:{rpc},requireUserId:auth,UUID_PATTERN:/^[0-9a-f-]{36}$/i});
}
test("invited claim sends a single RPC with stable request identity",async()=>{
    const calls=[];
    const fn=adapter("claimCharacterWithInvitation",async(...args)=>{calls.push(args);return {data:1,error:null};});
    assert.equal(await fn(campaign,sheet,0,invite,request),1);
    assert.equal(JSON.stringify(calls),JSON.stringify([["claim_character_with_invitation",{p_campaign_id:campaign,p_character_sheet_id:sheet,p_expected_revision:0,p_invitation_id:invite,p_request_id:request}]]));
});
test("invalid invitation request is rejected before RPC",async()=>{
    let called=false;
    const fn=adapter("claimCharacterWithInvitation",async()=>{called=true;});
    await assert.rejects(()=>fn(campaign,sheet,-1,invite,request),/Invalid invitation/);
    assert.equal(called,false);
});
test("invitation denial and ambiguous transport error propagate without retry",async()=>{
    for(const error of [new Error("denied"),new Error("network disconnected")]){
        let calls=0;
        const fn=adapter("claimCharacterWithInvitation",async()=>{calls++;return {data:null,error};});
        await assert.rejects(()=>fn(campaign,sheet,0,invite,request),e=>e===error);
        assert.equal(calls,1);
    }
});
test("unclaim invokes only protected RPC with observed revision",async()=>{
    const calls=[];
    const fn=adapter("unclaimCharacter",async(...args)=>{calls.push(args);return {data:2,error:null};});
    assert.equal(await fn(campaign,sheet,1),2);
    assert.equal(JSON.stringify(calls),JSON.stringify([["custody_unclaim_character",{p_campaign_id:campaign,p_character_sheet_id:sheet,p_expected_revision:1}]]));
});
test("both mutation adapters reject invalid receipts",async()=>{
    for(const [name,args] of [["unclaimCharacter",[campaign,sheet,0]],["claimCharacterWithInvitation",[campaign,sheet,0,invite,request]]]){
        for(const data of [null,0,2,"1"]){
            await assert.rejects(()=>adapter(name,async()=>({data,error:null}))(...args),/Invalid .* receipt/);
        }
    }
});
test("service preserves revision, invitation identity and request identity",async()=>{
    const calls=[];
    const service=createLibraryCampaignService({
        claimCharacterWithInvitation:async(...args)=>{calls.push(args);return 1;},
        unclaimCharacter:async(...args)=>{calls.push(args);return 2;}
    });
    assert.equal(await service.claimCharacterWithInvitation(campaign,sheet,0,invite,request),1);
    assert.equal(await service.unclaimCharacter(campaign,sheet,1),2);
    assert.deepEqual(calls,[[campaign,sheet,0,invite,request],[campaign,sheet,1]]);
});
test("owner-only unclaim presentation is separate from removal and claim",()=>{
    const page=read("src/components/library/CampaignRosterPage.tsx");
    assert.match(page,/onRequestUnclaim=\{[\s\S]*?!character.isUnclaimed && isOwner && onUnclaimCharacter/);
    assert.match(page,/await onUnclaimCharacter\(unclaimTarget.id, revision\)/);
    assert.match(page,/Relinquish Ownership/);
    assert.match(page,/unclaimSubmitting.current/);
    assert.match(page,/unclaimAttempted && actionError/);
    assert.match(read("src/components/library/CampaignRosterFromDb.tsx"),/await supabaseLibraryCampaignService.unclaimCharacter\(campaignId, characterId, expectedRevision\)/);
    assert.match(read("src/components/library/CharacterSheetCard.tsx"),/onRequestUnclaim\(character\)/);
});
