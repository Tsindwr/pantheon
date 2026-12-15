# CM-EXP-B01H01A — Trusted Test kernel and Core coordination

Date: 2026-12-14
Baseline: 28d5933217810f5aa93d3867f989a3a790a8e3e7 (Engineering Checks #91 successful)
Branch: fix/creosmark-custody-security-b01
Scope: H01A isolated application kernel, no authority issuer, persistence, endpoint, browser activation or production enrollment.

## Existing Core behavior and exact gap

- packages/core/src/rolling/resolve-sunder-roll.ts: resolveObservedSunderRoll(state, observed) calls resolveVolatilityPoolFromFaces(buildVolatilityPoolState(state), observed.volatilityFaces).
- packages/core/src/rolling/resolve-volatility-pool.ts: buildPoolResult resolves canonical Perk and calls applyRerollInstruction when its result has reroll.
- packages/core/src/rolling/apply-perks.ts: rollObservedDie uses Math.random even in the observed-face path. Implode, Cleave and Drive can enter that path. Thus complete observed-face replay is currently not deterministic.
- Core returns executable Perk definitions; evidence must project to JSON without executable functions. Never hydrate an arbitrary resolve function supplied by the snapshot.
- Spite and Burn are marked manual-choice, but the current Core resolver applies them without a durable decision. Existing anchor-point description also refers to a choice, while current timing is on-kept-die and current resolver locks the base automatically. H01A preserves current executable semantics for admitted automatic perks, not a final adjudication of descriptive rules. No new gameplay policy inferred.
- Existing RollComposerFab grants user selection of mode, riskiness, extra volatility 0..6, at most one Domain and compatible Knacks. Current composer and snapshot normalization do not independently prove all selections or purchased entitlements; caller must verify authority and applicability. No new GM approval requirement is established by this kernel.

## Kernel

src/application/character-sheet/trusted-test-kernel.ts version cm-exp-h01a/0.1.0. Not imported by any browser route, HTTP endpoint, database mutation or public application barrel.
Exact TestIntent allowlist: characterId, campaignId, custodyRevision, progressionRevision, requestId, potentialKey, skillName, mode, riskiness, extraVolatility, selectedDomains, selectedKnacks. No caller actor, faces, result, bonus fields, rewards or arbitrary state.
Trusted snapshot port must provide verified actorId, exact characterId/campaignId/custodyRevision/revision/requestId, separately authorized exact intent, and authoritative persisted sheet. Matching authorizedIntent in an arbitrary object is NOT authentication; no admission provider exists. Snapshot is captured as sorted JSON before asynchronous hashing; finite JSON values, bounded arrays/nesting/size, no functions/inherited object prototypes. SHA-256 binds complete snapshot, including unrelated changes, and candidate version.
Derive all eight distinct Potentials and valid score/track values, unique selected skill, proficient selected Domain, known compatible Knacks, valid die, canonical Perk IDs/slot constraints and internally consistent Charge. Conservative review bounds: score 1..20, selected Knacks <=64, domains <=1, max 80 volatility dice, exact JSON snapshot <=1 MiB. Reject unsupported legacy records rather than normalize them into new authority. Domain proficiency and Knack compatibility are conservative admission restrictions; reconcile with existing rules before live activation. Snapshot provenance, skill/Perk/upgrade acquisition legitimacy and context authority still require trusted producer; this validator does not infer them.
Resolve via canonical buildVolatilityPoolState/getVolatilityPlan/resolveObservedSunderRoll, not parallel formulas. Reject entire selected Potential plan before entropy if any canonical assigned Perk has reroll or manual-choice timing. No selective result rejection, no patch to Core. Uses canonical Perk metadata, ignores arbitrary metadata supplied in persisted snapshot. Charge slot consistency checked. For admitted plans, outcome and all Core fields recorded in JSON projection, along with required Fallout decision, natural Crit recovery targets, Charge explosion, Beat and explosion String awards. Requirements are not applied effects; they do not implement Stress/Resistance, Recollect, conditions, recovery or Fallout commits. No credit generated.

## Private entropy contract

createTestReservationSeed: 32 random bytes via Web Crypto getRandomValues. resolveReservedTestCandidate: caller supplies exact privately retained seed (32 bytes); copied before first await. HMAC-SHA256 with seed key; each candidate word is big-endian first 32 bits of MAC over UTF-8 sorted JSON of {counter,purpose:"sunder-test-reservation-die",sides,snapshotDigest,version}. Counter starts at 0, increases for every attempted word including rejection. For sides s, accept word < floor(2^32/s)*s; result word % s + 1. Maximum 128 attempts per die, error if exhausted, no fallback. Base d20 then ordered volatility faces. No seed included in evidence. Diagnostic resolveTestCandidate can draw directly from Web Crypto or injected internal fixture entropy; MUST NOT be used for retryable gameplay. ReproduceTestEvidence independently derives candidate from stored exact observed faces and compares all fields/digest. SHA-256 integrity is NOT a signature, authentication, proof of dice origin or proof of transaction.
Pin exact Core tree/bundle digest and kernel build identity in a future durable resolver record. This candidate version alone does not prove dependency version. Store exact original JSON snapshot/intent and seed privately, never in ordinary receipt or campaign feed; future retention and deletion policy follows existing character custody, independently review seed exposure and key custody. HMAC makes stable recovery possible, not durable issuance by itself.

## Receiving Core owner handoff: CM-EXP-H01A-CORE-R01

Request coordinated additive seam, not a new game rule or silent shared package change:
1. Preserve existing resolveSunderRoll/resolveObservedSunderRoll compatibility and result semantics.
2. Introduce explicit deterministic reroll observation/entropy contract in canonical Core, covering actual reroll instruction (die type, count, pick/tie rule), initial faces and ordered reroll faces. Enforce exact count and face range, reject missing/extra reroll draws, record trace sufficient for independent reproduction. No ambient Math.random on deterministic path; legacy random wrapper may remain. Preserve current canonical tie-breaking.
3. Qualify Implode, Cleave and Drive across die types, zero dice, keep lowest/highest, natural outcome locking, Charge interactions and failures; test no fallback to ambient random and unchanged legacy behavior. Do not expose perk functions in serialized evidence.
4. Separate manual-choice Perk semantics and descriptive/executable discrepancies from deterministic entropy seam; no automatic new decisions. Return exact committed revision and Core qualification evidence before CM integrates.
No shared package modification or assignment to another agent made in H01A.

## H01B next: durable admission and settlement contract

- Reserve unique logical Test identity on current owner/campaign scope with actor and exact revisions, intent and pinned ruleset. Obtain authoritative snapshot and choose seed once in trusted execution; commit reservation before resolving; make seed and snapshot private. Resolve the same reservation on retry/recovery; reject conflicting identity reuse. No release of faces or outcome before authoritative persistence.
- Recheck current authority and exact dependency state at commit; serialize through existing character/campaign locks and progression revision. No re-randomization after conflict; if a reservation becomes stale, preserve restrictive disposition without treating it as a new Test. Avoid player-selective abandonment. Outstanding design: reservation fencing and effects requiring later choices, including departure/revocation and how to settle existing committed obligations under historical scope without granting new authority.
- Atomic commitment of verified Test evidence and unique award identity (including zero) plus applicable gameplay effects, canonical balance projection and journal. Bind original Test result to subsequent Fallout/recovery/Recollect choices; explicitly qualify pending-state recovery and blocking, no silent choice default. Charge explosion String remains separate from automatic Beat and does not imply new Loom effects.
- Preserve existing private history visibility and player presentation; render committed faces, never use physics observations as authoritative. Verify legacy behavior remains intact and full browser cutover before enrollment.
- H04/H05 creation, origin/archetype/perk and verified capacity entitlements remain dependent prerequisites to broad admission. H02/H03/H06 remaining work unchanged.
No migration, hosted operation, deployment, live Test, browser integration, production evidence issuance or modification outside CM worktree. Source-only qualification for this batch; prior database/browser evidence retained.

## Executed qualification

Core tree identity at baseline: 455b6394b7641eccaa862061bd22fdbf0aab02d7 (sunder-platform/packages/core).
Initial nine focused kernel tests passed, initial strict TypeScript found Web Crypto Uint32Array<ArrayBufferLike> vs ArrayBufferView<ArrayBuffer> mismatch. Narrowed internal entropy callback to Uint32Array<ArrayBuffer>. Added reservation repeatability, immutable capture during async work, ambient Math.random denial and independent Node crypto HMAC comparison. Final ordinary check 544/544 assertions (12 new kernel assertions), strict TypeScript exit 0, static build 11/11 routes exit 0. No dependency changes, no shared Core edit; previous database/API/browser evidence retained and not rerun for a non-wired source-only kernel. No live entropy reservation, actual participant Test, award issuance, database migration, deployment, hosted mutation or protected merge. No actual browser presentation change. Worktree staging restricted to these four CM files.
