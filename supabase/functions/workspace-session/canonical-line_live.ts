// Real local application DB, existing native LINE dispatch and DB event lease.
// No external LINE/R2 request; the synthetic LINE identity has no real account.
import type {Sb,LineEvent,LineMessage} from '../line-webhook/types.ts'
import {handleCanonicalLineEvent,canonicalLiffTestOrigin} from '../line-webhook/canonical-routing.ts'
import {handleSerializedEvent} from '../line-webhook/webhook.ts'

function check(v:unknown,label:string):asserts v{if(!v)throw Error(label)}
function actions(v:unknown):string[]{
 if(Array.isArray(v))return v.flatMap(actions)
 if(!v||typeof v!=='object')return []
 const r=v as Record<string,unknown>
 return r.type==='postback'&&typeof r.data==='string'?[r.data]:Object.values(r).flatMap(actions)
}
function button(messages:LineMessage[],a:string,id?:string){
 const result=actions(messages).find(d=>{
  const p=new URLSearchParams(d)
  return p.get('a')===a&&(!id||p.get('id')===id||p.get('org')===id)
 })
 check(result,'LINE button missing: '+a)
 return result
}
function includes(m:LineMessage[],value:string){return JSON.stringify(m).includes(value)}

export async function verifyCanonicalLine(admin:Sb,webA:Sb,webB:Sb,webOther:Sb,input:{
 account:string;other:string;actorB:string;orgA:string;orgB:string;orgC:string;siteA:string;siteB:string
}){
 const {account,other,actorB,orgA,orgB,orgC,siteA,siteB}=input
 const line='U'+crypto.randomUUID().replace(/-/g,''),single='U'+crypto.randomUUID().replace(/-/g,'')
 const status=async(c:Sb,expected:boolean)=>{
  const r=await c.rpc('candidate_line_binding_status')
  check(!r.error&&r.data?.bound===expected&&!('line_user_id' in r.data),'canonical LINE account binding status')
 }
 await status(webA,false);await status(webB,false);await status(webOther,false)
 const rawUpdate=await webA.from('profiles').update({line_user_id:line}).eq('id',account).select('id')
 check(!!rawUpdate.error,'raw browser LINE binding accepted')
 const serviceUpdate=await admin.from('profiles').update({line_user_id:line}).eq('id',account)
 check(!!serviceUpdate.error,'legacy service LINE binding accepted')
 const legacy=await webA.rpc('create_line_bind_code')
 check(!!legacy.error,'legacy code issuance accepted')
 const oldConsume=await admin.rpc('consume_line_bind_code',{p_code:'AAAAAA',p_line_user_id:line})
 check(!!oldConsume.error,'legacy code consumption accepted')
 const start=async(c:Sb)=>{
  const r=await c.rpc('candidate_line_binding_start')
  check(!r.error&&/^[0-9a-f]{32}$/.test(r.data?.code??''),'candidate web binding issuance')
  return r.data.code as string
 }
 const claim=async(code:string,userId:string,source='user',timestamp=Date.now()+2)=>{
  const reply=await handleSerializedEvent(admin,'CI-NOT-A-LINE-TOKEN',
   {type:'message',timestamp,source:{type:source,userId},message:{type:'text',text:'綁定 '+code}},handleCanonicalLineEvent)
  return {reply,code:JSON.stringify(reply).match(/[0-9a-f]{32}/)?.[0]}
 }
 const confirm=async(c:Sb,code:string,expected:boolean)=>{
  const r=await c.rpc('candidate_line_binding_confirm',{p_confirmation:code})
  check(!r.error&&r.data===expected,'wrong canonical LINE confirmation result')
 }
 const oldCode=await start(webA),freshCode=await start(webB)
 check(!(await claim(oldCode,line)).code,'superseded challenge accepted')
 check(!(await claim(freshCode,line,'group')).reply.length,'group challenge accepted')
 check(!(await claim(freshCode,line,'user',Date.now()-60000)).code,'delayed challenge accepted')
 const directClaim=await webB.rpc('candidate_line_binding_claim',{p_code:freshCode,p_line:line,p_event_ms:Date.now()})
 check(!!directClaim.error,'browser could claim arbitrary LINE identity')
 const claimed=await claim(freshCode,line)
 check(claimed.code&&claimed.code!==freshCode,'private LINE confirmation missing or echoed challenge')
 await status(webA,false);await status(webB,false)
 await confirm(webA,claimed.code,false) // same account, wrong initiating session
 await confirm(webOther,claimed.code,false)
 await confirm(webB,'0'.repeat(32),false)
 check(!(await claim(freshCode,line)).code,'claim replay returned another confirmation')
 const competingCode=await start(webOther)
 const competing=await claim(competingCode,line)
 check(competing.code,'competing pending confirmation fixture')
 await confirm(webB,claimed.code,true)
 await confirm(webOther,competing.code,false)
 await confirm(webB,claimed.code,false)
 await status(webA,true);await status(webB,true);await status(webOther,false)
 const auditBind=await admin.from('audit_logs').select('actor_id,organization_id,after_json').eq('action','line.bind').eq('actor_id',actorB).single()
 check(!auditBind.error&&auditBind.data.organization_id===orgB&&!auditBind.data.after_json,'LINE bind audit attributed to wrong team or secret persisted')
 const otherCode=await start(webOther)
 check(!(await claim(otherCode,line)).code,'another account could claim bound LINE identity')
 const otherClaim=await claim(otherCode,single)
 check(otherClaim.code,'single-team confirmation missing')
 await confirm(webOther,otherClaim.code,true)
 await status(webOther,true)
 console.log('Canonical LINE binding: private two-channel proof, same-session confirmation, no overwrite, no legacy bypass and shared A/B status passed')
 const actor=await admin.from('profiles').select('line_user_id').eq('id',actorB).single()
 check(!actor.error&&actor.data?.line_user_id===null,'secondary profile duplicated LINE binding')
 const todoA=crypto.randomUUID(),todoB=crypto.randomUUID(),todoSingle=crypto.randomUUID()
 const seeded=await admin.from('notices').insert([
  {id:todoA,organization_id:orgA,user_id:account,kind:'todo',title:'CI LINE A private'},
  {id:todoB,organization_id:orgB,user_id:actorB,kind:'todo',title:'CI LINE B private'},
  {id:todoSingle,organization_id:orgB,user_id:other,kind:'todo',title:'CI LINE single private'},
 ])
 check(!seeded.error,'LINE todo fixture')
 let last=Date.now()-1
 const time=()=>last=Math.max(last+1,Date.now()+2)
 function send(event:LineEvent,userId=line){
  return handleSerializedEvent(admin,'CI-NOT-A-LINE-TOKEN',{timestamp:time(),source:{type:'user',userId},...event},handleCanonicalLineEvent)
 }
 const msg=(text:string,userId=line)=>send({type:'message',message:{type:'text',text}},userId)
 const tap=(data:string)=>send({type:'postback',postback:{data}})
 const handoff=(text:string)=>handleSerializedEvent(admin,'CI-NOT-A-LINE-TOKEN',
  {timestamp:time(),source:{type:'user',userId:line},type:'message',message:{type:'text',text}},
  (a,t,e)=>handleCanonicalLineEvent(a,t,e,{origin:canonicalLiffTestOrigin}))
 const scope=async(c:Sb,epoch:string|null,profile?:string,org?:string)=>{
  const result=await c.rpc('candidate_liff_scope',{p_epoch:epoch})
  check(!result.error,'LIFF scope RPC error')
  if(profile&&org)check(result.data?.profile_id===profile&&result.data?.organization_id===org&&
   (!epoch||result.data.epoch===epoch)&&typeof result.data.team_name==='string'&&
   !('line_user_id' in result.data),'LIFF scope identity mismatch')
  else check(result.data===null,'unauthorized LIFF scope exposed')
 }
 const href=(reply:LineMessage[],path:string)=>{
  const found=JSON.stringify(reply).match(/"uri":"([^"]+)"/)?.[1]
  check(found,'candidate handoff URI missing')
  const u=new URL(found)
  check(u.origin===canonicalLiffTestOrigin&&u.pathname===path&&[...u.searchParams.keys()].join(',')==='ws','unexpected LIFF handoff URL')
  const value=u.searchParams.get('ws')
  check(value,'LIFF handoff epoch missing')
  return value
 }
 const group=await send({type:'message',source:{type:'group',userId:line},message:{type:'text',text:'待辦事項'}})
 check(group.length===0,'group disclosed LINE data')
 const direct=await webA.rpc('candidate_line_route',{p_line:line,p_event_ms:time(),p_org:null,p_epoch:null})
 check(!!direct.error,'authenticated browser can route LINE identity')
 const first=await msg('待辦事項')
 check(includes(first,'請選擇工作團隊')&&!includes(first,'CI LINE A private')&&!includes(first,'CI LINE B private'),'dual team was auto-routed')
 const chooseA=button(first,'workspace_select',orgA),chooseB=button(first,'workspace_select',orgB)
 const badChoice=new URLSearchParams(chooseA);badChoice.set('org',orgC)
 check(includes(await tap(badChoice.toString()),'無權操作'),'foreign team choice was accepted')
 const a=await tap(chooseA)
 check(includes(a,'已切換至')&&!includes(a,'CI LINE A private'),'selection replayed prior operation')
 check(includes(await tap(chooseB),'已失效'),'old team selection accepted')
 const aList=await msg('待辦事項')
 check(includes(aList,'CI LINE A private')&&!includes(aList,'CI LINE B private'),'A todo isolation')
 const oldTodo=button(aList,'todo_done',todoA)
 const forged=new URLSearchParams(oldTodo);forged.set('id',todoB)
 check(!includes(await tap(forged.toString()),'已完成：'),'A completed B todo')
 const aEpoch=href(await handoff('出勤打卡'),'/liff/attendance')
 await scope(webA,aEpoch,account,orgA)
 await scope(webB,aEpoch)
 const aSites=await msg('上傳照片')
 check(includes(aSites,'CI A site')&&!includes(aSites,'CI B site'),'A photo site isolation')
 const oldSite=button(aSites,'photo_site',siteA)
 const aDraft=await admin.from('line_flow_drafts').select('id,profile_id,organization_id,flow_status').eq('line_user_id',line).eq('flow_status','collecting').single()
 check(!aDraft.error&&aDraft.data?.profile_id===account&&aDraft.data.organization_id===orgA,'A draft ownership')
 check(!includes(await handoff('記帳'),'"type":"uri"'),'handoff allowed during native draft')
 await scope(webA,aEpoch)
 const menu=await msg('切換團隊')
 const targetB=button(menu,'workspace_select',orgB)
 check(includes(await tap(targetB),'未完成'),'switched while A draft active')
 const rewritten=await admin.from('line_flow_drafts').update({organization_id:orgB,profile_id:actorB}).eq('id',aDraft.data.id)
 check(!!rewritten.error,'LINE draft owner rewrite accepted')
 const retained=await admin.from('line_flow_drafts').select('profile_id,organization_id,flow_status').eq('id',aDraft.data.id).single()
 check(!retained.error&&retained.data?.profile_id===account&&retained.data.organization_id===orgA&&retained.data.flow_status==='collecting','draft was transferred or cancelled')
 await tap(button(aSites,'cancel'))
 const cancelled=await admin.from('line_flow_drafts').select('flow_status').eq('id',aDraft.data.id).single()
 check(!cancelled.error&&cancelled.data?.flow_status==='cancelled','A draft not cancelled')
 const formerly=time()
 check(includes(await tap(targetB),'已切換至'),'explicit B switch failed')
 check(includes(await tap(oldTodo),'已失效')&&includes(await tap(oldSite),'已失效'),'previous A buttons accepted in B')
 const delayed=await send({type:'message',timestamp:formerly,message:{type:'image',id:'delayed-CI-image'}})
 check(includes(delayed,'已失效'),'delayed pre-switch image accepted')
 const bList=await msg('待辦事項')
 check(includes(bList,'CI LINE B private')&&!includes(bList,'CI LINE A private')&&!includes(bList,'CI LINE single private'),'B todo isolation')
 check(!JSON.stringify(bList).includes('"type":"uri"'),'unverified web link leaked')
 const complete=button(bList,'todo_done',todoB)
 check(includes(await tap(complete),'已完成：CI LINE B private'),'B native todo completion failed')
 const todoRows=await admin.from('notices').select('id,status').in('id',[todoA,todoB,todoSingle])
 check(!todoRows.error&&todoRows.data?.filter(r=>r.status==='done').length===1&&todoRows.data.find(r=>r.id===todoB)?.status==='done','todo write escaped B')
 const audit=await admin.from('audit_logs').select('actor_id,organization_id').eq('action','todo.complete').eq('target_id',todoB).single()
 check(!audit.error&&audit.data?.actor_id===actorB&&audit.data.organization_id===orgB,'B LINE audit attribution')
 const bSites=await msg('上傳照片')
 check(includes(bSites,'CI B site')&&!includes(bSites,'CI A site'),'B photo site isolation')
 const bDraft=await admin.from('line_flow_drafts').select('id,profile_id,organization_id').eq('line_user_id',line).eq('flow_status','collecting').single()
 check(!bDraft.error&&bDraft.data?.profile_id===actorB&&bDraft.data.organization_id===orgB,'B photo draft ownership')
 const visible=await webB.from('line_flow_drafts').select('id').eq('id',bDraft.data.id)
 const hidden=await webA.from('line_flow_drafts').select('id').eq('id',bDraft.data.id)
 check(!visible.error&&visible.data?.length===1&&!hidden.error&&hidden.data?.length===0,'web draft read not scoped')
 // Verify the DB authorization boundary, not a simulated LINE upload.
 // No provider calls: reserve a few bytes, deny stale claims, then release
 // ONLY the unclaimed reservation once the draft has been cancelled.
 const bSiteButton=button(bSites,'photo_site',siteB)
 const photoTypes=await tap(bSiteButton)
 const photoChoice=button(photoTypes,'photo_type')
 const receivingReply=await tap(photoChoice)
 const receiving=await admin.from('line_flow_drafts').select('draft_payload,current_step').eq('id',bDraft.data.id).single()
 check(!receiving.error&&receiving.data?.current_step==='receiving','B photo receiving draft missing')
 const payload=receiving.data.draft_payload
 const mediaScope={p_line:line,p_epoch:new URLSearchParams(bSiteButton).get('ws'),p_batch:payload.batchId,p_photo_type:payload.photoType}
 const mediaId=crypto.randomUUID()
 const reserve={...mediaScope,p_id:mediaId,p_org:orgB,p_actor:actorB,p_site:siteB,p_purpose:'line_photo',p_bytes:11,p_type:'image/png',p_sha256:'a'.repeat(64)}
 check((await webB.rpc('candidate_reserve_line_media',reserve)).error,'browser reserved LINE media')
 for(const changed of [{p_epoch:aEpoch},{p_batch:crypto.randomUUID()},{p_photo_type:'unclassified'===payload.photoType?'before':'unclassified'},
  {p_org:orgA,p_actor:account,p_site:siteA},{p_site:siteA},{p_purpose:'receipt'}]){
  check((await admin.rpc('candidate_reserve_line_media',{...reserve,...changed})).error,'wrong LINE media scope accepted')
 }
 const reserved=await admin.rpc('candidate_reserve_line_media',reserve)
 check(!reserved.error&&reserved.data?.state==='reserved'&&reserved.data.actor_id===actorB&&reserved.data.organization_id===orgB,'valid LINE media reservation failed: '+(reserved.error?.code??''))
 const claimScope={...mediaScope,p_id:mediaId,p_org:orgB}
 check((await webB.rpc('candidate_claim_line_media',claimScope)).error,'browser claimed LINE media')
 check((await admin.rpc('candidate_claim_line_media',{...claimScope,p_epoch:aEpoch})).error,'stale LINE claim accepted')
 check((await admin.rpc('candidate_register_line_media',{...claimScope,p_message:'ci-unwritten'})).error,'unwritten LINE media registered')
 await tap(button(receivingReply,'photo_cancel'))
 check((await admin.rpc('candidate_claim_line_media',claimScope)).error,'cancelled draft claim accepted')
 check((await admin.rpc('candidate_reserve_line_media',{...reserve,p_id:crypto.randomUUID()})).error,'cancelled draft reserved media')
 const released=await admin.rpc('r2_transition_media',{p_id:mediaId,p_org:orgB,p_action:'cancel_unclaimed'})
 check(!released.error&&released.data?.state==='released','unclaimed LINE reservation not released')
 console.log('Canonical LINE media: verified draft/epoch, service-only reserve and claim, wrong scope, unwritten registration and cancelled draft denied; no provider I/O')
 const singleList=await msg('待辦事項',single)
 check(includes(singleList,'CI LINE single private')&&!includes(singleList,'請選擇工作團隊')&&!includes(singleList,'CI LINE B private'),'single team behavior or actor isolation')
 check(includes(await msg('出勤打卡'),'暫不開啟未驗證團隊'),'unverified LIFF handoff allowed')
 const bEpoch=href(await handoff('記帳'),'/liff/expense')
 check(bEpoch!==aEpoch,'old epoch retained on switch')
 check(href(await handoff('紀錄地點'),'/liff/location')===bEpoch&&href(await handoff('出勤打卡'),'/liff/attendance')===bEpoch&&href(await handoff('進入網站'),'/liff')===bEpoch,'wrong explicit handoff scope')
 await scope(webB,bEpoch,actorB,orgB)
 await scope(webB,null,actorB,orgB)
 await scope(webA,null);await scope(webA,bEpoch);await scope(webOther,bEpoch)
 await scope(webB,aEpoch);await scope(webB,crypto.randomUUID())
 console.log('Canonical LIFF scope: scoped and static entries, previous epoch, wrong team/account and active draft denial passed')
 console.log('Canonical LINE: explicit dual-team route, native todo/audit and photo draft isolation, stale buttons and single-team path passed')
 return {
  async assertRevoked(){
   await scope(webB,bEpoch);await scope(webA,bEpoch)
   const rejected=await msg('待辦事項')
   check(includes(rejected,'請選擇工作團隊')&&!includes(rejected,'CI LINE A private')&&!includes(rejected,'CI LINE B private'),'revoked LINE selection silently fell back')
   check(!actions(rejected).some(d=>new URLSearchParams(d).get('org')===orgB),'disabled team offered')
   const old=await tap(complete)
   check(!includes(old,'已完成：'),'disabled team old operation accepted')
   const direct=await admin.rpc('complete_line_todo_atomic',{p_id:todoB,p_org:orgB,p_profile:actorB,p_line_user_id:line})
   check(!!direct.error,'disabled LINE native RPC allowed')
   console.log('Canonical LINE: revoked membership denied without fallback')
   const forbidden=await webB.rpc('candidate_line_binding_unlink')
   check(!forbidden.error&&forbidden.data===false,'revoked B session unlinked canonical account')
   const unlink=await webA.rpc('candidate_line_binding_unlink')
   check(!unlink.error&&unlink.data===true,'canonical unlink failed')
   await status(webA,false);await status(webOther,true)
   await scope(webA,null);await scope(webB,bEpoch)
   const after=await msg('待辦事項')
   check(includes(after,'尚未完成 LINE 帳號綁定')&&!includes(after,'CI LINE A private'),'unlinked LINE still accessed account')
   const unlinkAudit=await admin.from('audit_logs').select('actor_id,organization_id').eq('action','line.unbind').eq('actor_id',account).single()
   check(!unlinkAudit.error&&unlinkAudit.data.organization_id===orgA,'unlink audit attribution')
   console.log('Canonical LINE binding: revoked membership denied unlink, valid unlink invalidates chat and preserves other account')

  }
 }
}
