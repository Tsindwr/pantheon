import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createIdentityAuthority } from '@arkprotocol/identity';
import { createAuthorizationAuthority } from '@arkprotocol/authorization';
import { createExecutionAuthorizationIssuer } from '@arkprotocol/authorization/portable';
import { derivePublicationOperation,verifyPublicationProof } from './creosmark-publication-profile.mjs';
import { makeCompatibilityFixtures } from '../../apps/creosmark/scripts/ability-edge-compatibility/fixtures.mjs';
import { computeAbilitySummary } from '../../packages/experience-market/dist/index.js';

const appRoot=fileURLToPath(new URL('../../apps/creosmark/',import.meta.url));
const require=createRequire(new URL('../../apps/creosmark/package.json',import.meta.url));
const {build}=require('esbuild');
const bundle=await build({absWorkingDir:appRoot,entryPoints:['scripts/ability-edge-compatibility/entry.ts'],
    bundle:true,format:'esm',platform:'neutral',target:'es2022',write:false,logLevel:'silent'});
const validation=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const scope={organizationId:'fixture-sunder',applicationId:'creosmark',environmentId:'synthetic',
    authorityId:'fixture-publication',audience:'fixture-creosmark-edge'};
const now=1800000000000;
const actorId=randomUUID(),abilityId=randomUUID(),ownerId=randomUUID();
const source=makeCompatibilityFixtures().find(x=>x.name==='complete-action');
assert.ok(source);
const nodes=structuredClone(source.nodes),card=structuredClone(source.card);
const summary=computeAbilitySummary(nodes);
const computed=Object.fromEntries(['total','paid','focus','flipside','body','isAction','flipsideBudgetStrings',
    'flipsideBudgetEnhancements','warnings','notes'].map(k=>[k,summary[k]]));
const doc={version:2,abilityId,title:'Compatibility Test Ability',abilityKind:'action',
    activationProfile:{actionEconomyId:summary.actionEconomyId,resetConditionId:summary.resetConditionId},
    graph:{nodes,edges:[]},card,computed};
const base={scope,request:{requestId:randomUUID(),abilityId,expectedRevision:2},
    row:{id:abilityId,owner_id:ownerId,status:'draft',revision:2,title:doc.title,ability_kind:doc.abilityKind,
        published_at:null,published_by:null,published_revision:null,ability_json:doc,card_json:structuredClone(card)},
    actorId,contractRevision:'510ff51c96e068a7726c73a442c8575c0f09706c'};
const changed=fn=>{const value=structuredClone(base);fn(value);return value;};
const {operation,assessment}=await derivePublicationOperation(base,validation);
const credential=randomUUID(),identityEvidence={scope,issuer:'fixture-human',subject:'administrator',kind:'human',
    credentialReference:'fixture-credential',sessionReference:'fixture-session',authenticatedAtMs:now-1000,
    issuedAtMs:now-500,expiresAtMs:now+120000,assuranceMethods:[]};
let binding={scope,issuer:identityEvidence.issuer,subject:identityEvidence.subject,kind:'human',
    credentialReference:identityEvidence.credentialReference,sessionReference:identityEvidence.sessionReference,
    canonicalPrincipalId:actorId,revision:'1',status:'active'};
const identity=createIdentityAuthority({scope,now:()=>now,providers:[{id:'fixture-human',issuer:'fixture-human',kind:'human',
    async verifyCredential(value){assert.equal(value,credential);return identityEvidence;}}],
    directory:{async resolveCurrent(){return binding;}}});
const grant={grantId:'fixture-publication-grant',revision:'1',operation,principalId:actorId,principalKind:'human',
    stage:'request',issuedAtMs:now-1000,expiresAtMs:now+90000,status:'active',canDelegate:false,parent:null};
const policy={allowed:true,revision:operation.policyRevision,maxPermitLifetimeMs:60000,
    requester:{kind:'human',maxAuthenticationAgeMs:null,requiredAssuranceMethods:[]},approver:null};
