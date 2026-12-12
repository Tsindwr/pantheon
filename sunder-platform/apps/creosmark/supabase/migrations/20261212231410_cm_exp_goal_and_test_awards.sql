-- CM-EXP-B01G: authoritative Goal claims and evidence-bound automatic Beat consumption.
-- No enrollment, historical backfill or trusted Test evidence producer is introduced.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE progression_private.goal_claims (
 character_id uuid NOT NULL REFERENCES public.character_sheets(id) ON DELETE CASCADE,
 claim_id uuid NOT NULL, goal_id text NOT NULL CHECK(length(goal_id) BETWEEN 1 AND 256),
 tier text NOT NULL CHECK(tier IN ('minor','major','heroic')),
 goal_snapshot jsonb NOT NULL CHECK(jsonb_typeof(goal_snapshot)='object'),
 campaign_id uuid, custody_revision bigint NOT NULL CHECK(custody_revision>=0),
 submitted_by uuid NOT NULL, submitted_at timestamptz NOT NULL DEFAULT now(),
 status text NOT NULL CHECK(status IN ('pending','approved','denied','superseded')),
 decision_by uuid, decision_request uuid, decided_at timestamptz,
 superseded_by uuid,
 PRIMARY KEY(character_id,claim_id),
 CHECK ((status IN ('approved','denied'))=(decision_by IS NOT NULL AND decision_request IS NOT NULL AND decided_at IS NOT NULL)),
 CHECK ((status='superseded')=(superseded_by IS NOT NULL))
);
CREATE UNIQUE INDEX goal_single_completion ON progression_private.goal_claims(character_id,goal_id)
 WHERE tier IN ('major','heroic') AND status='approved';
CREATE INDEX goal_claim_history ON progression_private.goal_claims(character_id,goal_id,status);
CREATE TABLE progression_private.verified_tests (
 character_id uuid NOT NULL REFERENCES public.character_sheets(id) ON DELETE CASCADE,
 test_id uuid NOT NULL, actor_id uuid NOT NULL, campaign_id uuid,
 custody_revision bigint NOT NULL CHECK(custody_revision>=0),
 progression_revision bigint NOT NULL CHECK(progression_revision BETWEEN 0 AND 9007199254740990),
 final_outcome text NOT NULL CHECK(final_outcome IN ('miff','failure','mixed','success','crit')),
 resolver_version text NOT NULL CHECK(length(resolver_version) BETWEEN 1 AND 128),
 evidence_digest text NOT NULL CHECK(evidence_digest ~ '^[0-9a-f]{64}$'),
 resolved_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(character_id,test_id)
);
CREATE TABLE progression_private.test_awards (
 character_id uuid NOT NULL, test_id uuid NOT NULL, request_id uuid NOT NULL,
 award_beats smallint NOT NULL CHECK(award_beats IN (0,1)),
 PRIMARY KEY(character_id,test_id),
 UNIQUE(character_id,request_id),
 FOREIGN KEY(character_id,test_id) REFERENCES progression_private.verified_tests(character_id,test_id) ON DELETE CASCADE,
 FOREIGN KEY(character_id,request_id) REFERENCES progression_private.receipts(character_id,request_id) ON DELETE CASCADE
);
ALTER TABLE progression_private.goal_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE progression_private.verified_tests ENABLE ROW LEVEL SECURITY;
ALTER TABLE progression_private.test_awards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON progression_private.goal_claims,progression_private.verified_tests,progression_private.test_awards FROM PUBLIC,anon,authenticated,service_role;

