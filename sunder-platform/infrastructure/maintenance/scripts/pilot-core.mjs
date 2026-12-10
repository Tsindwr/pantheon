import * as fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { state, claim, release, validate, currentValidation, withEngineeringLease, run, gitEnvironment, BRANCH } from './engineering-core.mjs';
import { BASE, PRIVATE_PATCH, loadContracts, operationalStatus } from './operations-core.mjs';
import { assignmentStatus } from './assignment-core.mjs';

export const PILOT_FILE='pilot-v1.json';
export const PILOT_ID='AE-B00-04C';
export const OBJECTIVE='PTN-AMSC-B01 readiness audit';
const SUITE='operational-contracts';
const assert=(v,m)=>{if(!v)throw new Error(m);};
const sha=v=>createHash('sha256').update(v).digest('hex');
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const rev=v=>typeof v==='string'&&/^[a-f0-9]{40}$/.test(v);
const time=v=>typeof v==='string'&&Number.isFinite(Date.parse(v));
const label=v=>typeof v==='string'&&v.trim().length>0&&v.length<=200;
const evidenceFiles=['qualification-v1.json','operations-qualification-v1.json','assignments-v1.json','checkpoint.json',
    'validation-bootstrap.json','validation-fixture-unit.json','validation-fixture-smoke.json','validation-security-unit.json','validation-security.json'];
const setupPaths=['scripts/pilot-core.mjs','tests/pilot.test.mjs','scripts/engineering-core.mjs','scripts/operations.mjs',
    'tests/operations.test.mjs','tests/assignment.test.mjs','OPERATIONS.md','BACKLOG.md','DECISIONS.md'].map(p=>BASE+'/'+p);
const safeEnv=gitEnvironment;

export function withinHours(at) {
    const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/Detroit',weekday:'short',
        hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(at)).map(p=>[p.type,p.value]));
    return ['Mon','Tue','Wed','Thu','Fri'].includes(parts.weekday)&&Number(parts.hour)>=9&&Number(parts.hour)<18;
}

export function inventory(paths) {
    assert(Array.isArray(paths)&&paths.every(p=>typeof p==='string'),'Invalid tracked inventory');
    const unique=[...new Set(paths)];
    const deps=unique.filter(p=>p.split('/').includes('node_modules'));
    const appManifests=unique.filter(p=>/^sunder-platform\/(?:apps|packages|services)\/[^/]+\/package\.json$/.test(p)).sort();
    const workflows=unique.filter(p=>/^\.github\/workflows\/[^/]+\.ya?ml$/.test(p)).sort();
    const maintenance=unique.filter(p=>p.startsWith(BASE+'/'));
    return {objective:OBJECTIVE,trackedDependencyFiles:deps.length,workspaceManifests:appManifests,
        sharedMaintenanceManifest:unique.includes('sunder-platform/packages/maintenance/package.json'),
        workflowFiles:workflows,maintenanceWorkflowNamed:workflows.some(p=>/maintenance|assurance|audit/i.test(p)),
        localMaintenanceFiles:maintenance.length,
        limitations:['Inventory of tracked paths only; workflow names do not establish behavior.',
            'No package contents, credentials, production resources or external services inspected.']};
}

function successfulReport(p,r) {
    return r?.passed===true&&r.preserved===true&&r.validationCode===0&&
        Number.isFinite(r.validationMs)&&r.validationMs>=0&&r.evidence?.suite===SUITE&&
        r.evidence.head===p.head&&hex(r.evidence.digest)&&time(r.evidence.at)&&r.evidence.code===0&&
        r.audit?.objective===OBJECTIVE&&Number.isSafeInteger(r.audit.trackedDependencyFiles)&&
        r.audit.trackedDependencyFiles>=0&&Array.isArray(r.audit.workspaceManifests);
}

