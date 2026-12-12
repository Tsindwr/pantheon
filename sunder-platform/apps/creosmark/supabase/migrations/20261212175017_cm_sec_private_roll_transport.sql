-- CM-SEC-B05: replace sensitive CDC with recipient-scoped invalidation.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $guard$
DECLARE p record;
BEGIN
    FOR p IN SELECT pubname FROM pg_catalog.pg_publication_tables WHERE schemaname='public' AND tablename='roll_events'
    LOOP
        IF p.pubname <> 'supabase_realtime' OR EXISTS (SELECT 1 FROM pg_catalog.pg_publication WHERE pubname=p.pubname AND puballtables) THEN
            RAISE EXCEPTION 'roll_transport_publication_requires_review';
        END IF;
        ALTER PUBLICATION supabase_realtime DROP TABLE public.roll_events;
    END LOOP;
    IF to_regclass('realtime.messages') IS NULL OR to_regprocedure('realtime.send(jsonb,text,text,boolean)') IS NULL THEN
        RAISE EXCEPTION 'roll_transport_realtime_prerequisite_missing';
    END IF;
END;
$guard$;
-- Restrictive policies protect this namespace even if another application adds broad permissive policies.
CREATE POLICY cm_roll_receive ON realtime.messages FOR SELECT TO authenticated
USING (extension='broadcast' AND (SELECT realtime.topic()) LIKE 'cm-roll:v1:%'
    AND topic=(SELECT realtime.topic())
    AND EXISTS (SELECT 1 FROM public.campaign_members m WHERE m.user_id=(SELECT auth.uid())
        AND topic='cm-roll:v1:'||m.campaign_id::text||':'||m.user_id::text));
CREATE POLICY cm_roll_receive_boundary ON realtime.messages AS RESTRICTIVE FOR SELECT TO PUBLIC
USING (NOT (coalesce(topic,'') LIKE 'cm-roll:v1:%' OR coalesce((SELECT realtime.topic()),'') LIKE 'cm-roll:v1:%')
    OR (extension='broadcast' AND topic=(SELECT realtime.topic())
        AND EXISTS (SELECT 1 FROM public.campaign_members m WHERE m.user_id=(SELECT auth.uid())
            AND topic='cm-roll:v1:'||m.campaign_id::text||':'||m.user_id::text)));
CREATE POLICY cm_roll_send_boundary ON realtime.messages AS RESTRICTIVE FOR INSERT TO PUBLIC
WITH CHECK (NOT (coalesce(topic,'') LIKE 'cm-roll:v1:%' OR coalesce((SELECT realtime.topic()),'') LIKE 'cm-roll:v1:%'));
-- Realtime's normal internal policy probes use client permissions; only trusted DB trigger sends.
CREATE FUNCTION custody_private.notify_roll_history_changed()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $function$
DECLARE v_roll public.roll_events%ROWTYPE; v_recipient uuid;
BEGIN
    IF TG_OP='DELETE' THEN
        v_roll:=OLD;
    ELSE
        v_roll:=NEW;
    END IF;
    -- Canonical membership departure uses an exclusive campaign fence.
    PERFORM 1 FROM public.campaigns WHERE id=v_roll.campaign_id FOR SHARE;
    IF NOT FOUND THEN RETURN NULL; END IF;
    FOR v_recipient IN
        SELECT m.user_id FROM public.campaign_members m
        WHERE m.campaign_id=v_roll.campaign_id AND
          (v_roll.visibility='everyone' OR m.user_id=v_roll.author_user_id
            OR (v_roll.visibility='gm' AND m.role='gm'))
        ORDER BY m.user_id FOR SHARE
    LOOP
        PERFORM realtime.send('{}'::jsonb,'refresh','cm-roll:v1:'||v_roll.campaign_id::text||':'||v_recipient::text,true);
    END LOOP;
    RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION custody_private.notify_roll_history_changed() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER cm_roll_history_changed AFTER INSERT OR DELETE ON public.roll_events
FOR EACH ROW EXECUTE FUNCTION custody_private.notify_roll_history_changed();
COMMIT;
