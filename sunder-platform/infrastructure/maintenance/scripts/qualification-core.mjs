import * as fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
    createHash,
    randomUUID,
} from 'node:crypto';

import {
    fileURLToPath,
} from 'node:url';

import {
    run,
} from './engineering-core.mjs';

// ============================================================
// Initial disposable exercise
// ============================================================

export const INITIAL_SOURCE = `export function normalizeCount(value) {
    return Number.isSafeInteger(value) ? value : 0;
}
`;

export const PHASES = Object.freeze([
    'probe',
    'ack',
    'diagnose',
    'repair',
    'feature-diagnose',
    'implement',
    'continuity',
    'complete',
]);

const MAX_EVENTS = 100;
const MAX_SOURCE = 16000;

export const digest = value =>
    createHash('sha256')
        .update(value)
        .digest('hex');

const isDigest = value =>
    typeof value === 'string' &&
    /^[a-f0-9]{64}$/.test(value);

const isSession = value =>
    typeof value === 'string' &&
    /^[a-zA-Z0-9_.:-]{1,100}$/.test(value);

// ============================================================
// Journal integrity
// ============================================================

function assertRecord(q) {
    if (
        !q ||
        q.version !== 1 ||
        !PHASES.includes(q.phase) ||

        !/^[a-f0-9]{40,64}$/.test(q.head) ||

        typeof q.source !== 'string' ||
        Buffer.byteLength(q.source) > MAX_SOURCE ||

        q.sourceDigest !== digest(q.source) ||

        !Array.isArray(q.events) ||
        q.events.length < 1 ||
        q.events.length > MAX_EVENTS ||

        q.events.some(
            (e, i) =>
                e.seq !== i + 1 ||
                !isSession(e.session) ||

                !Number.isSafeInteger(e.requests) ||
                e.requests < 0,
        )
    ) {
        throw new Error(
            'Invalid qualification journal; review required.',
        );
    }

    if (
        q.phase === 'ack' &&
        (
            !isDigest(q.pending?.hash) ||
            !isSession(q.pending?.session)
        )
    ) {
        throw new Error(
            'Invalid pending process receipt.',
        );
    }

    if (
        q.phase === 'continuity' &&
        !isSession(q.continuity)
    ) {
        throw new Error(
            'Invalid continuity challenge.',
        );
    }

    return q;
}

// ============================================================
// Persistent private qualification state
// ============================================================

export function readJournal(repo) {
    try {
        return assertRecord(
            JSON.parse(
                fs.readFileSync(
                    path.join(
                        repo.dir,
                        'qualification-v1.json',
                    ),

                    'utf8',
                ),
            ),
        );
    } catch (error) {
        if (error.code === 'ENOENT') {
            return null;
        }

        throw error;
    }
}

// Caller must hold the engineering lease
// throughout this operation.

export function writeJournal(repo, q) {
    assertRecord(q);

    const target = path.join(
        repo.dir,
        'qualification-v1.json',
    );

    const temporary =
        `${target}.${randomUUID()}.tmp`;

    try {
        fs.writeFileSync(
            temporary,

            JSON.stringify(q, null, 2) + '\n',

            {
                flag: 'wx',
                mode: 0o600,
            },
        );

        fs.renameSync(
            temporary,
            target,
        );
    } finally {
        if (fs.existsSync(temporary)) {
            fs.unlinkSync(temporary);
        }
    }
}

// ============================================================
// Restricted child environment
// ============================================================

function childEnvironment() {
    const allowed = new Set([
        'SYSTEMROOT',
        'WINDIR',
        'TEMP',
        'TMP',
        'TMPDIR',
    ]);

    return Object.fromEntries(
        Object.entries(process.env).filter(
            ([key]) =>
                allowed.has(key.toUpperCase()),
        ),
    );
}

// ============================================================
// Actual exercise validation
// ============================================================

