import {quoteGoalClaimSubmission,quoteTestBeatAward,beatsToExperience} from "@sunderttrpg/experience-market";
import type {supabase} from "./client.ts";

type Scope={characterId:string;campaignId:string|null;custodyRevision:number};
type Mutation=Scope&{progressionRevision:number;requestId:string};
export type GoalClaimRequest=Mutation&{goalId:string;action:"submit"|"approve"|"deny";claimId?:string};
export type TestAwardRequest=Mutation&{testId:string};
type BaseReceipt={characterId:string;requestId:string;revision:number;balanceBeats:number;deltaBeats:number;storyPointDelta:0};
export type GoalClaimReceipt=BaseReceipt&{claimId:string;goalId:string;action:GoalClaimRequest["action"];status:"pending"|"approved"|"denied";tier:"minor"|"major"|"heroic";goalVersion?:number;supersededClaimIds:string[]};
export type TestAwardReceipt=BaseReceipt&{testId:string;resolverVersion:string};
export type CurrentGoalClaim={claimId:string;goalId:string;tier:"minor"|"major"|"heroic";status:"pending"|"approved"|"denied"|"superseded";submittedBy:string;submittedAt:string;decidedBy:string|null;decidedAt:string|null;supersededBy:string|null;goalVersion?:number;supersededByEdit?:boolean};
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const safe=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const goalId=(v:unknown):v is string=>typeof v==="string"&&v.length>0&&v.length<=256;
const tier=(v:unknown):v is GoalClaimReceipt["tier"]=>v==="minor"||v==="major"||v==="heroic";
const nullableUuid=(v:unknown)=>v===null||uuid(v);
const date=(v:unknown):v is string=>typeof v==="string"&&Number.isFinite(Date.parse(v));
function scopeParams(input:Scope){
 if(!uuid(input.characterId)||!nullableUuid(input.campaignId)||!safe(input.custodyRevision))throw new Error("Invalid award scope.");
 return {p_character:input.characterId,p_campaign:input.campaignId,p_custody:input.custodyRevision};
}
function mutationParams(input:Mutation){
 if(!uuid(input.requestId)||!safe(input.progressionRevision)||input.progressionRevision===Number.MAX_SAFE_INTEGER)throw new Error("Invalid award request.");
 return {...scopeParams(input),p_revision:input.progressionRevision,p_request:input.requestId};
}
function checkedReceipt(value:unknown,input:Mutation):Record<string,unknown>{
 if(!obj(value)||value.characterId!==input.characterId||value.requestId!==input.requestId||value.revision!==input.progressionRevision+1
 ||!safe(value.balanceBeats)||!safe(value.deltaBeats)||value.deltaBeats>value.balanceBeats||value.storyPointDelta!==0)throw new Error("Invalid award receipt.");
 return value;
}
/** An exact retry may return historical state; always refresh the current sheet and claim list. */
export function createAwardOperations(client:Pick<typeof supabase,"rpc">){
 return {
  async transactGoal(input:GoalClaimRequest):Promise<GoalClaimReceipt>{
   if(!goalId(input.goalId)||!["submit","approve","deny"].includes(input.action)
   ||(input.action==="submit"?input.claimId!==undefined:!uuid(input.claimId)))throw new Error("Invalid Goal claim request.");
   const {data,error}=await client.rpc("transact_goal_claim",{...mutationParams(input),p_goal:input.goalId,p_action:input.action,p_claim:input.claimId??null});
   if(error)throw error;
   const r=checkedReceipt(data,input);
   const status=input.action==="submit"?"pending":input.action==="approve"?"approved":"denied";
   if(r.claimId!==(input.claimId??input.requestId)||r.goalId!==input.goalId||r.action!==input.action||r.status!==status
    ||!tier(r.tier)||(r.goalVersion!==undefined&&(!safe(r.goalVersion)||r.goalVersion<1))||!Array.isArray(r.supersededClaimIds)||!r.supersededClaimIds.every(uuid))throw new Error("Invalid Goal receipt.");
   const expected=quoteGoalClaimSubmission({goal:{characterId:input.characterId,id:input.goalId,version:1,tier:r.tier},history:[]}).rewardBeats;
   if(r.deltaBeats!==(input.action==="approve"?expected:0))throw new Error("Invalid Goal receipt reward.");
   return r as GoalClaimReceipt;
  },
  async listCurrentGoals(input:Scope):Promise<CurrentGoalClaim[]>{
   const {data,error}=await client.rpc("list_current_goal_claims",scopeParams(input));
   if(error)throw error;
   if(!Array.isArray(data)||!data.every(r=>obj(r)&&uuid(r.claimId)&&goalId(r.goalId)&&tier(r.tier)
    &&["pending","approved","denied","superseded"].includes(String(r.status))&&uuid(r.submittedBy)&&date(r.submittedAt)
    &&nullableUuid(r.decidedBy)&&(r.decidedAt===null||date(r.decidedAt))&&nullableUuid(r.supersededBy)&&(r.goalVersion===undefined||(safe(r.goalVersion)&&r.goalVersion>=1))&&(r.supersededByEdit===undefined||typeof r.supersededByEdit==="boolean"))
    ||new Set(data.map(r=>r.claimId)).size!==data.length)throw new Error("Invalid Goal claim list.");
   return data as CurrentGoalClaim[];
  },
  async consumeVerifiedTest(input:TestAwardRequest):Promise<TestAwardReceipt>{
   if(!uuid(input.testId))throw new Error("Invalid Test identity.");
   const {data,error}=await client.rpc("consume_verified_test_award",{...mutationParams(input),p_test:input.testId});
   if(error)throw error;
   const r=checkedReceipt(data,input);
   // Only the server evidence may choose the outcome. The receipt allows zero or the canonical Beat.
   const balance=beatsToExperience(0)!;
   const permitted=quoteTestBeatAward({characterId:input.characterId,testId:input.testId,finalSuccessLevel:"mixed",previouslyAwardedTestIds:[],balance}).awardBeats;
   if(r.testId!==input.testId||(r.deltaBeats!==0&&r.deltaBeats!==permitted)||typeof r.resolverVersion!=="string"||!r.resolverVersion)throw new Error("Invalid Test award receipt.");
   return r as TestAwardReceipt;
  },
 };
}