export function checkGrant(p) {
    assert(p?.version===1&&p.assignment===PILOT_ID&&p.objective===OBJECTIVE&&uuid(p.grantId)&&
        rev(p.head)&&rev(p.predecessor)&&hex(p.registryDigest)&&hex(p.protocolDigest)&&
        label(p.ownerReference)&&time(p.armedAt)&&time(p.expiresAt)&&
        Date.parse(p.expiresAt)>Date.parse(p.armedAt)&&Date.parse(p.expiresAt)-Date.parse(p.armedAt)<=48*3600000&&
        ['armed','running','awaiting-review','failed'].includes(p.phase),'Invalid pilot grant');
    if(p.phase!=='armed'){
        assert(uuid(p.session)&&uuid(p.leaseId)&&time(p.startedAt)&&
            Number.isSafeInteger(p.localPid)&&p.localPid>0&&
            Date.parse(p.startedAt)>=Date.parse(p.armedAt)&&Date.parse(p.startedAt)<Date.parse(p.expiresAt)&&
            withinHours(p.startedAt),'Invalid pilot intent');
    }
    if(['awaiting-review','failed'].includes(p.phase)){
        assert(time(p.finishedAt)&&p.report&&typeof p.report.passed==='boolean'&&
            Date.parse(p.finishedAt)>=Date.parse(p.startedAt)&&
            p.report.passed===(p.phase==='awaiting-review')&&
            (!p.report.passed||successfulReport(p,p.report)),'Invalid pilot result');
    }
    return p;
}

export function beginGrant(p,{grantId,session,leaseId,at,localPid,head,registryDigest,protocolDigest}) {
    checkGrant(p);
    assert(p.phase==='armed','Pilot already consumed; never replay');
    assert(p.grantId===grantId&&uuid(session)&&uuid(leaseId)&&p.head===head&&
        p.registryDigest===registryDigest&&p.protocolDigest===protocolDigest,'Pilot authority or revision mismatch');
    assert(time(at)&&Date.parse(at)>=Date.parse(p.armedAt)&&Date.parse(at)<Date.parse(p.expiresAt)&&withinHours(at),
        'Pilot is outside its authorized execution window');
    return checkGrant({...p,phase:'running',session,leaseId,startedAt:at,localPid});
}
export function finishGrant(p,{session,leaseId,at,report}) {
    checkGrant(p);
    assert(p.phase==='running'&&p.session===session&&p.leaseId===leaseId&&time(at)&&Date.parse(at)>=Date.parse(p.startedAt),
        'Pilot settlement does not match durable intent');
    assert(report&&typeof report.passed==='boolean','Missing terminal result');
    if(report.passed)assert(successfulReport(p,report),'Current passing evidence and audit required');
    return checkGrant({...p,phase:report.passed?'awaiting-review':'failed',finishedAt:at,report});
}
function read(repo) {
    try{return checkGrant(JSON.parse(fs.readFileSync(path.join(repo.dir,PILOT_FILE),'utf8')));}
    catch(e){if(e.code==='ENOENT')return null;throw e;}
}
function write(repo,p) {
    const target=path.join(repo.dir,PILOT_FILE),tmp=target+'.'+randomUUID()+'.tmp';
    try{
        fs.writeFileSync(tmp,JSON.stringify(checkGrant(p),null,2)+'\n',{flag:'wx',mode:0o600});
        fs.renameSync(tmp,target);
    }finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
}
function git(repo,args) {
    const r=run('git',args,repo.root,{env:safeEnv()});
    assert(r.ok,'Git verification failed: '+args[0]);return r.stdout.trim();
}
function context(repo) {
    const c=loadContracts(repo),op=operationalStatus(repo),a=assignmentStatus(repo),s=state(repo);
    const contract=c.registry.assignments.find(x=>x.id===PILOT_ID);
    assert(op.qualification==='accepted'&&a.assignment.phase==='complete'&&a.assignment.assignment==='AE-B00-04B'&&
        a.assignment.pending===null&&s.checkpoint?.batch==='AE-B00-04B'&&s.checkpoint.status==='validated'&&
        s.checkpoint.head===a.assignment.completion.head&&s.checkpoint.evidence?.passed===true&&
        contract?.mode==='scheduled'&&contract.actions.join(',')==='inspect,validate'&&
        contract.allowedPaths.length===0&&contract.validationSuites.join(',')===SUITE,'Predecessor or pilot contract mismatch');
    assert(s.branch===BRANCH&&s.changes.every(x=>x.status==='??'&&x.path.startsWith(PRIVATE_PATCH+'/'))&&
        git(repo,['ls-files','--',PRIVATE_PATCH])==='','Unexpected working tree or private publication');
    assert(git(repo,['rev-parse','@{upstream}'])===s.head&&
        git(repo,['rev-parse','--abbrev-ref','@{upstream}'])==='origin/'+BRANCH,'Upstream tracking mismatch');
    const predecessor=a.assignment.completion.head;
    assert(git(repo,['rev-parse','HEAD^'])===predecessor,'Pilot setup must directly descend from accepted 04B');
    const changed=git(repo,['diff','--no-renames','--name-only',predecessor,s.head]).split(/\r?\n/).filter(Boolean);
    assert(changed.length>0&&changed.every(p=>setupPaths.includes(p)),'Pilot setup path exceeds scope');
    return {head:s.head,predecessor,registryDigest:c.registryDigest,protocolDigest:c.protocolDigest};
}
function matches(p,c) {
    return ['head','predecessor','registryDigest','protocolDigest'].every(k=>p[k]===c[k]);
}
function snapshot(repo) {
    return evidenceFiles.map(f=>sha(fs.readFileSync(path.join(repo.dir,f))));
}
function archiveValidation(repo) {
    const file=path.join(repo.dir,'validation-'+SUITE+'.json');
    const bytes=fs.readFileSync(file),archive=path.join(repo.dir,'validation-before-pilot-'+randomUUID()+'.json');
    fs.writeFileSync(archive,bytes,{flag:'wx',mode:0o600});
    assert(sha(fs.readFileSync(archive))===sha(bytes),'Prior validation archive mismatch');
}
export function pilotStatus(repo) {
    const p=read(repo),s=state(repo);
    let eligible=false,reason=null;
    try{
        const c=context(repo);
        eligible=p?.phase==='armed'&&matches(p,c)&&!s.lease&&!s.operationActive&&Date.now()<Date.parse(p.expiresAt);
        if(!eligible)reason=p?.phase==='armed'?'Grant expired, ownership active, or context changed':p?.phase??'not-armed';
    }catch(e){reason=e.message;}
    return {activation:'ordinary-disabled',pilotEligible:eligible,reason,head:s.head,lease:s.lease,
        operationActive:s.operationActive,pilot:p};
}
export function armPilot(repo,token,{ownerReference,expiresAt}) {
    return withEngineeringLease(repo,token,()=>{
        assert(read(repo)===null,'Existing pilot record; review required, no replacement');
        const c=context(repo);
        currentValidation(repo,token,SUITE);
        assert(label(ownerReference)&&time(expiresAt),'Owner reference and expiry required');
        const armedAt=new Date().toISOString();
        const p=checkGrant({version:1,assignment:PILOT_ID,objective:OBJECTIVE,grantId:randomUUID(),
            phase:'armed',...c,ownerReference,armedAt,expiresAt});
        write(repo,p);return p;
    });
}

