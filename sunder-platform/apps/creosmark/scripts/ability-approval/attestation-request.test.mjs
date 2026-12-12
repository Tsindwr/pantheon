import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const entry = fileURLToPath(
    new URL("../../supabase/functions/attest-ability-pricing/request.ts", import.meta.url),
);

const compiled = await build({
    entryPoints: [entry],
    bundle: true,
    platform: "neutral",
    format: "esm",
    target: "es2022",
    write: false,
    logLevel: "silent",
});

const url = "data:text/javascript;base64," +
    Buffer.from(compiled.outputFiles[0].contents).toString("base64");

const { parseAttestationRequest } = await import(url);

function validRequest() {
    return {
        abilityId: "e63a05e9-51be-4fe5-b483-e1869b997256",
        expectedRevision: 7,
        requestId: "99793aa7-09ab-4ae9-9a8e-37206bee1557",
        nodeId: "reset",
        kind: "modifier_override",
        justification: "This Ability inherits from the Dexterity Common Ability",
        evidence: null,
    };
}

test("Accepts the browser attestation request with a null evidence field", () => {
    const result = parseAttestationRequest(validRequest());
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.value.evidence, null);
});

test("Rejects an invalid saved revision with a precise field", () => {
    const result = parseAttestationRequest({
        ...validRequest(),
        expectedRevision: "7",
    });
    assert.deepEqual(result, { ok: false, field: "expectedRevision" });
});

test("Rejects actor or digest injection via unknown request properties", () => {
    for (const extra of [
        { actorId: "forged-admin" },
        { contentDigest: "a".repeat(64) },
        { costSnapshot: { strings: 0, enhancements: 0, beats: 0 } },
    ]) {
        const result = parseAttestationRequest({
            ...validRequest(),
            ...extra,
        });
        assert.deepEqual(result, { ok: false, field: "unknownField" });
    }
});

test("Accepts Common Ability pricing requests with source evidence", () => {
    const result = parseAttestationRequest({
        ...validRequest(),
        nodeId: "root",
        kind: "common_basis",
        evidence: "Sunder Common Ability reference: Dexterity.",
    });
    assert.equal(result.ok, true);
    assert.equal(result.value.kind, "common_basis");
});

test("Rejects invalid UUID and unsupported exception categories", () => {
    assert.deepEqual(
        parseAttestationRequest({ ...validRequest(), requestId: "not-uuid" }),
        { ok: false, field: "requestId" },
    );
    assert.deepEqual(
        parseAttestationRequest({ ...validRequest(), kind: "ignore_catalog_cost" }),
        { ok: false, field: "kind" },
    );
});
