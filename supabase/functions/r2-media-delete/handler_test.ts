import {handleR2MediaDelete} from './handler.ts'
const path='a0000000-0000-4000-8000-000000000001/b0000000-0000-4000-8000-000000000001/r2/c0000000-0000-4000-8000-000000000001'
function assert(v:unknown){if(!v)throw Error('assertion failed')}
function req(p:unknown,token='Bearer valid'){return new Request('https://test.invalid',{method:'POST',headers:{authorization:token},body:JSON.stringify({path:p})})}
Deno.test('only authorized exact R2 path reaches deletion',async()=>{
 let removes=0
 const deps={authenticate:async (token:string)=>token==='valid'?{remove:async(p:string)=>{removes++;return p}}:null}
 assert((await handleR2MediaDelete(req(path,''),deps)).status===401)
 assert((await handleR2MediaDelete(req(path,'Bearer invalid'),deps)).status===401)
 assert((await handleR2MediaDelete(req(path+'/extra'),deps)).status===400)
 assert((await handleR2MediaDelete(req('x'.repeat(1025)),deps)).status===400)
 assert(removes===0)
 const r=await handleR2MediaDelete(req(path),deps);assert(r.status===200&&(await r.json()).deleted===true)
})
Deno.test('uncertain delete fails closed',async()=>{const r=await handleR2MediaDelete(req(path),{authenticate:async()=>({remove:async()=>{throw Error('private failure')}})});assert(r.status===503&&!(await r.text()).includes('private failure'))})
