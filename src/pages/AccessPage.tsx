import { WorkIcon, type WorkIconName } from '@/components/WorkIcon'
import { RefinedTitle, SectionHeading, RefinedDisclosure } from '@/components/RefinedPage'
import { useMemo, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  FEATURE_KEYS,
  FEATURE_LABELS,
  effectiveFeatures,
  emptyFeatures,
  hasFeature,
  type FeatureKey,
  type FeatureMap,
} from '@/domain/featureAccess'
import { assertAccountForProvisioning } from '@/domain/loginIdentity'
import {
  BUILTIN_ROLE_GROUPS,
  ROLE_GROUP_TEMPLATE_LABELS,
  isBossLike,
  roleLevelNameOf,
  templateToAccessFields,
  type RoleGroupDefinition,
  type RoleGroupTemplate,
} from '@/domain/roleGroups'
import { useUser, userKeys } from '@/hooks/useUser'
import { isFormalMode } from '@/lib/dataMode'
import { isCanonicalWorkspaceCandidate } from '@/lib/supabaseConfig'
import { toUserMessage } from '@/lib/errors'
import { supabaseRepos } from '@/lib/supabaseRepos'

function FeatureChecklist(props: {
  value: FeatureMap
  onChange: (next: FeatureMap) => void
  disabledKeys?: FeatureKey[]
}) {
  const icons: Record<FeatureKey, WorkIconName> = {sites:'site', attendance:'clock', photos:'camera', todos:'checklist', quotes:'document', expenses:'wallet', approve:'check', account:'team', site_delete:'trash'}
  return <div className="refined-feature-list">{FEATURE_KEYS.map(key => <label key={key} className="refined-feature-row"><span className="refined-section-icon"><WorkIcon name={icons[key]} /></span><span><strong>{FEATURE_LABELS[key]}</strong></span><input className="refined-toggle-input" type="checkbox" role="switch" checked={props.value[key]} disabled={props.disabledKeys?.includes(key)} onChange={e=>props.onChange({...props.value,[key]:e.target.checked})}/><span className="refined-toggle-track" aria-hidden="true" /></label>)}</div>

}

