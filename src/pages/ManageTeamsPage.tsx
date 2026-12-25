import { attachmentBatches,downloadTeamAttachmentBatch,loadTeamAttachmentManifest,type AttachmentManifest } from '@/lib/teamAttachmentExport'
import { downloadTeamRecords } from '@/lib/teamRecordsExport'
import { isCanonicalWorkspaceCandidate } from '@/lib/supabaseConfig'
import { CandidateWorkspaceReauth } from '@/components/CandidateWorkspaceReauth'
import type { WorkspaceReauth } from '@/lib/workspaceSession'
import { cancelWorkspaceClosure, createWorkspaceInvite, endDepartedWorkspaceSession, getWorkspaceClosureStatus, leaveJoinedWorkspace, provisionWorkspace, requestWorkspaceClosure, switchFormalWorkspace } from '@/lib/workspaceSession'
import { TeamStorageUsage } from '@/components/TeamStorageUsage'
import { useWorkspaceMemberships } from '@/hooks/useWorkspaceMemberships'
import { useState } from 'react'
import { workspaceMark } from '@/domain/workspaceIdentity'
import { useWorkspaceOrganization } from '@/hooks/useWorkspaceOrganization'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { RefinedTitle, SectionHeading } from '@/components/RefinedPage'
import { WorkIcon } from '@/components/WorkIcon'
import { useUser, userKeys } from '@/hooks/useUser'
import { isBossLike, roleLevelNameOf } from '@/domain/roleGroups'
import { hasFeature } from '@/domain/featureAccess'
import { supabaseRepos } from '@/lib/supabaseRepos'

