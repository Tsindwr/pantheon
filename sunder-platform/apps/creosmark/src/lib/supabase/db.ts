import { supabase } from "./client";
import type { CharacterSheetState } from "../../types/sheet";
import type {
    CampaignRecord,
    CampaignSummary,
    CampaignViewerRole,
    CharacterSheetSummary,
} from "../../types/library";
import {
    UUID_PATTERN,
    hydrateCharacterSheetRow,
} from "./character-sheet-normalization.ts";
import {
    buildCharacterMutation
} from "./character-sheet-mutation.ts";
import { createCharacterSheetQueries } from "./character-sheet-queries.ts";
import { createCharacterSheetWrites } from "./character-sheet-writes.ts";
import { createCampaignQueries } from "./campaign-queries.ts";
import { createCampaignWrites } from "./campaign-writes.ts";
import { createCampaignLoomOperations } from "./campaign-loom-operations.ts";
import { createCampaignGmToolsOperations } from "./campaign-gm-tools-operations.ts";
import type { CampaignRow } from "./campaign-rows.ts";
import { requireUserId } from "./authenticated-user.ts";
import type {
    CampaignGmTools,
    CampaignLoomPatch,
    CampaignLoomState,
} from "../campaign-loom";
import { assessCampaignLink } from "./campaign-link-decision.ts";
import { toCharacterSummary } from "./character-sheet-summary.ts";
import type { CharacterSheetRow } from "./character-sheet-summary.ts";

export type {
    CharacterSheetRow,
    ArchetypeData,
} from "./character-sheet-summary.ts";

export type {
    CampaignRow,
    CampaignCharacterSheetRow,
} from "./campaign-rows.ts";

export type {
    CampaignLoomRow,
} from "./campaign-loom-operations.ts";

export type {
    CampaignGmToolsRow
} from "./campaign-gm-tools-operations.ts";

const characterSheetQueries = createCharacterSheetQueries({
    client: supabase,
    requireUserId,
    hydrateCharacterSheetRow,
    toCharacterSummary,
});

const campaignQueries = createCampaignQueries({
    client: supabase,
    requireUserId,
    toCharacterSummary,
});

const campaignWrites = createCampaignWrites({
    client: supabase,
    requireUserId,
});

const characterSheetWrites = createCharacterSheetWrites({
    client: supabase,
    requireUserId,
    buildCharacterMutation,
    hydrateCharacterSheetRow,
});

const campaignLoomOperations = createCampaignLoomOperations({
    client: supabase,
});

const campaignGmToolsOperations = createCampaignGmToolsOperations({
    client: supabase,
});

/* -----------------------------
   Character sheets
----------------------------- */

export async function listMyCharacterSheets(): Promise<CharacterSheetSummary[]> {
    return characterSheetQueries.listMyCharacterSheets();
}

export async function getMyCharacterSheet(id: string): Promise<CharacterSheetRow | null> {
    return characterSheetQueries.getMyCharacterSheet(id);
}

export async function getViewableCharacterSheet(id: string): Promise<CharacterSheetRow | null> {
    return characterSheetQueries.getViewableCharacterSheet(id);
}

export async function createCharacterSheet(
    sheet: CharacterSheetState,
): Promise<CharacterSheetRow> {
    return characterSheetWrites.createCharacterSheet(sheet);
}

export async function updateCharacterSheet(
    id: string,
    sheet: CharacterSheetState,
): Promise<CharacterSheetRow> {
    return characterSheetWrites.updateCharacterSheet(id, sheet);
}

export async function deleteCharacterSheet(id: string): Promise<void> {
    await characterSheetWrites.deleteCharacterSheet(id);
}

