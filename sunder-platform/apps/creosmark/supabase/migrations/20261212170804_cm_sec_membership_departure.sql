-- CM-SEC-B02/B03. PO-CM-02: member departure preserves claimed ownership.
-- Existing historical migrations remain immutable.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Do not silently repair previously inconsistent production data.
DO $preflight$
BEGIN
    IF EXISTS (
        SELECT 1 FROM public.character_sheets s
        JOIN public.campaign_character_sheets l ON l.character_sheet_id=s.id
        JOIN public.campaigns c ON c.id=l.campaign_id
        WHERE s.owner_id IS NOT NULL AND s.owner_id<>c.owner_id
          AND NOT EXISTS (SELECT 1 FROM public.campaign_members m
              WHERE m.campaign_id=c.id AND m.user_id=s.owner_id)
    ) THEN
        RAISE EXCEPTION 'custody_existing_departures_require_reconciliation';
    END IF;
END;
$preflight$;

-- Admin/FK deletion paths must not bypass reconciliation.
-- Campaign deletion already reconciles custody; account deletion preserves existing FK behavior.
CREATE FUNCTION custody_private.reconcile_departed_member()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE v_sheet record;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.campaigns c WHERE c.id=OLD.campaign_id)
       OR EXISTS (SELECT 1 FROM public.campaigns c WHERE c.id=OLD.campaign_id AND c.owner_id=OLD.user_id)
       OR NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id=OLD.user_id) THEN
        RETURN OLD;
    END IF;
    -- A stale repeatable-read snapshot cannot reconcile a concurrent claim safely.
    IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'custody_departure_requires_read_committed' USING ERRCODE='25000';
    END IF;
    FOR v_sheet IN
        SELECT s.id,s.custody_revision FROM public.character_sheets s
        JOIN public.campaign_character_sheets l ON l.character_sheet_id=s.id
        WHERE l.campaign_id=OLD.campaign_id AND s.owner_id=OLD.user_id
        ORDER BY s.id FOR UPDATE OF s
    LOOP
        DELETE FROM public.campaign_character_sheets
        WHERE campaign_id=OLD.campaign_id AND character_sheet_id=v_sheet.id;
        IF FOUND THEN
            IF v_sheet.custody_revision=9223372036854775807 THEN
                RAISE EXCEPTION 'custody_revision_overflow' USING ERRCODE='22003';
            END IF;
            UPDATE public.character_sheets SET custody_revision=v_sheet.custody_revision+1
            WHERE id=v_sheet.id;
        END IF;
    END LOOP;
    RETURN OLD;
END;
$function$;
REVOKE ALL ON FUNCTION custody_private.reconcile_departed_member() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER custody_reconcile_member_departure AFTER DELETE ON public.campaign_members
FOR EACH ROW EXECUTE FUNCTION custody_private.reconcile_departed_member();

-- TRUNCATE does not fire row deletion triggers; reject this unsupported bypass.
CREATE FUNCTION custody_private.reject_membership_truncate()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $function$
BEGIN
    RAISE EXCEPTION 'custody_membership_truncate_forbidden' USING ERRCODE='42501';
END;
$function$;
REVOKE ALL ON FUNCTION custody_private.reject_membership_truncate() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER custody_reject_membership_truncate BEFORE TRUNCATE ON public.campaign_members
FOR EACH STATEMENT EXECUTE FUNCTION custody_private.reject_membership_truncate();

-- Membership identity is immutable; a transfer must use deletion and insertion.
CREATE FUNCTION custody_private.guard_membership_identity()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $function$
BEGIN
    IF OLD.campaign_id IS DISTINCT FROM NEW.campaign_id OR OLD.user_id IS DISTINCT FROM NEW.user_id THEN
        RAISE EXCEPTION 'custody_membership_identity_immutable' USING ERRCODE='42501';
    END IF;
    RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION custody_private.guard_membership_identity() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER custody_guard_membership_identity BEFORE UPDATE OF campaign_id,user_id ON public.campaign_members
FOR EACH ROW EXECUTE FUNCTION custody_private.guard_membership_identity();

