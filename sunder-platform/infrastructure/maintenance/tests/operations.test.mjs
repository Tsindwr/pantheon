import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { BASE, ACCEPTANCE_FILE, validateContracts, validPath, corroborate, acceptQualification, operationalStatus } from '../scripts/operations-core.mjs';
import { BRANCH, openRepo, claim, release, run } from '../scripts/engineering-core.mjs';
import { writeJournal } from '../scripts/qualification-core.mjs';

const registry=JSON.parse(fs.readFileSync(new URL('../operations-v1.json',import.meta.url),'utf8'));
const change=fn=>{const r=structuredClone(registry);fn(r);return r;};
const sha=s=>createHash('sha256').update(s).digest('hex');
const ids=['positive','zero','negative','invalid','max-safe','missing-summary','mixed-counts','empty','invalid-input','overflow'];
function evidence() {
    const experiments=['E02','E03','E04','E05A','E05B','E06'];
    const runs=experiments.map((experiment,i)=>({
        experiment,runId:'run-'+i,startedAt:new Date(Date.UTC(2026,0,1,0,i*2)).toISOString(),
        completedAt:new Date(Date.UTC(2026,0,1,0,i*2+1)).toISOString(),
        status:'completed',session:i<2?null:'session-'+i,requests:[1,3,2,5,7,4][i]
    }));
    const source='export function example() {}';
    const baseline='a'.repeat(40);
    const actions=['start','probe','ack','diagnose','submit','diagnose','submit','resume'];
    const phases=['probe','ack','diagnose','repair','feature-diagnose','implement','continuity','complete'];
    const gates=['Q01',null,'Q02',null,'Q03',null,'Q04','Q05'];
    const rindex=[2,3,3,3,4,4,4,5];
    const events=actions.map((action,i)=>({
        seq:i+1,action,phase:phases[i],ok:true,session:runs[rindex[i]].session,requests:1,
        at:new Date(Date.parse(runs[rindex[i]].startedAt)+(i+1)*1000).toISOString(),
        ...(gates[i]?{gate:gates[i]}:{})
    }));
    const report=(n,f=null)=>({level:n===5?'repair':'feature',code:f?1:0,passed:!f,ms:1,checks:ids.slice(0,n).map(id=>({id,passed:id!==f}))});
    Object.assign(events[1],{code:0,ms:6000,receiptHash:sha('receipt')});
    events[2].receiptHash=events[1].receiptHash;
    events[3].report=report(5,'negative');
    Object.assign(events[4],{report:report(5),sourceDigest:sha('repair')});
    events[5].report=report(6,'missing-summary');
    Object.assign(events[6],{report:report(10),sourceDigest:sha(source)});
    events[7].report=report(10);
    return {j:{version:1,head:baseline,phase:'complete',source,sourceDigest:sha(source),events},
        h:{version:1,baseline,runs}};
}

