import {
    fileURLToPath,
} from 'node:url';

import {
    openRepo,
    state,
    claim,
    guard,
    release,
    run,
    gitEnvironment,
} from './engineering-core.mjs';

import {
    advance,
    readJournal,
    writeJournal,
    executeExercise,
    executeProbe,
} from './qualification-core.mjs';

// ============================================================
// Repository identity
// ============================================================

const root = fileURLToPath(
    new URL(
        '../../../../',
        import.meta.url,
    ),
);

const privatePatch =
    'sunder-platform/infrastructure/supabase/patches/PTN-SEC-B01-01';

// ============================================================
// Explicit command contract
// ============================================================

const options = {
    state: [],

    start: [],

    probe: [],

    ack: ['receipt'],

    diagnose: [],

    submit: ['source-base64'],

    resume: ['receipt'],
};

function parse(args) {
    const [
        action,
        ...rest
    ] = args;

    if (!Object.hasOwn(options, action)) {
        throw new Error(
            'Unknown qualification action.',
        );
    }

    const allowed =
        action === 'state'
            ? []
            : [
                'session',
                'requests',
                ...options[action],
            ];

    const parsed = {};

    for (let i = 0; i < rest.length; i += 2) {
        const name =
            rest[i].startsWith('--')
                ? rest[i].slice(2)
                : '';

        const value = rest[i + 1];

        if (
            !allowed.includes(name) ||
            value === undefined ||
            Object.hasOwn(parsed, name)
        ) {
            throw new Error(
                `Invalid argument: ${rest[i]}`,
            );
        }

        parsed[name] = value;
    }

    return {
        action,

        session: parsed.session,

        requests: /^\d+$/.test(parsed.requests ?? '')
            ? Number(parsed.requests)
            : NaN,

        receipt: parsed.receipt,

        sourceBase64: parsed['source-base64'],
    };
}

// ============================================================
// Confidentiality boundary
// ============================================================

function assertPrivate(repo) {
    const tracked = run(
        'git',

        [
            'ls-files',
            '--',
            privatePatch,
        ],

        repo.root,

        {
            env: gitEnvironment(),
        },
    );

    if (
        !tracked.ok ||
        tracked.stdout.trim()
    ) {
        throw new Error(
            'Private publication boundary not verified.',
        );
    }
}

// ============================================================
// Qualification execution
// ============================================================

function execute(request) {
    const repo = openRepo(root);

    // --------------------------------------------------------
    // Read only state inspection
    // --------------------------------------------------------

    if (request.action === 'state') {
        const current = state(repo);

        const journal = readJournal(repo);

        return {
            ok: true,

            head: current.head,

            branch: current.branch,

            lease: current.lease,

            operationActive: current.operationActive,

            baselineMatches:
                !journal ||
                journal.head === current.head,

            journal,
        };
    }

    // --------------------------------------------------------
    // Acquire engineering ownership
    // --------------------------------------------------------

    const owner = claim(
        repo,
        'qualification',
    );

    try {
        assertPrivate(repo);

        const guarded = guard(
            repo,

            owner.token,

            [
                privatePatch,
            ],
        );

        if (
            guarded.changes.some(
                c => c.status !== '??',
            )
        ) {
            throw new Error(
                'Qualification requires a clean tracked working tree.',
            );
        }

        // ----------------------------------------------------
        // Execute one bounded transition
        // ----------------------------------------------------

        const result = advance(
            readJournal(repo),

            request,

            {
                head: guarded.head,

                probe: receipt => executeProbe(
                    repo.root,
                    receipt,
                ),

                verify: executeExercise,
            },
        );

        // ----------------------------------------------------
        // Verify workspace consistency
        // ----------------------------------------------------

        assertPrivate(repo);

        const after = guard(
            repo,

            owner.token,

            [
                privatePatch,
            ],
        );

        if (
            after.head !== guarded.head ||

            JSON.stringify(after.changes) !==
            JSON.stringify(guarded.changes)
        ) {
            throw new Error(
                'Working tree changed during qualification.',
            );
        }

        // ----------------------------------------------------
        // Persist private transition evidence
        // ----------------------------------------------------

        writeJournal(
            repo,
            result.journal,
        );

        return result.output;
    } finally {
        release(
            repo,
            owner.token,
        );
    }
}

// ============================================================
// CLI entry point
// ============================================================

try {
    const result = execute(
        parse(
            process.argv.slice(2),
        ),
    );

    console.log(
        JSON.stringify(
            result,
            null,
            2,
        ),
    );

    if (!result.ok) {
        process.exitCode = 1;
    }
} catch (error) {
    console.error(
        JSON.stringify(
            {
                ok: false,

                error: error.message,
            },
            null,
            2,
        ),
    );

    process.exitCode = 1;
}