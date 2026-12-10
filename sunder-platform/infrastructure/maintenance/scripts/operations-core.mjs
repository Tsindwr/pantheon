import * as fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { BRANCH, guard, run, gitEnvironment, state } from './engineering-core.mjs';
import { readJournal } from './qualification-core.mjs';

export const VERSION = 1;
export const BASE = 'sunder-platform/infrastructure/maintenance';
export const PRIVATE_PATCH = 'sunder-platform/infrastructure/supabase/patches/PTN-SEC-B01-01';
export const ACCEPTANCE_FILE = 'operations-qualification-v1.json';
const hash = value => createHash('sha256').update(value).digest('hex');
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const text = x => typeof x === 'string' && x.trim().length > 0 && x.length <= 500;
const hex = x => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x);
const revision = x => typeof x === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(x);
const id = x => typeof x === 'string' && /^[A-Za-z0-9][A-Za-z0-9-]{0,99}$/.test(x);
const unique = (a, predicate) => Array.isArray(a) && a.every(predicate) && new Set(a).size === a.length;
const keys = (o, required) => object(o) && Object.keys(o).length === required.length && required.every(k => Object.hasOwn(o,k));
const time = x => typeof x === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(x) && Number.isFinite(Date.parse(x));
const actions = ['inspect','edit','validate','commit','push'];
const suites = ['bootstrap','fixture-unit','fixture-smoke','security-unit','security','operational-contracts'];
const capabilityEvidence = Object.freeze({
    'scheduled-connectivity':'E02',
    'deferred-process':'E03',
    'persistent-mutation':'E04',
    'receipt-acknowledgement':'E05A',
    'bounded-implementation':'E05B',
    'session-continuity':'E06',
    'deferred-tool':'E06',
});
const reserved = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

export function validPath(value) {
    return typeof value === 'string' && value.length <= 180 &&
        /^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*\.(?:mjs|md|json)$/.test(value) &&
        value.split('/').every(p => !reserved.test(p) && !p.endsWith('.') && !p.includes('..'));
}

