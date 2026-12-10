# Pantheon Engineering Backlog

This file defines engineering objectives and dependency order.

Current execution status belongs in the private engineering checkpoint.

## PTN-AE-B00 — Autonomous Engineering Bootstrap

### AE-B00-01 — Engineering harness

Priority: Immediate

Deliverables:

- Deterministic repository inspection.
- Environment diagnostics.
- Cooperative engineering leases.
- Dirty path verification.
- Registered validation suites.
- Validation evidence digests.
- Persistent private checkpoints.
- Complete CLI lifecycle regression coverage.

Acceptance:

- Bootstrap tests pass in the intended Windows environment.
- Repository and branch restrictions are enforced.
- Missing optional state is handled normally.
- Failed validation cannot produce validated status.
- Private state does not appear in Git status.
- Session ownership is released after acceptance.

### AE-B00-02 — Isolated database regression harness

Priority: Immediate after AE-B00-01

Dependencies:

- Bootstrap accepted.
- Local Docker engine verified.

#### AE-B00-02A — Reusable fixture infrastructure

Deliverables:

- Verified local Docker endpoint selection.
- Immutable local image resolution.
- Disposable PostgreSQL fixture execution.
- Explicit success and rejection expectations.
- SQLSTATE and diagnostic message verification.
- Deterministic snapshot comparison.
- Container ownership and cleanup verification.
- Synthetic authorization regression scenarios.
- Registered fixture unit and integration suites.
- Consolidated acceptance entry point.

Acceptance:

- Existing bootstrap regression tests pass.
- Fixture runner unit tests pass.
- All synthetic PostgreSQL scenarios pass.
- Repeated remediation produces equivalent catalog state.
- Expected rejection requires the intended SQLSTATE.
- Failed remediation preserves the captured catalog state.
- All fixture containers are cleaned up.
- A validated private checkpoint is persisted.
- The engineering lease is released.

#### AE-B00-02B — Private authorization regression integration

Dependencies:

- AE-B00-02A accepted.
- Existing private authorization fixture and patch inspected.

Deliverables:

- Registered private scenario definition validation.
- Registered private integration validation.
- Authoritative authorization verification.
- Existing positive behavior regression integration.
- Explicit behavioral denial coverage.
- Missing schema dependency coverage.
- Inherited privilege rejection coverage.
- Structural compatibility rejection coverage.
- Transaction rollback comparison.
- Repeated application comparison.
- Consolidated private acceptance lifecycle.
- Private file publication verification.

Acceptance:

- Public bootstrap and fixture regression suites pass.
- Private scenario definition tests pass.
- All registered private integration scenarios pass.
- Expected rejection requires its intended SQLSTATE.
- Failed remediation preserves the captured catalog state.
- Repeated remediation preserves the expected catalog state.
- Private inputs remain outside the Git index.
- Disposable fixture cleanup is verified.
- A validated private checkpoint is persisted.
- The engineering lease is released.

Synthetic fixture acceptance does not establish production compatibility.

Preserve confidential remediation details outside public
repository history.

No production deployment is authorized by these tests.

### AE-B00-03 — Scheduled execution qualification

Priority: Immediate after AE-B00-02B

Dependencies:

- Engineering bootstrap accepted.
- Public database fixture infrastructure accepted.
- Private authorization regression integration accepted.
- Ordinary scheduled worker paused during installation.

#### AE-B00-03A — Qualification infrastructure

Deliverables:

- Deterministic qualification state machine.
- Private cumulative qualification journal.
- Delayed process completion probe.
- Process receipt verification.
- Disposable JavaScript engineering exercise.
- Deliberate behavioral failure reproduction.
- Actual candidate implementation validation.
- Separate session continuity verification.
- Repository baseline and publication boundary checks.
- Qualification regression suite.
- Qualification protocol.

Acceptance:

- Qualification regression suite passes.
- Qualification state persists correctly.
- Invalid transitions are rejected.
- Failed implementation does not advance qualification.
- Process receipt replay is rejected.
- A later session is required for continuity.
- The primary engineering checkpoint remains preserved.
- Engineering ownership is released.
- Public implementation is committed and safely published.

#### AE-B00-03B — Scheduled execution experiments

