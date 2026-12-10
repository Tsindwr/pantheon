# Pantheon Operational Contracts

Protocol: PTN-AE-B00-04A / Version 1

## Purpose and boundaries

This batch formalizes contracts for operational integration. It does not
select assignments, run jobs, change schedules, authorize new work or enable
ordinary maintenance. AE-B00-04B will implement lifecycle coordination;
AE-B00-04C will require separate reviewed activation.

Use operations-v1.json as the versioned registry of capability claims,
authorization boundaries, dependency order, budgets and acceptance criteria.
The current registry is disabled; both integration assignments require
explicit owner authorization. Registry entries and Skills do not grant authority.

The registry is restricted to the maintenance worktree, existing branch and
these two integration assignments. Allowed paths are exact files relative
to the maintenance directory, not globs or arbitrary commands.
No production, protected branch integration, private patch publication,
credential provisioning or destructive operations are granted. All existing
ENGINEERING-PROTOCOL.md boundaries remain binding. These are cooperative
controls, not a sandbox or replacement for tool permissions.

## Versioned protocol

DESKTOP-COMMANDER.md contains the operator-supplied embedded adaptation.
Keep its version and digest tied to the registry and reviewed worker prompt.
Native Skill availability is not required. Do not silently synchronize a
changed Skill. Review and validate version changes before updating prompts.

## Qualification acceptance

Local journal completion alone is insufficient. The reviewing session
corroborates it against actual scheduler history. The private acceptance
record binds the completed journal, qualified commit, accepted exercise
digest, distinct session labels, run identifiers and time windows, estimated
request counts, and reviewed contract/protocol digests.

The record is written once under the existing engineering lease after
checking a clean tracked tree and the private publication boundary.
It resides as operations-qualification-v1.json in worktree Git administrative
storage. The reviewing session supplies scheduler history; the CLI checks
consistency but does not independently authenticate it.
The qualification baseline must be an ancestor of the current commit, and
the qualification implementation must be unchanged. A new commit does not
rewrite historical evidence. Changes to the journal, protocol, registry or
qualification implementation require explicit review; no automatic reset
or replacement is provided.

The ordinary engineering checkpoint remains authoritative for current
implementation. Historical acceptance and validation records must not be
represented as current evidence after their input digest or HEAD changes.
Retain the preceding checkpoint privately when advancing it.

## CLI

From the authorized repository root:

    node sunder-platform/infrastructure/maintenance/scripts/operations.mjs contracts
    node sunder-platform/infrastructure/maintenance/scripts/operations.mjs status

Both are inspections. Status reports disabled activation even when
qualification is accepted. A missing or inconsistent acceptance is not
authorization to execute.

The explicit acceptance operation requires the existing lease token and
base64-encoded JSON scheduler review. The review contains version 1,
baseline and six ordered runs (E02, E03, E04, E05A, E05B, E06). Each run
contains experiment, runId, startedAt, completedAt, status ("completed"),
session (null for E02/E03), and requests. Do not publish real run IDs,
session labels, journal or acceptance files. Acceptance does not call the
scheduler or launch maintenance.

## Acceptance and future handoff

Use the registered operational-contracts validation suite. Test invalid
authority, unknown capabilities, dependency cycles, path escapes, budget
overflow, inconsistent scheduler history, journal mismatches and incomplete
acceptance. Existing tests must continue to pass. Do not change scheduling.

AE-B00-04B must add lifecycle and pending identifier semantics using the
existing ownership and evidence mechanisms; do not create a second
independent lease or enable concurrent mutation. AE-B00-04C requires a
separate owner-approved pilot with actual scheduler evidence.

## AE-B00-04B: Assignment coordination

The assignment coordinator adds a private, versioned event ledger in
the worktree administrative directory (assignments-v1.json). It replays
the recorded lifecycle on inspection and serializes changes using the
existing engineering lease and operation lock. There is no second
ownership mechanism and no external coordination service.

Inspect the recommended assignment and its current phase:

    node sunder-platform/infrastructure/maintenance/scripts/operations.mjs assignment-status

A recommendation is not permission. The coordinator requires accepted
qualification, an accepted predecessor checkpoint, a matching existing
lease and an explicit owner authorization reference. During this batch,
only the interactive 04B assignment is enabled for lifecycle transitions.
04C remains blocked until its separate supervised activation review.

Submit a lifecycle event through:

    node sunder-platform/infrastructure/maintenance/scripts/operations.mjs assignment-event --token TOKEN --event-base64 BASE64

BASE64 is UTF-8 JSON for one event. Keep the token private. The coordinator
generates its event time, lease identifier, baseline and completion
evidence; callers must not supply these fields.

Each event includes type, session (a distinct session identifier), and
requests (estimated cumulative attempted desktop calls for that session).
Additional fields by event type:

- start: assignment, ownerReference. Begin at the clean accepted baseline.
- prepare: operationId, action, paths, suite. Persist a unique intent
  before the external operation. Edit paths must be exact contract paths;
  other actions use an empty array. Only validation has a non-null suite.
- observe: operationId, previous, reference. Record the provider handle,
  either {kind:"call",id:"UUID"} or {kind:"process",id:1234}. The initial
  previous value is null. A call can resolve to a process; a process
  identifier cannot be arbitrarily replaced.
- settle: operationId, reference, terminal, code, reviewed, note. Record
  observed termination and the real exit code. The reference must match,
  or be null for a synchronous result. Never invent an exit code. If an
  interrupted operation has no retrievable result, leave it pending until
  the operator can reconcile the outcome with sufficient actual evidence.
- yield: note. Pause a running assignment only when no intent is pending.
- resume: ownerReference, reviewed. Requires a distinct session and lease
  and explicit review of prior ownership; preserves unresolved intent.
  The coordinator never releases or deletes an interrupted lease or lock.
- complete: no additional fields. Requires a clean tracked tree, scoped
  linear commit history, preserved private publication boundary, and
  fresh passing registered evidence under the current lease and revision.
  If push is within the assignment, the expected origin tracking revision
  must match. Verify the actual remote revision separately before closure.
- adopt: assignment, ownerReference. One-time reviewed installation
  adoption for 04B itself, with the same completion requirements and an
  honest total request estimate. The resulting record explicitly says
  reviewed-bootstrap-adoption, not coordinated execution. It does not
  pretend that the coordinator was installed before its own implementation.

The lifecycle is cooperative, not a sandbox: the caller supplies observed
provider results and owner references. A pending intent blocks a second
prepare or completion; recording an outcome remains allowed when a session
exceeds its request ceiling so that evidence is not discarded. Starting
another operation beyond the budget is rejected. Never reissue an
unresolved mutation. A successful terminal result alone does not complete
the assignment: the current registered suites must independently pass.

The registry and embedded protocol are unchanged by this integration.
Their existing acceptance remains bound to their exact digests. The
assignment ledger is distinct from the qualification journal and the
ordinary checkpoint. Completion is historical evidence tied to its commit,
not a claim that validation will remain current after later edits.