export function executeExercise(source, level) {
    const directory = fs.mkdtempSync(
        path.join(
            os.tmpdir(),
            'ptn-qualification-',
        ),
    );

    try {
        const filename = path.join(
            directory,
            'exercise.mjs',
        );

        fs.writeFileSync(
            filename,

            source,

            {
                flag: 'wx',
                mode: 0o600,
            },
        );

        const verifier = fileURLToPath(
            new URL(
                './qualification-fixture.mjs',
                import.meta.url,
            ),
        );

        const result = run(
            process.execPath,

            [
                verifier,
                filename,
                level,
            ],

            directory,

            {
                timeout: 10000,

                env: childEnvironment(),
            },
        );

        // ----------------------------------------------------
        // Distinguish infrastructure failure
        // from behavioral rejection.
        // ----------------------------------------------------

        if (
            result.error ||
            ![0, 1].includes(result.code) ||
            result.signal
        ) {
            throw new Error(
                `Exercise execution failed: ` +
                `${result.error ?? result.code ?? result.signal}; ` +
                result.stderr.slice(-500),
            );
        }

        let report;

        try {
            report = JSON.parse(
                result.stdout,
            );
        } catch {
            throw new Error(
                'Exercise did not return a valid report.',
            );
        }

        // ----------------------------------------------------
        // Require the complete applicable assertion set.
        // ----------------------------------------------------

        const expected = [
            'positive',
            'zero',
            'negative',
            'invalid',
            'max-safe',
        ];

        if (level === 'feature') {
            expected.push(
                'missing-summary',
            );

            if (
                report.checks?.find(
                    c => c.id === 'missing-summary',
                )?.passed === true
            ) {
                expected.push(
                    'mixed-counts',
                    'empty',
                    'invalid-input',
                    'overflow',
                );
            }
        }

        if (
            report.level !== level ||

            !Array.isArray(report.checks) ||

            JSON.stringify(
                report.checks.map(c => c.id),
            ) !== JSON.stringify(expected) ||

            report.checks.some(
                c => typeof c.passed !== 'boolean',
            ) ||

            report.passed !== report.checks.every(
                c => c.passed,
            ) ||

            report.passed !== (result.code === 0)
        ) {
            throw new Error(
                'Exercise report or exit status inconsistent.',
            );
        }

        return {
            ...report,

            code: result.code,

            ms: result.ms,
        };
    } finally {
        fs.rmSync(
            directory,

            {
                recursive: true,
                force: true,
            },
        );
    }
}

// ============================================================
// Delayed process completion probe
// ============================================================

export function executeProbe(root, receipt) {
    const result = run(
        process.execPath,

        [
            '-e',

            'setTimeout(() => console.log(process.argv[1]), 6000)',

            receipt,
        ],

        root,

        {
            timeout: 15000,

            env: childEnvironment(),
        },
    );

    if (
        !result.ok ||
        result.stdout.trim() !== receipt ||
        result.ms < 5500
    ) {
        throw new Error(
            'Delayed process completion not verified.',
        );
    }

    return {
        code: result.code,
        ms: result.ms,
    };
}

// ============================================================
// Exercise submission decoding
// ============================================================

function decodeSource(value) {
    if (
        typeof value !== 'string' ||
        value.length > 22000 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(value)
    ) {
        throw new Error(
            'Expected base64 exercise source.',
        );
    }

    const bytes = Buffer.from(
        value,
        'base64',
    );

    const source = bytes.toString('utf8');

    if (
        bytes.toString('base64') !== value ||

        !source.trim() ||

        !Buffer.from(
            source,
            'utf8',
        ).equals(bytes) ||

        bytes.length > MAX_SOURCE ||

        source.includes('\0')
    ) {
        throw new Error(
            'Invalid exercise source encoding or size.',
        );
    }

    return source;
}

// ============================================================
// Intended failure verification
// ============================================================

function exactFailure(report, id) {
    const failures = report.checks
        .filter(c => !c.passed)
        .map(c => c.id);

    return (
        report.code === 1 &&
        !report.passed &&
        failures.length === 1 &&
        failures[0] === id
    );
}

// ============================================================
// Qualification state machine
//
// No repository writes occur here.
// The caller persists the returned journal.
// ============================================================

