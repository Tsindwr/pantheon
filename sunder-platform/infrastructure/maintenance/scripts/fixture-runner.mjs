import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const sockets = new Set([
    'npipe:////./pipe/dockerDesktopLinuxEngine',
    'npipe:////./pipe/docker_engine',
    'unix:///var/run/docker.sock',
]);

export const IMAGE =
    'public.ecr.aws/supabase/postgres:17.6.1.054';

const label = 'world.sunderttrpg.fixture';

// ============================================================
// Docker command execution
// ============================================================

export function execute(
    args,
    {
        cwd,
        input,
        timeout = 10000,
        env = process.env,
    } = {},
) {
    const r = spawnSync('docker', args, {
        cwd,
        input,
        timeout,
        env,
        encoding: 'utf8',
        windowsHide: true,
        shell: false,
        maxBuffer: 2 * 1024 * 1024,
    });

    return {
        ok: !r.error && r.status === 0,
        code: r.status,
        error: r.error?.code ?? null,
        stdout: r.stdout ?? '',
        stderr: r.stderr ?? '',
    };
}

function checked(r, step) {
    if (!r.ok) {
        throw new Error(
            `${step}: ${r.error ?? r.code}\n` +
            r.stderr.slice(-2000),
        );
    }

    return r.stdout.trim();
}

// ============================================================
// Local Docker identity
// ============================================================

export function localDocker(
    root,
    invoke = execute,
    environment = process.env,
) {
    const hostOverride = Object.keys(environment).some(
        k =>
            k.toUpperCase() === 'DOCKER_HOST' &&
            environment[k],
    );

    if (hostOverride) {
        throw new Error(
            'DOCKER_HOST override is not allowed.',
        );
    }

    const context = checked(
        invoke(
            ['context', 'show'],
            {
                cwd: root,
                env: environment,
            },
        ),
        'Docker context',
    );

    const endpoint = checked(
        invoke(
            [
                'context',
                'inspect',
                context,
                '--format',
                '{{.Endpoints.docker.Host}}',
            ],
            {
                cwd: root,
                env: environment,
            },
        ),
        'Docker endpoint',
    );

    if (!sockets.has(endpoint)) {
        throw new Error(
            'Docker endpoint is not an approved local socket.',
        );
    }

    const overrides = [
        'DOCKER_HOST',
        'DOCKER_CONTEXT',
        'DOCKER_TLS_VERIFY',
        'DOCKER_CERT_PATH',
        'DOCKER_TLS',
    ];

    const env = Object.fromEntries(
        Object.entries(environment).filter(
            ([k]) =>
                !overrides.includes(k.toUpperCase()),
        ),
    );

    // Pin subsequent requests to the verified local
    // endpoint rather than trusting context changes.

    const docker = (args, options = {}) =>
        invoke(
            [
                '--host',
                endpoint,
                ...args,
            ],
            {
                ...options,
                cwd: root,
                env,
            },
        );

    const os = checked(
        docker([
            'info',
            '--format',
            '{{.OSType}}',
        ]),
        'Docker engine',
    );

    if (os !== 'linux') {
        throw new Error(
            'Linux containers required.',
        );
    }

    const image = checked(
        docker([
            'image',
            'inspect',
            IMAGE,
            '--format',
            '{{.Id}}',
        ]),
        'Local fixture image',
    );

    if (!/^sha256:[a-f0-9]{64}$/.test(image)) {
        throw new Error(
            'Invalid local image ID.',
        );
    }

    return {
        docker,
        image,
    };
}

// ============================================================
// Fixture scenario compilation
// ============================================================

