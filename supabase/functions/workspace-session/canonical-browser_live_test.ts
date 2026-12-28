// CI only: actual Chromium plus the installed web SDK, private local GoTrue,
// PostgREST and the candidate schema. No real account or production data.
import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.49.1'
import {totp} from './canonical-live-totp.ts'
import {createCanonicalSwitchHandler} from './canonical-http.ts'
import {handleCanonicalLineEvent} from '../line-webhook/canonical-routing.ts'
import {handleSerializedEvent} from '../line-webhook/webhook.ts'
function check(v:unknown,label:string):asserts v{if(!v)throw Error(label)}
const url=Deno.env.get('AUTH_CI_URL')??'',anon=Deno.env.get('AUTH_CI_ANON')??'',serviceKey=Deno.env.get('AUTH_CI_SERVICE')??''
const dist=Deno.env.get('CANONICAL_BROWSER_DIST')??'',temp=Deno.env.get('RUNNER_TEMP')??''
check(Deno.env.get('GITHUB_ACTIONS')==='true'&&url==='http://127.0.0.1:54321'&&anon&&serviceKey&&dist===temp+'/canonical-browser-dist','disposable browser only')
const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}}
const admin=createClient(url,serviceKey,options)
const origin='http://127.0.0.1:18081'
Deno.test('Chromium actual multi-tab repository and React candidate handoff',async()=>{
 const A=crypto.randomUUID(),B=crypto.randomUUID(),C=crypto.randomUUID(),D=crypto.randomUUID(),password='CI-'+crypto.randomUUID()+'!'
 const orgs=await admin.from('organizations').insert([{id:A,name:'Browser A'},{id:B,name:'Browser B'},{id:C,name:'Browser C'},{id:D,name:'Browser D'}])
 check(!orgs.error,'browser org fixture')
 async function account(org:string,pending=false){
  const email='browser-'+crypto.randomUUID()+'@example.invalid'
  const created=await admin.auth.admin.createUser({email,password,email_confirm:true})
  check(!created.error&&created.data.user,'browser create account')
  const id=created.data.user.id
  const p=await admin.from('profiles').insert({id,organization_id:org,name:'Browser CI',role:'boss',access_template:'owner',account_status:'active',must_change_password:pending})
  check(!p.error,'browser profile fixture: '+(p.error?.code??'unknown')+' '+(p.error?.message??'').slice(0,100))
  const c=createClient(url,anon,options)
  const s=await c.auth.signInWithPassword({email,password})
  check(!s.error&&s.data.session,'browser account login')
  return {email,id,c,session:s.data.session}
 }
 const a=await account(A),b=await account(B),pending=await account(C,true),pendingMfa=await account(D,true)
 const invite=await b.c.rpc('workspace_create_invite',{p_role:'member'})
 check(!invite.error&&invite.data?.code,'browser invite')
 const jwt=a.session.access_token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')
 const sid=JSON.parse(atob(jwt.padEnd(Math.ceil(jwt.length/4)*4,'='))).session_id
 const joined=await admin.rpc('candidate_provision_workspace',{p_account:a.id,p_session:sid,p_invite:invite.data.code,p_name:null})
 check(!joined.error&&joined.data?.profile_id,'browser candidate join')
 const sites=await admin.from('sites').insert([{id:crypto.randomUUID(),organization_id:A,name:'Browser A site'},{id:crypto.randomUUID(),organization_id:B,name:'Browser B site'},{id:crypto.randomUUID(),organization_id:C,name:'Browser C site'}])
 check(!sites.error,'browser site fixture')
 const before=await admin.auth.admin.listUsers()
 check(!before.error,'browser account count before')
 const handler=createCanonicalSwitchHandler({url,anonKey:anon,serviceKey,allowedOrigin:origin})
 // An isolated test-driver endpoint, not a browser or production API.
 // The independent Node CDP process passes only the DOM-read challenge;
 // its private driver token never reaches the browser.
 const lineDriver=crypto.randomUUID(),lineId='U'+crypto.randomUUID().replace(/-/g,'')
 let react=false
 const server=Deno.serve({hostname:'127.0.0.1',port:18081,onListen:()=>{}},async(req)=>{
  const pathname=new URL(req.url).pathname
  if(pathname==='/switch')return handler(req)
  if(pathname==='/ci-line-claim'){
   if(req.method!=='POST'||req.headers.get('X-CI-Line-Driver')!==lineDriver)return new Response(null,{status:403})
   const body=await req.json()
   if(typeof body.code!=='string'||!(/^[0-9a-f]{32}$/.test(body.code)))return new Response(null,{status:400})
   const reply=await handleSerializedEvent(admin,'CI-NOT-A-LINE-TOKEN',{type:'message',timestamp:Date.now()+2,source:{type:'user',userId:lineId},
    message:{type:'text',text:'綁定 '+body.code}},handleCanonicalLineEvent)
   const confirmation=JSON.stringify(reply).match(/[0-9a-f]{32}/)?.[0]
   if(!confirmation||confirmation===body.code)return new Response(null,{status:403})
   return Response.json({confirmation},{headers:{'Cache-Control':'no-store'}})
  }
  if(req.method!=='GET')return new Response(null,{status:405})
  if(pathname==='/config')return Response.json({url,anon},{headers:{'Cache-Control':'no-store'}})
  // Only explicit test routes and built assets; no arbitrary file reads.
  const page=pathname==='/'||pathname==='/login'||pathname==='/sites'||pathname==='/access'||pathname==='/manage-teams'||pathname==='/settings'||pathname==='/more'||pathname==='/change-password'||pathname==='/profile'
  const name=page?(react?'app.html':'index.html'):pathname.slice(1)
  const types:Record<string,string>={html:'text/html',js:'text/javascript',css:'text/css',png:'image/png',webp:'image/webp',svg:'image/svg+xml'}
  if(!page && !/^assets\/[a-zA-Z0-9._-]+\.(js|css|png|webp|svg)$/.test(name)&&name!=='app-icon-v2-192.png')return new Response(null,{status:404})
  try{return new Response(await Deno.readFile(dist+'/'+name),{headers:{'Content-Type':types[name.split('.').pop()??'']??'application/octet-stream','Cache-Control':'no-store'}})}catch{return new Response(null,{status:404})}
 })
 try{
  const chrome=Deno.env.get('CANONICAL_CHROME_PATH'),pathEnv=Deno.env.get('PATH'),home=Deno.env.get('HOME')
  check(chrome&&pathEnv&&home,'browser executable configuration')
  // Do not inherit even the isolated service-role key into the browser process.
  async function runBrowser(mode:'fixture'|'react',proof:string,secret?:string,newPassword?:string,fallback=false) {
   const child=new Deno.Command('node',{args:['supabase/tests/canonical-browser/run-cdp.mjs'],clearEnv:true,env:{GITHUB_ACTIONS:'true',CANONICAL_CHROME_PATH:chrome,PATH:pathEnv,HOME:home},stdin:'piped',stdout:'piped',stderr:'piped'}).spawn()
   const writer=child.stdin.getWriter()
   await writer.write(new TextEncoder().encode(JSON.stringify({mode,secret,newPassword,fallback,lineDriver,email:newPassword?pending.email:a.email,password,account:newPassword?pending.id:a.id,A,B,profile:joined.data.profile_id})))
   await writer.close()
   const output=await child.output()
   // Only fixed diagnostic messages; never print browser JS or Auth payloads.
   if(!output.success)throw Error('Chromium '+mode+' failed: '+new TextDecoder().decode(output.stderr).split('\n').find(s=>s.startsWith('Error:'))?.slice(0,150))
   check(new TextDecoder().decode(output.stdout).includes(proof),'Chromium '+mode+' proof missing')
   console.log(proof)
  }
  await runBrowser('fixture','Chromium: independent tabs')
  react=true
  await runBrowser('react','Chromium React: login, role-based pages, two team switch entry points, isolation and local logout passed')
  const browserBinding=await admin.from('profiles').select('line_user_id').eq('id',a.id).single()
  check(!browserBinding.error&&browserBinding.data.line_user_id===null,'browser LINE unlink not committed')
  const lineAudit=await admin.from('audit_logs').select('action,actor_id,organization_id').in('action',['line.bind','line.unbind']).in('actor_id',[a.id,joined.data.profile_id])
  check(!lineAudit.error&&lineAudit.data?.length===2&&lineAudit.data.some(r=>r.action==='line.bind'&&r.actor_id===joined.data.profile_id&&r.organization_id===B)&&
   lineAudit.data.some(r=>r.action==='line.unbind'&&r.actor_id===a.id&&r.organization_id===A),'browser LINE audit scope')
  console.log('Chromium React LINE: B binding, A shared status and unlink, B refresh denial of old binding passed')
  // Test the application gap using only disposable identities. The root
  // owner is disabled by fixture setup, not by a production owner action.
  async function disabledHome(fallbackSecret?:string){
   const disabled=await admin.from('profiles').update({account_status:'disabled'}).eq('id',a.id)
   check(!disabled.error,'disable fixture home')
   try {
    await runBrowser('react','Chromium React fallback: active second team only',fallbackSecret,undefined,true)
   } finally {
    const enabled=await admin.from('profiles').update({account_status:'active'}).eq('id',a.id)
    check(!enabled.error,'restore fixture home')
   }
  }
  await disabledHome()
  const enrollment=await a.c.auth.mfa.enroll({factorType:'totp',friendlyName:'CI Browser TOTP'})
  check(!enrollment.error&&enrollment.data?.totp?.secret,'browser synthetic factor enrollment')
  const secret=enrollment.data.totp.secret
  const verified=await a.c.auth.mfa.challengeAndVerify({factorId:enrollment.data.id,code:await totp(secret)})
  check(!verified.error&&verified.data?.access_token,'browser synthetic factor verification')
  await runBrowser('react','Chromium React MFA: password-only and incorrect OTP denied, AAL2 login and scoped switch passed',secret)
  await disabledHome(secret)
  const status=await pending.c.rpc('candidate_initial_password_status')
  check(!status.error&&status.data?.id===pending.id&&status.data.must_change_password===true,'pending setup scope')
  const deniedSites=await pending.c.from('sites').select('id')
  check(!deniedSites.error&&deniedSites.data?.length===0,'pending business read exposed')
  const bypass=await pending.c.rpc('mark_password_changed')
  check(!!bypass.error,'legacy direct unlock available')
  const finish=await pending.c.rpc('candidate_finish_initial_password',{p_account:pending.id})
  check(!!finish.error,'client direct unlock available')
  const premature=await admin.rpc('candidate_finish_initial_password',{p_account:pending.id})
  check(!premature.error&&premature.data===false,'unlock allowed before session revocation')
  const otherSetup=await b.c.rpc('candidate_initial_password_status')
  check(!otherSetup.error&&otherSetup.data===null,'non-pending user got setup scope')
  const initialRequest=(token:string,body:unknown)=>fetch(origin+'/switch',{method:'POST',
   headers:{Authorization:'Bearer '+token,'Origin':origin,'Content-Type':'application/json'},body:JSON.stringify(body)})
  const newMfaPassword='MFA-New-CI-'+crypto.randomUUID()+'!'
  const mfaBody={action:'initial-password',currentPassword:password,newPassword:newMfaPassword}
  const rejectedExtra=await initialRequest(pendingMfa.session.access_token,{...mfaBody,accountId:a.id})
  check(rejectedExtra.status===400,'caller identity field accepted')
  await rejectedExtra.arrayBuffer()
  const same=await initialRequest(pendingMfa.session.access_token,{...mfaBody,newPassword:password})
  check(same.status===400,'same default password accepted')
  await same.arrayBuffer()
  const mfaFactor=await pendingMfa.c.auth.mfa.enroll({factorType:'totp',friendlyName:'CI Pending TOTP'})
  check(!mfaFactor.error&&mfaFactor.data?.totp?.secret,'pending MFA setup')
  const mfaUpgrade=await pendingMfa.c.auth.mfa.challengeAndVerify({factorId:mfaFactor.data.id,code:await totp(mfaFactor.data.totp.secret)})
  check(!mfaUpgrade.error&&mfaUpgrade.data?.access_token,'pending MFA upgrade')
  const deniedAal1=await initialRequest(pendingMfa.session.access_token,mfaBody)
  check(deniedAal1.status===403,'old AAL1 initial password accepted')
  await deniedAal1.arrayBuffer()
  const mfaChanged=await initialRequest(mfaUpgrade.data.access_token,mfaBody)
  check(mfaChanged.ok&&(await mfaChanged.json()).changed===true,'AAL2 initial password change unconfirmed')
  const mfaNew=await createClient(url,anon,options).auth.signInWithPassword({email:pendingMfa.email,password:newMfaPassword})
  check(!mfaNew.error&&mfaNew.data.session,'MFA new password unavailable')
  const mfaClient=createClient(url,anon,options)
  await mfaClient.auth.setSession({access_token:mfaNew.data.session.access_token,refresh_token:mfaNew.data.session.refresh_token})
  const mfaScope=await mfaClient.rpc('candidate_current_workspace')
  check(!mfaScope.error&&mfaScope.data===null,'MFA lost after initial password change')
  console.log('Initial password: MFA assurance, no caller identity and no downgrade passed')
  const newPassword='New-CI-'+crypto.randomUUID()+'!'
  await runBrowser('react','Chromium React initial password: pending route, wrong password denied, mandatory re-login passed',undefined,newPassword)
  // A separately authenticated old tab must lose database authority even
  // if it still retains a valid-looking JWT before its expiration.
  const oldScope=await pending.c.rpc('candidate_current_workspace')
  check(!oldScope.error&&oldScope.data===null,'old pending token gained business scope')
  const oldSites=await pending.c.from('sites').select('id')
  check(!oldSites.error&&oldSites.data?.length===0,'old pending token gained site access')
  const oldLogin=await createClient(url,anon,options).auth.signInWithPassword({email:pending.email,password})
  check(!!oldLogin.error&&!oldLogin.data.session,'default password still works')
  const updated=await admin.from('profiles').select('must_change_password').eq('id',pending.id).single()
  check(!updated.error&&updated.data.must_change_password===false,'initial password flag not finalized')
  const audit=await admin.from('audit_logs').select('organization_id,actor_id,before_json,after_json,message').eq('target_id',pending.id).eq('action','account.password.initial_changed')
  check(!audit.error&&audit.data?.length===1&&audit.data[0].actor_id===pending.id&&audit.data[0].organization_id===C&&
   audit.data[0].before_json===null&&audit.data[0].after_json===null&&audit.data[0].message===null,'initial password audit scope or credential data')
  const after=await admin.auth.admin.listUsers()
  check(!after.error&&after.data.users.length===before.data.users.length,'browser created extra Auth account')
 }finally{await server.shutdown()}
})