test('reviewed contracts are disabled and valid',()=>assert.equal(validateContracts(registry).activation,'disabled'));
test('activation and owner authority fail closed',()=>{
    for(const mutate of [r=>r.activation='enabled',r=>r.policy.production=true,r=>r.policy.protectedBranchIntegration=true,
        r=>r.assignments[0].authorization='approved',r=>r.assignments[0].actions.push('deploy')])
        assert.throws(()=>validateContracts(change(mutate)));
});
test('capability references and unsupported promotion rejected',()=>{
    for(const mutate of [r=>r.assignments[0].requiredCapabilities.push('imaginary'),r=>r.assignments[0].requiredCapabilities.push('native-skill'),
        r=>r.capabilities.find(c=>c.id==='native-skill').status='tested-here',r=>r.capabilities[0].evidence='E99'])
        assert.throws(()=>validateContracts(change(mutate)));
});
test('scope rejects path escape, reserved names, globs and aliasing',()=>{
    for(const p of ['../secret.json','C:/secret.json','scripts\\foo.mjs','scripts/*.mjs','scripts/CON.md','scripts/foo..mjs','/a.mjs','scripts/a.mjs:stream','.git/a.json'])
        assert.equal(validPath(p),false,p);
    assert.equal(validPath('scripts/operations-core.mjs'),true);
    assert.throws(()=>validateContracts(change(r=>r.assignments[0].allowedPaths.push('scripts/OPERATIONS-CORE.mjs'))));
});
test('scope cannot grant mutation to supervised inspection pilot',()=>{
    assert.throws(()=>validateContracts(change(r=>{r.assignments[1].actions.push('edit');r.assignments[1].allowedPaths.push('scripts/a.mjs')})));
});
test('dependencies must exist and be acyclic',()=>{
    assert.throws(()=>validateContracts(change(r=>r.assignments[0].dependsOn.push('AE-B00-04C'))));
    assert.throws(()=>validateContracts(change(r=>r.assignments[0].dependsOn.push('missing'))));
});
test('budgets and validation suites are bounded',()=>{
    for(const mutate of [r=>r.assignments[0].requestBudget.max=17,r=>r.assignments[0].requestBudget.target=0,
        r=>r.assignments[0].validationSuites.push('unknown'),r=>r.assignments[0].acceptance=[]])
        assert.throws(()=>validateContracts(change(mutate)));
});
test('complete journal corroborates six distinct ordered scheduler runs',()=>{
    const {j,h}=evidence();const result=corroborate(j,h);
    assert.deepEqual(result.gates,['Q01','Q02','Q03','Q04','Q05']);
    assert.equal(result.eventCount,8);assert.equal(result.scheduledRequests,22);
});
test('incomplete, modified or inconsistent journal rejected',()=>{
    for(const mutate of [j=>j.phase='continuity',j=>j.events.pop(),j=>j.source+='changed',
        j=>j.events[2].receiptHash=sha('other'),j=>j.events[3].report.checks[2].passed=true,
        j=>j.events[7].report.checks[9].passed=false,j=>j.events[7].session=j.events[6].session])
        {const {j,h}=evidence();mutate(j);assert.throws(()=>corroborate(j,h));}
});
test('scheduler review requires matching independent run identities and time windows',()=>{
    for(const mutate of [h=>h.runs[5].runId=h.runs[4].runId,h=>h.runs[5].session=h.runs[4].session,
        h=>h.runs[5].startedAt=h.runs[4].startedAt,h=>h.runs[5].completedAt=h.runs[5].startedAt,
        h=>h.runs[5].status='failed',h=>h.baseline='b'.repeat(40),h=>h.runs[5].requests=0])
        {const {j,h}=evidence();mutate(h);assert.throws(()=>corroborate(j,h));}
});
test('journal request estimates must be monotonic and bounded by reported calls',()=>{
    const {j,h}=evidence();j.events[1].requests=4;j.events[2].requests=3;
    assert.throws(()=>corroborate(j,h));
    j.events[2].requests=6;assert.throws(()=>corroborate(j,h));
});
test('private acceptance is write-once, lease-guarded, sanitized and detects changed contract bytes',()=>{
    const root=fs.mkdtempSync(path.join(os.tmpdir(),'ptn-ops-test-'));
    const git=(...args)=>{const r=run('git',args,root);assert.equal(r.ok,true,r.stderr);return r.stdout.trim();};
    let repo,lease;
    try {
        git('init','-b',BRANCH);
        git('config','user.name','Synthetic Test');
        git('config','user.email','test@example.invalid');
        git('config','commit.gpgsign','false');
        git('remote','add','origin','https://github.com/Tsindwr/pantheon.git');
        fs.mkdirSync(path.join(root,BASE),{recursive:true});
        for(const file of ['operations-v1.json','DESKTOP-COMMANDER.md'])
            fs.copyFileSync(new URL('../'+file,import.meta.url),path.join(root,BASE,file));
        git('add','--',BASE);
        git('commit','-m','synthetic baseline');
        repo=openRepo(root);
        assert.equal(operationalStatus(repo).qualification,'missing');
        lease=claim(repo,'synthetic acceptance');
        const {j,h}=evidence();
        j.head=h.baseline=git('rev-parse','HEAD');
        writeJournal(repo,j);
        assert.throws(()=>acceptQualification(repo,'wrong-token',h));
        const record=acceptQualification(repo,lease.token,h);
        assert.equal(record.eventCount,8);
        assert.equal(Object.hasOwn(record,'history'),false);
        assert.equal(operationalStatus(repo).qualification,'accepted');
        assert.equal(operationalStatus(repo).activation,'disabled');
        assert.throws(()=>acceptQualification(repo,lease.token,h),/already exists/);
        assert.equal(fs.existsSync(path.join(repo.dir,ACCEPTANCE_FILE)),true);
        assert.equal(git('status','--porcelain'),'');
        fs.appendFileSync(path.join(root,BASE,'operations-v1.json'),'\n');
        assert.equal(operationalStatus(repo).qualification,'review-required');
    } finally {
        if(lease) release(repo,lease.token);
        fs.rmSync(root,{recursive:true,force:true});
    }
});

import './assignment.test.mjs';

import './pilot.test.mjs';
