import * as fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { BRANCH, state, run, gitEnvironment, withEngineeringLease, currentValidation } from './engineering-core.mjs';
import { BASE, PRIVATE_PATCH, loadContracts, operationalStatus } from './operations-core.mjs';

export const FILE = 'assignments-v1.json';
const VERSION = 1;
const FIRST = 'AE-B00-04B';
const assert = (v,m) => { if (!v) throw new Error(m); };
const str = v => typeof v === 'string' && v.trim().length > 0 && v.length <= 300;
const id = v => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$/.test(v);
const hex = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const rev = v => typeof v === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(v);
const count = v => Number.isSafeInteger(v) && v >= 0;
const object = v => v && typeof v === 'object' && !Array.isArray(v);
const time = v => typeof v === 'string' && Number.isFinite(Date.parse(v));
const keys = (v,required,optional=[]) => object(v) && required.every(k=>Object.hasOwn(v,k)) &&
    Object.keys(v).every(k=>required.includes(k)||optional.includes(k));
const empty = () => ({phase:'ready',assignment:null,baseline:null,session:null,leaseId:null,
    requests:0,totalRequests:0,sessions:[],operations:[],pending:null,completion:null});
const contract = (registry,assignment) => registry.assignments.find(a=>a.id===assignment);
const sameRef = (a,b) => a?.kind===b?.kind && a?.id===b?.id;
const reference = r => keys(r,['kind','id']) && (
    (r.kind==='call' && typeof r.id==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(r.id)) ||
    (r.kind==='process' && Number.isSafeInteger(r.id) && r.id>0));
const eventFields = {
    start:['assignment','ownerReference','baseline','session','leaseId','requests'],
    adopt:['assignment','ownerReference','baseline','session','leaseId','requests','completion'],
    prepare:['session','leaseId','requests','operationId','action','paths','suite'],
    observe:['session','leaseId','requests','operationId','previous','reference'],
    settle:['session','leaseId','requests','operationId','reference','terminal','code','reviewed','note'],
    yield:['session','leaseId','requests','note'],
    resume:['session','leaseId','requests','ownerReference','reviewed'],
    complete:['session','leaseId','requests','completion'],
};
function acceptedCompletion(c,a,baseline) {
    return keys(c,['head','baseline','suites','publication']) && rev(c.head) && c.baseline===baseline &&
        Array.isArray(c.suites) && c.suites.length===a.validationSuites.length &&
        c.suites.every((v,i)=>keys(v,['suite','head','digest','at','code']) &&
            v.suite===a.validationSuites[i] && v.head===c.head && hex(v.digest) && time(v.at) && v.code===0) &&
        c.publication === (a.actions.includes('push')?'upstream-tracking-matched':'not-required');
}

