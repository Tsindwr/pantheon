import type {supabase} from "./client.ts";
export type EditorScope={characterId:string;campaignId:string|null;custodyRevision:number;progressionRevision:number};
export type CharacterFieldPatch={name?:string;playerName?:string}|{goal:{id:string;title?:string;notes?:string}};
export type EditorRequest=EditorScope&{requestId:string;patch:CharacterFieldPatch};
export type EditorReceipt={characterId:string;requestId:string;revision:number;balanceBeats:number;deltaBeats:0;storyPointDelta:0;goalId:string|null;goalVersion:number|null;supersededClaimIds:string[]};
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const safe=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const text=(v:unknown,max:number,required=false):v is string=>typeof v==="string"&&Array.from(v).length<=max&&(!required||v.trim().length>0);
export function validateEditorPatch(patch:unknown):patch is CharacterFieldPatch{
 if(!obj(patch)||Object.keys(patch).length===0)return false;
 if("goal" in patch){
  const g=patch.goal;
  return Object.keys(patch).length===1&&obj(g)&&Object.keys(g).every(k=>["id","title","notes"].includes(k))&&uuid(g.id)
   &&("title" in g||"notes" in g)&&(!("title" in g)||text(g.title,512,true))&&(!("notes" in g)||text(g.notes,4096));
 }
 return Object.keys(patch).every(k=>k==="name"||k==="playerName")&&(!("name" in patch)||text(patch.name,256,true))&&(!("playerName" in patch)||text(patch.playerName,256));
}
export function createScopedEditorOperations(client:Pick<typeof supabase,"rpc">){
 return {async edit(input:EditorRequest):Promise<EditorReceipt>{
  if(!uuid(input.characterId)||!uuid(input.requestId)||(input.campaignId!==null&&!uuid(input.campaignId))||!safe(input.custodyRevision)
  ||!safe(input.progressionRevision)||input.progressionRevision===Number.MAX_SAFE_INTEGER||!validateEditorPatch(input.patch))throw new Error("Invalid scoped editor request.");
  const {data,error}=await client.rpc("edit_enrolled_character",{p_character:input.characterId,p_campaign:input.campaignId,p_custody:input.custodyRevision,p_revision:input.progressionRevision,p_request:input.requestId,p_patch:input.patch});
  if(error)throw error;
  if(!obj(data)||data.characterId!==input.characterId||data.requestId!==input.requestId||data.revision!==input.progressionRevision+1
  ||!safe(data.balanceBeats)||data.deltaBeats!==0||data.storyPointDelta!==0||!Array.isArray(data.supersededClaimIds)||!data.supersededClaimIds.every(uuid))throw new Error("Invalid scoped editor receipt.");
  if("goal" in input.patch){
   if(data.goalId!==input.patch.goal.id||!safe(data.goalVersion)||data.goalVersion<2)throw new Error("Invalid Goal edit receipt.");
  }else if(data.goalId!==null||data.goalVersion!==null||data.supersededClaimIds.length!==0)throw new Error("Invalid profile edit receipt.");
  return data as EditorReceipt;
 }};
}
