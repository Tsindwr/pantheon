# Autonomous Engineering Decision Register

Existing approved Pantheon architecture decisions remain authoritative.

This register documents the technical implementation decisions for
the autonomous engineering bootstrap.

## AE-D01 — Deterministic local execution interface

Decision:

Provide a small local CLI for repository inspection, session
coordination, validation and checkpoint persistence.

Rationale:

Scheduled reasoning should not repeatedly reconstruct predictable
terminal operations.

## AE-D02 — Dependency-free Node.js implementation

Decision:

Implement the initial harness using the Node.js standard library.

Use PowerShell to invoke the harness on the user's Windows device.

Rationale:

Node.js is already available in the development environment.

The bootstrap should not require changes to workspace dependencies,
the pnpm lockfile or PowerShell execution policy.

## AE-D03 — Worktree-specific private state

Decision:

Store runtime coordination and validation evidence beneath the Git
administrative directory belonging to the designated worktree.

Rationale:

Operational state may contain information inappropriate for public
repository history.

Limitation:

This private state is not automatically synchronized through Git and
does not constitute a dedicated secret storage system.

## AE-D04 — Cooperative session leases

Decision:

Use an explicit engineering lease and exclusive operation directory
to coordinate cooperating engineering sessions.

Rationale:

Concurrent autonomous sessions must not unknowingly modify the same
workspace.

Limitation:

This does not prevent unrelated processes or manual editors from
changing files.

Interrupted leases require reviewed recovery.

## AE-D05 — Registered validation suites

Decision:

Only execute validation suites registered in the bootstrap source.

Rationale:

Provide predictable validation behavior without exposing arbitrary
command execution through the validation interface.

The external engineering agent remains responsible for its separately
authorized development commands.

## AE-D06 — Evidence integrity

Decision:

Associate validation evidence with the active lease, Git commit and
digest of registered validation inputs.

Rationale:

Prevent stale successful results from being used to certify changed
or incomplete implementation.

Limitation:

A registered input digest does not represent unregistered files or
the entire repository.

## AE-D07 — No automatic deployment

Decision:

The engineering bootstrap has no production deployment, credential
provisioning, branch integration or automatic publication operation.

Rationale:

Execution efficiency must not alter established authorization
boundaries.

## AE-D08 — Scheduled qualification before operational reliance

Decision:

Qualify the autonomous worker through observed implementation,
validation, failure recovery and checkpoint resumption.

Rationale:

A successful connectivity test does not establish a dependable
autonomous engineering system.
