// Preserve legacy shape when canonical columns are absent or both null.
// Partial/malformed canonical state must never enter the legacy editor.
export type StoredProgression =
 | {kind:"enrolled";custodyRevision:number;progressionRevision:number;balanceBeats:number}
 | {kind:"invalid"};
function parse(value:unknown):number|null{
 const n=typeof value==="number"?value:typeof value==="string"&&/^\d+$/.test(value)?Number(value):NaN;
 return Number.isSafeInteger(n)&&n>=0?n:null;
}
export function readStoredProgression(row:{custody_revision?:unknown;progression_revision?:unknown;experience_beats?:unknown}):StoredProgression|undefined{
 if(row.progression_revision==null&&row.experience_beats==null)return undefined;
 const custodyRevision=parse(row.custody_revision),progressionRevision=parse(row.progression_revision),balanceBeats=parse(row.experience_beats);
 if(custodyRevision===null||progressionRevision===null||balanceBeats===null)return {kind:"invalid"};
 return {kind:"enrolled",custodyRevision,progressionRevision,balanceBeats};
}
