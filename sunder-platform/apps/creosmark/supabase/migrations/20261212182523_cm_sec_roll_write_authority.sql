-- CM-SEC-B06: enforce current roll author, membership and attachment before persistence.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE FUNCTION custody_private.guard_roll_event_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $function$
DECLARE v_actor uuid:=auth.uid(); v_owner uuid;
BEGIN
    IF v_actor IS NULL OR NEW.author_user_id IS DISTINCT FROM v_actor THEN
        RAISE EXCEPTION 'roll_author_required' USING ERRCODE='42501';
    END IF;
    IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'roll_read_committed_required' USING ERRCODE='25000';
    END IF;
    -- Match custody ordering: campaign, character, membership. Do not rely on an old RLS snapshot.
    PERFORM 1 FROM public.campaigns WHERE id=NEW.campaign_id FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'roll_scope_not_authorized' USING ERRCODE='42501'; END IF;
    SELECT owner_id INTO v_owner FROM public.character_sheets
        WHERE id=NEW.character_sheet_id FOR SHARE;
    IF NOT FOUND OR v_owner IS DISTINCT FROM v_actor THEN
        RAISE EXCEPTION 'roll_scope_not_authorized' USING ERRCODE='42501';
    END IF;
    PERFORM 1 FROM public.campaign_character_sheets WHERE campaign_id=NEW.campaign_id AND character_sheet_id=NEW.character_sheet_id FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'roll_scope_not_authorized' USING ERRCODE='42501'; END IF;
    PERFORM 1 FROM public.campaign_members WHERE campaign_id=NEW.campaign_id AND user_id=v_actor FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'roll_scope_not_authorized' USING ERRCODE='42501'; END IF;
    RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION custody_private.guard_roll_event_insert() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER cm_roll_authority_guard BEFORE INSERT ON public.roll_events
FOR EACH ROW EXECUTE FUNCTION custody_private.guard_roll_event_insert();
COMMIT;
