import * as fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';

export const BRANCH =
    'feat/pantheon-automated-maintenance-b01';

const BASE = 'sunder-platform/infrastructure/maintenance';

const PRIVATE_PATCH =
    'sunder-platform/infrastructure/supabase/patches/PTN-SEC-B01-01';

const SECURITY_INPUTS = Object.freeze([
    `${BASE}/scripts/engineering-core.mjs`,

    `${BASE}/scripts/bootstrap.mjs`,

    `${BASE}/scripts/fixture-runner.mjs`,

    `${PRIVATE_PATCH}/apply.sql`,

    `${PRIVATE_PATCH}/fixture.sql`,

    `${PRIVATE_PATCH}/preflight.sql`,

    `${PRIVATE_PATCH}/verify.sql`,

    `${PRIVATE_PATCH}/regression.sql`,

    `${PRIVATE_PATCH}/security-scenarios.mjs`,
]);

const ORIGINS = new Set([
    'https://github.com/Tsindwr/pantheon.git',
    'https://github.com/Tsindwr/pantheon',
    'git@github.com:Tsindwr/pantheon.git',
    'ssh://git@github.com/Tsindwr/pantheon.git',
].map(s => s.toLowerCase()));

const SUITES = Object.freeze({
    bootstrap: [
        `${BASE}/scripts/engineering-core.mjs`,

        `${BASE}/scripts/bootstrap.mjs`,

        `${BASE}/tests/engineering-core.test.mjs`,
    ],

    'operational-contracts': [
        `${BASE}/scripts/engineering-core.mjs`,
        `${BASE}/scripts/bootstrap.mjs`,
        `${BASE}/scripts/qualification-core.mjs`,
        `${BASE}/scripts/qualification-fixture.mjs`,
        `${BASE}/scripts/qualification.mjs`,
        `${BASE}/scripts/operations-core.mjs`,
        `${BASE}/scripts/operations.mjs`,
        `${BASE}/operations-v1.json`,
        `${BASE}/DESKTOP-COMMANDER.md`,
        `${BASE}/OPERATIONS.md`,
        `${BASE}/scripts/assignment-core.mjs`,
        `${BASE}/tests/assignment.test.mjs`,
        `${BASE}/scripts/pilot-core.mjs`,
        `${BASE}/tests/pilot.test.mjs`,
        `${BASE}/tests/operations.test.mjs`,
    ],

    'fixture-unit': [
        `${BASE}/scripts/engineering-core.mjs`,

        `${BASE}/scripts/bootstrap.mjs`,

        `${BASE}/scripts/fixture-runner.mjs`,

        `${BASE}/tests/fixture-runner.test.mjs`,
    ],

    'fixture-smoke': [
        `${BASE}/scripts/engineering-core.mjs`,

        `${BASE}/scripts/bootstrap.mjs`,

        `${BASE}/scripts/fixture-runner.mjs`,

        `${BASE}/scripts/fixture-scenarios.mjs`,

        `${BASE}/scripts/accept-fixtures.mjs`,

        `${BASE}/scripts/fixture-smoke.mjs`,
    ],

    'security-unit': [
        ...SECURITY_INPUTS,

        `${PRIVATE_PATCH}/security-scenarios.test.mjs`,
    ],

    security: [
        ...SECURITY_INPUTS,

        `${PRIVATE_PATCH}/security-scenarios.test.mjs`,

        `${PRIVATE_PATCH}/accept-security.mjs`,

        `${PRIVATE_PATCH}/security-smoke.mjs`,
    ],
});

// ============================================================
// Native process execution
// ============================================================

export function run(
    file,
    args,
    cwd,
    {
        timeout = 30000,
        env = process.env,
    } = {},
) {
    const started = Date.now();

    const r = spawnSync(file, args, {
        cwd,
        env,
        timeout,
        encoding: 'utf8',
        shell: false,
        windowsHide: true,
        maxBuffer: 2 * 1024 * 1024,
    });

    return {
        ok: !r.error && r.status === 0,
        code: r.status,
        signal: r.signal,
        error: r.error?.code ?? null,
        stdout: r.stdout ?? '',
        stderr: r.stderr ?? '',
        ms: Date.now() - started,
    };
}

