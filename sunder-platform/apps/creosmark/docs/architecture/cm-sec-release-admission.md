# CM-SEC release admission and rollback procedure

Status: proposed operational procedure. Neither this document nor a successful engineering test authorizes hosted changes or deployment.

## Boundaries
- CM owns custody, membership, invitation acceptance and roll transport; CM-ABIL owns Ability pricing and publication. ArkProtocol remains a separate infrastructure initiative.
- Source/build/fixture qualification is not deployment approval. Require exact approved release revision, passing aggregate CI, meaningful source-inclusive TypeScript qualification, resolved product decisions for any exposed invitation flow, and explicit Product Owner authorization.
- The browser diagnostic is reproducible via pnpm --filter @sunderttrpg/creosmark check:browser-types. Do not treat the existing Astro check result of zero files as source coverage.

## Preflight (read only)
With separate authorization, identify the exact hosted database/project, service versions, migration history and configured public/private Realtime exposure. Execute supabase/plans/cm_sec_release_preflight.sql only against the approved target, never by default or through a guessed link. It executes within a read-only transaction and returns catalog identifiers and counts rather than player records. Inspect installed Realtime authorization policies (including role inheritance and other policies on messages) and publication membership, service support for private Broadcast, Realtime message retention and resource limits. Verify B02 custody reconciliation and B05 roll publication preconditions. Unexpected roll publication or missing Realtime prerequisites is a stop condition, not an instruction to widen grants. Existing historical rolls without current attachment or author membership are expected in some legitimate cases; do not delete them. Stale claimed custody links and missing owner memberships require explicit reconciliation review; missing legacy creator provenance blocks unclaim for those sheets. Review data backup and restore evidence before migration.

## Operational execution (only after approval)
1. Record exact release SHA/tree, migration hashes, preflight outputs, authorized execution identity and release authorization. Ensure a tested restore point, document rollback owners and scope. Check existing clients and agree a coordinated maintenance window for database/client compatibility.
2. Apply approved migrations in order. Never copy the rejected direct publication candidate from supabase/plans to a hosted migration path. No service keys in browser builds.
3. Verify postmigration catalog: no roll_events publication; both cm_roll_authority_guard and cm_roll_history_changed active; RLS and recipient namespace policies present. Recheck counts and migration history. Qualify appropriate synthetic production smoke only if separately authorized; do not use real player rolls as fixtures.
4. Publish the matching approved application build, verify asset/version consistency and current sessions. Review errors, latency, recipient fanout and read load with authorized monitoring. Do not report production ready if any gate is unresolved.

## Failure and recovery
- Failed migration should abort; do not bypass locks, triggers or RLS. Stop on drift, lock failure or unexpected policy/publication. Record exact transaction status before deciding recovery.
- Do not restore the rejected raw roll publication as rollback. If Realtime is unavailable, retain authoritative history queries and periodic refresh; do not trust payload data. A prior client relying solely on raw CDC will not receive live inserts, so assess client rollback compatibility before rollback.
- Never undo committed claim/unclaim/departure outcomes by reversing migrations mechanically; preserve ownership, revision and receipt evidence. Data restoration can discard later legitimate writes; requires separate recovery authority and reconciliation plan.
- Migration rollback scripts or compensating migrations must be separately authored, reviewed, qualified and approved against actual hosted state. No automatic recovery or credentials provisioning.
- B04 invitation issuance and delivery still deferred; browser has no issuance capability. No new GM roll authority: B06 requires actual owned, attached character and current campaign membership, matching the established owner-only write boundary. No progression or resolved Test integrity guarantees are introduced by transport acceptance; CM-EXP owns future authoritative progression transactions.

## Evidence
Use the CM-SEC checkpoints and exact GitHub workflow revisions. Preserve historic failures #80, #81, #82 and #84 as inherited CM-ABIL pricing defects. Correction source 3aae63b3bb6640299bcf07550dc8255a8259909e independently passed #83; security branch integrates via provenance-preserving cherry-pick. A subsequent green existing CI does not erase the separate TypeScript coverage gap or operational gates.
