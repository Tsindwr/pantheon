export type AttestationRequest = {
    abilityId: string;
    expectedRevision: number;
    requestId: string;
    nodeId: string;
    kind: "common_basis" | "modifier_override";
    justification: string;
    evidence: string | null;
};

export type AttestationParseResult =
    | { ok: true; value: AttestationRequest }
    | { ok: false; field: string };

const UUID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const ALLOWED_FIELDS = new Set([
    "abilityId",
    "expectedRevision",
    "requestId",
    "nodeId",
    "kind",
    "justification",
    "evidence",
]);

function invalid(field: string): AttestationParseResult {
    return { ok: false, field };
}

function isRecord(input: unknown): input is Record<string, unknown> {
    return input !== null &&
        typeof input === "object" &&
        !Array.isArray(input);
}

/**
 * Parses browser supplied identifiers and explanatory text only.
 * Never accepts actor identity, costs, authorization or document digests.
 */
export function parseAttestationRequest(input: unknown): AttestationParseResult {
    if (!isRecord(input)) return invalid("body");

    for (const key of Object.keys(input)) {
        if (!ALLOWED_FIELDS.has(key)) return invalid("unknownField");
    }

    if (typeof input.abilityId !== "string" || !UUID.test(input.abilityId))
        return invalid("abilityId");

    if (typeof input.requestId !== "string" || !UUID.test(input.requestId))
        return invalid("requestId");

    if (typeof input.expectedRevision !== "number" ||
        !Number.isSafeInteger(input.expectedRevision) ||
        input.expectedRevision < 1)
        return invalid("expectedRevision");

    if (typeof input.nodeId !== "string" ||
        input.nodeId.length < 1 ||
        input.nodeId.length > 256)
        return invalid("nodeId");

    if (input.kind !== "common_basis" && input.kind !== "modifier_override")
        return invalid("kind");

    if (typeof input.justification !== "string" ||
        input.justification.length > 2000)
        return invalid("justification");

    if (input.evidence !== undefined && input.evidence !== null &&
        (typeof input.evidence !== "string" || input.evidence.length > 2000))
        return invalid("evidence");

    return {
        ok: true,
        value: {
            abilityId: input.abilityId,
            expectedRevision: input.expectedRevision,
            requestId: input.requestId,
            nodeId: input.nodeId,
            kind: input.kind,
            justification: input.justification,
            evidence: typeof input.evidence === "string" ? input.evidence : null,
        },
    };
}