export function gitEnvironment() {
    const env = Object.fromEntries(
        Object.entries(process.env)
            .filter(([k]) => !k.toUpperCase().startsWith('GIT_')),
    );

    return {
        ...env,
        GIT_OPTIONAL_LOCKS: '0',
    };
}

function git(root, args) {
    const r = run('git', args, root, {
        env: gitEnvironment(),
    });

    if (!r.ok) {
        throw new Error(
            `Git ${args[0]} failed (${r.error ?? r.code ?? r.signal}).`,
        );
    }

    return r.stdout;
}

// ============================================================
// Repository identity and containment
// ============================================================

function inside(root, target) {
    const rel = path.relative(root, target);

    return rel === '' || (
        !path.isAbsolute(rel) &&
        rel !== '..' &&
        !rel.startsWith(`..${path.sep}`)
    );
}

export function openRepo(root) {
    root = fs.realpathSync(root);

    const top = fs.realpathSync(
        git(root, ['rev-parse', '--show-toplevel']).trim(),
    );

    if (path.relative(root, top) !== '') {
        throw new Error('Expected repository root.');
    }

    const branch = git(
        root,
        ['branch', '--show-current'],
    ).trim();

    if (branch !== BRANCH) {
        throw new Error(
            `Unauthorized branch: ${branch || '(detached)'}.`,
        );
    }

    const origin = git(
        root,
        ['remote', 'get-url', 'origin'],
    ).trim();

    if (!ORIGINS.has(origin.toLowerCase())) {
        throw new Error('Unexpected repository origin.');
    }

    const gitDir = fs.realpathSync(
        git(root, ['rev-parse', '--absolute-git-dir']).trim(),
    );

    return {
        root,
        branch,
        gitDir,
        dir: path.join(gitDir, 'pantheon-engineering-v1'),
    };
}

function current(repo) {
    const now = openRepo(repo.root);

    if (now.gitDir !== repo.gitDir) {
        throw new Error(
            'Git administrative directory changed.',
        );
    }

    return now;
}

// ============================================================
// Git status parsing
// ============================================================

export function parseStatus(raw) {
    const records = raw.split('\0');
    const result = [];

    for (let i = 0; i < records.length; i++) {
        const rec = records[i];

        if (!rec) continue;

        if (rec.length < 4 || rec[2] !== ' ') {
            throw new Error('Malformed Git status.');
        }

        const status = rec.slice(0, 2);

        const item = {
            status,
            path: rec.slice(3),
        };

        if (/[RC]/.test(status)) {
            item.from = records[++i];

            if (!item.from) {
                throw new Error('Missing rename/copy source.');
            }
        }

        result.push(item);
    }

    return result;
}

// ============================================================
// Private persistent state
// ============================================================

function read(repo, name) {
    try {
        return JSON.parse(
            fs.readFileSync(
                path.join(repo.dir, name),
                'utf8',
            ),
        );
    } catch (e) {
        if (e.code === 'ENOENT') return null;

        throw e;
    }
}

function write(repo, name, value) {
    const target = path.join(repo.dir, name);
    const temp = `${target}.${randomUUID()}.tmp`;

    try {
        fs.writeFileSync(
            temp,
            JSON.stringify(value, null, 2) + '\n',
            {
                flag: 'wx',
                mode: 0o600,
            },
        );

        fs.renameSync(temp, target);
    } finally {
        if (fs.existsSync(temp)) {
            fs.unlinkSync(temp);
        }
    }
}

function operation(repo, action) {
    current(repo);

    fs.mkdirSync(repo.dir, {
        recursive: true,
        mode: 0o700,
    });

    const lock = path.join(
        repo.dir,
        'operation.lock',
    );

    try {
        fs.mkdirSync(lock);
    } catch (e) {
        if (e.code === 'EEXIST') {
            throw new Error(
                'Another operation is active or interrupted.',
            );
        }

        throw e;
    }

    try {
        return action();
    } finally {
        fs.rmdirSync(lock);
    }
}

