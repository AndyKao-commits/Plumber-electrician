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
  const selectTeam = (id: string) => {
    if (!window.confirm('切換團隊將返回首頁，尚未儲存的操作不會保留。確定切換？')) return
    try { setSwitchError(''); switchPreviewTeam(user, id) }
    catch (error) { setSwitchError(error instanceof Error ? error.message : '無法切換團隊') }
  }
  return <div className="stack workspace-detail mock-workspace refined-manage-teams">
    <RefinedTitle title="管理我的團隊" />
    {demoTeams.length > 0 ? ([true,false] as const).filter(owned=>demoTeams.some(team=>team.owned===owned)).map(owned=><section key={String(owned)} className="panel stack">
      <SectionHeading icon="team">{owned ? '我的團隊' : '加入的團隊'}</SectionHeading>
      {demoTeams.filter(team=>team.owned===owned).map(team=>team.id===user.organizationId?<div key={team.id} className="refined-team-card is-current" aria-current="true"><span className="workspace-mark">{workspaceMark(team.name)}</span><span><strong>{team.name}</strong><small>{team.role} · 使用中</small></span><WorkIcon name="check" /></div>:<button key={team.id} type="button" className="refined-team-card" onClick={()=>selectTeam(team.id)}><span className="workspace-mark">{workspaceMark(team.name)}</span><span><strong>{team.name}</strong><small>{team.role}</small></span><WorkIcon name="chevron" /></button>)}
    </section>) : <section className="panel stack">
      <SectionHeading icon="team">{membershipQuery.data?.some(t=>t.id===user.organizationId&&t.owned) || !formal && user.role==='boss' ? '我的團隊' : '目前團隊'}</SectionHeading>
      <Link className="refined-team-card is-current" to={owner?'/settings':'/profile'}><span className="workspace-mark">{mark}</span><span><strong>{name}</strong><small>{roleLevelNameOf(user)}</small></span><WorkIcon name="chevron" /></Link>
      {org.error && <small role="alert">無法讀取團隊名稱</small>}
    </section>}
    {switchError && <p role="alert" className="operation-feedback is-error">{switchError}</p>}
    {demoTeams.length > 1 && <small className="muted">本機示範：擁有一個團隊、加入一個團隊。</small>}
    {formal && <section className="panel stack"><SectionHeading icon="team">團隊成員資格</SectionHeading>
      {membershipQuery.isLoading ? <p role="status">讀取團隊清單中…</p> : membershipQuery.error ? <div className="stack"><p role="alert" className="operation-feedback is-error">無法確認團隊清單，請重新讀取。</p><button type="button" className="btn btn-ghost" onClick={()=>void membershipQuery.refetch()}>重新讀取</button></div> : <>
        {membershipQuery.data?.filter(t=>t.id!==user.organizationId).map(t=><div key={t.id} className="refined-team-card membership-readonly"><span className="workspace-mark">{t.name?workspaceMark(t.name):'工'}</span><span><strong>{t.name || (t.owned?'我的另一個團隊':'加入的另一個團隊')}</strong><small>{t.role} · 尚未開放切換</small></span><WorkIcon name="lock" /></div>)}
        {membershipQuery.data?.some(t=>t.id===user.organizationId) ? <small className="muted">已擁有 {membershipQuery.data.filter(t=>t.owned).length} / 1 個團隊，已加入 {membershipQuery.data.filter(t=>!t.owned).length} / 1 個團隊。</small> : <p role="alert" className="muted">尚未確認目前團隊的成員資格。</p>}
        <small className="muted">目前僅能操作登入的團隊。跨團隊切換尚未開放。</small>
      </>}
    </section>}
    {canViewDirectory && <section className="panel stack"><Link className="btn btn-primary" to="/access"><WorkIcon name="team" /> 管理成員／開通帳號</Link><small className="muted">正式邀請功能尚未接入。</small></section>}
    <div className="grid-2">
      {canViewDirectory && <Link className="panel refined-team-metric" to="/access"><span><WorkIcon name="team" /> 團隊成員</span><strong>{members.isLoading||members.error?'—':members.data?.filter(m=>!m.name.includes('（已刪除）')).length??'—'} <small>人</small><WorkIcon name="chevron" /></strong></Link>}
      <section className="panel refined-team-metric"><span><WorkIcon name="cloud" /> 團隊儲存空間</span>{formal?<><strong>—</strong><small className="muted">尚未接入用量統計</small></>:<><strong>{user.organizationId === 'org-demo-hc' ? '0.36' : '1.24'} <small>GB / 2 GB</small></strong><div className="refined-storage-track"><span style={{width:user.organizationId === 'org-demo-hc' ? '18%' : '62%'}} /></div><small className="muted">{user.organizationId === 'org-demo-hc' ? '18%' : '62%'} · 示意用量</small></>}</section>
    </div>
  </div>
}