export async function createUnclaimedCharacterForCampaign(campaignId: string, sheet: CharacterSheetState)
    : Promise<string> {
    await requireUserId();

    const mutation = buildCharacterMutation(sheet);

    const { data, error } = await supabase.rpc(
        "custody_create_unclaimed_character",
        {
            p_campaign_id: campaignId,
            p_name: mutation.name,
            p_archetype: mutation.archetype,
            p_origin: mutation.origin,
            p_player_name: mutation.player_name,
            p_level: mutation.level,
            p_ability_ids: mutation.ability_ids,
            p_sheet_json: mutation.sheet_json,
        },
    );

    if (error) throw error;

    if (typeof data !== "string" || !UUID_PATTERN.test(data)) {
        throw new Error("The database did not return a valid character identifier.");
    }

    return data;
}

export async function claimUnclaimedCharacter(campaignId: string, characterSheetId: string, expectedRevision: number)
    : Promise<void> {
    await requireUserId();

    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
        throw new Error("The character custody revision is invalid.");
    }

    const { error } = await supabase.rpc(
        "custody_claim_character",
        {
            p_campaign_id: campaignId,
            p_character_sheet_id: characterSheetId,
            p_expected_revision: expectedRevision,
        },
    );

    if (!error) return;

    if (error.code === "P0001" && error.message.includes("custody_revision_conflict")) {
        throw new Error("This character changed while you were claiming it. Refresh and try again.");
    }

    if (error.code === "P0001" && error.message.includes("custody_character_already_claimed")) {
        throw new Error("This character has already been claimed.");
    }

    throw error;
}

/* -----------------------------
   Campaigns
----------------------------- */

export async function listMyCampaigns(): Promise<CampaignRecord[]> {
    return campaignQueries.listMyCampaigns();
}

export async function createCampaign(input: {
    name: string;
    gmName?: string;
    pitch?: string;
}): Promise<CampaignSummary> {
    return campaignWrites.createCampaign(input);
}

export async function updateCampaign(
    id: string,
    patch: {
        name?: string;
        gmName?: string;
        pitch?: string;
    },
): Promise<void> {
    return campaignWrites.updateCampaign(id, patch);
}

export async function deleteCampaign(id: string): Promise<void> {
    return campaignWrites.deleteCampaign(id);
}

async function listVisibleCampaignIdsForCharacter(characterSheetId: string): Promise<unknown[]> {
    const { data, error } = await supabase
        .from("campaign_character_sheets")
        .select("campaign_id")
        .eq("character_sheet_id", characterSheetId)
        .limit(2);

    if (error) throw error;

    return (
        (data ?? []) as Array<{ campaign_id: unknown }>
    ).map((row) => row.campaign_id);
}

async function readCustodyRevision(characterSheetId: string): Promise<number> {
    await requireUserId();

    const { data, error } = await supabase
        .from("character_sheets")
        .select("custody_revision")
        .eq("id", characterSheetId)
        .maybeSingle();

    if (error) throw error;

    if (!data) {
        throw new Error("This character is unavailable or cannot be accessed.");
    }

    const rawRevision = (data as { custody_revision: number | string }).custody_revision;

    const revision = Number(rawRevision);

    if (!Number.isSafeInteger(revision) || revision < 0) {
        throw new Error("The character's custody revision could not be verified.");
    }

    return revision;
}

export async function addCharacterToCampaign(
    campaignId: string,
    characterSheetId: string,
): Promise<void> {
    await requireUserId();

    const existingIds = await listVisibleCampaignIdsForCharacter(characterSheetId);

    const initialDecision = assessCampaignLink(campaignId, existingIds);

    if (initialDecision.status === "already-linked") {
        return;
    }

    if (initialDecision.status === "blocked") {
        throw new Error("This character already belongs to another campaign. " +
            "Remove it from that campaign before assigning it here.");
    }

    if (initialDecision.status !== "available") {
        throw new Error("The character's campaign assignment could not be verified.");
    }

    const revision = await readCustodyRevision(characterSheetId);

    const { error } = await supabase.rpc("custody_assign_character",
        {
            p_campaign_id: campaignId,
            p_character_sheet_id: characterSheetId,
            p_expected_revision: revision,
        });

    if (!error) return;

    if (error.code === "23505") {
        // A simultaneous request may have inserted the exact same relationship.
        // Recheck before accepting it.
        const latestIds = await listVisibleCampaignIdsForCharacter(characterSheetId);

        const latestDecision = assessCampaignLink(campaignId, latestIds);

        if (latestDecision.status === "already-linked") {
            return;
        }

        throw new Error("This character was assigned to another campaign " +
            "while your request was being processed.");
    }

    if (error.code === "P0001" && error.message.includes("custody_revision_conflict")) {
        throw new Error("This character changed while you were assigning it. Refresh and try again.");
    }

    // Never reinterpret unrelated uniqueness errors as success.
    throw error;
}