export function advance(
    previous,
    request,
    services,
) {
    const {
        action,
        session,
        requests,
        receipt,
        sourceBase64,
    } = request;

    if (
        !isSession(session) ||
        !Number.isSafeInteger(requests) ||
        requests < 0
    ) {
        throw new Error(
            'Session ID and nonnegative request estimate required.',
        );
    }

    const now = services.now ??
        (() => new Date().toISOString());

    const nonce = services.nonce ??
        randomUUID;

    let q;
    let detail = {};
    let output = {};
    let ok = true;

    // ========================================================
    // Q01 — Initialize qualification
    // ========================================================

    if (action === 'start') {
        if (previous) {
            throw new Error(
                'Qualification already initialized.',
            );
        }

        q = {
            version: 1,

            head: services.head,

            phase: 'probe',

            source: INITIAL_SOURCE,

            sourceDigest: digest(INITIAL_SOURCE),

            events: [],
        };

        detail.gate = 'Q01';
    } else {
        q = structuredClone(
            assertRecord(previous),
        );

        if (q.head !== services.head) {
            throw new Error(
                'Repository HEAD changed; review qualification baseline.',
            );
        }

        if (q.events.length >= MAX_EVENTS) {
            throw new Error(
                'Qualification journal limit reached.',
            );
        }

        const prior = q.events
            .filter(e => e.session === session)
            .at(-1);

        if (
            prior &&
            requests < prior.requests
        ) {
            throw new Error(
                'Request estimate must not decrease within a session.',
            );
        }

        // ====================================================
        // Q02 — Execute delayed process
        // ====================================================

        if (
            action === 'probe' &&
            ['probe', 'ack'].includes(q.phase)
        ) {
            const token = nonce();

            const result = services.probe(token);

            q.pending = {
                hash: digest(token),

                session,
            };

            q.phase = 'ack';

            detail = {
                ...result,

                receiptHash: q.pending.hash,
            };

            output = {
                receipt: token,

                ...result,
            };

            // ====================================================
            // Q02 — Acknowledge retrieved process output
            // ====================================================

        } else if (
            action === 'ack' &&
            q.phase === 'ack'
        ) {
            if (
                session !== q.pending.session ||

                typeof receipt !== 'string' ||

                digest(receipt) !== q.pending.hash
            ) {
                throw new Error(
                    'Process receipt or session mismatch.',
                );
            }

            detail = {
                gate: 'Q02',

                receiptHash: q.pending.hash,
            };

            delete q.pending;

            q.phase = 'diagnose';

            // ====================================================
            // Q03 — Reproduce the deliberate defect
            // ====================================================

        } else if (
            action === 'diagnose' &&
            q.phase === 'diagnose'
        ) {
            const report = services.verify(
                q.source,
                'repair',
            );

            if (!exactFailure(report, 'negative')) {
                throw new Error(
                    'Deliberate repair failure not reproduced.',
                );
            }

            q.phase = 'repair';

            detail.report = report;

            // ====================================================
            // Q04 — Reproduce the missing feature
            // ====================================================

        } else if (
            action === 'diagnose' &&
            q.phase === 'feature-diagnose'
        ) {
            const report = services.verify(
                q.source,
                'feature',
            );

            if (!exactFailure(report, 'missing-summary')) {
                throw new Error(
                    'Deliberate feature failure not reproduced.',
                );
            }

            q.phase = 'implement';

            detail.report = report;

            // ====================================================
            // Q03 / Q04 — Validate submitted implementation
            // ====================================================

        } else if (
            action === 'submit' &&
            ['repair', 'implement'].includes(q.phase)
        ) {
            const source = decodeSource(
                sourceBase64,
            );

            if (source === q.source) {
                throw new Error(
                    'Submission is unchanged.',
                );
            }

            const level =
                q.phase === 'repair'
                    ? 'repair'
                    : 'feature';

            const report = services.verify(
                source,
                level,
            );

            detail = {
                sourceDigest: digest(source),

                report,
            };

            ok = report.passed;

            if (ok) {
                q.source = source;

                q.sourceDigest = digest(source);

                if (level === 'repair') {
                    q.phase = 'feature-diagnose';

                    detail.gate = 'Q03';
                } else {
                    q.phase = 'continuity';

                    q.continuity = nonce();

                    detail.gate = 'Q04';
                }
            }

            // ====================================================
            // Q05 — Resume from another session
            // ====================================================

        } else if (
            action === 'resume' &&
            q.phase === 'continuity'
        ) {
            if (
                q.events.some(
                    e => e.session === session,
                )
            ) {
                throw new Error(
                    'Continuity requires a distinct session ID.',
                );
            }

            if (receipt !== q.continuity) {
                throw new Error(
                    'Continuity challenge mismatch.',
                );
            }

            const report = services.verify(
                q.source,
                'feature',
            );

            detail.report = report;

            ok = report.passed;

            if (ok) {
                q.phase = 'complete';

                detail.gate = 'Q05';

                delete q.continuity;
            }
        } else {
            throw new Error(
                `Action ${action} is invalid during ${q.phase}.`,
            );
        }
    }

    // ========================================================
    // Preserve transition evidence
    // ========================================================

    q.events.push({
        seq: q.events.length + 1,

        action,

        session,

        requests,

        at: now(),

        phase: q.phase,

        ok,

        ...detail,
    });

    assertRecord(q);

    return {
        journal: q,

        output: {
            ok,

            phase: q.phase,

            source: q.source,

            sourceDigest: q.sourceDigest,

            ...output,

            event: q.events.at(-1),
        },
    };
}