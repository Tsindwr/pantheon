-- CM-SEC-B06: read-only operational inventory. Run only against an explicitly authorized target.
-- Output counts/catalog identifiers, not player data. This is not deployment authorization.
BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout='15s';
SELECT current_setting('server_version') AS postgres_version,
       to_regclass('realtime.messages') IS NOT NULL AS realtime_messages_available,
       to_regprocedure('realtime.send(jsonb,text,text,boolean)') IS NOT NULL AS realtime_send_available,
       to_regprocedure('realtime.topic()') IS NOT NULL AS realtime_topic_available;
SELECT pubname,schemaname,tablename FROM pg_catalog.pg_publication_tables
WHERE schemaname='public' AND tablename='roll_events' ORDER BY pubname;
SELECT n.nspname AS schema_name,c.relname AS table_name,c.relrowsecurity AS rls_enabled
FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
WHERE (n.nspname='public' AND c.relname IN ('roll_events','campaign_members','character_sheets','campaign_character_sheets'))
   OR (n.nspname='realtime' AND c.relname='messages')
   OR (n.nspname='custody_private' AND c.relname='campaign_claim_invitations')
ORDER BY 1,2;
SELECT schemaname,tablename,policyname,permissive,roles,cmd
FROM pg_catalog.pg_policies
WHERE (schemaname='public' AND tablename='roll_events') OR (schemaname='realtime' AND tablename='messages')
ORDER BY 1,2,3;
SELECT COUNT(*) AS stale_claimed_attachments
FROM public.campaign_character_sheets l
JOIN public.character_sheets s ON s.id=l.character_sheet_id
JOIN public.campaigns c ON c.id=l.campaign_id
WHERE s.owner_id IS NOT NULL AND s.owner_id IS DISTINCT FROM c.owner_id
AND NOT EXISTS(SELECT 1 FROM public.campaign_members m WHERE m.campaign_id=c.id AND m.user_id=s.owner_id);
SELECT COUNT(*) AS legacy_claimed_without_creator
FROM public.character_sheets WHERE owner_id IS NOT NULL AND created_by_user_id IS NULL;
-- Historical rolls can legitimately outlive detachment/departure. Inventory, never delete.
SELECT COUNT(*) AS historical_rolls_without_current_attachment FROM public.roll_events r
WHERE NOT EXISTS(SELECT 1 FROM public.campaign_character_sheets l WHERE l.campaign_id=r.campaign_id AND l.character_sheet_id=r.character_sheet_id);
SELECT COUNT(*) AS historical_rolls_without_current_author_membership FROM public.roll_events r
WHERE NOT EXISTS(SELECT 1 FROM public.campaign_members m WHERE m.campaign_id=r.campaign_id AND m.user_id=r.author_user_id);
SELECT COUNT(*) AS campaigns_without_owner_membership FROM public.campaigns c
WHERE NOT EXISTS(SELECT 1 FROM public.campaign_members m WHERE m.campaign_id=c.id AND m.user_id=c.owner_id);
SELECT tgname,tgenabled FROM pg_catalog.pg_trigger
WHERE tgrelid='public.roll_events'::regclass AND NOT tgisinternal ORDER BY tgname;
ROLLBACK;
