// CM-SEC-B01: actual Supabase Realtime and PostgREST acceptance.
// Only the disposable local project is accepted; never use a hosted key or URL.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';

const container = 'supabase_db_cmsecb01rt';
const url = 'http://127.0.0.1:55421';
assert.equal(process.env.CM_SEC_RT_URL, url);
assert.ok(process.env.CM_SEC_RT_ANON && process.env.CM_SEC_RT_SERVICE);
const require = createRequire(process.env.CM_SEC_RT_SDK_PACKAGE || new URL('../package.json', import.meta.url));
const { createClient } = require('@supabase/supabase-js');
function docker(args) {
    const r = spawnSync('docker', args, { encoding:'utf8', timeout:30000, windowsHide:true });
    assert.equal(r.status, 0, r.stderr || 'Docker command failed');
    return r.stdout.trim();
}
assert.equal(docker(['inspect','--format','{{.Name}}',container]), '/' + container);
assert.match(docker(['port',container,'5432/tcp']), /:55422\b/);
assert.match(docker(['port','supabase_kong_cmsecb01rt','8000/tcp']), /:55421\b/);
function sql(statement) {
    return docker(['exec',container,'psql','-X','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-Atc',statement]);
}
assert.equal(sql("select count(*) from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='roll_events'"),'1');
const q = x => "'" + x.replaceAll("'","''") + "'";
const client = key => createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
const admin = client(process.env.CM_SEC_RT_SERVICE);
const actors = {};
const clients = [];
const tags = new Map();
const channels = [];
const run = randomUUID();
function ok(result, label) {
    assert.equal(result.error, null, label + ': ' + (result.error?.message || ''));
    return result.data;
}
async function waitFor(fn, label, ms=20000) {
    const end = Date.now()+ms;
    while(Date.now()<end) {
        if(fn()) return;
        await delay(100);
    }
    throw Error('Timed out: ' + label);
}
async function subscribe(name, c, campaign) {
    const received = [];
    const ch = c.channel('cm-sec-' + randomUUID())
        .on('postgres_changes',{event:'INSERT',schema:'public',table:'roll_events',filter:'campaign_id=eq.'+campaign},
            payload => received.push(payload.new.skill_test_label));
    channels.push({c,ch});
    await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error('Subscribe timeout: '+name)),20000);
        ch.subscribe(status=>{
            if(status==='SUBSCRIBED'){clearTimeout(timer);resolve();}
            if(status==='CHANNEL_ERROR'||status==='TIMED_OUT'||status==='CLOSED'){clearTimeout(timer);reject(Error(name+': '+status));}
        });
    });
    return {ch,received};
}
async function insert(name, campaign, visibility, label) {
    const a = actors[name];
    const tag = run + ':' + label;
    tags.set(label,tag);
    ok(await a.c.from('roll_events').insert({
        campaign_id:campaign,character_sheet_id:a.sheet,author_user_id:a.id,
        character_name:'Fixture '+name,skill_test_label:tag,visibility,
        base_d20:10,final_success_level:'fixture',roll_json:{fixture:run}
    }), 'Insert '+label);
    return tag;
}
function expect(feed,label,yes) {
    assert.equal(feed.received.includes(tags.get(label)),yes,label+' delivery expected '+yes);
}
async function history(c,campaign) {
    return ok(await c.from('roll_events').select('skill_test_label').eq('campaign_id',campaign),'History')
        .map(x=>x.skill_test_label).filter(x=>x.startsWith(run+':'));
}
try {
    for (const name of ['author','gm','player','outsider']) {
        const email = name+'-'+run+'@example.invalid';
        const password = randomUUID()+'Aa1!';
        const user = ok(await admin.auth.admin.createUser({email,password,email_confirm:true}),'Create fixture '+name).user;
        const c = client(process.env.CM_SEC_RT_ANON);
        clients.push(c);
        const session = ok(await c.auth.signInWithPassword({email,password}),'Sign in '+name).session;
        await c.realtime.setAuth(session.access_token);
        actors[name]={id:user.id,c,sheet:randomUUID()};
    }
    const campaign=randomUUID(), other=randomUUID();
    const a=actors.author,g=actors.gm,p=actors.player,o=actors.outsider;
    sql("insert into public.campaigns(id,owner_id,name) values ("+q(campaign)+","+q(g.id)+",'CM privacy'),("+q(other)+","+q(o.id)+",'CM positive control');"+
        "insert into public.campaign_members(campaign_id,user_id,role) values "+
        [[campaign,a.id,'player'],[campaign,g.id,'gm'],[campaign,p.id,'player'],[other,o.id,'gm'],[other,p.id,'player']].map(row=>'('+row.map(q).join(',')+')').join(',')+";"+
        "insert into public.character_sheets(id,owner_id,created_by_user_id,name,sheet_json) values "+
        [a,g,o].map(x=>'('+[x.sheet,x.id,x.id,'Fixture','{}'].map(q).join(',')+')').join(',')+";"+
        "insert into public.campaign_character_sheets(campaign_id,character_sheet_id) values "+
        [[campaign,a.sheet],[campaign,g.sheet],[other,o.sheet]].map(row=>'('+row.map(q).join(',')+')').join(',')+";");
    const anon=client(process.env.CM_SEC_RT_ANON); clients.push(anon);
    const feeds={};
    for(const name of ['author','gm','player','outsider']) feeds[name]=await subscribe(name,actors[name].c,campaign);
    feeds.anon=await subscribe('anonymous',anon,campaign);
    const outsiderControl=await subscribe('outsider other campaign',o.c,other);
    const playerControl=await subscribe('player other campaign',p.c,other);
    // Channel join is not proof of CDC readiness. Require a common marker.
    let positiveLabel;
    for (let attempt=1; attempt<=10; attempt++) {
        const label='positive-probe-'+attempt;
        const tag=await insert('author',campaign,'everyone',label);
        try {
            await waitFor(()=>['author','gm','player'].every(n=>feeds[n].received.includes(tag)),'Everyone readiness probe',2500);
            positiveLabel=label;
            break;
        } catch {
            console.log('CDC readiness probe '+attempt+': '+['author','gm','player','outsider','anon'].map(n=>n+'='+feeds[n].received.length).join(', '));
        }
    }
    assert.ok(positiveLabel,'No Everyone positive control arrived; no privacy claim');
    tags.set('positive',tags.get(positiveLabel));
    await insert('outsider',other,'everyone','other-positive');
    await waitFor(()=>[outsiderControl,playerControl].every(f=>f.received.includes(tags.get('other-positive'))),'Independent campaign positive control');
    await insert('author',campaign,'self','self');
    await insert('author',campaign,'gm','gm');
    await insert('gm',campaign,'self','gm-self');
    await insert('author',campaign,'everyone','barrier');
    await waitFor(()=>['author','gm','player'].every(n=>feeds[n].received.includes(tags.get('barrier'))),'Visibility barrier');
    await delay(750);
    for(const [name,feed] of Object.entries(feeds)) {
        expect(feed,'positive',['author','gm','player'].includes(name));
        expect(feed,'self',name==='author');
        expect(feed,'gm',['author','gm'].includes(name));
        expect(feed,'gm-self',name==='gm');
        expect(feed,'barrier',['author','gm','player'].includes(name));
        expect(feed,'other-positive',false);
        const h=await history(name==='anon'?anon:actors[name].c,campaign);
        for(const label of ['positive','self','gm','gm-self','barrier']) assert.equal(h.includes(tags.get(label)),feed.received.includes(tags.get(label)),name+' history '+label);
    }
    console.log('PASS actual INSERT delivery and historical visibility matrix; independent campaign positive controls');
    await p.c.removeChannel(feeds.player.ch);
    feeds.player=await subscribe('player reconnect',p.c,campaign);
    await insert('author',campaign,'self','reconnect-self');
    await insert('author',campaign,'everyone','reconnect-positive');
    await waitFor(()=>feeds.player.received.includes(tags.get('reconnect-positive')),'Reconnect positive');
    expect(feeds.player,'reconnect-self',false);
    console.log('PASS reconnect visibility');
    ok(await g.c.from('campaign_members').delete().eq('campaign_id',campaign).eq('user_id',p.id),'Revoke player membership');
    assert.equal(sql("select count(*) from public.campaign_members where campaign_id="+q(campaign)+" and user_id="+q(p.id)),'0');
    await insert('author',campaign,'self','revoked-self');
    await insert('author',campaign,'gm','revoked-gm');
    await insert('author',campaign,'everyone','revoked-everyone');
    await insert('outsider',other,'everyone','revoked-control');
    await waitFor(()=>[feeds.author,feeds.gm].every(f=>f.received.includes(tags.get('revoked-everyone'))) && playerControl.received.includes(tags.get('revoked-control')),'Revocation positive controls');
    await delay(750);
    for(const label of ['revoked-self','revoked-gm','revoked-everyone']) expect(feeds.player,label,false);
    assert.deepEqual(await history(p.c,campaign),[]);
    await p.c.removeChannel(feeds.player.ch);
    feeds.player=await subscribe('revoked player reconnect',p.c,campaign);
    await insert('author',campaign,'everyone','revoked-reconnect');
    await insert('outsider',other,'everyone','revoked-reconnect-control');
    await waitFor(()=>feeds.author.received.includes(tags.get('revoked-reconnect'))&&playerControl.received.includes(tags.get('revoked-reconnect-control')),'Revoked reconnect positive controls');
    await delay(750);
    expect(feeds.player,'revoked-reconnect',false);
    assert.deepEqual(await history(p.c,campaign),[]);
    console.log('PASS membership revocation on live subscription and after reconnect');
    console.log('CM_SEC_B01_REALTIME_QUALIFIED');
} finally {
    await Promise.allSettled(clients.map(async c=>{await c.removeAllChannels();c.realtime.disconnect();}));
}
