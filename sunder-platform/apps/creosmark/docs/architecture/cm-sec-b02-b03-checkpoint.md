# CM-SEC-B02/B03 — Membership departure and custody security checkpoint

Date: 2026-12-12
Branch: fix/creosmark-custody-security-b01
Predecessor: 708ae849596b78b1af9c2e74ff0768fff35448d3
Authority: CM-ARK-R02, PO-CM-02. All deferred Product Owner decisions remain deferred.

## Implemented

- 20261212170804_cm_sec_membership_departure.sql: owner-authorized public invoker/private definer remove_campaign_member(uuid,uuid) -> boolean. Locks campaign FOR UPDATE; DELETE triggers reconcile all claimed characters of the departing user in that campaign in deterministic sheet-ID order, preserving ownership, contents and unrelated custody. False means no membership row removed by this request, not proof of a previous committed request after response loss.
- Browser direct DELETE and TRUNCATE revoked. Private trigger also rejects administrative TRUNCATE; membership identity relocation denied. Privileged row deletion remains reconciled. Existing campaign deletion owns its own reconciliation; account deletion preserves existing FK semantics. Redundant campaign-owner membership removal does not constitute loss of owner authority and therefore does not detach the owner's characters.
- Migration fails on existing stale claimed links rather than silently changing historical data. Pre-deployment inventory/reconciliation required if preflight fails.
- Assignment and detachment acquire campaign shared fence before character lock; membership checks use FOR SHARE where necessary. Unclaimed creation locks current GM authority. Existing claim campaign and membership fences retained. Private detachment rejects nullable ownership before authorization, and public wrapper delegates without relying on its own visibility.
- Departure reconciliation rejects non-READ COMMITTED transaction isolation rather than risk a stale snapshot. Canonical RPC is the ordinary application route; direct privileged DML can still abort on PostgreSQL deadlock detection and must not be treated as committed until verified. No promise of deadlock-free arbitrary administrative transaction ordering.
- Application repository/service/adapter exposes removeCampaignMember(campaignId,userId): Promise<boolean>; calls exactly one RPC, validates boolean response, propagates failures, no automatic retry. No membership management UI introduced. No new removal authority, invitation semantics, or unclaimed custodian departure policy.

## New qualification

Final database run: all 33 deployable migrations reconstructed in network-none disposable supabase_db_cm_sec_b02 on PostgreSQL image 17.6.1.054 and Node 24.14.1. 303/303 pgTAP assertions across 13 suites (269 existing, 34 new); 16/16 custody scenarios, including 8 historical scenarios with the PO-CM-02 final-state expectation superseded in the copied application harness, 7 additional concurrent cases, and one repeatable-read rejection. Five campaign creation race scenarios passed (Node runner reports 6 including parent test). Actual blocker detection; fixture removed. Earlier intermediate run 302 assertions and 15 custody scenarios also passed. Do not sum repeated regression counts.

103/103 targeted Node application assertions passed across 10 suites, including 6 new membership adapter assertions. No app-wide build or Astro typecheck executed; the dedicated worktree lacks installed dependencies. Used temporary Node module resolution hook to read the existing installed TypeScript package without modifying the original dependency tree; removed hook. Initial tests without dependency resolution failed module resolution; first hook invocation failed Windows absolute-path URL parsing, corrected with file URL. Tests then passed. The new test is registered in the app check script. Historical dirty CM-ABIL pricing changes are not included in this worktree.

## B01-C: direct publication candidate rejected

Actual full local Supabase Realtime stack rebuilt with departure migration (before the final administrative truncate guard, which is separately qualified in final SQL run). Node 24.14.1, CLI 2.122.0, SDK 2.105.4, Realtime 2.147.1, GoTrue 2.197.0, Kong 2.8.1, PostgREST 16.5, PostgreSQL 17.11.0.006. Ten existing SQL privacy assertions passed. Actual INSERT delivery and query visibility, reconnect and new removal RPC revocation passed. Unfiltered DELETE subscribers received both synthetic Self and GM roll primary keys: author, GM, other player, outsider, anonymous. Positive controls for author and authorized players succeeded; actual rows deleted by their author. This proves identifier/existence disclosure, not full contents. Fixture removed. Do not deploy the direct roll_events publication candidate in supabase/plans. Test runner still intentionally uses it in its disposable environment to reproduce the defect. Diagnostic success is not privacy acceptance.

Next secure transport candidate: server-derived per-recipient private Broadcast invalidation, no direct publication of sensitive roll rows; existing RLS authoritative for fetching roll details. Evaluate private namespace authorization, reject forged subscriptions and client publishing, current recipient authority, delayed delivery and reconnect, auth changes, subscription lifetime, no disclosure on deletes, safe removal of any existing roll_events publication membership without affecting unrelated tables. This is a proposed engineering direction, not yet implemented or accepted. Preserve ability to read historical rolls via existing RLS. Source: https://supabase.com/docs/guides/realtime/postgres-changes#receive-old-records and https://supabase.com/docs/guides/realtime/subscribing-to-database-changes.

## Remaining gates

- B01 transport replacement and adversarial acceptance remain outstanding. No direct publication deployment.
- B04: verified invitation persistence/atomic claim and owner-initiated unclaim, with common custody fences; do not invent invitation/rejoin authority or unclaimed custodian departure policy. May proceed independently of B01 transport.
- Progression transaction persistence and Loom remain CM-EXP responsibilities.
- No hosted inspection/mutation, deployment, protected branch merge, credential or automation change. Original CM-ABIL and ARK-PTN worktrees not modified. No historical integration harness edits. Feature branch is not a release.
