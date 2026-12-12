-- CM-SEC-B04: transactional invitation and unclaim qualification.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT plan(45);
INSERT INTO auth.users(id,email) VALUES ('6e040000-0000-4000-8000-000000000001','b04-0@example.invalid'),('6e040000-0000-4000-8000-000000000002','b04-1@example.invalid'),('6e040000-0000-4000-8000-000000000003','b04-2@example.invalid'),('6e040000-0000-4000-8000-000000000004','b04-3@example.invalid');
INSERT INTO public.campaigns(id,owner_id,name) VALUES ('6e040000-0000-4000-8000-000000000011','6e040000-0000-4000-8000-000000000003','First'),('6e040000-0000-4000-8000-000000000012','6e040000-0000-4000-8000-000000000004','Second');
INSERT INTO public.campaign_members(campaign_id,user_id,role) VALUES ('6e040000-0000-4000-8000-000000000011','6e040000-0000-4000-8000-000000000003','gm'),('6e040000-0000-4000-8000-000000000011','6e040000-0000-4000-8000-000000000002','gm'),('6e040000-0000-4000-8000-000000000012','6e040000-0000-4000-8000-000000000004','gm');
INSERT INTO public.character_sheets(id,owner_id,created_by_user_id,custodian_gm_user_id,name,sheet_json) VALUES
('6e040000-0000-4000-8000-000000000021',NULL,'6e040000-0000-4000-8000-000000000003','6e040000-0000-4000-8000-000000000003','First','{"experience":17}'),
('6e040000-0000-4000-8000-000000000022',NULL,'6e040000-0000-4000-8000-000000000003','6e040000-0000-4000-8000-000000000003','Second','{}'),
('6e040000-0000-4000-8000-000000000023',NULL,'6e040000-0000-4000-8000-000000000004','6e040000-0000-4000-8000-000000000004','Other campaign','{}');
INSERT INTO public.campaign_character_sheets(campaign_id,character_sheet_id) VALUES ('6e040000-0000-4000-8000-000000000011','6e040000-0000-4000-8000-000000000021'),('6e040000-0000-4000-8000-000000000011','6e040000-0000-4000-8000-000000000022'),('6e040000-0000-4000-8000-000000000012','6e040000-0000-4000-8000-000000000023');
INSERT INTO custody_private.campaign_claim_invitations(id,campaign_id,recipient_user_id,expires_at,revoked_at) VALUES
('6e040000-0000-4000-8000-000000000031','6e040000-0000-4000-8000-000000000011','6e040000-0000-4000-8000-000000000001',clock_timestamp()+interval '1 day',NULL),
('6e040000-0000-4000-8000-000000000032','6e040000-0000-4000-8000-000000000011','6e040000-0000-4000-8000-000000000001',clock_timestamp()-interval '1 day',NULL),
('6e040000-0000-4000-8000-000000000033','6e040000-0000-4000-8000-000000000011','6e040000-0000-4000-8000-000000000001',clock_timestamp()+interval '1 day',clock_timestamp()),
('6e040000-0000-4000-8000-000000000034','6e040000-0000-4000-8000-000000000011','6e040000-0000-4000-8000-000000000001',clock_timestamp()+interval '1 day',NULL),
('6e040000-0000-4000-8000-000000000035','6e040000-0000-4000-8000-000000000011','6e040000-0000-4000-8000-000000000002',clock_timestamp()+interval '1 day',NULL),
('6e040000-0000-4000-8000-000000000036','6e040000-0000-4000-8000-000000000012','6e040000-0000-4000-8000-000000000001',clock_timestamp()+interval '1 day',NULL);
SELECT ok(NOT has_function_privilege('anon','public.claim_character_with_invitation(uuid,uuid,bigint,uuid,uuid)','EXECUTE'),'Anon cannot claim invitation');
SELECT ok(NOT has_function_privilege('anon','public.custody_unclaim_character(uuid,uuid,bigint)','EXECUTE'),'Anon cannot unclaim');
SELECT ok(NOT has_table_privilege('authenticated','custody_private.campaign_claim_invitations','SELECT'),'Invitation records not publicly readable');
SELECT ok(NOT has_table_privilege('authenticated','custody_private.campaign_claim_invitations','INSERT'),'Browser cannot issue invitations');
SELECT ok(NOT has_table_privilege('service_role','custody_private.campaign_claim_invitations','INSERT'),'No new service issuance grant');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='6e040000-0000-4000-8000-000000000001';
SELECT throws_ok($test$SELECT public.claim_character_with_invitation('6e040000-0000-4000-8000-000000000011','6e040000-0000-4000-8000-000000000021',0,'6e040000-0000-4000-8000-000000000032','6e040000-0000-4000-8000-000000000041')$test$,'42501','custody_invitation_not_authorized','Expired invitation denied');
SELECT throws_ok($test$SELECT public.claim_character_with_invitation('6e040000-0000-4000-8000-000000000011','6e040000-0000-4000-8000-000000000021',0,'6e040000-0000-4000-8000-000000000033','6e040000-0000-4000-8000-000000000041')$test$,'42501','custody_invitation_not_authorized','Revoked invitation denied');
SELECT throws_ok($test$SELECT public.claim_character_with_invitation('6e040000-0000-4000-8000-000000000011','6e040000-0000-4000-8000-000000000021',0,'6e040000-0000-4000-8000-000000000036','6e040000-0000-4000-8000-000000000041')$test$,'42501','custody_invitation_not_authorized','Other campaign invitation denied');
SELECT throws_ok($test$SELECT public.claim_character_with_invitation('6e040000-0000-4000-8000-000000000011','6e040000-0000-4000-8000-000000000023',0,'6e040000-0000-4000-8000-000000000031','6e040000-0000-4000-8000-000000000041')$test$,'P0002','custody_unclaimed_character_not_found','Other campaign character denied');
SELECT throws_ok($test$SELECT public.claim_character_with_invitation('6e040000-0000-4000-8000-000000000011','6e040000-0000-4000-8000-000000000021',1,'6e040000-0000-4000-8000-000000000031','6e040000-0000-4000-8000-000000000041')$test$,'P0001','custody_revision_conflict','Stale revision denied');
SELECT throws_ok($test$SELECT count(*) FROM custody_private.campaign_claim_invitations$test$,'42501',NULL,'Direct private invitation read denied');
RESET ROLE;
SELECT is((SELECT count(*) FROM public.campaign_members WHERE campaign_id='6e040000-0000-4000-8000-000000000011' AND user_id='6e040000-0000-4000-8000-000000000001'),0::bigint,'Failed claims did not activate membership');
SELECT is((SELECT count(*) FROM custody_private.campaign_claim_invitations WHERE consumed_at IS NOT NULL),0::bigint,'Failed claims did not consume invitation');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='6e040000-0000-4000-8000-000000000002';
SELECT throws_ok($test$SELECT public.claim_character_with_invitation('6e040000-0000-4000-8000-000000000011','6e040000-0000-4000-8000-000000000021',0,'6e040000-0000-4000-8000-000000000031','6e040000-0000-4000-8000-000000000041')$test$,'42501','custody_invitation_not_authorized','Wrong recipient denied');
RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='6e040000-0000-4000-8000-000000000001';
SELECT is((SELECT public.claim_character_with_invitation('6e040000-0000-4000-8000-000000000011','6e040000-0000-4000-8000-000000000021',0,'6e040000-0000-4000-8000-000000000031','6e040000-0000-4000-8000-000000000041')),1::bigint,'Verified invitation atomically claims');
SELECT is((SELECT public.claim_character_with_invitation('6e040000-0000-4000-8000-000000000011','6e040000-0000-4000-8000-000000000021',0,'6e040000-0000-4000-8000-000000000031','6e040000-0000-4000-8000-000000000041')),1::bigint,'Exact replay returns original receipt');
SELECT throws_ok($test$SELECT public.claim_character_with_invitation('6e040000-0000-4000-8000-000000000011','6e040000-0000-4000-8000-000000000022',0,'6e040000-0000-4000-8000-000000000031','6e040000-0000-4000-8000-000000000041')$test$,'P0001','custody_invitation_already_consumed','Changed replay denied');
SELECT throws_ok($test$SELECT public.claim_character_with_invitation('6e040000-0000-4000-8000-000000000011','6e040000-0000-4000-8000-000000000022',0,'6e040000-0000-4000-8000-000000000034','6e040000-0000-4000-8000-000000000041')$test$,'23505','custody_invitation_request_conflict','Request ID cannot be reused');
RESET ROLE;
SELECT is((SELECT count(*) FROM public.campaign_members WHERE campaign_id='6e040000-0000-4000-8000-000000000011' AND user_id='6e040000-0000-4000-8000-000000000001'),1::bigint,'Membership activated');
SELECT is((SELECT coalesce(owner_id::text,'-')||'|'||coalesce(custodian_gm_user_id::text,'-')||'|'||custody_revision::text||'|'||created_by_user_id::text FROM public.character_sheets WHERE id='6e040000-0000-4000-8000-000000000021'),'6e040000-0000-4000-8000-000000000001|-|1|6e040000-0000-4000-8000-000000000003','Owner assigned and creator retained');
SELECT is((SELECT role::text FROM public.campaign_members WHERE campaign_id='6e040000-0000-4000-8000-000000000011' AND user_id='6e040000-0000-4000-8000-000000000001'),'player','Membership ordinary player');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='6e040000-0000-4000-8000-000000000003';
SELECT throws_ok($test$SELECT public.custody_unclaim_character('6e040000-0000-4000-8000-000000000011','6e040000-0000-4000-8000-000000000021',1)$test$,'42501','custody_owner_required','GM cannot transfer player ownership');
RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='6e040000-0000-4000-8000-000000000001';
SELECT throws_ok($test$SELECT public.custody_unclaim_character('6e040000-0000-4000-8000-000000000011','6e040000-0000-4000-8000-000000000021',0)$test$,'P0001','custody_revision_conflict','Stale unclaim denied');
SELECT is((SELECT public.custody_unclaim_character('6e040000-0000-4000-8000-000000000011','6e040000-0000-4000-8000-000000000021',1)),2::bigint,'Owner returns character to campaign');
RESET ROLE;
SELECT is((SELECT coalesce(owner_id::text,'-')||'|'||coalesce(custodian_gm_user_id::text,'-')||'|'||custody_revision::text||'|'||created_by_user_id::text FROM public.character_sheets WHERE id='6e040000-0000-4000-8000-000000000021'),'-|6e040000-0000-4000-8000-000000000003|2|6e040000-0000-4000-8000-000000000003','Unclaim preserves creator and records campaign owner');
SELECT is((SELECT sheet_json->>'experience' FROM public.character_sheets WHERE id='6e040000-0000-4000-8000-000000000021'),'17','Unclaim preserves sheet contents');
SELECT is((SELECT count(*) FROM public.campaign_character_sheets WHERE character_sheet_id='6e040000-0000-4000-8000-000000000021'),1::bigint,'Unclaim retains campaign link');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='6e040000-0000-4000-8000-000000000002';
SELECT is((SELECT public.claim_character_with_invitation('6e040000-0000-4000-8000-000000000011','6e040000-0000-4000-8000-000000000021',2,'6e040000-0000-4000-8000-000000000035','6e040000-0000-4000-8000-000000000042')),3::bigint,'Existing GM can claim using verified invitation');
RESET ROLE;
SELECT is((SELECT role::text FROM public.campaign_members WHERE campaign_id='6e040000-0000-4000-8000-000000000011' AND user_id='6e040000-0000-4000-8000-000000000002'),'gm','Existing GM role preserved');
SELECT is((SELECT coalesce(owner_id::text,'-')||'|'||coalesce(custodian_gm_user_id::text,'-')||'|'||custody_revision::text||'|'||created_by_user_id::text FROM public.character_sheets WHERE id='6e040000-0000-4000-8000-000000000021'),'6e040000-0000-4000-8000-000000000002|-|3|6e040000-0000-4000-8000-000000000003','New claimant does not replace creator');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='6e040000-0000-4000-8000-000000000003';
SELECT is((SELECT public.remove_campaign_member('6e040000-0000-4000-8000-000000000011','6e040000-0000-4000-8000-000000000001')),true,'Original invitee departs');
RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='6e040000-0000-4000-8000-000000000001';
SELECT is((SELECT public.claim_character_with_invitation('6e040000-0000-4000-8000-000000000011','6e040000-0000-4000-8000-000000000021',0,'6e040000-0000-4000-8000-000000000031','6e040000-0000-4000-8000-000000000041')),1::bigint,'Historical replay after departure returns old receipt');
RESET ROLE;
SELECT is((SELECT count(*) FROM public.campaign_members WHERE campaign_id='6e040000-0000-4000-8000-000000000011' AND user_id='6e040000-0000-4000-8000-000000000001'),0::bigint,'Replay does not restore membership');
SELECT is((SELECT coalesce(owner_id::text,'-')||'|'||coalesce(custodian_gm_user_id::text,'-')||'|'||custody_revision::text||'|'||created_by_user_id::text FROM public.character_sheets WHERE id='6e040000-0000-4000-8000-000000000021'),'6e040000-0000-4000-8000-000000000002|-|3|6e040000-0000-4000-8000-000000000003','Replay does not overwrite later claimant');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='6e040000-0000-4000-8000-000000000001';
SELECT throws_ok($test$SELECT public.claim_character_with_invitation('6e040000-0000-4000-8000-000000000011','6e040000-0000-4000-8000-000000000021',3,'6e040000-0000-4000-8000-000000000034','6e040000-0000-4000-8000-000000000043')$test$,'P0001','custody_character_already_claimed','Competing claimed character rolls back activation');
RESET ROLE;
SELECT is((SELECT count(*) FROM public.campaign_members WHERE campaign_id='6e040000-0000-4000-8000-000000000011' AND user_id='6e040000-0000-4000-8000-000000000001'),0::bigint,'Failed claim after activation leaves no membership');
SELECT is((SELECT count(*) FROM custody_private.campaign_claim_invitations WHERE id='6e040000-0000-4000-8000-000000000034' AND consumed_at IS NULL),1::bigint,'Failed claim leaves invitation unused');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='6e040000-0000-4000-8000-000000000002';
SELECT is((SELECT public.custody_unclaim_character('6e040000-0000-4000-8000-000000000011','6e040000-0000-4000-8000-000000000021',3)),4::bigint,'Later owner can voluntarily unclaim');
RESET ROLE;
SELECT is((SELECT coalesce(owner_id::text,'-')||'|'||coalesce(custodian_gm_user_id::text,'-')||'|'||custody_revision::text||'|'||created_by_user_id::text FROM public.character_sheets WHERE id='6e040000-0000-4000-8000-000000000021'),'-|6e040000-0000-4000-8000-000000000003|4|6e040000-0000-4000-8000-000000000003','Repeated custody transitions preserve provenance');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='6e040000-0000-4000-8000-000000000001';
SELECT is((SELECT public.claim_character_with_invitation('6e040000-0000-4000-8000-000000000011','6e040000-0000-4000-8000-000000000021',4,'6e040000-0000-4000-8000-000000000034','6e040000-0000-4000-8000-000000000044')),5::bigint,'Independently valid unused invitation permits claim');
RESET ROLE;
SELECT is((SELECT count(*) FROM public.campaign_members WHERE campaign_id='6e040000-0000-4000-8000-000000000011' AND user_id='6e040000-0000-4000-8000-000000000001'),1::bigint,'New valid invite activates membership');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='6e040000-0000-4000-8000-000000000003';
SELECT is((SELECT public.remove_campaign_member('6e040000-0000-4000-8000-000000000011','6e040000-0000-4000-8000-000000000001')),true,'Departure after invited claim');
RESET ROLE;
SELECT is((SELECT coalesce(owner_id::text,'-')||'|'||coalesce(custodian_gm_user_id::text,'-')||'|'||custody_revision::text||'|'||created_by_user_id::text FROM public.character_sheets WHERE id='6e040000-0000-4000-8000-000000000021'),'6e040000-0000-4000-8000-000000000001|-|6|6e040000-0000-4000-8000-000000000003','Departure preserves claimed ownership');
SELECT is((SELECT count(*) FROM public.campaign_character_sheets WHERE character_sheet_id='6e040000-0000-4000-8000-000000000021'),0::bigint,'Departure removes campaign link');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='6e040000-0000-4000-8000-000000000001';
SELECT throws_ok($test$SELECT public.custody_unclaim_character('6e040000-0000-4000-8000-000000000011','6e040000-0000-4000-8000-000000000021',6)$test$,'P0002','custody_shared_character_not_found','Personal character cannot unclaim into campaign');
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