-- Private helper: lock and recheck current scope. Shared ownership is not GM authority.
CREATE FUNCTION progression_private.lock_award_character(p_character uuid,p_campaign uuid,p_custody bigint,p_actor uuid,p_kind text)
RETURNS TABLE(sheet_row public.character_sheets,authority text)
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $fn$
DECLARE s public.character_sheets%ROWTYPE; co uuid; actual uuid; basis text;
BEGIN
 IF p_actor IS NULL OR p_character IS NULL OR p_custody IS NULL OR p_custody<0 OR p_kind IS NULL
 OR p_kind NOT IN ('submit','decide','test','read') THEN RAISE EXCEPTION 'award_invalid_request' USING ERRCODE='22023'; END IF;
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'progression_read_committed_required' USING ERRCODE='25000'; END IF;
 IF p_campaign IS NOT NULL THEN
  SELECT owner_id INTO co FROM public.campaigns WHERE id=p_campaign FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'award_scope_not_authorized' USING ERRCODE='42501'; END IF;
 END IF;
 SELECT * INTO s FROM public.character_sheets WHERE id=p_character FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'award_scope_not_authorized' USING ERRCODE='42501'; END IF;
 SELECT campaign_id INTO actual FROM public.campaign_character_sheets WHERE character_sheet_id=p_character FOR SHARE;
 IF actual IS DISTINCT FROM p_campaign THEN RAISE EXCEPTION 'award_scope_not_authorized' USING ERRCODE='42501'; END IF;
 IF p_campaign IS NULL THEN
  IF s.owner_id IS DISTINCT FROM p_actor THEN RAISE EXCEPTION 'award_scope_not_authorized' USING ERRCODE='42501'; END IF;
  basis:='personal_owner';
 ELSIF p_kind IN ('decide','read') AND co=p_actor THEN basis:='campaign_owner';
 ELSE
  IF p_kind IN ('decide','read') THEN
   PERFORM 1 FROM public.campaign_members WHERE campaign_id=p_campaign AND user_id=p_actor AND role='gm' FOR SHARE;
   IF FOUND THEN basis:='campaign_gm'; END IF;
  END IF;
  IF basis IS NULL AND p_kind IN ('submit','test','read') AND s.owner_id=p_actor THEN
   PERFORM 1 FROM public.campaign_members WHERE campaign_id=p_campaign AND user_id=p_actor FOR SHARE;
   IF FOUND THEN basis:='character_owner'; END IF;
  END IF;
  IF basis IS NULL THEN RAISE EXCEPTION 'award_scope_not_authorized' USING ERRCODE='42501'; END IF;
 END IF;
 IF s.custody_revision IS DISTINCT FROM p_custody THEN RAISE EXCEPTION 'progression_custody_conflict' USING ERRCODE='P0001'; END IF;
 IF s.progression_revision IS NULL THEN RAISE EXCEPTION 'progression_not_enrolled' USING ERRCODE='P0001'; END IF;
 RETURN QUERY SELECT s,basis;
END;$fn$;

-- Frozen sheet is the definition source until authoritative Goal editing is implemented.
-- Exact JSON binds the definition; no caller-supplied tier, reward, version or completion.
CREATE FUNCTION progression_private.goal_definition(p_sheet jsonb,p_goal text)
RETURNS TABLE(definition jsonb,goal_position integer,reward_beats bigint)
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $fn$
DECLARE n bigint; g jsonb; idx integer; tier text; reward text;
BEGIN
 IF p_goal IS NULL OR length(p_goal) NOT BETWEEN 1 AND 256 OR jsonb_typeof(p_sheet->'goals') IS DISTINCT FROM 'array' THEN
  RAISE EXCEPTION 'goal_definition_requires_review' USING ERRCODE='22023'; END IF;
 IF jsonb_array_length(p_sheet->'goals')>1000 THEN RAISE EXCEPTION 'goal_definition_requires_review' USING ERRCODE='22023'; END IF;
 SELECT count(*) INTO n FROM jsonb_array_elements(p_sheet->'goals') x WHERE x->>'id'=p_goal;
 IF n<>1 THEN RAISE EXCEPTION 'goal_definition_requires_review' USING ERRCODE='22023'; END IF;
 SELECT x.value,(x.ordinality-1)::integer INTO g,idx FROM jsonb_array_elements(p_sheet->'goals') WITH ORDINALITY x(value,ordinality) WHERE x.value->>'id'=p_goal;
 tier:=g->>'tier'; reward:=g->>'reward';
 IF jsonb_typeof(g) IS DISTINCT FROM 'object' OR jsonb_typeof(g->'id') IS DISTINCT FROM 'string'
 OR jsonb_typeof(g->'title') IS DISTINCT FROM 'string' OR length(btrim(g->>'title'))=0
 OR (g ? 'completed' AND jsonb_typeof(g->'completed') IS DISTINCT FROM 'boolean')
 OR tier IS NULL OR tier NOT IN ('minor','major','heroic')
 OR reward IS DISTINCT FROM (CASE tier WHEN 'minor' THEN 'string' WHEN 'major' THEN 'milestone' ELSE 'zenith' END) THEN
  RAISE EXCEPTION 'goal_definition_requires_review' USING ERRCODE='22023'; END IF;
 -- Persistence counterpart to @sunderttrpg/experience-market quoteGoalClaimDecision.
 RETURN QUERY SELECT g,idx,CASE tier WHEN 'minor' THEN 10::bigint WHEN 'major' THEN 100::bigint ELSE 1000::bigint END;