-- Canonical owner-authorized departure. Campaign fence precedes member and character mutation.
CREATE FUNCTION custody_private.remove_campaign_member(p_campaign_id uuid,p_user_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE v_actor uuid:=auth.uid(); v_owner uuid;
BEGIN
    IF v_actor IS NULL THEN RAISE EXCEPTION 'custody_authentication_required' USING ERRCODE='42501'; END IF;
    IF p_campaign_id IS NULL OR p_user_id IS NULL THEN
        RAISE EXCEPTION 'custody_invalid_membership_departure' USING ERRCODE='22023';
    END IF;
    SELECT owner_id INTO v_owner FROM public.campaigns WHERE id=p_campaign_id FOR UPDATE;
    IF NOT FOUND OR v_owner IS DISTINCT FROM v_actor THEN
        RAISE EXCEPTION 'custody_campaign_owner_required' USING ERRCODE='42501';
    END IF;
    DELETE FROM public.campaign_members WHERE campaign_id=p_campaign_id AND user_id=p_user_id;
    RETURN FOUND;
END;
$function$;
CREATE FUNCTION public.remove_campaign_member(p_campaign_id uuid,p_user_id uuid)
RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $function$
    SELECT custody_private.remove_campaign_member(p_campaign_id,p_user_id);
$function$;
REVOKE ALL ON FUNCTION custody_private.remove_campaign_member(uuid,uuid) FROM PUBLIC,anon,service_role;
REVOKE ALL ON FUNCTION public.remove_campaign_member(uuid,uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION custody_private.remove_campaign_member(uuid,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.remove_campaign_member(uuid,uuid) TO authenticated;
REVOKE DELETE, TRUNCATE ON public.campaign_members FROM PUBLIC,anon,authenticated;
DROP POLICY "campaign owner can delete campaign_members" ON public.campaign_members;

-- Revised custody functions follow; preserve signatures, grants, and existing error contracts.

CREATE OR REPLACE FUNCTION custody_private.custody_assign_character(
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
    v_owner uuid;
    v_revision bigint;
    v_existing_campaign uuid;
BEGIN
    IF v_actor IS NULL THEN
        RAISE EXCEPTION 'custody_authentication_required'
            USING ERRCODE = '42501';
END IF;

    IF p_campaign_id IS NULL
       OR p_character_sheet_id IS NULL
       OR p_expected_revision IS NULL
       OR p_expected_revision < 0 THEN
        RAISE EXCEPTION 'custody_invalid_assignment'
            USING ERRCODE = '22023';
END IF;

    -- Campaign deletion and canonical member removal take the exclusive fence.
    PERFORM 1 FROM public.campaigns WHERE id=p_campaign_id FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'custody_campaign_not_found' USING ERRCODE='P0002';
    END IF;
SELECT
    s.owner_id,
    s.custody_revision
INTO
    v_owner,
    v_revision
FROM public.character_sheets AS s
WHERE s.id = p_character_sheet_id
    FOR UPDATE OF s;

IF NOT FOUND THEN
        RAISE EXCEPTION 'custody_character_not_found'
            USING ERRCODE = 'P0002';
END IF;

    IF v_owner IS NULL THEN
        RAISE EXCEPTION 'custody_unclaimed_cannot_assign'
            USING ERRCODE = '42501';
END IF;

    IF v_owner IS DISTINCT FROM v_actor THEN
        RAISE EXCEPTION 'custody_owner_required'
            USING ERRCODE = '42501';
END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.campaigns AS c
        WHERE c.id = p_campaign_id
          AND c.owner_id = v_actor
    )
    THEN
        PERFORM 1 FROM public.campaign_members AS m
        WHERE m.campaign_id=p_campaign_id AND m.user_id=v_actor FOR SHARE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'custody_membership_required' USING ERRCODE='42501';
        END IF;
    END IF;

SELECT l.campaign_id
INTO v_existing_campaign
FROM public.campaign_character_sheets AS l
WHERE l.character_sheet_id = p_character_sheet_id;

IF v_existing_campaign = p_campaign_id THEN
        RETURN v_revision;
END IF;

    IF v_existing_campaign IS NOT NULL THEN
        RAISE EXCEPTION 'custody_already_assigned'
            USING ERRCODE = '23505';
END IF;

    IF v_revision <> p_expected_revision THEN
        RAISE EXCEPTION 'custody_revision_conflict'
            USING ERRCODE = 'P0001';
END IF;

    IF v_revision = 9223372036854775807 THEN
        RAISE EXCEPTION 'custody_revision_overflow'
            USING ERRCODE = '22003';
END IF;

INSERT INTO public.campaign_character_sheets (
    campaign_id,
    character_sheet_id
)
VALUES (
           p_campaign_id,
           p_character_sheet_id
       );

UPDATE public.character_sheets
SET custody_revision = v_revision + 1
WHERE id = p_character_sheet_id;

RETURN v_revision + 1;
END;
$function$;

CREATE OR REPLACE FUNCTION custody_private.custody_detach_character(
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
    v_owner uuid;
    v_revision bigint;
    v_existing_campaign uuid;
BEGIN
    IF v_actor IS NULL THEN
        RAISE EXCEPTION 'custody_authentication_required'
            USING ERRCODE = '42501';
END IF;

    IF p_campaign_id IS NULL
       OR p_character_sheet_id IS NULL
       OR p_expected_revision IS NULL
       OR p_expected_revision < 0 THEN
        RAISE EXCEPTION 'custody_invalid_detachment'
            USING ERRCODE = '22023';
END IF;

    -- Campaign deletion and canonical member removal take the exclusive fence.
    PERFORM 1 FROM public.campaigns WHERE id=p_campaign_id FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'custody_campaign_not_found' USING ERRCODE='P0002';
    END IF;
SELECT s.owner_id, s.custody_revision
INTO v_owner, v_revision
FROM public.character_sheets AS s
WHERE s.id = p_character_sheet_id
    FOR UPDATE OF s;

IF NOT FOUND THEN
        RAISE EXCEPTION 'custody_character_not_found'
            USING ERRCODE = 'P0002';
END IF;

    IF v_owner IS NULL THEN
        RAISE EXCEPTION 'custody_unclaimed_cannot_detach' USING ERRCODE='42501';
    END IF;

    IF v_actor IS DISTINCT FROM v_owner
       AND NOT EXISTS (
           SELECT 1
           FROM public.campaigns AS c
           WHERE c.id = p_campaign_id
             AND c.owner_id = v_actor
       )
       THEN
        PERFORM 1 FROM public.campaign_members AS m
        WHERE m.campaign_id=p_campaign_id AND m.user_id=v_actor AND m.role='gm' FOR SHARE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'custody_detachment_not_authorized' USING ERRCODE='42501';
        END IF;
    END IF;

SELECT l.campaign_id
INTO v_existing_campaign
FROM public.campaign_character_sheets AS l
WHERE l.character_sheet_id = p_character_sheet_id;

-- Already detached: do not increment the revision.
IF v_existing_campaign IS NULL THEN
        RETURN v_revision;
END IF;

    IF v_existing_campaign <> p_campaign_id THEN
        RAISE EXCEPTION 'custody_wrong_campaign'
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

DELETE FROM public.campaign_character_sheets
WHERE campaign_id = p_campaign_id
  AND character_sheet_id = p_character_sheet_id;

UPDATE public.character_sheets
SET custody_revision = v_revision + 1
WHERE id = p_character_sheet_id;

RETURN v_revision + 1;
END;
$function$;

CREATE OR REPLACE FUNCTION custody_private.custody_create_unclaimed_character(
    p_campaign_id uuid,
    p_name text,
    p_archetype text,
    p_origin text,
    p_player_name text,
    p_level integer,
    p_ability_ids uuid[],
    p_sheet_json jsonb
)
    RETURNS uuid
    LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
v_actor uuid := auth.uid();
    v_campaign_owner uuid;
    v_character_id uuid;
BEGIN
    IF v_actor IS NULL THEN
        RAISE EXCEPTION 'custody_authentication_required'
            USING ERRCODE = '42501';
END IF;

    IF p_campaign_id IS NULL
       OR p_name IS NULL
       OR btrim(p_name) = ''
       OR length(p_name) > 160
       OR p_level IS NULL
       OR p_level < 0
       OR p_sheet_json IS NULL
       OR jsonb_typeof(p_sheet_json) <> 'object'
       OR pg_column_size(p_sheet_json) > 1048576 THEN
        RAISE EXCEPTION 'custody_invalid_character'
            USING ERRCODE = '22023';
END IF;

    -- Prevent concurrent campaign deletion during creation.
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
       THEN
        PERFORM 1 FROM public.campaign_members AS m
        WHERE m.campaign_id=p_campaign_id AND m.user_id=v_actor AND m.role='gm' FOR SHARE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'custody_gm_required' USING ERRCODE='42501';
        END IF;
    END IF;

INSERT INTO public.character_sheets (
    owner_id,
    name,
    archetype,
    origin,
    player_name,
    level,
    ability_ids,
    sheet_json,
    created_by_user_id,
    custodian_gm_user_id,
    custody_revision
)
VALUES (
           NULL,
           btrim(p_name),
           COALESCE(p_archetype, ''),
           COALESCE(p_origin, ''),
           COALESCE(p_player_name, ''),
           p_level,
           COALESCE(p_ability_ids, ARRAY[]::uuid[]),
           p_sheet_json,
           v_actor,
           v_actor,
           0
       )
    RETURNING id INTO v_character_id;

INSERT INTO public.campaign_character_sheets (
    campaign_id,
    character_sheet_id
)
VALUES (
           p_campaign_id,
           v_character_id
       );

RETURN v_character_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.custody_detach_character(
    p_campaign_id uuid,p_character_sheet_id uuid,p_expected_revision bigint
)
RETURNS bigint LANGUAGE sql SECURITY INVOKER SET search_path=''
AS $function$
SELECT custody_private.custody_detach_character(p_campaign_id,p_character_sheet_id,p_expected_revision);
$function$;
COMMIT;
