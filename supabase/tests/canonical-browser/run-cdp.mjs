// No added dependency: private local Chromium DevTools Protocol, synthetic CI only.
import {spawn} from 'node:child_process'
import {totp} from '../../functions/workspace-session/canonical-live-totp.ts'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
if(process.env.GITHUB_ACTIONS!=='true'||!process.env.CANONICAL_CHROME_PATH)throw Error('CI only')
const cfg=JSON.parse(await new Promise((resolve,reject)=>{let data='';process.stdin.setEncoding('utf8');process.stdin.on('data',c=>data+=c);process.stdin.on('end',()=>resolve(data));process.stdin.on('error',reject)}))
const profile=await mkdtemp(path.join(tmpdir(),'canonical-chrome-'))
const proc=spawn(process.env.CANONICAL_CHROME_PATH,['--headless=new','--no-sandbox','--disable-dev-shm-usage','--no-first-run','--no-default-browser-check','--disable-background-networking','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'})
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
let ws
let launchError
proc.once('error',error=>{launchError=error.code??'spawn error'})
function check(x,label){if(!x)throw Error(label)}
try{
 let info
 // Only allow a longer wait for the browser process to become ready.
 // Do not retry or relax any application security assertion.
 for(let i=0;i<300;i++){
  if(launchError)throw Error('Chromium launch failed: '+launchError)
  if(proc.exitCode!==null||proc.signalCode!==null)throw Error('Chromium exited before DevTools ready: '+(proc.exitCode??proc.signalCode))
  try{
   const candidate=(await readFile(path.join(profile,'DevToolsActivePort'),'utf8')).trim().split('\n')
   if(candidate.length>=2&&/^\d{1,5}$/.test(candidate[0])&&candidate[1].startsWith('/devtools/browser/')){info=candidate;break}
  }catch{}
  await sleep(100)
 }
 check(info?.length>=2,'Chromium debug port unavailable after 30 seconds')
 ws=new WebSocket('ws://127.0.0.1:'+info[0]+info[1])
 await new Promise((r,j)=>{ws.addEventListener('open',r,{once:true});ws.addEventListener('error',j,{once:true})})
 let seq=0
 const pending=new Map()
 const switchDialogs=new Map()
 let unexpectedDialog=false
 ws.addEventListener('message',e=>{
  const m=JSON.parse(e.data)
  if(m.id&&pending.has(m.id)){const fn=pending.get(m.id);pending.delete(m.id);fn(m)}
  if(m.method==='Page.javascriptDialogOpening'){
   const expected=cfg.mode==='react'&&m.params.type==='confirm'&&m.params.message==='切換團隊將返回首頁，尚未儲存的操作不會保留。確定切換？'
   if(expected)switchDialogs.set(m.sessionId,(switchDialogs.get(m.sessionId)??0)+1)
   else unexpectedDialog=true
   void cdp('Page.handleJavaScriptDialog',{accept:expected},m.sessionId).catch(()=>{unexpectedDialog=true})
  }
 })
 function cdp(method,params={},sessionId){
  return new Promise((resolve,reject)=>{
   const id=++seq
   const timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout: '+method))},20000)
   pending.set(id,m=>{clearTimeout(timer);if(m.error)reject(Error('CDP failed: '+method));else resolve(m.result)})
   ws.send(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})}))
  })
 }
 async function evaluate(tab,expression){
  const r=await cdp('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},tab)
  if(r.exceptionDetails)throw Error('browser fixture assertion failed')
  return r.result.value
 }
 async function ready(tab){
  for(let i=0;i<100;i++){try{if(await evaluate(tab,'Boolean(window.ciBrowser)'))return}catch{}await sleep(100)}
  throw Error('browser fixture not ready')
 }
 async function until(tab,expression,label){
  for(let i=0;i<160;i++){
   try{if(await evaluate(tab,expression))return}catch{}
   await sleep(125)
  }
  throw Error(label)
 }
 async function tab(mobile=false){
  const {targetId}=await cdp('Target.createTarget',{url:'about:blank'})
  const {sessionId}=await cdp('Target.attachToTarget',{targetId,flatten:true})
  await cdp('Page.enable',{},sessionId)
  if(mobile)await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:2,mobile:true},sessionId)
  await cdp('Network.enable',{},sessionId)
  // All test Auth/API traffic is loopback HTTP. Block external HTTPS services.
  await cdp('Network.setBlockedURLs',{urls:['https://*']},sessionId)
  await cdp('Page.navigate',{url:'http://127.0.0.1:18081/'+(cfg.mode==='react'?'sites':'')},sessionId)
  if(cfg.mode==='react')await until(sessionId,"location.pathname==='/login'&&!!document.querySelector('#login-account')",'React login route not ready')
  else await ready(sessionId)
  if(mobile)check(await evaluate(sessionId,'innerWidth===390'),'mobile viewport mismatch')
  return sessionId
 }
 // The React test only interacts with actual rendered DOM and browser routes.
 // No fixture API, direct repository calls, injected profile, or mocked responses.
 async function click(tab,selector,label){
  await until(tab,'Boolean(document.querySelector('+JSON.stringify(selector)+')&&!document.querySelector('+JSON.stringify(selector)+').disabled)',label)
  await evaluate(tab,'setTimeout(()=>document.querySelector('+JSON.stringify(selector)+').click(),0)')
 }
 async function type(tab,selector,value){
  await cdp('Page.bringToFront',{},tab)
  await until(tab,'Boolean(document.querySelector('+JSON.stringify(selector)+')&&!document.querySelector('+JSON.stringify(selector)+').disabled)','React input missing')
  await evaluate(tab,'document.querySelector('+JSON.stringify(selector)+').focus();document.querySelector('+JSON.stringify(selector)+').select()')
  await cdp('Input.insertText',{text:value},tab)
 }
 async function go(tab,path){
  await cdp('Page.navigate',{url:'http://127.0.0.1:18081'+path},tab)
 }
 async function identity(tab,name,role){
  await until(tab,'document.querySelector(".workspace-team-name")?.textContent==='+JSON.stringify(name)+'&&document.querySelector(".workspace-identity")?.innerText.includes('+JSON.stringify(role)+')','React team/role not rendered')
 }
 async function site(tab,name){
  await until(tab,'location.pathname==="/sites"&&Array.from(document.querySelectorAll(".workspace-site-card h2")).map(n=>n.textContent).join(",")==='+JSON.stringify(name),'React site cards not isolated')
 }
 async function reactLogin(tab){
  await type(tab,'#login-account',cfg.email)
  await type(tab,'#login-password',cfg.password)
  await click(tab,'form:has(#login-account) button[type=submit]','React login submit')
  await identity(tab,'Browser A','團隊老闆')
  await site(tab,'Browser A site')
 }
 async function reactSwitch(tab,entry,team,password){
  const before=switchDialogs.get(tab)??0
  const selector=entry==='header'?'dialog[open] button.refined-team-card':'.refined-manage-teams button.refined-team-card'
  if(entry==='header')await click(tab,'.workspace-team-trigger','React team dialog unavailable')
  else{
   await click(tab,'.workspace-team-trigger','React team dialog unavailable')
   await click(tab,'dialog[open] a[href="/manage-teams"]','React manage teams link unavailable')
   await until(tab,'location.pathname==="/manage-teams"','React manage teams route unavailable')
  }
  await until(tab,'document.querySelector('+JSON.stringify(selector)+')?.innerText.includes('+JSON.stringify(team)+')','React target team missing')
  await click(tab,selector,'React target team disabled')
  await until(tab,'!!document.querySelector("input[name=password]")','React reauthentication form missing')
  check((switchDialogs.get(tab)??0)===before+1&&!unexpectedDialog,'React switch confirmation missing')
  await type(tab,'input[name=password]',password)
  await click(tab,entry==='header'?'dialog[open] form button[type=submit]':'.refined-manage-teams form:has(input[name=password]) button[type=submit]','React reauthentication submit')
 }
 if(cfg.mode==='react'&&cfg.fallback){
  const b=await tab()
  await type(b,'#login-account',cfg.email)
  await type(b,'#login-password',cfg.password)
  await click(b,'form:has(#login-account) button[type=submit]','fallback password login submit')
  if(cfg.secret){
   await until(b,'location.pathname==="/login"&&!!document.querySelector("#login-totp")','fallback MFA required')
   await type(b,'#login-password',cfg.password)
   await type(b,'#login-totp',await totp(cfg.secret))
   await click(b,'form:has(#login-account) button[type=submit]','fallback MFA login submit')
  }
  await identity(b,'Browser B','師傅')
  await go(b,'/sites')
  await site(b,'Browser B site')
  console.log('Chromium React fallback: active second team only')
 }else if(cfg.mode==='react'&&cfg.newPassword){
  const b=await tab(true)
  const login=async(password)=>{
   await type(b,'#login-account',cfg.email)
   await type(b,'#login-password',password)
   await click(b,'form:has(#login-account) button[type=submit]','initial password login submit')
  }
  await login(cfg.password)
  await until(b,'location.pathname==="/change-password"&&!!document.querySelector("#current-password")','pending account not routed to change password')
  await go(b,'/sites')
  await until(b,'location.pathname==="/change-password"&&!!document.querySelector("#current-password")','pending direct site navigation not blocked')
  const change=async(password)=>{
   await type(b,'#current-password',password)
   await type(b,'#new-password',cfg.newPassword)
   await type(b,'#confirm-password',cfg.newPassword)
   await click(b,'form button[type=submit]','initial password change submit')
  }
  await change(cfg.password+'wrong')
  await until(b,'location.pathname==="/change-password"&&document.body.innerText.includes("目前密碼或首次改密驗證失敗")','wrong current password not denied')
  check(await evaluate(b,'[...document.querySelectorAll("input[type=password]")].every(x=>x.value==="")'),'password fields retained after refusal')
  await change(cfg.password)
  await until(b,'location.pathname==="/login"&&!!document.querySelector("#login-account")','initial password did not require re-login')
  await login(cfg.newPassword)
  await identity(b,'Browser C','團隊老闆')
  await go(b,'/sites')
  await site(b,'Browser C site')
  check(!unexpectedDialog,'unexpected password change dialog')
  console.log('Chromium React initial password: pending route, wrong password denied, mandatory re-login passed')
 }else if(cfg.mode==='react'&&cfg.secret){
  const b=await tab(true)
  await type(b,'#login-account',cfg.email)
  await type(b,'#login-password',cfg.password)
  await click(b,'form:has(#login-account) button[type=submit]','MFA password login submit')
  await until(b,'location.pathname==="/login"&&!!document.querySelector("#login-totp")','MFA password-only login not blocked')
  check(await evaluate(b,'!document.querySelector(".workspace-identity")&&document.querySelector("#login-password").value===""'),'MFA exposed profile or retained password')
  async function enterMfa(valid){
   await type(b,'#login-password',cfg.password)
   const code=await totp(cfg.secret)
   await type(b,'#login-totp',valid?code:String((Number(code[0])+1)%10)+code.slice(1))
   await click(b,'form:has(#login-account) button[type=submit]','MFA login submit')
  }
  await enterMfa(false)
  await until(b,'location.pathname==="/login"&&document.body.innerText.includes("雙重驗證失敗")','MFA invalid login code not rejected')
  check(await evaluate(b,'document.querySelector("#login-totp").value===""&&!document.querySelector(".workspace-identity")'),'MFA failed login retained code or profile')
  await enterMfa(true)
  await identity(b,'Browser A','團隊老闆')
  await site(b,'Browser A site')
  await click(b,'.workspace-team-trigger','MFA switch dialog')
  await click(b,'dialog[open] button.refined-team-card','MFA switch target')
  await until(b,'!!document.querySelector("dialog[open] input[name=totp]")','MFA switch input missing')
  const original=await evaluate(b,'performance.timeOrigin')
  await type(b,'input[name=password]',cfg.password)
  const good=await totp(cfg.secret)
  await type(b,'input[name=totp]',String((Number(good[0])+1)%10)+good.slice(1))
  await click(b,'dialog[open] form button[type=submit]','MFA invalid switch submit')
  await until(b,'document.querySelector("dialog[open] [role=alert]")?.innerText.includes("團隊切換驗證失敗")','MFA invalid switch code not rejected')
  check(await evaluate(b,'performance.timeOrigin==='+original+'&&document.querySelector("input[name=totp]").value===""'),'MFA invalid switch changed document or retained code')
  await identity(b,'Browser A','團隊老闆')
  await type(b,'input[name=password]',cfg.password)
  await type(b,'input[name=totp]',await totp(cfg.secret))
  await click(b,'dialog[open] form button[type=submit]','MFA valid switch submit')
  await identity(b,'Browser B','師傅')
  await go(b,'/sites')
  await site(b,'Browser B site')
  check(!unexpectedDialog,'Unexpected MFA browser dialog')
  console.log('Chromium React MFA: password-only and incorrect OTP denied, AAL2 login and scoped switch passed')
 }else if(cfg.mode==='react'){
  const a=await tab(),b=await tab(true)
  await reactLogin(a)
  await reactLogin(b)
  // Incorrect credentials may not replace the tab or expose the other team's site.
  const original=await evaluate(b,'performance.timeOrigin')
  await reactSwitch(b,'header','Browser B',cfg.password+'wrong')
  await until(b,'document.querySelector("dialog[open] [role=alert]")?.innerText.includes("團隊切換驗證失敗")','React incorrect password not rejected')
  check(await evaluate(b,'performance.timeOrigin==='+original+'&&document.querySelector("input[name=password]").value===""'),'React failed switch replaced document or retained password')
  await identity(b,'Browser A','團隊老闆')
  await site(b,'Browser A site')
  // Re-use the existing open reauth form, not a second switch action.
  await type(b,'input[name=password]',cfg.password)
  await click(b,'dialog[open] form button[type=submit]','React retry submit')
  await identity(b,'Browser B','師傅')
  check(await evaluate(b,'performance.timeOrigin!=='+original+'&&location.pathname==="/"'),'React switch did not replace document')
  await go(b,'/sites')
  await site(b,'Browser B site')
  await identity(a,'Browser A','團隊老闆')
  await site(a,'Browser A site')
  // Real profile DOM: bind in B, see account-wide status in A and unlink
  // from A. The Node driver simulates only a private LINE event, not web RPCs.
  await go(b,'/profile')
  await click(b,'#candidate-line-start','B candidate LINE binding start unavailable')
  await until(b,'!!document.querySelector("#candidate-line-challenge")','B LINE challenge missing')
  const code=await evaluate(b,'document.querySelector("#candidate-line-challenge").textContent.split(" ")[1]')
  check(/^[0-9a-f]{32}$/.test(code),'B LINE challenge format')
  check(await evaluate(b,'!document.querySelector("#line-user-id")'),'legacy raw User ID UI exposed')
  const claim=await fetch('http://127.0.0.1:18081/ci-line-claim',{method:'POST',headers:{'Content-Type':'application/json','X-CI-Line-Driver':cfg.lineDriver},body:JSON.stringify({code})})
  check(claim.ok,'isolated native LINE response missing')
  const {confirmation}=await claim.json()
  check(/^[0-9a-f]{32}$/.test(confirmation)&&confirmation!==code,'bad LINE confirmation')
  await type(b,'#candidate-line-confirmation','0'.repeat(32))
  await click(b,'#candidate-line-binding form button[type=submit]','wrong LINE confirmation submit')
  await until(b,'!!document.querySelector("#candidate-line-binding [role=alert]")','wrong LINE confirmation not denied')
  check(await evaluate(b,'document.querySelector("#candidate-line-confirmation").value===""'),'confirmation retained after failure')
  await type(b,'#candidate-line-confirmation',confirmation)
  await click(b,'#candidate-line-binding form button[type=submit]','LINE confirm submit')
  await until(b,'!!document.querySelector("#candidate-line-unlink")','B LINE binding not rendered')
  await go(a,'/profile')
  await click(a,'#candidate-line-unlink','A did not see account-wide LINE binding')
  await until(a,'!!document.querySelector("#candidate-line-start")','A LINE unbind not rendered')
  await go(b,'/profile')
  await until(b,'!!document.querySelector("#candidate-line-start")&&!document.querySelector("#candidate-line-unlink")','B still showed LINE binding after refresh')
  await identity(b,'Browser B','師傅')
  await go(b,'/access')
  await until(b,'location.pathname==="/access"&&Array.from(document.querySelectorAll("h1")).some(h=>h.textContent==="目前無法使用此功能")','React member opened boss access page')
  await go(a,'/access')
  await until(a,'location.pathname==="/access"&&Array.from(document.querySelectorAll("h1")).some(h=>h.textContent==="帳號與管理")','React boss access page unavailable')
  // The second real UI switch entry point must allow returning to the owned team.
  await reactSwitch(b,'manage','Browser A',cfg.password)
  await identity(b,'Browser A','團隊老闆')
  await go(b,'/sites')
  await site(b,'Browser A site')
  await go(b,'/settings')
  await until(b,'location.pathname==="/settings"&&!!document.querySelector(".refined-settings")','React team settings page unavailable')
  check(await evaluate(b,'!document.body.innerText.includes("LINE 圖文選單管理")'),'React team settings still include the platform LINE editor')
  await go(b,'/more')
  await click(b,'a[href="/manage-teams?join=1"]','React invite entry missing from More')
  await until(b,'location.search==="?join=1"&&document.body.innerText.includes("你已加入一個其他團隊")','React invite entry did not show the membership limit')
  await until(b,'Array.from(document.links).some(link=>link.pathname==="/access")&&document.body.innerText.includes("邀請已有帳號的成員")','React owner onboarding actions missing')
  await go(b,'/more')
  await until(b,'Array.from(document.querySelectorAll("main button, .workspace-more button")).some(n=>n.textContent.trim()==="登出")','React visible logout missing')
  await evaluate(b,'setTimeout(()=>Array.from(document.querySelectorAll(".workspace-more button")).find(n=>n.textContent.trim()==="登出").click(),0)')
  await until(b,'location.pathname==="/login"&&!!document.querySelector("#login-account")','React logout did not return to login')
  await go(a,'/sites')
  await identity(a,'Browser A','團隊老闆')
  await site(a,'Browser A site')
  check(!unexpectedDialog,'Unexpected browser dialog')
  console.log('Chromium React: login, role-based pages, two team switch entry points, isolation and local logout passed')
 }else{
 const call=(tab,method,args=[])=>evaluate(tab,'window.ciBrowser.'+method+'(...'+JSON.stringify(args)+')')
 const a=await tab(),b=await tab(true)
 const [aRoot,bRoot]=await Promise.all([call(a,'login',[cfg.email,cfg.password]),call(b,'login',[cfg.email,cfg.password])])
 check(aRoot?.accountId===cfg.account&&bRoot?.accountId===cfg.account&&aRoot.organizationId===cfg.A&&bRoot.organizationId===cfg.A,'two root tab logins')
 const root=await call(a,'actualProfile')
 check(root?.id===cfg.account&&root.role==='團隊老闆'&&root.teams.length===2&&root.teams.some(t=>t.id===cfg.B&&t.role==='師傅'&&t.switchable),'root repository membership')
 const boot=await evaluate(b,'window.ciBoot')
 // Wrong password must leave current document and business scope intact.
 try{await call(b,'switch',[cfg.B,cfg.password+'wrong']);throw Error('incorrect password accepted')}catch(e){if(e.message==='incorrect password accepted')throw e}
 check(await evaluate(b,'window.ciBoot')===boot&&(await call(b,'actualProfile'))?.id===cfg.account,'failed switch changed scope')
 // Actual application switch replaces the document itself. CDP can lose the
 // execution context during navigation; the new boot and scope prove success.
 try{await call(b,'switch',[cfg.B,cfg.password])}catch{}

 let reloaded=false
 for(let i=0;i<100;i++){try{const current=await evaluate(b,'window.ciBoot');if(current&&current!==boot){reloaded=true;break}}catch{}await sleep(100)}
 check(reloaded,'new mobile document not loaded')
 const [sa,sb]=await Promise.all([call(a,'scope'),call(b,'scope')])
 check(sa?.organizationId===cfg.A&&sb?.organizationId===cfg.B&&sb.profileId===cfg.profile,'reloaded independent tabs')
 const [ap,bp]=await Promise.all([call(a,'actualProfile'),call(b,'actualProfile')])
 check(ap?.id===cfg.account&&ap.role==='團隊老闆'&&ap.organization.id===cfg.A&&ap.organization.name==='Browser A','A application identity')
 check(bp?.id===cfg.profile&&bp.role==='師傅'&&bp.organization.id===cfg.B&&bp.organization.name==='Browser B'&&bp.teams.length===2&&bp.teams.some(t=>t.id===cfg.A&&t.role==='團隊老闆'&&t.switchable),'B application identity and return membership')

 const [aa,bb]=await Promise.all([call(a,'sites'),call(b,'sites')])
 check(aa.length===1&&aa[0].organization_id===cfg.A&&bb.length===1&&bb[0].organization_id===cfg.B,'real browser RLS sites')
 check(await call(a,'localOnly')&&await call(b,'localOnly'),'tab session storage only')
 check((await call(b,'refresh'))?.organizationId===cfg.B,'mobile scoped refresh')
 await call(b,'logout')
 check(await call(b,'actualProfile')===null,'local application logout did not clear profile')
 check((await call(a,'refresh'))?.organizationId===cfg.A,'other tab lost session after logout')
 console.log('Chromium: independent tabs, mobile viewport, reload, RLS, refresh, local logout passed')
 }
}finally{
 ws?.close();proc.kill();await new Promise(r=>{if(proc.exitCode!==null||proc.signalCode!==null)r();else{proc.once('exit',r);setTimeout(r,2000)}})
 await rm(profile,{recursive:true,force:true}).catch(()=>{})
}
