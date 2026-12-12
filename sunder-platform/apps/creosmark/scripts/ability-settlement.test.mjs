import assert from "node:assert/strict";
import test from "node:test";
import { assessStandardAbility } from "@sunderttrpg/abilities";
import { computeAbilitySummary, marketCostToBeats, getModifierOptionPool } from "@sunderttrpg/experience-market";
import { makeCompatibilityFixtures } from "./ability-edge-compatibility/fixtures.mjs";
import { parseSettlementRequest,evaluateSettlement,settleAbilityFromIntent } from "../src/application/experience/ability-settlement.ts";
export const fixtureIds={character:"6e120000-0000-4000-8000-000000000021",actor:"6e120000-0000-4000-8000-000000000001",request:"6e120000-0000-4000-8000-000000000101",ability:"6e120000-0000-4000-8000-000000000031"};
export async function makeDocument(id){
 const fixture=makeCompatibilityFixtures().find(x=>x.name==="complete-action");
 const nodes=structuredClone(fixture.nodes),summary=computeAbilitySummary(nodes);
 const computed=Object.fromEntries(["total","paid","focus","flipside","body","isAction","flipsideBudgetStrings","flipsideBudgetEnhancements","warnings","notes"].map(k=>[k,summary[k]]));
 const document={version:2,abilityId:id,title:"Compatibility Test Ability",abilityKind:"action",
 activationProfile:{actionEconomyId:summary.actionEconomyId,resetConditionId:summary.resetConditionId},
 graph:{nodes,edges:[]},card:structuredClone(fixture.card),computed};
 const assessment=await assessStandardAbility(document);
 assert.equal(assessment.eligible,true,JSON.stringify(assessment.issues));
 return {document,assessment,price:marketCostToBeats(assessment.canonicalComputed.paid)};
}
const request=parseSettlementRequest({characterId:fixtureIds.character,campaignId:null,custodyRevision:0,progressionRevision:0,requestId:fixtureIds.request,abilityId:fixtureIds.ability,operation:"purchase"});
async function fixture(){
 const {document,assessment,price}=await makeDocument(request.abilityId);
 return {price,snapshot:{characterId:request.characterId,actorId:fixtureIds.actor,requestId:request.requestId,campaignId:null,
 operation:"purchase",refundPolicy:"refund",abilityId:request.abilityId,custodyRevision:0,revision:0,balanceBeats:1000,level:1,
 sheet:{header:{level:1},abilityIds:[]},assigned:[],acquisitions:[],
 catalog:[{id:request.abilityId,revision:2,publishedRevision:2,status:"published",title:document.title,abilityKind:document.abilityKind,
 document,card:document.card,publication:{revision:2,digest:assessment.contentDigest,ruleset:assessment.rulesetVersion,assessment}}]}};
}
test("trusted published document re-evaluated by shared rules",async()=>{
 const {snapshot,price}=await fixture();assert.equal(await evaluateSettlement(snapshot,request,fixtureIds.actor),price);
});
test("intent cannot contain actor, price, assessment or catalog",()=>{
 for(const extra of [{actorId:fixtureIds.actor},{price:0},{snapshot:{}},{eligible:true},{refundPolicy:"forgo"}])
  assert.throws(()=>parseSettlementRequest({...request,...extra}),/Invalid settlement/);
});
test("unverified publication or changed document fails closed",async()=>{
 for(const alter of [s=>s.catalog[0].publication.digest="0".repeat(64),s=>s.catalog[0].publishedRevision=1,s=>s.catalog[0].status="draft",
 s=>s.catalog[0].document.computed.paid.strings++,s=>s.catalog[0].publication.assessment.canonicalComputed.paid.beats++,
 s=>s.sheet.header.level=20,s=>s.sheet.originSelections={bloodline:{specialAbilityId:request.abilityId}},s=>s.catalog=[]]){
  const {snapshot}=await fixture();alter(snapshot);await assert.rejects(evaluateSettlement(snapshot,request,fixtureIds.actor),/requires review/);
 }
});
test("insufficient balance rejected through authoritative quote",async()=>{
 const {snapshot,price}=await fixture();assert.ok(price>0);snapshot.balanceBeats=price-1;
 await assert.rejects(evaluateSettlement(snapshot,request,fixtureIds.actor),/insufficient-experience/);
});
test("removal derives original paid amount; legacy or mandatory grant requires review",async()=>{
 const {snapshot,price}=await fixture(),req={...request,operation:"removal"};
 snapshot.operation="removal";snapshot.assigned=[req.abilityId];snapshot.sheet.abilityIds=[req.abilityId];
 snapshot.acquisitions=[{ability_id:req.abilityId,method:"purchase",paid_beats:price+7}];
 assert.equal(await evaluateSettlement(snapshot,req,fixtureIds.actor),price+7);
 assert.equal(await evaluateSettlement({...snapshot,refundPolicy:"forgo"},{...req,refundPolicy:"forgo"},fixtureIds.actor),price+7);
 snapshot.acquisitions[0].method="legacy";
 await assert.rejects(evaluateSettlement(snapshot,req,fixtureIds.actor),/requires review/);
});
test("service verifies actor and commits only its own evaluated snapshot",async()=>{
 const {snapshot,price}=await fixture(),calls=[];
 const receipt={characterId:request.characterId,requestId:request.requestId,abilityId:request.abilityId,operation:"purchase",
 revision:1,balanceBeats:1000-price,paidBeats:price,deltaBeats:-price,storyPointDelta:0,refundPolicy:"refund"};
 const service={verifyUser:async token=>{assert.equal(token,"synthetic-token");return fixtureIds.actor},invoke:async params=>{calls.push(params);return calls.length===1?{snapshot}:{receipt}}};
 assert.deepEqual(await settleAbilityFromIntent(service,"synthetic-token",request),receipt);
 assert.equal(calls.length,2);assert.equal(calls[0].p_actor,fixtureIds.actor);assert.equal(calls[1].p_price,price);assert.deepEqual(calls[1].p_snapshot,snapshot);
 await assert.rejects(settleAbilityFromIntent({verifyUser:async()=>null,invoke:assert.fail},"bad",request),/Authenticated user/);
 const replay=await settleAbilityFromIntent({verifyUser:async()=>fixtureIds.actor,invoke:async()=>({receipt})},"synthetic-token",request);
 assert.deepEqual(replay,receipt);
});

