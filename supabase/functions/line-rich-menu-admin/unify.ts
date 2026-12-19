// All calls stay server-side behind the existing active team-owner check.
// Never create new menus, and never delete shared/default or other-team menus.
type Settings = {
  organization_id: string
  line_staff_rich_menu_id: string | null
  line_visitor_rich_menu_id: string | null
  line_admin_work_rich_menu_id: string | null
  line_admin_manage_rich_menu_id: string | null
  line_admin_work_alias_id: string | null
  line_admin_manage_alias_id: string | null
}
const fields = 'organization_id,line_staff_rich_menu_id,line_visitor_rich_menu_id,line_admin_work_rich_menu_id,line_admin_manage_rich_menu_id,line_admin_work_alias_id,line_admin_manage_alias_id'
const validId = (id: string | null): id is string => Boolean(id && /^richmenu-[a-f0-9]{32}$/i.test(id))
export function retirementPlan(settings: Settings[], organizationId: string) {
  const own = settings.find(row => row.organization_id === organizationId)
  if (!own || !validId(own.line_staff_rich_menu_id)) throw new Error('共用工作選單尚未建立')
  const work = own.line_staff_rich_menu_id
  const old = [...new Set([own.line_admin_work_rich_menu_id, own.line_admin_manage_rich_menu_id].filter((id): id is string => Boolean(id)))]
  if (old.some(id => !validId(id) || settings.some(row =>
    row.line_staff_rich_menu_id === id || row.line_visitor_rich_menu_id === id ||
    (row.organization_id !== organizationId && (row.line_admin_work_rich_menu_id === id || row.line_admin_manage_rich_menu_id === id))
  ))) throw new Error('舊選單仍被其他選單使用，停止刪除')
  const aliases = [...new Set([own.line_admin_work_alias_id, own.line_admin_manage_alias_id].filter((a): a is string => Boolean(a)))]
  if (aliases.some(a=>!/^[a-z0-9_-]{1,32}$/.test(a) || settings.some(row=>row.organization_id!==organizationId && (row.line_admin_work_alias_id===a || row.line_admin_manage_alias_id===a)))) throw new Error('舊選單別名仍被其他團隊使用')
  return {work,old,aliases}
}

export async function syncAndRetireLegacyMenus(admin: any, token: string, organizationId: string, actorId: string, request = fetch) {
  const {data: settings,error:settingsError,count:settingsCount} = await admin.from('org_spend_settings').select(fields,{count:'exact'})
  if (settingsError || !Array.isArray(settings) || settingsCount!==settings.length) throw new Error('無法讀取選單設定')
  const {work,old,aliases} = retirementPlan(settings,organizationId)
  const call = (path: string, method='GET') => request('https://api.line.me/v2/bot/'+path,{method,headers:{Authorization:`Bearer ${token}`}})
  if (!(await call('richmenu/'+encodeURIComponent(work))).ok) throw new Error('現有工作選單無法確認，未移除舊選單')
  if (old.length) {
    const defaultResponse = await call('user/all/richmenu')
    if (defaultResponse.ok) {
      const {richMenuId}=await defaultResponse.json()
      if(old.includes(richMenuId)) throw new Error('舊管理員選單仍是預設選單，未移除')
    } else if (defaultResponse.status !== 404) throw new Error('無法確認預設選單，未移除')
  }
  const {data:members,error:membersError,count:memberCount} = await admin.from('profiles').select('line_user_id',{count:'exact'}).eq('organization_id',organizationId).eq('account_status','active').not('line_user_id','is',null)
  if (membersError || !Array.isArray(members) || memberCount!==members.length) throw new Error('無法讀取成員清單')
  // Retire only aliases verified to point at the organization's own legacy menu.
  for(const alias of aliases){
    const path='richmenu/alias/'+encodeURIComponent(alias)
    const response=await call(path)
    if(response.status===404) continue
    if(!response.ok || !old.includes((await response.json()).richMenuId)) throw new Error('舊選單別名未確認，未移除')
    const removed=await call(path,'DELETE')
    if(!removed.ok && removed.status!==404) throw new Error('舊選單別名移除失敗')
  }
  const ids=[...new Set(members.map(row=>String(row.line_user_id??'').trim()).filter(Boolean))]
  for(const id of ids){
    const path='user/'+encodeURIComponent(id)+'/richmenu'
    const linked=await call(path+'/'+encodeURIComponent(work),'POST')
    if(!linked.ok) throw new Error('仍有成員選單未同步，保留舊選單供重新操作')
    const check=await call(path)
    if(!check.ok || (await check.json()).richMenuId!==work) throw new Error('成員選單尚未確認，未刪除舊選單')
  }
  for(const id of old){
    const response=await call('richmenu/'+encodeURIComponent(id),'DELETE')
    if(!response.ok && response.status!==404) throw new Error('舊管理員選單尚未完全移除，請重新操作')
  }
  const {data:updated,error:updateError}=await admin.from('org_spend_settings').update({
    line_admin_work_rich_menu_id:null,line_admin_manage_rich_menu_id:null,
    line_admin_work_alias_id:null,line_admin_manage_alias_id:null,
    line_rich_menu_updated_at:new Date().toISOString(),updated_by:actorId,
  }).eq('organization_id',organizationId).eq('line_staff_rich_menu_id',work).select('organization_id').maybeSingle()
  if(updateError || !updated) throw new Error('LINE 已同步，但系統設定尚未確認')
  return {richMenuId:work,linkedUsers:{attempted:ids.length,linked:ids.length},retired:old.length}
}