export function validateContracts(r) {
    assert(keys(r,['version','project','activation','protocol','policy','capabilities','assignments']), 'Invalid registry fields');
    assert(r.version === VERSION && r.project === 'pantheon' && r.activation === 'disabled', 'Unsupported registry or activation');
    assert(keys(r.protocol,['id','version','file']) && r.protocol.id === 'desktop-commander' &&
        r.protocol.version === 1 && r.protocol.file === 'DESKTOP-COMMANDER.md', 'Unreviewed protocol');
    const p = r.policy;
    assert(keys(p,['repository','branch','timezone','weekdays','start','end','targetRequests','maxRequests','monthlyAllowanceEstimate','authorization','privateState','production','protectedBranchIntegration']), 'Invalid policy fields');
    assert(p.repository === 'Tsindwr/pantheon' && p.branch === BRANCH && p.timezone === 'America/Detroit' &&
        JSON.stringify(p.weekdays) === '["MO","TU","WE","TH","FR"]' && p.start === '09:00' && p.end === '18:00' &&
        p.targetRequests === 10 && p.maxRequests === 16 && p.monthlyAllowanceEstimate === 10000 &&
        p.authorization === 'explicit-owner' && p.privateState === 'git-administrative' &&
        p.production === false && p.protectedBranchIntegration === false, 'Unsupported policy');
    assert(Array.isArray(r.capabilities) && r.capabilities.length > 0, 'Missing capabilities');
    const c = new Map();
    for (const entry of r.capabilities) {
        assert(keys(entry,['id','status','evidence','scope']) && id(entry.id) && !c.has(entry.id) &&
            ['tested-here','documented','unknown'].includes(entry.status) && text(entry.evidence) &&
            ['qualification','scheduled','ordinary'].includes(entry.scope), 'Invalid capability');
        if (entry.status === 'tested-here') {
            assert(Object.hasOwn(capabilityEvidence,entry.id) && capabilityEvidence[entry.id] === entry.evidence &&
                entry.scope === 'qualification', 'Unsupported qualified capability');
        } else {
            assert(!Object.hasOwn(capabilityEvidence,entry.id), 'Missing qualification evidence');
        }
        c.set(entry.id,entry);
    }
    assert(Object.keys(capabilityEvidence).every(k => c.has(k)), 'Missing tested capability');
    assert(Array.isArray(r.assignments) && r.assignments.length > 0, 'Missing assignments');
    const a = new Map();
    for (const x of r.assignments) {
        assert(keys(x,['id','initiative','title','objective','priority','dependsOn','mode','authorization','requiredCapabilities','actions','allowedPaths','validationSuites','requestBudget','acceptance']), 'Invalid assignment fields');
        assert(/^AE-B00-04[BC]$/.test(x.id) && !a.has(x.id) && x.initiative === 'PTN-AE' && text(x.title) &&
            text(x.objective) && Number.isSafeInteger(x.priority) && x.priority >= 0 && x.priority <= 100 &&
            ['interactive','scheduled'].includes(x.mode) && x.authorization === 'requires-owner', 'Invalid assignment identity or authority');
        assert(unique(x.dependsOn,id) && unique(x.requiredCapabilities,k => c.has(k) && c.get(k).status === 'tested-here') &&
            x.requiredCapabilities.length > 0, 'Invalid dependencies or capability references');
        assert(unique(x.actions,k => actions.includes(k)) && x.actions.includes('inspect') && x.actions.includes('validate'), 'Invalid actions');
        assert(unique(x.allowedPaths,validPath) && new Set(x.allowedPaths.map(k => k.toLowerCase())).size === x.allowedPaths.length &&
            x.actions.includes('edit') === (x.allowedPaths.length > 0), 'Invalid path scope');
        assert(!x.actions.includes('commit') || x.actions.includes('edit'), 'Commit requires edit');
        assert(!x.actions.includes('push') || x.actions.includes('commit'), 'Push requires commit');
        assert(unique(x.validationSuites,k => suites.includes(k)) && x.validationSuites.length > 0 &&
            x.validationSuites.includes('operational-contracts'), 'Invalid validation suite');
        assert(keys(x.requestBudget,['target','max']) && Number.isSafeInteger(x.requestBudget.target) &&
            Number.isSafeInteger(x.requestBudget.max) && x.requestBudget.target > 0 &&
            x.requestBudget.target <= x.requestBudget.max && x.requestBudget.target <= p.targetRequests &&
            x.requestBudget.max <= p.maxRequests, 'Invalid request budget');
        assert(unique(x.acceptance,text) && x.acceptance.length > 0, 'Missing acceptance');
        a.set(x.id,x);
    }
    assert(a.has('AE-B00-04B') && a.has('AE-B00-04C'), 'Missing integration assignments');
    const visiting = new Set(), visited = new Set();
    function visit(k) {
        if (k === 'AE-B00-04A' || visited.has(k)) return;
        assert(a.has(k) && !visiting.has(k), 'Missing or cyclic dependency');
        visiting.add(k);
        for (const d of a.get(k).dependsOn) visit(d);
        visiting.delete(k); visited.add(k);
    }
    for (const k of a.keys()) visit(k);
    assert(a.get('AE-B00-04B').dependsOn.includes('AE-B00-04A') &&
        a.get('AE-B00-04C').dependsOn.includes('AE-B00-04B') &&
        a.get('AE-B00-04B').mode === 'interactive' &&
        a.get('AE-B00-04C').mode === 'scheduled' &&
        a.get('AE-B00-04C').actions.every(k => ['inspect','validate'].includes(k)), 'Unsupported integration order or pilot scope');
    return r;
}

function readFileInside(repo, relative) {
    const dir = path.join(repo.root,BASE);
    const resolvedDir = fs.realpathSync(dir);
    const withinRepo = path.relative(fs.realpathSync(repo.root),resolvedDir);
    assert(withinRepo && !path.isAbsolute(withinRepo) && withinRepo !== '..' &&
        !withinRepo.startsWith('..'+path.sep), 'Contract directory escapes repository');
    const file = path.join(dir,relative);
    const resolved = fs.realpathSync(file);
    const rel = path.relative(fs.realpathSync(dir),resolved);
    assert(rel && !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..'+path.sep) &&
        fs.lstatSync(file).isFile(), 'Invalid contract input path');
    return fs.readFileSync(file);
}

export function loadContracts(repo) {
    const raw = readFileInside(repo,'operations-v1.json');
    const registry = validateContracts(JSON.parse(raw.toString('utf8')));
    const protocol = readFileInside(repo,registry.protocol.file);
    assert(protocol.toString('utf8').startsWith('# Desktop Commander Engineering Protocol') &&
        protocol.toString('utf8').includes('Version: 1'), 'Invalid protocol document');
    return {registry,registryDigest:hash(raw),protocolDigest:hash(protocol)};
}

