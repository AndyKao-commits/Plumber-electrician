import {handleCanonicalLineEvent,scopeLineReply,canonicalLiffTestOrigin} from './canonical-routing.ts'
import type {LineEvent,Sb} from './types.ts'
function check(v:unknown,label:string):asserts v{if(!v)throw Error(label)}
const A='00000000-0000-4000-8000-000000000001',B='00000000-0000-4000-8000-000000000002',epoch='00000000-0000-4000-8000-000000000003'
const line='CI-line-only'
const choices=[{organization_id:A,name:'甲團隊'},{organization_id:B,name:'乙團隊'}]
const profile={id:A,organization_id:A,name:'CI',role:'boss',access_template:'owner',line_user_id:line}
const ready={status:'ready',choices,profile,epoch,team_name:'甲團隊'}
const event:LineEvent={type:'message',timestamp:Date.now(),source:{type:'user',userId:line},message:{type:'text',text:'待辦事項'}}
function adapter(data:unknown){
 const calls:unknown[]=[]
 const admin={rpc:async(name:string,args:unknown)=>{calls.push({name,args});return {data,error:null}}} as unknown as Sb
 return {admin,calls}
}
Deno.test('candidate reply binds nested actions and withholds unsafe web handoff',()=>{
 const messages=[{type:'flex',altText:'待辦',contents:{type:'carousel',contents:[{type:'bubble',body:{contents:[{type:'text',text:'待辦'}]},footer:{contents:[
  {action:{type:'postback',label:'完成',data:'a=todo_done&id='+A}},{action:{type:'uri',label:'查看',uri:'https://example.invalid/foo'}}]}}]}},
  {type:'text',text:'照片',quickReply:{items:[{action:{type:'postback',data:'a=photo_done'}}]}}]
 const result=JSON.stringify(scopeLineReply(messages,epoch,'甲團隊'))
 check(result.includes('a=todo_done&id='+A+'&ws='+epoch)&&result.includes('a=photo_done&ws='+epoch),'nested epoch missing')
 check(result.includes('a=web_confirm&ws='+epoch)&&!result.includes('https://example.invalid')&&result.includes('目前團隊：甲團隊'),'unsafe URI or missing team')
 check(!JSON.stringify(messages).includes('&ws='),'original reply mutated')
})
Deno.test('candidate groups, missing timestamps and duplicate selection keys do not query DB',async()=>{
 const {admin,calls}=adapter(ready)
 check((await handleCanonicalLineEvent(admin,'', {...event,source:{type:'group',userId:line}})).length===0,'group reply')
 await handleCanonicalLineEvent(admin,'',{...event,timestamp:undefined})
 await handleCanonicalLineEvent(admin,'',{...event,type:'postback',postback:{data:'a=workspace_select&org='+A+'&org='+B+'&ws='+epoch}})
 check(calls.length===0,'invalid event queried DB')
})
Deno.test('dual workspace must select before native handler, with no replay',async()=>{
 const unresolved=adapter({status:'choose',choices,epoch})
 const menu=await handleCanonicalLineEvent(unresolved.admin,'',event)
 check(JSON.stringify(menu).includes('workspace_select')&&unresolved.calls.length===1,'selection prompt missing')
 const selected=adapter(ready)
 const response=await handleCanonicalLineEvent(selected.admin,'',{...event,type:'postback',postback:{data:'a=workspace_select&org='+A+'&ws='+epoch}})
 check(JSON.stringify(response).includes('已切換至')&&selected.calls.length===1,'selection triggered operation')
 const request=selected.calls[0] as {args:{p_org:string;p_epoch:string;p_line:string}}
 check(request.args.p_org===A&&request.args.p_epoch===epoch&&request.args.p_line===line,'wrong authoritative route args')
})
Deno.test('old or unstamped postback and invalid routes never enter business handler',async()=>{
 for(const old of ['a=photo_done','a=todo_done&id='+B+'&ws='+B]){
  const {admin,calls}=adapter(ready)
  const response=await handleCanonicalLineEvent(admin,'',{...event,type:'postback',postback:{data:old}})
  check(JSON.stringify(response).includes('已失效')&&calls.length===1,'stale postback dispatched')
 }
 for(const status of ['blocked','draft','stale']){
  const {admin,calls}=adapter({status})
  await handleCanonicalLineEvent(admin,'',event)
  check(calls.length===1,'blocked route dispatched')
 }
})
Deno.test('candidate LIFF handoff waits for explicit web scope support',async()=>{
 const {admin,calls}=adapter(ready)
 const reply=await handleCanonicalLineEvent(admin,'',{...event,message:{type:'text',text:'出勤打卡'}})
 check(JSON.stringify(reply).includes('暫不開啟未驗證團隊')&&calls.length===1,'unverified LIFF handed off')
})

