import { test } from 'node:test';

import assert from 'node:assert/strict';

import {
    compile,
    localDocker,
    runFixture,
    IMAGE,
} from '../scripts/fixture-runner.mjs';

// ============================================================
// Simulated Docker responses
// ============================================================

const ok = (stdout = '') => ({
    ok: true,
    code: 0,
    stdout,
    stderr: '',
});

const bad = (
    code = 1,
    stderr = 'failure',
) => ({
    ok: false,
    code,
    stdout: '',
    stderr,
});

const step = {
    id: 'setup',
    sql: 'select 1;',
    expect: 'pass',
    last: '1',
};

const image =
    'sha256:' + 'a'.repeat(64);

const container =
    'b'.repeat(64);

function fake({
                  endpoint = 'unix:///var/run/docker.sock',

                  engine = 'linux',

                  imageId = image,

                  run = ok(
                      'STEP_PASSED setup\nFIXTURE_PASSED\n',
                  ),

                  cleanup = false,

                  cleanupFails = false,
              } = {}) {
    const calls = [];

    let owned = cleanup;

    const invoke = (args, options) => {
        calls.push({
            args,
            options,
        });

        if (args[0] === 'context') {
            return ok(
                args[1] === 'show'
                    ? 'test'
                    : endpoint,
            );
        }

        if (args[2] === 'info') {
            return ok(engine);
        }

        if (args[2] === 'image') {
            return ok(imageId);
        }

        if (args[2] === 'run') {
            return run;
        }

        if (
            args[2] === 'container' &&
            args[3] === 'ls'
        ) {
            return ok(
                owned
                    ? container
                    : '',
            );
        }

        if (
            args[2] === 'container' &&
            args[3] === 'rm'
        ) {
            if (cleanupFails) {
                return bad();
            }

            owned = false;

            return ok();
        }

        throw new Error(
            'Unexpected invocation: ' + args,
        );
    };

    return {
        calls,
        invoke,
    };
}

// ============================================================
// Docker identity and locality
// ============================================================

test(
    'rejects Docker environment override and remote endpoint before daemon access',
    () => {
        const f = fake({
            endpoint:
                'tcp://example.invalid:2375',
        });

        assert.throws(
            () => localDocker(
                '.',
                f.invoke,
                {
                    DOCKER_HOST:
                        'tcp://example.invalid',
                },
            ),
            /override/,
        );

        assert.equal(
            f.calls.length,
            0,
        );

        assert.throws(
            () => localDocker(
                '.',
                f.invoke,
                {},
            ),
            /local socket/,
        );

        assert.equal(
            f.calls.length,
            2,
        );
    },
);

test(
    'pins socket, image ID and removes Docker context overrides',
    () => {
        const f = fake();

        const engine = localDocker(
            '.',
            f.invoke,
            {
                DOCKER_CONTEXT: 'test',

                DOCKER_TLS_VERIFY: '1',
            },
        );

        assert.equal(
            engine.image,
            image,
        );

        const call = f.calls.find(
            c => c.args[2] === 'image',
        );

        assert.deepEqual(
            call.args,
            [
                '--host',
                'unix:///var/run/docker.sock',
                'image',
                'inspect',
                IMAGE,
                '--format',
                '{{.Id}}',
            ],
        );

        assert.deepEqual(
            call.options.env,
            {},
        );
    },
);

test(
    'rejects non Linux engine and invalid image ID',
    () => {
        assert.throws(
            () => localDocker(
                '.',
                fake({
                    engine: 'windows',
                }).invoke,
                {},
            ),
            /Linux/,
        );

        assert.throws(
            () => localDocker(
                '.',
                fake({
                    imageId: 'latest',
                }).invoke,
                {},
            ),
            /image ID/,
        );
    },
);

// ============================================================
// Scenario validation
// ============================================================

test(
    'rejects malformed plan, duplicate steps, invalid state and forward comparison',
    () => {
        const invalid = [
            [],

            [
                step,
                step,
            ],

            [
                {
                    ...step,
                    id: 'x;echo',
                },
            ],

            [
                {
                    ...step,
                    expect: 'reject',
                    states: ['bad'],
                },
            ],

            [
                {
                    ...step,
                    sameAs: 'later',
                },
            ],

            [
                {
                    ...step,
                    last: "x'",
                },
            ],
        ];

        for (const steps of invalid) {
            assert.throws(
                () => compile(steps),
            );
        }
    },
);

