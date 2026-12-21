// CI only: actual Chromium plus the installed web SDK, private local GoTrue,
// PostgREST and the candidate schema. No real account or production data.
import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.49.1'
import {createCanonicalSwitchHandler} from './canonical-http.ts'
function check(v:unknown,label:string):asserts v{if(!v)throw Error(label)}
const url=Deno.env.get('AUTH_CI_URL')??'',anon=Deno.env.get('AUTH_CI_ANON')??'',serviceKey=Deno.env.get('AUTH_CI_SERVICE')??''
const dist=Deno.env.get('CANONICAL_BROWSER_DIST')??'',temp=Deno.env.get('RUNNER_TEMP')??''
check(Deno.env.get('GITHUB_ACTIONS')==='true'&&url==='http://127.0.0.1:54321'&&anon&&serviceKey&&dist===temp+'/canonical-browser-dist','disposable browser only')
const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}}
const admin=createClient(url,serviceKey,options)
const origin='http://127.0.0.1:18081'
Deno.test('Chromium actual multi-tab and mobile viewport candidate handoff',async()=>{
 const A=crypto.randomUUID(),B=crypto.randomUUID(),password='CI-'+crypto.randomUUID()+'!'
 const orgs=await admin.from('organizations').insert([{id:A,name:'Browser A'},{id:B,name:'Browser B'}])
 check(!orgs.error,'browser org fixture')
 async function account(org:string){
  const email='browser-'+crypto.randomUUID()+'@example.invalid'
  const created=await admin.auth.admin.createUser({email,password,email_confirm:true})
  check(!created.error&&created.data.user,'browser create account')
  const id=created.data.user.id
  const p=await admin.from('profiles').insert({id,organization_id:org,name:'Browser CI',role:'boss',access_template:'owner',account_status:'active',must_change_password:false})
  check(!p.error,'browser profile fixture')
  const c=createClient(url,anon,options)
  const s=await c.auth.signInWithPassword({email,password})
  check(!s.error&&s.data.session,'browser account login')
  return {email,id,c,session:s.data.session}
 }
 const a=await account(A),b=await account(B)
 const invite=await b.c.rpc('workspace_create_invite',{p_role:'member'})
 check(!invite.error&&invite.data?.code,'browser invite')
 const jwt=a.session.access_token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')
 const sid=JSON.parse(atob(jwt.padEnd(Math.ceil(jwt.length/4)*4,'='))).session_id
 const joined=await admin.rpc('candidate_provision_workspace',{p_account:a.id,p_session:sid,p_invite:invite.data.code,p_name:null})
 check(!joined.error&&joined.data?.profile_id,'browser candidate join')
 const sites=await admin.from('sites').insert([{id:crypto.randomUUID(),organization_id:A,name:'Browser A site'},{id:crypto.randomUUID(),organization_id:B,name:'Browser B site'}])
 check(!sites.error,'browser site fixture')
 const before=await admin.auth.admin.listUsers()
 check(!before.error,'browser account count before')
 const handler=createCanonicalSwitchHandler({url,anonKey:anon,serviceKey,allowedOrigin:origin})
 const server=Deno.serve({hostname:'127.0.0.1',port:18081,onListen:()=>{}},async(req)=>{
  const pathname=new URL(req.url).pathname
  if(pathname==='/switch')return handler(req)
  if(req.method!=='GET')return new Response(null,{status:405})
  if(pathname==='/config')return Response.json({url,anon},{headers:{'Cache-Control':'no-store'}})
  const name=pathname==='/'?'index.html':pathname.slice(1)
  if(name!=='index.html'&&!/^assets\/[a-zA-Z0-9._-]+\.js$/.test(name))return new Response(null,{status:404})
  try{return new Response(await Deno.readFile(dist+'/'+name),{headers:{'Content-Type':name.endsWith('.js')?'text/javascript':'text/html','Cache-Control':'no-store'}})}catch{return new Response(null,{status:404})}
 })
 try{
  const chrome=Deno.env.get('CANONICAL_CHROME_PATH'),pathEnv=Deno.env.get('PATH'),home=Deno.env.get('HOME')
  check(chrome&&pathEnv&&home,'browser executable configuration')
  // Do not inherit even the isolated service-role key into the browser process.
  const child=new Deno.Command('node',{args:['supabase/tests/canonical-browser/run-cdp.mjs'],clearEnv:true,env:{GITHUB_ACTIONS:'true',CANONICAL_CHROME_PATH:chrome,PATH:pathEnv,HOME:home},stdin:'piped',stdout:'piped',stderr:'piped'}).spawn()
  const writer=child.stdin.getWriter()
  await writer.write(new TextEncoder().encode(JSON.stringify({email:a.email,password,account:a.id,A,B,profile:joined.data.profile_id})))
  await writer.close()
  const output=await child.output()
  // Only fixed diagnostic messages; never print browser JS or Auth payloads.
  if(!output.success)throw Error('Chromium fixture failed: '+new TextDecoder().decode(output.stderr).split('\n').find(s=>s.startsWith('Error:'))?.slice(0,150))
  check(new TextDecoder().decode(output.stdout).includes('Chromium: independent tabs'),'Chromium proof missing')
  console.log('Chromium independently verified browser handoff, reload, mobile viewport and logout')
  const after=await admin.auth.admin.listUsers()
  check(!after.error&&after.data.users.length===before.data.users.length,'browser created extra Auth account')
 }finally{await server.shutdown()}
})
