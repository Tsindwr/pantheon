// Synthetic publication compatibility profile; not an Edge handler or dispatcher.
// The composition root must supply the real persisted-row assessor and canonicalizer.
// This profile deliberately rejects every non-synthetic authority.
import { parseOperation, digestPayload } from '@arkprotocol/protocol';
import { verifyExecutionAuthorizationRecord } from '@arkprotocol/authorization/portable';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const hex=/^[a-f0-9]{64}$/;
const check=(condition,reason)=>{if(!condition)throw Error(reason);};
const digest=async (value,canonicalJson)=>digestPayload(new TextEncoder().encode(canonicalJson(value)));

export async function derivePublicationOperation(input,validation) {
    const {scope,request,row,actorId,contractRevision}=structuredClone(input);
    const {assessPersistedAbilityForPublication,canonicalJson}=validation;
    check(scope?.environmentId==='synthetic'&&scope.applicationId==='creosmark'&&
        scope.organizationId==='fixture-sunder'&&scope.authorityId==='fixture-publication'&&
        scope.audience==='fixture-creosmark-edge','Synthetic publication scope required');
    check(typeof contractRevision==='string'&&/^[0-9a-f]{40}$/.test(contractRevision),'Invalid fixture contract revision');
    check(request&&Object.keys(request).sort().join(',')==='abilityId,expectedRevision,requestId'&&
        uuid.test(request.requestId)&&uuid.test(request.abilityId)&&uuid.test(actorId)&&
        Number.isSafeInteger(request.expectedRevision)&&request.expectedRevision>=1,'Invalid publication request');
    check(row?.id===request.abilityId&&uuid.test(row.owner_id)&&row.status==='draft'&&
        row.revision===request.expectedRevision&&row.published_at===null&&
        row.published_by===null&&row.published_revision===null,'Saved draft context mismatch');
    const assessment=await assessPersistedAbilityForPublication(row);
    check(assessment.valid===true&&assessment.eligible===true&&
        assessment.revision===request.expectedRevision&&hex.test(assessment.contentDigest)&&
        typeof assessment.rulesetVersion==='string'&&assessment.rulesetVersion.length>0&&
        Array.isArray(assessment.issues)&&!assessment.issues.some(i=>i.severity==='blocking'||i.severity==='warning'),
        'Persisted draft is not eligible');
    // Bind the actual existing RPC argument shape, including the complete assessment.
    // The content digest and ruleset remain domain outputs, not ArkProtocol replacements.
    const rpcArguments={p_request_id:request.requestId,p_ability_id:request.abilityId,
        p_expected_revision:request.expectedRevision,p_actor_id:actorId,p_validation_result:assessment};
    const operation=parseOperation({
        authority:scope,operationId:request.requestId,action:'creosmark.ability.publish',
        resource:{kind:'ability-draft',id:request.abilityId,revision:String(request.expectedRevision)},
        caseId:request.abilityId,
        payloadDigest:await digest({profile:'synthetic-publication-v1',ownerId:row.owner_id,
            persistedRow:row,rpcArguments},canonicalJson),
        policyRevision:await digest({contractRevision,rulesetVersion:assessment.rulesetVersion},canonicalJson)
    });
    return {operation,assessment};
}

/** Verify a genuine issued proof and a record supplied by a trusted fixture store.
 * No current database role lookup, durable proof consumption, or RPC invocation.
 */
export async function verifyPublicationProof(wire,persisted,input,validation,trust) {
    const snapshot=structuredClone(input);
    const {operation}=await derivePublicationOperation(snapshot,validation);
    const verified=await verifyExecutionAuthorizationRecord(wire,persisted,{
        issuer:trust.issuer,keyId:trust.keyId,publicKey:trust.publicKey,nowMs:trust.nowMs,
        expectedOperation:operation,expectedExecutorId:'fixture-creosmark-edge'
    });
    check(verified.claims.requesterId===snapshot.actorId&&verified.claims.approverId===null,
        'Publication principal mismatch');
    return {kind:'synthetic-publication-verification-only',operation,claims:verified.claims};
}