Dependencies:

- AE-B00-03A accepted.
- Desktop Commander connectivity available.
- Authorized scheduled execution environment.

Qualification gates:

- Q01: connectivity and repository identity.
- Q02: actual remote process completion retrieval.
- Q03: deliberate failure diagnosis and repair.
- Q04: additional validated engineering behavior.
- Q05: continuity across actual scheduled executions.

Acceptance:

- All qualification gates have observed supporting evidence.
- Remote completion evidence is retrieved.
- Actual implementation is performed and validated.
- Distinct scheduled sessions demonstrate continuity.
- Approximate Desktop Worker requests are recorded.
- No unrelated repository or production changes occur.
- Qualification journal and scheduler history agree.

Do not restore ordinary scheduled maintenance execution until
operational integration has been reviewed under AE-B00-04.

### AE-B00-04 — Operational integration

Priority: High

Dependencies:

- Successful scheduled execution qualification.

Deliverables:

- Concise scheduled worker instructions.
- Repository checkpoint handoff.
- Explicit Skill integration and fallback behavior.
- Session productivity measurement.
- Documented escalation and recovery procedures.

#### AE-B00-04A - Operational contracts

- Versioned registry and embedded Desktop Commander protocol.
- Strict authority, scope, dependency and request budget validation.
- Private qualification acceptance corroborated with scheduler history.
- Registered contract regression suite.
- No ordinary maintenance activation.

#### AE-B00-04B - Engineering coordination

- Assignment selection and lifecycle.
- Durable progress, pending operation recovery and evidence verification.
- Reuse existing engineering ownership; keep activation disabled.

#### AE-B00-04C - Supervised activation

- Separately approved bounded maintenance pilot.
- Reviewed recurring instructions and operational reporting.
- Explicit acceptance before sustained maintenance.

## PTN-SEC-B01 — Authorization remediation

Priority: Critical within approved security workstream.

Maintain detailed security findings and unpublished remediation evidence
in private engineering state.

Complete isolated validation before requesting production authorization.

Do not deploy automatically.

## PTN-AMSC — Automated Maintenance & Service Continuity

### PTN-AMSC-B01 — Maintenance foundation

Priority: High

Deliverables:

- Shared maintenance package.
- Deterministic task contracts.
- Dependency-aware task orchestration.
- Infrastructure adapters.
- Sanitized reporting.
- Local validation.
- Reviewed external scheduling configuration.

### PTN-AMSC-B02 — Restricted database assurance

Dependencies:

- Authorization remediation.
- Approved production access design.

Deliverables:

- Restricted aggregate audit interfaces.
- Explicit audit coverage.
- Bounded execution.
- Privacy-preserving evidence.

### PTN-AMSC-B03 — Domain and security assurance

Deliverables:

- Shared domain integrity checks.
- Migration reconciliation.
- Authorization regression assurance.
- Meaningful dependency and operational checks.

### PTN-AMSC-B04 — Engineering intelligence

Deliverables:

- Sanitized operational review.
- Independent continuity monitoring.
- Restrained notifications.
- Prioritized remediation proposals.

### PTN-AMSC-B05 — Standard Ability authoring

Dependencies:

- Authoritative validation.
- Restricted draft submission.
- Approved moderation architecture.

Preserve existing human approval and publication requirements.

## Prioritization rule

Select the highest priority unblocked task that can produce a
verified engineering increment.

When a workstream is blocked, continue independent authorized work.

Do not treat this backlog as permission to expand product scope.

#### AE-B00-04B acceptance boundary

Coordinate the registered interactive integration assignment through the
existing lease, private event ledger and deterministic validation. Verify
dependency selection, scoped operations, pending intent preservation,
reviewed continuation, request accounting and fresh completion evidence.
Record the coordinator installation as reviewed adoption, not a simulated
prior coordinated session. Do not activate scheduled maintenance.

#### AE-B00-04C pilot acceptance boundary

One explicitly armed PTN-AMSC-B01 readiness inspection with registered
validation, preserved state, actual scheduler evidence, and operator
review. No tracked edits or production access in the scheduled pilot.
The review determines the next productive increment and whether further
activation is warranted.
