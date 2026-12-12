# CM-SEC-B01 — Roll privacy and Realtime acceptance checkpoint

Date: 2026-12-12
Branch: fix/creosmark-custody-security-b01
Base: 6ae5a2ce68663c11f6183873d0c7a8eba173f6a4
Status: INSERT and query acceptance passed in a disposable full Supabase stack; overall privacy acceptance incomplete. Do not deploy the candidate or merge this branch as a release.

## Evidence
- Historical ARK-PTN-04: 269 pgTAP assertions, eight custody races, five campaign creation races and 20 synthetic publication compatibility tests; not rerun here.
- R01: 10 SQL privacy assertions and 13 pricing tests; prior evidence only.
- B01: two fresh full local Supabase fixture runs each passed the same ten SQL privacy assertions. First actual delivery attempt timed out on the Everyone positive control, so it established no delivery privacy.
- Second run: bounded distinct Everyone markers after channel join. Probe 1 delivered to player only; a subsequent common marker arrived for author, GM and player. Actual INSERT delivery and historical query visibility passed for author, GM, player, outsider and anonymous; independent second campaign positive controls passed; player reconnect passed; membership revocation on live subscription and after reconnect passed. The test exited 0. Fixture stop/removal confirmed.
- Node 24.14.1, Supabase CLI 2.122.0, SDK 2.105.4 (existing installed app dependency), Realtime 2.147.1, GoTrue 2.197.0, Kong 2.8.1, PostgREST 16.5 and PostgreSQL image 17.11.0.006 (CLI-selected, not historical 17.6.1.054). No hosted or original local DB writes.
- Setup failures: migration generator created its empty file but stalled; targeted generator process stopped. First fixture startup registry prefix resolved a nonexistent image; corrected prefix to public.ecr.aws. Initial runner creation command had PowerShell nested here-string parse failure; repaired. Initial runner invocation failed on informational CLI stderr; corrected native command handling. No permanent execution policy change.
- After the passing run, test renamed from .test.mjs to .acceptance.mjs to avoid generic Node test discovery. Candidate moved outside deployable migrations; runner explicitly copies it into its temporary fixture. These path/runner adjustments are syntax-checked but the full stack was not rerun after them.

## Candidate and remaining privacy gate
The qualified candidate is supabase/plans/20261212165710_roll_events_realtime_publication.sql. It establishes roll_events membership in supabase_realtime without changing other publication members or global publication settings. It is deliberately outside supabase/migrations pending acceptance of the broader subscription surface. The fixture runner applies it only to a disposable stack.

Supabase documents DELETE events cannot use row RLS and can expose deleted row primary keys even when RLS is enabled: https://supabase.com/docs/guides/realtime/postgres-changes#receive-old-records . The application subscribes only to INSERT, but a client may create its own subscription. No DELETE delivery test executed here; treat identifier/existence leakage as an open security concern, not a reproduced leak. Do not silently change deletion permissions, global publication settings, or introduce a second authorization system. Next: qualify unfiltered DELETE subscriptions with an author positive control and restricted viewers, then choose an application-owned transport that does not expose private roll identifiers if necessary. Include readiness and publication configuration checks. Realtime publication is not recommended for deployment until this is resolved.

## Reproduction
Run scripts/qualify-roll-realtime.ps1 with explicit Supabase CLI executable/shim and Node 24 executable. Use an installed workspace SDK or provide -SdkPackage with an absolute path to the app package.json. Runner creates a fresh temp project cmsecb01rt on ports 55421/55422, checks existing fixture resources, copies committed migrations plus candidate, disables seeds, starts only required services, creates synthetic identities, runs pgTAP and actual Realtime/REST checks, and stops only its disposable project. No real credentials, seed data or hosted connection. The test itself accepts only the fixed local API and named fixture DB/gateway ports. Supabase CLI publishes local fixture ports; run on a trusted local development machine. Keep fixture keys out of output. The test's final REALTIME_QUALIFIED marker refers only to the implemented INSERT/query/reconnect/revocation checks, not the overall privacy gate.

## Coordination
Original CM-ABIL worktree and ARK-PTN integration worktree remain independent. Copy of CM-ARK-R02 is included as authority baseline for B02. B02 can proceed independently of transport selection: membership departure must detach owned characters and increment custody revisions atomically, and preserve historical claim-race evidence while updating the superseded expected state. No deployment, hosted mutations, publication of artifacts, protected merge, automation or new approval decisions.
