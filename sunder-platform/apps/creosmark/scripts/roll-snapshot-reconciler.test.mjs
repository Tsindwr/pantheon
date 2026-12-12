import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {createRollSnapshotReconciler} from "../src/lib/supabase/roll-snapshot-reconciler.ts";
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}}
test("refresh delivers only authoritative snapshots",async()=>{
 const rows=[],errors=[];const r=createRollSnapshotReconciler({read:async()=>["db"],onSnapshot:x=>rows.push(x),onError:e=>errors.push(e)});
 await r.refresh();assert.deepEqual(rows,[["db"]]);assert.deepEqual(errors,[]);
});
test("in-flight response from obsolete identity is discarded",async()=>{
 const d=deferred(),rows=[];let count=0;const r=createRollSnapshotReconciler({read:()=>++count===1?d.promise:Promise.resolve(["new"]),onSnapshot:x=>rows.push(x),onError:assert.fail});
 const p=r.refresh();r.invalidateIdentity();void r.refresh();d.resolve(["old"]);await p;assert.deepEqual(rows,[[],["new"]]);
});
test("invalidations coalesce and stale snapshot is not published",async()=>{
 const d=deferred(),rows=[];let count=0;const r=createRollSnapshotReconciler({read:()=>++count===1?d.promise:Promise.resolve(["current"]),onSnapshot:x=>rows.push(x),onError:assert.fail});
 const p=r.refresh();void r.refresh();void r.refresh();d.resolve(["stale"]);await p;assert.equal(count,2);assert.deepEqual(rows,[["current"]]);
});
test("failed retrieval clears previously visible history",async()=>{
 const rows=[],errors=[];let count=0;const denied=Error("denied");const r=createRollSnapshotReconciler({read:async()=>{if(++count===1)return ["old"];throw denied},onSnapshot:x=>rows.push(x),onError:e=>errors.push(e)});
 await r.refresh();await r.refresh();assert.deepEqual(rows,[["old"],[]]);assert.deepEqual(errors,[denied]);
});
test("cleanup suppresses late data and errors",async()=>{
 const d=deferred(),rows=[],errors=[];const r=createRollSnapshotReconciler({read:()=>d.promise,onSnapshot:x=>rows.push(x),onError:e=>errors.push(e)});
 const p=r.refresh();r.stop();d.reject(Error("late"));await p;await r.refresh();assert.deepEqual(rows,[]);assert.deepEqual(errors,[]);
});
test("client only subscribes to private invalidation, queries current rows and cleans up",()=>{
 const src=readFileSync(new URL("../src/lib/supabase/rolls.ts",import.meta.url),"utf8");
 assert.doesNotMatch(src,/"postgres_changes"/);
 assert.match(src,/config:\{private:true\}/);
 assert.match(src,/\.on\("broadcast",\{event:"refresh"\},notify\)/);
 assert.match(src,/read:\(\)=>listCampaignRollEvents\(campaignId,100\)/);
 assert.match(src,/onAuthStateChange/);
 assert.match(src,/subscription\.unsubscribe\(\)/);
 assert.match(src,/clearInterval\(timer\)/);
 assert.match(src,/\.order\("created_at", \{ ascending: false \}\)/);
});
test("both consumers replace history rather than append untrusted event records",()=>{
 for(const file of ["RollHistoryDrawer.tsx","RollComposerFab.tsx"]){
  const src=readFileSync(new URL("../src/components/roll/"+file,import.meta.url),"utf8");
  assert.match(src,/subscribeToCampaignRollEvents/);
  assert.doesNotMatch(src,/\[\.\.\.current, item\]/);
  assert.match(src,/rows =>/);
 }
});