function lease(repo, token) {
    const l = read(repo, 'lease.json');

    if (!l || !token || l.token !== token) {
        throw new Error(
            'A matching active lease is required.',
        );
    }

    return l;
}

const publicLease = l => l ? {
    id: l.id,
    owner: l.owner,
    acquiredAt: l.acquiredAt,
} : null;

// ============================================================
// Repository and engineering state
// ============================================================

export function state(repo) {
    current(repo);

    const l = read(repo, 'lease.json');

    return {
        root: repo.root,
        branch: repo.branch,

        head: git(
            repo.root,
            ['rev-parse', 'HEAD'],
        ).trim(),

        changes: parseStatus(
            git(repo.root, [
                'status',
                '--porcelain=v1',
                '-z',
                '--untracked-files=all',
            ]),
        ),

        lease: publicLease(l),

        operationActive: fs.existsSync(
            path.join(repo.dir, 'operation.lock'),
        ),

        checkpoint: read(repo, 'checkpoint.json'),

        validations: Object.keys(SUITES).map(suite => {
            const v = read(
                repo,
                `validation-${suite}.json`,
            );

            return v ? {
                suite,
                passed: v.passed,
                pending: !!v.pending,
                at: v.at ?? null,
                head: v.head ?? null,
                code: v.code ?? null,
            } : null;
        }).filter(Boolean),
    };
}

// ============================================================
// Environment diagnostics
// ============================================================

export function doctor(repo) {
    current(repo);

    const result = {
        node: process.version,
        git: git(repo.root, ['--version']).trim(),
        docker: {
            available: false,
        },
    };

    // Do not contact a Docker host supplied by an
    // unverified environment override.

    if (process.env.DOCKER_HOST) {
        result.docker.reason =
            'DOCKER_HOST override; local engine not verified.';

        return result;
    }

    const context = run(
        'docker',
        ['context', 'show'],
        repo.root,
    );

    if (!context.ok) {
        result.docker.reason =
            context.error ?? 'Docker context unavailable';

        return result;
    }

    const name = context.stdout.trim();

    const inspect = run(
        'docker',
        [
            'context',
            'inspect',
            name,
            '--format',
            '{{.Endpoints.docker.Host}}',
        ],
        repo.root,
    );

    const endpoint = inspect.stdout.trim();

    const local = [
        'npipe:////./pipe/dockerDesktopLinuxEngine',
        'npipe:////./pipe/docker_engine',
        'unix:///var/run/docker.sock',
    ].includes(endpoint);

    if (!inspect.ok || !local) {
        result.docker.reason =
            'Docker endpoint not verified as a supported local socket.';

        return result;
    }

    const version = run(
        'docker',
        [
            '--context',
            name,
            'version',
            '--format',
            '{{.Server.Version}}',
        ],
        repo.root,
    );

    result.docker = {
        available: version.ok,
        context: name,

        reason: version.ok
            ? null
            : (version.error ?? 'Docker engine unavailable'),

        version: version.ok
            ? version.stdout.trim()
            : null,
    };

    if (version.ok) {
        const ps = run(
            'docker',
            [
                '--context',
                name,
                'ps',
                '-a',
                '--filter',
                'name=pantheon-sec-fixture-',
                '--format',
                '{{.Names}} {{.Status}}',
            ],
            repo.root,
        );

        result.docker.fixtureInspection =
            ps.ok ? 'ok' : 'failed';

        result.docker.fixtures = ps.ok
            ? ps.stdout.trim().split(/\r?\n/).filter(Boolean)
            : null;
    }

    return result;
}

// ============================================================
// Cooperative session ownership
// ============================================================

