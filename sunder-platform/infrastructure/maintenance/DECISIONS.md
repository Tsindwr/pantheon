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

## AE-D09 — Declarative fixture scenarios

Decision:

Represent database regression tests as ordered SQL operations
with explicit outcome expectations.

Supported expectations include successful execution, specific
SQLSTATE rejection, scalar output, and comparison with an earlier
successful operation.

Rationale:

Separate domain assertions from container orchestration and make
future regression suites inexpensive to implement.

## AE-D10 — Isolated disposable PostgreSQL

Decision:

Execute each database fixture in a dedicated disposable
PostgreSQL container.

Use a verified local Docker endpoint and resolve the approved
locally available image to its immutable identifier.

Do not pull images automatically, expose database ports,
attach host mounts, or provide production credentials.

Rationale:

Prevent regression tests from interfering with existing
development databases or production resources.

## AE-D11 — Expected failure semantics

Decision:

A negative SQL test passes only when the observed process
result and SQLSTATE match the configured rejection.

Additional diagnostic message expectations may distinguish
otherwise identical SQLSTATE values.

Rationale:

An infrastructure failure is not evidence of correct
authorization behavior.

## AE-D12 — Transaction rollback evidence

Decision:

Use deterministic catalog snapshots to compare selected
database properties before and after rejected remediation.

Rationale:

A failed transactional remediation must not leave partially
applied authorization changes.

Limitation:

Snapshot equivalence establishes preservation only of the
properties included in the snapshot query.

## AE-D13 — Fixture ownership and cleanup

Decision:

Assign each fixture a unique name and ownership label.

Remove only the exact container identified through its unique
ownership label when cleanup is necessary.

Verify that the fixture no longer exists before reporting
successful validation.

Never perform global Docker pruning as fixture cleanup.

## AE-D14 — Public infrastructure and private remediation

Decision:

Keep reusable fixture execution and synthetic scenarios in
public repository history.

Keep actual unpublished security findings, remediation
scripts and sensitive regression definitions private.

Rationale:

Reusable engineering infrastructure can be developed and
reviewed independently of confidential security work.

## AE-D15 — Registered private validation

Decision:

Permit explicitly registered validation suites whose implementation
inputs exist locally outside public repository history.

The public engineering registry defines the required input paths,
while the confidential implementation and regression definitions
remain private.

Rationale:

Confidential engineering work requires the same deterministic
validation evidence as ordinary published implementation.

Missing private inputs must fail private validation rather than
produce a successful skipped result.

## AE-D16 — Authoritative verification outcomes

Decision:

Verification must produce a failing process outcome whenever a
required assertion is false, null, or absent.

Rationale:

Diagnostic output alone does not establish a successful validation
boundary.

## AE-D17 — Behavioral and structural regression coverage

Decision:

Combine catalog assertions, actual authorized behavior, explicit
denied operations, and transactional rollback comparison.

Rationale:

No single verification technique independently establishes complete
authorization compatibility.

## AE-D18 — Aggregate fixture execution budget

Decision:

Apply a bounded aggregate execution budget to substantial fixture
suites, while preserving time for individual fixture cleanup.

Incomplete coverage is a failed validation outcome.

## AE-D19 — Private publication verification

Decision:

Private acceptance verifies that confidential implementation
inputs are not tracked or staged in Git.

Rationale:

Successful local validation must not accidentally authorize
public disclosure.

Limitation:

Current Git index inspection does not replace historical commit
review or confidentiality assessment of public changes.

## AE-D20 — Independent qualification journal

Decision:

Maintain cumulative qualification evidence separately from the
ordinary engineering checkpoint.

Rationale:

Execution experiments must not replace accepted application or
security validation evidence.

## AE-D21 — Process completion receipts

Decision:

Require a completed delayed child process to produce a receipt.

Persist only its digest and require an explicit acknowledgement
using the original execution session identifier.

Rationale:

Process initiation is not sufficient evidence of completed
remote execution.

Limitation:

The receipt establishes local completion and acknowledgement.
Remote provider behavior must be corroborated separately.

## AE-D22 — Disposable implementation exercise

Decision:

Qualify failure recovery and engineering behavior using a
synthetic JavaScript module stored in private engineering state.

The worker must submit actual implementation source rather than
invoke a predetermined repair procedure.

Rationale:

Test the worker's ability to diagnose, implement, and validate
without changing application or production code.

Limitation:

This is a bounded engineering exercise, not a general assessment
of all software development capabilities.

## AE-D23 — Preserved accepted implementation

Decision:

A candidate implementation replaces the accepted exercise source
only after successful behavioral validation.

Record failed behavioral attempts without advancing qualification.

Rationale:

Qualification must preserve established behavior while the
worker develops additional functionality.

## AE-D24 — Separate session continuity

Decision:

Require a distinct execution session identifier and the current
continuity challenge to complete Q05.

Corroborate the identifiers against actual scheduled run history.

Rationale:

Continuity must demonstrate persistence across executions rather
than multiple commands within one conversation.

## AE-D25 — Stable qualification baseline

Decision:

Bind the qualification journal to a specific Git commit.

Require a clean tracked working tree and verify the private
publication boundary during qualification.

Rationale:

Changes to the qualification infrastructure during an experiment
would make the results difficult to interpret.

## AE-D26 — Qualification ownership

Decision:

Acquire and release the existing engineering lease for each
mutating qualification command.

Do not retain ownership between completed qualification operations.

Rationale:

The qualification journal establishes continuity independently
of long-lived process ownership.

## AE-D27 - Operational contracts do not grant authority

Maintain reviewed, versioned assignment contracts and capability records.
Keep operational activation disabled until separately approved under AE-B00-04C.
Treat the embedded Desktop Commander protocol as a versioned copy, not a
native Skill binding. Validate and review any synchronization.

## AE-D28 - Historical scheduled qualification acceptance

Record scheduler-corroborated journal acceptance privately, bound to the
qualified baseline and contract/protocol digests. A descendant commit does
not turn historical evidence into current validation. Separate actual
scheduler run records from application-generated session labels.

## AE-D29 - Incremental integration

Reuse existing leases, validation and checkpoints; introduce no additional
server, database or recurring worker during AE-B00-04A. Assignment
lifecycle and interruption recovery are AE-B00-04B; supervised activation
requires separate owner review in AE-B00-04C.

## AE-D30 - Durable assignment intent and reviewed recovery

Record an operation intent before external execution. Resolve its actual
provider identifiers and terminal result without replaying pending mutations.
Persist the event ledger under the existing engineering lease and operation
lock. Recovery requires distinct session ownership and explicit review;
an unresolved intent remains unresolved after a session change.

## AE-D31 - Deterministic assignment completion

Require scoped clean commit history, current passing registered validation
under the active lease and revision, and a preserved private publication
boundary. Check the expected upstream tracking revision and corroborate
publication separately. Treat the initial installation as reviewed adoption,
not retrospective coordinated execution. Preserve the accepted contract
registry and protocol bytes. Ordinary activation remains disabled.

## AE-D32 - Supervised activation through a single expiring grant

Authorize the fixed readiness audit separately from ordinary activation.
Bind the grant to the reviewed revision, accepted predecessor and exact
contract/protocol bytes. Consume it before local validation and retain
interrupted ownership and intent. Accept only after observed scheduler
execution and operator review; no automatic recurrence or renewal.
