import {createClient} from "npm:@supabase/supabase-js@2.105.4";
import {createSettlementHandler} from "./rules.mjs";
Deno.serve(async(request:Request)=>{
 const url=Deno.env.get("SUPABASE_URL");
 const key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!url||!key)return new Response(JSON.stringify({ok:false,code:"SETTLEMENT_UNAVAILABLE"}),{status:503,headers:{"content-type":"application/json","cache-control":"no-store"}});
 const admin=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
 return createSettlementHandler({
  async verifyUser(token:string){
   const {data,error}=await admin.auth.getUser(token);
   return error||!data.user||data.user.is_anonymous?null:data.user.id;
  },
  async invoke(params:Record<string,unknown>){
   const {data,error}=await admin.rpc("settle_character_ability",params);
   if(error)throw error;
   return data;
  }
 })(request);
});
