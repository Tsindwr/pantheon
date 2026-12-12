-- ARK-PTN-04: serialize current claim membership with the existing custody transition.
-- Preserve existing role, signature, grants, revision and ownership semantics.
BEGIN;
CREATE OR REPLACE FUNCTION custody_private.custody_claim_character(
    p_campaign_id uuid,
    p_character_sheet_id uuid,
    p_expected_revision bigint
)
    RETURNS bigint
    LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
v_actor uuid := auth.uid();
    v_campaign_owner uuid;
    v_owner uuid;
    v_custodian uuid;
    v_revision bigint;
BEGIN
    IF v_actor IS NULL THEN
        RAISE EXCEPTION 'custody_authentication_required'
            USING ERRCODE = '42501';
END IF;

    IF p_campaign_id IS NULL
       OR p_character_sheet_id IS NULL
       OR p_expected_revision IS NULL
       OR p_expected_revision < 0 THEN
        RAISE EXCEPTION 'custody_invalid_claim'
            USING ERRCODE = '22023';
END IF;

SELECT owner_id
INTO v_campaign_owner
FROM public.campaigns
WHERE id = p_campaign_id
    FOR SHARE;

IF NOT FOUND THEN
        RAISE EXCEPTION 'custody_campaign_not_found'
            USING ERRCODE = 'P0002';
END IF;

    IF v_campaign_owner IS DISTINCT FROM v_actor
       AND NOT EXISTS (
           SELECT 1
           FROM public.campaign_members AS m
           WHERE m.campaign_id = p_campaign_id
             AND m.user_id = v_actor
       ) THEN
        RAISE EXCEPTION 'custody_membership_required'
            USING ERRCODE = '42501';
END IF;

SELECT
    s.owner_id,
    s.custodian_gm_user_id,
    s.custody_revision
INTO
    v_owner,
    v_custodian,
    v_revision
FROM public.character_sheets AS s
         JOIN public.campaign_character_sheets AS l
              ON l.character_sheet_id = s.id
WHERE s.id = p_character_sheet_id
  AND l.campaign_id = p_campaign_id
    FOR UPDATE OF s;

IF NOT FOUND THEN
        RAISE EXCEPTION 'custody_unclaimed_character_not_found'
            USING ERRCODE = 'P0002';
END IF;

    -- The early membership check is advisory until the character row is locked.
    -- Recheck current membership and hold its row lock through the mutation.
    -- A concurrent removal either commits before this check (deny) or waits
    -- for this authorized claim to commit. The campaign owner row is already
    -- protected by FOR SHARE above.
    IF v_campaign_owner IS DISTINCT FROM v_actor THEN
        PERFORM 1
        FROM public.campaign_members AS m
        WHERE m.campaign_id = p_campaign_id
          AND m.user_id = v_actor
        FOR SHARE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'custody_membership_required'
                USING ERRCODE = '42501';
        END IF;
    END IF;

    IF v_owner IS NOT NULL OR v_custodian IS NULL THEN
        RAISE EXCEPTION 'custody_character_already_claimed'
            USING ERRCODE = 'P0001';
END IF;

    IF v_revision <> p_expected_revision THEN
        RAISE EXCEPTION 'custody_revision_conflict'
            USING ERRCODE = 'P0001';
END IF;

    IF v_revision = 9223372036854775807 THEN
        RAISE EXCEPTION 'custody_revision_overflow'
            USING ERRCODE = '22003';
END IF;

UPDATE public.character_sheets
SET owner_id = v_actor,
    custodian_gm_user_id = NULL,
    custody_revision = v_revision + 1
WHERE id = p_character_sheet_id;

RETURN v_revision + 1;
END;
$function$;
COMMIT;
