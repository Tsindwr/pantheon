
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import test from "node:test";

const container =
    process.env.ARKPTN04_TEST_DB_CONTAINER ??
    "supabase_db_cm_sec_b02";

// Never accept an arbitrary remote database connection.
// This harness only addresses a local Supabase Docker container.
if (!["supabase_db_cm_sec_b02","supabase_db_cmsecb05rt"].includes(container)) {
    throw new Error(
        "B22 only accepts a local Supabase database container name.",
    );
}

const psql = [
    "exec",
    container,
    "psql",
    "-X",
    "-q",
    "-A",
    "-t",
    "-P",
    "pager=off",
    "-v",
    "ON_ERROR_STOP=1",
    "-v",
    "VERBOSITY=verbose",
    "-U",
    "postgres",
    "-d",
    "postgres",
];

function docker(args) {
    return new Promise((resolve, reject) => {
        const process = spawn("docker", args, {
            stdio: ["ignore", "pipe", "pipe"],
            windowsHide: true,
        });

        let stdout = "";
        let stderr = "";

        process.stdout.on("data", (chunk) => {
            stdout += chunk.toString();
        });

        process.stderr.on("data", (chunk) => {
            stderr += chunk.toString();
        });

        process.once("error", reject);

        process.once("close", (code) => {
            resolve({ code, stdout, stderr });
        });
    });
}

function quote(value) {
    return `'${String(value).replaceAll("'", "''")}'`;
}

async function statement(sql) {
    return docker([...psql, "-c", sql]);
}

async function admin(sql) {
    const result = await statement(sql);

    assert.equal(
        result.code,
        0,
        result.stderr || result.stdout,
    );

    return result.stdout.trim();
}

function roleSql(actor, command) {
    return `BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = ${quote(actor)};
${command}
COMMIT;`;
}

// A persistent psql process represents one PostgreSQL session.
// Its transaction remains open between calls to run().
function session() {
    const child = spawn(
        "docker",
        ["exec", "-i", ...psql.slice(1)],
        {
            stdio: ["pipe", "pipe", "pipe"],
            windowsHide: true,
        },
    );

    let stdout = "";
    let stderr = "";
    let pending = null;
    let closed = false;
    let serial = 0;

    child.stdout.on("data", (chunk) => {
        stdout += chunk.toString();

        if (!pending) return;

        const position = stdout.indexOf(
            pending.marker,
            pending.start,
        );

        if (position < 0) return;

        const { resolve, timeout, start } = pending;

        clearTimeout(timeout);
        pending = null;

        resolve(stdout.slice(start, position).trim());
    });

    child.stderr.on("data", (chunk) => {
        stderr += chunk.toString();
    });

    child.once("error", (error) => {
        if (pending) {
            clearTimeout(pending.timeout);
            pending.reject(error);
        }
        pending = null;
    });

    child.once("close", (code) => {
        closed = true;

        if (pending) {
            clearTimeout(pending.timeout);
            pending.reject(
                new Error(
                    `psql session exited ${code}: ${stderr}`,
                ),
            );
            pending = null;
        }
    });

    return {
        run(sql) {
            assert.equal(
                pending,
                null,
                "Concurrent commands on one session are not supported",
            );

            assert.equal(
                closed,
                false,
                "psql session has closed",
            );

            return new Promise((resolve, reject) => {
                const marker =
                    `__B22_COMMAND_END_${++serial}__`;

                const timeout = setTimeout(() => {
                    if (pending?.marker === marker) {
                        pending = null;
                    }

                    reject(
                        new Error(
                            `psql session timed out: ${stderr}`,
                        ),
                    );

                    child.kill();
                }, 15000);

                pending = {
                    marker,
                    start: stdout.length,
                    resolve,
                    reject,
                    timeout,
                };

                child.stdin.write(
                    `${sql}\n\\echo ${marker}\n`,
                );
            });
        },

        async close() {
            if (closed) return;

            if (child.stdin.writable) {
                child.stdin.end();
            }

            await new Promise((resolve) => {
                child.once("close", resolve);

                setTimeout(() => {
                    if (!closed) child.kill();
                    resolve();
                }, 2000).unref();
            });
        },
    };
}

