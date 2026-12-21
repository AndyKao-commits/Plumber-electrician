import {createClient} from '@supabase/supabase-js'
import {adoptCandidateWorkspace,readCandidateWorkspace} from '../../../src/lib/candidateWorkspaceSession.ts'
import {beginOnlineOperation} from '../../../src/lib/onlineOperation.ts'
const key='ci.active.workspace'
const cfg=await fetch('/config',{cache:'no-store'}).then(r=>r.json())
if(cfg.url!=='http://127.0.0.1:54321'||location.origin!=='http://127.0.0.1:18081')throw Error('isolated browser only')
function make(k:string){return createClient(cfg.url,cfg.anon,{auth:{storage:sessionStorage,storageKey:k,persistSession:true,autoRefreshToken:false,detectSessionInUrl:false}})}
let active=sessionStorage.getItem(key)
if(!active){active='ci.tab.'+crypto.randomUUID();sessionStorage.setItem(key,active)}
let client=make(active)
const api={
 async login(email:string,password:string){const r=await client.auth.signInWithPassword({email,password});if(r.error||!r.data.session)throw Error('fixture login');return api.scope()},
 async scope(){return readCandidateWorkspace(client)},
 async sites(){const r=await client.from('sites').select('id,organization_id');if(r.error)throw Error('fixture sites');return r.data},
 async switch(organizationId:string,password:string){
  const guard=beginOnlineOperation()
  const freshKey='ci.tab.'+crypto.randomUUID()
  let next:ReturnType<typeof make>|undefined
  try{
   const scope=await adoptCandidateWorkspace({source:client,organizationId,reauth:{password},assertConnected:guard.assertConnected,
    async request(token,body){const r=await fetch('/switch',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});if(!r.ok)throw Error('fixture switch');return r.json()},
    createNext:()=>next=make(freshKey),commit(){sessionStorage.setItem(key,freshKey)},discard(){sessionStorage.removeItem(freshKey)},
   })
   if(!next)throw Error('fixture next client')
   client=next
   return scope
  }finally{guard.dispose()}
 },
 async refresh(){const r=await client.auth.refreshSession();if(r.error||!r.data.session)throw Error('fixture refresh');return api.scope()},
 async logout(){const r=await client.auth.signOut({scope:'local'});if(r.error)throw Error('fixture logout');return true},
 localOnly(){return localStorage.length===0&&sessionStorage.getItem(key)!==null},
}
Object.assign(window,{ciBrowser:api,ciBoot:crypto.randomUUID()})