export async function removeCharacterFromCampaign(
    campaignId: string,
    characterSheetId: string,
): Promise<void> {
    await requireUserId();

    const revision = await readCustodyRevision(characterSheetId);

    const { error } = await supabase.rpc("custody_detach_character",
        {
            p_campaign_id: campaignId,
            p_character_sheet_id: characterSheetId,
            p_expected_revision: revision,
        });

    if (!error) return;

    if (error.code === "P0001" && error.message.includes("custody_revision_conflict")) {
        throw new Error("This character changed while you were removing it. Refresh and try again.");
    }

    throw error;
}

export async function getCampaignLoom(
    campaignId: string,
): Promise<CampaignLoomState> {
    return campaignLoomOperations.getCampaignLoom(campaignId);
}

export async function updateCampaignLoom(
    campaignId: string,
    patch: CampaignLoomPatch,
): Promise<CampaignLoomState> {
    return campaignLoomOperations.updateCampaignLoom(
        campaignId,
        patch,
    );
}

export function subscribeToCampaignLoom(
    campaignId: string,
    onChange: () => void,
): () => void {
    return campaignLoomOperations.subscribeToCampaignLoom(
        campaignId,
        onChange,
    );
}

export async function getCampaignGmTools(
    campaignId: string,
): Promise<CampaignGmTools> {
    return campaignGmToolsOperations.getCampaignGmTools(campaignId);
}

export async function updateCampaignGmTools(
    campaignId: string,
    tools: CampaignGmTools,
): Promise<CampaignGmTools> {
    return campaignGmToolsOperations.updateCampaignGmTools(
        campaignId,
        tools,
    );
}

export function subscribeToCampaignGmTools(
    campaignId: string,
    onChange: () => void,
): () => void {
    return campaignGmToolsOperations.subscribeToCampaignGmTools(
        campaignId,
        onChange,
    );
}

export async function getCampaignForCharacter(
    characterSheetId: string,
): Promise<{ id: string; name: string; role?: "gm" | "player" } | null> {
    const userId = await requireUserId();

    const { data: links, error: linksError } = await supabase
        .from("campaign_character_sheets")
        .select("campaign_id")
        .eq("character_sheet_id", characterSheetId)
        .limit(2);

    if (linksError) throw linksError;
    if (!links || links.length === 0) return null;

    if (links.length > 1) {
        throw new Error("This character has conflicting campaign assignments. " +
            "The database relationship must be reconciled.");;
    }

    const campaignId = links[0].campaign_id as string;

    const { data: campaign, error: campaignError } = await supabase
        .from("campaigns")
        .select("id, name, owner_id")
        .eq("id", campaignId)
        .maybeSingle();

    if (campaignError) throw campaignError;
    if (!campaign) return null;

    const { data: membership, error: membershipError } = await supabase
        .from("campaign_members")
        .select("role")
        .eq("campaign_id", campaignId)
        .eq("user_id", userId)
        .maybeSingle();

    if (membershipError) throw membershipError;

    return {
        id: campaign.id,
        name: campaign.name,
        role:
            campaign.owner_id === userId
                ? "gm"
                : membership?.role ?? undefined,
    };
}

