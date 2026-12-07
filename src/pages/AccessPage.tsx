import { useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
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
import { toUserMessage } from '@/lib/errors'
import { localDb } from '@/lib/localDb'
import { supabaseRepos } from '@/lib/supabaseRepos'

function FeatureChecklist(props: {
  value: FeatureMap
  onChange: (next: FeatureMap) => void
  disabledKeys?: FeatureKey[]
}) {
  return (
    <div className="stack" style={{ gap: 8 }}>
      {FEATURE_KEYS.map((key) => (
        <label key={key} className="row" style={{ gap: 8 }}>
          <input
            type="checkbox"
            checked={props.value[key]}
            disabled={props.disabledKeys?.includes(key)}
            onChange={(e) =>
              props.onChange({ ...props.value, [key]: e.target.checked })
            }
          />
          <span>{FEATURE_LABELS[key]}</span>
        </label>
      ))}
    </div>
  )
}

export function AccessPage() {
  const { user } = useUser()
  const formal = isFormalMode()
  const queryClient = useQueryClient()
  const isBoss = isBossLike(user)
  const canManageAccounts = hasFeature(user, 'account')

  const [newName, setNewName] = useState('')
  const [newAccount, setNewAccount] = useState('')
  const [createMessage, setCreateMessage] = useState<string | null>(null)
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
  const [overrideUserId, setOverrideUserId] = useState<string | null>(null)
  const [overrideDraft, setOverrideDraft] = useState<FeatureMap>(emptyFeatures())

  const groupsQuery = useQuery({
    queryKey: ['role-groups'],
    enabled: Boolean(user && isBoss),
    queryFn: async () => {
      if (!user) return BUILTIN_ROLE_GROUPS
      if (formal) return supabaseRepos.listRoleGroups(user)
      return localDb.listRoleGroups()
    },
  })

  const directoryQuery = useQuery({
    queryKey: [...userKeys.directory(), 'access'],
    enabled: Boolean(user && canManageAccounts),
    queryFn: async () => {
      if (!user) return []
      if (formal) return supabaseRepos.listOrgProfiles(user)
      return localDb.getUsers()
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
    mutationFn: async () => {
      if (!user || !isBossLike(user)) throw new Error('僅管理員可建立新帳號')
      const name = newName.trim()
      if (!name) throw new Error('請填寫姓名')
      const { loginId } = assertAccountForProvisioning(newAccount)
      if (!formal) {
        throw new Error('示範模式請直接選擇示範身分；正式開帳需連線資料庫')
      }
      return supabaseRepos.createMemberAccount(user, { name, account: loginId })
    },
    onSuccess: (result) => {
      setNewName('')
      setNewAccount('')
      setCreateMessage(result.message)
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
        throw new Error('示範模式不支援刪除帳號')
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
      return formal
        ? supabaseRepos.createRoleGroup(user, input)
        : localDb.createRoleGroup(input)
    },
    onSuccess: () => {
      setCustomName('')
      void queryClient.invalidateQueries({ queryKey: ['role-groups'] })
    },
  })

  const saveGroupFeatures = useMutation({
    mutationFn: async () => {
      if (!user || !editGroupId) throw new Error('尚未選擇身分組')
      return formal
        ? supabaseRepos.updateRoleGroupFeatures(user, editGroupId, editFeatures)
        : localDb.updateRoleGroupFeatures(editGroupId, editFeatures)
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
      return formal
        ? supabaseRepos.setMemberAccess(user, input.targetUserId, {
            roleGroupId: input.group.builtIn ? null : input.group.id,
            roleGroupName: input.group.name,
            accessTemplate: fields.accessTemplate,
            financeAuthorized: fields.financeAuthorized,
            features: input.group.features,
            permissionOverrides: null,
          })
        : localDb.setMemberAccess(user, input.targetUserId, {
            roleGroupId: input.group.id,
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
      if (!user || !overrideUserId) throw new Error('尚未選擇成員')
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
      return formal
        ? supabaseRepos.setMemberAccess(user, overrideUserId, {
            roleGroupId: group.builtIn ? null : group.id,
            roleGroupName: group.name,
            accessTemplate: fields.accessTemplate,
            financeAuthorized: Boolean(member.financeAuthorized),
            features: group.features,
            permissionOverrides: overrides,
          })
        : localDb.setMemberAccess(user, overrideUserId, {
            roleGroupId: group.id,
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
        <strong>帳號與管理</strong>
        <p className="muted" style={{ margin: 0 }}>
          僅管理員可開通新帳號；其他帳號管理操作依既有授權。
        </p>
        <Link to="/profile">回個人中心</Link>
      </div>
    )
  }

  const members = (directoryQuery.data ?? []).filter((m) => {
    if (m.id === user.id) return false
    // Soft-purged shells already filtered in listOrgProfiles; keep belt-and-suspenders.
    if ((m.name ?? '').includes('（已刪除）')) return false
    if (m.accountStatus === 'disabled' && !m.loginId && !m.phone) return false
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
    void createMember.mutateAsync().catch(() => undefined)
  }

  function onDeleteSubmit(e: FormEvent) {
    e.preventDefault()
    setDeleteMessage(null)
    void deleteMember.mutateAsync().catch(() => undefined)
  }

  return (
    <div className="stack fade-up">
      <section className="panel stack">
        <Link to="/profile" className="muted">
          ← 個人中心
        </Link>
        <strong>帳號與管理</strong>
        <p className="muted" style={{ margin: 0, fontSize: '0.9rem' }}>
          協助註冊或刪除帳號。預設密碼與帳號相同，首次登入後須更改密碼。
        </p>
      </section>

      {isBoss ? <section className="panel stack">
        <strong>開通新帳號</strong>
        <form className="stack" onSubmit={onCreateSubmit}>
          <div className="field">
            <label htmlFor="member-name">姓名</label>
            <input
              id="member-name"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="例如：阿明"
              required
            />
          </div>
          <div className="field">
            <label htmlFor="member-account">帳號（電話或自訂，至少 6 碼）</label>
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
            disabled={createMember.isPending}
          >
            {createMember.isPending ? '建立中…' : '建立帳號'}
          </button>
        </form>
        {createMember.error ? (
          <p style={{ color: 'var(--danger)', margin: 0 }}>
            {toUserMessage(createMember.error)}
          </p>
        ) : null}
        {createMessage ? (
          <p className="muted" style={{ margin: 0 }}>
            {createMessage}
          </p>
        ) : null}
      </section> : null}

      <section className="panel stack">
        <strong>刪除帳號</strong>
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
      </section>

      {isBoss ? (
        <>
          <section className="panel stack">
            <strong>權限／身分組</strong>
            <p className="muted" style={{ margin: 0, fontSize: '0.9rem' }}>
              主要管理員帳號不可被刪除或降權。職等分為管理員、主管、師傅；管理員具完整管理權限並可自審，主管具營運核准權但不含敏感財務與帳號管理，師傅以現場作業為主。
            </p>
          </section>

          <section className="panel stack">
            <strong>建立身分組</strong>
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
            <strong>既有身分組</strong>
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

          <section className="panel stack">
            <strong>套用到成員／個人覆寫</strong>
            {members.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>
                尚無其他成員
              </p>
            ) : (
              members.map((m) => {
                const eff = effectiveFeatures(m)
                return (
                  <div key={m.id} className="site-link stack">
                    <div className="row between">
                      <strong style={{ margin: 0 }}>{m.name}</strong>
                      <span className="badge steel">
                        {roleLevelNameOf(m)}
                      </span>
                    </div>
                    <p className="muted" style={{ margin: 0, fontSize: '0.85rem' }}>
                      有效權限：
                      {FEATURE_KEYS.filter((k) => eff[k])
                        .map((k) => FEATURE_LABELS[k])
                        .join('、') || '無'}
                    </p>
                    <div className="field">
                      <label htmlFor={`assign-${m.id}`}>指定身分組</label>
                      <select
                        id={`assign-${m.id}`}
                        defaultValue=""
                        disabled={assignAccess.isPending}
                        onChange={(e) => {
                          const group = groups.find((g) => g.id === e.target.value)
                          if (!group) return
                          void assignAccess
                            .mutateAsync({ targetUserId: m.id, group })
                            .catch(() => undefined)
                          e.target.value = ''
                        }}
                      >
                        <option value="" disabled>
                          選擇身分組…
                        </option>
                        {groups.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.name}
    
                          </option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => {
                        setOverrideUserId(m.id)
                        setOverrideDraft(effectiveFeatures(m))
                      }}
                    >
                      調整個人權限覆寫
                    </button>
                    {overrideUserId === m.id ? (
                      <div className="stack">
                        <p
                          className="muted"
                          style={{ margin: 0, fontSize: '0.85rem' }}
                        >
                          勾選＝允許。與身分組不同的項目會存成個人覆寫。
                        </p>
                        <FeatureChecklist
                          value={overrideDraft}
                          onChange={setOverrideDraft}
                        />
                        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="btn btn-primary"
                            disabled={saveOverrides.isPending}
                            onClick={() =>
                              void saveOverrides
                                .mutateAsync()
                                .catch(() => undefined)
                            }
                          >
                            {saveOverrides.isPending
                              ? '儲存中…'
                              : '儲存個人覆寫'}
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost"
                            onClick={() => setOverrideUserId(null)}
                          >
                            取消
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                )
              })
            )}
            {assignAccess.error || saveOverrides.error ? (
              <p style={{ color: 'var(--danger)', margin: 0 }}>
                {toUserMessage(assignAccess.error || saveOverrides.error)}
              </p>
            ) : null}
          </section>
        </>
      ) : null}
    </div>
  )
}
