import {isLogicalMediaPath} from '../_shared/r2_delete.ts'
const headers={'Content-Type':'application/json','Cache-Control':'no-store','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,x-client-info,apikey,content-type','Access-Control-Allow-Methods':'POST, OPTIONS'}
const json=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers})
type Deps={authenticate(token:string):Promise<{remove(path:string):Promise<string>}|null>}
export async function handleR2MediaDelete(req:Request,deps:Deps){
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers})
 if(req.method!=='POST')return json(405,{error:'method not allowed'})
 const token=req.headers.get('authorization')??''
 if(!token.startsWith('Bearer ')||token.length<=7||token.length>8192)return json(401,{error:'尚未登入'})
 try{
  const caller=await deps.authenticate(token.slice(7))
  if(!caller)return json(401,{error:'登入已失效'})
  let path:unknown
  try{
   if(!req.body)throw Error('body missing')
   const reader=req.body.getReader(),buf=new Uint8Array(1024);let size=0
   try{while(true){const {done,value}=await reader.read();if(done)break;if(size+value.length>buf.length)throw Error('body too large');buf.set(value,size);size+=value.length}}
   finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
   path=JSON.parse(new TextDecoder().decode(buf.subarray(0,size))).path
  }catch{return json(400,{error:'無效的檔案請求'})}
  if(!isLogicalMediaPath(path))return json(400,{error:'無效的檔案請求'})
  const removed=await caller.remove(path)
  if(removed!==path)throw Error('delete mismatch')
  return json(200,{path:removed,deleted:true})
 }catch{return json(503,{error:'附件刪除未確認，請人工確認後再操作'})}
}
