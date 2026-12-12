-- REJECTED: diagnostic fixture only. Actual DELETE identifier disclosure reproduced in CM-SEC-B01-C.
-- Never move this candidate into deployable migrations.
-- CM-SEC-B01: register the existing INSERT subscription without changing other publication settings.
BEGIN;
DO $publication$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_publication WHERE pubname = 'supabase_realtime') THEN
        CREATE PUBLICATION supabase_realtime;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'roll_events') THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.roll_events;
    END IF;
END;
$publication$;
COMMIT;