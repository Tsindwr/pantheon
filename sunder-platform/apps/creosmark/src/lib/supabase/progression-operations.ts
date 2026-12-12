import { experienceToBeats } from "@sunderttrpg/experience-market";
import type { supabase } from "./client.ts";

export type ExperienceDenomination = "beats" | "strings" | "milestones" | "zeniths";
export type ExperienceAdjustmentRequest = {
    characterId: string;
    campaignId: string | null;
    custodyRevision: number;
    progressionRevision: number;
    requestId: string;
    denomination: ExperienceDenomination;
    amount: number;
};
export type ExperienceAdjustmentReceipt = {
    characterId: string;
    requestId: string;
    revision: number;
    balanceBeats: number;
    deltaBeats: number;
    storyPointDelta: number;
};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const integer=(value:unknown):value is number => typeof value==="number" && Number.isSafeInteger(value);
const nonnegative=(value:unknown):value is number => integer(value)&&value>=0;
const denominations=["beats","strings","milestones","zeniths"] as const;

/** Receipt is historical, not a substitute for refreshing the current character. */
export function createProgressionOperations(client: Pick<typeof supabase,"rpc">) {
    return {
        async adjustExperience(input:ExperienceAdjustmentRequest):Promise<ExperienceAdjustmentReceipt>{
            if(!uuid.test(input.characterId)||!uuid.test(input.requestId)
                ||(input.campaignId!==null&&!uuid.test(input.campaignId))
                ||!nonnegative(input.custodyRevision)||!nonnegative(input.progressionRevision)
                ||input.progressionRevision===Number.MAX_SAFE_INTEGER
                ||!denominations.includes(input.denomination)||!integer(input.amount)||input.amount===0)
                throw new Error("Invalid Experience adjustment request.");
            const absolute=experienceToBeats({
                beats:0,strings:0,milestones:0,zeniths:0,
                [input.denomination]:Math.abs(input.amount),
            });
            if(absolute===null) throw new Error("Invalid Experience adjustment amount.");
            const {data,error}=await client.rpc("adjust_character_experience",{
                p_character:input.characterId,p_campaign:input.campaignId,
                p_custody:input.custodyRevision,p_revision:input.progressionRevision,
                p_request:input.requestId,p_denomination:input.denomination,p_amount:input.amount,
            });
            if(error) throw error;
            if(!data||typeof data!=="object"||Array.isArray(data)) throw new Error("Invalid Experience receipt.");
            const r=data as Record<string,unknown>;
            if(r.characterId!==input.characterId||r.requestId!==input.requestId
                ||r.revision!==input.progressionRevision+1||!nonnegative(r.balanceBeats)
                ||r.deltaBeats!==absolute*Math.sign(input.amount)||!integer(r.storyPointDelta)
                ||(input.campaignId===null||input.amount<0||input.denomination==="beats")&&r.storyPointDelta!==0
                ||(typeof r.storyPointDelta==="number"&&r.storyPointDelta>Math.max(0,input.amount)))
                throw new Error("Invalid Experience receipt.");
            return r as ExperienceAdjustmentReceipt;
        },
    };
}
