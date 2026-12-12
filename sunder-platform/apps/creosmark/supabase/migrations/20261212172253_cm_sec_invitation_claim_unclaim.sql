-- CM-SEC-B04: atomic verified invitation claim and owner initiated unclaim.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- No browser issuance, listing, or mutation authority is introduced.
-- Provisioning of verified invitations remains an independently authorized concern.
CREATE TABLE custody_private.campaign_claim_invitations (
    id uuid PRIMARY KEY,
    campaign_id uuid NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
    recipient_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz,
    consumed_at timestamptz,
    claim_request_id uuid,
    claimed_character_id uuid,
    expected_revision bigint,
    result_revision bigint,
    CONSTRAINT claim_invitation_receipt_complete CHECK (
        (consumed_at IS NULL AND claim_request_id IS NULL AND claimed_character_id IS NULL
            AND expected_revision IS NULL AND result_revision IS NULL)
        OR (consumed_at IS NOT NULL AND claim_request_id IS NOT NULL AND claimed_character_id IS NOT NULL
            AND expected_revision IS NOT NULL AND expected_revision >= 0
            AND result_revision IS NOT NULL AND result_revision > expected_revision)
    ),
    UNIQUE (recipient_user_id, claim_request_id)
);
ALTER TABLE custody_private.campaign_claim_invitations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE custody_private.campaign_claim_invitations FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX campaign_claim_invitations_campaign_idx ON custody_private.campaign_claim_invitations(campaign_id);

CREATE FUNCTION custody_private.claim_character_with_invitation(
    p_campaign_id uuid,p_character_sheet_id uuid,p_expected_revision bigint,
    p_invitation_id uuid,p_request_id uuid
)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $function$
DECLARE
    v_actor uuid:=auth.uid();
    v_inv custody_private.campaign_claim_invitations%ROWTYPE;
    v_result bigint;
BEGIN
    IF v_actor IS NULL THEN RAISE EXCEPTION 'custody_authentication_required' USING ERRCODE='42501'; END IF;
    IF p_campaign_id IS NULL OR p_character_sheet_id IS NULL OR p_expected_revision IS NULL
       OR p_expected_revision<0 OR p_invitation_id IS NULL OR p_request_id IS NULL THEN
        RAISE EXCEPTION 'custody_invalid_invitation_claim' USING ERRCODE='22023';
    END IF;
    -- Membership activation uses the same exclusive campaign fence as departure.
    PERFORM 1 FROM public.campaigns WHERE id=p_campaign_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'custody_invitation_not_authorized' USING ERRCODE='42501'; END IF;
    SELECT * INTO v_inv FROM custody_private.campaign_claim_invitations
    WHERE id=p_invitation_id AND campaign_id=p_campaign_id AND recipient_user_id=v_actor
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'custody_invitation_not_authorized' USING ERRCODE='42501'; END IF;

    -- A receipt acknowledges a historical operation, never recreates current authority.
    IF v_inv.consumed_at IS NOT NULL THEN
        IF v_inv.claim_request_id=p_request_id AND v_inv.claimed_character_id=p_character_sheet_id
            AND v_inv.expected_revision=p_expected_revision THEN
            RETURN v_inv.result_revision;
        END IF;
        RAISE EXCEPTION 'custody_invitation_already_consumed' USING ERRCODE='P0001';
    END IF;
    IF v_inv.revoked_at IS NOT NULL OR v_inv.expires_at<=clock_timestamp() THEN
        RAISE EXCEPTION 'custody_invitation_not_authorized' USING ERRCODE='42501';
    END IF;
    IF EXISTS (SELECT 1 FROM custody_private.campaign_claim_invitations
        WHERE recipient_user_id=v_actor AND claim_request_id=p_request_id) THEN
        RAISE EXCEPTION 'custody_invitation_request_conflict' USING ERRCODE='23505';
    END IF;
    -- Never promote or overwrite an existing GM/member role.
    INSERT INTO public.campaign_members(campaign_id,user_id,role)
    VALUES(p_campaign_id,v_actor,'player') ON CONFLICT ON CONSTRAINT campaign_members_pkey DO NOTHING;
    -- Reuse the authoritative claim function, including revision and owner checks.
    v_result:=custody_private.custody_claim_character(p_campaign_id,p_character_sheet_id,p_expected_revision);
    UPDATE custody_private.campaign_claim_invitations
    SET consumed_at=clock_timestamp(),claim_request_id=p_request_id,claimed_character_id=p_character_sheet_id,
        expected_revision=p_expected_revision,result_revision=v_result
    WHERE id=p_invitation_id;
    RETURN v_result;