// Do not infer concurrency from timing alone.
// PostgreSQL must report that the second session
// is blocked while its command is active.
async function blocked(tag) {
    const deadline = Date.now() + 10000;

    while (Date.now() < deadline) {
        const result = await admin(`
SELECT EXISTS (
    SELECT 1
    FROM pg_stat_activity AS a
    WHERE a.pid <> pg_backend_pid()
      AND a.state = 'active'
      AND a.query LIKE '%' || ${quote(tag)} || '%'
      AND cardinality(pg_blocking_pids(a.pid)) > 0
);`);

        if (result === "t") return;

        await new Promise((resolve) => {
            setTimeout(resolve, 100);
        });
    }

    throw new Error(
        `Second PostgreSQL session never blocked on the first (${tag})`,
    );
}


// This fixture reuses the established B22 psql session/blocking approach.
// Never target the active Creosmark container or a hosted database.
async function verifyFixture() {
    if(container==="supabase_db_cmsecb05rt"){
        const port=await docker(["port",container,"5432/tcp"]);
        assert.equal(port.code,0,port.stderr);
        assert.match(port.stdout,/:55522\b/);
        const gateway=await docker(["port","supabase_kong_cmsecb05rt","8000/tcp"]);
        assert.equal(gateway.code,0,gateway.stderr);
        assert.match(gateway.stdout,/:55521\b/);
        return;
    }

    const result = await docker(["inspect","--format","{{json .Config.Labels}}",container]);
    assert.equal(result.code,0,result.stderr);
    assert.equal(JSON.parse(result.stdout)["cmsec.fixture"],"b02");
    const network = await docker(["inspect","--format","{{.HostConfig.NetworkMode}}",container]);
    assert.equal(network.stdout.trim(),"none");
}
const q = quote;
async function setup() {
    await verifyFixture();
    const a=randomUUID(), b=randomUUID(), gm=randomUUID(), c1=randomUUID(), c2=randomUUID(), sheet=randomUUID();
    await admin(
        "INSERT INTO auth.users(id,email) VALUES " +
        [a,b,gm].map(id=>"("+q(id)+","+q(id+"@example.invalid")+")").join(",")+";" +
        "INSERT INTO public.campaigns(id,owner_id,name) VALUES "+
        [c1,c2].map(id=>"("+q(id)+","+q(gm)+",'ARK custody fixture')").join(",")+";" +
        "INSERT INTO public.campaign_members(campaign_id,user_id,role) VALUES "+
        [c1,c2].flatMap(c=>[a,b].map(u=>"("+q(c)+","+q(u)+",'player')")).join(",")+";" +
        "INSERT INTO public.character_sheets(id,owner_id,created_by_user_id,name,sheet_json) VALUES ("+
        [sheet,a,a].map(q).join(",")+",'ARK custody fixture','{}');"
    );
    return {a,b,gm,c1,c2,sheet};
}
function call(name,c,s,r,tag="") {
    assert.ok(["assign","detach","claim"].includes(name));
    return "/* "+tag+" */ SELECT public.custody_"+name+"_character("+q(c)+","+q(s)+","+r+");";
}
async function as(actor,sql) {const r=await statement(roleSql(actor,sql));assert.equal(r.code,0,r.stderr);return r.stdout.trim();}
async function raceSql({actor,first,secondActor,second,firstAdmin=false}) {
    const one=session();let other,finished=false;
    try {
        await one.run(firstAdmin?"BEGIN;\n"+first:"BEGIN;\nSET LOCAL ROLE authenticated;\nSET LOCAL request.jwt.claim.sub = "+q(actor)+";\n"+first);
        const tag="ark04_"+randomUUID().replaceAll("-","");
        other=statement(roleSql(secondActor,"/* "+tag+" */ "+second));
        await blocked(tag);
        await one.run("COMMIT;");
        finished=true;
        return await other;
    } finally {
        if(!finished)try{await one.run("ROLLBACK;");}catch{}
        await one.close();
        if(other)await other.catch(()=>{});
    }
}
async function snapshot(sheet) {
    return admin("SELECT coalesce(s.owner_id::text,'-'),s.custody_revision,coalesce(l.campaign_id::text,'-') FROM public.character_sheets s LEFT JOIN public.campaign_character_sheets l ON l.character_sheet_id=s.id WHERE s.id="+q(sheet));
}
async function unclaimed(f) {
    return as(f.gm,"SELECT public.custody_create_unclaimed_character("+q(f.c1)+",'ARK unclaimed','','','',1,ARRAY[]::uuid[],'{}');");
}
test("concurrent assignment to different campaigns: only first link survives",{timeout:30000},async()=>{
    const f=await setup(),r=await raceSql({actor:f.a,first:call("assign",f.c1,f.sheet,0),secondActor:f.a,second:call("assign",f.c2,f.sheet,0)});
    assert.notEqual(r.code,0);assert.match(r.stderr,/custody_already_assigned/);
    assert.equal(await snapshot(f.sheet),[f.a,1,f.c1].join("|"));
});
test("same target assignment retry is a no-op after competing commit",{timeout:30000},async()=>{
    const f=await setup(),r=await raceSql({actor:f.a,first:call("assign",f.c1,f.sheet,0),secondActor:f.a,second:call("assign",f.c1,f.sheet,0)});
    assert.equal(r.code,0,r.stderr);assert.equal(r.stdout.trim(),"1");
    assert.equal(await snapshot(f.sheet),[f.a,1,f.c1].join("|"));
});
test("stale assignment cannot reattach after concurrent detachment",{timeout:30000},async()=>{
    const f=await setup();await as(f.a,call("assign",f.c1,f.sheet,0));
    const r=await raceSql({actor:f.gm,first:call("detach",f.c1,f.sheet,1),secondActor:f.a,second:call("assign",f.c1,f.sheet,1)});
    assert.notEqual(r.code,0);assert.match(r.stderr,/custody_revision_conflict/);
    assert.equal(await snapshot(f.sheet),[f.a,2,"-"].join("|"));
});
test("competing claimants cannot both acquire ownership",{timeout:30000},async()=>{
    const f=await setup(),s=await unclaimed(f);
    const r=await raceSql({actor:f.a,first:call("claim",f.c1,s,0),secondActor:f.b,second:call("claim",f.c1,s,0)});
    assert.notEqual(r.code,0);assert.match(r.stderr,/custody_character_already_claimed/);
    assert.equal(await snapshot(s),[f.a,1,f.c1].join("|"));
});
test("membership removed before blocked assignment reaches authority check denies effect",{timeout:30000},async()=>{
    const f=await setup(),r=await raceSql({firstAdmin:true,first:"SELECT id FROM public.character_sheets WHERE id="+q(f.sheet)+" FOR UPDATE; DELETE FROM public.campaign_members WHERE campaign_id="+q(f.c1)+" AND user_id="+q(f.a)+";",secondActor:f.a,second:call("assign",f.c1,f.sheet,0)});
    assert.notEqual(r.code,0);assert.match(r.stderr,/custody_membership_required/);
    assert.equal(await snapshot(f.sheet),[f.a,0,"-"].join("|"));
});
test("campaign deletion winning over blocked claim removes unclaimed character",{timeout:30000},async()=>{
    const f=await setup(),s=await unclaimed(f),r=await raceSql({actor:f.gm,first:"DELETE FROM public.campaigns WHERE id="+q(f.c1)+";",secondActor:f.a,second:call("claim",f.c1,s,0)});
    assert.notEqual(r.code,0);assert.match(r.stderr,/custody_campaign_not_found/);
    assert.equal(await snapshot(s),"");
});
test("membership removed before a blocked claim commits denies effect",{timeout:30000},async()=>{
    const f=await setup(),s=await unclaimed(f);
    const r=await raceSql({firstAdmin:true,first:"SELECT id FROM public.character_sheets WHERE id="+q(s)+" FOR UPDATE; DELETE FROM public.campaign_members WHERE campaign_id="+q(f.c1)+" AND user_id="+q(f.a)+";",secondActor:f.a,second:call("claim",f.c1,s,0)});
    assert.notEqual(r.code,0,"A claim succeeded after committed membership removal");
    assert.match(r.stderr,/custody_membership_required/);
    assert.equal(await snapshot(s),["-",0,f.c1].join("|"));
});