async function enhancedRecord(id,count){
 const base=await makeDocument(id);
 const doc=base.document;
 const option=getModifierOptionPool("targetingMode").options.find(x=>x.id==="additionalTarget");
 for(let i=0;i<count;i++){
  const nodeId="target-"+i;
  doc.graph.nodes.push({id:nodeId,type:"marketModifier",position:{x:0,y:0},data:{
   label:option.resolvedLabel??option.label,family:"effect",lane:"focus",description:option.description,cost:option.cost,
   optionPoolId:"targetingMode",selectedOptionId:option.id}});
  doc.card.faces[0].modules[0].runs.push({id:"run-"+i,kind:"modifier",modifierNodeId:nodeId,displayMode:"inline_chip"});
 }
 const summary=computeAbilitySummary(doc.graph.nodes);
 doc.computed=Object.fromEntries(Object.keys(doc.computed).map(k=>[k,summary[k]]));
 const assessment=await assessStandardAbility(doc);
 assert.equal(assessment.eligible,true,JSON.stringify(assessment.issues));
 assert.equal(assessment.canonicalComputed.paid.enhancements,count);
 return {id,revision:2,publishedRevision:2,status:"published",title:doc.title,abilityKind:doc.abilityKind,document:doc,card:doc.card,
 publication:{revision:2,digest:assessment.contentDigest,ruleset:assessment.rulesetVersion,assessment}};
}
test("real catalog enhancements use cumulative price and independent Tier limits",async()=>{
 const {snapshot}=await fixture();
 const two=await enhancedRecord(request.abilityId,2);
 snapshot.catalog=[two];
 await assert.rejects(evaluateSettlement(snapshot,request,fixtureIds.actor),/capacity-blocked/);
 snapshot.level=5;snapshot.sheet.header.level=5;
 assert.equal(await evaluateSettlement(snapshot,request,fixtureIds.actor),marketCostToBeats(two.publication.assessment.canonicalComputed.paid));
 const one=await enhancedRecord(request.abilityId,1);
 snapshot.level=1;snapshot.sheet.header.level=1;snapshot.catalog=[one];
 for(let i=0;i<3;i++){
  const id="6e120000-0000-4000-8000-00000000004"+i;
  snapshot.assigned.push(id);snapshot.sheet.abilityIds.push(id);
  snapshot.catalog.push(await enhancedRecord(id,1));snapshot.acquisitions.push({ability_id:id,method:"legacy",paid_beats:null});
 }
 await assert.rejects(evaluateSettlement(snapshot,request,fixtureIds.actor),/capacity-blocked/);
});

