import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { FILE, replay, transition, assignmentStatus, applyAssignment } from '../scripts/assignment-core.mjs';
import { BASE, acceptQualification } from '../scripts/operations-core.mjs';
import { BRANCH, openRepo, claim, release, run, gitEnvironment, validate, checkpoint, currentValidation, withEngineeringLease } from '../scripts/engineering-core.mjs';
import { writeJournal } from '../scripts/qualification-core.mjs';

const registry=JSON.parse(fs.readFileSync(new URL('../operations-v1.json',import.meta.url),'utf8'));
const sha=s=>createHash('sha256').update(s).digest('hex');
const baseline='a'.repeat(40),head='b'.repeat(40);
const base={at:'2026-01-01T00:00:00.000Z',session:'session-1',leaseId:'lease-1',requests:1};
const e=(type,fields={})=>({...base,type,...fields});
const start=()=>transition(replay(null,registry),e('start',{assignment:'AE-B00-04B',ownerReference:'synthetic owner approval',baseline}),registry);
const prepare=(operationId='op-1',fields={})=>e('prepare',{operationId,action:'edit',paths:['scripts/assignment-core.mjs'],suite:null,...fields});
const call={kind:'call',id:'12345678-1234-1234-1234-123456789abc'};
const pid={kind:'process',id:1234};
const pending=()=>transition(start(),prepare(),registry);
const settle=(fields={})=>e('settle',{operationId:'op-1',reference:null,terminal:true,code:0,reviewed:false,note:'synthetic observed completion',...fields});
const completeEvidence={head,baseline,suites:['operational-contracts','bootstrap'].map(suite=>({suite,head,digest:sha(suite),at:base.at,code:0})),publication:'upstream-tracking-matched'};

test('assignment lifecycle starts only with explicit owner reference and correct scope',()=>{
    assert.equal(start().phase,'running');
    const initial=replay(null,registry);
    for(const fields of [{assignment:'AE-B00-04C'},{ownerReference:''},{requests:17}]){
        assert.throws(()=>transition(initial,e('start',{assignment:'AE-B00-04B',ownerReference:'owner',baseline,...fields}),registry));
    }
});
test('intent is durable before provider identifiers and prevents repeated mutation',()=>{
    const s=pending();
    assert.equal(s.phase,'pending');assert.equal(s.pending.reference,null);
    assert.throws(()=>transition(s,prepare('op-2'),registry));
    assert.throws(()=>transition(s,e('yield',{note:'pause'}),registry));
    assert.throws(()=>transition(s,e('complete',{completion:completeEvidence}),registry));
});
test('provider call can resolve to a process, but a different handle cannot replace it',()=>{
    let s=transition(pending(),e('observe',{operationId:'op-1',previous:null,reference:call,requests:2}),registry);
    assert.throws(()=>transition(s,e('observe',{operationId:'op-1',previous:null,reference:pid,requests:3}),registry));
    s=transition(s,e('observe',{operationId:'op-1',previous:call,reference:pid,requests:3}),registry);
    assert.deepEqual(s.pending.reference,pid);
    assert.throws(()=>transition(s,e('observe',{operationId:'op-1',previous:pid,reference:{kind:'process',id:999},requests:4}),registry));
    assert.throws(()=>transition(s,settle({reference:call,requests:4}),registry));
    s=transition(s,settle({reference:pid,requests:4}),registry);
    assert.equal(s.phase,'running');assert.equal(s.operations[0].outcome,'succeeded');
    assert.throws(()=>transition(s,prepare('op-1',{requests:5}),registry));
});
test('reviewed recovery retains unresolved intent across distinct sessions and leases',()=>{
    const s=pending(),resume=e('resume',{session:'session-2',leaseId:'lease-2',reviewed:true,ownerReference:'reviewed prior ownership',requests:1});
    assert.throws(()=>transition(s,{...resume,reviewed:false},registry));
    assert.throws(()=>transition(s,{...resume,leaseId:'lease-1'},registry));
    const r=transition(s,resume,registry);
    assert.equal(r.phase,'pending');assert.equal(r.pending.preparedSession,'session-1');
    assert.throws(()=>transition(r,settle({session:'session-2',leaseId:'lease-2',requests:2}),registry));
    const done=transition(r,settle({session:'session-2',leaseId:'lease-2',requests:2,reviewed:true,code:1}),registry);
    assert.equal(done.operations[0].outcome,'failed');assert.equal(done.totalRequests,3);
    assert.throws(()=>transition(done,prepare('op-1',{session:'session-2',leaseId:'lease-2',requests:3}),registry));
});
test('scope and session budget are enforced, evidence capture remains possible after ceiling',()=>{
    const s=start();
    for(const fields of [{paths:['../secret.json']},{action:'deploy'},{action:'validate',paths:[],suite:'unknown'},
        {requests:16},{leaseId:'wrong'},{requests:0}])
        assert.throws(()=>transition(s,prepare('op-1',fields),registry));
    const p=transition(s,prepare('op-1',{requests:15}),registry);
    const done=transition(p,settle({requests:17}),registry);
    assert.equal(done.requests,17);
    assert.throws(()=>transition(done,prepare('op-2',{requests:18}),registry));
});
test('completion requires clean terminal state and all suite evidence',()=>{
    for(const completion of [{...completeEvidence,suites:[]},{...completeEvidence,publication:'not-required'},
        {...completeEvidence,suites:completeEvidence.suites.map(v=>({...v,code:1}))}])
        assert.throws(()=>transition(start(),e('complete',{completion}),registry));
    const done=transition(start(),e('complete',{completion:completeEvidence}),registry);
    assert.equal(done.phase,'complete');assert.equal(done.completion.method,'coordinated');
    assert.throws(()=>transition(done,prepare(),registry));
});
test('bootstrap adoption is distinguished from a coordinated session',()=>{
    const s=transition(replay(null,registry),e('adopt',{assignment:'AE-B00-04B',ownerReference:'reviewed installation',baseline,completion:completeEvidence,requests:20}),registry);
    assert.equal(s.phase,'complete');assert.equal(s.completion.method,'reviewed-bootstrap-adoption');
    assert.equal(s.totalRequests,20);assert.equal(s.operations.length,0);
});
test('replay rejects tampering, invalid chronology and extra input fields',()=>{
    const initial=e('start',{assignment:'AE-B00-04B',ownerReference:'owner',baseline});
    const ledger={version:1,registryDigest:sha('registry'),protocolDigest:sha('protocol'),events:[initial,prepare()]};
    assert.equal(replay(ledger,registry).phase,'pending');
    for(const mutate of [r=>r.events[1].at='2025-01-01T00:00:00Z',r=>r.events[1].secret='no',r=>r.events.push(prepare())]){
        const r=structuredClone(ledger);mutate(r);assert.throws(()=>replay(r,registry));
    }
});
test('yield permits reviewed continuation but not another operation in the yielded session',()=>{
    const s=transition(start(),e('yield',{note:'session budget'}),registry);
    assert.throws(()=>transition(s,prepare(),registry));
    const r=transition(s,e('resume',{session:'session-2',leaseId:'lease-2',requests:1,reviewed:true,ownerReference:'reviewed continuation'}),registry);
    assert.equal(r.phase,'running');
});