export function compile(steps) {
    if (
        !Array.isArray(steps) ||
        !steps.length ||
        steps.length > 20
    ) {
        throw new Error(
            'Expected 1–20 fixture steps.',
        );
    }

    const ids = new Set();

    const blocks = [
        String.raw`set -euo pipefail

export LC_ALL=C
export PGCONNECT_TIMEOUT=5
export PGOPTIONS='-c statement_timeout=10000 -c lock_timeout=5000'

work=$(mktemp -d /tmp/ptn-fixture.XXXXXXXX)

cleanup() {
    pg_ctl -D "$work/data" -m immediate -w -t 5 stop >/dev/null 2>&1 || true
    rm -rf -- "$work"
}

trap cleanup EXIT

mkdir "$work/socket"

initdb -D "$work/data" -U postgres -A trust --no-locale >/dev/null

pg_ctl -D "$work/data" -l "$work/postgres.log" -o "-c listen_addresses= -k $work/socket" -w -t 15 start >/dev/null
`,
    ];

    steps.forEach((s, i) => {
        // ----------------------------------------------------
        // Validate step identity and SQL input
        // ----------------------------------------------------

        if (
            !s ||
            !/^[a-z][a-z0-9-]{0,39}$/.test(s.id) ||
            ids.has(s.id)
        ) {
            throw new Error(
                'Invalid or duplicate step ID.',
            );
        }

        if (
            typeof s.sql !== 'string' ||
            !s.sql.trim() ||
            s.sql.includes('\0') ||
            Buffer.byteLength(s.sql) > 128000
        ) {
            throw new Error(
                'Invalid fixture SQL.',
            );
        }

        if (!['pass', 'reject'].includes(s.expect)) {
            throw new Error(
                'Invalid step expectation.',
            );
        }

        // ----------------------------------------------------
        // Validate expected rejection
        // ----------------------------------------------------

        if (
            s.expect === 'reject' &&
            (
                !Array.isArray(s.states) ||
                !s.states.length ||
                s.states.some(
                    x => !/^[0-9A-Z]{5}$/.test(x),
                )
            )
        ) {
            throw new Error(
                'Rejection requires SQLSTATE codes.',
            );
        }

        if (
            s.message !== undefined &&
            (
                s.expect !== 'reject' ||
                typeof s.message !== 'string' ||
                !/^[a-zA-Z0-9_ .-]{1,120}$/.test(s.message)
            )
        ) {
            throw new Error(
                'Invalid error message expectation.',
            );
        }

        // ----------------------------------------------------
        // Validate expected scalar result
        // ----------------------------------------------------

        if (
            s.last !== undefined &&
            (
                s.expect !== 'pass' ||
                !/^[a-zA-Z0-9_| -]{1,100}$/.test(s.last)
            )
        ) {
            throw new Error(
                'Invalid scalar expectation.',
            );
        }

        // ----------------------------------------------------
        // Validate snapshot comparison
        // ----------------------------------------------------

        if (
            s.sameAs !== undefined &&
            (
                s.expect !== 'pass' ||
                !ids.has(s.sameAs)
            )
        ) {
            throw new Error(
                'Comparison requires an earlier step.',
            );
        }

        const prior = steps.findIndex(
            x => x.id === s.sameAs,
        );

        if (
            prior >= 0 &&
            steps[prior].expect !== 'pass'
        ) {
            throw new Error(
                'Comparison requires successful baseline.',
            );
        }

        ids.add(s.id);

        // ----------------------------------------------------
        // Preserve SQL as literal input
        // ----------------------------------------------------

        const sql = s.sql.replace(
            /\r\n/g,
            '\n',
        );

        let delimiter;

        do {
            delimiter =
                'PTN_' +
                randomUUID().replaceAll('-', '');
        } while (
            sql.split('\n').includes(delimiter)
            );

        blocks.push(
            `cat > "$work/${i}.sql" <<'${delimiter}'\n` +
            `${sql}\n` +
            `${delimiter}\n`,
        );

        // ----------------------------------------------------
        // Execute a fresh psql session
        // ----------------------------------------------------

        blocks.push(
            `rc=0\n` +

            `psql -X -w -qAt ` +
            `-v ON_ERROR_STOP=1 ` +
            `-v VERBOSITY=verbose ` +
            `-h "$work/socket" ` +
            `-U postgres ` +
            `-d postgres ` +
            `-f "$work/${i}.sql" ` +
            `> "$work/${i}.out" ` +
            `2> "$work/${i}.err" ` +
            `|| rc=$?\n`,
        );

        const fail = why =>
            `printf '%s\\n' ` +
            `'STEP_FAILED ${s.id}: ${why}' >&2; ` +
            `tail -n 12 "$work/${i}.out" >&2; ` +
            `tail -n 12 "$work/${i}.err" >&2; ` +
            `exit 1`;

        // ----------------------------------------------------
        // Assert process outcome
        // ----------------------------------------------------

        if (s.expect === 'pass') {
            blocks.push(
                `[[ "$rc" == 0 ]] || ` +
                `{ ${fail('unexpected exit code')}; }\n`,
            );
        } else {
            blocks.push(
                `[[ "$rc" == 3 ]] && ` +
                `grep -Eq ` +
                `'ERROR:[[:space:]]+(${s.states.join('|')}):' ` +
                `"$work/${i}.err" || ` +
                `{ ${fail('expected SQLSTATE absent')}; }\n`,
            );
        }

        // ----------------------------------------------------
        // Assert rejection reason
        // ----------------------------------------------------

        if (s.message !== undefined) {
            blocks.push(
                `grep -Fq -- '${s.message}' ` +
                `"$work/${i}.err" || ` +
                `{ ${fail('expected error message absent')}; }\n`,
            );
        }

        // ----------------------------------------------------
        // Assert returned scalar
        // ----------------------------------------------------

        if (s.last !== undefined) {
            blocks.push(
                `[[ "$(tail -n 1 "$work/${i}.out")" ` +
                `== '${s.last}' ]] || ` +
                `{ ${fail('scalar mismatch')}; }\n`,
            );
        }

        // ----------------------------------------------------
        // Assert database snapshot equivalence
        // ----------------------------------------------------

        if (prior >= 0) {
            blocks.push(
                `cmp -s ` +
                `"$work/${prior}.out" ` +
                `"$work/${i}.out" || ` +
                `{ ${fail('rollback snapshot mismatch')}; }\n`,
            );
        }

        blocks.push(
            `printf '%s\\n' 'STEP_PASSED ${s.id}'\n`,
        );
    });

    blocks.push(
        "printf '%s\\n' 'FIXTURE_PASSED'\n",
    );

    return blocks.join('');
}

