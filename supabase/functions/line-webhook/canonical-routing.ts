// Candidate routing, only selected by an explicit ready runtime contract. Call after the
// LINE signature has been verified and within the existing per-user lease.
import type {LineEvent,LineMessage,Profile,Sb} from './types.ts'
import {handleResolvedNativeEvent} from './routing.ts'
import {flexMenu,textMsg} from './messages.ts'
import {parseMenuIntent} from './protocol.ts'
import {canonicalLiffLink,type CanonicalLiffConfig} from './canonical-liff-links.ts'
export {canonicalLiffTestOrigin} from './canonical-liff-links.ts'
import {accountCommand,extractBindCode,handleVisitorText,isAccountCommand} from './accounts.ts'

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const isId=(v:unknown):v is string=>typeof v==='string'&&uuid.test(v)
type Choice={organization_id:string;name:string}
type Route={status:string;epoch?:string;choices?:Choice[];team_name?:string;draft_type?:string|null;profile?:Profile}
const invalid=()=>[textMsg('原操作按鈕已失效，請從目前團隊重新開始。')]
const nativeActions=new Set(['photo_start','photo_page','photo_site','photo_type','photo_done','photo_cancel',
 'todo_done','todo_view','quote_view','cancel','resume','switch','web_confirm'])
// Only explicit commands may generate a new scope marker. A URI received
// from a legacy native reply is still never trusted or forwarded.
const handoffEntries:Readonly<Record<string,string>>=Object.freeze({
 '出勤打卡':'/liff/attendance','紀錄地點':'/liff/location','記錄地點':'/liff/location',
 '記帳':'/liff/expense','進入網站':'/liff','主頁':'/liff',
})
const nativeFlow=new Set(['photo_upload','todos'])
function params(data:string):URLSearchParams|null{
 if(!data||data.length>300)return null
 const p=new URLSearchParams(data)
 if([...p.keys()].some(k=>!k||p.getAll(k).length!==1))return null
 return p
}
function choices(route:Route):Choice[]{
 if(!isId(route.epoch)||!Array.isArray(route.choices)||route.choices.length<1||route.choices.length>2||
  route.choices.some(c=>!isId(c.organization_id)||typeof c.name!=='string'||!c.name))throw Error('invalid LINE workspace scope')
 return route.choices
}
function selection(route:Route):LineMessage[]{
 const teams=choices(route)
 return [flexMenu({altText:'請選擇工作團隊',eyebrow:'切換團隊',title:'請選擇工作團隊',
  body:teams.map((c,i)=>`${i+1}. ${c.name}`).join('\n')+'\n選擇後請重新開始所需功能。',
  buttons:teams.map((c,i)=>({label:`${i+1}. ${c.name}`,data:`a=workspace_select&org=${c.organization_id}&ws=${route.epoch}`}))})]
}
function webNotice(team:string){
 return [textMsg(`目前團隊：${team}\n請在工程管家網站確認已切換到此團隊後再操作。候選模式暫不開啟未驗證團隊的 LIFF 連結。`)]
}
// Bind ALL native postback actions, including nested carousel/quick-reply
// buttons. Direct links are withheld until the LIFF/web team handoff is
// verified; replace with a scoped explanation rather than a different URL.
export function scopeLineReply(messages:LineMessage[],epoch:string,team:string):LineMessage[]{
 if(!isId(epoch))throw Error('invalid LINE reply scope')
 function visit(v:unknown):unknown{
  if(Array.isArray(v))return v.map(visit)
  if(!v||typeof v!=='object')return v
  const r=v as Record<string,unknown>
  if(r.type==='uri'&&typeof r.uri==='string')return {type:'postback',label:'網站操作說明',data:'a=web_confirm&ws='+epoch}
  if(r.type==='postback'&&typeof r.data==='string'){
   const p=params(r.data)
   if(!p||p.has('ws')||!p.get('a')||r.data.length+40>300)throw Error('invalid native postback')
   return {...r,data:r.data+'&ws='+epoch}
  }
  return Object.fromEntries(Object.entries(r).map(([k,value])=>[k,visit(value)]))
 }
 if(!messages.length)return []
 const scoped=messages.map(m=>visit(m) as LineMessage)
 // Prefix one existing message rather than exceeding LINE's 5-message limit.
 if(scoped[0].type==='text'&&typeof scoped[0].text==='string')scoped[0].text=`【${team}】\n${scoped[0].text}`.slice(0,4000)
 else if(scoped[0].type==='flex'&&typeof scoped[0].altText==='string'){
  scoped[0].altText=`【${team}】${scoped[0].altText}`.slice(0,400)
  // Existing native Flex bodies always use a visible text heading. Add
  // the team in the first bubble, without adding a new LINE message.
  const contents=scoped[0].contents as Record<string,unknown>
  const first=contents?.type==='carousel'?(contents.contents as Record<string,unknown>[])?.[0]:contents
  const body=first?.body as Record<string,unknown>
  const children=body?.contents as Record<string,unknown>[]
  if(Array.isArray(children))children.unshift({type:'text',text:`目前團隊：${team}`.slice(0,200),size:'xs',wrap:true,color:'#1F7A74'})
 }
 return scoped
}

