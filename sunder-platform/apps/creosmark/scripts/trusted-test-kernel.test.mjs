import assert from "node:assert/strict";
import test from "node:test";
import {BASE_PERKS,resolveObservedSunderRoll} from "@sunderttrpg/core";
import {createBlankSheet} from "../src/domain/character-sheet/create-blank-sheet.ts";
import {parseTestIntent,resolveTestCandidate,reproduceTestEvidence,secureDieFace,resolveReservedTestCandidate,createTestReservationSeed} from "../src/application/character-sheet/trusted-test-kernel.ts";
const actor="6e150000-0000-4000-8000-000000000001",characterId="6e150000-0000-4000-8000-000000000021",requestId="6e150000-0000-4000-8000-000000000101";
const base={characterId,campaignId:null,custodyRevision:0,progressionRevision:3,requestId,potentialKey:"might",skillName:"Force",mode:"normal",riskiness:"uncertain",extraVolatility:0,selectedDomains:[],selectedKnacks:[]};
function fixture(changes={}){
 const intent={...base,...changes};const sheet=JSON.parse(JSON.stringify(createBlankSheet()));
 return {intent,snapshot:{actorId:actor,characterId,campaignId:intent.campaignId,custodyRevision:intent.custodyRevision,revision:intent.progressionRevision,requestId,authorizedIntent:structuredClone(intent),sheet}};
}
function tape(...values){let index=0;return word=>{assert.ok(index<values.length,"Unexpected entropy draw");word[0]=values[index++];}}
test("secure die draws use rejection sampling and never silently substitute randomness",()=>{
 assert.equal(secureDieFace(20,tape(4294967295,19)),20);
 assert.equal(secureDieFace(6,tape(4294967295,0)),1);
 assert.throws(()=>secureDieFace(20,w=>{w[0]=4294967295}),/entropy_exhausted/);
 assert.throws(()=>secureDieFace(1,assert.fail),/invalid_die/);
});
test("strict intent rejects injected actor, faces, state, award, duplicate selections and unbounded bonuses",()=>{
 for(const changes of [{actorId:actor},{d20Face:1},{potentialValue:20},{beatsAwarded:10},{selectedKnacks:["x","x"]},{selectedDomains:["x","y"]},{extraVolatility:7},{potentialKey:"constructor"},{mode:"invalid"}])assert.throws(()=>parseTestIntent({...base,...changes}));
});
test("authorized snapshot binds actor, request, exact scope, revision and all choices before entropy",async()=>{
 for(const change of [{actorId:characterId},{campaignId:characterId},{revision:4},{custodyRevision:1},{requestId:characterId},{authorizedIntent:{...base,extraVolatility:1}}]){
  const {intent,snapshot}=fixture();await assert.rejects(resolveTestCandidate({...snapshot,...change},intent,actor,assert.fail),/snapshot_mismatch/);
 }
});
test("derived state and all five outcome families agree with Core; evidence reproduces without randomness",async()=>{
 for(const [face,expected] of [[5,"crit"],[3,"success"],[10,"failure"],[20,"miff"],[1,"mixed"]]){
  const {intent,snapshot}=fixture();snapshot.sheet.potentials[0].resistance=1;
  const r=await resolveTestCandidate(snapshot,intent,actor,tape(face-1));
  assert.equal(r.result.finalSuccessLevel,expected);
  const state={potentialKey:"might",potentialValue:5,skill:{name:"Force",summary:"",proficient:false},stress:0,resistances:1,knacks:[],riskinessLevel:"uncertain",rollMode:"normal",extraVolatility:0,perks:{},charged:false,dV:4};
  assert.deepEqual(r.result,JSON.parse(JSON.stringify(resolveObservedSunderRoll(state,r.observed))));
  assert.deepEqual(await reproduceTestEvidence(snapshot,intent,actor,r),r);
  assert.equal(r.requirements.beatAward,["mixed","failure","miff"].includes(expected)?1:0);
  assert.equal(r.requirements.falloutDecision,["mixed","failure","miff"].includes(expected));
  assert.deepEqual(r.requirements.recoveryTargets,expected==="crit"?["might"]:[]);
 }
});
test("volatility plan derives proficiency, known selections and authorized circumstances from persisted data",async()=>{
 const {intent,snapshot}=fixture({mode:"advantage",riskiness:"risky",extraVolatility:1,selectedDomains:["d"],selectedKnacks:["k"]});
 snapshot.sheet.potentials[0].skills[0].proficient=true;snapshot.sheet.domains=[{id:"d",proficient:true}];snapshot.sheet.knacks=[{id:"k",name:"Knack",linkedSkills:["Force"]}];
 const r=await resolveTestCandidate(snapshot,intent,actor,tape(2,0,1,2,3));
 assert.equal(r.observed.volatilityFaces.length,4);assert.equal(r.result.totalVolatility,4);assert.equal(r.result.keptVolatility,4);
 const negative=fixture({riskiness:"desperate"});const n=await resolveTestCandidate(negative.snapshot,negative.intent,actor,tape(2,3,2,1,0));
 assert.equal(n.observed.volatilityFaces.length,4);assert.equal(n.result.keepLowest,true);assert.equal(n.result.keptVolatility,1);
});
test("invalid persisted tracks, ambiguous identities, unknown domains and incompatible Knacks fail before randomness",async()=>{
 for(const mutate of [s=>{s.potentials[0].stress=6},s=>{s.potentials.push(s.potentials[0])},s=>{s.potentials[0].skills.push(s.potentials[0].skills[0])},s=>{s.potentials[0].volatilityDieMax=7}]){
  const {intent,snapshot}=fixture();mutate(snapshot.sheet);await assert.rejects(resolveTestCandidate(snapshot,intent,actor,assert.fail));
 }
 const d=fixture({selectedDomains:["d"]});d.snapshot.sheet.domains=[{id:"d",proficient:false}];await assert.rejects(resolveTestCandidate(d.snapshot,d.intent,actor,assert.fail),/domain_not_admitted/);
 const k=fixture({selectedKnacks:["k"]});k.snapshot.sheet.knacks=[{id:"k",name:"Knack",linkedSkills:["Other"]}];await assert.rejects(resolveTestCandidate(k.snapshot,k.intent,actor,assert.fail),/knack_not_admitted/);
});
test("reroll and manual-choice Perks deny the whole plan before entropy, deterministic Perk uses canonical metadata",async()=>{
 for(const id of ["implode","cleave","drive","spite","burn"]){
  const {intent,snapshot}=fixture();snapshot.sheet.potentials[0].resolverPerks={"2":{id}};
  await assert.rejects(resolveTestCandidate(snapshot,intent,actor,assert.fail),/requires_coordination/);
 }
 const {intent,snapshot}=fixture({extraVolatility:1});snapshot.sheet.potentials[0].stress=1;snapshot.sheet.potentials[0].resolverPerks={"2":{id:"refresh",name:"Spoofed",costBeats:0}};
 const r=await resolveTestCandidate(snapshot,intent,actor,tape(2,1));assert.equal(r.result.activatedPerk.name,BASE_PERKS.refresh.name);assert.equal(r.result.stressReduced,1);
});
test("Charge explosion derives original reward and recovery requirements without applying effects",async()=>{
 const {intent,snapshot}=fixture({extraVolatility:1});const p=snapshot.sheet.potentials[0];
 p.stress=3;p.charged=true;p.resolverPerks={"2":{id:"refresh"},"3":{id:"stabilize"},"4":{id:"charge"}};
 const r=await resolveTestCandidate(snapshot,intent,actor,tape(2,3));assert.equal(r.result.exploded,true);assert.equal(r.requirements.explosionStringAward,1);assert.equal(r.requirements.chargeExplosion,true);
 p.charged=false;await assert.rejects(resolveTestCandidate(snapshot,intent,actor,assert.fail),/charge_requires_review/);
});
test("exact evidence rejects altered digest, outcome, faces, choices and unrelated snapshot mutations",async()=>{
 const {intent,snapshot}=fixture();const r=await resolveTestCandidate(snapshot,intent,actor,tape(2));
 for(const changes of [{evidenceDigest:"0".repeat(64)},{result:{...r.result,beatsAwarded:99}},{observed:{d20Face:20,volatilityFaces:[]}},{requirements:{...r.requirements,beatAward:99}}]){
  await assert.rejects(reproduceTestEvidence(snapshot,intent,actor,{...r,...changes}),/evidence_mismatch/);
 }
 const altered=structuredClone(snapshot);altered.sheet.header.name="Different";
 await assert.rejects(reproduceTestEvidence(altered,intent,actor,r),/evidence_mismatch/);
});

