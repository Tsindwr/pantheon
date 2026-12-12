-- CM-EXP-B01 foundation. No character is enrolled by applying this migration.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE SCHEMA progression_private;
CREATE SCHEMA progression_authority;
REVOKE ALL ON SCHEMA progression_authority FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA progression_authority TO authenticated,service_role;
REVOKE ALL ON SCHEMA progression_private FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE public.character_sheets
 ADD COLUMN experience_beats bigint,
 ADD COLUMN progression_revision bigint,
 ADD CONSTRAINT character_progression_pair CHECK (
 (experience_beats IS NULL AND progression_revision IS NULL)
 OR (experience_beats IS NOT NULL AND progression_revision IS NOT NULL
 AND experience_beats BETWEEN 0 AND 9007199254740991
 AND progression_revision BETWEEN 0 AND 9007199254740991));
CREATE TABLE progression_private.openings (
 character_id uuid PRIMARY KEY REFERENCES public.character_sheets(id) ON DELETE CASCADE,
 opening_beats bigint NOT NULL CHECK(opening_beats BETWEEN 0 AND 9007199254740991),
 original_experience jsonb NOT NULL,
 original_ability_ids uuid[] NOT NULL,
 opened_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE progression_private.acquisitions (
 character_id uuid NOT NULL REFERENCES public.character_sheets(id) ON DELETE CASCADE,
 ability_id uuid NOT NULL,
 method text NOT NULL CHECK(method IN ('legacy','grant','purchase')),
 paid_beats bigint CHECK(paid_beats BETWEEN 0 AND 9007199254740991),
 acquired_revision bigint NOT NULL CHECK(acquired_revision BETWEEN 0 AND 9007199254740991),
 PRIMARY KEY(character_id,ability_id),
 CHECK ((method='purchase')=(paid_beats IS NOT NULL))
);
CREATE TABLE progression_private.receipts (
 character_id uuid NOT NULL REFERENCES public.character_sheets(id) ON DELETE CASCADE,
 request_id uuid NOT NULL,
 actor_id uuid NOT NULL, owner_id uuid, campaign_id uuid,
 authority text NOT NULL CHECK(authority IN ('personal_owner','campaign_owner','campaign_gm','character_owner')),
 operation text NOT NULL CHECK(operation IN ('manual_adjustment','purchase','removal','grant','goal','test_award')),
 request jsonb NOT NULL, result jsonb NOT NULL,
 before_beats bigint NOT NULL CHECK(before_beats BETWEEN 0 AND 9007199254740991),
 after_beats bigint NOT NULL CHECK(after_beats BETWEEN 0 AND 9007199254740991),
 before_revision bigint NOT NULL CHECK(before_revision BETWEEN 0 AND 9007199254740990),
 after_revision bigint NOT NULL CHECK(after_revision=before_revision+1),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(character_id,request_id),
 UNIQUE(character_id,after_revision)
);
ALTER TABLE progression_private.openings ENABLE ROW LEVEL SECURITY;
ALTER TABLE progression_private.acquisitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE progression_private.receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA progression_private FROM PUBLIC,anon,authenticated,service_role;
-- Strict conversion: missing, malformed, fractional, negative or overflowing values fail closed.
CREATE FUNCTION progression_private.to_beats(p jsonb) RETURNS bigint
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $fn$
DECLARE k text; n numeric; total numeric:=0;
BEGIN
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'progression_invalid_legacy_balance' USING ERRCODE='22023'; END IF;
 FOREACH k IN ARRAY ARRAY['beats','strings','milestones','zeniths'] LOOP
  IF jsonb_typeof(p->k) IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'progression_invalid_legacy_balance' USING ERRCODE='22023'; END IF;
  n:=(p->>k)::numeric;
  IF n<0 OR n<>trunc(n) OR n>9007199254740991 THEN RAISE EXCEPTION 'progression_invalid_legacy_balance' USING ERRCODE='22023'; END IF;
  total:=total+n*CASE k WHEN 'beats' THEN 1 WHEN 'strings' THEN 10 WHEN 'milestones' THEN 100 ELSE 1000 END;
 END LOOP;
 IF total>9007199254740991 THEN RAISE EXCEPTION 'progression_balance_overflow' USING ERRCODE='22003'; END IF;
 RETURN total::bigint;
END;$fn$;
CREATE FUNCTION progression_private.denominations(p bigint) RETURNS jsonb
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $fn$
 SELECT jsonb_build_object('beats',p%10,'strings',(p/10)%10,'milestones',(p/100)%10,'zeniths',p/1000);
$fn$;
-- This conservative transitional boundary freezes enrolled whole-sheet writes.
-- Unenrolled characters retain existing behavior until editor cutover.
CREATE FUNCTION custody_private.guard_progression_sheet() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $fn$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.progression_revision IS NOT NULL OR NEW.experience_beats IS NOT NULL THEN
   RAISE EXCEPTION 'progression_creation_requires_enrollment' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
 END IF;
 IF current_user <> pg_get_userbyid((SELECT proowner FROM pg_catalog.pg_proc WHERE oid='custody_private.guard_progression_sheet()'::regprocedure)) THEN
  IF NEW.progression_revision IS DISTINCT FROM OLD.progression_revision OR NEW.experience_beats IS DISTINCT FROM OLD.experience_beats
  OR (OLD.progression_revision IS NOT NULL AND
   (NEW.sheet_json IS DISTINCT FROM OLD.sheet_json OR NEW.ability_ids IS DISTINCT FROM OLD.ability_ids
    OR NEW.level IS DISTINCT FROM OLD.level OR NEW.archetype IS DISTINCT FROM OLD.archetype
    OR NEW.origin IS DISTINCT FROM OLD.origin OR NEW.name IS DISTINCT FROM OLD.name
    OR NEW.player_name IS DISTINCT FROM OLD.player_name)) THEN
   RAISE EXCEPTION 'progression_protected_write' USING ERRCODE='42501';
  END IF;
 END IF;
 RETURN NEW;
END;$fn$;
CREATE TRIGGER character_progression_guard BEFORE INSERT OR UPDATE ON public.character_sheets
FOR EACH ROW EXECUTE FUNCTION custody_private.guard_progression_sheet();
-- Explicit operator-only enrollment, bound to an inspected exact snapshot and custody revision.
-- Do not guess malformed balances or reconcile conflicting historical aliases.
CREATE FUNCTION progression_private.enroll(p_character uuid,p_custody bigint,p_sheet jsonb,p_abilities uuid[])
RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $fn$
DECLARE s public.character_sheets%ROWTYPE; total bigint; k text; aliases jsonb;
BEGIN
 SELECT * INTO s FROM public.character_sheets WHERE id=p_character FOR UPDATE;
 IF NOT FOUND OR s.custody_revision IS DISTINCT FROM p_custody OR s.sheet_json IS DISTINCT FROM p_sheet
 OR s.ability_ids IS DISTINCT FROM p_abilities THEN RAISE EXCEPTION 'progression_enrollment_snapshot_conflict' USING ERRCODE='P0001'; END IF;
 IF s.progression_revision IS NOT NULL THEN RAISE EXCEPTION 'progression_already_enrolled' USING ERRCODE='P0001'; END IF;
 total:=progression_private.to_beats(s.sheet_json->'experience');
 IF array_position(s.ability_ids,NULL) IS NOT NULL OR cardinality(s.ability_ids)<>(SELECT count(DISTINCT x) FROM unnest(s.ability_ids) x) THEN
  RAISE EXCEPTION 'progression_legacy_abilities_require_review' USING ERRCODE='22023';
 END IF;
 IF s.sheet_json ? 'abilityIds' AND s.sheet_json->'abilityIds' IS DISTINCT FROM to_jsonb(s.ability_ids) THEN
  RAISE EXCEPTION 'progression_legacy_abilities_require_review' USING ERRCODE='22023';
 END IF;
 FOREACH k IN ARRAY ARRAY['ownedAbilityIds','learnedAbilityIds','acquiredAbilityIds','knownAbilityIds','abilities','knownAbilities','acquiredAbilities','progression'] LOOP
  aliases:=s.sheet_json->k;
  IF aliases IS NOT NULL AND aliases NOT IN ('[]'::jsonb,'{}'::jsonb,'null'::jsonb) THEN
   RAISE EXCEPTION 'progression_legacy_abilities_require_review' USING ERRCODE='22023';
  END IF;
 END LOOP;
 INSERT INTO progression_private.openings(character_id,opening_beats,original_experience,original_ability_ids)
 VALUES(s.id,total,s.sheet_json->'experience',s.ability_ids);
 INSERT INTO progression_private.acquisitions(character_id,ability_id,method,acquired_revision)
 SELECT s.id,x,'legacy',0 FROM unnest(s.ability_ids) x;
 UPDATE public.character_sheets SET experience_beats=total,progression_revision=0,
 sheet_json=jsonb_set(jsonb_set(s.sheet_json,'{experience}',progression_private.denominations(total)),'{abilityIds}',to_jsonb(s.ability_ids))
 WHERE id=s.id;
 RETURN total;
END;$fn$;
-- Protected Loom helper; only existence already visible to members, never returns sheet contents.
CREATE FUNCTION progression_authority.loom_enrolled(p_campaign uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $fn$
 SELECT EXISTS(SELECT 1 FROM public.campaign_character_sheets l JOIN public.character_sheets s ON s.id=l.character_sheet_id
 WHERE l.campaign_id=p_campaign AND s.progression_revision IS NOT NULL)
 AND (current_setting('role',true)='service_role' OR EXISTS(SELECT 1 FROM public.campaigns c WHERE c.id=p_campaign AND
 (c.owner_id=auth.uid() OR EXISTS(SELECT 1 FROM public.campaign_members m WHERE m.campaign_id=c.id AND m.user_id=auth.uid()))));
$fn$;
CREATE FUNCTION custody_private.guard_progression_loom() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $fn$
DECLARE protected boolean:=false;
BEGIN
 IF current_user = pg_get_userbyid((SELECT proowner FROM pg_catalog.pg_proc WHERE oid='custody_private.guard_progression_loom()'::regprocedure)) THEN
  IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
 END IF;
 IF TG_OP='INSERT' THEN
  protected:=progression_authority.loom_enrolled(NEW.campaign_id);
 ELSIF TG_OP='DELETE' THEN
  -- Allow campaign cascade after the referenced campaign is gone.
  protected:=EXISTS(SELECT 1 FROM public.campaigns WHERE id=OLD.campaign_id)
    AND progression_authority.loom_enrolled(OLD.campaign_id);
 ELSIF NEW.story_points IS DISTINCT FROM OLD.story_points OR NEW.party_level IS DISTINCT FROM OLD.party_level
    OR NEW.campaign_id IS DISTINCT FROM OLD.campaign_id THEN
  protected:=progression_authority.loom_enrolled(OLD.campaign_id)
    OR progression_authority.loom_enrolled(NEW.campaign_id);
 END IF;
 IF protected THEN RAISE EXCEPTION 'progression_loom_protected_write' USING ERRCODE='42501'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END;$fn$;
CREATE TRIGGER campaign_progression_loom_guard BEFORE INSERT OR UPDATE OR DELETE ON public.campaign_looms
FOR EACH ROW EXECUTE FUNCTION custody_private.guard_progression_loom();
REVOKE TRUNCATE ON public.campaign_looms FROM PUBLIC,anon,authenticated,service_role;
-- Scoped manual adjustment. All state, including positive explicit denomination Loom effects,
-- is persisted atomically. An enrolled campaign requires an existing Loom row.
CREATE FUNCTION custody_private.adjust_progression(p_character uuid,p_campaign uuid,p_custody bigint,p_revision bigint,p_request uuid,p_denomination text,p_amount bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE actor uuid:=auth.uid(); s public.character_sheets%ROWTYPE; co uuid; actual_campaign uuid; basis text; old_receipt progression_private.receipts%ROWTYPE;
 req jsonb; result jsonb; delta numeric; next_balance numeric; loom public.campaign_looms%ROWTYPE; cap numeric; next_story numeric; story_delta bigint:=0;
BEGIN
 IF actor IS NULL THEN RAISE EXCEPTION 'progression_authentication_required' USING ERRCODE='42501'; END IF;
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'progression_read_committed_required' USING ERRCODE='25000'; END IF;
 IF p_character IS NULL OR p_custody IS NULL OR p_custody<0 OR p_revision IS NULL OR p_revision<0 OR p_request IS NULL
 OR p_amount IS NULL OR p_amount=0 OR p_amount NOT BETWEEN -9007199254740991 AND 9007199254740991
 OR p_denomination IS NULL OR p_denomination NOT IN ('beats','strings','milestones','zeniths') THEN
  RAISE EXCEPTION 'progression_invalid_request' USING ERRCODE='22023';
 END IF;
 IF p_campaign IS NOT NULL THEN
  SELECT owner_id INTO co FROM public.campaigns WHERE id=p_campaign FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'progression_scope_not_authorized' USING ERRCODE='42501'; END IF;
 END IF;
 SELECT * INTO s FROM public.character_sheets WHERE id=p_character FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'progression_scope_not_authorized' USING ERRCODE='42501'; END IF;
 SELECT campaign_id INTO actual_campaign FROM public.campaign_character_sheets WHERE character_sheet_id=p_character FOR SHARE;
 IF actual_campaign IS DISTINCT FROM p_campaign THEN RAISE EXCEPTION 'progression_scope_not_authorized' USING ERRCODE='42501'; END IF;
 IF p_campaign IS NULL THEN
  IF s.owner_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'progression_scope_not_authorized' USING ERRCODE='42501'; END IF;
  basis:='personal_owner';
 ELSIF co=actor THEN basis:='campaign_owner';
 ELSE
  PERFORM 1 FROM public.campaign_members WHERE campaign_id=p_campaign AND user_id=actor AND role='gm' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'progression_scope_not_authorized' USING ERRCODE='42501'; END IF;
  basis:='campaign_gm';
 END IF;
 IF s.custody_revision<>p_custody THEN RAISE EXCEPTION 'progression_custody_conflict' USING ERRCODE='P0001'; END IF;
 IF s.progression_revision IS NULL THEN RAISE EXCEPTION 'progression_not_enrolled' USING ERRCODE='P0001'; END IF;
 req:=jsonb_build_object('campaign',p_campaign,'custody',p_custody,'revision',p_revision,'denomination',p_denomination,'amount',p_amount);
 SELECT * INTO old_receipt FROM progression_private.receipts WHERE character_id=p_character AND request_id=p_request;
 IF FOUND THEN
  IF old_receipt.actor_id<>actor OR old_receipt.operation<>'manual_adjustment' OR old_receipt.request<>req THEN
   RAISE EXCEPTION 'progression_request_conflict' USING ERRCODE='P0001';
  END IF;
  RETURN old_receipt.result;
 END IF;
 IF s.progression_revision<>p_revision THEN RAISE EXCEPTION 'progression_revision_conflict' USING ERRCODE='P0001'; END IF;
 IF p_revision>=9007199254740991 THEN RAISE EXCEPTION 'progression_revision_overflow' USING ERRCODE='22003'; END IF;
 delta:=p_amount::numeric*CASE p_denomination WHEN 'beats' THEN 1 WHEN 'strings' THEN 10 WHEN 'milestones' THEN 100 ELSE 1000 END;
 next_balance:=s.experience_beats+delta;
 IF next_balance<0 THEN RAISE EXCEPTION 'progression_insufficient_experience' USING ERRCODE='22023'; END IF;
 IF next_balance>9007199254740991 THEN RAISE EXCEPTION 'progression_balance_overflow' USING ERRCODE='22003'; END IF;
 IF p_campaign IS NOT NULL AND p_amount>0 AND p_denomination<>'beats' THEN
  SELECT * INTO loom FROM public.campaign_looms WHERE campaign_id=p_campaign FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'progression_loom_missing' USING ERRCODE='P0001'; END IF;
  SELECT greatest(1,count(*))::numeric*(loom.party_level::numeric+2) INTO cap
    FROM public.campaign_character_sheets WHERE campaign_id=p_campaign;
  next_story:=least(cap,2147483647,least(loom.story_points,cap)+p_amount::numeric);
  story_delta:=next_story::bigint-loom.story_points;
  UPDATE public.campaign_looms SET story_points=next_story::integer WHERE campaign_id=p_campaign;
 END IF;
 UPDATE public.character_sheets SET experience_beats=next_balance::bigint,progression_revision=p_revision+1,
 sheet_json=jsonb_set(s.sheet_json,'{experience}',progression_private.denominations(next_balance::bigint))
 WHERE id=p_character;
 result:=jsonb_build_object('characterId',p_character,'requestId',p_request,'revision',p_revision+1,'balanceBeats',next_balance,'deltaBeats',delta,'storyPointDelta',story_delta);
 INSERT INTO progression_private.receipts(character_id,request_id,actor_id,owner_id,campaign_id,authority,operation,request,result,before_beats,after_beats,before_revision,after_revision)
 VALUES(p_character,p_request,actor,s.owner_id,p_campaign,basis,'manual_adjustment',req,result,s.experience_beats,next_balance::bigint,p_revision,p_revision+1);
 RETURN result;
END;$fn$;
CREATE FUNCTION public.adjust_character_experience(p_character uuid,p_campaign uuid,p_custody bigint,p_revision bigint,p_request uuid,p_denomination text,p_amount bigint)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $fn$
 SELECT custody_private.adjust_progression(p_character,p_campaign,p_custody,p_revision,p_request,p_denomination,p_amount);
$fn$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA progression_private FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION custody_private.guard_progression_sheet(),custody_private.guard_progression_loom(),progression_authority.loom_enrolled(uuid),custody_private.adjust_progression(uuid,uuid,bigint,bigint,uuid,text,bigint),public.adjust_character_experience(uuid,uuid,bigint,bigint,uuid,text,bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION progression_authority.loom_enrolled(uuid) TO authenticated,service_role;
GRANT EXECUTE ON FUNCTION custody_private.adjust_progression(uuid,uuid,bigint,bigint,uuid,text,bigint),public.adjust_character_experience(uuid,uuid,bigint,bigint,uuid,text,bigint) TO authenticated;
COMMIT;