const expectedExperiments = ['E02','E03','E04','E05A','E05B','E06'];
const eventExperiment = ['E04','E05A','E05A','E05A','E05B','E05B','E05B','E06'];
const eventActions = ['start','probe','ack','diagnose','submit','diagnose','submit','resume'];
const eventPhases = ['probe','ack','diagnose','repair','feature-diagnose','implement','continuity','complete'];
const eventGates = ['Q01',null,'Q02',null,'Q03',null,'Q04','Q05'];
const reportIds = ['positive','zero','negative','invalid','max-safe','missing-summary','mixed-counts','empty','invalid-input','overflow'];

function reportMatches(event, count, failing = null) {
    const r = event.report;
    return object(r) && r.code === (failing ? 1 : 0) && r.passed === !failing &&
        Array.isArray(r.checks) && r.checks.length === count &&
        r.checks.every((c,i) => c.id === reportIds[i] && c.passed === (c.id !== failing));
}

// Scheduler history is supplied by the reviewing operator/assistant, not
// authenticated by this module. Session labels alone are not scheduler proof.
export function corroborate(j, h) {
    assert(keys(h,['version','baseline','runs']) && h.version === 1 && revision(h.baseline) &&
        Array.isArray(h.runs) && h.runs.length === expectedExperiments.length, 'Invalid scheduler review');
    assert(j?.version === 1 && j.head === h.baseline && j.phase === 'complete' &&
        j.continuity == null && j.pending == null && typeof j.source === 'string' &&
        hex(j.sourceDigest) && j.sourceDigest === hash(j.source) && Array.isArray(j.events) &&
        j.events.length === 8, 'Qualification journal not complete or baseline mismatch');
    const runs = new Map(), runIds = new Set(), sessions = new Set();
    let previousEnd = -Infinity;
    for (const [i,r] of h.runs.entries()) {
        assert(keys(r,['experiment','runId','startedAt','completedAt','status','session','requests']) &&
            r.experiment === expectedExperiments[i] && id(r.runId) && !runIds.has(r.runId) &&
            r.status === 'completed' && time(r.startedAt) && time(r.completedAt) &&
            Date.parse(r.startedAt) >= previousEnd && Date.parse(r.completedAt) >= Date.parse(r.startedAt) &&
            Number.isSafeInteger(r.requests) && r.requests > 0 && r.requests <= 16, 'Invalid or overlapping scheduler runs');
        assert(i < 2 ? r.session === null : id(r.session) && !sessions.has(r.session), 'Invalid distinct session evidence');
        previousEnd = Date.parse(r.completedAt);
        runIds.add(r.runId); if (r.session) sessions.add(r.session); runs.set(r.experiment,r);
    }
    let previousAt = -Infinity;
    const lastRequests = new Map();
    j.events.forEach((e,i) => {
        const r = runs.get(eventExperiment[i]);
        assert(e.seq === i+1 && e.action === eventActions[i] && e.phase === eventPhases[i] &&
            (e.gate ?? null) === eventGates[i] && e.ok === true && e.session === r.session &&
            time(e.at) && Date.parse(e.at) >= previousAt && Date.parse(e.at) >= Date.parse(r.startedAt) &&
            Date.parse(e.at) <= Date.parse(r.completedAt) && Number.isSafeInteger(e.requests) &&
            e.requests >= (lastRequests.get(e.session) ?? 0) && e.requests <= r.requests, 'Journal and scheduler evidence disagree');
        previousAt = Date.parse(e.at); lastRequests.set(e.session,e.requests);
    });
    const e = j.events;
    assert(e[1].code === 0 && Number.isFinite(e[1].ms) && e[1].ms >= 5500 &&
        hex(e[1].receiptHash) && e[1].receiptHash === e[2].receiptHash, 'Missing acknowledged probe');
    assert(reportMatches(e[3],5,'negative') && reportMatches(e[4],5) &&
        reportMatches(e[5],6,'missing-summary') && reportMatches(e[6],10) && reportMatches(e[7],10) &&
        hex(e[4].sourceDigest) && e[6].sourceDigest === j.sourceDigest, 'Behavioral qualification evidence mismatch');
    return {baseline:j.head,sourceDigest:j.sourceDigest,gates:['Q01','Q02','Q03','Q04','Q05'],
        eventCount:e.length,journalDigest:hash(JSON.stringify(j)),
        scheduledRequests:h.runs.reduce((sum,r)=>sum+r.requests,0)};
}

