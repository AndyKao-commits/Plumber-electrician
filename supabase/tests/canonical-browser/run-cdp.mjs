// No added dependency: private local Chromium DevTools Protocol, synthetic CI only.
import {spawn} from 'node:child_process'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
if(process.env.GITHUB_ACTIONS!=='true'||!process.env.CANONICAL_CHROME_PATH)throw Error('CI only')
const cfg=JSON.parse(await new Promise((resolve,reject)=>{let data='';process.stdin.setEncoding('utf8');process.stdin.on('data',c=>data+=c);process.stdin.on('end',()=>resolve(data));process.stdin.on('error',reject)}))
const profile=await mkdtemp(path.join(tmpdir(),'canonical-chrome-'))
const proc=spawn(process.env.CANONICAL_CHROME_PATH,['--headless=new','--no-sandbox','--disable-dev-shm-usage','--no-first-run','--no-default-browser-check','--disable-background-networking','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'})
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
let ws
function check(x,label){if(!x)throw Error(label)}
try{
 let info
 for(let i=0;i<100;i++){try{info=(await readFile(path.join(profile,'DevToolsActivePort'),'utf8')).trim().split('\n');break}catch{await sleep(100)}}
 check(info?.length>=2,'Chromium debug port unavailable')
 ws=new WebSocket('ws://127.0.0.1:'+info[0]+info[1])
 await new Promise((r,j)=>{ws.addEventListener('open',r,{once:true});ws.addEventListener('error',j,{once:true})})
 let seq=0
 const pending=new Map()
 ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){const fn=pending.get(m.id);pending.delete(m.id);fn(m)}})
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
 async function tab(mobile=false){
  const {targetId}=await cdp('Target.createTarget',{url:'about:blank'})
  const {sessionId}=await cdp('Target.attachToTarget',{targetId,flatten:true})
  await cdp('Page.enable',{},sessionId)
  if(mobile)await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:2,mobile:true},sessionId)
  await cdp('Page.navigate',{url:'http://127.0.0.1:18081/'},sessionId)
  await ready(sessionId)
  if(mobile)check(await evaluate(sessionId,'innerWidth===390'),'mobile viewport mismatch')
  return sessionId
 }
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
}finally{
 ws?.close();proc.kill();await new Promise(r=>{if(proc.exitCode!==null||proc.signalCode!==null)r();else{proc.once('exit',r);setTimeout(r,2000)}})
 await rm(profile,{recursive:true,force:true}).catch(()=>{})
}
