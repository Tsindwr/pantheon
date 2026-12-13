-- CM-EXP-B01H02/H03: narrow editor transactions; no enrollment or full editor cutover.
BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE progression_private.receipts DROP CONSTRAINT receipts_operation_check;
ALTER TABLE progression_private.receipts ADD CONSTRAINT receipts_operation_check CHECK(operation IN ('manual_adjustment','purchase','removal','grant','goal','test_award','editor'));
CREATE TABLE progression_private.goal_versions (
 character_id uuid NOT NULL REFERENCES public.character_sheets(id) ON DELETE CASCADE,
 goal_id text NOT NULL CHECK(length(goal_id) BETWEEN 1 AND 256),
 version bigint NOT NULL CHECK(version BETWEEN 2 AND 9007199254740991),
 PRIMARY KEY(character_id,goal_id)
);
ALTER TABLE progression_private.goal_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON progression_private.goal_versions FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE progression_private.goal_claims ADD COLUMN definition_version bigint NOT NULL DEFAULT 1 CHECK(definition_version BETWEEN 1 AND 9007199254740991);
ALTER TABLE progression_private.goal_claims ADD COLUMN superseded_by_edit boolean NOT NULL DEFAULT false CHECK(NOT superseded_by_edit OR status='superseded');

CREATE FUNCTION progression_private.goal_version(p_character uuid,p_goal text) RETURNS bigint
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $fn$
 SELECT coalesce((SELECT version FROM progression_private.goal_versions WHERE character_id=p_character AND goal_id=p_goal),1::bigint);