test("claim commits before departure; claimed character returns personal",{timeout:30000},async()=>{
    const f=await setup(),s=await unclaimed(f);
    const r=await raceSql({actor:f.a,first:call("claim",f.c1,s,0),secondActor:f.gm,second:"SELECT public.remove_campaign_member("+q(f.c1)+","+q(f.a)+");"});
    assert.equal(r.code,0,r.stderr);
    assert.equal(await snapshot(s),[f.a,2,"-"].join("|"));
    assert.equal(await admin("SELECT count(*) FROM public.campaign_members WHERE campaign_id="+q(f.c1)+" AND user_id="+q(f.a)),"0");
});

// Additional PO-CM-02 races, using real PostgreSQL blocker detection.
function depart(c,u){return "SELECT public.remove_campaign_member("+q(c)+","+q(u)+");";}
test("assignment commits before member departure; character returns personal",{timeout:30000},async()=>{
    const f=await setup(),r=await raceSql({actor:f.a,first:call("assign",f.c1,f.sheet,0),secondActor:f.gm,second:depart(f.c1,f.a)});
    assert.equal(r.code,0,r.stderr);
    assert.equal(await snapshot(f.sheet),[f.a,2,"-"].join("|"));
});
test("canonical departure commits before assignment; stale request denied",{timeout:30000},async()=>{
    const f=await setup(),r=await raceSql({actor:f.gm,first:depart(f.c1,f.a),secondActor:f.a,second:call("assign",f.c1,f.sheet,0)});
    assert.notEqual(r.code,0);assert.match(r.stderr,/custody_membership_required/);
    assert.equal(await snapshot(f.sheet),[f.a,0,"-"].join("|"));
});
test("canonical departure commits before claim; stale request denied",{timeout:30000},async()=>{
    const f=await setup(),s=await unclaimed(f),r=await raceSql({actor:f.gm,first:depart(f.c1,f.a),secondActor:f.a,second:call("claim",f.c1,s,0)});
    assert.notEqual(r.code,0);assert.match(r.stderr,/custody_membership_required/);
    assert.equal(await snapshot(s),["-",0,f.c1].join("|"));
});
test("detachment commits before departure; revision increments once",{timeout:30000},async()=>{
    const f=await setup();await as(f.a,call("assign",f.c1,f.sheet,0));
    const r=await raceSql({actor:f.gm,first:call("detach",f.c1,f.sheet,1),secondActor:f.gm,second:depart(f.c1,f.a)});
    assert.equal(r.code,0,r.stderr);assert.equal(await snapshot(f.sheet),[f.a,2,"-"].join("|"));
});
test("departure commits before owner detach; retry does not increment again",{timeout:30000},async()=>{
    const f=await setup();await as(f.a,call("assign",f.c1,f.sheet,0));
    const r=await raceSql({actor:f.gm,first:depart(f.c1,f.a),secondActor:f.a,second:call("detach",f.c1,f.sheet,1)});
    assert.equal(r.code,0,r.stderr);assert.equal(await snapshot(f.sheet),[f.a,2,"-"].join("|"));
});
test("GM demotion commits before detachment authority check; denied",{timeout:30000},async()=>{
    const f=await setup();await as(f.a,call("assign",f.c1,f.sheet,0));
    await admin("UPDATE public.campaign_members SET role='gm' WHERE campaign_id="+q(f.c1)+" AND user_id="+q(f.b));
    const r=await raceSql({firstAdmin:true,first:"UPDATE public.campaign_members SET role='player' WHERE campaign_id="+q(f.c1)+" AND user_id="+q(f.b)+";",secondActor:f.b,second:call("detach",f.c1,f.sheet,1)});
    assert.notEqual(r.code,0);assert.match(r.stderr,/custody_detachment_not_authorized/);
    assert.equal(await snapshot(f.sheet),[f.a,1,f.c1].join("|"));
});
test("GM demotion commits before unclaimed creation authority check; denied",{timeout:30000},async()=>{
    const f=await setup();
    await admin("UPDATE public.campaign_members SET role='gm' WHERE campaign_id="+q(f.c1)+" AND user_id="+q(f.b));
    const r=await raceSql({firstAdmin:true,first:"UPDATE public.campaign_members SET role='player' WHERE campaign_id="+q(f.c1)+" AND user_id="+q(f.b)+";",secondActor:f.b,second:"SELECT public.custody_create_unclaimed_character("+q(f.c1)+",'GM race','','','',1,ARRAY[]::uuid[],'{}');"});
    assert.notEqual(r.code,0);assert.match(r.stderr,/custody_gm_required/);
});