END;$fn$;

CREATE FUNCTION progression_authority.goal_claim(p_character uuid,p_campaign uuid,p_custody bigint,p_revision bigint,p_request uuid,p_goal text,p_action text,p_claim uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE actor uuid:=auth.uid(); s public.character_sheets%ROWTYPE; basis text; locked record;
 g jsonb; idx integer; reward bigint; tier text; c progression_private.goal_claims%ROWTYPE;
 old_receipt progression_private.receipts%ROWTYPE; req jsonb; result jsonb; claim uuid; new_status text;
 delta bigint:=0; next_balance numeric; next_sheet jsonb; superseded jsonb:='[]';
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
 tier:=g->>'tier'; next_sheet:=s.sheet_json;
 IF tier<>'minor' AND (g->>'completed'='true' OR EXISTS(SELECT 1 FROM progression_private.goal_claims x WHERE x.character_id=s.id AND x.goal_id=p_goal AND x.status='approved')) THEN
  RAISE EXCEPTION 'goal_already_completed' USING ERRCODE='P0001'; END IF;
 IF p_action='submit' THEN
  claim:=p_request; new_status:='pending';
  IF tier<>'minor' THEN
   WITH changed AS (UPDATE progression_private.goal_claims SET status='superseded',superseded_by=claim
   WHERE character_id=s.id AND goal_id=p_goal AND status='pending' RETURNING claim_id)
   SELECT coalesce(jsonb_agg(claim_id ORDER BY claim_id),'[]') INTO superseded FROM changed;
  END IF;
  INSERT INTO progression_private.goal_claims(character_id,claim_id,goal_id,tier,goal_snapshot,campaign_id,custody_revision,submitted_by,status)
  VALUES(s.id,claim,p_goal,tier,g,p_campaign,p_custody,actor,new_status);
 ELSE
  claim:=p_claim;
  SELECT * INTO c FROM progression_private.goal_claims WHERE character_id=s.id AND claim_id=claim FOR UPDATE;
  IF NOT FOUND OR c.goal_id<>p_goal OR c.status<>'pending' THEN RAISE EXCEPTION 'goal_claim_not_pending' USING ERRCODE='P0001'; END IF;
  IF c.campaign_id IS DISTINCT FROM p_campaign OR c.custody_revision<>p_custody THEN RAISE EXCEPTION 'goal_claim_stale_scope' USING ERRCODE='P0001'; END IF;
  IF c.goal_snapshot IS DISTINCT FROM g OR c.tier<>tier THEN RAISE EXCEPTION 'goal_claim_stale_definition' USING ERRCODE='P0001'; END IF;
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
 'tier',tier,'revision',p_revision+1,'balanceBeats',next_balance,'deltaBeats',delta,'storyPointDelta',0,'supersededClaimIds',superseded);
 INSERT INTO progression_private.receipts(character_id,request_id,actor_id,owner_id,campaign_id,authority,operation,request,result,before_beats,after_beats,before_revision,after_revision)
 VALUES(s.id,p_request,actor,s.owner_id,p_campaign,basis,'goal',req,result,s.experience_beats,next_balance::bigint,p_revision,p_revision+1);
 RETURN result;
