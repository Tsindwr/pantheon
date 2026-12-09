# Engineering Checkpoint

## Authoritative checkpoint

The current execution checkpoint is stored in the Git administrative
directory associated with the active maintenance worktree.

It is not stored in tracked repository content.

Retrieve it with:

node sunder-platform/infrastructure/maintenance/scripts/bootstrap.mjs state

The result includes:

- Repository identity.
- Active branch.
- Current commit.
- Working tree changes.
- Active session ownership.
- Interrupted operation status.
- Latest checkpoint.
- Registered validation summaries.

## Checkpoint statuses

progress

Implementation or inspection has produced meaningful progress, but
the intended validation boundary has not yet been reached.

validated

The registered validation suite passed and its evidence matches the
current lease, commit and registered input digest.

blocked

A verified limitation prevents the intended increment from completing.

## Continuity

The next engineering session must retrieve the existing checkpoint
before selecting its deliverable.

Do not repeat completed work without a concrete reason.

Do not treat historical validation evidence as current if the relevant
inputs or commit have changed.

## Confidentiality

Private checkpoints and validation logs must remain outside public
repository history.

Do not copy session tokens, confidential security findings, credentials,
private data or raw diagnostic records into tracked documentation.

## Bootstrap installation

AE-B00-01 acceptance must establish the first validated checkpoint.

Subsequent sessions should derive their implementation state from
actual runtime evidence rather than modifying this document after
every operation.