export async function getCampaignRoster(campaignId: string): Promise<CampaignRecord | null> {
    return campaignQueries.getCampaignRoster(campaignId);
}

export {
    createBlankSheet,
} from "../../domain/character-sheet/create-blank-sheet.ts";

export async function createCampaignWithMembership(input: {
    name: string;
    gmName?: string;
    pitch?: string;
}): Promise<CampaignSummary & { joinCode?: string }> {
    const userId = await requireUserId();

    const { data, error } = await supabase
        .from("campaigns")
        .insert({
            owner_id: userId,
            name: input.name,
            gm_name: input.gmName ?? null,
            pitch: input.pitch ?? null,
        })
        .select()
        .single();

    if (error) throw error;

    const campaign = data as CampaignRow;

    const { error: memberError } = await supabase
        .from("campaign_members")
        .insert({
            campaign_id: campaign.id,
            user_id: userId,
            role: "gm",
        });

    if (memberError) throw memberError;

    return {
        id: campaign.id,
        name: campaign.name,
        gmName: campaign.gm_name ?? undefined,
        pitch: campaign.pitch ?? undefined,
        characterIds: [],
        viewerRole: "gm",
        updatedLabel: new Date(campaign.updated_at).toLocaleString(),
        joinCode: campaign.join_code,
    };
}

export async function joinCampaignByCode(joinCode: string): Promise<{
    id: string;
    name: string;
}> {
    const { data, error } = await supabase.rpc("join_campaign_by_code", {
        p_join_code: joinCode.trim().toUpperCase(),
    });

    if (error) throw error;

    const row = Array.isArray(data) ? data[0] : data;
    if (!row) {
        throw new Error("Campaign not found.");
    }

    return {
        id: row.campaign_id,
        name: row.campaign_name,
    };
}

/**
 * Removes membership under the existing campaign owner authority.
 * PostgreSQL reconciles all affected custody in the same transaction.
 * A false result means no membership was removed by this request.
 */
export async function removeCampaignMember(
    campaignId: string,
    userId: string,
): Promise<boolean> {
    const { data, error } = await supabase.rpc("remove_campaign_member", {
        p_campaign_id: campaignId,
        p_user_id: userId,
    });
    if (error) throw error;
    if (typeof data !== "boolean") {
        throw new Error("Invalid membership departure response.");
    }
    return data;
}

/** Historical receipt; caller supplies stable request identity. Never retry with a new ID. */
export async function claimCharacterWithInvitation(
    campaignId: string, characterId: string, expectedRevision: number,
    invitationId: string, requestId: string,
): Promise<number> {
    await requireUserId();
    if (![campaignId, characterId, invitationId, requestId].every(id => UUID_PATTERN.test(id))
        || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
        throw new Error("Invalid invitation claim request.");
    }
    const { data, error } = await supabase.rpc("claim_character_with_invitation", {
        p_campaign_id: campaignId,
        p_character_sheet_id: characterId,
        p_expected_revision: expectedRevision,
        p_invitation_id: invitationId,
        p_request_id: requestId,
    });
    if (error) throw error;
    if (typeof data !== "number" || !Number.isSafeInteger(data) || data !== expectedRevision + 1) {
        throw new Error("Invalid invitation claim receipt.");
    }
    return data;
}

export async function unclaimCharacter(
    campaignId: string, characterId: string, expectedRevision: number,
): Promise<number> {
    await requireUserId();
    if (![campaignId, characterId].every(id => UUID_PATTERN.test(id))
        || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
        throw new Error("Invalid unclaim request.");
    }
    const { data, error } = await supabase.rpc("custody_unclaim_character", {
        p_campaign_id: campaignId,
        p_character_sheet_id: characterId,
        p_expected_revision: expectedRevision,
    });
    if (error) throw error;
    if (typeof data !== "number" || !Number.isSafeInteger(data) || data !== expectedRevision + 1) {
        throw new Error("Invalid unclaim receipt.");
    }
    return data;
}