export function claim(repo, owner) {
    if (
        typeof owner !== 'string' ||
        !owner.trim() ||
        owner.length > 120
    ) {
        throw new Error('A valid owner is required.');
    }

    return operation(repo, () => {
        if (read(repo, 'lease.json')) {
            throw new Error(
                'An active or interrupted lease already exists.',
            );
        }

        const l = {
            id: randomUUID(),
            token: randomUUID(),
            owner,
            acquiredAt: new Date().toISOString(),
        };

        write(repo, 'lease.json', l);

        return l;
    });
}

// ============================================================
// Working tree guard
// ============================================================

function relative(p) {
    if (typeof p !== 'string') {
        throw new Error('Invalid permitted path.');
    }

    const n = p
        .replaceAll('\\', '/')
        .replace(/\/$/, '');

    if (
        !n ||
        n.startsWith('/') ||
        /^[a-z]:/i.test(n) ||
        n.split('/').some(
            x => !x || x === '..' || x === '.',
        )
    ) {
        throw new Error('Invalid permitted path.');
    }

    return n;
}

export function guard(repo, token, allowed = []) {
    lease(repo, token);

    const s = state(repo);

    if (s.operationActive) {
        throw new Error(
            'Another operation is active or interrupted.',
        );
    }

    const paths = allowed.map(relative);

    const permitted = p => paths.some(
        a => p === a || p.startsWith(`${a}/`),
    );

    const unexpected = s.changes
        .flatMap(c => [
            c.path,
            ...(c.from ? [c.from] : []),
        ])
        .filter(p => !permitted(p));

    if (unexpected.length) {
        throw new Error(
            `Unexpected dirty paths: ${unexpected.join(', ')}`,
        );
    }

    const conflictStatuses = [
        'DD',
        'AU',
        'UD',
        'UA',
        'DU',
        'AA',
        'UU',
    ];

    if (
        s.changes.some(
            c => conflictStatuses.includes(c.status),
        )
    ) {
        throw new Error('Unmerged paths present.');
    }

    return {
        head: s.head,
        changes: s.changes,
        guarded: true,
    };
}

// ============================================================
// Validation evidence
// ============================================================

function inputs(repo, suite) {
    if (!Object.hasOwn(SUITES, suite)) {
        throw new Error('Unknown validation suite.');
    }

    const hash = createHash('sha256');

    for (const p of SUITES[suite]) {
        const target = path.join(repo.root, p);

        if (
            !fs.lstatSync(target).isFile() ||
            !inside(repo.root, fs.realpathSync(target))
        ) {
            throw new Error(
                `Invalid validation input: ${p}`,
            );
        }

        hash
            .update(p + '\0')
            .update(fs.readFileSync(target))
            .update('\0');
    }

    return hash.digest('hex');
}

export function validate(repo, token, suite) {
    return operation(repo, () => {
        const l = lease(repo, token);

        if (!Object.hasOwn(SUITES, suite)) {
            throw new Error('Unknown validation suite.');
        }

        // Invalidate previous evidence before running
        // another validation attempt.

        write(repo, `validation-${suite}.json`, {
            suite,
            leaseId: l.id,
            passed: false,
            pending: true,
        });

        const digest = inputs(repo, suite);

        const head = git(
            repo.root,
            ['rev-parse', 'HEAD'],
        ).trim();

        // Prevent inherited test runner context from
        // altering nested Node test execution.

        const env = Object.fromEntries(
            Object.entries(process.env).filter(([k]) =>
                !k.toUpperCase().startsWith('NODE_TEST_') &&
                k.toUpperCase() !== 'NODE_OPTIONS',
            ),
        );

        const entry = SUITES[suite].at(-1);

        const liveFixture = [
            'fixture-smoke',
            'security',
        ].includes(suite);

        const args = liveFixture
            ? [
                entry,
            ]
            : [
                '--test',
                '--test-reporter=tap',
                entry,
            ];

        const result = run(
            process.execPath,
            args,
            repo.root,
            {
                timeout: liveFixture
                    ? 480000
                    : 120000,

                env,
            },
        );

        let unchanged = false;

        try {
            current(repo);

            unchanged =
                digest === inputs(repo, suite) &&
                head === git(
                    repo.root,
                    ['rev-parse', 'HEAD'],
                ).trim();
        } catch {
            // Changed or missing inputs invalidate the result.
        }

        const evidence = {
            suite,
            leaseId: l.id,
            head,
            digest,
            at: new Date().toISOString(),

            passed: result.ok && unchanged,
            unchanged,

            code: result.code,
            error: result.error,
            signal: result.signal,
            ms: result.ms,

            stdout: result.stdout.slice(-8000),
            stderr: result.stderr.slice(-4000),
        };

        write(
            repo,
            `validation-${suite}.json`,
            evidence,
        );

        return evidence;
    });
}

