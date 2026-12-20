// Only authenticated, database-authorized locators can be signed. No service
// role is used for lookup, and the caller cannot supply an R2 physical key.
const headers={
 'Content-Type':'application/json','Cache-Control':'no-store',
 'Access-Control-Allow-Origin':'*',
 'Access-Control-Allow-Headers':'authorization,x-client-info,apikey,content-type',
 'Access-Control-Allow-Methods':'POST, OPTIONS',
}
const json=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers})
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const EXPIRES=300
const MAX_PATHS=25
const MAX_BODY=32768
function validPath(path:unknown):path is string{
 if(typeof path!=='string'||new TextEncoder().encode(path).length>1024)return false
 const p=path.split('/')
 return p.length>=3&&uuid.test(p[0])&&uuid.test(p[1])&&p.every(x=>x&&x!=='.'&&x!=='..'&&!/[\\\u0000-\u001f\u007f]/.test(x))
}
function validateLocator(value:unknown,path:string):string{
 if(!value||typeof value!=='object')throw Error('invalid locator')
 const x=value as Record<string,unknown>
 if(x.path!==path||!validPath(x.object_key))throw Error('invalid locator')
 const p=path.split('/'),k=x.object_key.split('/')
 if(k[0]!==p[0]||k[1]!==p[1])throw Error('mismatched locator')
 if(k[2]==='r2'&&k.length===4&&uuid.test(k[3])&&x.object_key===path)return x.object_key
 if(p[2]!=='r2'&&k[2]==='legacy'&&k.length===5&&uuid.test(k[3])&&/^[0-9a-f]{64}$/.test(k[4]))return x.object_key
 throw Error('invalid locator')
}
async function parseBody(req:Request):Promise<unknown>{
 if(!req.body)throw Error('missing body')
 const reader=req.body.getReader(), bytes=new Uint8Array(MAX_BODY)
 let offset=0
 try{
  while(true){
   const {done,value}=await reader.read()
   if(done)break
   if(offset+value.byteLength>MAX_BODY)throw Error('body too large')
   bytes.set(value,offset);offset+=value.byteLength
  }
 }finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
 return JSON.parse(new TextDecoder().decode(bytes.subarray(0,offset)))
}
type Caller={locate(path:string):Promise<unknown>}
type Deps={
 authenticate(token:string):Promise<Caller|null>
 sign(key:string,seconds:number):Promise<string>
 read?(key:string):Promise<Response>
}
export async function handleR2MediaRead(req:Request,deps:Deps):Promise<Response>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers})
 if(req.method!=='POST')return json(405,{error:'method not allowed'})
 const auth=req.headers.get('Authorization')??''
 if(!auth.startsWith('Bearer ')||auth.length<=7||auth.length>8192)return json(401,{error:'尚未登入'})
 try{
  const caller=await deps.authenticate(auth.slice(7))
  if(!caller)return json(401,{error:'登入已失效'})
  let body:unknown
  try{body=await parseBody(req)}catch{return json(400,{error:'無效的檔案請求'})}
  const paths=body&&typeof body==='object'?(body as Record<string,unknown>).paths:undefined
  if(!Array.isArray(paths)||paths.length<1||paths.length>MAX_PATHS||!paths.every(validPath)||new Set(paths).size!==paths.length)
    return json(400,{error:'無效的檔案請求'})
  const action=(body as Record<string,unknown>).action
  if(action!==undefined&&(action!=='download'||paths.length!==1||!deps.read))return json(400,{error:'無效的下載請求'})
  const allowed:{path:string;key:string}[]=[]
  for(const path of paths){
   const locator=await caller.locate(path)
   if(locator===null)continue // indistinguishable missing/legacy/unauthorized
   allowed.push({path,key:validateLocator(locator,path)})
  }
  if(action==='download'){
   if(allowed.length!==1)return json(404,{error:'無法取得檔案'})
   const response=await deps.read!(allowed[0].key)
   const size=Number(response.headers.get('content-length'))
   if(!response.ok||!response.body||!Number.isInteger(size)||size<1||size>15*1024*1024)return json(503,{error:'無法取得檔案'})
   return new Response(response.body,{headers:{...headers,'Content-Type':'application/octet-stream','Content-Length':String(size)}})
  }
  const files=[]
  for(const {path,key} of allowed)files.push({path,signedUrl:await deps.sign(key,EXPIRES)})
  return json(200,{files,expiresIn:EXPIRES})
 }catch{return json(503,{error:'無法確認檔案讀取權限'})}
}