function syntheticEvidence(revision) {
    const experiments=['E02','E03','E04','E05A','E05B','E06'];
    const runs=experiments.map((experiment,i)=>({
        experiment,runId:'run-'+i,startedAt:new Date(Date.UTC(2026,0,1,0,i*2)).toISOString(),
        completedAt:new Date(Date.UTC(2026,0,1,0,i*2+1)).toISOString(),
        status:'completed',session:i<2?null:'qual-session-'+i,requests:[1,3,2,5,7,4][i]
    }));
    const source='export function example() {}';
    const actions=['start','probe','ack','diagnose','submit','diagnose','submit','resume'];
    const phases=['probe','ack','diagnose','repair','feature-diagnose','implement','continuity','complete'];
    const gates=['Q01',null,'Q02',null,'Q03',null,'Q04','Q05'];
    const rindex=[2,3,3,3,4,4,4,5];
    const events=actions.map((action,i)=>({
        seq:i+1,action,phase:phases[i],ok:true,session:runs[rindex[i]].session,requests:1,
        at:new Date(Date.parse(runs[rindex[i]].startedAt)+(i+1)*1000).toISOString(),
        ...(gates[i]?{gate:gates[i]}:{})
    }));
    const ids=['positive','zero','negative','invalid','max-safe','missing-summary','mixed-counts','empty','invalid-input','overflow'];
    const report=(n,f=null)=>({level:n===5?'repair':'feature',code:f?1:0,passed:!f,ms:1,checks:ids.slice(0,n).map(id=>({id,passed:id!==f}))});
    Object.assign(events[1],{code:0,ms:6000,receiptHash:sha('receipt')});
    events[2].receiptHash=events[1].receiptHash;
    events[3].report=report(5,'negative');
    Object.assign(events[4],{report:report(5),sourceDigest:sha('repair')});
    events[5].report=report(6,'missing-summary');
    Object.assign(events[6],{report:report(10),sourceDigest:sha(source)});
    events[7].report=report(10);
    return {j:{version:1,head:revision,phase:'complete',source,sourceDigest:sha(source),events},
        h:{version:1,baseline:revision,runs}};
}

