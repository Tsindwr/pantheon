import {parseSettlementRequest,settleAbilityFromIntent} from "./ability-settlement.ts";
import type {SettlementService} from "./ability-settlement.ts";
const MAX_BYTES=4096;
const headers={"content-type":"application/json","cache-control":"no-store","access-control-allow-origin":"*","access-control-allow-headers":"authorization, apikey, content-type, x-client-info","access-control-allow-methods":"POST, OPTIONS"};
const json=(status:number,code:string,receipt?:unknown)=>new Response(JSON.stringify(receipt===undefined?{ok:false,code}:{ok:true,receipt}),{status,headers});
async function readIntent(request:Request):Promise<unknown>{
 const length=request.headers.get("content-length");
 if(length!==null&&(!/^\d+$/.test(length)||Number(length)>MAX_BYTES))throw new RangeError("request too large");
 if(!request.body)throw new SyntaxError("missing body");
 const reader=request.body.getReader();let size=0;const chunks:Uint8Array[]=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BYTES){await reader.cancel();throw new RangeError("request too large")}chunks.push(value)}}finally{reader.releaseLock()}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
 return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
}
export function createSettlementHandler(service:SettlementService){
 return async(request:Request):Promise<Response>=>{
  if(request.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(request.method!=="POST")return json(405,"METHOD_NOT_ALLOWED");
  const token=/^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization")??"")?.[1];
  if(!token||token.length>8192||token.split(".").length!==3)return json(401,"AUTH_REQUIRED");
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type")??""))return json(415,"JSON_REQUIRED");
  let intent;
  try{intent=parseSettlementRequest(await readIntent(request))}catch(e){return e instanceof RangeError?json(413,"REQUEST_TOO_LARGE"):json(400,"INVALID_REQUEST")}
  try{return json(200,"OK",await settleAbilityFromIntent(service,token,intent))}
  catch(e){
   const code=typeof e==="object"&&e!==null&&"code" in e?e.code:null;
   const message=e instanceof Error?e.message:"";
   if(message==="Authenticated user required.")return json(401,"AUTH_REQUIRED");
   if(code==="42501")return json(403,"SETTLEMENT_FORBIDDEN");
   if(code==="P0001"||code==="23505"||code==="40001"||code==="40P01")return json(409,"SETTLEMENT_CONFLICT");
   if(code==="22023"||code==="22003"||message.startsWith("Ability purchase is not eligible:")||message==="Progression catalog or character requires review.")return json(422,"SETTLEMENT_NOT_ELIGIBLE");
   return json(503,"SETTLEMENT_UNAVAILABLE");
  }
 };
}