// ============================================================
// Engineering checkpoint
// ============================================================

export function checkpoint(repo, token, data) {
    return operation(repo, () => {
        const l = lease(repo, token);

        const {
            batch,
            status,
            summary,
            next,
            requests,
            suite,
        } = data;

        if (
            ![batch, summary, next].every(
                s => typeof s === 'string' && s.trim(),
            ) ||
            !['progress', 'validated', 'blocked'].includes(status) ||
            !Number.isSafeInteger(requests) ||
            requests < 0
        ) {
            throw new Error('Invalid checkpoint fields.');
        }

        const head = git(
            repo.root,
            ['rev-parse', 'HEAD'],
        ).trim();

        let evidence = null;

        if (suite) {
            if (!Object.hasOwn(SUITES, suite)) {
                throw new Error('Unknown validation suite.');
            }

            let digest = null;

            try {
                digest = inputs(repo, suite);
            } catch {
                // Progress checkpoints may record missing inputs.
            }

            const v = read(
                repo,
                `validation-${suite}.json`,
            );

            if (
                digest &&
                v &&
                v.leaseId === l.id &&
                v.head === head &&
                v.digest === digest
            ) {
                evidence = {
                    suite,
                    passed: v.passed,
                    at: v.at,
                    digest: v.digest,
                    code: v.code,
                };
            }
        }

        if (
            status === 'validated' &&
            !evidence?.passed
        ) {
            throw new Error(
                'Current passing validation evidence is required.',
            );
        }

        const record = {
            batch,
            status,
            summary,
            next,
            requests,
            evidence,
            head,
            leaseId: l.id,
            at: new Date().toISOString(),

            changes: parseStatus(
                git(repo.root, [
                    'status',
                    '--porcelain=v1',
                    '-z',
                    '--untracked-files=all',
                ]),
            ),
        };

        write(repo, 'checkpoint.json', record);

        return record;
    });
}

// ============================================================
// Session release
// ============================================================

export function release(repo, token) {
    return operation(repo, () => {
        const l = lease(repo, token);

        fs.unlinkSync(
            path.join(repo.dir, 'lease.json'),
        );

        return {
            released: l.id,
        };
    });
}

// Coordination shares the existing lease and operation lock. The callback
// is trusted local code; no separate ownership is introduced.
export function withEngineeringLease(repo, token, action) {
    return operation(repo, () => action(publicLease(lease(repo, token))));
}

// Read current evidence without starting another operation.
// Used under the existing lock during assignment completion.
export function currentValidation(repo, token, suite) {
    current(repo);
    const l = lease(repo, token);
    if (!Object.hasOwn(SUITES, suite)) throw new Error('Unknown validation suite.');
    const v = read(repo, 'validation-' + suite + '.json');
    const head = git(repo.root, ['rev-parse', 'HEAD']).trim();
    if (!v || v.suite !== suite || v.leaseId !== l.id || v.head !== head ||
        v.digest !== inputs(repo, suite) || v.passed !== true ||
        v.pending === true || v.unchanged !== true || v.code !== 0) {
        throw new Error('Current passing validation required: ' + suite);
    }
    return {suite, head, digest:v.digest, at:v.at, code:v.code};
}
