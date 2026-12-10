import test from 'node:test';
import assert from 'node:assert/strict';
import { inventory, withinHours, checkGrant, beginGrant, finishGrant, OBJECTIVE, PILOT_ID } from '../scripts/pilot-core.mjs';

const grantId='11111111-1111-4111-8111-111111111111';
const session='22222222-2222-4222-8222-222222222222';
const leaseId='33333333-3333-4333-8333-333333333333';
const head='a'.repeat(40),predecessor='b'.repeat(40);
const registryDigest='c'.repeat(64),protocolDigest='d'.repeat(64);
const grant=()=>({version:1,assignment:PILOT_ID,objective:OBJECTIVE,grantId,head,predecessor,
    registryDigest,protocolDigest,ownerReference:'synthetic owner approval',
    phase:'armed',armedAt:'2026-12-10T14:00:00Z',expiresAt:'2026-12-10T23:00:00Z'});
const begin=fields=>({grantId,session,leaseId,at:'2026-12-10T15:00:00Z',localPid:42,
    head,registryDigest,protocolDigest,...fields});
const audit=inventory(['sunder-platform/apps/site/package.json','.github/workflows/publish-site-pages.yml']);
const evidence={suite:'operational-contracts',head,digest:'e'.repeat(64),at:'2026-12-10T15:01:00Z',code:0};
const finish=fields=>({session,leaseId,at:'2026-12-10T15:02:00Z',
    report:{passed:true,preserved:true,audit,evidence,validationCode:0,validationMs:1000},...fields});

test('pilot audit separates tracked dependency artifacts from workspace manifests',()=>{
    const result=inventory(['sunder-platform/apps/site/package.json','sunder-platform/packages/maintenance/package.json',
        'sunder-platform/node_modules/example/package.json','sunder-platform/packages/core/node_modules/example/package.json',
        '.github/workflows/maintenance-audit.yml','sunder-platform/infrastructure/maintenance/OPERATIONS.md',
        'sunder-platform/apps/site/package.json']);
    assert.equal(result.trackedDependencyFiles,2);
    assert.equal(result.workspaceManifests.length,2);
    assert.equal(result.sharedMaintenanceManifest,true);
    assert.equal(result.maintenanceWorkflowNamed,true);
    assert.equal(result.localMaintenanceFiles,1);
    assert.equal(audit.sharedMaintenanceManifest,false);
    assert.equal(audit.maintenanceWorkflowNamed,false);
});
test('pilot hours use Detroit local weekdays including daylight saving time',()=>{
    assert.equal(withinHours('2026-12-10T13:59:00Z'),false);
    assert.equal(withinHours('2026-12-10T14:00:00Z'),true);
    assert.equal(withinHours('2026-12-10T22:59:00Z'),true);
    assert.equal(withinHours('2026-12-10T23:00:00Z'),false);
    assert.equal(withinHours('2026-12-12T15:00:00Z'),false);
    assert.equal(withinHours('2026-07-06T13:00:00Z'),true);
});
test('grant is explicit, bounded and bound to reviewed revision and protocol',()=>{
    assert.equal(checkGrant(grant()).phase,'armed');
    for(const patch of [{ownerReference:''},{expiresAt:'2026-12-13T00:00:00Z'},{assignment:'other'},
        {registryDigest:'wrong'},{phase:'enabled'}]) assert.throws(()=>checkGrant({...grant(),...patch}));
    for(const patch of [{grantId:session},{head:predecessor},{protocolDigest:registryDigest},{at:'2026-12-10T23:00:00Z'},
        {at:'2026-12-10T13:00:00Z'},{localPid:0}]) assert.throws(()=>beginGrant(grant(),begin(patch)));
});
test('one-shot intent persists identity and cannot be replayed',()=>{
    const running=beginGrant(grant(),begin());
    assert.equal(running.phase,'running');assert.equal(running.localPid,42);
    assert.throws(()=>beginGrant(running,begin()),/consumed/);
    const complete=finishGrant(running,finish());
    assert.equal(complete.phase,'awaiting-review');assert.equal(complete.report.evidence.head,head);
    assert.throws(()=>beginGrant(complete,begin()));
    assert.throws(()=>finishGrant(complete,finish()));
});
test('terminal settlement requires matching intent, preservation and passing evidence',()=>{
    const running=beginGrant(grant(),begin());
    for(const patch of [{session:grantId},{leaseId:grantId},{at:'2026-12-10T14:59:00Z'},
        {report:{...finish().report,preserved:false}},
        {report:{...finish().report,evidence:{...evidence,head:predecessor}}},
        {report:{...finish().report,evidence:{...evidence,code:1}}}])
        assert.throws(()=>finishGrant(running,finish(patch)));
    const failed=finishGrant(running,finish({report:{passed:false,preserved:true,audit,evidence:null,validationCode:1,validationMs:1000}}));
    assert.equal(failed.phase,'failed');assert.throws(()=>beginGrant(failed,begin()));
});
