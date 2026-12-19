import { createWorkspaceInvite, provisionWorkspace, switchFormalWorkspace } from '@/lib/workspaceSession'
import { TeamStorageUsage } from '@/components/TeamStorageUsage'
import { useWorkspaceMemberships } from '@/hooks/useWorkspaceMemberships'
import { useState } from 'react'
import { workspaceMark } from '@/domain/workspaceIdentity'
import { useWorkspaceOrganization } from '@/hooks/useWorkspaceOrganization'
import { previewOrganizationName, previewTeamsEnabled, previewTeamOptions, switchPreviewTeam } from '@/lib/workspacePreviewTeams'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { RefinedTitle, SectionHeading } from '@/components/RefinedPage'
import { WorkIcon } from '@/components/WorkIcon'
import { useUser, userKeys } from '@/hooks/useUser'
import { isBossLike, roleLevelNameOf } from '@/domain/roleGroups'
import { hasFeature } from '@/domain/featureAccess'
import { supabaseRepos } from '@/lib/supabaseRepos'
import { localDb } from '@/lib/localDb'

export function ManageTeamsPage() {
  const { user, isFormalMode: formal } = useUser()
  const owner = isBossLike(user)
  const [switchError, setSwitchError] = useState('')
  const [switching,setSwitching]=useState(false)
  const [busy,setBusy]=useState(false)
  const [inviteRole,setInviteRole]=useState<'admin'|'member'>('member')
  const [inviteCode,setInviteCode]=useState('')
  const [joinCode,setJoinCode]=useState('')
  const [teamName,setTeamName]=useState('')
  const [feedback,setFeedback]=useState('')

  const org = useWorkspaceOrganization(user, formal)
  const membershipQuery = useWorkspaceMemberships(user, formal)
  const canViewDirectory = hasFeature(user, 'account')
  const members = useQuery({
    queryKey: [...userKeys.directory(), 'teams-overview', user?.organizationId],
    enabled: Boolean(user && canViewDirectory),
    queryFn: async () => user ? formal ? supabaseRepos.listOrgProfiles(user) : localDb.getUsers().filter(m=>m.organizationId===user.organizationId) : [],
  })
  if (!user) return <div className="empty">請先登入</div>
  const name = org.data?.name || (formal ? '目前團隊' : previewOrganizationName(user?.organizationId))
  const mark = workspaceMark(name)
  const demoTeams = !formal && previewTeamsEnabled ? previewTeamOptions(user) : []
  const selectTeam = async (id: string) => {
    if(switching || busy) return
    if (!window.confirm('切換團隊將返回首頁，尚未儲存的操作不會保留。確定切換？')) return
    try { setSwitching(true); setSwitchError(''); if(formal) await switchFormalWorkspace(id); else switchPreviewTeam(user,id) }
    catch (error) { setSwitchError(error instanceof Error ? error.message : '無法切換團隊'); setSwitching(false) }
  }
  const actualOwner=formal && user.role==='boss'
  const activeTeams=membershipQuery.isSuccess?membershipQuery.data:[]
  const canCreate=membershipQuery.isSuccess && !activeTeams.some(t=>t.owned)
  const canJoin=membershipQuery.isSuccess && !activeTeams.some(t=>!t.owned)
  async function invite() {
    setBusy(true);setSwitchError('');setFeedback('');setInviteCode('')
    try {const result=await createWorkspaceInvite(inviteRole);setInviteCode(result.code)}
    catch(e){setSwitchError(e instanceof Error?e.message:'無法產生邀請碼')}
    finally{setBusy(false)}
  }
  async function provision(action:'create'|'join',value:string) {
    if(busy||switching||!window.confirm(action==='create'?'確定建立自己的團隊？':'確定接受此邀請？')) return
    setBusy(true);setSwitchError('');setFeedback('')
    try {
      await provisionWorkspace(action,value.trim())
      setFeedback(action==='create'?'團隊已建立，可在團隊清單中切換。':'已加入團隊，可在團隊清單中切換。')
      setJoinCode('');setTeamName('')
    } catch(e){setSwitchError(e instanceof Error?e.message:'無法確認團隊操作')}
    finally{await membershipQuery.refetch();setBusy(false)}
  }
  return <div className="stack workspace-detail mock-workspace refined-manage-teams">
    <RefinedTitle title="管理我的團隊" />
    {demoTeams.length > 0 ? ([true,false] as const).filter(owned=>demoTeams.some(team=>team.owned===owned)).map(owned=><section key={String(owned)} className="panel stack">
      <SectionHeading icon="team">{owned ? '我的團隊' : '加入的團隊'}</SectionHeading>
      {demoTeams.filter(team=>team.owned===owned).map(team=>team.id===user.organizationId?<div key={team.id} className="refined-team-card is-current" aria-current="true"><span className="workspace-mark">{workspaceMark(team.name)}</span><span><strong>{team.name}</strong><small>{team.role} · 使用中</small></span><WorkIcon name="check" /></div>:<button key={team.id} type="button" className="refined-team-card" onClick={()=>void selectTeam(team.id)}><span className="workspace-mark">{workspaceMark(team.name)}</span><span><strong>{team.name}</strong><small>{team.role}</small></span><WorkIcon name="chevron" /></button>)}
    </section>) : <section className="panel stack">
      <SectionHeading icon="team">{membershipQuery.data?.some(t=>t.id===user.organizationId&&t.owned) || !formal && user.role==='boss' ? '我的團隊' : '目前團隊'}</SectionHeading>
      <Link className="refined-team-card is-current" to={owner?'/settings':'/profile'}><span className="workspace-mark">{mark}</span><span><strong>{name}</strong><small>{roleLevelNameOf(user)}</small></span><WorkIcon name="chevron" /></Link>
      {org.error && <small role="alert">無法讀取團隊名稱</small>}
    </section>}
    {switching && <p role="status">正在安全切換團隊…</p>}
    {switchError && <p role="alert" className="operation-feedback is-error">{switchError}</p>}
    {demoTeams.length > 1 && <small className="muted">本機示範：擁有一個團隊、加入一個團隊。</small>}
    {formal && <section className="panel stack"><SectionHeading icon="team">團隊成員資格</SectionHeading>
      {membershipQuery.isLoading ? <p role="status">讀取團隊清單中…</p> : membershipQuery.error ? <div className="stack"><p role="alert" className="operation-feedback is-error">無法確認團隊清單，請重新讀取。</p><button type="button" className="btn btn-ghost" onClick={()=>void membershipQuery.refetch()}>重新讀取</button></div> : <>
        {membershipQuery.data?.filter(t=>t.id!==user.organizationId).map(t=><button type="button" key={t.id} className="refined-team-card" disabled={switching||busy||!t.switchable} onClick={()=>void selectTeam(t.id)}><span className="workspace-mark">{t.name?workspaceMark(t.name):'工'}</span><span><strong>{t.name || (t.owned?'我的另一個團隊':'加入的另一個團隊')}</strong><small>{t.role}{!t.switchable?' · 尚未啟用':''}</small></span><WorkIcon name={t.switchable?"chevron":"lock"} /></button>)}
        {membershipQuery.data?.some(t=>t.id===user.organizationId) ? <small className="muted">已擁有 {membershipQuery.data.filter(t=>t.owned).length} / 1 個團隊，已加入 {membershipQuery.data.filter(t=>!t.owned).length} / 1 個團隊。</small> : <p role="alert" className="muted">尚未確認目前團隊的成員資格。</p>}
        <small className="muted">切換團隊會重新登入該團隊身分。LINE 綁定維持原團隊，手機通知請在切換後重新啟用。</small>
      </>}
    </section>}
    {canViewDirectory && <section className="panel stack"><Link className="btn btn-primary" to="/access"><WorkIcon name="team" /> 管理成員／開通帳號</Link></section>}
    {actualOwner && membershipQuery.isSuccess && <section className="panel stack"><SectionHeading icon="team">邀請既有帳號加入</SectionHeading>
      <label htmlFor="invite-role">成員身分</label><select id="invite-role" value={inviteRole} onChange={e=>{setInviteRole(e.target.value==='admin'?'admin':'member');setInviteCode('')}} disabled={busy||switching}><option value="member">師傅</option><option value="admin">管理員</option></select>
      <button type="button" className="btn btn-primary" disabled={busy||switching} onClick={()=>void invite()}>產生一次性邀請碼</button>
      {inviteCode && <><label htmlFor="invite-code">邀請碼（24 小時有效）</label><input id="invite-code" readOnly value={inviteCode} onFocus={e=>e.currentTarget.select()}/><button type="button" className="btn btn-ghost" onClick={()=>void navigator.clipboard.writeText(inviteCode).then(()=>setFeedback('邀請碼已複製')).catch(()=>setFeedback('請選取邀請碼後手動複製'))}>複製邀請碼</button></>}
    </section>}
    {canJoin && <section className="panel stack"><SectionHeading icon="team">加入其他團隊</SectionHeading><label htmlFor="join-code">團隊邀請碼</label><input id="join-code" value={joinCode} onChange={e=>setJoinCode(e.target.value)} placeholder="貼上團隊老闆提供的邀請碼" maxLength={64}/><button type="button" className="btn btn-primary" disabled={busy||switching||!joinCode.trim()} onClick={()=>void provision('join',joinCode)}>接受邀請</button></section>}
    {canCreate && <section className="panel stack"><SectionHeading icon="team">建立自己的團隊</SectionHeading><label htmlFor="new-team-name">團隊名稱</label><input id="new-team-name" value={teamName} onChange={e=>setTeamName(e.target.value)} placeholder="輸入團隊名稱" maxLength={50}/><button type="button" className="btn btn-primary" disabled={busy||switching||teamName.trim().length<2} onClick={()=>void provision('create',teamName)}>建立團隊</button></section>}
    {feedback && <p role="status">{feedback}</p>}
    <div className="grid-2">
      {canViewDirectory && <Link className="panel refined-team-metric" to="/access"><span><WorkIcon name="team" /> 團隊成員</span><strong>{members.isLoading||members.error?'—':members.data?.filter(m=>!m.name.includes('（已刪除）')).length??'—'} <small>人</small><WorkIcon name="chevron" /></strong></Link>}
      <TeamStorageUsage user={user} formal={formal} />
    </div>
  </div>
}