test("repeatable-read direct departure is rejected without state change",{timeout:30000},async()=>{
    const f=await setup();await as(f.a,call("assign",f.c1,f.sheet,0));
    const r=await statement("BEGIN ISOLATION LEVEL REPEATABLE READ; DELETE FROM public.campaign_members WHERE campaign_id="+q(f.c1)+" AND user_id="+q(f.a)+"; COMMIT;");
    assert.notEqual(r.code,0);assert.match(r.stderr,/custody_departure_requires_read_committed/);
    assert.equal(await snapshot(f.sheet),[f.a,1,f.c1].join("|"));
    assert.equal(await admin("SELECT count(*) FROM public.campaign_members WHERE campaign_id="+q(f.c1)+" AND user_id="+q(f.a)),"1");
});

function inviteCall(f,s,inv,req,revision=0){return "SELECT public.claim_character_with_invitation("+[q(f.c1),q(s),revision,q(inv),q(req)].join(",")+");";}
async function invite(f,user){
    const id=randomUUID();
    await admin("INSERT INTO custody_private.campaign_claim_invitations(id,campaign_id,recipient_user_id,expires_at) VALUES ("+q(id)+","+q(f.c1)+","+q(user)+",clock_timestamp()+interval '1 day');");
    return id;
}
function unclaimCall(f,s,revision){return "SELECT public.custody_unclaim_character("+q(f.c1)+","+q(s)+","+revision+");";}
test("invited claim wins then member departure returns personal",{timeout:30000},async()=>{
    const f=await setup(),s=await unclaimed(f);
    await as(f.gm,depart(f.c1,f.a));
    const inv=await invite(f,f.a),req=randomUUID();
    const r=await raceSql({actor:f.a,first:inviteCall(f,s,inv,req),secondActor:f.gm,second:depart(f.c1,f.a)});
    assert.equal(r.code,0,r.stderr);
    assert.equal(await snapshot(s),[f.a,2,"-"].join("|"));
    assert.equal(await as(f.a,inviteCall(f,s,inv,req)),"1");
    assert.equal(await admin("SELECT count(*) FROM public.campaign_members WHERE campaign_id="+q(f.c1)+" AND user_id="+q(f.a)),"0");
});
test("revocation wins before invitation claim locks record",{timeout:30000},async()=>{
    const f=await setup(),s=await unclaimed(f);await as(f.gm,depart(f.c1,f.a));
    const inv=await invite(f,f.a);
    const r=await raceSql({firstAdmin:true,first:"UPDATE custody_private.campaign_claim_invitations SET revoked_at=clock_timestamp() WHERE id="+q(inv)+";",secondActor:f.a,second:inviteCall(f,s,inv,randomUUID())});
    assert.notEqual(r.code,0);assert.match(r.stderr,/custody_invitation_not_authorized/);
    assert.equal(await snapshot(s),["-",0,f.c1].join("|"));
    assert.equal(await admin("SELECT count(*) FROM public.campaign_members WHERE campaign_id="+q(f.c1)+" AND user_id="+q(f.a)),"0");
});
test("competing invitations cannot claim same character or partially activate losing member",{timeout:30000},async()=>{
    const f=await setup(),s=await unclaimed(f);
    await as(f.gm,depart(f.c1,f.a));await as(f.gm,depart(f.c1,f.b));
    const ia=await invite(f,f.a),ib=await invite(f,f.b);
    const r=await raceSql({actor:f.a,first:inviteCall(f,s,ia,randomUUID()),secondActor:f.b,second:inviteCall(f,s,ib,randomUUID())});
    assert.notEqual(r.code,0);assert.match(r.stderr,/custody_character_already_claimed/);
    assert.equal(await snapshot(s),[f.a,1,f.c1].join("|"));
    assert.equal(await admin("SELECT count(*) FROM public.campaign_members WHERE campaign_id="+q(f.c1)+" AND user_id="+q(f.b)),"0");
    assert.equal(await admin("SELECT count(*) FROM custody_private.campaign_claim_invitations WHERE id="+q(ib)+" AND consumed_at IS NULL"),"1");
});
test("unclaim wins before member departure; unclaimed character remains campaign property",{timeout:30000},async()=>{
    const f=await setup();await as(f.a,call("assign",f.c1,f.sheet,0));
    const r=await raceSql({actor:f.a,first:unclaimCall(f,f.sheet,1),secondActor:f.gm,second:depart(f.c1,f.a)});
    assert.equal(r.code,0,r.stderr);assert.equal(await snapshot(f.sheet),["-",2,f.c1].join("|"));
});
test("departure wins before unclaim; owner keeps personal character",{timeout:30000},async()=>{
    const f=await setup();await as(f.a,call("assign",f.c1,f.sheet,0));
    const r=await raceSql({actor:f.gm,first:depart(f.c1,f.a),secondActor:f.a,second:unclaimCall(f,f.sheet,1)});
    assert.notEqual(r.code,0);assert.match(r.stderr,/custody_shared_character_not_found/);
    assert.equal(await snapshot(f.sheet),[f.a,2,"-"].join("|"));
});
test("campaign deletion wins before invited claim; no orphan membership or invitation",{timeout:30000},async()=>{
    const f=await setup(),s=await unclaimed(f);await as(f.gm,depart(f.c1,f.a));
    const inv=await invite(f,f.a);
    const r=await raceSql({actor:f.gm,first:"DELETE FROM public.campaigns WHERE id="+q(f.c1)+";",secondActor:f.a,second:inviteCall(f,s,inv,randomUUID())});
    assert.notEqual(r.code,0);assert.match(r.stderr,/custody_invitation_not_authorized/);
    assert.equal(await snapshot(s),"");
    assert.equal(await admin("SELECT count(*) FROM custody_private.campaign_claim_invitations WHERE id="+q(inv)),"0");
});

