-- CM-SEC-B02/B03: authoritative departure and private function regression.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT plan(34);
INSERT INTO auth.users(id,email) VALUES ('6e020000-0000-4000-8000-000000000001','cmsec0@example.invalid'),
('6e020000-0000-4000-8000-000000000002','cmsec1@example.invalid'),
('6e020000-0000-4000-8000-000000000003','cmsec2@example.invalid'),
('6e020000-0000-4000-8000-000000000004','cmsec3@example.invalid');
INSERT INTO public.campaigns(id,owner_id,name) VALUES ('6e020000-0000-4000-8000-000000000011','6e020000-0000-4000-8000-000000000003','First'),
('6e020000-0000-4000-8000-000000000012','6e020000-0000-4000-8000-000000000004','Second');
INSERT INTO public.campaign_members(campaign_id,user_id,role) VALUES ('6e020000-0000-4000-8000-000000000011','6e020000-0000-4000-8000-000000000003','gm'),
('6e020000-0000-4000-8000-000000000011','6e020000-0000-4000-8000-000000000001','player'),
('6e020000-0000-4000-8000-000000000011','6e020000-0000-4000-8000-000000000002','gm'),
('6e020000-0000-4000-8000-000000000012','6e020000-0000-4000-8000-000000000004','gm'),
('6e020000-0000-4000-8000-000000000012','6e020000-0000-4000-8000-000000000001','player');
INSERT INTO public.character_sheets(id,owner_id,created_by_user_id,name,sheet_json) VALUES ('6e020000-0000-4000-8000-000000000021','6e020000-0000-4000-8000-000000000001','6e020000-0000-4000-8000-000000000001','One','{"experience":17}'),
('6e020000-0000-4000-8000-000000000022','6e020000-0000-4000-8000-000000000001','6e020000-0000-4000-8000-000000000001','Two','{"experience":35}'),
('6e020000-0000-4000-8000-000000000023','6e020000-0000-4000-8000-000000000001','6e020000-0000-4000-8000-000000000001','Other campaign','{}'),
('6e020000-0000-4000-8000-000000000024','6e020000-0000-4000-8000-000000000002','6e020000-0000-4000-8000-000000000002','Other player','{}'),
('6e020000-0000-4000-8000-000000000025','6e020000-0000-4000-8000-000000000001','6e020000-0000-4000-8000-000000000001','Personal','{}'),
('6e020000-0000-4000-8000-000000000026','6e020000-0000-4000-8000-000000000002','6e020000-0000-4000-8000-000000000002','Overflow','{}'),
('6e020000-0000-4000-8000-000000000027','6e020000-0000-4000-8000-000000000003','6e020000-0000-4000-8000-000000000003','Owner sheet','{}');
UPDATE public.character_sheets SET custody_revision=1 WHERE id IN ('6e020000-0000-4000-8000-000000000021','6e020000-0000-4000-8000-000000000022','6e020000-0000-4000-8000-000000000023','6e020000-0000-4000-8000-000000000024','6e020000-0000-4000-8000-000000000027');
INSERT INTO public.campaign_character_sheets(campaign_id,character_sheet_id) VALUES ('6e020000-0000-4000-8000-000000000011','6e020000-0000-4000-8000-000000000021'),
('6e020000-0000-4000-8000-000000000011','6e020000-0000-4000-8000-000000000022'),
('6e020000-0000-4000-8000-000000000012','6e020000-0000-4000-8000-000000000023'),
('6e020000-0000-4000-8000-000000000011','6e020000-0000-4000-8000-000000000024'),
('6e020000-0000-4000-8000-000000000011','6e020000-0000-4000-8000-000000000027');
CREATE TEMP TABLE cmsec_unclaimed(id uuid);
GRANT ALL ON cmsec_unclaimed TO authenticated;
SELECT ok(NOT has_table_privilege('authenticated','public.campaign_members','DELETE'), 'Direct browser removal revoked');
SELECT ok(NOT has_table_privilege('authenticated','public.campaign_members','TRUNCATE'), 'Browser cannot truncate roster');
SELECT ok(NOT has_function_privilege('anon','public.remove_campaign_member(uuid,uuid)','EXECUTE'), 'Anonymous departure unavailable');
SELECT ok(NOT has_function_privilege('authenticated','custody_private.reconcile_departed_member()','EXECUTE'), 'Trigger implementation not executable');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '6e020000-0000-4000-8000-000000000001';
SELECT throws_ok($test$SELECT public.remove_campaign_member('6e020000-0000-4000-8000-000000000011','6e020000-0000-4000-8000-000000000001')$test$, '42501', 'custody_campaign_owner_required', 'Member cannot independently remove membership');
SELECT throws_ok($test$DELETE FROM public.campaign_members WHERE campaign_id='6e020000-0000-4000-8000-000000000011' AND user_id='6e020000-0000-4000-8000-000000000001'$test$, '42501', NULL, 'Direct removal fails closed');
RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '6e020000-0000-4000-8000-000000000002';
SELECT throws_ok($test$SELECT public.remove_campaign_member('6e020000-0000-4000-8000-000000000011','6e020000-0000-4000-8000-000000000001')$test$, '42501', 'custody_campaign_owner_required', 'Nonowner GM removal not newly authorized');
RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '6e020000-0000-4000-8000-000000000003';
INSERT INTO cmsec_unclaimed SELECT public.custody_create_unclaimed_character('6e020000-0000-4000-8000-000000000011','Unclaimed','','','',1,ARRAY[]::uuid[],'{}');
SELECT is((SELECT public.remove_campaign_member('6e020000-0000-4000-8000-000000000011','6e020000-0000-4000-8000-000000000001')), true, 'Owner removes member');
SELECT is((SELECT public.remove_campaign_member('6e020000-0000-4000-8000-000000000011','6e020000-0000-4000-8000-000000000001')), false, 'Repeat removal is no-op');
RESET ROLE;
SELECT is((SELECT s.owner_id::text||'|'||s.custody_revision::text||'|'||coalesce(l.campaign_id::text,'personal') FROM public.character_sheets s LEFT JOIN public.campaign_character_sheets l ON l.character_sheet_id=s.id WHERE s.id='6e020000-0000-4000-8000-000000000021'), '6e020000-0000-4000-8000-000000000001|2|personal', 'First character detached');
SELECT is((SELECT s.owner_id::text||'|'||s.custody_revision::text||'|'||coalesce(l.campaign_id::text,'personal') FROM public.character_sheets s LEFT JOIN public.campaign_character_sheets l ON l.character_sheet_id=s.id WHERE s.id='6e020000-0000-4000-8000-000000000022'), '6e020000-0000-4000-8000-000000000001|2|personal', 'Second character detached');
SELECT is((SELECT s.owner_id::text||'|'||s.custody_revision::text||'|'||coalesce(l.campaign_id::text,'personal') FROM public.character_sheets s LEFT JOIN public.campaign_character_sheets l ON l.character_sheet_id=s.id WHERE s.id='6e020000-0000-4000-8000-000000000023'), '6e020000-0000-4000-8000-000000000001|1|6e020000-0000-4000-8000-000000000012', 'Other campaign unchanged');
SELECT is((SELECT s.owner_id::text||'|'||s.custody_revision::text||'|'||coalesce(l.campaign_id::text,'personal') FROM public.character_sheets s LEFT JOIN public.campaign_character_sheets l ON l.character_sheet_id=s.id WHERE s.id='6e020000-0000-4000-8000-000000000024'), '6e020000-0000-4000-8000-000000000002|1|6e020000-0000-4000-8000-000000000011', 'Other owner unchanged');
SELECT is((SELECT s.owner_id::text||'|'||s.custody_revision::text||'|'||coalesce(l.campaign_id::text,'personal') FROM public.character_sheets s LEFT JOIN public.campaign_character_sheets l ON l.character_sheet_id=s.id WHERE s.id='6e020000-0000-4000-8000-000000000025'), '6e020000-0000-4000-8000-000000000001|0|personal', 'Personal character unchanged');
SELECT is((SELECT sheet_json->>'experience' FROM public.character_sheets WHERE id='6e020000-0000-4000-8000-000000000021'), '17', 'Sheet content retained');
SELECT is((SELECT count(*) FROM public.campaign_members WHERE campaign_id='6e020000-0000-4000-8000-000000000011' AND user_id='6e020000-0000-4000-8000-000000000001'), 0::bigint, 'Membership gone');
SELECT is((SELECT count(*) FROM public.campaign_members WHERE campaign_id='6e020000-0000-4000-8000-000000000012' AND user_id='6e020000-0000-4000-8000-000000000001'), 1::bigint, 'Other membership retained');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '6e020000-0000-4000-8000-000000000001';
SELECT throws_ok($test$SELECT public.custody_assign_character('6e020000-0000-4000-8000-000000000011','6e020000-0000-4000-8000-000000000021',2)$test$, '42501', 'custody_membership_required', 'Departed owner cannot reattach');
SELECT throws_ok($test$SELECT public.custody_claim_character('6e020000-0000-4000-8000-000000000011',(SELECT id FROM cmsec_unclaimed),0)$test$, '42501', 'custody_membership_required', 'Departed member cannot claim');
SELECT throws_ok($test$SELECT custody_private.custody_detach_character('6e020000-0000-4000-8000-000000000011',(SELECT id FROM cmsec_unclaimed),0)$test$, '42501', 'custody_unclaimed_cannot_detach', 'Direct private invocation rejects unclaimed without relying on wrapper');
RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '6e020000-0000-4000-8000-000000000003';
SELECT throws_ok($test$SELECT custody_private.custody_detach_character('6e020000-0000-4000-8000-000000000011',(SELECT id FROM cmsec_unclaimed),0)$test$, '42501', 'custody_unclaimed_cannot_detach', 'GM cannot detach unclaimed through private function');
SELECT is((SELECT public.remove_campaign_member('6e020000-0000-4000-8000-000000000011','6e020000-0000-4000-8000-000000000003')), true, 'Redundant owner membership removal is allowed');
RESET ROLE;
SELECT is((SELECT s.owner_id::text||'|'||s.custody_revision::text||'|'||coalesce(l.campaign_id::text,'personal') FROM public.character_sheets s LEFT JOIN public.campaign_character_sheets l ON l.character_sheet_id=s.id WHERE s.id='6e020000-0000-4000-8000-000000000027'), '6e020000-0000-4000-8000-000000000003|1|6e020000-0000-4000-8000-000000000011', 'Campaign owner authority remains; owner character retained');
SELECT is((SELECT count(*) FROM public.campaign_character_sheets WHERE character_sheet_id=(SELECT id FROM cmsec_unclaimed)), 1::bigint, 'Unclaimed link retained');
SELECT throws_ok($test$UPDATE public.campaign_members SET user_id='6e020000-0000-4000-8000-000000000004' WHERE campaign_id='6e020000-0000-4000-8000-000000000011' AND user_id='6e020000-0000-4000-8000-000000000002'$test$, '42501', 'custody_membership_identity_immutable', 'Membership cannot be relocated by update');
UPDATE public.character_sheets SET custody_revision=9223372036854775807 WHERE id='6e020000-0000-4000-8000-000000000026';
INSERT INTO public.campaign_character_sheets(campaign_id,character_sheet_id) VALUES ('6e020000-0000-4000-8000-000000000011','6e020000-0000-4000-8000-000000000026');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '6e020000-0000-4000-8000-000000000003';
SELECT throws_ok($test$SELECT public.remove_campaign_member('6e020000-0000-4000-8000-000000000011','6e020000-0000-4000-8000-000000000002')$test$, '22003', 'custody_revision_overflow', 'Overflow aborts entire departure');
RESET ROLE;
SELECT is((SELECT s.owner_id::text||'|'||s.custody_revision::text||'|'||coalesce(l.campaign_id::text,'personal') FROM public.character_sheets s LEFT JOIN public.campaign_character_sheets l ON l.character_sheet_id=s.id WHERE s.id='6e020000-0000-4000-8000-000000000024'), '6e020000-0000-4000-8000-000000000002|1|6e020000-0000-4000-8000-000000000011', 'Rollback restores previously detached character');
SELECT is((SELECT s.owner_id::text||'|'||s.custody_revision::text||'|'||coalesce(l.campaign_id::text,'personal') FROM public.character_sheets s LEFT JOIN public.campaign_character_sheets l ON l.character_sheet_id=s.id WHERE s.id='6e020000-0000-4000-8000-000000000026'), '6e020000-0000-4000-8000-000000000002|9223372036854775807|6e020000-0000-4000-8000-000000000011', 'Overflow character unchanged');
SELECT is((SELECT count(*) FROM public.campaign_members WHERE campaign_id='6e020000-0000-4000-8000-000000000011' AND user_id='6e020000-0000-4000-8000-000000000002'), 1::bigint, 'Rollback retains membership');
UPDATE public.character_sheets SET custody_revision=1 WHERE id='6e020000-0000-4000-8000-000000000026';
DELETE FROM public.campaign_members WHERE campaign_id='6e020000-0000-4000-8000-000000000011' AND user_id='6e020000-0000-4000-8000-000000000002';
SELECT is((SELECT s.owner_id::text||'|'||s.custody_revision::text||'|'||coalesce(l.campaign_id::text,'personal') FROM public.character_sheets s LEFT JOIN public.campaign_character_sheets l ON l.character_sheet_id=s.id WHERE s.id='6e020000-0000-4000-8000-000000000024'), '6e020000-0000-4000-8000-000000000002|2|personal', 'Privileged deletion reconciles first character');
SELECT is((SELECT s.owner_id::text||'|'||s.custody_revision::text||'|'||coalesce(l.campaign_id::text,'personal') FROM public.character_sheets s LEFT JOIN public.campaign_character_sheets l ON l.character_sheet_id=s.id WHERE s.id='6e020000-0000-4000-8000-000000000026'), '6e020000-0000-4000-8000-000000000002|2|personal', 'Privileged deletion reconciles second character');
DELETE FROM public.campaigns WHERE id='6e020000-0000-4000-8000-000000000011';
SELECT is((SELECT s.owner_id::text||'|'||s.custody_revision::text||'|'||coalesce(l.campaign_id::text,'personal') FROM public.character_sheets s LEFT JOIN public.campaign_character_sheets l ON l.character_sheet_id=s.id WHERE s.id='6e020000-0000-4000-8000-000000000027'), '6e020000-0000-4000-8000-000000000003|2|personal', 'Campaign deletion increments claimed revision once');
SELECT is((SELECT count(*) FROM public.character_sheets WHERE id=(SELECT id FROM cmsec_unclaimed)), 0::bigint, 'Campaign deletion retains existing unclaimed deletion behavior');
SELECT throws_ok($test$TRUNCATE TABLE public.campaign_members$test$, '42501', 'custody_membership_truncate_forbidden', 'Privileged truncate cannot bypass reconciliation');
SELECT * FROM finish();
ROLLBACK;
