import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { fileURLToPath } from 'node:url';

import * as core from '../scripts/engineering-core.mjs';

const base = 'sunder-platform/infrastructure/maintenance';

// ============================================================
// Disposable test repository
// ============================================================

function fixture(t) {
    const root = fs.mkdtempSync(
        path.join(os.tmpdir(), 'ptn-ae-'),
    );

    t.after(() => {
        fs.rmSync(root, {
            recursive: true,
            force: true,
        });
    });

    function git(...args) {
        const r = core.run(
            'git',
            [
                '-c',
                'core.hooksPath=' + path.join(root, 'no-hooks'),

                '-c',
                'commit.gpgsign=false',

                ...args,
            ],
            root,
            {
                env: core.gitEnvironment(),
            },
        );

        assert.ok(
            r.ok,
            r.stderr || r.error,
        );

        return r.stdout.trim();
    }

    git(
        'init',
        '-q',
        '-b',
        core.BRANCH,
    );

    git(
        'remote',
        'add',
        'origin',
        'https://github.com/Tsindwr/pantheon.git',
    );

    git(
        '-c',
        'user.name=Fixture',

        '-c',
        'user.email=fixture@example.invalid',

        'commit',
        '--allow-empty',
        '-qm',
        'fixture',
    );

    const repo = core.openRepo(root);

    function put(p, content) {
        const target = path.join(root, p);

        fs.mkdirSync(
            path.dirname(target),
            {
                recursive: true,
            },
        );

        fs.writeFileSync(target, content);
    }

    return {
        root,
        repo,
        git,
        put,
    };
}

function seed(f, pass = true) {
    f.put(
        `${base}/scripts/engineering-core.mjs`,
        '// fixture\n',
    );

    f.put(
        `${base}/scripts/bootstrap.mjs`,
        '// fixture\n',
    );

    f.put(
        `${base}/tests/engineering-core.test.mjs`,
        `import { test } from 'node:test';\n` +
        `import assert from 'node:assert/strict';\n` +
        `test('fixture',()=>assert.ok(${pass}));\n`,
    );
}

function record(suite = 'bootstrap') {
    return {
        batch: 'TEST',
        status: 'validated',
        summary: 'fixture validated',
        next: 'next fixture',
        requests: 2,
        suite,
    };
}

// ============================================================
// Repository inspection
// ============================================================

test(
    'missing private state is normal and inspection is read only',
    t => {
        const f = fixture(t);
        const s = core.state(f.repo);

        assert.deepEqual(s.changes, []);
        assert.equal(s.checkpoint, null);
        assert.equal(s.lease, null);

        assert.equal(
            fs.existsSync(f.repo.dir),
            false,
        );
    },
);

test(
    'wrong branch, origin and nested directory are rejected',
    t => {
        const f = fixture(t);

        f.git('branch', '-m', 'wrong');

        assert.throws(
            () => core.openRepo(f.root),
            /Unauthorized branch/,
        );

        f.git(
            'branch',
            '-m',
            core.BRANCH,
        );

        f.git(
            'remote',
            'set-url',
            'origin',
            'https://example.invalid/other.git',
        );

        assert.throws(
            () => core.openRepo(f.root),
            /Unexpected repository origin/,
        );

        f.git(
            'remote',
            'set-url',
            'origin',
            'https://github.com/Tsindwr/pantheon.git',
        );

        f.put('nested/a', 'x');

        assert.throws(
            () => core.openRepo(
                path.join(f.root, 'nested'),
            ),
            /Expected repository root/,
        );
    },
);

test(
    'Git status parser preserves spaces and rename source',
    () => {
        assert.deepEqual(
            core.parseStatus(
                '?? spaced file\0R  new name\0old name\0',
            ),
            [
                {
                    status: '??',
                    path: 'spaced file',
                },
                {
                    status: 'R ',
                    path: 'new name',
                    from: 'old name',
                },
            ],
        );

        assert.throws(
            () => core.parseStatus('R  new\0'),
            /Missing rename/,
        );
    },
);

// ============================================================
// Session ownership
// ============================================================

test(
    'lease exclusivity, wrong token and read-only public state',
    t => {
        const f = fixture(t);

        const l = core.claim(
            f.repo,
            'fixture',
        );

        assert.throws(
            () => core.claim(f.repo, 'other'),
            /lease already exists/,
        );

        assert.equal(
            core.state(f.repo).lease.id,
            l.id,
        );

        assert.equal(
            core.state(f.repo).lease.token,
            undefined,
        );

        assert.throws(
            () => core.release(f.repo, 'wrong'),
            /matching active lease/,
        );

        assert.equal(
            core.release(f.repo, l.token).released,
            l.id,
        );

        assert.equal(
            core.state(f.repo).lease,
            null,
        );
    },
);