$fn$;
-- Use existing editor authority: owner or current campaign GM/owner. Scope locks identical to progression.
CREATE FUNCTION progression_authority.edit_character_fields(p_character uuid,p_campaign uuid,p_custody bigint,p_revision bigint,p_request uuid,p_patch jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE actor uuid:=auth.uid(); locked record; s public.character_sheets%ROWTYPE; basis text;
 prior progression_private.receipts%ROWTYPE; req jsonb; result jsonb; next_sheet jsonb;
 g jsonb; next_goal jsonb; idx integer; next_version bigint; target_goal_id text; superseded jsonb:='[]';
 next_name text; next_player text; k text; new_value text;
BEGIN
 IF actor IS NULL OR coalesce(auth.jwt()->>'is_anonymous','false')='true' THEN RAISE EXCEPTION 'award_authentication_required' USING ERRCODE='42501'; END IF;
 IF p_request IS NULL OR p_revision IS NULL OR p_revision NOT BETWEEN 0 AND 9007199254740990
 OR jsonb_typeof(p_patch) IS DISTINCT FROM 'object' OR octet_length(p_patch::text)>16384
 OR p_patch='{}'::jsonb OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_patch) x WHERE x NOT IN ('name','playerName','goal'))
 OR (p_patch ? 'goal' AND (p_patch ? 'name' OR p_patch ? 'playerName')) THEN
  RAISE EXCEPTION 'editor_invalid_patch' USING ERRCODE='22023';
 END IF;
 SELECT * INTO locked FROM progression_private.lock_award_character(p_character,p_campaign,p_custody,actor,'read');
 s:=locked.sheet_row; basis:=locked.authority;
 req:=jsonb_build_object('campaign',p_campaign,'custody',p_custody,'revision',p_revision,'patch',p_patch);
 SELECT * INTO prior FROM progression_private.receipts WHERE character_id=s.id AND request_id=p_request;
 IF FOUND THEN
  IF prior.actor_id<>actor OR prior.operation<>'editor' OR prior.request<>req THEN RAISE EXCEPTION 'progression_request_conflict' USING ERRCODE='P0001'; END IF;
  RETURN prior.result;
 END IF;
 IF s.progression_revision<>p_revision THEN RAISE EXCEPTION 'progression_revision_conflict' USING ERRCODE='P0001'; END IF;
 next_sheet:=s.sheet_json; next_name:=s.name; next_player:=s.player_name;
 IF p_patch ? 'goal' THEN
  IF jsonb_typeof(p_patch->'goal') IS DISTINCT FROM 'object'
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_patch->'goal') x WHERE x NOT IN ('id','title','notes'))
  OR NOT (p_patch->'goal' ? 'title' OR p_patch->'goal' ? 'notes')
  OR jsonb_typeof(p_patch->'goal'->'id') IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'editor_invalid_patch' USING ERRCODE='22023'; END IF;
  target_goal_id:=p_patch->'goal'->>'id';
  -- Current custom Goal editor creates UUID identities. Feature-derived IDs are not editable here.
  IF target_goal_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RAISE EXCEPTION 'editor_goal_requires_custom_identity' USING ERRCODE='22023'; END IF;
  SELECT d.definition,d.goal_position INTO g,idx FROM progression_private.goal_definition(s.sheet_json,target_goal_id) d;
  IF g->>'completed'='true' OR (g->>'tier'<>'minor' AND EXISTS(SELECT 1 FROM progression_private.goal_claims c WHERE c.character_id=s.id AND c.goal_id=target_goal_id AND c.status='approved')) THEN
   RAISE EXCEPTION 'editor_goal_completed' USING ERRCODE='P0001'; END IF;
  next_goal:=g;
  FOREACH k IN ARRAY ARRAY['title','notes'] LOOP
   IF p_patch->'goal' ? k THEN
    IF jsonb_typeof(p_patch->'goal'->k) IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'editor_invalid_patch' USING ERRCODE='22023'; END IF;
    new_value:=p_patch->'goal'->>k;
    IF (k='title' AND (length(btrim(new_value))=0 OR length(new_value)>512)) OR (k='notes' AND length(new_value)>4096) THEN RAISE EXCEPTION 'editor_invalid_patch' USING ERRCODE='22023'; END IF;
    next_goal:=jsonb_set(next_goal,ARRAY[k],to_jsonb(new_value),true);
   END IF;
  END LOOP;
  IF next_goal=g THEN RAISE EXCEPTION 'editor_no_change' USING ERRCODE='22023'; END IF;
  next_version:=progression_private.goal_version(s.id,target_goal_id);
  IF next_version>=9007199254740991 THEN RAISE EXCEPTION 'editor_goal_version_overflow' USING ERRCODE='22003'; END IF;
  next_version:=next_version+1;
  INSERT INTO progression_private.goal_versions(character_id,goal_id,version) VALUES(s.id,target_goal_id,next_version)
  ON CONFLICT (character_id,goal_id) DO UPDATE SET version=excluded.version;
  -- Supersession points to this editor receipt, not a replacement claim.
  WITH changed AS (UPDATE progression_private.goal_claims c SET status='superseded',superseded_by=p_request,superseded_by_edit=true
   WHERE c.character_id=s.id AND c.goal_id=target_goal_id AND c.status='pending' RETURNING claim_id)
  SELECT coalesce(jsonb_agg(claim_id ORDER BY claim_id),'[]') INTO superseded FROM changed;
  next_sheet:=jsonb_set(next_sheet,ARRAY['goals',idx::text],next_goal,false);
 ELSE
  IF jsonb_typeof(next_sheet->'header') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'editor_header_requires_review' USING ERRCODE='22023'; END IF;
  FOREACH k IN ARRAY ARRAY['name','playerName'] LOOP
   IF p_patch ? k THEN
    IF jsonb_typeof(p_patch->k) IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'editor_invalid_patch' USING ERRCODE='22023'; END IF;
    new_value:=p_patch->>k;
    IF length(new_value)>256 OR (k='name' AND length(btrim(new_value))=0) THEN RAISE EXCEPTION 'editor_invalid_patch' USING ERRCODE='22023'; END IF;
    next_sheet:=jsonb_set(next_sheet,ARRAY['header',k],to_jsonb(new_value),true);
    IF k='name' THEN next_name:=new_value; ELSE next_player:=new_value; END IF;
   END IF;
  END LOOP;
  IF next_sheet=s.sheet_json AND next_name=s.name AND next_player=s.player_name THEN RAISE EXCEPTION 'editor_no_change' USING ERRCODE='22023'; END IF;
 END IF;
 UPDATE public.character_sheets SET sheet_json=next_sheet,name=next_name,player_name=next_player,progression_revision=p_revision+1 WHERE id=s.id;
 result:=jsonb_build_object('characterId',s.id,'requestId',p_request,'revision',p_revision+1,'balanceBeats',s.experience_beats,
 'deltaBeats',0,'storyPointDelta',0,'goalId',target_goal_id,'goalVersion',next_version,'supersededClaimIds',superseded);
 INSERT INTO progression_private.receipts(character_id,request_id,actor_id,owner_id,campaign_id,authority,operation,request,result,before_beats,after_beats,before_revision,after_revision)
 VALUES(s.id,p_request,actor,s.owner_id,p_campaign,basis,'editor',req,result,s.experience_beats,s.experience_beats,p_revision,p_revision+1);
 RETURN result;
