-- Disposable pgTAP regression, using synthetic identities only.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT plan(10);
INSERT INTO auth.users(id,email) VALUES
 ('4a040000-0000-4000-8000-000000000001','ark04-roller@example.invalid'),
 ('4a040000-0000-4000-8000-000000000002','ark04-gm@example.invalid'),
 ('4a040000-0000-4000-8000-000000000003','ark04-player@example.invalid'),
 ('4a040000-0000-4000-8000-000000000004','ark04-outsider@example.invalid');
INSERT INTO public.campaigns(id,owner_id,name) VALUES
 ('4a040000-0000-4000-8000-000000000010','4a040000-0000-4000-8000-000000000002','ARK 04 privacy fixture');
INSERT INTO public.campaign_members(campaign_id,user_id,role) VALUES
 ('4a040000-0000-4000-8000-000000000010','4a040000-0000-4000-8000-000000000001','player'),
 ('4a040000-0000-4000-8000-000000000010','4a040000-0000-4000-8000-000000000002','gm'),
 ('4a040000-0000-4000-8000-000000000010','4a040000-0000-4000-8000-000000000003','player');
INSERT INTO public.character_sheets(id,owner_id,created_by_user_id,name,sheet_json) VALUES
 ('4a040000-0000-4000-8000-000000000020','4a040000-0000-4000-8000-000000000001','4a040000-0000-4000-8000-000000000001','Roller','{}'),
 ('4a040000-0000-4000-8000-000000000021','4a040000-0000-4000-8000-000000000002','4a040000-0000-4000-8000-000000000002','GM','{}');
INSERT INTO public.campaign_character_sheets(campaign_id,character_sheet_id) VALUES
 ('4a040000-0000-4000-8000-000000000010','4a040000-0000-4000-8000-000000000020'),
 ('4a040000-0000-4000-8000-000000000010','4a040000-0000-4000-8000-000000000021');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '4a040000-0000-4000-8000-000000000001';
SELECT lives_ok($$INSERT INTO public.roll_events(campaign_id,character_sheet_id,author_user_id,character_name,skill_test_label,visibility,base_d20,final_success_level,roll_json)
SELECT '4a040000-0000-4000-8000-000000000010','4a040000-0000-4000-8000-000000000020',auth.uid(),'Roller','ARK04',v,10,'fixture','{}'
FROM unnest(ARRAY['self','gm','everyone']::public.roll_visibility[]) v$$,'Author can insert all three visibility modes');
SELECT is((SELECT count(*) FROM public.roll_events WHERE skill_test_label='ARK04'),3::bigint,'Roller sees all own rolls');
SET LOCAL request.jwt.claim.sub = '4a040000-0000-4000-8000-000000000002';
SELECT is((SELECT count(*) FROM public.roll_events WHERE skill_test_label='ARK04' AND visibility='self'),0::bigint,'GM cannot read another author self roll');
SELECT is((SELECT count(*) FROM public.roll_events WHERE skill_test_label='ARK04' AND visibility='gm'),1::bigint,'GM can read to-GM roll');
SELECT is((SELECT count(*) FROM public.roll_events WHERE skill_test_label='ARK04' AND visibility='everyone'),1::bigint,'GM can read everyone roll');
SELECT lives_ok($$INSERT INTO public.roll_events(campaign_id,character_sheet_id,author_user_id,character_name,skill_test_label,visibility,base_d20,final_success_level,roll_json)
VALUES('4a040000-0000-4000-8000-000000000010','4a040000-0000-4000-8000-000000000021',auth.uid(),'GM','ARK04-GM','self',10,'fixture','{}')$$,'GM can insert own self roll');
SELECT is((SELECT count(*) FROM public.roll_events WHERE skill_test_label='ARK04-GM'),1::bigint,'GM can read own self roll');
SET LOCAL request.jwt.claim.sub = '4a040000-0000-4000-8000-000000000003';
SELECT is((SELECT count(*) FROM public.roll_events WHERE skill_test_label LIKE 'ARK04%'),1::bigint,'Other player sees only everyone roll');
SET LOCAL request.jwt.claim.sub = '4a040000-0000-4000-8000-000000000004';
SELECT is((SELECT count(*) FROM public.roll_events WHERE skill_test_label LIKE 'ARK04%'),0::bigint,'Nonmember sees no rolls');
RESET ROLE;
SET LOCAL ROLE anon;
SELECT is((SELECT count(*) FROM public.roll_events WHERE skill_test_label LIKE 'ARK04%'),0::bigint,'Anonymous role sees no rolls');
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
