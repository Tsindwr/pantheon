import { fileURLToPath } from 'node:url';

import {
    openRepo,
    state,
    claim,
    guard,
    doctor,
    validate,
    checkpoint,
    release,
} from './engineering-core.mjs';

const root = fileURLToPath(
    new URL(
        '../../../../',
        import.meta.url,
    ),
);

const allowed = [
    'sunder-platform/infrastructure/maintenance',

    'sunder-platform/infrastructure/supabase/patches/PTN-SEC-B01-01',
];

const suites = [
    'bootstrap',

    'fixture-unit',

    'fixture-smoke',
];

function requestCount(args) {
    if (!args.length) {
        return 0;
    }

    if (
        args.length !== 2 ||
        args[0] !== '--requests' ||
        !/^\d+$/.test(args[1])
    ) {
        throw new Error(
            'Expected optional --requests integer.',
        );
    }

    const count = Number(args[1]);

    if (!Number.isSafeInteger(count)) {
        throw new Error(
            'Invalid request count.',
        );
    }

    return count;
}

function accept(requests) {
    const repo = openRepo(root);

    const initial = state(repo);

    if (
        initial.lease ||
        initial.operationActive
    ) {
        throw new Error(
            'An active or interrupted engineering session exists.',
        );
    }

    const ownership = claim(
        repo,
        'fixture-harness-acceptance',
    );

    const token = ownership.token;

    let activeSuite;
    let failure;

    try {
        // ----------------------------------------------------
        // Working tree verification
        // ----------------------------------------------------

        guard(
            repo,
            token,
            allowed,
        );

        // ----------------------------------------------------
        // Dependency inspection
        // ----------------------------------------------------

        const environment = doctor(repo);

        console.log(
            JSON.stringify(
                {
                    environment,
                },
                null,
                2,
            ),
        );

        if (!environment.docker.available) {
            throw new Error(
                'Local Docker engine unavailable.',
            );
        }

        if (
            environment.docker.fixtureInspection !== 'ok'
        ) {
            throw new Error(
                'Fixture inspection failed.',
            );
        }

        if (environment.docker.fixtures.length) {
            throw new Error(
                'Existing fixture containers require review.',
            );
        }

        // ----------------------------------------------------
        // Execute all acceptance suites
        // ----------------------------------------------------

        const results = [];

        for (const suite of suites) {
            activeSuite = suite;

            console.log(
                `Validating ${suite}`,
            );

            const evidence = validate(
                repo,
                token,
                suite,
            );

            if (evidence.stdout) {
                console.log(
                    evidence.stdout,
                );
            }

            if (evidence.stderr) {
                console.error(
                    evidence.stderr,
                );
            }

            if (!evidence.passed) {
                throw new Error(
                    `Validation failed: ${suite}`,
                );
            }

            results.push({
                suite,

                passed: true,

                ms: evidence.ms,

                digest: evidence.digest,
            });
        }

        // ----------------------------------------------------
        // Verify cleanup
        // ----------------------------------------------------

        const finalEnvironment = doctor(repo);

        if (
            !finalEnvironment.docker.available ||
            finalEnvironment.docker.fixtureInspection !== 'ok' ||
            finalEnvironment.docker.fixtures.length
        ) {
            throw new Error(
                'Final fixture cleanup could not be verified.',
            );
        }

        // ----------------------------------------------------
        // Persist acceptance evidence
        // ----------------------------------------------------

        const saved = checkpoint(
            repo,
            token,
            {
                batch: 'AE-B00-02A',

                status: 'validated',

                suite: 'fixture-smoke',

                summary:
                    'Bootstrap, fixture runner unit tests and ' +
                    'synthetic PostgreSQL scenarios validated.',

                next:
                    'AE-B00-02B: inspect and integrate the ' +
                    'private authorization remediation scenarios.',

                requests,
            },
        );

        console.log(
            JSON.stringify(
                {
                    passed: true,

                    results,

                    checkpoint: {
                        batch: saved.batch,

                        status: saved.status,

                        head: saved.head,

                        evidence: saved.evidence,
                    },
                },
                null,
                2,
            ),
        );
    } catch (error) {
        failure = error;

        try {
            checkpoint(
                repo,
                token,
                {
                    batch: 'AE-B00-02A',

                    status: 'blocked',

                    ...(activeSuite
                        ? { suite: activeSuite }
                        : {}),

                    summary: error.message,

                    next:
                        'Inspect the failed fixture harness ' +
                        'acceptance operation and correct its cause.',

                    requests,
                },
            );
        } catch (checkpointError) {
            console.error(
                'Failure checkpoint could not be persisted:',

                checkpointError.message,
            );
        }
    } finally {
        try {
            release(
                repo,
                token,
            );
        } catch (releaseError) {
            console.error(
                'Engineering lease could not be released:',

                releaseError.message,
            );

            failure ??= releaseError;
        }
    }

    if (failure) {
        throw failure;
    }

    const final = state(repo);

    if (
        final.lease ||
        final.operationActive ||
        final.checkpoint?.batch !== 'AE-B00-02A' ||
        final.checkpoint?.status !== 'validated'
    ) {
        throw new Error(
            'Final engineering state verification failed.',
        );
    }

    console.log(
        'AE-B00-02A acceptance passed.',
    );
}

try {
    accept(
        requestCount(
            process.argv.slice(2),
        ),
    );
} catch (error) {
    console.error(
        error.message,
    );

    process.exitCode = 1;
}