// ============================================================
// Disposable fixture execution
// ============================================================

export function runFixture(engine, steps) {
    const id = randomUUID();

    const script = compile(steps);

    const name =
        `pantheon-sec-fixture-${id}`;

    const filter = [
        'container',
        'ls',
        '-aq',
        '--no-trunc',
        '--filter',
        `label=${label}=${id}`,
    ];

    let result;
    let failure;
    let cleanupFailure;

    try {
        result = engine.docker(
            [
                'run',
                '--rm',
                '-i',

                '--name',
                name,

                '--label',
                `${label}=${id}`,

                '--network',
                'none',

                '--pull',
                'never',

                '--user',
                'postgres',

                '--entrypoint',
                'bash',

                engine.image,
                '-s',
            ],
            {
                input: script,
                timeout: 60000,
            },
        );

        checked(
            result,
            'Fixture execution',
        );

        const lines = result.stdout.split(/\r?\n/);

        for (const s of steps) {
            if (
                !lines.includes(
                    `STEP_PASSED ${s.id}`,
                )
            ) {
                throw new Error(
                    `Missing step evidence: ${s.id}`,
                );
            }
        }

        if (!lines.includes('FIXTURE_PASSED')) {
            throw new Error(
                'Missing fixture completion evidence.',
            );
        }
    } catch (e) {
        failure = e;
    } finally {
        // ----------------------------------------------------
        // Recover only containers owned by this fixture
        // ----------------------------------------------------

        try {
            const owned = checked(
                engine.docker(filter),
                'Fixture cleanup inspection',
            );

            if (owned) {
                if (!/^[a-f0-9]{64}$/.test(owned)) {
                    throw new Error(
                        'Unexpected fixture ownership result; ' +
                        'manual review required.',
                    );
                }

                checked(
                    engine.docker([
                        'container',
                        'rm',
                        '-f',
                        '-v',
                        owned,
                    ]),
                    'Fixture cleanup',
                );

                const remaining = checked(
                    engine.docker(filter),
                    'Fixture cleanup verification',
                );

                if (remaining) {
                    throw new Error(
                        'Fixture remains present.',
                    );
                }
            }
        } catch (e) {
            cleanupFailure = e;
        }
    }

    if (failure || cleanupFailure) {
        throw new Error(
            [
                failure?.message,
                cleanupFailure?.message,
            ]
                .filter(Boolean)
                .join('\n'),
        );
    }

    return {
        passed: true,
        steps: steps.map(s => s.id),
        fixtureId: id,
    };
}