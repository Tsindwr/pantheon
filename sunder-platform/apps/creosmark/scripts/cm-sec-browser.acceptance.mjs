// B06: real browser, real disposable Auth/REST/Realtime, synthetic users only.
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createRequire} from "node:module";
import {spawnSync} from "node:child_process";
import {createServer} from "node:http";
import {existsSync,readFileSync,writeFileSync,mkdtempSync,rmSync} from "node:fs";
import {join,resolve,extname,sep} from "node:path";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";
const app=fileURLToPath(new URL("../",import.meta.url));
const container="supabase_db_cmsecb05rt",api="http://127.0.0.1:55521";
assert.equal(process.env.CM_SEC_RT_URL,api);
const {chromium}=createRequire(import.meta.url)(process.env.CM_SEC_BROWSER_PLAYWRIGHT);
const {createClient}=createRequire(new URL("../package.json",import.meta.url))("@supabase/supabase-js");
function docker(args){const r=spawnSync("docker",args,{encoding:"utf8",timeout:30000,windowsHide:true});assert.equal(r.status,0,"Fixture Docker failed");return r.stdout.trim()}
assert.match(docker(["port",container,"5432/tcp"]),/:55522\b/);
assert.match(docker(["port","supabase_kong_cmsecb05rt","8000/tcp"]),/:55521\b/);
const sql=s=>docker(["exec",container,"psql","-X","-U","postgres","-d","postgres","-v","ON_ERROR_STOP=1","-Atc",s]);
const q=x=>"'"+String(x).replaceAll("'","''")+"'";
const client=key=>createClient(api,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
const admin=client(process.env.CM_SEC_RT_SERVICE);
function ok(r,label){assert.equal(r.error,null,label);return r.data}
const campaign=randomUUID(),authorSheet=randomUUID(),gmSheet=randomUUID(),run=randomUUID(),actors={};
const route=join(app,"src/pages/cm-sec-b06-fixture.astro"),component=join(app,"src/components/roll/CmSecB06Fixture.tsx");
assert.ok(!existsSync(route)&&!existsSync(component),"Fixture source occupied");
const output=mkdtempSync(join(tmpdir(),"cm-sec-b06-browser-"));
let browser,server,ownsRoute=false,ownsComponent=false;
const contexts=[];
try{
 for(const name of ["author","gm","player"]){
  const email=name+"-"+run+"@example.invalid",password=randomUUID()+"Aa1!";
  const user=ok(await admin.auth.admin.createUser({email,password,email_confirm:true}),"Fixture user").user;
  const c=client(process.env.CM_SEC_RT_ANON);
  ok(await c.auth.signInWithPassword({email,password}),"Fixture login");
  actors[name]={id:user.id,email,password,c};
 }
 const a=actors.author,g=actors.gm,p=actors.player;
 sql("INSERT INTO public.campaigns(id,owner_id,name) VALUES ("+q(campaign)+","+q(g.id)+",'B06 browser campaign');"+
 "INSERT INTO public.campaign_members(campaign_id,user_id,role) VALUES "+[[campaign,a.id,"player"],[campaign,g.id,"gm"],[campaign,p.id,"player"]].map(x=>"("+x.map(q).join(",")+")").join(",")+";"+
 "INSERT INTO public.character_sheets(id,owner_id,created_by_user_id,name,archetype,sheet_json) VALUES "+[[authorSheet,a.id,a.id,"B06 player character","[]","{}"],[gmSheet,g.id,g.id,"B06 GM character","[]","{}"]].map(x=>"("+x.map(q).join(",")+")").join(",")+";"+
 "INSERT INTO public.campaign_character_sheets(campaign_id,character_sheet_id) VALUES "+[[campaign,authorSheet],[campaign,gmSheet]].map(x=>"("+x.map(q).join(",")+")").join(",")+";");
 async function insert(mode,label){ok(await a.c.from("roll_events").insert({campaign_id:campaign,character_sheet_id:authorSheet,author_user_id:a.id,character_name:"B06 fixture",skill_test_label:label,visibility:mode,base_d20:10,final_success_level:"fixture",roll_json:{fixture:true}}),"Fixture roll")}
 await insert("self","B06 Self hidden");await insert("gm","B06 GM hidden");await insert("everyone","B06 Everyone visible");
 writeFileSync(component,`import React,{useEffect,useState} from "react";
import RollHistoryDrawer from "./RollHistoryDrawer.tsx";
import {supabase} from "../../lib/supabase/client.ts";
export default function CmSecB06Fixture(){
 const [open,setOpen]=useState(false),[email,setEmail]=useState(""),[password,setPassword]=useState(""),[ready,setReady]=useState(false);
 useEffect(()=>{void supabase.auth.getSession().then(r=>setReady(Boolean(r.data.session)))},[]);
 return <>{!ready?<form onSubmit={async e=>{e.preventDefault();const r=await supabase.auth.signInWithPassword({email,password});if(!r.error)setReady(true)}}><label>Email<input value={email} onChange={e=>setEmail(e.target.value)}/></label><label>Password<input type="password" value={password} onChange={e=>setPassword(e.target.value)}/></label><button type="submit">Fixture sign in</button></form>:<button onClick={()=>setOpen(true)}>Open history</button>}
 <RollHistoryDrawer open={open} onClose={()=>setOpen(false)} campaign={{id:"${campaign}",name:"B06 browser campaign"}}/></>;
}`);ownsComponent=true;
 writeFileSync(route,`---
import "../styles/sunder-theme.css";
import Fixture from "../components/roll/CmSecB06Fixture.tsx";
---
<html lang="en"><head><title>CM-SEC browser fixture</title></head><body><Fixture client:load /></body></html>`);ownsRoute=true;
 const build=spawnSync("pnpm.cmd",["exec","astro","build","--outDir",output],{cwd:app,shell:true,encoding:"utf8",windowsHide:true,timeout:180000,env:{...process.env,CI:"true",ASTRO_TELEMETRY_DISABLED:"1",PUBLIC_SUPABASE_URL:api,PUBLIC_SUPABASE_PUBLISHABLE_KEY:process.env.CM_SEC_RT_ANON}});
 assert.equal(build.status,0,"Isolated browser build failed");
 const mime={".html":"text/html",".js":"text/javascript",".css":"text/css",".svg":"image/svg+xml",".woff2":"font/woff2"};
 server=createServer((req,res)=>{
  let path=resolve(output,"."+decodeURIComponent(new URL(req.url,"http://127.0.0.1").pathname));
  if(path!==output&&!path.startsWith(output+sep)){res.writeHead(403).end();return}
  if(!extname(path))path=join(path,"index.html");
  try{res.setHeader("Content-Type",mime[extname(path)]||"application/octet-stream");res.end(readFileSync(path))}catch{res.writeHead(404).end()}
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));
 const base="http://127.0.0.1:"+server.address().port,history=base+"/cm-sec-b06-fixture/",roster=base+"/campaign/view/?id="+campaign;
 browser=await chromium.launch({headless:true});
 const exceptions=[];
 async function pageFor(actor){
  const ctx=await browser.newContext({viewport:{width:1280,height:900}});contexts.push(ctx);
  await ctx.route("**/*",r=>[base,api].includes(new URL(r.request().url()).origin)?r.continue():r.abort());
  const page=await ctx.newPage();page.on("pageerror",e=>exceptions.push(e.name));
  await page.goto(history);
  await page.getByLabel("Email",{exact:true}).fill(actor.email);
  await page.getByLabel("Password",{exact:true}).fill(actor.password);
  await page.getByRole("button",{name:"Fixture sign in"}).click();
  await page.getByRole("button",{name:"Open history"}).waitFor({state:"visible",timeout:30000});
  return page;
 }
 const author=await pageFor(a),gm=await pageFor(g),player=await pageFor(p);
 await Promise.all([author.goto(roster),gm.goto(roster),player.goto(roster)]);
 const ownButton=author.getByRole("button",{name:"Return B06 player character to campaign custody"});
 await ownButton.waitFor({state:"visible",timeout:30000});
 await gm.getByRole("heading",{name:"B06 player character"}).waitFor({state:"visible"});
 assert.equal(await gm.getByRole("button",{name:"Return B06 player character to campaign custody"}).count(),0);
 await ownButton.click();
 const dialog=author.getByRole("dialog",{name:"Return Character to Campaign Custody"});
 await dialog.waitFor({state:"visible"});await dialog.getByRole("button",{name:"Cancel",exact:true}).click();
 assert.equal(sql("SELECT owner_id FROM public.character_sheets WHERE id="+q(authorSheet)),a.id);
 console.log("PASS browser owner-only unclaim and cancel");
 await Promise.all([author.goto(history),gm.goto(history),player.goto(history)]);
 for(const page of [author,gm,player]){
  await page.getByRole("button",{name:"Open history"}).click();
  await page.getByText("B06 Everyone visible",{exact:true}).waitFor({state:"visible",timeout:30000});
 }
 await author.getByText("B06 Self hidden",{exact:true}).waitFor({state:"visible"});
 await author.getByText("B06 GM hidden",{exact:true}).waitFor({state:"visible"});
 await gm.getByText("B06 GM hidden",{exact:true}).waitFor({state:"visible"});
 assert.equal(await gm.getByText("B06 Self hidden",{exact:true}).count(),0);
 assert.equal(await player.getByText("B06 Self hidden",{exact:true}).count(),0);
 assert.equal(await player.getByText("B06 GM hidden",{exact:true}).count(),0);
 await insert("everyone","B06 live everyone");
 for(const page of [author,gm,player])await page.getByText("B06 live everyone",{exact:true}).waitFor({state:"visible",timeout:20000});
 await insert("self","B06 live self");
 await author.getByText("B06 live self",{exact:true}).waitFor({state:"visible",timeout:20000});
 assert.equal(await gm.getByText("B06 live self",{exact:true}).count(),0);
 assert.equal(await player.getByText("B06 live self",{exact:true}).count(),0);
 console.log("PASS browser history and live recipient privacy");
 ok(await g.c.rpc("remove_campaign_member",{p_campaign_id:campaign,p_user_id:p.id}),"Fixture departure");
 await player.getByText("B06 Everyone visible",{exact:true}).waitFor({state:"hidden",timeout:25000});
 assert.equal(await player.getByText("B06 live everyone",{exact:true}).count(),0);
 console.log("PASS browser departed member history cleared");
 await author.goto(roster);await ownButton.waitFor({state:"visible",timeout:30000});await ownButton.click();
 await dialog.getByRole("button",{name:"Relinquish Ownership"}).click();await dialog.waitFor({state:"hidden",timeout:20000});
 assert.equal(sql("SELECT coalesce(owner_id::text,'-')||'|'||custody_revision FROM public.character_sheets WHERE id="+q(authorSheet)),"-|1");
 await gm.goto(roster);
 const claim=gm.getByRole("button",{name:"Claim B06 player character"});await claim.waitFor({state:"visible",timeout:30000});await claim.click();
 const confirm=gm.getByRole("dialog",{name:"Claim Character"});await confirm.getByRole("button",{name:"Confirm",exact:true}).click();await confirm.waitFor({state:"hidden",timeout:20000});
 assert.equal(sql("SELECT owner_id::text||'|'||custody_revision||'|'||created_by_user_id::text FROM public.character_sheets WHERE id="+q(authorSheet)),g.id+"|2|"+a.id);
 console.log("PASS browser unclaim and subsequent claim preserve creator");
 assert.deepEqual(exceptions,[],"Browser runtime exceptions");
 console.log("CM_SEC_B06_BROWSER_QUALIFIED");
}finally{
 await Promise.allSettled(contexts.map(c=>c.close()));await browser?.close();
 if(server)await new Promise(r=>server.close(r));
 if(ownsRoute)rmSync(route,{force:true});if(ownsComponent)rmSync(component,{force:true});
 rmSync(output,{recursive:true,force:true});
}