function rollInsert(f,tag){
 return "INSERT INTO public.roll_events(campaign_id,character_sheet_id,author_user_id,character_name,skill_test_label,visibility,base_d20,final_success_level,roll_json) VALUES ("+[q(f.c1),q(f.sheet),q(f.a),q('Fixture'),q(tag),q('self'),10,q('fixture'),q('{}')].join(",")+");";
}
if(container==="supabase_db_cmsecb05rt"){
 test("roll wins before departure; history survives and custody returns personal",{timeout:30000},async()=>{
  const f=await setup();await as(f.a,call("assign",f.c1,f.sheet,0));const tag=randomUUID();
  const r=await raceSql({actor:f.a,first:rollInsert(f,tag),secondActor:f.gm,second:depart(f.c1,f.a)});
  assert.equal(r.code,0,r.stderr);assert.equal(await snapshot(f.sheet),[f.a,2,"-"].join("|"));
  assert.equal(await admin("SELECT count(*) FROM public.roll_events WHERE skill_test_label="+q(tag)),"1");
 });
 test("departure wins before roll; no unauthorized persistence",{timeout:30000},async()=>{
  const f=await setup();await as(f.a,call("assign",f.c1,f.sheet,0));const tag=randomUUID();
  const r=await raceSql({actor:f.gm,first:depart(f.c1,f.a),secondActor:f.a,second:rollInsert(f,tag)});
  assert.notEqual(r.code,0);assert.match(r.stderr,/roll_scope_not_authorized/);
  assert.equal(await admin("SELECT count(*) FROM public.roll_events WHERE skill_test_label="+q(tag)),"0");
 });
 test("detachment wins before roll; stale campaign denied",{timeout:30000},async()=>{
  const f=await setup();await as(f.a,call("assign",f.c1,f.sheet,0));const tag=randomUUID();
  const r=await raceSql({actor:f.a,first:call("detach",f.c1,f.sheet,1),secondActor:f.a,second:rollInsert(f,tag)});
  assert.notEqual(r.code,0);assert.match(r.stderr,/roll_scope_not_authorized/);
  assert.equal(await admin("SELECT count(*) FROM public.roll_events WHERE skill_test_label="+q(tag)),"0");
 });
 test("unclaim wins before roll; former owner denied",{timeout:30000},async()=>{
  const f=await setup();await as(f.a,call("assign",f.c1,f.sheet,0));const tag=randomUUID();
  const r=await raceSql({actor:f.a,first:unclaimCall(f,f.sheet,1),secondActor:f.a,second:rollInsert(f,tag)});
  assert.notEqual(r.code,0);assert.match(r.stderr,/roll_scope_not_authorized/);
  assert.equal(await admin("SELECT count(*) FROM public.roll_events WHERE skill_test_label="+q(tag)),"0");
 });
}

