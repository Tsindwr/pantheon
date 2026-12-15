import {BASE_PERKS,POTENTIAL_LABELS,buildVolatilityPoolState,getVolatilityPlan,resolveObservedSunderRoll,resolvePerk} from "@sunderttrpg/core";
import type {PotentialKey,PerkId,TestState,TestResult,ObservedRoll,RollMode,RiskinessLevel,VolatilityDieType} from "@sunderttrpg/core";

// Internal candidate only. The caller must supply an independently authorized, current
// persisted snapshot, never a browser payload. Nothing here admits or persists a live Test.
export const TEST_KERNEL_VERSION="cm-exp-h01a/0.1.0";
type Obj=Record<string,unknown>;
export type TestIntent={characterId:string;campaignId:string|null;custodyRevision:number;progressionRevision:number;requestId:string;potentialKey:PotentialKey;skillName:string;mode:RollMode;riskiness:RiskinessLevel;extraVolatility:number;selectedDomains:string[];selectedKnacks:string[]};
const obj=(v:unknown):v is Obj=>!!v&&typeof v==="object"&&!Array.isArray(v)&&(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null);
const own=(v:object,k:PropertyKey)=>Object.hasOwn(v,k);
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const int=(v:unknown,min:number,max:number):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const text=(v:unknown,max=256):v is string=>typeof v==="string"&&v.length>0&&v.length<=max&&v.trim().length>0;
const fail=(code:string):never=>{throw new Error(code)};
function ids(v:unknown,max:number):string[]{
 if(!Array.isArray(v)||v.length>max||!v.every(x=>text(x))||new Set(v).size!==v.length)return fail("test_invalid_selection");
 return [...v];
}
const intentKeys=["characterId","campaignId","custodyRevision","progressionRevision","requestId","potentialKey","skillName","mode","riskiness","extraVolatility","selectedDomains","selectedKnacks"];
export function parseTestIntent(raw:unknown):TestIntent{
 if(!obj(raw)||Object.keys(raw).length!==intentKeys.length||Object.keys(raw).some(k=>!intentKeys.includes(k))
 ||!uuid(raw.characterId)||!uuid(raw.requestId)||(raw.campaignId!==null&&!uuid(raw.campaignId))
 ||!int(raw.custodyRevision,0,Number.MAX_SAFE_INTEGER)||!int(raw.progressionRevision,0,Number.MAX_SAFE_INTEGER-1)
 ||typeof raw.potentialKey!=="string"||!own(POTENTIAL_LABELS,raw.potentialKey)||!text(raw.skillName)
 ||!["normal","advantage","disadvantage"].includes(String(raw.mode))||typeof raw.mode!=="string"
 ||!["uncertain","risky","dire","desperate"].includes(String(raw.riskiness))||typeof raw.riskiness!=="string"
 ||!int(raw.extraVolatility,0,6))return fail("test_invalid_intent");
 return {...raw,selectedDomains:ids(raw.selectedDomains,1),selectedKnacks:ids(raw.selectedKnacks,64)} as TestIntent;
}
// Stable JSON, no function-bearing data, nonfinite numbers, inherited values, sparse arrays,
// or unbounded nesting. JSONB transport may reorder keys, but not the committed contents.
function canonical(value:unknown,depth=0):string{
 if(depth>32)return fail("test_snapshot_depth");
 if(value===null||typeof value==="boolean"||typeof value==="string")return JSON.stringify(value);
 if(typeof value==="number"&&Number.isFinite(value))return JSON.stringify(value);
 if(Array.isArray(value)){
  if(value.length>4096)return fail("test_snapshot_array");
  return "["+Array.from(value,x=>canonical(x,depth+1)).join(",")+"]";
 }
 if(!obj(value))return fail("test_snapshot_not_json");
 return "{"+Object.keys(value).sort().map(k=>JSON.stringify(k)+":"+canonical(value[k],depth+1)).join(",")+"}";
}
async function digest(value:unknown):Promise<string>{
 const bytes=new TextEncoder().encode(canonical(value));
 if(bytes.length>1048576)return fail("test_snapshot_size");
 const hash=await crypto.subtle.digest("SHA-256",bytes);
 return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,"0")).join("");
}
function list(value:unknown,max:number):Obj[]{
 if(!Array.isArray(value)||value.length>max||!value.every(obj))return fail("test_state_requires_review");
 return value;
}
function unique(rows:Obj[],key:string):Map<string,Obj>{
 const output=new Map<string,Obj>();
 for(const row of rows){
  const id=row[key];
  if(!text(id)||output.has(id))return fail("test_state_requires_review");
  output.set(id,row);
 }
 return output;
}
function tracks(p:Obj){
 if(!int(p.score,1,20)||!int(p.stress,0,p.score)||!int(p.resistance,0,p.score-p.stress))return fail("test_state_requires_review");
 return {score:p.score,stress:p.stress,resistance:p.resistance};
}
type Prepared={intent:TestIntent;actorId:string;state:TestState;plan:ReturnType<typeof getVolatilityPlan>;snapshotDigest:string;recoveryTargets:PotentialKey[]};
async function prepare(rawSnapshot:unknown,rawIntent:unknown,actor:string):Promise<Prepared>{
 const intent=parseTestIntent(rawIntent);
 if(!uuid(actor)||!obj(rawSnapshot)||rawSnapshot.actorId!==actor||rawSnapshot.characterId!==intent.characterId
 ||rawSnapshot.campaignId!==intent.campaignId||rawSnapshot.custodyRevision!==intent.custodyRevision
 ||rawSnapshot.revision!==intent.progressionRevision||rawSnapshot.requestId!==intent.requestId
 ||!obj(rawSnapshot.authorizedIntent)||canonical(parseTestIntent(rawSnapshot.authorizedIntent))!==canonical(intent)
 ||!obj(rawSnapshot.sheet))return fail("test_snapshot_mismatch");
 const captured=JSON.parse(canonical(rawSnapshot)) as Obj;
 const snapshotDigest=await digest(captured),sheet=captured.sheet as Obj;
 const potentialRows=unique(list(sheet.potentials,8),"key");
 if(potentialRows.size!==Object.keys(POTENTIAL_LABELS).length)return fail("test_state_requires_review");
 const recoveryTargets:PotentialKey[]=[];
 for(const [key,p] of potentialRows){
  if(!own(POTENTIAL_LABELS,key))return fail("test_state_requires_review");
  if(tracks(p).resistance>0)recoveryTargets.push(key as PotentialKey);
 }
 const p=potentialRows.get(intent.potentialKey);
 if(!p)return fail("test_state_requires_review");
 const {score,stress,resistance}=tracks(p);
 const skills=unique(list(p.skills,128),"name");
 const skill=skills.get(intent.skillName);
 if(!skill||typeof skill.summary!=="string"||typeof skill.proficient!=="boolean")return fail("test_skill_not_admitted");
 const domains=unique(list(sheet.domains,128),"id"),knacks=unique(list(sheet.knacks,256),"id");
 const domainId=intent.selectedDomains[0],domain=domainId===undefined?undefined:domains.get(domainId);
 if(domainId!==undefined&&(!domain||domain.proficient!==true))return fail("test_domain_not_admitted");
 const selectedKnacks=intent.selectedKnacks.map(id=>{
  const k=knacks.get(id);
  if(!k||!text(k.name)|| (k.linkedSkills!==undefined&&(!Array.isArray(k.linkedSkills)||!k.linkedSkills.every(x=>text(x))||(k.linkedSkills.length>0&&!k.linkedSkills.includes(intent.skillName)))))return fail("test_knack_not_admitted");
  return {id,name:k.name};
 });
 const die=p.volatilityDieMax;
 if(typeof die!=="number"||![4,6,8,10,12].includes(die)|| (p.charged!==undefined&&typeof p.charged!=="boolean"))return fail("test_state_requires_review");
 const dV=die as VolatilityDieType;
 const perks:TestState["perks"]={};
 if(p.resolverPerks!==undefined&&!obj(p.resolverPerks))return fail("test_state_requires_review");
 for(const [face,raw] of Object.entries(p.resolverPerks??{})){
  const n=Number(face);
  if(String(n)!==face||!int(n,2,Math.min(score,die))||!obj(raw)||typeof raw.id!=="string"||!own(BASE_PERKS,raw.id)||own(raw,"resolve"))return fail("test_perk_not_admitted");
  const definition=BASE_PERKS[raw.id as PerkId];
  if((definition.id==="charge")!==(n===die))return fail("test_perk_not_admitted");
  // Do not make a decision after seeing the dice. Any potentially nondeterministic
  // or manual-choice perk on the selected potential prevents admission.
  if(definition.timing==="manual-choice"||resolvePerk({dieType:dV,keptFace:n,jinxThreshold:Math.min(stress,die-1),stress,resistances:resistance,charged:p.charged===true,potentialKey:intent.potentialKey},definition).reroll)return fail("test_perk_resolution_requires_coordination");
  perks[n]=definition;
 }
 const charged=perks[die]?.id==="charge";
 if(charged!==(p.charged===true)|| (charged&&Array.from({length:die-2},(_,i)=>i+2).some(face=>!perks[face])))return fail("test_charge_requires_review");
 const state:TestState={potentialKey:intent.potentialKey,potentialValue:score,skill:{name:intent.skillName,summary:skill.summary,proficient:skill.proficient},stress,resistances:resistance,domain:domainId?{id:domainId,proficient:true}:undefined,knacks:selectedKnacks,riskinessLevel:intent.riskiness,rollMode:intent.mode,extraVolatility:intent.extraVolatility,perks,charged,dV};
 const plan=getVolatilityPlan(buildVolatilityPoolState(state));
 if(!int(plan.diceCount,0,80))return fail("test_plan_requires_review");
 return {intent,actorId:actor,state,plan,snapshotDigest,recoveryTargets};
}
// Unbiased rejection sampling. A source failure or exhaustion is not replaced by Math.random.
export function secureDieFace(sides:number,entropy:(word:Uint32Array<ArrayBuffer>)=>void=word=>{crypto.getRandomValues(word)}):number{
 if(!int(sides,2,20))return fail("test_invalid_die");
 const limit=Math.floor(0x100000000/sides)*sides;
 const word=new Uint32Array(1);
 for(let n=0;n<128;n++){
  entropy(word);
  if(word[0]!<limit)return word[0]!%sides+1;
 }
 return fail("test_entropy_exhausted");
}
type PersistableResult=Omit<TestResult,"activatedPerk">&{activatedPerk?:Omit<NonNullable<TestResult["activatedPerk"]>,"resolve">};
function jsonResult(result:TestResult):PersistableResult{
 // Core results include the canonical perk's executable resolve function and undefined
 // optional fields; the evidence records the serializable projection only.
 return JSON.parse(JSON.stringify(result)) as PersistableResult;
}
export type TestEvidence={version:string;intent:TestIntent;actorId:string;snapshotDigest:string;observed:ObservedRoll;result:PersistableResult;requirements:{falloutDecision:boolean;recoveryTargets:PotentialKey[];chargeExplosion:boolean;beatAward:number;explosionStringAward:number};evidenceDigest:string};
async function assemble(p:Prepared,observed:ObservedRoll):Promise<TestEvidence>{
 if(!obj(observed)||Object.keys(observed).length!==2||!int(observed.d20Face,1,20)||!Array.isArray(observed.volatilityFaces)
 ||observed.volatilityFaces.length!==p.plan.diceCount||!Array.from(observed.volatilityFaces).every(face=>int(face,1,p.state.dV)))return fail("test_observed_faces_invalid");
 const result=resolveObservedSunderRoll(p.state,observed);
 const body={version:TEST_KERNEL_VERSION,intent:p.intent,actorId:p.actorId,snapshotDigest:p.snapshotDigest,observed:{d20Face:observed.d20Face,volatilityFaces:[...observed.volatilityFaces]},result:jsonResult(result),
 requirements:{falloutDecision:result.falloutTriggered,recoveryTargets:result.naturalCrit?[...p.recoveryTargets]:[],chargeExplosion:result.exploded,beatAward:result.beatsAwarded,explosionStringAward:result.exploded?1:0}};
 return {...body,evidenceDigest:await digest(body)};
}
/** Internal use only. Returns an uncommitted candidate; never release the result to a player. */
export async function resolveTestCandidate(snapshot:unknown,intent:unknown,actor:string,entropy?:(word:Uint32Array<ArrayBuffer>)=>void):Promise<TestEvidence>{
 const p=await prepare(snapshot,intent,actor);
 const observed={d20Face:secureDieFace(20,entropy),volatilityFaces:Array.from({length:p.plan.diceCount},()=>secureDieFace(p.state.dV,entropy))};
 return assemble(p,observed);
}
/** Deterministic reproduction, NOT authentication or proof of dice origin. */
export async function reproduceTestEvidence(snapshot:unknown,intent:unknown,actor:string,evidence:unknown):Promise<TestEvidence>{
 if(!obj(evidence)||!obj(evidence.observed))return fail("test_evidence_invalid");
 const p=await prepare(snapshot,intent,actor);
 const reconstructed=await assemble(p,evidence.observed as ObservedRoll);
 if(canonical(evidence)!==canonical(reconstructed))return fail("test_evidence_mismatch");
 return reconstructed;
}

