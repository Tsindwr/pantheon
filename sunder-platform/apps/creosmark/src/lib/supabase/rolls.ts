import { supabase } from "./client";
import { createRollSnapshotReconciler } from "./roll-snapshot-reconciler.ts";
import type { TestResult } from "../rolling/types";
import type { RollBroadcastMode, RollFeedItem } from "../../types/roll-feed";

type RollEventRow = {
    id: string;
    campaign_id: string;
    character_sheet_id: string;
    author_user_id: string;
    character_name: string;
    skill_test_label: string;
    visibility: RollBroadcastMode;
    base_d20: number;
    volatility_results: number[] | null;
    final_success_level: string;
    roll_json: unknown;
    created_at: string;
};

function mapRollEvent(row: RollEventRow): RollFeedItem {
    return {
        id: row.id,
        campaignId: row.campaign_id,
        characterSheetId: row.character_sheet_id,
        authorUserId: row.author_user_id,
        characterName: row.character_name,
        skillTestLabel: row.skill_test_label,
        visibility: row.visibility,
        baseD20: row.base_d20,
        volatilityResults: Array.isArray(row.volatility_results)
            ? row.volatility_results
            : [],
        finalSuccessLevel: row.final_success_level,
        createdAt: row.created_at,
        rollJson: row.roll_json,
    };
}

async function requireUserId(): Promise<string> {
    const {
        data: { user },
        error,
    } = await supabase.auth.getUser();

    if (error) throw error;
    if (!user) throw new Error("You must be signed in.");

    return user.id;
}

export async function publishRollEvent(input: {
    campaignId: string;
    characterSheetId: string;
    characterName: string;
    skillTestLabel: string;
    mode: RollBroadcastMode;
    result: TestResult;
}): Promise<void> {
    const authorUserId = await requireUserId();

    const { error } = await supabase.from("roll_events").insert({
        campaign_id: input.campaignId,
        character_sheet_id: input.characterSheetId,
        author_user_id: authorUserId,
        character_name: input.characterName,
        skill_test_label: input.skillTestLabel,
        visibility: input.mode,
        base_d20: input.result.d20Result.result,
        volatility_results: input.result.volatilityResults,
        final_success_level: input.result.finalSuccessLevel,
        roll_json: input.result,
    });

    if (error) throw error;
}

export async function listCampaignRollEvents(
    campaignId: string,
    limit = 100,
): Promise<RollFeedItem[]> {
    const { data, error } = await supabase
        .from("roll_events")
        .select("*")
        .eq("campaign_id", campaignId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(limit);

    if (error) throw error;

    return ((data ?? []) as RollEventRow[]).reverse().map(mapRollEvent);
}

type RollListener = () => void;
type RollChannelEntry = {
    channel: ReturnType<typeof supabase.channel>;
    listeners: Set<RollListener>;
    closing?: Promise<unknown>;
};
const privateRollChannels = new Map<string, RollChannelEntry>();

function listenForRollInvalidation(topic: string, listener: RollListener) {
    let disposed=false;
    let bound: RollChannelEntry | undefined;
    function attach() {
        if(disposed) return;
        let entry=privateRollChannels.get(topic);
        // The SDK reuses channels by topic. Wait for removal before rejoining.
        if(entry?.closing) {
            void entry.closing.then(attach);
            return;
        }
        if(!entry) {
            const listeners=new Set<RollListener>();
            const notify=()=>{ for(const callback of listeners) callback(); };
            const channel=supabase.channel(topic,{config:{private:true}})
                .on("broadcast",{event:"refresh"},notify);
            entry={channel,listeners};
            privateRollChannels.set(topic,entry);
            bound=entry;
            listeners.add(listener);
            channel.subscribe(status=>{
                if(status==="SUBSCRIBED") notify();
            });
        } else {
            bound=entry;
            entry.listeners.add(listener);
        }
    }
    attach();
    return ()=>{
        disposed=true;
        const entry=bound;
        if(!entry) return;
        entry.listeners.delete(listener);
        if(!entry.listeners.size && !entry.closing && privateRollChannels.get(topic)===entry) {
            // Do not invoke Supabase operations within its auth-state callback.
            entry.closing=Promise.resolve().then(()=>supabase.removeChannel(entry.channel))
                .catch(()=>undefined)
                .finally(()=>{
                    if(privateRollChannels.get(topic)===entry) privateRollChannels.delete(topic);
                });
        }
    };
}

export function subscribeToCampaignRollEvents(
    campaignId: string,
    onSnapshot: (items: RollFeedItem[]) => void,
    onError: (error: unknown) => void,
): () => void {
    let stopped=false, identityEpoch=0, userId: string | null=null;
    let unsubscribe: (()=>void) | undefined;
    let bindTimer: ReturnType<typeof setTimeout> | undefined;
    const reconciler=createRollSnapshotReconciler({
        read:()=>listCampaignRollEvents(campaignId,100),
        onSnapshot,onError,
    });
    function bind(nextUserId: string | null) {
        if(stopped) return;
        if(nextUserId===userId && unsubscribe) {
            if(bindTimer!==undefined) clearTimeout(bindTimer);
            bindTimer=setTimeout(()=>{if(!stopped && userId===nextUserId) void reconciler.refresh();},0);
            return;
        }
        identityEpoch++;
        reconciler.invalidateIdentity();
        unsubscribe?.();
        unsubscribe=undefined;
        userId=nextUserId;
        if(bindTimer!==undefined) clearTimeout(bindTimer);
        if(!userId) return;
        const epoch=identityEpoch;
        // Leave the auth callback before invoking Supabase operations.
        bindTimer=setTimeout(()=>{
            if(stopped || epoch!==identityEpoch || !userId) return;
            unsubscribe=listenForRollInvalidation(`cm-roll:v1:${campaignId}:${userId}`,()=>void reconciler.refresh());
            void reconciler.refresh();
        },0);
    }
    // Auth events provide the session identity; RLS, not this identity, authorizes queries.
    const {data:{subscription}}=supabase.auth.onAuthStateChange((_event,session)=>{
        bind(session?.user.id??null);
    });
    // Periodic reconciliation clears revoked history, catches deletes and missed broadcasts.
    // Only run while a campaign history consumer is mounted.
    const timer=setInterval(()=>{if(userId) void reconciler.refresh();},15000);
    return ()=>{
        stopped=true;
        identityEpoch++;
        if(bindTimer!==undefined) clearTimeout(bindTimer);
        clearInterval(timer);
        subscription.unsubscribe();
        unsubscribe?.();
        reconciler.stop();
    };
}
