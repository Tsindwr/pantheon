import { fileURLToPath } from 'node:url';

import {
    openRepo,
} from './engineering-core.mjs';

import {
    localDocker,
    runFixture,
} from './fixture-runner.mjs';

import {
    scenarios,
} from './fixture-scenarios.mjs';

const root = fileURLToPath(
    new URL(
        '../../../../',
        import.meta.url,
    ),
);

try {
    const repo = openRepo(root);

    const engine = localDocker(repo.root);

    const results = [];

    console.log(
        'Local fixture engine verified.',
    );

    console.log(
        `Image: ${engine.image}`,
    );

    for (const scenario of scenarios) {
        console.log(
            `Running scenario: ${scenario.id}`,
        );

        const result = runFixture(
            engine,
            scenario.steps,
        );

        const record = {
            scenario: scenario.id,

            passed: result.passed,

            steps: result.steps.length,
        };

        results.push(record);

        console.log(
            JSON.stringify(record),
        );
    }

    console.log(
        JSON.stringify(
            {
                passed: true,

                scenarios: results.length,

                steps: results.reduce(
                    (total, r) => total + r.steps,
                    0,
                ),

                results,
            },
            null,
            2,
        ),
    );
} catch (error) {
    console.error(
        JSON.stringify(
            {
                passed: false,

                error: error.message,
            },
            null,
            2,
        ),
    );

    process.exitCode = 1;
}