export function ManageTeamsPage() {
  const { user, isFormalMode: formal } = useUser()
  const owner = isBossLike(user)
  const [switchError, setSwitchError] = useState('')
  const [switching,setSwitching]=useState(false)
  const [candidateTarget,setCandidateTarget]=useState<string|null>(null)
  const candidate=isCanonicalWorkspaceCandidate()
  const [busy,setBusy]=useState(false)
  const [inviteRole,setInviteRole]=useState<'admin'|'member'>('member')
  const [inviteCode,setInviteCode]=useState('')
  const [joinCode,setJoinCode]=useState('')
  const [teamName,setTeamName]=useState('')
  const [feedback,setFeedback]=useState('')
  const [attachmentManifest,setAttachmentManifest]=useState<AttachmentManifest|null>(null)
  const [attachmentBatch,setAttachmentBatch]=useState(0)
  const [closureConfirm,setClosureConfirm]=useState('')

  const org = useWorkspaceOrganization(user, formal)
  const membershipQuery = useWorkspaceMemberships(user, formal)
  const canViewDirectory = hasFeature(user, 'account')
  const members = useQuery({
    queryKey: [...userKeys.directory(), 'teams-overview', user?.organizationId],
    enabled: Boolean(user && canViewDirectory),
    queryFn: async () => user ? supabaseRepos.listOrgProfiles(user) : [],
  })
  const closureQuery=useQuery({
    queryKey:['workspace-closure',user?.organizationId],
    enabled:Boolean(candidate&&formal&&user?.role==='boss'&&user.organizationId),
    queryFn:()=>getWorkspaceClosureStatus(user!.organizationId),
  })
  if (!user) return <div className="empty">請先登入</div>
  const name = org.data?.name || '目前團隊'
  const mark = workspaceMark(name)
  const selectTeam = async (id: string, reauth?: WorkspaceReauth) => {
    if(switching || busy) return
    if (!reauth && !window.confirm('切換團隊將返回首頁，尚未儲存的操作不會保留。確定切換？')) return
    if(candidate&&!reauth){setCandidateTarget(id);setSwitchError('');return}
    try { setSwitching(true); setSwitchError(''); await switchFormalWorkspace(id,reauth) }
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
  const canExport=candidate&&actualOwner&&activeTeams.some(t=>t.owned&&t.id===user.organizationId)
  async function exportRecords() {
    if(!canExport||busy||switching||!user?.organizationId||
      !window.confirm('匯出含薪資、帳務及出勤位置等敏感資料，請妥善保存。照片及附件原檔不包含在內。確定下載？'))return
    setBusy(true);setSwitchError('');setFeedback('')
    try {
      await downloadTeamRecords(user.organizationId)
      setFeedback('已送出團隊資料下載，請確認下載檔案。')
    } catch(e){setSwitchError(e instanceof Error?e.message:'無法匯出團隊資料')}
    finally{setBusy(false)}
  }
  const activeManifest=canExport&&attachmentManifest?.organization_id===user.organizationId?attachmentManifest:null
  const batches=activeManifest?attachmentBatches(activeManifest):[]
  async function listAttachments() {
    if(!canExport||busy||switching||!user?.organizationId)return
    setBusy(true);setSwitchError('');setFeedback('');setAttachmentManifest(null);setAttachmentBatch(0)
    try {setAttachmentManifest(await loadTeamAttachmentManifest(user.organizationId))}
    catch(e){setSwitchError(e instanceof Error?e.message:'無法讀取附件清冊')}
    finally{setBusy(false)}
  }
  async function exportAttachments() {
    if(!activeManifest||busy||switching||!window.confirm('確定下載本批施工照片及收據原檔？請妥善保存。'))return
    setBusy(true);setSwitchError('');setFeedback('')
    try {
      await downloadTeamAttachmentBatch(activeManifest,attachmentBatch)
      setFeedback('已送出第 '+(attachmentBatch+1)+' 批下載，請確認檔案。')
    } catch(e){setSwitchError(e instanceof Error?e.message:'無法匯出附件')}
    finally{setBusy(false)}
  }

  async function requestClosure() {
    if(!canExport||busy||switching||closureConfirm!==name||!user?.organizationId||!window.confirm('確定申請解散 '+name+'？系統會保留 7 天取消期，這一步不會立即刪除資料。'))return
    setBusy(true);setSwitchError('');setFeedback('')
    try {await requestWorkspaceClosure(user.organizationId);setClosureConfirm('');setFeedback('已建立解散申請。等待期內仍可取消，資料尚未刪除。');await closureQuery.refetch()}
    catch(e){setSwitchError(e instanceof Error?e.message:'無法建立解散申請')}finally{setBusy(false)}
  }
  async function cancelClosure() {
    if(!closureQuery.data?.canCancel||busy||switching||!window.confirm('確定取消團隊解散申請？'))return
    setBusy(true);setSwitchError('');setFeedback('')
    try {await cancelWorkspaceClosure(closureQuery.data.requestId);setFeedback('已取消解散申請，團隊資料維持不變。');await closureQuery.refetch()}
    catch(e){setSwitchError(e instanceof Error?e.message:'無法取消解散申請');await closureQuery.refetch()}finally{setBusy(false)}
  }
  const joined=activeTeams.find(t=>!t.owned)
  const soleLeave=activeTeams.length===1&&joined?.id===user.organizationId&&joined.switchable
  const canLeave=candidate&&Boolean(joined?.membershipId)&&(soleLeave||actualOwner&&activeTeams.some(t=>t.owned&&t.id===user.organizationId))
  async function leave() {
    if(!canLeave||!joined?.membershipId||busy||switching||
      !window.confirm('確定退出 '+(joined.name||'加入的團隊')+'？退出後將無法存取該團隊，既有出勤、帳務與照片仍由原團隊保留。重新加入需要新邀請。'+(soleLeave?'這是唯一團隊，退出後將登出。':'')))return
    setBusy(true);setSwitchError('');setFeedback('')
    try {
      await leaveJoinedWorkspace(joined.membershipId,joined.id)
      if(soleLeave){await endDepartedWorkspaceSession();return}
      setFeedback('已退出團隊，原團隊歷史紀錄仍保留。')
    } catch(e){setSwitchError(e instanceof Error?e.message:'無法確認退出結果，請重新讀取。')}
    finally{await membershipQuery.refetch();setBusy(false)}
  }
  return <div className="stack workspace-detail mock-workspace refined-manage-teams">
    <RefinedTitle title="管理我的團隊" />
    <section className="panel stack">
      <SectionHeading icon="team">{membershipQuery.data?.some(t=>t.id===user.organizationId&&t.owned) ? '我的團隊' : '目前團隊'}</SectionHeading>
      <Link className="refined-team-card is-current" to={owner?'/settings':'/profile'}><span className="workspace-mark">{mark}</span><span><strong>{name}</strong><small>{roleLevelNameOf(user)}</small></span><WorkIcon name="chevron" /></Link>
      {org.error && <small role="alert">無法讀取團隊名稱</small>}
    </section>
    {candidate && candidateTarget && <CandidateWorkspaceReauth busy={switching} onCancel={()=>setCandidateTarget(null)} onSubmit={reauth=>void selectTeam(candidateTarget,reauth)}/>}
          {switching && <p role="status">正在安全切換團隊…</p>}
    {switchError && <p role="alert" className="operation-feedback is-error">{switchError}</p>}

    {formal && <section className="panel stack"><SectionHeading icon="team">團隊成員資格</SectionHeading>
      {membershipQuery.isLoading ? <p role="status">讀取團隊清單中…</p> : membershipQuery.error ? <div className="stack"><p role="alert" className="operation-feedback is-error">無法確認團隊清單，請重新讀取。</p><button type="button" className="btn btn-ghost" onClick={()=>void membershipQuery.refetch()}>重新讀取</button></div> : <>
        {membershipQuery.data?.filter(t=>t.id!==user.organizationId).map(t=><button type="button" key={t.id} className="refined-team-card" disabled={switching||busy||!t.switchable} onClick={()=>void selectTeam(t.id)}><span className="workspace-mark">{t.name?workspaceMark(t.name):'工'}</span><span><strong>{t.name || (t.owned?'我的另一個團隊':'加入的另一個團隊')}</strong><small>{t.role}{!t.switchable?' · 尚未啟用':''}</small></span><WorkIcon name={t.switchable?"chevron":"lock"} /></button>)}
        {membershipQuery.data?.some(t=>t.id===user.organizationId) ? <small className="muted">已擁有 {membershipQuery.data.filter(t=>t.owned).length} / 1 個團隊，已加入 {membershipQuery.data.filter(t=>!t.owned).length} / 1 個團隊。</small> : <p role="alert" className="muted">尚未確認目前團隊的成員資格。</p>}
        <small className="muted">切換團隊會重新登入該團隊身分。LINE 綁定維持原團隊，手機通知請在切換後重新啟用。</small>
      </>}
    </section>}
    {canExport && <section className="panel stack"><SectionHeading icon="team">團隊資料匯出</SectionHeading>
      <p className="muted">僅匯出目前自有團隊的業務紀錄（JSON），含敏感個人及帳務資料，不含照片、附件原檔及登入憑證。請妥善保存。</p>
      <button type="button" className="btn btn-ghost" disabled={busy||switching} onClick={()=>void exportRecords()}>匯出團隊資料（JSON）</button>
      <button type="button" className="btn btn-ghost" disabled={busy||switching} onClick={()=>void listAttachments()}>讀取照片及收據清冊</button>
      {activeManifest && <>
        <p role="status">可匯出 {activeManifest.files.length} 個原檔，共 {batches.length} 批。</p>
        {(activeManifest.blocked_count>0||activeManifest.unregistered_count>0)&&<p role="alert">另有 {activeManifest.blocked_count} 個無法確認的登記附件、{activeManifest.unregistered_count} 個未登記儲存項目。本次不包含，請聯絡平台協助核對。</p>}
        {batches.length>0&&<>
          <label htmlFor="attachment-batch">選擇下載批次</label>
          <select id="attachment-batch" value={attachmentBatch} disabled={busy||switching} onChange={e=>setAttachmentBatch(Number(e.target.value))}>{batches.map((batch,i)=><option key={i} value={i}>第 {i+1} / {batches.length} 批（{batch.length} 個檔案）</option>)}</select>
          <button type="button" className="btn btn-primary" disabled={busy||switching} onClick={()=>void exportAttachments()}>下載這一批（ZIP）</button>
        </>}
      </>}
    </section>}

    {canExport && <section className="panel stack"><SectionHeading icon="team">解散團隊</SectionHeading>
      <p className="muted">解散前必須先完成上方 JSON 與附件清冊匯出。申請後有 7 天等待期，開始執行前可取消。</p>
      {closureQuery.isLoading?<p role="status">讀取解散申請中…</p>:closureQuery.error?<p role="alert">無法讀取解散申請，請稍後重試。</p>:closureQuery.data?<>
        <p role="status">已申請解散，預定最早處理時間：{new Date(closureQuery.data.scheduledFor).toLocaleString('zh-TW')}</p>
        {closureQuery.data.canCancel?<button type="button" className="btn btn-ghost" disabled={busy||switching} onClick={()=>void cancelClosure()}>取消解散申請</button>:<p role="status">團隊解散已開始處理，無法取消。</p>}
      </>:<>
        <label htmlFor="closure-confirm">輸入團隊名稱「{name}」確認</label>
        <input id="closure-confirm" value={closureConfirm} onChange={e=>setClosureConfirm(e.target.value)} autoComplete="off"/>
        <button type="button" className="btn btn-danger" disabled={busy||switching||closureConfirm!==name} onClick={()=>void requestClosure()}>申請解散團隊</button>
      </>}
    </section>}
    {canLeave && <section className="panel stack"><SectionHeading icon="team">退出加入的團隊</SectionHeading>
      <p className="muted">只會退出 {joined?.name||'加入的團隊'}，不會刪除原團隊紀錄。{soleLeave?'退出後將登出，保留原帳號，日後可持新邀請碼登入。':'不影響自己的團隊。'}</p>
      <button type="button" className="btn btn-ghost" disabled={busy||switching} onClick={()=>void leave()}>退出 {joined?.name||'加入的團隊'}</button>
    </section>}
    {candidate && !canLeave && joined && <small className="muted">若仍擁有自己的團隊，請先切換至自有團隊；停權或無法確認的成員資格請聯絡平台。</small>}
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