// Exercise the real subscription adapter against a controlled SDK boundary.
import {runInNewContext} from "node:vm";
import ts from "typescript";
const adapterSource=readFileSync(new URL("../src/lib/supabase/rolls.ts",import.meta.url),"utf8");
function adapterFixture(){
 const authListeners=new Set(),channels=[],removed=[],timers=new Map(),intervals=new Map(),rows=[],errors=[];
 let nextTimer=0,readCount=0,readResult=[],readError=null;
 const client={
   auth:{onAuthStateChange(cb){authListeners.add(cb);return {data:{subscription:{unsubscribe(){authListeners.delete(cb)}}}}}},
   channel(topic,options){
     const c={topic,options,callback:null,status:null,on(_kind,_filter,cb){this.callback=cb;return this},subscribe(cb){this.status=cb;return this}};
     channels.push(c);return c;
   },
   async removeChannel(c){removed.push(c);return "ok"},
   from(table){assert.equal(table,"roll_events");const builder={select(){return this},eq(){return this},order(){return this},async limit(){readCount++;return {data:readResult,error:readError}}};return builder}
 };
 const exports={};
 const compiled=ts.transpileModule(adapterSource,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 runInNewContext(compiled,{exports,require(name){if(name==="./client")return {supabase:client};if(name==="./roll-snapshot-reconciler.ts")return {createRollSnapshotReconciler};throw Error(name)},
   setTimeout(fn){const id=++nextTimer;timers.set(id,fn);return id},clearTimeout(id){timers.delete(id)},
   setInterval(fn){const id=++nextTimer;intervals.set(id,fn);return id},clearInterval(id){intervals.delete(id)}});
 const emit=user=>{for(const cb of authListeners)cb("SIGNED_IN",user?{user:{id:user}}:null)};
 const flush=async()=>{for(const [id,fn] of [...timers]){timers.delete(id);fn()}for(let i=0;i<12;i++)await Promise.resolve()};
 const subscribe=()=>exports.subscribeToCampaignRollEvents("campaign",x=>rows.push(x),e=>errors.push(e));
 return {authListeners,channels,removed,timers,intervals,rows,errors,emit,flush,subscribe,reads:()=>readCount,setResult:r=>{readResult=r},setError:e=>{readError=e}};
}
test("multiple consumers share one private channel and dispose it only after last consumer",async()=>{
 const f=adapterFixture(),a=f.subscribe(),b=f.subscribe();f.emit("user");await f.flush();
 assert.equal(f.channels.length,1);assert.equal(f.channels[0].topic,"cm-roll:v1:campaign:user");assert.equal(f.channels[0].options.config.private,true);
 a();await f.flush();assert.equal(f.removed.length,0);b();await f.flush();assert.equal(f.removed.length,1);
 assert.equal(f.authListeners.size,0);assert.equal(f.intervals.size,0);
});
test("notification and reconnect retrieve current rows, never use payload",async()=>{
 const f=adapterFixture(),stop=f.subscribe();f.emit("user");await f.flush();const initial=f.reads();
 f.channels[0].callback({payload:{id:"forged"}});await f.flush();assert.equal(f.reads(),initial+1);
 f.channels[0].status("SUBSCRIBED");await f.flush();assert.equal(f.reads(),initial+2);
 for(const fn of f.intervals.values())fn();await f.flush();assert.equal(f.reads(),initial+3);stop();
});
test("identity change clears old snapshot and removes previous topic",async()=>{
 const f=adapterFixture(),stop=f.subscribe();f.emit("a");await f.flush();
 f.emit("b");await f.flush();assert.equal(f.channels.length,2);assert.equal(f.channels[1].topic,"cm-roll:v1:campaign:b");assert.equal(f.removed.length,1);
 const before=f.reads();f.channels[0].callback({payload:{}});await f.flush();assert.equal(f.reads(),before);
 f.emit(null);await f.flush();assert.equal(f.removed.length,2);assert.equal(f.rows.at(-1).length,0);stop();
});
test("rapid reentry waits for old channel removal",async()=>{
 const f=adapterFixture(),a=f.subscribe();f.emit("user");await f.flush();a();
 const b=f.subscribe();f.emit("user");await f.flush();assert.equal(f.channels.length,2);assert.equal(f.removed.length,1);b();await f.flush();assert.equal(f.removed.length,2);
});
