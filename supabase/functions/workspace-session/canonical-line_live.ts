// Real local application DB, existing native LINE dispatch and DB event lease.
// No external LINE/R2 request; the synthetic LINE identity has no real account.
import type {Sb,LineEvent,LineMessage} from '../line-webhook/types.ts'
import {handleCanonicalLineEvent} from '../line-webhook/canonical-routing.ts'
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

export async function verifyCanonicalLine(admin:Sb,webA:Sb,webB:Sb,input:{
 account:string;other:string;actorB:string;orgA:string;orgB:string;orgC:string;siteA:string;siteB:string
}){
 const {account,other,actorB,orgA,orgB,orgC,siteA,siteB}=input
 const line='U'+crypto.randomUUID().replace(/-/g,''),single='U'+crypto.randomUUID().replace(/-/g,'')
 const binding=await admin.from('profiles').update({line_user_id:line}).eq('id',account).select('id')
 check(!binding.error&&binding.data?.length===1,'synthetic canonical LINE binding')
 const boundSingle=await admin.from('profiles').update({line_user_id:single}).eq('id',other).select('id')
 check(!boundSingle.error&&boundSingle.data?.length===1,'synthetic single-team LINE binding')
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
 const aSites=await msg('上傳照片')
 check(includes(aSites,'CI A site')&&!includes(aSites,'CI B site'),'A photo site isolation')
 const oldSite=button(aSites,'photo_site',siteA)
 const aDraft=await admin.from('line_flow_drafts').select('id,profile_id,organization_id,flow_status').eq('line_user_id',line).eq('flow_status','collecting').single()
 check(!aDraft.error&&aDraft.data?.profile_id===account&&aDraft.data.organization_id===orgA,'A draft ownership')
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
 await tap(button(bSites,'cancel'))
 const singleList=await msg('待辦事項',single)
 check(includes(singleList,'CI LINE single private')&&!includes(singleList,'請選擇工作團隊')&&!includes(singleList,'CI LINE B private'),'single team behavior or actor isolation')
 check(includes(await msg('出勤打卡'),'暫不開啟未驗證團隊'),'unverified LIFF handoff allowed')
 console.log('Canonical LINE: explicit dual-team route, native todo/audit and photo draft isolation, stale buttons and single-team path passed')
 return {
  async assertRevoked(){
   const rejected=await msg('待辦事項')
   check(includes(rejected,'請選擇工作團隊')&&!includes(rejected,'CI LINE A private')&&!includes(rejected,'CI LINE B private'),'revoked LINE selection silently fell back')
   check(!actions(rejected).some(d=>new URLSearchParams(d).get('org')===orgB),'disabled team offered')
   const old=await tap(complete)
   check(!includes(old,'已完成：'),'disabled team old operation accepted')
   const direct=await admin.rpc('complete_line_todo_atomic',{p_id:todoB,p_org:orgB,p_profile:actorB,p_line_user_id:line})
   check(!!direct.error,'disabled LINE native RPC allowed')
   console.log('Canonical LINE: revoked membership denied without fallback')
  }
 }
}