test('actual private ledger shares ownership, survives interruption and requires fresh evidence for completion',()=>{
    const root=fs.mkdtempSync(path.join(os.tmpdir(),'ptn-assignment-test-'));
    const git=(...args)=>{const r=run('git',args,root,{env:gitEnvironment()});assert.equal(r.ok,true,r.stderr);return r.stdout.trim();};
    const dir=path.join(root,BASE);
    let repo,l;
    try {
        git('init','-b',BRANCH);
        git('config','user.name','Synthetic Test');git('config','user.email','test@example.invalid');
        git('config','commit.gpgsign','false');git('remote','add','origin','https://github.com/Tsindwr/pantheon.git');
        fs.mkdirSync(path.join(dir,'scripts'),{recursive:true});fs.mkdirSync(path.join(dir,'tests'),{recursive:true});
        for(const file of ['operations-v1.json','DESKTOP-COMMANDER.md'])
            fs.copyFileSync(new URL('../'+file,import.meta.url),path.join(dir,file));
        for(const file of ['scripts/engineering-core.mjs','scripts/bootstrap.mjs','scripts/qualification-core.mjs',
            'scripts/qualification-fixture.mjs','scripts/qualification.mjs','scripts/operations-core.mjs','scripts/operations.mjs',
            'scripts/assignment-core.mjs','tests/assignment.test.mjs','scripts/pilot-core.mjs','tests/pilot.test.mjs','OPERATIONS.md'])
            fs.writeFileSync(path.join(dir,file),'// synthetic input\n');
        for(const file of ['tests/engineering-core.test.mjs','tests/operations.test.mjs'])
            fs.writeFileSync(path.join(dir,file),"import test from 'node:test'; test('synthetic passing input',()=>{});\n");
        git('add','--',BASE);git('commit','-m','synthetic 04A baseline');
        repo=openRepo(root);l=claim(repo,'synthetic acceptance');
        const {j,h}=syntheticEvidence(git('rev-parse','HEAD'));
        writeJournal(repo,j);acceptQualification(repo,l.token,h);
        assert.equal(validate(repo,l.token,'operational-contracts').passed,true);
        checkpoint(repo,l.token,{batch:'AE-B00-04A',status:'validated',summary:'synthetic',next:'synthetic',requests:1,suite:'operational-contracts'});
        assert.equal(assignmentStatus(repo).next,'AE-B00-04B');
        assert.throws(()=>applyAssignment(repo,'wrong-token',{type:'start',assignment:'AE-B00-04B',session:'test-1',ownerReference:'synthetic owner',requests:1}));
        assert.equal(withEngineeringLease(repo,l.token,()=>true),true);
        const input={type:'start',assignment:'AE-B00-04B',session:'test-1',ownerReference:'synthetic owner',requests:1};
        assert.equal(applyAssignment(repo,l.token,input).phase,'running');
        const p={type:'prepare',session:'test-1',requests:2,operationId:'test-op',action:'edit',paths:['scripts/assignment-core.mjs'],suite:null};
        assert.equal(applyAssignment(repo,l.token,p).phase,'pending');
        const file=path.join(repo.dir,FILE),before=fs.readFileSync(file);
        assert.throws(()=>applyAssignment(repo,l.token,{...p,operationId:'replay'}));
        assert.deepEqual(fs.readFileSync(file),before);
        release(repo,l.token);l=claim(repo,'synthetic reviewed recovery');
        assert.equal(applyAssignment(repo,l.token,{type:'resume',session:'test-2',requests:1,ownerReference:'synthetic owner reviewed termination',reviewed:true}).phase,'pending');
        const terminal={type:'settle',session:'test-2',requests:2,operationId:'test-op',reference:null,terminal:true,code:0,reviewed:true,note:'synthetic operation outcome'};
        assert.throws(()=>applyAssignment(repo,l.token,{...terminal,reviewed:false}));
        assert.equal(applyAssignment(repo,l.token,terminal).phase,'running');
        fs.appendFileSync(path.join(dir,'scripts/assignment-core.mjs'),'// accepted increment\n');
        git('add','--',BASE+'/scripts/assignment-core.mjs');git('commit','-m','synthetic 04B increment');
        const head=git('rev-parse','HEAD');
        git('update-ref','refs/remotes/origin/'+BRANCH,head);git('branch','--set-upstream-to=origin/'+BRANCH);
        const finish={type:'complete',session:'test-2',requests:3};
        assert.throws(()=>applyAssignment(repo,l.token,finish),/Current passing validation/);
        assert.equal(validate(repo,l.token,'operational-contracts').passed,true);
        assert.equal(validate(repo,l.token,'bootstrap').passed,true);
        assert.equal(currentValidation(repo,l.token,'bootstrap').head,head);
        assert.throws(()=>currentValidation(repo,l.token,'../unknown'),/Unknown validation suite/);
        const done=applyAssignment(repo,l.token,finish);
        assert.equal(done.phase,'complete');assert.equal(done.completion.head,head);
        assert.equal(done.completion.method,'coordinated');
        assert.equal(assignmentStatus(repo).activation,'disabled');
        assert.equal(assignmentStatus(repo).next,null);
        assert.equal(assignmentStatus(repo).candidates[1].reason,'activation-disabled');
        assert.equal(git('status','--porcelain'),'');
    } finally {
        if(l)release(repo,l.token);
        fs.rmSync(root,{recursive:true,force:true});
    }
});
