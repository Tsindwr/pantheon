# ARK-PTN-02A — isolated package consumption

This private, synthetic Node consumer establishes reproducible installation and declaration compatibility. It does not grant authority, run repository actions, activate maintenance, or change any application runtime.

## Installation contract

Use Node 24.14.1 and pnpm 11.22.0. This is an independent nested workspace; do not add these packages to the application workspace or alter its lockfile. From this directory, provide an authorized directory containing the exact experimental.3 archives, then run:

    node verify-artifacts.mjs --stage <authorized-artifact-directory>
    pnpm install --frozen-lockfile --ignore-scripts
    node verify-artifacts.mjs
    pnpm run check
    pnpm test

For a prepopulated pnpm store, add --offline to install. The archived ArkProtocol packages are pinned by both SHA-256 and SHA-512; transitive registry dependencies and the compiler are pinned in the separate lockfile. Archive names and paths are relative to this workspace. The archives themselves, node_modules and local logs are excluded from Git. No registry publishes or remote artifact transfers are part of this batch. CI can use the same contract once an authorized artifact delivery mechanism is approved and provisioned; until then no CI workflow is enabled. A manifest is a reviewed trust anchor, not a cryptographic attestation of publisher identity.

## Domain constraints and status

See DOMAIN-RECONCILIATION.md for the evidence classification and integration limits. Proof verification is not admission or dispatch: a proof may verify repeatedly, so replay prevention and revocation fencing must be part of the existing consumer transaction/ownership boundary. This fixture signs synthetic claims directly only to test the installed verifier. It is not an implementation of trusted issuance or durable admission.

No shared adapter, scheduler, production keys or Supabase integration is introduced.

## Creosmark qualification (04A–D)

Separate branch from maintenance. Read CREOSMARK-INSPECTION.md, CREOSMARK-HANDOFF.md, CHECKPOINT.md and ROADMAP.md. Stage pinned archives and install this workspace as before. For publication profile tests, install the parent workspace normally with frozen lockfile and build core, experience-market and abilities using their existing scripts; run Node 24 --test creosmark-publication-profile.test.mjs. The profile is synthetic verification only, not a runtime gateway.

Run Node 24 qualify-creosmark-db.mjs to create and remove a disposable network-isolated PostgreSQL container (requires already available Supabase postgres:17.6.1.054 image). It applies repository migrations, checks all pgTAP plans, then executes custody and campaign races. Never point it at the live local container or hosted database. Review the two separate security correction commits before integration or deployment. No actual hosted qualification.