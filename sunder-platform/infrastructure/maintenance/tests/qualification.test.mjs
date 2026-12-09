import {
    test,
} from 'node:test';

import assert from 'node:assert/strict';

import * as fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
    fileURLToPath,
} from 'node:url';

import {
    run,
    gitEnvironment,
    openRepo,
    BRANCH,
} from '../scripts/engineering-core.mjs';

import {
    advance,
    INITIAL_SOURCE,
    digest,
    readJournal,
    writeJournal,
    executeExercise,
} from '../scripts/qualification-core.mjs';

// ============================================================
// State machine test utilities
// ============================================================

const HEAD = 'a'.repeat(40);

const encode = source =>
    Buffer.from(
        source,
        'utf8',
    ).toString('base64');

function report(level, failed) {
    return {
        level,

        passed: !failed,

        code: failed ? 1 : 0,

        checks: [
            {
                id: failed ?? 'fixture',

                passed: !failed,
            },
        ],
    };
}

function machine() {
    let journal = null;

    let nextReport = report(
        'repair',
        'negative',
    );

    let counter = 0;

    const services = {
        head: HEAD,

        now: () =>
            '2026-01-01T00:00:00.000Z',

        nonce: () =>
            `challenge-${++counter}`,

        probe: () => ({
            code: 0,

            ms: 6000,
        }),

        verify: () => nextReport,
    };

    const step = (
        action,
        extra = {},
    ) => {
        const result = advance(
            journal,

            {
                action,

                session: 'run-one',

                requests: 1,

                ...extra,
            },

            services,
        );

        journal = result.journal;

        return result.output;
    };

    return {
        step,

        services,

        get journal() {
            return journal;
        },

        setReport: (level, failed) => {
            nextReport = report(
                level,
                failed,
            );
        },
    };
}

function diagnosed(m) {
    m.step('start');

    const probe = m.step('probe');

    m.step(
        'ack',

        {
            receipt: probe.receipt,
        },
    );

    m.step('diagnose');
}

function implemented(m) {
    diagnosed(m);

    m.setReport('repair');

    m.step(
        'submit',

        {
            sourceBase64: encode(
                '// repair candidate',
            ),
        },
    );

    m.setReport(
        'feature',
        'missing-summary',
    );

    m.step('diagnose');

    m.setReport('feature');

    m.step(
        'submit',

        {
            sourceBase64: encode(
                '// feature candidate',
            ),
        },
    );
}

// ============================================================
// Qualification initialization
// ============================================================

test(
    'journal starts at Q01 and cannot skip or reinitialize',
    () => {
        const m = machine();

        assert.throws(
            () => m.step('probe'),
            /journal/,
        );

        assert.equal(
            m.step('start').event.gate,
            'Q01',
        );

        assert.throws(
            () => m.step('start'),
            /already initialized/,
        );

        assert.throws(
            () => m.step('diagnose'),
            /invalid during probe/,
        );
    },
);

// ============================================================
// Process completion and receipt integrity
// ============================================================

test(
    'process receipt is hashed, bound to its session and invalidated by reprobe',
    () => {
        const m = machine();

        m.step('start');

        const first = m.step('probe').receipt;

        assert.equal(
            m.journal.pending.hash,
            digest(first),
        );

        assert.ok(
            !JSON.stringify(m.journal).includes(first),
        );

        assert.throws(
            () => m.step(
                'ack',

                {
                    receipt: first,

                    session: 'other',
                },
            ),

            /mismatch/,
        );

        const second = m.step('probe').receipt;

        assert.throws(
            () => m.step(
                'ack',

                {
                    receipt: first,
                },
            ),

            /mismatch/,
        );

        assert.equal(
            m.step(
                'ack',

                {
                    receipt: second,
                },
            ).event.gate,

            'Q02',
        );

        assert.throws(
            () => m.step(
                'ack',

                {
                    receipt: second,
                },
            ),

            /invalid/,
        );
    },
);

// ============================================================
// Deliberate failure reproduction
// ============================================================

test(
    'wrong deliberate failure cannot authorize repair',
    () => {
        const m = machine();

        m.step('start');

        m.step(
            'ack',

            {
                receipt: m.step('probe').receipt,
            },
        );

        m.setReport(
            'repair',
            'unrelated',
        );

        assert.throws(
            () => m.step('diagnose'),

            /not reproduced/,
        );

        assert.equal(
            m.journal.phase,
            'diagnose',
        );
    },
);

