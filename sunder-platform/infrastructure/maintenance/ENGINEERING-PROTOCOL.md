# Pantheon Autonomous Engineering Protocol

Protocol ID: PTN-AE
Version: 1.0

## Purpose

Enable autonomous, validated engineering within explicitly authorized
Pantheon initiatives.

The engineering worker must maximize verified progress per remote
request while preserving correctness, authorization, and existing work.

## Governing authority

The current authorized initiatives are PTN-AMSC and PTN-SEC-B01.

Approved architecture decisions A01–A10 remain binding.

This protocol does not independently grant additional permissions.

Ordinary technical implementation, testing, debugging, technical
refinement, and authorized feature branch commits may proceed without
repeated Product Owner approval.

Routine feature branch pushes are permitted when the changes themselves
do not require Product Owner approval and publication is safe.

Require separate authorization for:

- Material product behavior changes.
- Changes to Sunder domain rules.
- Material user experience decisions.
- Changes to approved product scope or security policy.
- Production deployment.
- Production database mutations.
- Production credential provisioning.
- Protected branch integration.
- Financial commitments.
- Destructive or irreversible operations.

Never publish confidential security findings or sensitive records in
public repository history.

## Authorized workspace

Repository: Tsindwr/pantheon

Initial authorized development branch:

feat/pantheon-automated-maintenance-b01

Use the designated maintenance worktree.

Do not modify unrelated worktrees, including the original Ability
development worktree and detached validation worktree.

Additional development branches require an explicitly established
integration strategy.

## Clock In/Out Procedure

Scheduled engineering operates on weekdays between 9 AM and 6 PM
inclusive in the America/Detroit time zone.

Do not begin remote operations outside authorized scheduled hours.

Direct user requests are governed by their immediate authorization.

## Desktop Commander protocol

Discover and follow the user's installed Desktop Commander Engineering
Protocol Skill when available.

If the Skill is unavailable, follow the embedded request conservation
requirements in the current task instructions.

Do not spend desktop requests merely to investigate Skill availability.

The reported Desktop Worker allowance is 10,000 requests per month.

Target approximately 5–10 requests per productive session when feasible.

This target is not a hard ceiling or an activity quota.

- Plan coherent batches before contacting the desktop.
- Consolidate repository inspection and environment verification.
- Reuse verified device and workspace information.
- Group compatible filesystem modifications.
- Prefer deterministic validation scripts.
- Collect concise results.
- Minimize unnecessary polling.
- Preserve documented process identifiers.
- Never reissue pending mutations.
- Track approximate remote request consumption.
- Distinguish estimates from actual provider metering.
- Use other authorized tools when desktop access is unnecessary.

Security, correctness, verification and authorization always take
precedence over request conservation.

## Authoritative engineering state

Read BACKLOG.md, CHECKPOINT.md, DECISIONS.md and BLOCKERS.md.

Retrieve the current private checkpoint through the bootstrap CLI.

Treat current repository state and verified evidence as authoritative.

Do not restart historical work merely because it remains mentioned in
an older conversation or scheduled task prompt.

## Session ownership

Before modifying an engineering workspace:

1. Retrieve repository state.
2. Inspect existing changes and checkpoints.
3. Confirm that no conflicting engineering lease exists.
4. Acquire a session lease.
5. Verify the intended workspace and permitted dirty paths.
6. Inspect actual files before replacing or editing them.

A lease is cooperative coordination, not a security sandbox.

The guard detects unexpected dirty paths. It does not grant ownership
over existing changes or prevent other processes from editing files.

Do not overwrite user changes merely because their paths appear in an
allowlist.

Do not automatically reclaim an interrupted lease.

## Productive session contract

Each eligible session must pursue a concrete engineering deliverable.

Proceed through:

1. Prioritization.
2. Requirement inspection.
3. Implementation.
4. Validation.
5. Failure diagnosis and repair.
6. Diff review.
7. Authorized commit and publication.
8. Checkpoint persistence.
9. Selection of the next unblocked increment.

Complete at least one validated engineering increment when feasible.

Continue into additional increments while the available execution
budget and safety constraints permit.

An inspection, plan, or started process is not a completed increment.

If a task is too large, complete a smaller independently verifiable
portion.

If one workstream becomes blocked, advance another independent
authorized workstream.

## Validation requirements

Use explicitly registered validation suites.

Preserve actual exit codes and validation evidence.

Never interpret process initiation as successful completion.