export async function handleCanonicalLineEvent(admin:Sb|null,token:string,event:LineEvent,handoff?:CanonicalLiffConfig):Promise<LineMessage[]>{
 const line=event.source?.userId
 if(event.source?.type!=='user'||!line)return []
 if(event.type==='follow')return [textMsg('歡迎加入工程管家，請先於網站完成帳號綁定。')]
 if(event.type!=='message'&&event.type!=='postback')return []
 if(!admin)return [textMsg('目前無法確認團隊身分，請稍後再操作。')]
 if(!Number.isSafeInteger(event.timestamp)||(event.timestamp??0)<=0)return invalid()
 const text=event.type==='message'&&event.message?.type==='text'?(event.message.text??'').trim():''
 const p=event.type==='postback'?params(event.postback?.data??''):null
 if(event.type==='postback'&&!p)return invalid()
 const select=p?.get('a')==='workspace_select'
 if(select&&(!isId(p?.get('org'))||!isId(p?.get('ws'))||[...p!.keys()].some(k=>!['a','org','ws'].includes(k))))return invalid()
 // Candidate binding needs a high-entropy web challenge AND a second secret
 // delivered only to this verified private LINE chat. Never echo the first
 // code or identify the account before web confirmation.
 const binding=text.match(/^綁定\s+([0-9a-f]{32})$/i)
 if(binding){
  const {data,error}=await admin.rpc('candidate_line_binding_claim',{p_code:binding[1].toLowerCase(),p_line:line,p_event_ms:event.timestamp})
  if(error||typeof data?.confirmation!=='string'||!(/^[0-9a-f]{32}$/.test(data.confirmation)))
   return [textMsg('綁定碼無效、已使用或無法綁定。請回網站重新確認。')]
  return [textMsg('請將以下確認碼貼回原來的工程管家個人中心，完成綁定。勿轉傳給他人。\n'+data.confirmation)]
 }
 if(text&&extractBindCode(text))return [textMsg('請在工程管家的個人中心完成帳號綁定。')]
 if(text&&handleVisitorText(text))return [textMsg(handleVisitorText(text)!)]
 const {data,error}=await admin.rpc('candidate_line_route',{p_line:line,p_event_ms:event.timestamp,
  p_org:select?p!.get('org'):null,p_epoch:select?p!.get('ws'):null})
 if(error||!data||typeof data.status!=='string')return [textMsg('目前無法確認團隊身分，請稍後再操作。')]
 const route=data as Route
 if(route.status==='unbound')return (text&&accountCommand(text,false))||[textMsg('尚未完成 LINE 帳號綁定。')]
 if(route.status==='stale')return invalid()
 if(route.status==='draft')return [textMsg('仍有其他團隊未完成的操作。請先於原團隊完成或取消，不會移轉任何草稿。')]
 if(route.status==='choose')return selection(route)
 if(route.status!=='ready')return [textMsg('團隊未啟用或無權操作，請重新確認團隊資格。')]
 const team=route.team_name,resolved=route.profile,epoch=route.epoch
 if(!team||!resolved||!isId(epoch)||resolved.line_user_id!==line||!isId(resolved.id)||!isId(resolved.organization_id)||
  !choices(route).some(c=>c.organization_id===resolved.organization_id&&c.name===team))throw Error('invalid LINE profile scope')
 const profile:Profile={...resolved,canonical_line_epoch:epoch}
 if(select)return [textMsg(`已切換至「${team}」。請重新點選所需功能。`)]
 if(text==='切換團隊'||text==='選擇團隊')return selection(route)
 const entry=Object.hasOwn(handoffEntries,text)?handoffEntries[text]:undefined
 const handoffUri=entry?canonicalLiffLink(entry,epoch,handoff):null
 if(handoffUri){
  if(route.draft_type)return [textMsg('仍有尚未完成的操作，請先於目前團隊完成或取消。')]
  return [flexMenu({altText:team+'：確認網站團隊',eyebrow:'網站操作',title:text,
   body:'目前團隊：'+team+'\n請登入工程管家並確認相同團隊，才可操作。',
   buttons:[{label:'確認團隊並開啟',uri:handoffUri}],profile})]
 }
 if(text&&isAccountCommand(text))return webNotice(team)
 if(route.draft_type&&!nativeFlow.has(route.draft_type))return [textMsg('仍有尚未完成的舊操作，請先完成原團隊的處理。')]
 if(p){
  if(p.get('ws')!==epoch)return invalid()
  const action=p.get('a')??''
  if(!nativeActions.has(action)||(action==='switch'&&!nativeFlow.has(p.get('to')??'')))return webNotice(team)
  if(action==='web_confirm')return webNotice(team)
  p.delete('ws')
  return scopeLineReply(await handleResolvedNativeEvent(admin,token,{...event,postback:{data:p.toString()}},profile),epoch,team)
 }
 const intent=parseMenuIntent(text)
 if(event.message?.type==='location'||(intent&& !nativeFlow.has(intent)&&intent!=='cancel'&&intent!=='resume'))return webNotice(team)
 return scopeLineReply(await handleResolvedNativeEvent(admin,token,event,profile),epoch,team)
}
