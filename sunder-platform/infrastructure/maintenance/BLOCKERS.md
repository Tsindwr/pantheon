# Engineering Blockers

This document defines the blocker reporting and prioritization method.

Store confidential findings and current detailed diagnostics in
private engineering checkpoints.

## Blocker categories

### Environment

Required local tools, device access or development dependencies are
unavailable.

### Validation

A required regression, integration or acceptance test has failed or
cannot be executed.

### Concurrency

An existing engineering lease, conflicting process or unrelated
workspace changes prevent safe implementation.

### Authorization

The intended action exceeds the current approved engineering scope.

### Product Owner

A material product decision must be made before the affected
implementation can proceed.

### Confidentiality

Publication would expose private data, secrets or security findings.

## Required blocker evidence

Record:

- Affected engineering batch.
- Observed condition.
- Actual tool or test result.
- Scope of affected work.
- Available independent work.
- Required remediation.
- Whether user intervention is genuinely necessary.

Do not invent an explanation for a failed operation.

Distinguish observed errors from suspected causes.

## Initial qualification concerns

- Native Skill availability in scheduled execution requires verification.
- Scheduled execution productivity requires qualification.
- Windows bootstrap acceptance must be completed.
- Database regression coverage requires its dedicated validation suite.
- Production changes require separate authorization.

These concerns do not automatically prevent independent engineering work.

## Resolution rule

Resolve technical blockers autonomously where authorized.

If resolution is not possible, persist the blocker and select
independent work.

Escalate only when an external intervention or Product Owner decision
is genuinely necessary.
