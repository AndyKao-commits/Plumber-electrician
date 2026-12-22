import {canonicalHttpsOrigin,canonicalRuntimeReady,workspaceRuntime} from './workspace-runtime.ts'
function check(value:unknown,message:string){if(!value)throw Error(message)}
Deno.test('contract is explicit, exact and never inferred from missing DB state',async()=>{
 for(const v of [undefined,'','legacy'])check(workspaceRuntime(v)==='legacy','default legacy changed')
 check(workspaceRuntime('canonical-v1')==='canonical','missing explicit contract')
 for(const v of ['true','canonical',' canonical-v1','CANONICAL-V1'])check(workspaceRuntime(v)==='blocked','unknown contract accepted')
 check(await canonicalRuntimeReady(async()=>({data:'canonical-v1',error:null})),'ready marker rejected')
 for(const data of [null,true,'legacy','canonical-v2',{version:'canonical-v1'}])
  check(!await canonicalRuntimeReady(async()=>({data,error:null})),'wrong marker accepted')
 check(!await canonicalRuntimeReady(async()=>({data:'canonical-v1',error:{message:'failed'}})),'failed query accepted')
 check(!await canonicalRuntimeReady(async()=>{throw Error('transport')}),'transport error accepted')
 check(canonicalHttpsOrigin('https://site.invalid')==='https://site.invalid','exact origin rejected')
 for(const v of [undefined,'http://site.invalid','https://site.invalid/','https://site.invalid/path','https://a@site.invalid','https://site.invalid?x=1'])
  check(canonicalHttpsOrigin(v)===null,'invalid origin accepted')
})