END;$fn$;
CREATE FUNCTION public.edit_enrolled_character(p_character uuid,p_campaign uuid,p_custody bigint,p_revision bigint,p_request uuid,p_patch jsonb)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $fn$
 SELECT progression_authority.edit_character_fields(p_character,p_campaign,p_custody,p_revision,p_request,p_patch);
$fn$;
REVOKE ALL ON FUNCTION progression_private.goal_version(uuid,text),progression_authority.edit_character_fields(uuid,uuid,bigint,bigint,uuid,jsonb),public.edit_enrolled_character(uuid,uuid,bigint,bigint,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION progression_authority.edit_character_fields(uuid,uuid,bigint,bigint,uuid,jsonb),public.edit_enrolled_character(uuid,uuid,bigint,bigint,uuid,jsonb) TO authenticated;
CREATE OR REPLACE FUNCTION progression_authority.goal_claim(p_character uuid,p_campaign uuid,p_custody bigint,p_revision bigint,p_request uuid,p_goal text,p_action text,p_claim uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE actor uuid:=auth.uid(); s public.character_sheets%ROWTYPE; basis text; locked record;
 g jsonb; idx integer; reward bigint; tier text; c progression_private.goal_claims%ROWTYPE;
 old_receipt progression_private.receipts%ROWTYPE; req jsonb; result jsonb; claim uuid; new_status text;
 definition_ver bigint; delta bigint:=0; next_balance numeric; next_sheet jsonb; superseded jsonb:='[]';
BEGIN
 IF actor IS NULL OR coalesce(auth.jwt()->>'is_anonymous','false')='true' THEN RAISE EXCEPTION 'award_authentication_required' USING ERRCODE='42501'; END IF;
 IF p_request IS NULL OR p_revision IS NULL OR p_revision NOT BETWEEN 0 AND 9007199254740990
 OR p_action IS NULL OR p_action NOT IN ('submit','approve','deny') OR p_goal IS NULL OR length(p_goal) NOT BETWEEN 1 AND 256
 OR (p_action='submit')<>(p_claim IS NULL) THEN RAISE EXCEPTION 'award_invalid_request' USING ERRCODE='22023'; END IF;
 SELECT * INTO locked FROM progression_private.lock_award_character(p_character,p_campaign,p_custody,actor,CASE WHEN p_action='submit' THEN 'submit' ELSE 'decide' END) l;
 s:=locked.sheet_row; basis:=locked.authority;
 req:=jsonb_build_object('campaign',p_campaign,'custody',p_custody,'revision',p_revision,'goal',p_goal,'action',p_action,'claim',p_claim);
 SELECT * INTO old_receipt FROM progression_private.receipts WHERE character_id=p_character AND request_id=p_request;
 IF FOUND THEN
  IF old_receipt.actor_id<>actor OR old_receipt.operation<>'goal' OR old_receipt.request<>req THEN RAISE EXCEPTION 'progression_request_conflict' USING ERRCODE='P0001'; END IF;
  RETURN old_receipt.result;
 END IF;
 IF s.progression_revision<>p_revision THEN RAISE EXCEPTION 'progression_revision_conflict' USING ERRCODE='P0001'; END IF;
 SELECT d.definition,d.goal_position,d.reward_beats INTO g,idx,reward FROM progression_private.goal_definition(s.sheet_json,p_goal) d;
 tier:=g->>'tier'; next_sheet:=s.sheet_json; definition_ver:=progression_private.goal_version(s.id,p_goal);
 IF tier<>'minor' AND (g->>'completed'='true' OR EXISTS(SELECT 1 FROM progression_private.goal_claims x WHERE x.character_id=s.id AND x.goal_id=p_goal AND x.status='approved')) THEN
  RAISE EXCEPTION 'goal_already_completed' USING ERRCODE='P0001'; END IF;
 IF p_action='submit' THEN
  claim:=p_request; new_status:='pending';
  IF tier<>'minor' THEN
   WITH changed AS (UPDATE progression_private.goal_claims SET status='superseded',superseded_by=claim
   WHERE character_id=s.id AND goal_id=p_goal AND status='pending' RETURNING claim_id)
   SELECT coalesce(jsonb_agg(claim_id ORDER BY claim_id),'[]') INTO superseded FROM changed;
  END IF;
  INSERT INTO progression_private.goal_claims(character_id,claim_id,goal_id,tier,goal_snapshot,campaign_id,custody_revision,submitted_by,status,definition_version)
  VALUES(s.id,claim,p_goal,tier,g,p_campaign,p_custody,actor,new_status,definition_ver);
 ELSE
  claim:=p_claim;
  SELECT * INTO c FROM progression_private.goal_claims WHERE character_id=s.id AND claim_id=claim FOR UPDATE;
  IF NOT FOUND OR c.goal_id<>p_goal OR c.status<>'pending' THEN RAISE EXCEPTION 'goal_claim_not_pending' USING ERRCODE='P0001'; END IF;
  IF c.campaign_id IS DISTINCT FROM p_campaign OR c.custody_revision<>p_custody THEN RAISE EXCEPTION 'goal_claim_stale_scope' USING ERRCODE='P0001'; END IF;
  IF c.goal_snapshot IS DISTINCT FROM g OR c.tier<>tier OR c.definition_version<>definition_ver THEN RAISE EXCEPTION 'goal_claim_stale_definition' USING ERRCODE='P0001'; END IF;
  IF tier<>'minor' AND (SELECT count(*) FROM progression_private.goal_claims x WHERE x.character_id=s.id AND x.goal_id=p_goal AND x.status='pending')<>1 THEN RAISE EXCEPTION 'goal_claim_history_conflict' USING ERRCODE='P0001'; END IF;
  new_status:=CASE WHEN p_action='approve' THEN 'approved' ELSE 'denied' END;
  IF p_action='approve' THEN
   delta:=reward;
   IF tier<>'minor' THEN next_sheet:=jsonb_set(next_sheet,ARRAY['goals',idx::text,'completed'],'true'::jsonb,true); END IF;
  END IF;
  UPDATE progression_private.goal_claims SET status=new_status,decision_by=actor,decision_request=p_request,decided_at=now()
  WHERE character_id=s.id AND claim_id=claim;
 END IF;
 next_balance:=s.experience_beats::numeric+delta;
 IF next_balance>9007199254740991 THEN RAISE EXCEPTION 'progression_balance_overflow' USING ERRCODE='22003'; END IF;
 UPDATE public.character_sheets SET experience_beats=next_balance::bigint,progression_revision=p_revision+1,
 sheet_json=jsonb_set(next_sheet,'{experience}',progression_private.denominations(next_balance::bigint)) WHERE id=s.id;
 result:=jsonb_build_object('characterId',s.id,'requestId',p_request,'claimId',claim,'goalId',p_goal,'action',p_action,'status',new_status,
 'tier',tier,'goalVersion',definition_ver,'revision',p_revision+1,'balanceBeats',next_balance,'deltaBeats',delta,'storyPointDelta',0,'supersededClaimIds',superseded);
 INSERT INTO progression_private.receipts(character_id,request_id,actor_id,owner_id,campaign_id,authority,operation,request,result,before_beats,after_beats,before_revision,after_revision)
 VALUES(s.id,p_request,actor,s.owner_id,p_campaign,basis,'goal',req,result,s.experience_beats,next_balance::bigint,p_revision,p_revision+1);
 RETURN result;
END;$fn$;
CREATE OR REPLACE FUNCTION progression_authority.goal_claims_current(p_character uuid,p_campaign uuid,p_custody bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE actor uuid:=auth.uid(); ignored text; output jsonb;
BEGIN
 IF actor IS NULL OR coalesce(auth.jwt()->>'is_anonymous','false')='true' THEN RAISE EXCEPTION 'award_authentication_required' USING ERRCODE='42501'; END IF;
 SELECT l.authority INTO ignored FROM progression_private.lock_award_character(p_character,p_campaign,p_custody,actor,'read') l;
 SELECT coalesce(jsonb_agg(jsonb_build_object('claimId',claim_id,'goalId',goal_id,'tier',tier,'status',status,'submittedBy',submitted_by,
 'submittedAt',submitted_at,'decidedBy',decision_by,'decidedAt',decided_at,'supersededBy',superseded_by,'supersededByEdit',superseded_by_edit,'goalVersion',definition_version) ORDER BY submitted_at,claim_id),'[]') INTO output
 FROM progression_private.goal_claims WHERE character_id=p_character AND campaign_id IS NOT DISTINCT FROM p_campaign AND custody_revision=p_custody;
 RETURN output;
END;$fn$;
COMMIT;