// A future transaction coordinator MUST persist this seed with the exact authorized
// snapshot before resolving and must prohibit replacing it on retry. Never expose it
// to an ordinary player, browser or public receipt. This is not that coordinator.
export function createTestReservationSeed():Uint8Array{
 return crypto.getRandomValues(new Uint8Array(32));
}
/** Deterministic recovery of an uncommitted candidate from a private durable reservation.
 * The reservation store must authenticate scope and enforce uniqueness and currentness.
 */
export async function resolveReservedTestCandidate(snapshot:unknown,intent:unknown,actor:string,privateSeed:Uint8Array):Promise<TestEvidence>{
 if(!(privateSeed instanceof Uint8Array)||privateSeed.byteLength!==32)return fail("test_reservation_seed_invalid");
 // Copy seed before the first await; callers cannot mutate it during resolution.
 const seed=new Uint8Array(privateSeed);
 const p=await prepare(snapshot,intent,actor);
 const key=await crypto.subtle.importKey("raw",seed,{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 let counter=0;
 async function face(sides:number):Promise<number>{
  const limit=Math.floor(0x100000000/sides)*sides;
  for(let attempts=0;attempts<128;attempts++){
   const message=new TextEncoder().encode(canonical({purpose:"sunder-test-reservation-die",version:TEST_KERNEL_VERSION,snapshotDigest:p.snapshotDigest,counter:counter++,sides}));
   const bytes=await crypto.subtle.sign("HMAC",key,message);
   const word=new DataView(bytes).getUint32(0,false);
   if(word<limit)return word%sides+1;
  }
  return fail("test_entropy_exhausted");
 }
 const d20Face=await face(20),volatilityFaces:number[]=[];
 for(let i=0;i<p.plan.diceCount;i++)volatilityFaces.push(await face(p.state.dV));
 return assemble(p,{d20Face,volatilityFaces});
}