test(
    'compiled shell isolates SQL and requires SQLSTATE, exit code and matching baseline',
    () => {
        const s = compile([
            step,

            {
                id: 'bad',

                sql: "select 'literal';",

                expect: 'reject',

                states: ['P0001'],
            },

            {
                id: 'after',

                sql: 'select 1;',

                expect: 'pass',

                sameAs: 'setup',
            },
        ]);

        // Strict shell execution semantics.

        assert.match(
            s,
            /^set -euo pipefail\n/,
        );

        // Expected rejection requires a script error,
        // rather than an arbitrary process failure.

        assert.match(
            s,
            /\[\[ "\$rc" == 3 \]\]/,
        );

        assert.match(
            s,
            /ERROR:\[\[:space:\]\]\+\(P0001\):/,
        );

        // Snapshot comparison must reference the
        // correct successful baseline.

        assert.match(
            s,
            /cmp -s "\$work\/0\.out" "\$work\/2\.out"/,
        );

        // PostgreSQL must not listen on TCP interfaces.

        assert.match(
            s,
            /listen_addresses=/,
        );

        // SQL must be preserved in a quoted heredoc.

        assert.match(
            s,
            /<<'PTN_[a-f0-9]+'/,
        );

        assert.ok(
            s.includes("select 'literal';"),
        );

        // Verify cleanup and explicit completion markers.

        assert.match(
            s,
            /trap cleanup EXIT/,
        );

        assert.ok(
            s.includes('STEP_PASSED setup'),
        );

        assert.ok(
            s.includes('STEP_PASSED bad'),
        );

        assert.ok(
            s.includes('STEP_PASSED after'),
        );

        assert.ok(
            s.includes('FIXTURE_PASSED'),
        );
    },
);

// ============================================================
// Container execution and evidence
// ============================================================

test(
    'successful execution includes markers and uses isolated container arguments',
    () => {
        const f = fake();

        const engine = localDocker(
            '.',
            f.invoke,
            {},
        );

        const result = runFixture(
            engine,
            [step],
        );

        assert.equal(
            result.passed,
            true,
        );

        const c = f.calls.find(
            c => c.args[2] === 'run',
        );

        assert.ok(
            c.args.includes('none'),
        );

        assert.ok(
            c.args.includes('never'),
        );

        assert.ok(
            c.args.includes(image),
        );

        for (const arg of [
            '--mount',
            '-v',
            '-p',
            '--privileged',
        ]) {
            assert.ok(
                !c.args.includes(arg),
            );
        }

        assert.match(
            c.options.input,
            /FIXTURE_PASSED/,
        );
    },
);

test(
    'missing success marker is a failure despite zero exit',
    () => {
        const f = fake({
            run: ok(
                'FIXTURE_PASSED\n',
            ),
        });

        assert.throws(
            () => runFixture(
                localDocker(
                    '.',
                    f.invoke,
                    {},
                ),
                [step],
            ),
            /Missing step evidence/,
        );
    },
);

// ============================================================
// Cleanup and failure handling
// ============================================================

test(
    'failed execution cleans only the owned container by ID',
    () => {
        const f = fake({
            run: bad(),

            cleanup: true,
        });

        assert.throws(
            () => runFixture(
                localDocker(
                    '.',
                    f.invoke,
                    {},
                ),
                [step],
            ),
            /Fixture execution/,
        );

        const removal = f.calls.find(
            c => c.args[3] === 'rm',
        );

        assert.deepEqual(
            removal.args.slice(2),
            [
                'container',
                'rm',
                '-f',
                '-v',
                container,
            ],
        );

        assert.equal(
            f.calls.filter(
                c => c.args[3] === 'ls',
            ).length,
            2,
        );
    },
);

test(
    'cleanup failure prevents success',
    () => {
        const f = fake({
            cleanup: true,

            cleanupFails: true,
        });

        assert.throws(
            () => runFixture(
                localDocker(
                    '.',
                    f.invoke,
                    {},
                ),
                [step],
            ),
            /Fixture cleanup/,
        );
    },
);

test(
    'requires the configured rejection message as well as SQLSTATE',
    () => {
        const s = compile([
            {
                id: 'reject',

                sql: 'select 1;',

                expect: 'reject',

                states: ['P0001'],

                message: 'fixture failure',
            },
        ]);

        assert.match(
            s,
            /grep -Fq -- 'fixture failure'/,
        );

        assert.throws(
            () => compile([
                {
                    id: 'reject',

                    sql: 'select 1;',

                    expect: 'reject',

                    states: ['P0001'],

                    message: "invalid'",
                },
            ]),
            /message expectation/,
        );
    },
);