Deno.test('candidate private challenge returns only the second secret',async()=>{
 const code='1'.repeat(32),confirmation='2'.repeat(32)
 const {admin,calls}=adapter({confirmation})
 const reply=await handleCanonicalLineEvent(admin,'',{...event,message:{type:'text',text:'綁定 '+code}})
 check(JSON.stringify(reply).includes(confirmation)&&!JSON.stringify(reply).includes(code),'wrong challenge reply')
 const call=calls[0] as {name:string;args:{p_code:string;p_line:string}}
 check(calls.length===1&&call.name==='candidate_line_binding_claim'&&call.args.p_code===code&&call.args.p_line===line,'legacy handler or wrong LINE claim')
 const denied=adapter(null)
 const refused=await handleCanonicalLineEvent(denied.admin,'',{...event,message:{type:'text',text:'綁定 '+code}})
 check(!JSON.stringify(refused).includes(code)&&denied.calls.length===1,'invalid secret echoed')
 const legacy=adapter(ready)
 await handleCanonicalLineEvent(legacy.admin,'',{...event,message:{type:'text',text:'綁定 ABC123'}})
 check(legacy.calls.length===0,'legacy binder used')
})


Deno.test('candidate only links explicit entries to fixed loopback scope, not arbitrary or draft routes',async()=>{
 for(const [text,path] of [['出勤打卡','attendance'],['紀錄地點','location'],['記帳','expense'],['進入網站','']]){
  const {admin,calls}=adapter(ready)
  const result=await handleCanonicalLineEvent(admin,'',{...event,message:{type:'text',text}},{origin:canonicalLiffTestOrigin})
  const expected=canonicalLiffTestOrigin+'/liff'+(path?'/'+path:'')+'?ws='+epoch
  check(JSON.stringify(result).includes(expected)&&calls.length===1,'explicit scoped link missing')
 }
 for(const [route,origin] of [[ready,'https://attacker.invalid'],[{...ready,draft_type:'photo_upload'},canonicalLiffTestOrigin]] as const){
  const {admin}=adapter(route)
  const result=await handleCanonicalLineEvent(admin,'',{...event,message:{type:'text',text:'記帳'}},{origin})
  check(!JSON.stringify(result).includes('"type":"uri"'),'unsafe URI emitted')
 }
})

Deno.test('explicit canonical links use configured official LIFF endpoints with only the epoch',async()=>{
 const {canonicalLiffLink}=await import('./canonical-liff-links.ts')
 const config={liffIds:{shared:'1234567890-Shared',attendance:'1234567890-Clock'}}
 check(canonicalLiffLink('/liff/attendance',epoch,config)==='https://liff.line.me/1234567890-Clock?ws='+epoch,'dedicated LIFF endpoint')
 check(canonicalLiffLink('/liff/location',epoch,config)==='https://liff.line.me/1234567890-Shared/location?ws='+epoch,'shared LIFF endpoint')
 check(canonicalLiffLink('/liff',epoch,config)==='https://liff.line.me/1234567890-Shared?ws='+epoch,'hub LIFF endpoint')
 check(canonicalLiffLink('/liff/expense',epoch,{liffIds:{shared:'1234567890-Shared',expense:'https://bad.invalid'}})===null,'malformed id fell back')
 check(canonicalLiffLink('/liff/attendance',epoch,{liffIds:{}})===null,'missing config fell back')
 check(canonicalLiffLink('/liff/photos',epoch,config)===null&&canonicalLiffLink('//bad.invalid',epoch,config)===null,'arbitrary path accepted')
 const {admin}=adapter(ready)
 const reply=await handleCanonicalLineEvent(admin,'',{...event,message:{type:'text',text:'出勤打卡'}},config)
 check(JSON.stringify(reply).includes('https://liff.line.me/1234567890-Clock?ws='+epoch),'configured dispatcher omitted official endpoint')
})