test(
    'guard rejects unrelated files, sibling prefix and traversal',
    t => {
        const f = fixture(t);

        const l = core.claim(
            f.repo,
            'fixture',
        );

        f.put('allowed/a', 'x');

        assert.equal(
            core.guard(
                f.repo,
                l.token,
                ['allowed'],
            ).guarded,
            true,
        );

        f.put('allowed-other/b', 'x');

        assert.throws(
            () => core.guard(
                f.repo,
                l.token,
                ['allowed'],
            ),
            /Unexpected dirty paths/,
        );

        assert.throws(
            () => core.guard(
                f.repo,
                l.token,
                ['../'],
            ),
            /Invalid permitted path/,
        );
    },
);

test(
    'interrupted operation is not silently reclaimed',
    t => {
        const f = fixture(t);

        const l = core.claim(
            f.repo,
            'fixture',
        );

        fs.mkdirSync(
            path.join(
                f.repo.dir,
                'operation.lock',
            ),
        );

        assert.equal(
            core.state(f.repo).operationActive,
            true,
        );

        assert.throws(
            () => core.release(
                f.repo,
                l.token,
            ),
            /Another operation/,
        );

        assert.throws(
            () => core.guard(
                f.repo,
                l.token,
            ),
            /Another operation/,
        );
    },
);

// ============================================================
// Validation evidence and checkpoints
// ============================================================

test(
    'checkpoint requires matching passing evidence, detects changed inputs and survives release',
    t => {
        const f = fixture(t);

        seed(f);

        const l = core.claim(
            f.repo,
            'fixture',
        );

        assert.throws(
            () => core.checkpoint(
                f.repo,
                l.token,
                record(),
            ),
            /passing validation evidence/,
        );

        const v = core.validate(
            f.repo,
            l.token,
            'bootstrap',
        );

        assert.equal(
            v.passed,
            true,
            v.stdout + v.stderr,
        );

        const saved = core.checkpoint(
            f.repo,
            l.token,
            record(),
        );

        assert.equal(
            saved.evidence.digest,
            v.digest,
        );

        f.put(
            `${base}/scripts/bootstrap.mjs`,
            '// changed\n',
        );

        assert.throws(
            () => core.checkpoint(
                f.repo,
                l.token,
                record(),
            ),
            /passing validation evidence/,
        );

        core.release(
            f.repo,
            l.token,
        );

        assert.deepEqual(
            core.state(f.repo).checkpoint,
            saved,
        );

        const next = core.claim(
            f.repo,
            'next fixture',
        );

        assert.throws(
            () => core.checkpoint(
                f.repo,
                next.token,
                record(),
            ),
            /passing validation evidence/,
        );
    },
);

test(
    'failure evidence cannot authorize a validated checkpoint; progress can be saved',
    t => {
        const f = fixture(t);

        seed(f, false);

        const l = core.claim(
            f.repo,
            'fixture',
        );

        const v = core.validate(
            f.repo,
            l.token,
            'bootstrap',
        );

        assert.equal(v.passed, false);
        assert.equal(v.code, 1);

        assert.throws(
            () => core.checkpoint(
                f.repo,
                l.token,
                record(),
            ),
            /passing validation evidence/,
        );

        const saved = core.checkpoint(
            f.repo,
            l.token,
            {
                ...record(),
                status: 'blocked',
            },
        );

        assert.equal(
            saved.evidence.passed,
            false,
        );

        assert.throws(
            () => core.validate(
                f.repo,
                l.token,
                'toString',
            ),
            /Unknown validation suite/,
        );

        assert.throws(
            () => core.checkpoint(
                f.repo,
                l.token,
                {
                    ...record(),
                    requests: -1,
                },
            ),
            /Invalid checkpoint/,
        );
    },
);

// ============================================================
// Native execution
// ============================================================

test(
    'native execution captures errors and timeouts',
    t => {
        const f = fixture(t);

        assert.equal(
            core.run(
                process.execPath,
                ['-e', 'process.exit(7)'],
                f.root,
            ).code,
            7,
        );

        const slow = core.run(
            process.execPath,
            [
                '-e',
                'setTimeout(()=>{},5000)',
            ],
            f.root,
            {
                timeout: 50,
            },
        );

        assert.equal(slow.ok, false);
        assert.equal(slow.error, 'ETIMEDOUT');
    },
);