END;
$function$;
CREATE FUNCTION public.claim_character_with_invitation(
    p_campaign_id uuid,p_character_sheet_id uuid,p_expected_revision bigint,
    p_invitation_id uuid,p_request_id uuid
)
RETURNS bigint LANGUAGE sql SECURITY INVOKER SET search_path=''
AS $function$
    SELECT custody_private.claim_character_with_invitation(p_campaign_id,p_character_sheet_id,p_expected_revision,p_invitation_id,p_request_id);
$function$;
REVOKE ALL ON FUNCTION custody_private.claim_character_with_invitation(uuid,uuid,bigint,uuid,uuid) FROM PUBLIC,anon,service_role;
REVOKE ALL ON FUNCTION public.claim_character_with_invitation(uuid,uuid,bigint,uuid,uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION custody_private.claim_character_with_invitation(uuid,uuid,bigint,uuid,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_character_with_invitation(uuid,uuid,bigint,uuid,uuid) TO authenticated;

-- Returning a character to campaign custody is not a GM ownership transfer.
-- Use the current campaign owner as the recorded custodian; retain creator provenance.
CREATE FUNCTION custody_private.custody_unclaim_character(
    p_campaign_id uuid,p_character_sheet_id uuid,p_expected_revision bigint
)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $function$
DECLARE v_actor uuid:=auth.uid(); v_campaign_owner uuid; v_owner uuid; v_creator uuid; v_revision bigint;
BEGIN
    IF v_actor IS NULL THEN RAISE EXCEPTION 'custody_authentication_required' USING ERRCODE='42501'; END IF;
    IF p_campaign_id IS NULL OR p_character_sheet_id IS NULL OR p_expected_revision IS NULL OR p_expected_revision<0 THEN
        RAISE EXCEPTION 'custody_invalid_unclaim' USING ERRCODE='22023';
    END IF;
    SELECT owner_id INTO v_campaign_owner FROM public.campaigns WHERE id=p_campaign_id FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'custody_campaign_not_found' USING ERRCODE='P0002'; END IF;
    SELECT s.owner_id,s.created_by_user_id,s.custody_revision INTO v_owner,v_creator,v_revision
    FROM public.character_sheets s JOIN public.campaign_character_sheets l ON l.character_sheet_id=s.id
    WHERE s.id=p_character_sheet_id AND l.campaign_id=p_campaign_id FOR UPDATE OF s;
    IF NOT FOUND THEN RAISE EXCEPTION 'custody_shared_character_not_found' USING ERRCODE='P0002'; END IF;
    IF v_owner IS DISTINCT FROM v_actor THEN RAISE EXCEPTION 'custody_owner_required' USING ERRCODE='42501'; END IF;
    IF v_campaign_owner IS DISTINCT FROM v_actor THEN
        PERFORM 1 FROM public.campaign_members WHERE campaign_id=p_campaign_id AND user_id=v_actor FOR SHARE;
        IF NOT FOUND THEN RAISE EXCEPTION 'custody_membership_required' USING ERRCODE='42501'; END IF;
    END IF;
    IF v_revision<>p_expected_revision THEN RAISE EXCEPTION 'custody_revision_conflict' USING ERRCODE='P0001'; END IF;
    IF v_creator IS NULL THEN RAISE EXCEPTION 'custody_creator_provenance_required' USING ERRCODE='P0001'; END IF;
    IF v_revision=9223372036854775807 THEN RAISE EXCEPTION 'custody_revision_overflow' USING ERRCODE='22003'; END IF;
    UPDATE public.character_sheets SET owner_id=NULL,custodian_gm_user_id=v_campaign_owner,custody_revision=v_revision+1
    WHERE id=p_character_sheet_id;
    RETURN v_revision+1;
END;
$function$;
CREATE FUNCTION public.custody_unclaim_character(p_campaign_id uuid,p_character_sheet_id uuid,p_expected_revision bigint)
RETURNS bigint LANGUAGE sql SECURITY INVOKER SET search_path=''
AS $function$
    SELECT custody_private.custody_unclaim_character(p_campaign_id,p_character_sheet_id,p_expected_revision);
$function$;
REVOKE ALL ON FUNCTION custody_private.custody_unclaim_character(uuid,uuid,bigint) FROM PUBLIC,anon,service_role;
REVOKE ALL ON FUNCTION public.custody_unclaim_character(uuid,uuid,bigint) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION custody_private.custody_unclaim_character(uuid,uuid,bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.custody_unclaim_character(uuid,uuid,bigint) TO authenticated;
COMMIT;