END;$fn$;
CREATE FUNCTION public.transact_goal_claim(p_character uuid,p_campaign uuid,p_custody bigint,p_revision bigint,p_request uuid,p_goal text,p_action text,p_claim uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $fn$
 SELECT progression_authority.goal_claim(p_character,p_campaign,p_custody,p_revision,p_request,p_goal,p_action,p_claim);
$fn$;

-- Read only current character scope and custody generation, including nonpending claims.
CREATE FUNCTION progression_authority.goal_claims_current(p_character uuid,p_campaign uuid,p_custody bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE actor uuid:=auth.uid(); ignored text; output jsonb;
BEGIN
 IF actor IS NULL OR coalesce(auth.jwt()->>'is_anonymous','false')='true' THEN RAISE EXCEPTION 'award_authentication_required' USING ERRCODE='42501'; END IF;
 SELECT l.authority INTO ignored FROM progression_private.lock_award_character(p_character,p_campaign,p_custody,actor,'read') l;
 SELECT coalesce(jsonb_agg(jsonb_build_object('claimId',claim_id,'goalId',goal_id,'tier',tier,'status',status,'submittedBy',submitted_by,
 'submittedAt',submitted_at,'decidedBy',decision_by,'decidedAt',decided_at,'supersededBy',superseded_by) ORDER BY submitted_at,claim_id),'[]') INTO output
 FROM progression_private.goal_claims WHERE character_id=p_character AND campaign_id IS NOT DISTINCT FROM p_campaign AND custody_revision=p_custody;
 RETURN output;
END;$fn$;
CREATE FUNCTION public.list_current_goal_claims(p_character uuid,p_campaign uuid,p_custody bigint)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $fn$
 SELECT progression_authority.goal_claims_current(p_character,p_campaign,p_custody);
$fn$;

-- No browser or service-role evidence creation path. Future verified resolver must own
-- evidence insertion and ideally consume it within the same authoritative transaction.
CREATE FUNCTION progression_authority.consume_test_award(p_character uuid,p_campaign uuid,p_custody bigint,p_revision bigint,p_request uuid,p_test uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE actor uuid:=auth.uid(); s public.character_sheets%ROWTYPE; basis text; locked record;
 t progression_private.verified_tests%ROWTYPE; prior progression_private.receipts%ROWTYPE;
 req jsonb; result jsonb; delta smallint; next_balance numeric;
BEGIN
 IF actor IS NULL OR coalesce(auth.jwt()->>'is_anonymous','false')='true' THEN RAISE EXCEPTION 'award_authentication_required' USING ERRCODE='42501'; END IF;
 IF p_request IS NULL OR p_test IS NULL OR p_revision IS NULL OR p_revision NOT BETWEEN 0 AND 9007199254740990 THEN RAISE EXCEPTION 'award_invalid_request' USING ERRCODE='22023'; END IF;
 SELECT * INTO locked FROM progression_private.lock_award_character(p_character,p_campaign,p_custody,actor,'test') l;
 s:=locked.sheet_row; basis:=locked.authority;
 req:=jsonb_build_object('campaign',p_campaign,'custody',p_custody,'revision',p_revision,'test',p_test);
 SELECT * INTO prior FROM progression_private.receipts WHERE character_id=s.id AND request_id=p_request;
 IF FOUND THEN
  IF prior.actor_id<>actor OR prior.operation<>'test_award' OR prior.request<>req THEN RAISE EXCEPTION 'progression_request_conflict' USING ERRCODE='P0001'; END IF;
  RETURN prior.result;
 END IF;
 IF s.progression_revision<>p_revision THEN RAISE EXCEPTION 'progression_revision_conflict' USING ERRCODE='P0001'; END IF;
 SELECT * INTO t FROM progression_private.verified_tests WHERE character_id=s.id AND test_id=p_test FOR SHARE;
 IF NOT FOUND OR t.actor_id<>actor OR t.campaign_id IS DISTINCT FROM p_campaign OR t.custody_revision<>p_custody THEN RAISE EXCEPTION 'test_evidence_not_authorized' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM progression_private.test_awards WHERE character_id=s.id AND test_id=p_test) THEN RAISE EXCEPTION 'test_already_consumed' USING ERRCODE='P0001'; END IF;
 IF t.progression_revision<>p_revision THEN RAISE EXCEPTION 'test_evidence_stale' USING ERRCODE='P0001'; END IF;
 -- Persistence counterpart to quoteTestBeatAward. Even zero awards consume identity.
 delta:=CASE WHEN t.final_outcome IN ('miff','failure','mixed') THEN 1 ELSE 0 END;
 next_balance:=s.experience_beats::numeric+delta;
 IF next_balance>9007199254740991 THEN RAISE EXCEPTION 'progression_balance_overflow' USING ERRCODE='22003'; END IF;
 UPDATE public.character_sheets SET experience_beats=next_balance::bigint,progression_revision=p_revision+1,
 sheet_json=jsonb_set(s.sheet_json,'{experience}',progression_private.denominations(next_balance::bigint)) WHERE id=s.id;
 result:=jsonb_build_object('characterId',s.id,'requestId',p_request,'testId',p_test,'revision',p_revision+1,
 'balanceBeats',next_balance,'deltaBeats',delta,'storyPointDelta',0,'resolverVersion',t.resolver_version);
 INSERT INTO progression_private.receipts(character_id,request_id,actor_id,owner_id,campaign_id,authority,operation,request,result,before_beats,after_beats,before_revision,after_revision)
 VALUES(s.id,p_request,actor,s.owner_id,p_campaign,basis,'test_award',req,result,s.experience_beats,next_balance::bigint,p_revision,p_revision+1);
 INSERT INTO progression_private.test_awards(character_id,test_id,request_id,award_beats) VALUES(s.id,p_test,p_request,delta);
 RETURN result;
END;$fn$;
CREATE FUNCTION public.consume_verified_test_award(p_character uuid,p_campaign uuid,p_custody bigint,p_revision bigint,p_request uuid,p_test uuid)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $fn$
 SELECT progression_authority.consume_test_award(p_character,p_campaign,p_custody,p_revision,p_request,p_test);
$fn$;
REVOKE ALL ON FUNCTION progression_private.lock_award_character(uuid,uuid,bigint,uuid,text),progression_private.goal_definition(jsonb,text),
 progression_authority.goal_claim(uuid,uuid,bigint,bigint,uuid,text,text,uuid),public.transact_goal_claim(uuid,uuid,bigint,bigint,uuid,text,text,uuid),
 progression_authority.goal_claims_current(uuid,uuid,bigint),public.list_current_goal_claims(uuid,uuid,bigint),
 progression_authority.consume_test_award(uuid,uuid,bigint,bigint,uuid,uuid),public.consume_verified_test_award(uuid,uuid,bigint,bigint,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION progression_authority.goal_claim(uuid,uuid,bigint,bigint,uuid,text,text,uuid),public.transact_goal_claim(uuid,uuid,bigint,bigint,uuid,text,text,uuid),
 progression_authority.goal_claims_current(uuid,uuid,bigint),public.list_current_goal_claims(uuid,uuid,bigint),
 progression_authority.consume_test_award(uuid,uuid,bigint,bigint,uuid,uuid),public.consume_verified_test_award(uuid,uuid,bigint,bigint,uuid,uuid) TO authenticated;
COMMIT;
