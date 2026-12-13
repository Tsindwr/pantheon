import type { CharacterSheetState } from "../../types/sheet.ts";
import type { CampaignRecord, CharacterSheetSummary } from "../../types/library.ts";
import type { CampaignAssignment, RollFeedItem } from "../../types/roll-feed.ts";
import type { TestResult } from "../../lib/rolling/types.ts";
import type {
  CampaignGmTools,
  CampaignLoomPatch,
  CampaignLoomState,
} from "../../lib/campaign-loom.ts";

import type {StoredProgression} from "../character-sheet/stored-progression.ts";
export type StoredCharacterSheet = {
  id: string;
  sheet: CharacterSheetState;
  progression?: StoredProgression;
};

export type CreatedCampaign = {
  id: string;
  name: string;
  joinCode?: string;
};

export type LibraryCampaignRepository = {
  createBlankSheet(): CharacterSheetState;
  listMyCharacterSheets(): Promise<CharacterSheetSummary[]>;
  getMyCharacterSheet(id: string): Promise<StoredCharacterSheet | null>;
  getViewableCharacterSheet(id: string): Promise<StoredCharacterSheet | null>;
  createCharacterSheet(sheet: CharacterSheetState): Promise<StoredCharacterSheet>;
  createUnclaimedCharacterForCampaign(campaignId: string, sheet: CharacterSheetState): Promise<string>;
  claimUnclaimedCharacter(campaignId: string, characterSheetId: string, expectedRevision: number): Promise<void>;
  updateCharacterSheet(id: string, sheet: CharacterSheetState): Promise<void>;
  deleteCharacterSheet(id: string): Promise<void>;
  listMyCampaigns(): Promise<CampaignRecord[]>;
  createCampaignWithMembership(input: {
    name: string;
    gmName?: string;
    pitch?: string;
  }): Promise<CreatedCampaign>;
  joinCampaignByCode(joinCode: string): Promise<{ id: string; name: string }>;
  removeCampaignMember(campaignId: string, userId: string): Promise<boolean>;
  claimCharacterWithInvitation(campaignId: string, characterId: string, expectedRevision: number, invitationId: string, requestId: string): Promise<number>;
  unclaimCharacter(campaignId: string, characterId: string, expectedRevision: number): Promise<number>;
  getCampaignForCharacter(characterSheetId: string): Promise<CampaignAssignment | null>;
  getCampaignRoster(campaignId: string): Promise<CampaignRecord | null>;
  addCharacterToCampaign(campaignId: string, characterSheetId: string): Promise<void>;
  removeCharacterFromCampaign(campaignId: string, characterSheetId: string): Promise<void>;
  getCampaignLoom(campaignId: string): Promise<CampaignLoomState>;
  updateCampaignLoom(campaignId: string, patch: CampaignLoomPatch): Promise<CampaignLoomState>;
  subscribeToCampaignLoom(campaignId: string, onChange: () => void): () => void;
  getCampaignGmTools(campaignId: string): Promise<CampaignGmTools>;
  updateCampaignGmTools(campaignId: string, tools: CampaignGmTools): Promise<CampaignGmTools>;
  subscribeToCampaignGmTools(campaignId: string, onChange: () => void): () => void;
  publishRollEvent(input: {
    campaignId: string;
    characterSheetId: string;
    characterName: string;
    skillTestLabel: string;
    mode: "self" | "gm" | "everyone";
    result: TestResult;
  }): Promise<void>;
  listCampaignRollEvents(campaignId: string, limit?: number): Promise<RollFeedItem[]>;
  subscribeToCampaignRollEvents(
    campaignId: string,
    onSnapshot: (items: RollFeedItem[]) => void,
    onError: (error: unknown) => void,
  ): () => void;
};
