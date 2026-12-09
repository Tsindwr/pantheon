# Pantheon Autonomous Engineering Qualification

Protocol: PTN-AE-B00-03
Version: 1

## Purpose

Establish whether the scheduled engineering worker can use the
accepted Pantheon engineering infrastructure to perform meaningful,
validated work across multiple actual scheduled executions.

Local harness acceptance does not establish scheduled qualification.

## Authorization

Qualification is restricted to the designated maintenance worktree
and authorized maintenance feature branch.

Do not modify application files, production resources, database
remediation files, Git branches, or deployment configuration during
qualification.

Exercise implementations must contain only the pure JavaScript
functions required by the disposable exercise.

Do not add imports, filesystem operations, network operations,
subprocesses, credential access, or other environmental side effects.

The exercise execution environment is not a general security sandbox.

## State

Inspect qualification state using:

node sunder-platform/infrastructure/maintenance/scripts/qualification.mjs state

The qualification journal resides in the worktree's private Git
administrative storage.

Do not create or modify qualification journal records manually.

Do not replace the primary engineering checkpoint during qualification.

## Session identity

Every actual scheduled execution must use a unique session identifier.

Reuse that identifier for all operations performed within that
execution.

Do not generate another session identifier within the same scheduled
execution merely to satisfy the continuity requirement.

Pass a nonnegative estimate of cumulative Desktop Worker requests
consumed during the session.

Request estimates must not decrease within a session.

Provider metering remains authoritative for actual resource usage.

## Q01 — Connectivity and repository identity

Required evidence:

- Desktop Commander execution succeeds.
- The authorized repository and branch are verified.
- The tracked working tree is clean.
- Confidential remediation files are not tracked.
- No conflicting lease or active operation exists.
- A private qualification journal is initialized.
- Engineering ownership is released.

Execute the start action only after inspecting the current state
and confirming that no conflicting remote process is active.

## Q02 — Process completion

Execute the probe action.

Use a remote process request whose initial execution timeout is
shorter than the six second qualification child process, where
supported by the available Desktop Commander interface.

If the provider returns a pending process, retrieve its actual
completed result using the documented retrieval operation.

Do not issue the probe again while its previous process is active.

Acknowledge the returned receipt using the ack action and the same
session identifier.

The acknowledgement must follow actual completed output retrieval.

A successful local receipt does not independently prove that the
remote provider returned a pending operation. Record that distinction
in the scheduled session's result.

If a receipt is lost and the original execution has definitely ended,
a subsequent probe may issue a new receipt.

## Q03 — Failure recovery

Run diagnose to reproduce the deliberate normalization defect.

Inspect the returned assertion report and current exercise source.

Implement a correction to the existing normalizeCount function.

Required behavior:

- Accept nonnegative safe integers without coercion.
- Return zero for invalid inputs.
- Preserve zero and the maximum safe integer.
- Reject negative numbers, fractional numbers, strings, nonfinite
  numbers, and integers outside the safe range.

Submit the actual corrected source using the submit action.

Do not modify the verifier or manually change qualification state.

If validation fails, diagnose the observed failure and submit a
corrected candidate.

## Q04 — Engineering increment

Run diagnose again to reproduce the missing feature.

Extend the accepted module with:

summarizeCounts(values)

Required behavior:

- Accept an array.
- Return an object containing total, accepted, and rejected.
- Include only nonnegative safe integer values in the total.
- Count zero as an accepted value.
- Count invalid values as rejected.
- Do not coerce input values.
- Do not modify the input array.
- Throw TypeError for non-array input.
- Throw RangeError if the accumulated total is not a safe integer.
- Return zero totals and counts for an empty array.

Preserve all existing normalization behavior.

Submit the complete updated module using the submit action.

Successful feature validation establishes Q04 and creates a
continuity challenge.

## Q05 — Session continuity

Do not complete Q05 during the same actual scheduled execution
that completed Q04.

A subsequent actual scheduled execution must:

1. Retrieve the existing qualification journal.
2. Identify the continuity phase.
3. Retrieve the continuity challenge.
4. Reuse the accepted exercise implementation.
5. Execute resume using its own unique session identifier.
6. Verify that qualification is complete.
7. Confirm that the engineering lease is released.

Do not restart completed qualification gates.

A failed continuity validation requires another reviewed attempt
from a distinct subsequent session.

## Completion

The qualification journal must contain successful evidence for
Q01, Q02, Q03, Q04, and Q05.

Corroborate journal session identifiers with actual automation run
history and observed remote tool results.

A session identifier is a coordination value, not independently
authenticated evidence of scheduler identity.

Verify that the main engineering checkpoint remains preserved and
the tracked working tree remains clean.

Do not automatically restore ordinary maintenance execution merely
because the local journal reports complete.

Operational integration is governed by AE-B00-04.

## Interrupted operation recovery

Do not automatically delete an engineering lease or operation lock.

Confirm prior process termination and review the observed state
before recovery.

Do not silently reset qualification.

Preserve failed experiments and their diagnostic evidence.

If the repository baseline changes, suspend qualification until
the operator reviews the change and determines whether a new
qualification journal is necessary.

## Reporting

Report completed gates, remaining gates, observed process outcomes,
approximate remote request consumption, and material blockers.

Distinguish local acceptance from scheduled qualification.

Do not claim autonomous engineering readiness without observed
scheduled execution and continuity.