export function AccessPage() {
  const [searchParams] = useSearchParams()
  const viewingMembers = searchParams.get('view') === 'members'
  const { user } = useUser()
  const formal = isFormalMode()
  const candidate = isCanonicalWorkspaceCandidate()
  const queryClient = useQueryClient()
  const isBoss = isBossLike(user)
  const canManageAccounts = hasFeature(user, 'account')

  const [newName, setNewName] = useState('')
  const [newAccount, setNewAccount] = useState('')
  const [opening, setOpening] = useState<{actorId:string;id:string;name:string;account:string} | null>(null)
  const [recoveryInput, setRecoveryInput] = useState<{actorId:string;id:string} | null>(null)
  const recoveryId = recoveryInput?.actorId===user?.id ? recoveryInput?.id ?? '' : ''
  const [createMessage, setCreateMessage] = useState<{actorId:string;message:string} | null>(null)
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null)
  const [deleteConfirmName, setDeleteConfirmName] = useState('')
  const [deleteMessage, setDeleteMessage] = useState<string | null>(null)

  const [customName, setCustomName] = useState('')
  const [customTemplate, setCustomTemplate] =
    useState<RoleGroupTemplate>('member')
  const [draftFeatures, setDraftFeatures] = useState<FeatureMap>(
    () => templateToAccessFields('member').features,
  )
  const [editGroupId, setEditGroupId] = useState<string | null>(null)
  const [editFeatures, setEditFeatures] = useState<FeatureMap>(emptyFeatures())
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null)
  const [selectedGroup, setSelectedGroup] = useState('')
  const [accessMessage, setAccessMessage] = useState('')
  const [overrideUserId, setOverrideUserId] = useState<string | null>(null)
  const [overrideDraft, setOverrideDraft] = useState<FeatureMap>(emptyFeatures())

  const groupsQuery = useQuery({
    queryKey: ['role-groups'],
    enabled: Boolean(user && isBoss),
    queryFn: async () => {
      if (!user) return BUILTIN_ROLE_GROUPS
      return supabaseRepos.listRoleGroups(user)
    },
  })

  const directoryQuery = useQuery({
    queryKey: [...userKeys.directory(), 'access'],
    enabled: Boolean(user && canManageAccounts),
    queryFn: async () => {
      if (!user) return []
      return supabaseRepos.listOrgProfiles(user)
    },
  })

  const groups = useMemo(() => {
    const custom = groupsQuery.data ?? []
    const ids = new Set(custom.map((g) => g.id))
    return [
      ...BUILTIN_ROLE_GROUPS.filter((g) => !ids.has(g.id)),
      ...custom,
    ]
  }, [groupsQuery.data])

  const createMember = useMutation({
    gcTime: 0,
    mutationFn: async (attempt: {openingId?:string;recover?:boolean;name?:string;account?:string}) => {
      if (!user || !isBossLike(user)) throw new Error('僅管理員可建立新帳號')
      const name = (attempt.name ?? newName).trim()
      if (!name) throw new Error('請填寫姓名')
      const { loginId } = assertAccountForProvisioning(attempt.account ?? newAccount)
      if (!formal) {
        throw new Error('系統連線設定異常，無法開通帳號')
      }
      const result = await supabaseRepos.createMemberAccount(user, { name, account: loginId, openingId:attempt.openingId,recover:attempt.recover })
      return { ...result, actorId: user.id }
    },
    onSuccess: (result) => {
      setNewName('')
      setNewAccount('')
      setOpening(null)
      setRecoveryInput(null)
      setCreateMessage({actorId:result.actorId,message:result.message})
      void queryClient.invalidateQueries({ queryKey: userKeys.directory() })
      void directoryQuery.refetch()
    },
  })

  const deleteMember = useMutation({
    mutationFn: async () => {
      if (!user || !deleteTargetId) throw new Error('尚未選擇要刪除的帳號')
      const target = (directoryQuery.data ?? []).find((m) => m.id === deleteTargetId)
      if (!target) throw new Error('找不到要刪除的帳號')
      if (target.role === 'boss') throw new Error('不可刪除主要管理員帳號')
      const confirmName = deleteConfirmName.trim()
      if (!confirmName) throw new Error('請填寫被刪除者姓名以確認')
      if (confirmName !== target.name.trim()) {
        throw new Error('姓名不符，請輸入被刪除者正確姓名')
      }
      if (!formal) {
        throw new Error('系統連線設定異常，無法刪除帳號')
      }
      return supabaseRepos.deleteMemberAccount(user, {
        targetUserId: target.id,
        confirmName,
      })
    },
    onSuccess: (result) => {
      setDeleteTargetId(null)
      setDeleteConfirmName('')
      setDeleteMessage(result.message)
      void queryClient.invalidateQueries({ queryKey: userKeys.directory() })
      void queryClient.invalidateQueries({ queryKey: ['team'] })
      void queryClient.invalidateQueries({ queryKey: ['site-members'] })
      void queryClient.invalidateQueries({ queryKey: ['org-users-for-sites'] })
      void directoryQuery.refetch()
    },
  })

  const createGroup = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error('尚未登入')
      const name = customName.trim()
      if (!name) throw new Error('請輸入身分組名稱')
      const fields = templateToAccessFields(customTemplate)
      const input: Omit<RoleGroupDefinition, 'id' | 'builtIn'> = {
        name,
        template: customTemplate,
        financeAuthorized: fields.financeAuthorized,
        features: draftFeatures,
      }
      return supabaseRepos.createRoleGroup(user, input)
    },
    onSuccess: () => {
      setCustomName('')
      void queryClient.invalidateQueries({ queryKey: ['role-groups'] })
    },
  })

  const saveGroupFeatures = useMutation({
    mutationFn: async () => {
      if (!user || !editGroupId) throw new Error('尚未選擇身分組')
      return supabaseRepos.updateRoleGroupFeatures(user, editGroupId, editFeatures)
    },
    onSuccess: () => {
      setEditGroupId(null)
      void queryClient.invalidateQueries({ queryKey: ['role-groups'] })
    },
  })

  const assignAccess = useMutation({
    mutationFn: async (input: {
      targetUserId: string
      group: RoleGroupDefinition
    }) => {
      if (!user) throw new Error('尚未登入')
      if (!isBossLike(user)) {
        throw new Error('僅管理員可指派職等／身分組')
      }
      const fields = templateToAccessFields(input.group.template)
      return supabaseRepos.setMemberAccess(user, input.targetUserId, {
            roleGroupId: input.group.builtIn ? null : input.group.id,
            roleGroupName: input.group.name,
            accessTemplate: fields.accessTemplate,
            financeAuthorized: fields.financeAuthorized,
            features: input.group.features,
            permissionOverrides: null,
          })
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: userKeys.directory() })
      void directoryQuery.refetch()
    },
  })

  const saveOverrides = useMutation({
    mutationFn: async () => {
      if (!user || !isBossLike(user) || !overrideUserId) throw new Error('無權修改或尚未選擇成員')
      const member = (directoryQuery.data ?? []).find((m) => m.id === overrideUserId)
      if (!member) throw new Error('找不到成員')
      const group =
        groups.find((g) => g.id === member.roleGroupId) ||
        groups.find((g) => g.name === member.roleGroupName) ||
        BUILTIN_ROLE_GROUPS.find(
          (g) =>
            g.template ===
            (member.accessTemplate === 'owner'
              ? 'owner'
              : member.accessTemplate === 'admin'
                ? 'admin'
                : 'member'),
        )!
      const fields = templateToAccessFields(group.template)
      const base = effectiveFeatures({
        role: member.role,
        accessTemplate: member.accessTemplate,
        features: group.features,
      })
      const overrides: Partial<FeatureMap> = {}
      for (const key of FEATURE_KEYS) {
        if (overrideDraft[key] !== base[key]) overrides[key] = overrideDraft[key]
      }
      return supabaseRepos.setMemberAccess(user, overrideUserId, {
            roleGroupId: group.builtIn ? null : group.id,
            roleGroupName: group.name,
            accessTemplate: fields.accessTemplate,
            financeAuthorized: Boolean(member.financeAuthorized),
            features: group.features,
            permissionOverrides: overrides,
          })
    },
    onSuccess: () => {
      setOverrideUserId(null)
      void queryClient.invalidateQueries({ queryKey: userKeys.directory() })
      void directoryQuery.refetch()
    },
  })

  if (!user) return <div className="empty">請先登入</div>
  if (!canManageAccounts) {
    return (
      <div className="panel stack">
        <strong className="workspace-icon-heading"><span className="workspace-menu-icon"><WorkIcon name="shield" /></span><span>帳號與管理</span></strong>
        <p className="muted" style={{ margin: 0 }}>
          僅管理員可開通新帳號；其他帳號管理操作依既有授權。
        </p>
        <Link to="/profile">回個人中心</Link>
      </div>
    )
  }

  const members = (directoryQuery.data ?? []).filter((m) => {
    if (m.organizationId !== user.organizationId || m.id === user.id) return false
    // Soft-purged shells already filtered in listOrgProfiles; keep belt-and-suspenders.
    if ((m.name ?? '').includes('（已刪除）')) return false
    return true
  })
  const deletableMembers = members.filter((m) => m.role !== 'boss')
  const deleteTarget = deletableMembers.find((m) => m.id === deleteTargetId) ?? null
  const deleteNameMatches =
    Boolean(deleteTarget) &&
    deleteConfirmName.trim() === (deleteTarget?.name.trim() ?? '')

  function onCreateSubmit(e: FormEvent) {
    e.preventDefault()
    setCreateMessage(null)
    if(candidate && user){
      const id=crypto.randomUUID()
      const attempt={actorId:user.id,id,name:newName,account:newAccount}
      setOpening(attempt)
      setRecoveryInput({actorId:user.id,id})
      void createMember.mutateAsync({openingId:id,name:attempt.name,account:attempt.account}).catch(() => undefined)
    }else void createMember.mutateAsync({}).catch(() => undefined)
  }

  function onDeleteSubmit(e: FormEvent) {
    e.preventDefault()
    setDeleteMessage(null)
    void deleteMember.mutateAsync().catch(() => undefined)
  }

  const accessReady = directoryQuery.isSuccess && !directoryQuery.isFetching && groupsQuery.isSuccess && !groupsQuery.isFetching
  const selectedMember = members.find(m => m.id === selectedMemberId)
  if (isBoss && selectedMember) {
    const currentGroup = groups.find(g=>g.id===selectedMember.roleGroupId) || groups.find(g=>g.name===selectedMember.roleGroupName) || groups.find(g=>g.template===selectedMember.accessTemplate && g.builtIn)
    const chosen = groups.find(g=>g.id===selectedGroup)
    return <div className="stack fade-up workspace-detail mock-workspace refined-access">
      <div className="refined-title"><button className="refined-back" type="button" aria-label="返回成員清單" disabled={assignAccess.isPending||saveOverrides.isPending} onClick={()=>{setSelectedMemberId(null);setOverrideUserId(null);setSelectedGroup('');setAccessMessage('');assignAccess.reset();saveOverrides.reset()}}><WorkIcon name="back" /></button><h1>權限設定</h1></div>
      <section className="panel refined-identity"><span className="refined-avatar">{Array.from(selectedMember.name || '師')[0]}</span><div><strong>{selectedMember.name}</strong><small>帳號：{selectedMember.loginId || selectedMember.phone || '未設定'}</small><span className="badge steel">{roleLevelNameOf(selectedMember)}</span></div></section>
      {accessMessage && <p role="status" className="operation-feedback is-success">{accessMessage}</p>}
      {groupsQuery.error || directoryQuery.error ? <p role="alert" className="operation-feedback is-error">{toUserMessage(groupsQuery.error || directoryQuery.error)}，請重新整理。</p> : null}
      <section className="panel stack"><SectionHeading icon="team">角色設定</SectionHeading>
        <div className="field refined-inline-field"><label htmlFor="selected-member-role">身分組</label><select id="selected-member-role" value={selectedGroup || currentGroup?.id || ''} disabled={!accessReady||assignAccess.isPending||saveOverrides.isPending||overrideUserId!==null||selectedMember.role==='boss'} onChange={e=>setSelectedGroup(e.target.value)}><option value="" disabled>選擇身分組</option>{groups.map(g=><option key={g.id} value={g.id}>{g.builtIn && g.template==='admin' ? '管理員' : g.name}</option>)}</select></div>
        {selectedGroup && chosen && selectedGroup!==currentGroup?.id && <button className="btn btn-primary" disabled={!accessReady||assignAccess.isPending} type="button" onClick={()=>{setAccessMessage('');if(window.confirm('確認將 '+selectedMember.name+' 的角色改為 '+(chosen.template==='admin'?'管理員':chosen.name)+'？原有個別覆寫權限會重設。'))void assignAccess.mutateAsync({targetUserId:selectedMember.id,group:chosen}).then(()=>{setSelectedGroup('');setAccessMessage('角色已儲存')}).catch(()=>undefined)}}>{assignAccess.isPending?'儲存中…':'儲存角色'}</button>}
        {assignAccess.error && <p role="alert">{toUserMessage(assignAccess.error)}</p>}
      </section>
      <section className="panel stack"><SectionHeading icon="settings">權限設定</SectionHeading>
        {selectedMember.role==='boss' || selectedMember.accessTemplate==='owner' ? <p className="muted">此角色具完整權限，不可由個人覆寫降低。</p> : <>
        <FeatureChecklist value={overrideUserId===selectedMember.id ? overrideDraft : effectiveFeatures(selectedMember)} disabledKeys={!accessReady||selectedGroup && selectedGroup!==currentGroup?.id||saveOverrides.isPending||assignAccess.isPending ? [...FEATURE_KEYS] : undefined} onChange={next=>{setOverrideUserId(selectedMember.id);setOverrideDraft(next)}}/>
        <button className="btn btn-primary" type="button" disabled={!accessReady||overrideUserId!==selectedMember.id||saveOverrides.isPending||assignAccess.isPending} onClick={()=>{setAccessMessage('');void saveOverrides.mutateAsync().then(()=>setAccessMessage('權限已儲存')).catch(()=>undefined)}}>{saveOverrides.isPending?'儲存中…':'儲存權限'}</button>
        {overrideUserId===selectedMember.id && <button className="btn btn-ghost" type="button" disabled={saveOverrides.isPending} onClick={()=>setOverrideUserId(null)}>取消修改</button>}
        </>}
        {saveOverrides.error && <p role="alert">{toUserMessage(saveOverrides.error)}</p>}
      </section>
    </div>
  }

  return (
    <div className="stack fade-up workspace-detail mock-workspace refined-access">
      <RefinedTitle title={viewingMembers ? "團隊成員" : "帳號與管理"} back="/manage-teams" />
      {!viewingMembers && isBoss && (!candidate || user.role === 'boss') ? <section className="panel stack">
        <strong className="workspace-icon-heading"><span className="workspace-menu-icon"><WorkIcon name="person" /></span><span>開通新帳號</span></strong>
        {user.role === 'boss' && <p className="muted">已有帳號的成員請使用 <Link to="/manage-teams">團隊邀請碼</Link>。</p>}
        <form className="stack refined-create-member" onSubmit={onCreateSubmit}>
          <div className="field">
            <label htmlFor="member-name">姓名 <span className="required-mark">*</span></label>
            <input
              id="member-name"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="例如：阿明"
              required
            />
          </div>
          <div className="field">
            <label htmlFor="member-account">帳號 <span className="required-mark">*</span></label>
            <input
              id="member-account"
              type="text"
              autoComplete="off"
              value={newAccount}
              onChange={(e) => setNewAccount(e.target.value)}
              placeholder="電話或自訂帳號"
              required
              minLength={6}
            />
          </div>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={createMember.isPending || Boolean(candidate && opening?.actorId===user.id && opening.account.trim().toLowerCase()===newAccount.trim().toLowerCase())}
          >
            {createMember.isPending ? '建立中…' : '建立帳號'}
          </button>
        </form>
        {candidate && user && <div className="field">
          <label htmlFor="opening-recovery-id">開通中斷確認（原姓名、帳號及識別碼）</label>
          <input id="opening-recovery-id" autoComplete="off" value={opening?.actorId===user.id ? opening.id : recoveryId} disabled={createMember.isPending}
            onChange={e=>{setOpening(null);setRecoveryInput({actorId:user.id,id:e.target.value})}} placeholder="原開通識別碼" />
          <p className="muted">若開通中斷，請保存本次識別碼並使用原姓名與帳號確認。此操作不重設密碼或建立第二個帳號。</p>
          <button type="button" className="btn" disabled={createMember.isPending||!(opening?.actorId===user.id?opening.id:recoveryId).trim()}
            onClick={()=>{setCreateMessage(null);const prior=opening?.actorId===user.id?opening:null;void createMember.mutateAsync({
              openingId:(prior?.id??recoveryId).trim(),recover:true,name:prior?.name??newName,account:prior?.account??newAccount
            }).catch(()=>undefined)}}>確認原開通</button>
        </div>}
        {createMember.error ? (
          <p style={{ color: 'var(--danger)', margin: 0 }}>
            {toUserMessage(createMember.error)}
          </p>
        ) : null}
        {createMessage && createMessage.actorId === user.id ? (
          <p className="muted" style={{ margin: 0 }}>
            {createMessage.message}
          </p>
        ) : null}
      </section> : null}

      <section className="panel stack refined-member-list">
        <SectionHeading icon="team">團隊成員（{directoryQuery.isSuccess && !directoryQuery.error ? members.length+1 : '—'} 人）</SectionHeading>
        {directoryQuery.isLoading && <p role="status">載入中…</p>}
        {isBoss && groupsQuery.error && <p role="alert">{toUserMessage(groupsQuery.error)}</p>}
        {directoryQuery.error && <p role="alert">{toUserMessage(directoryQuery.error)}</p>}
        {[user,...members].map(m=><button key={m.id} type="button" className="refined-member-row" disabled={!accessReady||!isBoss||m.id===user.id||m.role==='boss'} onClick={()=>{setSelectedMemberId(m.id);setSelectedGroup('');setOverrideUserId(null);setAccessMessage('');setOverrideDraft(effectiveFeatures(m))}}><span className="refined-avatar">{Array.from(m.name || '師')[0]}</span><strong>{m.name}</strong><span className="badge steel">{roleLevelNameOf(m)}</span>{m.id!==user.id && <span className={`badge ${m.accountStatus==='disabled'?'cancel':'ok'}`}>{m.accountStatus==='disabled'?'停用':'啟用'}</span>}<WorkIcon name="chevron" /></button>)}
      </section>

      {candidate ? <section className="panel stack"><p className="muted">停用成員僅影響本團隊，不刪除共用登入帳號或歷史紀錄。</p><Link className="btn btn-ghost" to="/profile">管理成員帳號狀態</Link></section> : <RefinedDisclosure icon="trash" title="刪除帳號" description="須再次確認姓名">
        <p className="muted" style={{ margin: 0, fontSize: '0.9rem' }}>
          刪除前需再次確認，並正確填寫被刪除者姓名。不可刪除主要管理員帳號。
        </p>
        {deletableMembers.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            尚無可刪除的成員
          </p>
        ) : (
          deletableMembers.map((m) => (
            <div key={m.id} className="site-link stack">
              <div className="row between" style={{ gap: 8 }}>
                <div>
                  <strong style={{ margin: 0 }}>{m.name}</strong>
                  <p className="muted" style={{ margin: 0, fontSize: '0.85rem' }}>
                    {m.loginId || m.phone || '未設定帳號'} ·{' '}
                    {m.accountStatus === 'disabled' ? '停用' : '啟用'}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => {
                    setDeleteMessage(null)
                    setDeleteTargetId(m.id)
                    setDeleteConfirmName('')
                  }}
                >
                  刪除
                </button>
              </div>
              {deleteTargetId === m.id ? (
                <form className="stack" onSubmit={onDeleteSubmit}>
                  <p style={{ margin: 0, color: 'var(--danger)', fontSize: '0.9rem' }}>
                    確定刪除「{m.name}」？請在下方輸入姓名以確認。
                  </p>
                  <div className="field">
                    <label htmlFor={`delete-confirm-${m.id}`}>
                      被刪除者姓名（請輸入：{m.name}）
                    </label>
                    <input
                      id={`delete-confirm-${m.id}`}
                      value={deleteConfirmName}
                      onChange={(e) => setDeleteConfirmName(e.target.value)}
                      autoComplete="off"
                      required
                    />
                  </div>
                  <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="submit"
                      className="btn btn-primary"
                      disabled={deleteMember.isPending || !deleteNameMatches}
                    >
                      {deleteMember.isPending ? '刪除中…' : '確認刪除'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => {
                        setDeleteTargetId(null)
                        setDeleteConfirmName('')
                      }}
                    >
                      取消
                    </button>
                  </div>
                </form>
              ) : null}
            </div>
          ))
        )}
        {deleteMember.error ? (
          <p style={{ color: 'var(--danger)', margin: 0 }}>
            {toUserMessage(deleteMember.error)}
          </p>
        ) : null}
        {deleteMessage ? (
          <p className="muted" style={{ margin: 0 }}>
            {deleteMessage}
          </p>
        ) : null}
      </RefinedDisclosure>}

      {isBoss ? (
        <>
          <RefinedDisclosure icon="shield" title="進階身分組管理" description="管理現有身分組與功能權限">
          <section className="panel stack">
            <strong className="workspace-icon-heading"><span className="workspace-menu-icon"><WorkIcon name="plus" /></span><span>建立身分組</span></strong>
            <div className="field">
              <label htmlFor="rg-name">名稱</label>
              <input
                id="rg-name"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder="例如：夜班主管、資深師傅"
              />
            </div>
            <div className="field">
              <label htmlFor="rg-template">權限模板</label>
              <select
                id="rg-template"
                value={customTemplate}
                onChange={(e) => {
                  const t = e.target.value as RoleGroupTemplate
                  setCustomTemplate(t)
                  setDraftFeatures(templateToAccessFields(t).features)
                }}
              >
                {(Object.keys(ROLE_GROUP_TEMPLATE_LABELS) as RoleGroupTemplate[]).filter((template) => template !== 'finance')
                  .filter((t) => t === 'admin' || t === 'member')
                  .map((t) => (
                    <option key={t} value={t}>
                      {ROLE_GROUP_TEMPLATE_LABELS[t]}
                    </option>
                  ))}
              </select>
            </div>
            <strong style={{ fontSize: '0.95rem' }}>功能權限</strong>
            <FeatureChecklist value={draftFeatures} onChange={setDraftFeatures} />
            <button
              type="button"
              className="btn btn-primary"
              disabled={createGroup.isPending}
              onClick={() => void createGroup.mutateAsync().catch(() => undefined)}
            >
              {createGroup.isPending ? '建立中…' : '新增身分組'}
            </button>
            {createGroup.error ? (
              <p style={{ color: 'var(--danger)', margin: 0 }}>
                {toUserMessage(createGroup.error)}
              </p>
            ) : null}
          </section>

          <section className="panel stack">
            <strong className="workspace-icon-heading"><span className="workspace-menu-icon"><WorkIcon name="team" /></span><span>既有身分組</span></strong>
            {groups.map((g) => (
              <div key={g.id} className="site-link stack">
                <div className="row between">
                  <strong style={{ margin: 0 }}>{g.name}</strong>
                  <span className="badge steel">
                    {ROLE_GROUP_TEMPLATE_LABELS[g.template]}
                  </span>
                </div>
                <p className="muted" style={{ margin: 0, fontSize: '0.85rem' }}>
                  {g.template === 'owner'
                    ? '管理員完整權限（結案、審核、帳號與敏感管理功能等）；不可在此改功能清單'
                    : FEATURE_KEYS.filter((k) => g.features[k])
                        .map((k) => FEATURE_LABELS[k])
                        .join('、') || '無開啟功能'}
                </p>
                {g.template === 'owner' ? null : (
                  <>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => {
                        setEditGroupId(g.id)
                        setEditFeatures({ ...g.features })
                      }}
                    >
                      調整功能權限
                    </button>
                    {editGroupId === g.id ? (
                      <div className="stack">
                        <FeatureChecklist
                          value={editFeatures}
                          onChange={setEditFeatures}
                        />
                        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="btn btn-primary"
                            disabled={saveGroupFeatures.isPending}
                            onClick={() =>
                              void saveGroupFeatures
                                .mutateAsync()
                                .catch(() => undefined)
                            }
                          >
                            {saveGroupFeatures.isPending
                              ? '儲存中…'
                              : '儲存身分組權限'}
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost"
                            onClick={() => setEditGroupId(null)}
                          >
                            取消
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            ))}
          </section>

          </RefinedDisclosure>
        </>
      ) : null}
    </div>
  )
}
