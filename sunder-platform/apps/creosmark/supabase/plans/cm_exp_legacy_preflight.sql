-- CM-EXP-B01: read-only legacy progression inventory, never activates characters.
-- Run only against an explicitly authorized database; return aggregate counts.
BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout='30s';
WITH candidate AS (
 SELECT s.id,s.experience_beats,s.progression_revision,s.ability_ids,s.sheet_json,
        jsonb_typeof(s.sheet_json->'experience') IS DISTINCT FROM 'object' AS missing_balance
 FROM public.character_sheets s
), denomination AS (
 SELECT c.id,k,CASE WHEN jsonb_typeof(c.sheet_json->'experience'->k)='number'
              THEN (c.sheet_json->'experience'->>k)::numeric END AS quantity,rate
 FROM candidate c CROSS JOIN (VALUES ('beats',1),('strings',10),('milestones',100),('zeniths',1000)) d(k,rate)
), totals AS (
 SELECT id,bool_or(quantity IS NULL OR quantity<0 OR quantity<>trunc(quantity)
 OR quantity>9007199254740991) AS invalid_balance,sum(quantity*rate) AS total FROM denomination GROUP BY id
), reviewed AS (
 SELECT c.*,t.invalid_balance,t.total,
  (array_position(c.ability_ids,NULL) IS NOT NULL
   OR cardinality(c.ability_ids)<>(SELECT count(DISTINCT x) FROM unnest(c.ability_ids) x)
   OR (c.sheet_json ? 'abilityIds' AND c.sheet_json->'abilityIds' IS DISTINCT FROM to_jsonb(c.ability_ids))
   OR EXISTS(SELECT 1 FROM unnest(ARRAY['ownedAbilityIds','learnedAbilityIds','acquiredAbilityIds','knownAbilityIds','abilities','knownAbilities','acquiredAbilities','progression']) a(k)
    WHERE c.sheet_json->k NOT IN ('[]'::jsonb,'{}'::jsonb,'null'::jsonb))) AS alias_review
 FROM candidate c JOIN totals t ON t.id=c.id
)
SELECT count(*) AS characters,
 count(*) FILTER(WHERE progression_revision IS NOT NULL) AS enrolled,
 count(*) FILTER(WHERE progression_revision IS NULL AND missing_balance) AS legacy_missing_balance,
 count(*) FILTER(WHERE progression_revision IS NULL AND NOT missing_balance AND invalid_balance) AS legacy_invalid_balance,
 count(*) FILTER(WHERE progression_revision IS NULL AND NOT missing_balance AND NOT invalid_balance AND total>9007199254740991) AS legacy_overflow,
 count(*) FILTER(WHERE progression_revision IS NULL AND alias_review) AS legacy_ability_review,
 count(*) FILTER(WHERE progression_revision IS NULL AND NOT missing_balance AND NOT invalid_balance AND total<=9007199254740991 AND NOT alias_review) AS eligible_for_snapshot_review
FROM reviewed;
ROLLBACK;