// ============================================================
// Implementation rejection
// ============================================================

test(
    'failed submission is recorded without replacing accepted source or advancing',
    () => {
        const m = machine();

        diagnosed(m);

        const before =
            m.journal.sourceDigest;

        const result = m.step(
            'submit',

            {
                sourceBase64: encode(
                    '// wrong candidate',
                ),
            },
        );

        assert.equal(
            result.ok,
            false,
        );

        assert.equal(
            m.journal.phase,
            'repair',
        );

        assert.equal(
            m.journal.sourceDigest,
            before,
        );

        assert.equal(
            result.event.report.code,
            1,
        );

        assert.throws(
            () => m.step(
                'submit',

                {
                    sourceBase64: 'invalid!',
                },
            ),

            /base64/,
        );

        assert.throws(
            () => m.step(
                'submit',

                {
                    sourceBase64: encode(
                        INITIAL_SOURCE,
                    ),
                },
            ),

            /unchanged/,
        );
    },
);

// ============================================================
// Complete qualification and session continuity
// ============================================================

test(
    'full transition history and distinct-session continuity',
    () => {
        const m = machine();

        implemented(m);

        assert.equal(
            m.journal.phase,
            'continuity',
        );

        const receipt =
            m.journal.continuity;

        assert.throws(
            () => m.step(
                'resume',

                {
                    receipt,
                },
            ),

            /distinct session/,
        );

        assert.throws(
            () => m.step(
                'resume',

                {
                    receipt: 'wrong',

                    session: 'run-two',
                },
            ),

            /mismatch/,
        );

        assert.equal(
            m.step(
                'resume',

                {
                    receipt,

                    session: 'run-two',
                },
            ).phase,

            'complete',
        );

        assert.deepEqual(
            m.journal.events
                .filter(e => e.gate)
                .map(e => e.gate),

            [
                'Q01',
                'Q02',
                'Q03',
                'Q04',
                'Q05',
            ],
        );

        assert.throws(
            () => m.step(
                'resume',

                {
                    receipt,

                    session: 'run-three',
                },
            ),

            /invalid/,
        );
    },
);

// ============================================================
// Repository baseline and request estimates
// ============================================================

test(
    'changed HEAD and decreasing request estimate fail closed',
    () => {
        const m = machine();

        m.step('start');

        assert.throws(
            () => m.step(
                'probe',

                {
                    requests: 0,
                },
            ),

            /must not decrease/,
        );

        m.services.head = 'b'.repeat(40);

        assert.throws(
            () => m.step('probe'),

            /HEAD changed/,
        );
    },
);

// ============================================================
// Private persistence
// ============================================================

test(
    'journal persistence preserves main checkpoint and rejects corrupt source',
    t => {
        const dir = fs.mkdtempSync(
            path.join(
                os.tmpdir(),
                'ptn-qual-test-',
            ),
        );

        t.after(
            () => fs.rmSync(
                dir,

                {
                    recursive: true,

                    force: true,
                },
            ),
        );

        const repo = {
            dir,
        };

        const checkpoint = path.join(
            dir,
            'checkpoint.json',
        );

        fs.writeFileSync(
            checkpoint,
            '{"preserve":true}',
        );

        assert.equal(
            readJournal(repo),
            null,
        );

        const m = machine();

        m.step('start');

        writeJournal(
            repo,
            m.journal,
        );

        m.step('probe');

        writeJournal(
            repo,
            m.journal,
        );

        assert.deepEqual(
            readJournal(repo),

            m.journal,
        );

        assert.equal(
            fs.readFileSync(
                checkpoint,
                'utf8',
            ),

            '{"preserve":true}',
        );

        const q = structuredClone(
            m.journal,
        );

        q.source += '// corruption';

        fs.writeFileSync(
            path.join(
                dir,
                'qualification-v1.json',
            ),

            JSON.stringify(q),
        );

        assert.throws(
            () => readJournal(repo),

            /Invalid qualification journal/,
        );
    },
);

// ============================================================
// Actual child process validation
// ============================================================

