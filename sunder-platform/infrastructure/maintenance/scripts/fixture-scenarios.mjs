// ============================================================
// Synthetic database fixture
// ============================================================

const setup = `
CREATE ROLE fixture_reader NOLOGIN INHERIT;
CREATE ROLE fixture_group NOLOGIN;

CREATE TABLE public.fixture_record(
    id bigserial PRIMARY KEY
);

INSERT INTO public.fixture_record
DEFAULT VALUES;

GRANT SELECT
ON public.fixture_record
TO fixture_reader;

GRANT USAGE
ON SEQUENCE public.fixture_record_id_seq
TO fixture_reader;

CREATE FUNCTION public.fixture_helper()
RETURNS integer
LANGUAGE sql
AS $$
    SELECT 42
$$;

CREATE FUNCTION public.fixture_caller()
RETURNS integer
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
    SELECT public.fixture_helper()
$$;

GRANT EXECUTE
ON FUNCTION public.fixture_helper()
TO fixture_reader;
`;

// ============================================================
// Synthetic transactional remediation
// ============================================================

const patch = `
BEGIN;

ALTER TABLE public.fixture_record
ENABLE ROW LEVEL SECURITY;

REVOKE SELECT
ON public.fixture_record
FROM fixture_reader;

REVOKE USAGE
ON SEQUENCE public.fixture_record_id_seq
FROM fixture_reader;

REVOKE EXECUTE
ON FUNCTION public.fixture_helper()
FROM PUBLIC, fixture_reader;

DO $$
BEGIN
    IF has_table_privilege(
        'fixture_reader',
        'public.fixture_record',
        'SELECT'
    ) THEN
        RAISE EXCEPTION
            'fixture inherited privilege remains';
    END IF;

    IF has_sequence_privilege(
        'fixture_reader',
        'public.fixture_record_id_seq',
        'USAGE'
    ) OR has_function_privilege(
        'fixture_reader',
        'public.fixture_helper()',
        'EXECUTE'
    ) THEN
        RAISE EXCEPTION
            'fixture restricted privilege remains';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_proc
        WHERE oid = to_regprocedure(
            'public.fixture_caller()'
        )
        AND prosecdef
    ) THEN
        RAISE EXCEPTION
            'fixture caller missing';
    END IF;
END
$$;

COMMIT;
`;

// ============================================================
// Deterministic catalog snapshot
// ============================================================

const snapshot = `
SELECT jsonb_build_object(
    'relations',
    (
        SELECT jsonb_agg(
            jsonb_build_array(
                c.relname,
                c.relrowsecurity,
                c.relacl::text
            )
            ORDER BY c.relname
        )
        FROM pg_class c
        JOIN pg_namespace n
            ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
        AND c.relname LIKE 'fixture_%'
    ),
    'functions',
    (
        SELECT jsonb_agg(
            jsonb_build_array(
                p.proname,
                p.prosecdef,
                p.proacl::text
            )
            ORDER BY p.proname
        )
        FROM pg_proc p
        JOIN pg_namespace n
            ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
        AND p.proname LIKE 'fixture_%'
    )
)::text;
`;

// ============================================================
// Scenario construction
// ============================================================

const pass = (
    id,
    sql,
    options = {},
) => ({
    id,
    sql,
    expect: 'pass',
    ...options,
});

const reject = (
    id,
    sql,
    state,
    message,
) => ({
    id,
    sql,
    expect: 'reject',
    states: [state],

    ...(message
        ? { message }
        : {}),
});

function negative(
    id,
    mutation,
    state,
    message,
) {
    return {
        id,

        steps: [
            pass(
                'setup',
                setup,
            ),

            pass(
                'mutation',
                mutation,
            ),

            pass(
                'before',
                snapshot,
            ),

            reject(
                'apply-rejected',
                patch,
                state,
                message,
            ),

            pass(
                'after',
                snapshot,
                {
                    sameAs: 'before',
                },
            ),
        ],
    };
}

// ============================================================
// Registered synthetic scenarios
// ============================================================

export const scenarios = [
    {
        id: 'positive-and-repeat',

        steps: [
            pass(
                'setup',
                setup,
            ),

            pass(
                'apply',
                patch,
            ),

            pass(
                'first-state',
                snapshot,
            ),

            pass(
                'repeat',
                patch,
            ),

            pass(
                'second-state',
                snapshot,
                {
                    sameAs: 'first-state',
                },
            ),

            pass(
                'caller',
                `
                SET ROLE fixture_reader;

                SELECT public.fixture_caller();
                `,
                {
                    last: '42',
                },
            ),

            reject(
                'table-denied',
                `
                SET ROLE fixture_reader;

                SELECT id
                FROM public.fixture_record;
                `,
                '42501',
            ),

            reject(
                'sequence-denied',
                `
                SET ROLE fixture_reader;

                SELECT nextval(
                    'public.fixture_record_id_seq'
                );
                `,
                '42501',
            ),

            reject(
                'helper-denied',
                `
                SET ROLE fixture_reader;

                SELECT public.fixture_helper();
                `,
                '42501',
            ),
        ],
    },

    negative(
        'missing-sequence',
        `
        ALTER SEQUENCE public.fixture_record_id_seq
        RENAME TO fixture_missing_seq;
        `,
        '42P01',
        'fixture_record_id_seq',
    ),

    negative(
        'inherited-grant',
        `
        GRANT SELECT
        ON public.fixture_record
        TO fixture_group;

        GRANT fixture_group
        TO fixture_reader;
        `,
        'P0001',
        'fixture inherited privilege remains',
    ),

    negative(
        'missing-caller',
        `
        DROP FUNCTION public.fixture_caller();
        `,
        'P0001',
        'fixture caller missing',
    ),
];