// Pure replay. Runtime checks (lease, Git, authorization and current
// validation) occur before appending; the ledger cannot authenticate them.
export function transition(previous,e,registry) {
    const s=structuredClone(previous);
    assert(Object.hasOwn(eventFields,e?.type) && keys(e,['type','at',...eventFields[e.type]]) &&
        time(e.at) && id(e.session) && id(e.leaseId) && count(e.requests),'Invalid lifecycle event');
    const a=contract(registry,e.assignment??s.assignment);
    assert(a && a.id===FIRST && a.mode==='interactive','Assignment not enabled for lifecycle execution');
    if(e.type==='start'||e.type==='adopt') {
        assert(s.phase==='ready' && str(e.ownerReference) && rev(e.baseline),'Invalid initial authority or state');
        assert(e.type==='adopt'||e.requests<=a.requestBudget.max,'Request budget exceeded');
        Object.assign(s,{phase:'running',assignment:a.id,baseline:e.baseline,session:e.session,leaseId:e.leaseId,
            requests:e.requests,totalRequests:e.requests,sessions:[{id:e.session,leaseId:e.leaseId,requests:e.requests}]});
        if(e.type==='adopt') {
            assert(acceptedCompletion(e.completion,a,e.baseline),'Invalid adoption evidence');
            s.phase='complete';s.completion={...e.completion,method:'reviewed-bootstrap-adoption'};
        }
        return s;
    }
    assert(s.phase!=='ready' && s.phase!=='complete','No mutable assignment');
    if(e.type==='resume') {
        assert(e.reviewed===true && str(e.ownerReference) && e.leaseId!==s.leaseId &&
            !s.sessions.some(v=>v.id===e.session||v.leaseId===e.leaseId) && e.requests<=a.requestBudget.max,
            'Recovery requires distinct reviewed session and lease');
        // Pending intent is intentionally retained across recovery.
        s.session=e.session;s.leaseId=e.leaseId;s.requests=e.requests;s.totalRequests+=e.requests;
        s.sessions.push({id:e.session,leaseId:e.leaseId,requests:e.requests});
        s.phase=s.pending?'pending':'running';return s;
    }
    assert(e.session===s.session && e.leaseId===s.leaseId && e.requests>=s.requests,'Session, lease or request count mismatch');
    s.totalRequests+=e.requests-s.requests;s.requests=e.requests;s.sessions.at(-1).requests=e.requests;
    switch(e.type) {
        case 'prepare':
            assert(s.phase==='running'&&!s.pending && e.requests<a.requestBudget.max &&
                id(e.operationId)&&!s.operations.some(o=>o.id===e.operationId),'Pending, replayed or over-budget operation');
            assert(a.actions.includes(e.action) && Array.isArray(e.paths) && new Set(e.paths).size===e.paths.length &&
                e.paths.every(p=>a.allowedPaths.includes(p)) &&
                (e.action==='edit'?e.paths.length>0:e.paths.length===0) &&
                (e.action==='validate'?a.validationSuites.includes(e.suite):e.suite===null),'Operation exceeds contract');
            s.pending={id:e.operationId,action:e.action,paths:e.paths,suite:e.suite,reference:null,
                preparedSession:e.session};
            s.operations.push({id:e.operationId,action:e.action,preparedSession:e.session,outcome:'unknown'});
            s.phase='pending';break;
        case 'observe':
            assert(s.phase==='pending'&&s.pending?.id===e.operationId&&reference(e.reference),'Invalid pending identifier');
            assert(s.pending.reference===null?e.previous===null:
                sameRef(s.pending.reference,e.previous)&&s.pending.reference.kind==='call'&&e.reference.kind==='process',
                'Pending identifier cannot be replaced or replayed');
            s.pending.reference=e.reference;break;
        case 'settle': {
            assert(s.phase==='pending'&&s.pending?.id===e.operationId&&e.terminal===true &&
                Number.isSafeInteger(e.code)&&str(e.note)&&typeof e.reviewed==='boolean','Terminal evidence required');
            assert(s.pending.reference===null?e.reference===null:sameRef(s.pending.reference,e.reference),'Pending identifier mismatch');
            assert(s.pending.preparedSession===e.session||e.reviewed===true,'Interrupted mutation requires reviewed reconciliation');
            const o=s.operations.find(o=>o.id===e.operationId);
            Object.assign(o,{outcome:e.code===0?'succeeded':'failed',code:e.code,settledSession:e.session,
                reviewed:e.reviewed});
            s.pending=null;s.phase='running';break;
        }
        case 'yield':
            assert(s.phase==='running'&&!s.pending&&str(e.note),'Cannot yield unresolved operation');
            s.phase='yielded';break;
        case 'complete':
            assert(s.phase==='running'&&!s.pending&&acceptedCompletion(e.completion,a,s.baseline),'Incomplete assignment evidence');
            s.phase='complete';s.completion={...e.completion,method:'coordinated'};break;
        default: throw new Error('Unexpected lifecycle event');
    }
    return s;
}

export function replay(record,registry) {
    if(record===null)return empty();
    assert(keys(record,['version','registryDigest','protocolDigest','events'])&&record.version===VERSION&&
        hex(record.registryDigest)&&hex(record.protocolDigest)&&Array.isArray(record.events)&&
        record.events.length>0&&record.events.length<=2000,'Invalid assignment ledger');
    let s=empty(),last=-Infinity;
    for(const e of record.events) {
        assert(time(e?.at)&&Date.parse(e.at)>=last,'Nonmonotonic event chronology');
        s=transition(s,e,registry);last=Date.parse(e.at);
    }
    return s;
}
function read(repo,c) {
    let record;
    try {record=JSON.parse(fs.readFileSync(path.join(repo.dir,FILE),'utf8'));}
    catch(e){if(e.code==='ENOENT')return {record:null,summary:empty()};throw e;}
    assert(record.registryDigest===c.registryDigest&&record.protocolDigest===c.protocolDigest,'Assignment contract changed; review required');
    return {record,summary:replay(record,c.registry)};
}
function git(repo,args) {
    const r=run('git',args,repo.root,{env:gitEnvironment()});
    assert(r.ok,'Git verification failed: '+args[0]);return r.stdout.trim();
}
function checkScope(repo,a,baseline,{clean=false}={}) {
    const s=state(repo);
    assert(s.branch===BRANCH,'Wrong branch');
    const allowed=new Set(a.allowedPaths.map(p=>BASE+'/'+p));
    assert(s.changes.every(c=>c.status==='??'&&c.path.startsWith(PRIVATE_PATCH+'/')||
        !clean&&!c.from&&allowed.has(c.path)&&!['DD','AU','UD','UA','DU','AA','UU'].includes(c.status)),
        'Unexpected working tree changes');
    assert(git(repo,['ls-files','--',PRIVATE_PATCH])==='','Private publication boundary');
    if(baseline){
        git(repo,['merge-base','--is-ancestor',baseline,s.head]);
        assert(git(repo,['rev-list','--merges',baseline+'..'+s.head])==='','Merge commits outside assignment scope');
        const changed=git(repo,['log','--format=','--name-only','--no-renames',baseline+'..'+s.head]);
        assert(!changed||changed.split(/\r?\n/).filter(Boolean).every(p=>allowed.has(p)),'Committed path exceeds contract');
    }
    return s;
}
function dependency(repo,op) {
    const c=state(repo).checkpoint;
    assert(op.qualification==='accepted'&&c?.batch==='AE-B00-04A'&&c.status==='validated'&&
        c.head===op.accepted.acceptedAtHead&&c.evidence?.suite==='operational-contracts'&&
        c.evidence.passed===true&&c.evidence.code===0&&hex(c.evidence.digest),'04A acceptance required');
    return c.head;
}
function completion(repo,token,a,baseline) {
    const s=checkScope(repo,a,baseline,{clean:true});
    assert(s.head!==baseline,'No committed engineering increment');
    const suites=a.validationSuites.map(suite=>currentValidation(repo,token,suite));
    let publication='not-required';
    if(a.actions.includes('push')){
        assert(git(repo,['rev-parse','@{upstream}'])===s.head &&
            git(repo,['rev-parse','--abbrev-ref','@{upstream}'])==='origin/'+BRANCH,'Upstream tracking revision mismatch');
        publication='upstream-tracking-matched';
    }
    return {head:s.head,baseline,suites,publication};
}

