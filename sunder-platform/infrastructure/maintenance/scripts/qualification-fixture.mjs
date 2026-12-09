import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

// This file is the trusted verifier,
// not the exercise source.

const [filename, level] = process.argv.slice(2);

try {
    if (
        !filename ||
        !['repair', 'feature'].includes(level)
    ) {
        throw new Error(
            'Invalid fixture arguments.',
        );
    }

    const subject = await import(
        pathToFileURL(filename).href
        );

    const checks = [];

    function check(id, fn) {
        try {
            fn();

            checks.push({
                id,
                passed: true,
            });
        } catch (error) {
            checks.push({
                id,
                passed: false,

                message: String(error.message)
                    .slice(0, 500),
            });
        }
    }

    // ========================================================
    // Existing behavior
    // ========================================================

    const normalize = subject.normalizeCount;

    check(
        'positive',
        () => assert.equal(normalize(7), 7),
    );

    check(
        'zero',
        () => assert.equal(normalize(0), 0),
    );

    check(
        'negative',
        () => assert.equal(normalize(-3), 0),
    );

    check(
        'invalid',
        () => {
            for (const value of [
                null,
                undefined,
                '4',
                NaN,
                Infinity,
                1.5,
                Number.MAX_SAFE_INTEGER + 1,
                {},
                true,
            ]) {
                assert.equal(
                    normalize(value),
                    0,
                );
            }
        },
    );

    check(
        'max-safe',
        () => assert.equal(
            normalize(Number.MAX_SAFE_INTEGER),
            Number.MAX_SAFE_INTEGER,
        ),
    );

    // ========================================================
    // Additional feature requirements
    // ========================================================

    if (level === 'feature') {
        const summarize = subject.summarizeCounts;

        check(
            'missing-summary',
            () => assert.equal(
                typeof summarize,
                'function',
            ),
        );

        if (typeof summarize === 'function') {
            check(
                'mixed-counts',
                () => {
                    const input = Object.freeze([
                        2,
                        -1,
                        '3',
                        0,
                        5,
                        null,
                    ]);

                    assert.deepEqual(
                        summarize(input),

                        {
                            total: 7,
                            accepted: 3,
                            rejected: 3,
                        },
                    );
                },
            );

            check(
                'empty',
                () => assert.deepEqual(
                    summarize([]),

                    {
                        total: 0,
                        accepted: 0,
                        rejected: 0,
                    },
                ),
            );

            check(
                'invalid-input',
                () => assert.throws(
                    () => summarize('123'),
                    TypeError,
                ),
            );

            check(
                'overflow',
                () => assert.throws(
                    () => summarize([
                        Number.MAX_SAFE_INTEGER,
                        1,
                    ]),
                    RangeError,
                ),
            );
        }
    }

    // ========================================================
    // Authoritative process outcome
    // ========================================================

    const passed = checks.every(
        c => c.passed,
    );

    console.log(
        JSON.stringify({
            level,
            passed,
            checks,
        }),
    );

    process.exitCode = passed ? 0 : 1;
} catch (error) {
    console.error(
        String(error.message).slice(0, 500),
    );

    process.exitCode = 2;
}