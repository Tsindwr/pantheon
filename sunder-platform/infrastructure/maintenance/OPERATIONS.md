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