test("reserved private seed binds the exact snapshot and reproduces across repeated execution",async()=>{
 const {intent,snapshot}=fixture({extraVolatility:6});
 const seed=new Uint8Array(32).fill(7);
 const a=await resolveReservedTestCandidate(snapshot,intent,actor,seed);
 const b=await resolveReservedTestCandidate(structuredClone(snapshot),structuredClone(intent),actor,new Uint8Array(seed));
 assert.deepEqual(a,b);
 assert.equal(a.observed.volatilityFaces.length,6);
 assert.equal(Object.hasOwn(a,"seed"),false);
 assert.equal(JSON.stringify(a).includes("privateSeed"),false);
 const altered=structuredClone(snapshot);altered.sheet.header.name="Revised";
 const c=await resolveReservedTestCandidate(altered,intent,actor,seed);
 assert.notEqual(c.snapshotDigest,a.snapshotDigest);assert.notEqual(c.evidenceDigest,a.evidenceDigest);
 await assert.rejects(resolveReservedTestCandidate(snapshot,intent,actor,new Uint8Array(31)),/reservation_seed_invalid/);
 const generated=createTestReservationSeed();assert.equal(generated.length,32);
 assert.notDeepEqual(generated,createTestReservationSeed());
});
test("admitted candidate has no ambient random dependency and exact snapshot is captured before async work",async()=>{
 const original=Math.random;
 Math.random=()=>{throw new Error("unexpected ambient randomness")};
 try{
  const {intent,snapshot}=fixture({extraVolatility:1});
  snapshot.sheet.potentials[0].resolverPerks={"2":{id:"refresh"}};
  const originalSnapshot=structuredClone(snapshot);
  const pending=resolveTestCandidate(snapshot,intent,actor,tape(2,1));
  snapshot.sheet.potentials[0].score=20;
  const r=await pending;
  assert.deepEqual(await reproduceTestEvidence(originalSnapshot,intent,actor,r),r);
  const seeded=await resolveReservedTestCandidate(originalSnapshot,intent,actor,new Uint8Array(32).fill(9));
  assert.deepEqual(await reproduceTestEvidence(originalSnapshot,intent,actor,seeded),seeded);
 }finally{Math.random=original}
});

test("reserved HMAC draws match an independent Node cryptography implementation",async()=>{
 const {createHmac}=await import("node:crypto");
 const {intent,snapshot}=fixture({extraVolatility:2});
 const seed=new Uint8Array(32).fill(42);
 const r=await resolveReservedTestCandidate(snapshot,intent,actor,seed);
 let counter=0;
 const draw=sides=>{
  const limit=Math.floor(2**32/sides)*sides;
  for(;;){
   // Explicit lexicographic property order from the published evidence contract.
   const message=JSON.stringify({counter:counter++,purpose:"sunder-test-reservation-die",sides,snapshotDigest:r.snapshotDigest,version:r.version});
   const n=createHmac("sha256",seed).update(message).digest().readUInt32BE(0);
   if(n<limit)return n%sides+1;
  }
 };
 assert.deepEqual(r.observed,{d20Face:draw(20),volatilityFaces:[draw(4),draw(4)]});
});