// ============================================================
// Worktree isolation
// ============================================================

test(
    'linked worktrees have distinct private state',
    t => {
        const f = fixture(t);

        const sibling = path.join(
            f.root,
            '..',
            path.basename(f.root) + '-linked',
        );

        t.after(() => {
            fs.rmSync(sibling, {
                recursive: true,
                force: true,
            });
        });

        f.git(
            'worktree',
            'add',
            '-q',
            '--detach',
            sibling,
        );

        assert.throws(
            () => core.openRepo(sibling),
            /Unauthorized branch/,
        );

        f.git(
            'branch',
            '-m',
            'original-fixture',
        );

        const r = core.run(
            'git',
            [
                '-c',
                'core.hooksPath=' +
                path.join(f.root, 'no-hooks'),

                'switch',
                '-c',
                core.BRANCH,
            ],
            sibling,
            {
                env: core.gitEnvironment(),
            },
        );

        assert.ok(r.ok, r.stderr);

        const linked = core.openRepo(sibling);

        assert.notEqual(
            linked.gitDir,
            f.repo.gitDir,
        );

        core.claim(
            linked,
            'linked',
        );

        assert.equal(
            fs.existsSync(f.repo.dir),
            false,
        );
    },
);

// ============================================================
// Incomplete validation recovery
// ============================================================

test(
    'missing inputs invalidate earlier evidence without preventing blocked checkpoint',
    t => {
        const f = fixture(t);

        seed(f);

        const l = core.claim(
            f.repo,
            'fixture',
        );

        assert.equal(
            core.validate(
                f.repo,
                l.token,
                'bootstrap',
            ).passed,
            true,
        );

        fs.unlinkSync(
            path.join(
                f.root,
                `${base}/scripts/bootstrap.mjs`,
            ),
        );

        assert.throws(
            () => core.validate(
                f.repo,
                l.token,
                'bootstrap',
            ),
            /ENOENT/,
        );

        assert.equal(
            core.checkpoint(
                f.repo,
                l.token,
                {
                    ...record(),
                    status: 'blocked',
                },
            ).evidence,
            null,
        );

        seed(f);

        assert.throws(
            () => core.checkpoint(
                f.repo,
                l.token,
                record(),
            ),
            /passing validation evidence/,
        );
    },
);

// ============================================================
// Complete command interface
// ============================================================

test(
    'CLI resolves its own repository and completes a validated lease lifecycle',
    t => {
        const f = fixture(t);

        seed(f);

        for (const name of [
            'bootstrap.mjs',
            'engineering-core.mjs',
        ]) {
            f.put(
                `${base}/scripts/${name}`,

                fs.readFileSync(
                    fileURLToPath(
                        new URL(
                            `../scripts/${name}`,
                            import.meta.url,
                        ),
                    ),
                ),
            );
        }

        const cli = path.join(
            f.root,
            base,
            'scripts',
            'bootstrap.mjs',
        );

        const call = (...args) => core.run(
            process.execPath,
            [cli, ...args],
            os.tmpdir(),
        );

        const parse = r => {
            assert.ok(r.ok, r.stderr);

            return JSON.parse(r.stdout).result;
        };

        assert.equal(
            parse(call('state')).branch,
            core.BRANCH,
        );

        const l = parse(
            call(
                'claim',
                '--owner',
                'cli fixture',
            ),
        );

        assert.equal(
            parse(call(
                'guard',
                '--token',
                l.token,
                '--allow',
                base,
            )).guarded,
            true,
        );

        assert.equal(
            parse(call(
                'validate',
                '--token',
                l.token,
                '--suite',
                'bootstrap',
            )).passed,
            true,
        );

        assert.equal(
            parse(call(
                'checkpoint',
                '--token',
                l.token,
                '--batch',
                'CLI',
                '--status',
                'validated',
                '--suite',
                'bootstrap',
                '--summary',
                'passed',
                '--next',
                'release',
                '--requests',
                '3',
            )).status,
            'validated',
        );

        assert.equal(
            parse(call(
                'release',
                '--token',
                l.token,
            )).released,
            l.id,
        );

        assert.equal(
            parse(call('state')).checkpoint.batch,
            'CLI',
        );

        assert.equal(
            call(
                'release',
                '--token',
                l.token,
            ).code,
            1,
        );

        assert.equal(
            call(
                'state',
                '--bogus',
                'x',
            ).code,
            1,
        );
    },
);