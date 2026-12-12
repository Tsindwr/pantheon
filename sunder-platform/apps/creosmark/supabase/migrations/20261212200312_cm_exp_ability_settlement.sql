-- CM-EXP-B01D: trusted service settlement boundary, dormant until enrolled.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE FUNCTION progression_authority.ability_settlement(
 p_actor uuid,p_character uuid,p_campaign uuid,p_custody bigint,p_revision bigint,p_request uuid,
 p_ability uuid,p_operation text,p_refund text,p_snapshot jsonb DEFAULT NULL,p_price bigint DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE s public.character_sheets%ROWTYPE; co uuid; actual_campaign uuid; basis text;
 old_receipt progression_private.receipts%ROWTYPE; a progression_private.acquisitions%ROWTYPE;
 req jsonb; snap jsonb; catalog jsonb; acquisitions jsonb; ids uuid[]; row_id uuid;
 next_balance numeric; delta bigint; price bigint; result jsonb; target jsonb;
BEGIN
 -- Only the trusted service may provide the verified actor and server-computed quote.
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' OR p_actor IS NULL THEN
  RAISE EXCEPTION 'progression_trusted_service_required' USING ERRCODE='42501';
 END IF;
 IF current_setting('transaction_isolation')<>'read committed' THEN
  RAISE EXCEPTION 'progression_read_committed_required' USING ERRCODE='25000';
 END IF;
 IF p_character IS NULL OR p_ability IS NULL OR p_request IS NULL OR p_custody IS NULL OR p_custody<0
 OR p_revision IS NULL OR p_revision<0 OR p_revision>=9007199254740991
 OR p_operation IS NULL OR p_operation NOT IN ('purchase','removal')
 OR p_refund IS NULL OR p_refund NOT IN ('refund','forgo')
 OR (p_operation='purchase' AND p_refund<>'refund')
 OR (p_snapshot IS NULL AND p_price IS NOT NULL) THEN
  RAISE EXCEPTION 'progression_invalid_request' USING ERRCODE='22023';
 END IF;
 IF p_campaign IS NOT NULL THEN
  SELECT owner_id INTO co FROM public.campaigns WHERE id=p_campaign FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'progression_scope_not_authorized' USING ERRCODE='42501'; END IF;
 END IF;
 SELECT * INTO s FROM public.character_sheets WHERE id=p_character FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'progression_scope_not_authorized' USING ERRCODE='42501'; END IF;
 SELECT campaign_id INTO actual_campaign FROM public.campaign_character_sheets WHERE character_sheet_id=p_character FOR SHARE;
 IF actual_campaign IS DISTINCT FROM p_campaign THEN RAISE EXCEPTION 'progression_scope_not_authorized' USING ERRCODE='42501'; END IF;
 IF p_campaign IS NULL THEN
  IF s.owner_id IS DISTINCT FROM p_actor THEN RAISE EXCEPTION 'progression_scope_not_authorized' USING ERRCODE='42501'; END IF;
  basis:='personal_owner';
 ELSIF co=p_actor THEN basis:='campaign_owner';
 ELSE
  PERFORM 1 FROM public.campaign_members WHERE campaign_id=p_campaign AND user_id=p_actor AND role='gm' FOR SHARE;
  IF FOUND THEN basis:='campaign_gm';
  ELSIF s.owner_id=p_actor THEN
   PERFORM 1 FROM public.campaign_members WHERE campaign_id=p_campaign AND user_id=p_actor FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'progression_scope_not_authorized' USING ERRCODE='42501'; END IF;
   basis:='character_owner';
  ELSE RAISE EXCEPTION 'progression_scope_not_authorized' USING ERRCODE='42501';
  END IF;
 END IF;
 IF s.custody_revision<>p_custody THEN RAISE EXCEPTION 'progression_custody_conflict' USING ERRCODE='P0001'; END IF;
 IF s.progression_revision IS NULL THEN RAISE EXCEPTION 'progression_not_enrolled' USING ERRCODE='P0001'; END IF;
 req:=jsonb_build_object('campaign',p_campaign,'custody',p_custody,'revision',p_revision,'ability',p_ability,'refund',p_refund);
 SELECT * INTO old_receipt FROM progression_private.receipts WHERE character_id=p_character AND request_id=p_request;
 IF FOUND THEN
  IF old_receipt.actor_id<>p_actor OR old_receipt.operation<>p_operation OR old_receipt.request<>req THEN
   RAISE EXCEPTION 'progression_request_conflict' USING ERRCODE='P0001';
  END IF;
  RETURN jsonb_build_object('receipt',old_receipt.result);
 END IF;
 IF s.progression_revision<>p_revision THEN RAISE EXCEPTION 'progression_revision_conflict' USING ERRCODE='P0001'; END IF;
 IF cardinality(s.ability_ids)>100 THEN RAISE EXCEPTION 'progression_catalog_review_required' USING ERRCODE='22023'; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.ability_id),'[]'::jsonb) INTO acquisitions
 FROM progression_private.acquisitions x WHERE character_id=p_character;
 IF cardinality(s.ability_ids)<>jsonb_array_length(acquisitions) OR EXISTS(
 SELECT 1 FROM progression_private.acquisitions x WHERE character_id=p_character AND NOT (x.ability_id=ANY(s.ability_ids))) THEN
  RAISE EXCEPTION 'progression_acquisition_invariant' USING ERRCODE='23514';
 END IF;
 SELECT * INTO a FROM progression_private.acquisitions WHERE character_id=p_character AND ability_id=p_ability;
 IF p_operation='purchase' AND FOUND THEN RAISE EXCEPTION 'progression_already_assigned' USING ERRCODE='P0001'; END IF;
 IF p_operation='removal' AND (NOT FOUND OR a.method<>'purchase') THEN
  RAISE EXCEPTION 'progression_removal_requires_provenance' USING ERRCODE='P0001';
 END IF;
 SELECT array_agg(DISTINCT x ORDER BY x) INTO ids FROM unnest(array_append(s.ability_ids,p_ability)) x;
 -- All evaluated catalog records fenced, with exact row/document comparison on settlement.
 FOR row_id IN SELECT id FROM public.abilities WHERE id=ANY(ids) ORDER BY id FOR SHARE LOOP NULL; END LOOP;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',b.id,'revision',b.revision,'publishedRevision',b.published_revision,
  'status',b.status,'title',b.title,'abilityKind',b.ability_kind,'document',b.ability_json,'card',b.card_json,
  'publication',CASE WHEN e.ability_id IS NULL THEN NULL ELSE jsonb_build_object('revision',e.published_revision,
   'digest',e.canonical_digest,'ruleset',e.ruleset_version,'assessment',e.validation_result) END) ORDER BY b.id),'[]'::jsonb)
 INTO catalog FROM public.abilities b LEFT JOIN public.ability_publication_events e ON e.ability_id=b.id WHERE b.id=ANY(ids);
 IF jsonb_array_length(catalog)<>cardinality(ids) OR EXISTS(SELECT 1 FROM jsonb_array_elements(catalog) b
  WHERE b->>'status'<>'published' OR b->>'publishedRevision' IS NULL OR b->>'revision' IS DISTINCT FROM b->>'publishedRevision'
  OR b#>>'{publication,revision}' IS DISTINCT FROM b->>'revision' OR b#>>'{publication,digest}' IS NULL
  OR b#>>'{publication,assessment,eligible}' IS DISTINCT FROM 'true'
  OR b#>>'{publication,assessment,valid}' IS DISTINCT FROM 'true') THEN
  RAISE EXCEPTION 'progression_catalog_review_required' USING ERRCODE='P0001';
 END IF;
 snap:=jsonb_build_object('characterId',s.id,'campaignId',p_campaign,'actorId',p_actor,'requestId',p_request,
 'operation',p_operation,'abilityId',p_ability,'refundPolicy',p_refund,'custodyRevision',s.custody_revision,
 'revision',s.progression_revision,'balanceBeats',s.experience_beats,'level',s.level,'sheet',s.sheet_json,
 'assigned',to_jsonb(s.ability_ids),'acquisitions',acquisitions,'catalog',catalog);
 IF p_snapshot IS NULL THEN RETURN jsonb_build_object('snapshot',snap); END IF;
 IF p_snapshot IS DISTINCT FROM snap THEN RAISE EXCEPTION 'progression_snapshot_conflict' USING ERRCODE='P0001'; END IF;
 SELECT b INTO target FROM jsonb_array_elements(catalog) b WHERE b->>'id'=p_ability::text;
 IF p_operation='purchase' THEN
  IF p_price IS NULL OR p_price NOT BETWEEN 0 AND 9007199254740991 THEN RAISE EXCEPTION 'progression_invalid_quote' USING ERRCODE='22023'; END IF;
  price:=p_price; delta:=-price;
 ELSE
  price:=a.paid_beats;
  delta:=CASE WHEN p_refund='forgo' THEN 0 ELSE price END;
  IF p_price IS DISTINCT FROM price THEN RAISE EXCEPTION 'progression_invalid_quote' USING ERRCODE='22023'; END IF;
 END IF;
 next_balance:=s.experience_beats::numeric+delta;
 IF next_balance<0 THEN RAISE EXCEPTION 'progression_insufficient_experience' USING ERRCODE='22023'; END IF;
 IF next_balance>9007199254740991 THEN RAISE EXCEPTION 'progression_balance_overflow' USING ERRCODE='22003'; END IF;
 IF p_operation='purchase' THEN
  INSERT INTO progression_private.acquisitions(character_id,ability_id,method,paid_beats,acquired_revision)
  VALUES(s.id,p_ability,'purchase',price,p_revision+1);
  ids:=array_append(s.ability_ids,p_ability);
 ELSE
  DELETE FROM progression_private.acquisitions WHERE character_id=s.id AND ability_id=p_ability;
  ids:=array_remove(s.ability_ids,p_ability);
 END IF;
 UPDATE public.character_sheets SET experience_beats=next_balance::bigint,progression_revision=p_revision+1,ability_ids=ids,
 sheet_json=jsonb_set(jsonb_set(s.sheet_json,'{experience}',progression_private.denominations(next_balance::bigint)),'{abilityIds}',to_jsonb(ids))
 WHERE id=s.id;
 result:=jsonb_build_object('characterId',s.id,'requestId',p_request,'abilityId',p_ability,'operation',p_operation,
 'revision',p_revision+1,'balanceBeats',next_balance,'deltaBeats',delta,'paidBeats',price,
 'storyPointDelta',0,'publishedRevision',target->'publishedRevision','contentDigest',target#>>'{publication,digest}',
 'refundPolicy',p_refund);
 INSERT INTO progression_private.receipts(character_id,request_id,actor_id,owner_id,campaign_id,authority,operation,request,result,before_beats,after_beats,before_revision,after_revision)
 VALUES(s.id,p_request,p_actor,s.owner_id,p_campaign,basis,p_operation,req,result,s.experience_beats,next_balance::bigint,p_revision,p_revision+1);
 RETURN jsonb_build_object('receipt',result);
END;$fn$;
CREATE FUNCTION public.settle_character_ability(
 p_actor uuid,p_character uuid,p_campaign uuid,p_custody bigint,p_revision bigint,p_request uuid,
 p_ability uuid,p_operation text,p_refund text,p_snapshot jsonb DEFAULT NULL,p_price bigint DEFAULT NULL
) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $fn$
 SELECT progression_authority.ability_settlement(p_actor,p_character,p_campaign,p_custody,p_revision,p_request,p_ability,p_operation,p_refund,p_snapshot,p_price);
$fn$;
REVOKE ALL ON FUNCTION progression_authority.ability_settlement(uuid,uuid,uuid,bigint,bigint,uuid,uuid,text,text,jsonb,bigint),
 public.settle_character_ability(uuid,uuid,uuid,bigint,bigint,uuid,uuid,text,text,jsonb,bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION progression_authority.ability_settlement(uuid,uuid,uuid,bigint,bigint,uuid,uuid,text,text,jsonb,bigint),
 public.settle_character_ability(uuid,uuid,uuid,bigint,bigint,uuid,uuid,text,text,jsonb,bigint) TO service_role;
COMMIT;