test("explicit grants spend no Experience but retain actual Enhancement limits",async()=>{
 const {snapshot}=await fixture(),req={...request,operation:"grant"};
 snapshot.operation="grant";snapshot.balanceBeats=0;
 assert.equal(await evaluateSettlement(snapshot,req,fixtureIds.actor),0);
 snapshot.catalog=[await enhancedRecord(request.abilityId,2)];
 await assert.rejects(evaluateSettlement(snapshot,req,fixtureIds.actor),/capacity-blocked/);
 snapshot.level=5;snapshot.sheet.header.level=5;
 assert.equal(await evaluateSettlement(snapshot,req,fixtureIds.actor),0);
});

async function prerequisiteRecord(id,prerequisite){
 const {document}=await makeDocument(id);
 const option=getModifierOptionPool("caveatType").options.find(x=>x.id==="prerequisite");
 document.graph.nodes.push({id:"prerequisite",type:"marketModifier",position:{x:0,y:0},data:{label:option.resolvedLabel??option.label,family:"caveat",lane:"body",description:option.description,cost:option.cost,optionPoolId:"caveatType",selectedOptionId:option.id,selectionValues:{prerequisiteAbilityId:prerequisite,prerequisiteAbilityTitle:"Required Ability"}}});
 document.card.faces[0].modules[0].runs.push({id:"prereq-run",kind:"modifier",modifierNodeId:"prerequisite",displayMode:"inline_chip"});
 const summary=computeAbilitySummary(document.graph.nodes);
 document.computed=Object.fromEntries(Object.keys(document.computed).map(k=>[k,summary[k]]));
 const assessment=await assessStandardAbility(document);
 assert.equal(assessment.eligible,true,JSON.stringify(assessment.issues));
 return {id,revision:2,publishedRevision:2,status:"published",title:document.title,abilityKind:document.abilityKind,document,card:document.card,publication:{revision:2,digest:assessment.contentDigest,ruleset:assessment.rulesetVersion,assessment}};
}
test("verified Ability prerequisites, missing dependencies, cycles and dependent removal",async()=>{
 const {snapshot}=await fixture();
 const dep="6e120000-0000-4000-8000-000000000051",target=await prerequisiteRecord(request.abilityId,dep);
 snapshot.catalog=[target];
 await assert.rejects(evaluateSettlement(snapshot,request,fixtureIds.actor),/requires review/);
 const plain=await makeDocument(dep);
 const row={id:dep,revision:2,publishedRevision:2,status:"published",title:plain.document.title,abilityKind:plain.document.abilityKind,document:plain.document,card:plain.document.card,publication:{revision:2,digest:plain.assessment.contentDigest,ruleset:plain.assessment.rulesetVersion,assessment:plain.assessment}};
 snapshot.catalog.push(row);snapshot.assigned=[dep];snapshot.sheet.abilityIds=[dep];snapshot.acquisitions=[{ability_id:dep,method:"purchase",paid_beats:plain.price}];
 assert.equal(await evaluateSettlement(snapshot,request,fixtureIds.actor),marketCostToBeats(target.publication.assessment.canonicalComputed.paid));
 snapshot.catalog[1]=await prerequisiteRecord(dep,request.abilityId);
 await assert.rejects(evaluateSettlement(snapshot,request,fixtureIds.actor),/requires review/);
 snapshot.catalog[1]=row;
 snapshot.assigned.push(request.abilityId);snapshot.sheet.abilityIds.push(request.abilityId);snapshot.acquisitions.push({ability_id:request.abilityId,method:"purchase",paid_beats:10});
 snapshot.abilityId=dep;snapshot.operation="removal";
 await assert.rejects(evaluateSettlement(snapshot,{...request,abilityId:dep,operation:"removal"},fixtureIds.actor),/requires review/);
 // Both assigned rows in a prerequisite cycle must also fail review.
 snapshot.catalog[1]=await prerequisiteRecord(dep,request.abilityId);
 await assert.rejects(evaluateSettlement(snapshot,{...request,abilityId:dep,operation:"removal"},fixtureIds.actor),/requires review/);
});
