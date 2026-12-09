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
- Existing authorization fixture inspected.

Deliverables:

- Registered isolated PostgreSQL validation suite.
- Explicit local Docker context verification.
- Disposable fixture lifecycle management.
- Positive authorization regression coverage.
- Negative authorization regression coverage.
- Missing dependency rejection.
- Transaction rollback verification.
- Repeated application verification.
- Cleanup and concise diagnostic evidence.

Do not publish sensitive remediation details.

### AE-B00-03 — Scheduled execution qualification

Priority: High

Dependencies:

- AE-B00-01.
- A registered representative validation suite.

Acceptance:

- Scheduled execution successfully inspects and claims the worktree.
- A tangible authorized implementation increment is completed.
- Validation results are retrieved.
- A deliberate synthetic failure is correctly reported.
- A subsequent session resumes from persisted state.
- Remote requests are used efficiently.
- No overlapping engineering sessions occur.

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