export function assignmentStatus(repo) {
    const c=loadContracts(repo),op=operationalStatus(repo);
    const {summary:s}=read(repo,c);
    let ready=false;
    if(s.phase==='ready'){try{dependency(repo,op);ready=true;}catch{}}
    const candidates=c.registry.assignments.map(a=>{
        const reason=a.id===FIRST
            ? (s.phase==='complete'?'completed':s.phase!=='ready'?'resume-existing':!ready?'dependency-or-qualification':'owner-authorization-required')
            : s.phase==='complete'?'activation-disabled':'dependency-incomplete';
        return {id:a.id,priority:a.priority,mode:a.mode,reason};
    }).sort((a,b)=>b.priority-a.priority||a.id.localeCompare(b.id));
    return {version:VERSION,activation:'disabled',qualification:op.qualification,head:op.head,
        lease:op.lease,operationActive:op.operationActive,assignment:s,candidates,
        next:op.qualification!=='accepted'?null:s.phase==='ready'&&ready?FIRST:s.phase!=='complete'&&s.phase!=='ready'?s.assignment:null};
}

// All writes share the existing operation lock and lease. External provider
// evidence and owner references remain cooperative attestations, not secrets.
export function applyAssignment(repo,token,input) {
    return withEngineeringLease(repo,token,lease=>{
        const c=loadContracts(repo),op=operationalStatus(repo);
        assert(op.qualification==='accepted','Qualification acceptance required');
        const {record,summary:s}=read(repo,c);
        assert(object(input)&&Object.hasOwn(eventFields,input.type),'Unknown lifecycle action');
        const fields=eventFields[input.type].filter(k=>!['leaseId','baseline','completion'].includes(k));
        assert(keys(input,['type',...fields]),'Unexpected lifecycle input fields');
        const a=contract(c.registry,input.assignment??s.assignment);
        assert(a?.id===FIRST,'Assignment activation not authorized');
        const baseline=s.phase==='ready'?dependency(repo,op):s.baseline;
        const head=checkScope(repo,a,baseline).head;
        const e={...input,at:new Date().toISOString(),leaseId:lease.id};
        if(input.type==='start'||input.type==='adopt'){
            e.baseline=baseline;
            if(input.type==='start')assert(head===baseline&&checkScope(repo,a,baseline,{clean:true}),'Start requires clean accepted baseline');
            else e.completion=completion(repo,token,a,baseline);
        }
        if(input.type==='complete')e.completion=completion(repo,token,a,baseline);
        const result=transition(s,e,c.registry);
        const next=record?structuredClone(record):{version:VERSION,registryDigest:c.registryDigest,protocolDigest:c.protocolDigest,events:[]};
        next.events.push(e);
        replay(next,c.registry);
        // Check ownership, revision and contract bytes again before persistence.
        const after=loadContracts(repo);
        assert(checkScope(repo,a,baseline).head===head&&after.registryDigest===c.registryDigest&&after.protocolDigest===c.protocolDigest,'State changed during transition');
        const target=path.join(repo.dir,FILE);
        const temporary=target+'.'+randomUUID()+'.tmp';
        try {
            fs.writeFileSync(temporary,JSON.stringify(next,null,2)+'\n',{flag:'wx',mode:0o600});
            fs.renameSync(temporary,target);
        } finally {
            if(fs.existsSync(temporary))fs.unlinkSync(temporary);
        }
        return result;
    });
}
