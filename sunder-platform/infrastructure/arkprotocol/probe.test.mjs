import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import * as protocol from '@arkprotocol/protocol';
import * as identity from '@arkprotocol/identity';
import * as auth from '@arkprotocol/authorization/portable';
import {executionAuthorizationSigningInput,verifyExecutionAuthorization} from '@arkprotocol/protocol/execution-authorization';
const v = JSON.parse(readFileSync(new URL('./fixture.json',import.meta.url),'utf8'));
const now = v.verificationTimeMs;
const operation = {
  ...v.operation,
  operationId:'pantheon-fixture-op',
  action:'repository.inspect',
  caseId:'pantheon-fixture-assignment',
  payloadDigest:await protocol.digestPayload(new TextEncoder().encode('synthetic repository inspection')),
  policyRevision:'fixture-policy-v1'
};
const claims = {...v.claims,issuer:'pantheon-fixture-issuer',requesterId:'fixture-requester',executorId:'fixture-worker',approverId:null,operation};
const keys=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']);
const kid='fixture-key';
const ctx={issuer:claims.issuer,keyId:kid,publicKey:keys.publicKey,expectedOperation:operation,expectedExecutorId:claims.executorId,nowMs:now};
const input=executionAuthorizationSigningInput(claims,kid,now);
const sig=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},keys.privateKey,new TextEncoder().encode(input));
const wire=input+'.'+Buffer.from(sig).toString('base64url');
test('selected archives match release provenance',()=>{const p=JSON.parse(readFileSync(new URL('./provenance.json',import.meta.url),'utf8'));for(const x of p.packages){assert.equal(createHash('sha256').update(readFileSync(new URL('./artifacts/'+x.file,import.meta.url))).digest('hex'),x.sha256)}});
test('installed exports resolve',()=>{assert.equal(typeof protocol.digestOperation,'function');assert.ok(Object.keys(identity).length>0);assert.equal(typeof auth.createExecutionAuthorizationIssuer,'function');assert.equal(typeof auth.verifyExecutionAuthorizationRecord,'function')});
test('exact synthetic operation verifies',async()=>assert.deepEqual(await verifyExecutionAuthorization(wire,ctx),claims));
for(const [name,patch] of Object.entries({executor:{expectedExecutorId:'different-worker'},issuer:{issuer:'different-issuer'},expiry:{nowMs:claims.expiresAtMs},policy:{expectedOperation:{...operation,policyRevision:'different-policy'}},payload:{expectedOperation:{...operation,payloadDigest:'0'.repeat(64)}},resource:{expectedOperation:{...operation,resource:{...operation.resource,...Object.fromEntries(Object.keys(operation.resource).map(k=>[k,'other']))}}}})){
test('reject '+name,()=>assert.rejects(verifyExecutionAuthorization(wire,{...ctx,...patch}),{code:'EXECUTION_AUTHORIZATION_REJECTED'}));
}
test('reject stale resource revision',()=>assert.rejects(verifyExecutionAuthorization(wire,{...ctx,expectedOperation:{...operation,resource:{...operation.resource,revision:'stale'}}}),{code:'EXECUTION_AUTHORIZATION_REJECTED'}));
test('reject other application scope',()=>assert.rejects(verifyExecutionAuthorization(wire,{...ctx,expectedOperation:{...operation,authority:{...operation.authority,applicationId:'other-application'}}}),{code:'EXECUTION_AUTHORIZATION_REJECTED'}));
test('verification alone is not replay consumption',async()=>{assert.deepEqual(await verifyExecutionAuthorization(wire,ctx),await verifyExecutionAuthorization(wire,ctx))});