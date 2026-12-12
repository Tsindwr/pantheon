import { assessStandardAbility, canonicalJson, AbilityDocumentSchema } from "@sunderttrpg/abilities";
import { beatsToExperience, quoteAbilityPurchase, quoteAbilityRemoval, resolveModifierData } from "@sunderttrpg/experience-market";

type JsonObject = Record<string, unknown>;
const obj=(v:unknown): v is JsonObject => !!v && typeof v==="object" && !Array.isArray(v);
const safe=(v:unknown):v is number => typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
const uuid=(v:unknown):v is string => typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
function requireReview():never { throw new Error("Progression catalog or character requires review."); }
export type SettlementRequest = {
 characterId:string; campaignId:string|null; custodyRevision:number; progressionRevision:number;
 requestId:string; abilityId:string; operation:"purchase"|"removal"|"grant"; refundPolicy?:"refund"|"forgo";
};
type NormalizedRequest=Required<SettlementRequest>;
export function parseSettlementRequest(raw:unknown):NormalizedRequest {
 if(!obj(raw)||Object.keys(raw).some(k=>!["characterId","campaignId","custodyRevision","progressionRevision","requestId","abilityId","operation","refundPolicy"].includes(k))
 ||!uuid(raw.characterId)||!uuid(raw.abilityId)||!uuid(raw.requestId)
 ||(raw.campaignId!==null&&!uuid(raw.campaignId))||!safe(raw.custodyRevision)||!safe(raw.progressionRevision)
 ||raw.progressionRevision===Number.MAX_SAFE_INTEGER||(raw.operation!=="purchase"&&raw.operation!=="removal"&&raw.operation!=="grant")
 ||(raw.refundPolicy!==undefined&&raw.refundPolicy!=="refund"&&raw.refundPolicy!=="forgo")
 ||(raw.operation!=="removal"&&raw.refundPolicy==="forgo")) throw new Error("Invalid settlement request.");
 return {characterId:raw.characterId,campaignId:raw.campaignId,custodyRevision:raw.custodyRevision,
 progressionRevision:raw.progressionRevision,requestId:raw.requestId,abilityId:raw.abilityId,
 operation:raw.operation,refundPolicy:raw.refundPolicy??"refund"};
}
async function verifiedCatalogRecord(raw:unknown){
 if(!obj(raw)||!uuid(raw.id)||!safe(raw.revision)||raw.revision<1||raw.status!=="published"
 ||raw.publishedRevision!==raw.revision||!obj(raw.publication))return requireReview();
 const publication=raw.publication;
 if(publication.revision!==raw.revision||!obj(publication.assessment)
 ||publication.assessment.eligible!==true||publication.assessment.valid!==true)return requireReview();
 const parsed=AbilityDocumentSchema.safeParse(raw.document);
 if(!parsed.success)return requireReview();
 const document=parsed.data;
 if((document.abilityId!==undefined&&document.abilityId!==raw.id)||document.title!==raw.title
 ||document.abilityKind!==raw.abilityKind||canonicalJson(document.card)!==canonicalJson(raw.card))return requireReview();
 const assessment=await assessStandardAbility(raw.document);
 if(!assessment.eligible||!assessment.canonicalComputed||!assessment.contentDigest
 ||assessment.rulesetVersion!==publication.ruleset||assessment.contentDigest!==publication.digest
 ||publication.assessment.contentDigest!==assessment.contentDigest
 ||canonicalJson(publication.assessment.canonicalComputed)!==canonicalJson(assessment.canonicalComputed))return requireReview();
 const paid=assessment.canonicalComputed.paid;
 if(!safe(paid.enhancements))return requireReview();
 const prerequisites:string[]=[];
 for(const n of document.graph.nodes){
  if(n.type!=="marketModifier")continue;
  const cost=resolveModifierData(n.data).cost;
  // Negative or conditional capacity is not inferable from a net price.
  if(!safe(cost.enhancements))return requireReview();
  const isPrerequisite=n.data.optionPoolId==="caveatType"&&n.data.selectedOptionId==="prerequisite";
  if(isPrerequisite){
   const values=n.data.selectionValues;
   if(!values||!uuid(values.prerequisiteAbilityId)||values.prerequisiteOriginId
     ||values.prerequisiteArchetypeId||values.prerequisiteArchetype)return requireReview();
   prerequisites.push(values.prerequisiteAbilityId);
  }else if(paid.enhancements>0&&(n.data.family==="caveat"||n.data.family==="consequence"))return requireReview();
 }
 return {id:raw.id,paid,counted:paid.enhancements,prerequisites};
}
/** Only call with the trusted database's exact locked snapshot, never a browser payload. */
export async function evaluateSettlement(snapshot:unknown,request:NormalizedRequest,actor:string):Promise<number>{
 if(!obj(snapshot)||snapshot.characterId!==request.characterId||snapshot.actorId!==actor
 ||snapshot.requestId!==request.requestId||snapshot.campaignId!==request.campaignId
 ||snapshot.operation!==request.operation||snapshot.refundPolicy!==request.refundPolicy
 ||snapshot.abilityId!==request.abilityId||snapshot.custodyRevision!==request.custodyRevision
 ||snapshot.revision!==request.progressionRevision||!safe(snapshot.balanceBeats)||!safe(snapshot.level)
 ||!obj(snapshot.sheet)||!Array.isArray(snapshot.assigned)||!Array.isArray(snapshot.catalog)
 ||!Array.isArray(snapshot.acquisitions))return requireReview();
 const assigned=new Set(snapshot.assigned);
 if(assigned.size!==snapshot.assigned.length||!snapshot.assigned.every(uuid)
 ||snapshot.catalog.length>101||snapshot.acquisitions.length!==assigned.size)return requireReview();
 const catalog=new Map<string,Awaited<ReturnType<typeof verifiedCatalogRecord>>>();
 for(const row of snapshot.catalog){
  const record=await verifiedCatalogRecord(row);
  if(catalog.has(record.id))return requireReview();
  catalog.set(record.id,record);
 }
 const target=catalog.get(request.abilityId);
 if(!target||catalog.size!==new Set([...assigned,request.abilityId]).size
 ||[...assigned].some(id=>!catalog.has(id)))return requireReview();
 // The exact snapshot is reviewed at enrollment; do not infer bonus upgrades.
 // Base limits are safe but may deny otherwise eligible upgraded characters.
 const sheet=snapshot.sheet;
 if(obj(sheet.header)&&sheet.header.level!==undefined&&sheet.header.level!==snapshot.level)return requireReview();
 const {abilityIds:_ids,...otherSheet}=sheet;
 // A reference elsewhere may identify a mandatory grant or origin feature.
 if(JSON.stringify(otherSheet).toLowerCase().includes(request.abilityId.toLowerCase()))return requireReview();
 const balance=beatsToExperience(snapshot.balanceBeats);
 if(!balance)return requireReview();
 const active=new Set<string>(),visited=new Set<string>();
 function verifyPrerequisites(id:string):void{
  if(active.has(id))return requireReview();
  if(visited.has(id))return;
  const row=catalog.get(id);
  if(!row)return requireReview();
  active.add(id);
  for(const prerequisite of row.prerequisites){
   if(!assigned.has(prerequisite))return requireReview();
   verifyPrerequisites(prerequisite);
  }
  active.delete(id);visited.add(id);
 }
 for(const id of assigned)verifyPrerequisites(id);
 if(request.operation==="purchase"||request.operation==="grant"){
  if(assigned.has(request.abilityId))return requireReview();
  verifyPrerequisites(request.abilityId);
  const otherCount=[...assigned].reduce((sum,id)=>sum+catalog.get(id)!.counted,0);
  const quote=quoteAbilityPurchase({balance,paidCost:request.operation==="grant"?{strings:0,beats:0,enhancements:0}:target.paid,choiceStatus:"eligible",
   capacity:{characterLevel:snapshot.level,abilityCountedEnhancements:target.counted,
    otherAbilitiesCountedEnhancements:otherCount,verifiedPerAbilityBonus:0,verifiedTotalBonus:0}});
  if(quote.status!=="ready"||quote.priceBeats===null)throw new Error("Ability purchase is not eligible: "+quote.issues.join(","));
  return quote.priceBeats;
 }
 if(!assigned.has(request.abilityId)||[...assigned].some(id=>id!==request.abilityId&&catalog.get(id)!.prerequisites.includes(request.abilityId)))return requireReview();
 const record=snapshot.acquisitions.find(r=>obj(r)&&r.ability_id===request.abilityId);
 if(!obj(record)||record.method!=="purchase"||!safe(record.paid_beats))return requireReview();
 const quote=quoteAbilityRemoval({abilityId:request.abilityId,assigned:true,balance,
 record:{abilityId:request.abilityId,method:"purchase",paidBeats:record.paid_beats},refundPolicy:request.refundPolicy});
 if(quote.status!=="ready"||quote.refundableBeats===null)return requireReview();
 return quote.refundableBeats;
}
export type SettlementService = {
 verifyUser:(bearer:string)=>Promise<string|null>;
 invoke:(params:JsonObject)=>Promise<unknown>;
};
/** Server only. The caller supplies an Auth token and intent, never actor, price or assessment. */
export async function settleAbilityFromIntent(service:SettlementService,bearer:string,raw:unknown){
 const request=parseSettlementRequest(raw);
 const actor=await service.verifyUser(bearer);
 if(!uuid(actor))throw new Error("Authenticated user required.");
 const params={p_actor:actor,p_character:request.characterId,p_campaign:request.campaignId,p_custody:request.custodyRevision,
 p_revision:request.progressionRevision,p_request:request.requestId,p_ability:request.abilityId,p_operation:request.operation,p_refund:request.refundPolicy};
 function receipt(response:unknown){
  if(!obj(response)||!obj(response.receipt))throw new Error("Invalid settlement response.");
  const r=response.receipt;
  if(r.characterId!==request.characterId||r.requestId!==request.requestId||r.abilityId!==request.abilityId
  ||r.operation!==request.operation||r.revision!==request.progressionRevision+1||r.refundPolicy!==request.refundPolicy
  ||!safe(r.balanceBeats)||!safe(r.paidBeats)||(request.operation==="grant"&&r.paidBeats!==0)||r.storyPointDelta!==0
  ||r.deltaBeats!==(request.operation==="purchase"?-r.paidBeats:request.refundPolicy==="forgo"?0:r.paidBeats))
  throw new Error("Invalid settlement receipt.");
  return r;
 }
 const prepared=await service.invoke(params);
 if(obj(prepared)&&prepared.receipt!==undefined)return receipt(prepared);
 if(!obj(prepared)||!obj(prepared.snapshot))throw new Error("Invalid settlement snapshot.");
 const price=await evaluateSettlement(prepared.snapshot,request,actor);
 const result=receipt(await service.invoke({...params,p_snapshot:prepared.snapshot,p_price:price}));
 if(result.paidBeats!==price)throw new Error("Settlement receipt price mismatch.");
 return result;
}