test(
    'actual child verifies the initial defect and distinguishes execution failure',
    () => {
        const r = executeExercise(
            INITIAL_SOURCE,

            'repair',
        );

        assert.equal(
            r.code,
            1,
        );

        assert.deepEqual(
            r.checks
                .filter(c => !c.passed)
                .map(c => c.id),

            ['negative'],
        );

        assert.throws(
            () => executeExercise(
                'not valid JavaScript!!!',

                'repair',
            ),

            /execution failed/,
        );
    },
);

// ============================================================
// Actual CLI execution in a disposable Git repository
// ============================================================

test(
    'CLI completes delayed process receipt in disposable repository and preserves checkpoint',
    t => {
        const root = fs.mkdtempSync(
            path.join(
                os.tmpdir(),
                'ptn-qual-repo-',
            ),
        );

        t.after(
            () => fs.rmSync(
                root,

                {
                    recursive: true,

                    force: true,
                },
            ),
        );

        const base =
            'sunder-platform/infrastructure/maintenance/scripts';

        fs.mkdirSync(
            path.join(
                root,
                base,
            ),

            {
                recursive: true,
            },
        );

        // ----------------------------------------------------
        // Copy the real engineering modules
        // ----------------------------------------------------

        for (const name of [
            'engineering-core.mjs',

            'qualification-core.mjs',

            'qualification.mjs',

            'qualification-fixture.mjs',
        ]) {
            fs.copyFileSync(
                fileURLToPath(
                    new URL(
                        `../scripts/${name}`,

                        import.meta.url,
                    ),
                ),

                path.join(
                    root,
                    base,
                    name,
                ),
            );
        }

        // ----------------------------------------------------
        // Establish disposable repository identity
        // ----------------------------------------------------

        function git(...args) {
            const r = run(
                'git',

                [
                    '-c',

                    'core.hooksPath=' +
                    path.join(
                        root,
                        'no-hooks',
                    ),

                    '-c',

                    'commit.gpgsign=false',

                    ...args,
                ],

                root,

                {
                    env: gitEnvironment(),
                },
            );

            assert.ok(
                r.ok,

                r.stderr || r.error,
            );
        }

        git(
            'init',
            '-q',
            '-b',
            BRANCH,
        );

        git(
            'remote',
            'add',
            'origin',
            'https://github.com/Tsindwr/pantheon.git',
        );

        git(
            'add',
            '--',
            base,
        );

        git(
            '-c',
            'user.name=Fixture',

            '-c',
            'user.email=fixture@example.invalid',

            'commit',
            '-qm',
            'fixture',
        );

        // ----------------------------------------------------
        // Preserve an existing engineering checkpoint
        // ----------------------------------------------------

        const repo = openRepo(root);

        fs.mkdirSync(
            repo.dir,

            {
                recursive: true,
            },
        );

        const checkpoint = path.join(
            repo.dir,

            'checkpoint.json',
        );

        fs.writeFileSync(
            checkpoint,

            '{"preserve":true}',
        );

        const cli = path.join(
            root,

            base,

            'qualification.mjs',
        );

        const call = (
            action,
            ...args
        ) => {
            const parameters =
                action === 'state'
                    ? []
                    : [
                        '--session',
                        'test-run',

                        '--requests',
                        '0',
                    ];

            const r = run(
                process.execPath,

                [
                    cli,

                    action,

                    ...parameters,

                    ...args,
                ],

                root,

                {
                    timeout: 60000,
                },
            );

            assert.ok(
                r.ok,

                r.stderr || r.error,
            );

            return JSON.parse(
                r.stdout,
            );
        };

        // ----------------------------------------------------
        // Real qualification lifecycle
        // ----------------------------------------------------

        assert.equal(
            call('state').journal,

            null,
        );

        assert.equal(
            call('start').phase,

            'probe',
        );

        const probe = call('probe');

        assert.ok(
            probe.ms >= 5500,
        );

        assert.equal(
            call(
                'ack',

                '--receipt',

                probe.receipt,
            ).phase,

            'diagnose',
        );

        assert.equal(
            call('diagnose').phase,

            'repair',
        );

        // ----------------------------------------------------
        // Final ownership and persistence verification
        // ----------------------------------------------------

        const final = call('state');

        assert.equal(
            final.lease,

            null,
        );

        assert.equal(
            final.operationActive,

            false,
        );

        assert.equal(
            final.journal.phase,

            'repair',
        );

        assert.equal(
            fs.readFileSync(
                checkpoint,

                'utf8',
            ),

            '{"preserve":true}',
        );
    },
);