const authority=createAuthorizationAuthority({identity,now:()=>now,
    grants:{async getCurrentGrant(){return grant;}},policy:{async assess(){return policy;}}});
const permit=await authority.issue(operation,await identity.verify('fixture-human',credential),'fixture-publication-grant');
const keys=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']);
const trust={issuer:'fixture-issuer',keyId:'fixture-key',publicKey:keys.publicKey,nowMs:now};
const records=new Map();
const issuer=createExecutionAuthorizationIssuer({authority,...keys,issuer:trust.issuer,keyId:trust.keyId,now:()=>now,
    store:{async persist(r){assert.ok(!records.has(r.authorizationId));records.set(r.authorizationId,r);}},
    allowExecutor:async id=>id==='fixture-creosmark-edge'});
const issued=await issuer.issue({operation,permit,approval:null,executorId:'fixture-creosmark-edge'});
const record=records.get(issued.authorizationId);
const verify=(input=base,persisted=record,config=trust)=>verifyPublicationProof(issued.wire,persisted,input,validation,config);

test('actual persisted Ability assessment is eligible and binds existing RPC argument identity',()=>{
    assert.equal(assessment.eligible,true);assert.equal(operation.operationId,base.request.requestId);
    assert.equal(operation.resource.id,abilityId);assert.equal(operation.resource.revision,'2');
    assert.match(assessment.contentDigest,/^[a-f0-9]{64}$/);
});
test('genuine ArkProtocol issuance verifies exact actual assessment in synthetic profile',async()=>{
    const result=await verify();assert.equal(result.kind,'synthetic-publication-verification-only');
    assert.equal(result.claims.requesterId,actorId);assert.equal(result.claims.approverId,null);
    assert.deepEqual(await verify(),result);assert.equal(records.size,1);
});
for(const [name,change] of Object.entries({
    'production environment':x=>x.scope.environmentId='production',
    'unrelated application':x=>x.scope.applicationId='pantheon-maintenance',
    'unexpected request field':x=>x.request.validation={eligible:true},
    'wrong saved revision':x=>x.request.expectedRevision++,
    'already published':x=>x.row.status='published',
    'mismatched metadata':x=>x.row.title='Other title',
    'invalid computed cost':x=>x.row.ability_json.computed.total={},
    'mismatched card':x=>x.row.card_json={},
    'changed document identity':x=>x.row.ability_json.abilityId=randomUUID()
})){
    test('reject candidate: '+name,async()=>assert.rejects(derivePublicationOperation(changed(change),validation)));
}
for(const [name,change] of Object.entries({
    'different request id':x=>x.request.requestId=randomUUID(),
    'different administrator':x=>x.actorId=randomUUID(),
    'different owner':x=>x.row.owner_id=randomUUID(),
    'different saved revision':x=>{x.request.expectedRevision++;x.row.revision++;},
    'different contract revision':x=>x.contractRevision='a'.repeat(40)
})){
    test('deny authentic proof for '+name,async()=>assert.rejects(verify(changed(change))));
}
test('altered exact record bytes denied',async()=>assert.rejects(verify(base,{...record,recordJson:record.recordJson+' '})));
test('expired proof denied',async()=>assert.rejects(verify(base,record,{...trust,nowMs:issued.expiresAtMs})));
test('grant revocation prevents fresh issuance',async()=>{
    grant.status='revoked';
    try{await assert.rejects(issuer.issue({operation,permit,approval:null,executorId:'fixture-creosmark-edge'}));}
    finally{grant.status='active';}
});
test('administrator identity revocation prevents fresh issuance',async()=>{
    binding={...binding,status:'revoked'};
    try{await assert.rejects(issuer.issue({operation,permit,approval:null,executorId:'fixture-creosmark-edge'}));}
    finally{binding={...binding,status:'active'};}
});