if(container==="supabase_db_cmsecb05rt"){
 async function enrollProgression(f,shared=false){
  if(shared) await as(f.a,call("assign",f.c1,f.sheet,0));
  await admin("UPDATE public.character_sheets SET sheet_json="+q('{"experience":{"beats":0,"strings":1,"milestones":0,"zeniths":0},"abilityIds":[]}')+" WHERE id="+q(f.sheet)+";");
  await admin("SELECT progression_private.enroll(id,custody_revision,sheet_json,ability_ids) FROM public.character_sheets WHERE id="+q(f.sheet));
 }
 const adjustment=(f,scope,cust,rev,request,amount)=>"SELECT public.adjust_character_experience("+q(f.sheet)+","+(scope?q(scope):"NULL")+","+cust+","+rev+","+q(request)+",'beats',"+amount+");";
 const balance=f=>admin("SELECT experience_beats,progression_revision FROM public.character_sheets WHERE id="+q(f.sheet));
 test("competing progression debits cannot overspend or double increment",{timeout:30000},async()=>{
  const f=await setup();await enrollProgression(f);
  const r=await raceSql({actor:f.a,first:adjustment(f,null,0,0,randomUUID(),-7),secondActor:f.a,second:adjustment(f,null,0,0,randomUUID(),-7)});
  assert.notEqual(r.code,0);assert.match(r.stderr,/progression_revision_conflict/);
  assert.equal(await balance(f),"3|1");
 });
 test("concurrent exact progression retry returns receipt without duplicate effect",{timeout:30000},async()=>{
  const f=await setup();await enrollProgression(f);const request=randomUUID(),op=adjustment(f,null,0,0,request,1);
  const r=await raceSql({actor:f.a,first:op,secondActor:f.a,second:op});
  assert.equal(r.code,0,r.stderr);assert.equal(JSON.parse(r.stdout.trim()).revision,1);assert.equal(await balance(f),"11|1");
 });
 test("stale generic sheet write blocked after authoritative adjustment",{timeout:30000},async()=>{
  const f=await setup();await enrollProgression(f);
  const r=await raceSql({actor:f.a,first:adjustment(f,null,0,0,randomUUID(),1),secondActor:f.a,second:"UPDATE public.character_sheets SET sheet_json="+q('{"experience":{"beats":0,"strings":1,"milestones":0,"zeniths":0},"abilityIds":[]}')+" WHERE id="+q(f.sheet)+";"});
  assert.notEqual(r.code,0);assert.match(r.stderr,/progression_protected_write/);assert.equal(await balance(f),"11|1");
 });
 test("departure wins before scoped progression adjustment",{timeout:30000},async()=>{
  const f=await setup();await enrollProgression(f,true);
  const r=await raceSql({actor:f.gm,first:depart(f.c1,f.a),secondActor:f.gm,second:adjustment(f,f.c1,1,0,randomUUID(),1)});
  assert.notEqual(r.code,0);assert.match(r.stderr,/progression_scope_not_authorized/);assert.equal(await balance(f),"10|0");
 });
}

