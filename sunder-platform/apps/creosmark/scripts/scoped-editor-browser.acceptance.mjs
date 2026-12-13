// B01H: real browser routes for enrolled characters in disposable local Auth/REST only.
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createRequire} from "node:module";
import {spawnSync} from "node:child_process";
import {createServer} from "node:http";
import {existsSync,readFileSync,writeFileSync,mkdtempSync,rmSync} from "node:fs";
import {join,resolve,extname,sep} from "node:path";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";
const app=fileURLToPath(new URL("../",import.meta.url)),db="supabase_db_cmsecb05rt",api="http://127.0.0.1:55521";
assert.equal(process.env.CM_SEC_RT_URL,api);
const {chromium}=createRequire(import.meta.url)(process.env.CM_SEC_BROWSER_PLAYWRIGHT);
const {createClient}=createRequire(new URL("../package.json",import.meta.url))("@supabase/supabase-js");
function docker(args){const r=spawnSync("docker",args,{encoding:"utf8",timeout:30000,windowsHide:true});assert.equal(r.status,0,"Fixture Docker failed");return r.stdout.trim()}
assert.match(docker(["port",db,"5432/tcp"]),/:55522\b/);assert.match(docker(["port","supabase_kong_cmsecb05rt","8000/tcp"]),/:55521\b/);
const sql=s=>docker(["exec",db,"psql","-X","-U","postgres","-d","postgres","-v","ON_ERROR_STOP=1","-Atc",s]);
const q=x=>"'"+String(x).replaceAll("'","''")+"'";
const client=key=>createClient(api,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
const admin=client(process.env.CM_SEC_RT_SERVICE),run=randomUUID();
const route=join(app,"src/pages/cm-exp-h-fixture.astro"),component=join(app,"src/components/characters/CmExpHFixture.tsx");
assert.ok(!existsSync(route)&&!existsSync(component),"Fixture source occupied");
const output=mkdtempSync(join(tmpdir(),"cm-exp-h-browser-"));
let browser,server,ownsRoute=false,ownsComponent=false;
const contexts=[],actors={};
const ok=(r,label)=>{assert.equal(r.error,null,label);return r.data};
try{
 for(const name of ["owner","gm","player"]){
  const email=name+"-"+run+"@example.invalid",password=randomUUID()+"Aa1!";
  const user=ok(await admin.auth.admin.createUser({email,password,email_confirm:true}),"Fixture user").user;
  actors[name]={id:user.id,email,password};
 }
 const a=actors.owner,g=actors.gm,p=actors.player,campaign=randomUUID(),id=randomUUID(),goal=randomUUID();
 const sheet={header:{name:"Protected fixture",playerName:"Player",level:1},experience:{beats:0,strings:2,milestones:0,zeniths:0},abilityIds:[],goals:[{id:goal,title:"Original Goal",tier:"minor",reward:"string"}]};
 sql("INSERT INTO public.campaigns(id,owner_id,name) VALUES ("+q(campaign)+","+q(g.id)+",'Editor browser fixture');"+
 "INSERT INTO public.campaign_members(campaign_id,user_id,role) VALUES "+[[campaign,a.id,"player"],[campaign,g.id,"gm"],[campaign,p.id,"player"]].map(x=>"("+x.map(q).join(",")+")").join(",")+";"+
 "INSERT INTO public.character_sheets(id,owner_id,created_by_user_id,name,player_name,archetype,sheet_json,ability_ids) VALUES ("+[q(id),q(a.id),q(a.id),q("Protected fixture"),q("Player"),q("[]"),q(JSON.stringify(sheet)),"'{}'::uuid[]"].join(",")+");"+
 "INSERT INTO public.campaign_character_sheets(campaign_id,character_sheet_id) VALUES ("+q(campaign)+","+q(id)+");"+
 "SELECT progression_private.enroll(id,custody_revision,sheet_json,ability_ids) FROM public.character_sheets WHERE id="+q(id));
 writeFileSync(component,`import React,{useState} from "react";
import {supabase} from "../../lib/supabase/client.ts";
export default function CmExpHFixture(){const [email,setEmail]=useState(""),[password,setPassword]=useState(""),[ready,setReady]=useState(false);return ready?<p>Fixture ready</p>:<form onSubmit={async e=>{e.preventDefault();const r=await supabase.auth.signInWithPassword({email,password});if(!r.error)setReady(true)}}><label>Email<input value={email} onChange={e=>setEmail(e.target.value)}/></label><label>Password<input type="password" value={password} onChange={e=>setPassword(e.target.value)}/></label><button type="submit">Fixture sign in</button></form>}`);ownsComponent=true;
 writeFileSync(route,`---
import Fixture from "../components/characters/CmExpHFixture.tsx";
---
<html lang="en"><head><title>Editor fixture</title></head><body><Fixture client:load /></body></html>`);ownsRoute=true;
 const built=spawnSync("pnpm.cmd",["exec","astro","build","--outDir",output],{cwd:app,shell:true,encoding:"utf8",windowsHide:true,timeout:180000,env:{...process.env,CI:"true",ASTRO_TELEMETRY_DISABLED:"1",PUBLIC_SUPABASE_URL:api,PUBLIC_SUPABASE_PUBLISHABLE_KEY:process.env.CM_SEC_RT_ANON}});
 assert.equal(built.status,0,"Fixture build failed");
 const mime={".html":"text/html",".js":"text/javascript",".css":"text/css",".svg":"image/svg+xml",".woff2":"font/woff2"};
 server=createServer((req,res)=>{let path=resolve(output,"."+decodeURIComponent(new URL(req.url,"http://127.0.0.1").pathname));if(path!==output&&!path.startsWith(output+sep)){res.writeHead(403).end();return}if(!extname(path))path=join(path,"index.html");try{res.setHeader("Content-Type",mime[extname(path)]||"application/octet-stream");res.end(readFileSync(path))}catch{res.writeHead(404).end()}});
 await new Promise(r=>server.listen(0,"127.0.0.1",r));
 const base="http://127.0.0.1:"+server.address().port;
 browser=await chromium.launch({headless:true});
 const exceptions=[],genericWrites=[];
 async function pageFor(actor){
  const ctx=await browser.newContext({viewport:{width:1280,height:900}});contexts.push(ctx);
  await ctx.route("**/*",r=>[base,api].includes(new URL(r.request().url()).origin)?r.continue():r.abort());
  const page=await ctx.newPage();page.on("pageerror",e=>exceptions.push(e.name));
  page.on("request",r=>{if(r.method()==="PATCH"&&new URL(r.url()).pathname==="/rest/v1/character_sheets")genericWrites.push(r.method())});
  await page.goto(base+"/cm-exp-h-fixture/");
  await page.getByLabel("Email",{exact:true}).fill(actor.email);await page.getByLabel("Password",{exact:true}).fill(actor.password);
  await page.getByRole("button",{name:"Fixture sign in"}).click();await page.getByText("Fixture ready",{exact:true}).waitFor({state:"visible",timeout:30000});
  return page;
 }
 const author=await pageFor(a),gm=await pageFor(g),player=await pageFor(p);
 const view=base+"/character/view/?id="+id,edit=base+"/character/edit/?id="+id;
 await Promise.all([author.goto(edit),gm.goto(edit),player.goto(view)]);
 await author.getByRole("button",{name:"Save profile"}).waitFor({state:"visible",timeout:30000});
 await gm.getByRole("button",{name:"Save profile"}).waitFor({state:"visible",timeout:30000});
 await player.getByText("Read only: current character management authority is required to edit.",{exact:true}).waitFor({state:"visible",timeout:30000});
 assert.equal(await player.getByRole("button",{name:"Save profile"}).count(),0);
 await author.getByLabel("Character name",{exact:true}).fill("Owner saved");
 await author.getByRole("button",{name:"Save profile"}).click();await author.getByText(/Saved. Refresh to load/).waitFor({state:"visible",timeout:20000});
 assert.equal(sql("SELECT name||'|'||progression_revision||'|'||experience_beats FROM public.character_sheets WHERE id="+q(id)),"Owner saved|1|20");
 await gm.getByLabel("Character name",{exact:true}).fill("Stale GM");
 await gm.getByRole("button",{name:"Save profile"}).click();await gm.getByRole("button",{name:"Retry same request"}).waitFor({state:"visible",timeout:20000});
 await gm.getByRole("button",{name:"Retry same request"}).click();await gm.getByText(/Save could not be confirmed/).waitFor({state:"visible",timeout:20000});
 assert.equal(sql("SELECT name||'|'||progression_revision FROM public.character_sheets WHERE id="+q(id)),"Owner saved|1");
 await author.getByRole("button",{name:"Refresh character"}).click();
 await author.getByRole("heading",{name:"Owner saved"}).waitFor({state:"visible",timeout:30000});
 await author.getByRole("combobox",{name:"Goal",exact:true}).selectOption(goal);
 await author.getByLabel("Title",{exact:true}).fill("Revised Goal");
 await author.getByRole("button",{name:"Save Goal text"}).click();await author.getByText(/Saved. Refresh to load/).waitFor({state:"visible",timeout:20000});
 assert.equal(sql("SELECT sheet_json->'goals'->0->>'title' FROM public.character_sheets WHERE id="+q(id)),"Revised Goal");
 assert.equal(sql("SELECT version FROM progression_private.goal_versions WHERE character_id="+q(id)+" AND goal_id="+q(goal)),"2");
 await author.goto(view);await author.getByText(/Authoritative progression editor/).waitFor({state:"visible",timeout:30000});
 await author.getByText("Revised Goal (minor)",{exact:true}).waitFor({state:"visible"});
 assert.deepEqual(genericWrites,[],"No legacy whole-sheet writes");assert.deepEqual(exceptions,[],"Browser runtime errors");
 console.log("CM_EXP_SCOPED_EDITOR_BROWSER_QUALIFIED");
}finally{
 await Promise.allSettled(contexts.map(c=>c.close()));await browser?.close();if(server)await new Promise(r=>server.close(r));
 if(ownsRoute)rmSync(route,{force:true});if(ownsComponent)rmSync(component,{force:true});rmSync(output,{recursive:true,force:true});
}
