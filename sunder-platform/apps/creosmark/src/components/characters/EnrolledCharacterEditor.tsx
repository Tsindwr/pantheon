import React,{useRef,useState} from "react";
import type {StoredCharacterSheet} from "../../application/library/repositories.ts";
import {supabaseScopedEditor} from "../../infrastructure/library/supabase-scoped-editor.ts";

type EditRequest=Parameters<typeof supabaseScopedEditor.edit>[0];
type Props={record:StoredCharacterSheet;campaignId:string|null;canManage:boolean};
const isCustom=(id:string)=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
/** Transitional enrolled-only surface. Never mount the legacy editor or roll composer here. */
export default function EnrolledCharacterEditor({record,campaignId,canManage}:Props){
 const progression=record.progression;
 const header=record.sheet.header;
 const goals=Array.isArray(record.sheet.goals)?record.sheet.goals:[];
 const [name,setName]=useState(header?.name??"");
 const [playerName,setPlayerName]=useState(header?.playerName??"");
 const [selected,setSelected]=useState("");
 const [title,setTitle]=useState("");
 const [notes,setNotes]=useState("");
 const [state,setState]=useState<"idle"|"saving"|"saved"|"error">("idle");
 const [message,setMessage]=useState("");
 const attempt=useRef<EditRequest|null>(null);
 const busy=useRef(false);
 if(progression?.kind!=="enrolled")return <main style={{padding:"1.5rem"}} role="alert">Character progression metadata requires review. Editing is unavailable.</main>;
 const editableGoals=goals.filter(g=>isCustom(g.id)&&!g.completed&&["minor","major","heroic"].includes(g.tier));
 const selectedGoal=editableGoals.find(g=>g.id===selected);
 const frozen=state!=="idle";
 async function submit(patch?:EditRequest["patch"]){
  if(busy.current||!canManage||progression?.kind!=="enrolled"||state==="saved")return;
  if(!attempt.current){
   if(!patch)return;
   attempt.current={characterId:record.id,campaignId,custodyRevision:progression.custodyRevision,progressionRevision:progression.progressionRevision,requestId:crypto.randomUUID(),patch};
  }
  busy.current=true;setState("saving");setMessage("");
  try{
   const receipt=await supabaseScopedEditor.edit(attempt.current);
   setState("saved");setMessage("Saved. Refresh to load the current character and Goal state. "+(receipt.supersededClaimIds.length?receipt.supersededClaimIds.length+" pending Goal claim(s) superseded.":""));
  }catch{
   setState("error");setMessage("Save could not be confirmed. Retry the same request or refresh to review current state. No automatic overwrite was attempted.");
  }finally{busy.current=false}
 }
 function selectGoal(id:string){
  setSelected(id);const goal=editableGoals.find(g=>g.id===id);setTitle(goal?.title??"");setNotes(goal?.notes??"");
 }
 const profileChanged=name!==header?.name||playerName!==(header?.playerName??"");
 const goalChanged=selectedGoal&&(title!==selectedGoal.title||notes!==(selectedGoal.notes??""));
 return <main style={{maxWidth:"48rem",margin:"auto",padding:"1.5rem",display:"grid",gap:"1rem"}}>
  <h1>{header?.name||"Character"}</h1>
  <p>Authoritative progression editor (limited development scope). Ordinary gameplay, character construction and full editing are unavailable for enrolled characters until cutover is qualified.</p>
  <p>Experience: {progression.balanceBeats} Beats · Revision {progression.progressionRevision}</p>
  {canManage&&header?<form onSubmit={e=>{e.preventDefault();void submit({name,playerName})}} style={{display:"grid",gap:".75rem"}}>
   <h2>Character profile</h2>
   <label>Character name <input value={name} onChange={e=>setName(e.target.value)} maxLength={256} required disabled={frozen}/></label>
   <label>Player name <input value={playerName} onChange={e=>setPlayerName(e.target.value)} maxLength={256} disabled={frozen}/></label>
   <button type="submit" disabled={frozen||!profileChanged||!name.trim()}>Save profile</button>
  </form>:null}
  <section><h2>Goals</h2>{goals.length?<ul>{goals.map(g=><li key={g.id}>{g.title} ({g.tier}){g.completed?" — completed":""}</li>)}</ul>:<p>No Goals.</p>}</section>
  {canManage&&editableGoals.length?<form onSubmit={e=>{e.preventDefault();if(selectedGoal)void submit({goal:{id:selected,title,notes}})}} style={{display:"grid",gap:".75rem"}}>
   <h2>Custom Goal text</h2>
   <p>Changing a definition supersedes its pending claims. Tier, reward and completion are protected.</p>
   <label>Goal <select aria-label="Goal" value={selected} onChange={e=>selectGoal(e.target.value)} disabled={frozen}><option value="">Choose a Goal</option>{editableGoals.map(g=><option key={g.id} value={g.id}>{g.title}</option>)}</select></label>
   {selectedGoal?<><label>Title <input value={title} onChange={e=>setTitle(e.target.value)} required maxLength={512} disabled={frozen}/></label><label>Notes <textarea value={notes} onChange={e=>setNotes(e.target.value)} maxLength={4096} disabled={frozen}/></label><button type="submit" disabled={frozen||!goalChanged||!title.trim()}>Save Goal text</button></>:null}
  </form>:null}
  {!canManage?<p>Read only: current character management authority is required to edit.</p>:null}
  {state==="saving"?<p role="status">Saving…</p>:null}
  {message?<p role={state==="error"?"alert":"status"}>{message}</p>:null}
  {state==="error"?<button type="button" onClick={()=>void submit()}>Retry same request</button>:null}
  <button type="button" disabled={state==="saving"} onClick={()=>window.location.reload()}>Refresh character</button>
 </main>;
}