if(container==="supabase_db_cmsecb05rt" && process.env.CM_SEC_RT_URL==="http://127.0.0.1:55521"){
 test("actual authenticated API adjustment returns a verified historical receipt",{timeout:30000},async()=>{
  await verifyFixture();
  const {createClient}=await import("@supabase/supabase-js");
  const {createProgressionOperations}=await import("../src/lib/supabase/progression-operations.ts");
  const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
  const url=process.env.CM_SEC_RT_URL;
  assert.ok(process.env.CM_SEC_RT_ANON&&process.env.CM_SEC_RT_SERVICE,"Missing disposable API environment");
  const service=createClient(url,process.env.CM_SEC_RT_SERVICE,options);
  const client=createClient(url,process.env.CM_SEC_RT_ANON,options);
  const email="exp-"+randomUUID()+"@example.invalid",password=randomUUID()+"Aa1!";
  const created=await service.auth.admin.createUser({email,password,email_confirm:true});
  assert.equal(created.error,null,"Synthetic fixture account creation failed");
  const actor=created.data.user.id;
  const login=await client.auth.signInWithPassword({email,password});
  assert.equal(login.error,null,"Synthetic fixture login failed");
  const sheet=randomUUID(),initial='{"experience":{"beats":0,"strings":1,"milestones":0,"zeniths":0},"abilityIds":[]}';
  await admin("INSERT INTO public.character_sheets(id,owner_id,created_by_user_id,name,sheet_json) VALUES ("+[q(sheet),q(actor),q(actor),q("EXP API fixture"),q(initial)].join(",")+");");
  await admin("SELECT progression_private.enroll(id,custody_revision,sheet_json,ability_ids) FROM public.character_sheets WHERE id="+q(sheet));
  const ops=createProgressionOperations(client);
  const request={characterId:sheet,campaignId:null,custodyRevision:0,progressionRevision:0,requestId:randomUUID(),denomination:"beats",amount:1};
  try{
   const result=await ops.adjustExperience(request);
   assert.equal(result.balanceBeats,11);assert.equal(result.revision,1);assert.equal(result.storyPointDelta,0);
   assert.deepEqual(await ops.adjustExperience(request),result);
   const row=await client.from("character_sheets").select("experience_beats,progression_revision,sheet_json").eq("id",sheet).single();
   assert.equal(row.error,null,"Authenticated snapshot unavailable");
   assert.equal(Number(row.data.experience_beats),11);assert.equal(Number(row.data.progression_revision),1);
   const denied=await client.from("character_sheets").update({sheet_json:JSON.parse(initial)}).eq("id",sheet);
   assert.equal(denied.error?.code,"42501");
   await assert.rejects(ops.adjustExperience({...request,requestId:randomUUID()}),e=>e?.code==="P0001");
   assert.equal(await admin("SELECT count(*) FROM progression_private.receipts WHERE character_id="+q(sheet)),"1");
  }finally{await client.auth.signOut({scope:"local"});}
 });
}