// This is a fixed local operation, not an arbitrary command dispatcher.
// The lease and durable intent survive abnormal process termination.
export function runPilot(repo,grantId) {
    const session=randomUUID();
    const l=claim(repo,'pilot-'+session);
    let started=false,terminal=false;
    try{
        const p=withEngineeringLease(repo,l.token,()=>{
            const prior=read(repo);assert(prior,'Pilot not armed');
            const c=context(repo);assert(matches(prior,c),'Pilot context changed');
            const next=beginGrant(prior,{grantId,session,leaseId:l.id,at:new Date().toISOString(),localPid:process.pid,...c});
            write(repo,next);return next;
        });
        started=true;
        const before=snapshot(repo);
        archiveValidation(repo);
        const audit=inventory(git(repo,['ls-files']).split(/\r?\n/).filter(Boolean));
        const result=validate(repo,l.token,SUITE);
        const report=withEngineeringLease(repo,l.token,()=>{
            const latest=read(repo),c=context(repo);
            assert(matches(p,c)&&latest.session===session&&latest.phase==='running','Pilot context changed during execution');
            const preserved=JSON.stringify(snapshot(repo))===JSON.stringify(before);
            let evidence=null;
            if(result.passed&&preserved)evidence=currentValidation(repo,l.token,SUITE);
            const report={passed:!!evidence,preserved,audit,evidence,validationCode:result.code,
                validationMs:result.ms,limitations:['Local inspection and registered tests only.',
                    'Actual scheduler identity and Desktop request count require independent history review.']};
            const next=finishGrant(latest,{session,leaseId:l.id,at:new Date().toISOString(),report});
            write(repo,next);return next;
        });
        terminal=true;return report;
    }finally{
        // An unexpected error after intent persistence must not release
        // ownership or pretend the operation's outcome is known.
        if(!started||terminal)release(repo,l.token);
    }
}