function git(repo,args) {
    const result = run('git',args,repo.root,{env:gitEnvironment()});
    assert(result.ok,'Git verification failed: '+args[0]);
    return result.stdout.trim();
}

function historicalBaseline(repo, baseline) {
    git(repo,['merge-base','--is-ancestor',baseline,'HEAD']);
    assert(git(repo,['diff','--name-only',baseline,'--',
        BASE+'/scripts/qualification-core.mjs',BASE+'/scripts/qualification-fixture.mjs',
        BASE+'/scripts/qualification.mjs',BASE+'/tests/qualification.test.mjs',BASE+'/QUALIFICATION.md']) === '',
    'Qualification implementation changed since accepted baseline');
}

function clean(repo, token) {
    const s = guard(repo,token,[PRIVATE_PATCH]);
    assert(s.changes.every(c=>c.status === '??') &&
        git(repo,['ls-files','--',PRIVATE_PATCH]) === '', 'Unexpected tracked changes or private publication');
    return s.head;
}

export function acceptQualification(repo, token, history) {
    const head = clean(repo,token);
    const {registryDigest,protocolDigest} = loadContracts(repo);
    const qualified = corroborate(readJournal(repo),history);
    historicalBaseline(repo,qualified.baseline);
    const target = path.join(repo.dir,ACCEPTANCE_FILE);
    assert(!fs.existsSync(target),'Qualification acceptance already exists; no overwrite');
    const record = {version:VERSION,acceptedAt:new Date().toISOString(),acceptedAtHead:head,
        evidenceKind:'operator-corroborated-scheduler-history',...qualified,registryDigest,protocolDigest,history};
    const temporary = target+'.'+randomUUID()+'.tmp';
    try {
        fs.writeFileSync(temporary,JSON.stringify(record,null,2)+'\n',{flag:'wx',mode:0o600});
        const current = loadContracts(repo);
        assert(clean(repo,token) === head && corroborate(readJournal(repo),history).journalDigest === qualified.journalDigest &&
            current.registryDigest === registryDigest && current.protocolDigest === protocolDigest,
            'Qualification state changed during acceptance');
        // Publish a complete record without replacing an existing record.
        fs.linkSync(temporary,target);
    } finally {
        if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    }
    return summary(record);
}

function summary(r) {
    return {version:r.version,acceptedAt:r.acceptedAt,acceptedAtHead:r.acceptedAtHead,
        baseline:r.baseline,gates:r.gates,eventCount:r.eventCount,scheduledRequests:r.scheduledRequests,
        evidenceKind:r.evidenceKind,sourceDigest:r.sourceDigest,registryDigest:r.registryDigest,protocolDigest:r.protocolDigest};
}

export function operationalStatus(repo) {
    const {registry,registryDigest,protocolDigest} = loadContracts(repo);
    const s = state(repo);
    let accepted = null, qualification = 'missing', reason = null;
    const file = path.join(repo.dir,ACCEPTANCE_FILE);
    if (fs.existsSync(file)) {
        try {
            const r = JSON.parse(fs.readFileSync(file,'utf8'));
            assert(r.version === VERSION && r.evidenceKind === 'operator-corroborated-scheduler-history' &&
                time(r.acceptedAt) && revision(r.acceptedAtHead),'Invalid acceptance record');
            const q = corroborate(readJournal(repo),r.history);
            for (const k of ['baseline','sourceDigest','journalDigest','eventCount','scheduledRequests']) {
                assert(r[k] === q[k],'Acceptance evidence mismatch: '+k);
            }
            assert(JSON.stringify(r.gates) === JSON.stringify(q.gates),'Acceptance gates mismatch');
            historicalBaseline(repo,r.baseline);
            git(repo,['merge-base','--is-ancestor',r.acceptedAtHead,'HEAD']);
            assert(r.registryDigest === registryDigest && r.protocolDigest === protocolDigest,
                'Contracts or protocol changed; review required');
            qualification='accepted'; accepted=summary(r);
        } catch (error) {
            qualification='review-required';reason=error.message;
        }
    }
    return {version:VERSION,head:s.head,branch:s.branch,lease:s.lease,operationActive:s.operationActive,
        activation:'disabled',qualification,reason,accepted,registryDigest,protocolDigest,
        assignments:registry.assignments.map(({id,mode,authorization,dependsOn})=>({id,mode,authorization,dependsOn}))};
}