Do not reuse evidence after relevant input changes.

Use synthetic records and isolated local environments for database
experiments.

Do not connect validation fixtures to production resources.

## Checkpoint requirements

Before releasing a session, persist:

- Engineering batch identifier.
- Progress status.
- Actual accomplishment.
- Current Git commit.
- Relevant validation evidence.
- Remaining executable work.
- Approximate remote request consumption.

Use validated status only when current passing evidence exists.

Use progress status for incomplete implementation.

Use blocked status when a verified dependency or authorization boundary
prevents the intended increment from being completed.

Release the engineering lease at the end of a completed session.

## Legitimate stopping conditions

Stop only when:

- Authorized working hours exclude further execution.
- Execution or tool limits prevent another safe increment.
- A confirmed dependency is unavailable with no useful alternative.
- Concurrent work prevents safe progress.
- A Product Owner decision blocks all remaining useful work.
- All authorized work is complete.

Do not claim a platform execution limit without supporting evidence.

## Reporting

Prefer completed work and validation evidence over status narration.

Report material limitations, consequential decisions, commit references
and necessary Product Owner interventions.

Avoid repetitive unchanged-state notifications.

Protect private runtime evidence from public repository publication.

## Database fixture execution

Use the registered fixture runner for disposable PostgreSQL
regression tests where applicable.

Each fixture must use a verified local Docker endpoint and
a locally available approved image.

Never provide production credentials to a fixture.

Do not expose ports or attach host directories to authorization
regression containers.

Each fixture scenario must establish an independent database
environment.

Expected rejection tests must distinguish SQL authorization
failures from process execution, connection, and infrastructure
failures.

Use deterministic snapshots for relevant rollback and repeated
application assertions.

Verify container cleanup before reporting validation success.

If cleanup cannot be verified, preserve the observed failure
and require review before launching additional fixtures.

Never remove unrelated Docker containers, volumes, images,
or networks during fixture recovery.

Synthetic fixture success does not independently authorize
production remediation or establish application compatibility.

## Private validation suites

Explicitly registered private validation suites may depend on local
files that are intentionally excluded from public repository history.

Do not silently skip a private suite because its required inputs
are absent.

Do not stage confidential implementation files to satisfy an
engineering persistence requirement.

Use the worktree administrative directory for private validation
evidence and checkpoint persistence.

Verify the publication boundary before and after private acceptance.

A successful private checkpoint is evidence of local validation only.

It does not authorize production deployment, public disclosure,
or changes to established security policy.

## Verification semantics

A required verification condition must produce a failing validation
outcome when it is false, null, or missing.

Where applicable, verify both rejection and acceptance of the
verification procedure itself.

Keep structural assertions distinct from behavioral assertions.

## Fixture execution budgets

Substantial fixture suites must preserve adequate execution time
for cleanup.

Do not initiate another disposable fixture when insufficient time
remains to conclude it safely.

Record partial execution as incomplete validation.

Do not automatically resume a partially executed fixture suite
without inspecting its ownership and cleanup state.

## Scheduled worker qualification

Before relying on ordinary autonomous engineering execution,
qualify the actual scheduled worker according to QUALIFICATION.md.

Local engineering infrastructure acceptance is a prerequisite,
not evidence of scheduled qualification.

Use the dedicated qualification CLI and private qualification
journal for all qualification transitions.

Do not replace the ordinary engineering checkpoint.

Preserve the existing authorization, confidentiality, workspace,
request conservation, and working hours requirements.

During qualification:

- Use only the disposable engineering exercise.
- Do not modify application or remediation implementation files.
- Do not modify trusted qualification verifiers.
- Do not manually advance qualification state.
- Retrieve actual completed remote process output.
- Diagnose observed behavioral failures.
- Submit actual candidate implementation source.
- Preserve accepted behavior.
- Require a separate scheduled execution for continuity.

Corroborate completion evidence against actual scheduler history.

A successful qualification journal does not independently
authorize production deployment or unrestricted autonomous work.

Restore ordinary scheduled maintenance only through the reviewed
operational integration procedure.

## Operational integration

Use OPERATIONS.md and operations-v1.json for the reviewed contract registry.
The embedded Desktop Commander protocol is versioned in DESKTOP-COMMANDER.md.
Registry entries do not grant permission, and activation remains disabled
until AE-B00-04C is separately reviewed. Maintain private qualification
acceptance and current validation evidence as distinct records.
