import { fileURLToPath } from 'node:url';
import * as core from './engineering-core.mjs';

const root = fileURLToPath(
    new URL('../../../../', import.meta.url),
);

const spec = {
    state: [],
    doctor: [],

    claim: ['owner'],

    guard: [
        'token',
        'allow',
    ],

    validate: [
        'token',
        'suite',
    ],

    checkpoint: [
        'token',
        'batch',
        'status',
        'summary',
        'next',
        'requests',
        'suite',
    ],

    release: ['token'],
};

function parse(command, args) {
    if (!Object.hasOwn(spec, command)) {
        throw new Error(
            `Unknown command: ${command ?? '(missing)'}`,
        );
    }

    const out = {
        allow: [],
    };

    for (let i = 0; i < args.length; i += 2) {
        const key = args[i].startsWith('--')
            ? args[i].slice(2)
            : '';

        const value = args[i + 1];

        if (
            !spec[command].includes(key) ||
            value === undefined ||
            value.startsWith('--')
        ) {
            throw new Error(
                `Invalid argument: ${args[i]}`,
            );
        }

        if (key === 'allow') {
            out.allow.push(value);
        } else {
            if (Object.hasOwn(out, key)) {
                throw new Error(
                    `Duplicate argument: ${key}`,
                );
            }

            out[key] = value;
        }
    }

    return out;
}

try {
    const [
        command,
        ...args
    ] = process.argv.slice(2);

    const o = parse(command, args);
    const repo = core.openRepo(root);

    let result;

    switch (command) {
        case 'state':
            result = core.state(repo);
            break;

        case 'doctor':
            result = core.doctor(repo);
            break;

        case 'claim':
            result = core.claim(
                repo,
                o.owner,
            );
            break;

        case 'guard':
            result = core.guard(
                repo,
                o.token,
                o.allow,
            );
            break;

        case 'validate':
            result = core.validate(
                repo,
                o.token,
                o.suite,
            );
            break;

        case 'checkpoint':
            result = core.checkpoint(
                repo,
                o.token,
                {
                    ...o,

                    requests: /^\d+$/.test(o.requests ?? '')
                        ? Number(o.requests)
                        : NaN,
                },
            );
            break;

        case 'release':
            result = core.release(
                repo,
                o.token,
            );
            break;
    }

    const ok =
        command !== 'validate' ||
        result.passed;

    console.log(
        JSON.stringify({
            ok,
            command,
            result,
        }, null, 2),
    );

    if (!ok) {
        process.exitCode = 1;
    }
} catch (e) {
    console.error(
        JSON.stringify({
            ok: false,
            error: e.message,
        }, null, 2),
    );

    process.exitCode = 1;
}