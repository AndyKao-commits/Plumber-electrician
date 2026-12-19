import { usePlatformOperator } from '@/hooks/usePlatformOperator'
import { useWorkspaceOrganization } from '@/hooks/useWorkspaceOrganization'
import { previewOrganizationName, previewTeamsEnabled, renamePreviewOrganization } from '@/lib/workspacePreviewTeams'
import { WorkIcon } from '@/components/WorkIcon'
import { RefinedTitle, RefinedDisclosure } from '@/components/RefinedPage'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { isBossLike } from '@/domain/roleGroups'
import { useExpenseCategories } from '@/hooks/useExpenseCategories'
import { useOrgSpendSettings } from '@/hooks/useOrgSpendSettings'
import { useTemporaryLocations } from '@/hooks/useTemporaryLocations'
import { useSites } from '@/hooks/useSites'
import { selectAccountingSites } from '@/domain/siteStatus'
import { useUser } from '@/hooks/useUser'
import { supabase } from '@/lib/supabase'
import { isFormalMode } from '@/lib/dataMode'
import { supabaseRepos } from '@/lib/supabaseRepos'
import { beginOnlineOperation } from '@/lib/onlineOperation'

export function SettingsPage() {
  const { user } = useUser()
  const queryClient = useQueryClient()
  const formal = isFormalMode()
  const {
    settings,
    isLoading,
    error,
    updateSettings,
    isUpdating,
    updateError,
  } = useOrgSpendSettings(user)
  const isBoss = isBossLike(user)
  const platformOperator = usePlatformOperator(user)
  const { sites } = useSites()
  const openSites = selectAccountingSites(sites)
  const {
    categories,
    isLoading: categoriesLoading,
    error: categoriesError,
    createCategory,
    isCreating,
    createError,
    updateCategory,
    swapCategoryOrder,
    isUpdating: isUpdatingCategory,
    updateError: categoryUpdateError,
  } = useExpenseCategories(user, { includeInactive: true })
  const [showMergedLocations, setShowMergedLocations] = useState(false)
  const [deletingTemporaryLocation, setDeletingTemporaryLocation] = useState<string | null>(null)
  const temporaryDeleteLock = useRef(false)
  const [temporaryDeleteMessage, setTemporaryDeleteMessage] = useState('')
  const [temporaryDeleteError, setTemporaryDeleteError] = useState('')
  const {
    deleteTemporaryLocation,
    temporaryLocations,
    isLoadingTemporaryLocations,
    temporaryLocationsError,
    updateTemporaryLocation,
    isUpdatingTemporaryLocation,
    updateTemporaryLocationError,
    mergeTemporaryLocation,
    isMergingTemporaryLocation,
    mergeTemporaryLocationError,
  } = useTemporaryLocations(user, {
    includeInactive: true,
    includeMerged: showMergedLocations,
  })

  const categoryMoveLock = useRef(false)
  const [reportThreshold, setReportThreshold] = useState('')
  const [organizationName, setOrganizationName] = useState('')
  const [organizationSaved, setOrganizationSaved] = useState(false)
  const [saved, setSaved] = useState(false)
  const [newCategoryName, setNewCategoryName] = useState('')
  const [newCategoryIcon, setNewCategoryIcon] = useState('')
  const [temporaryMergeTargets, setTemporaryMergeTargets] = useState<Record<string, string>>({})
  const [lineRichMenuKind, setLineRichMenuKind] = useState<'visitor' | 'staff'>('staff')
  const [lineRichMenuImage, setLineRichMenuImage] = useState<File | null>(null)
  const [lineRichMenuBusy, setLineRichMenuBusy] = useState(false)
  const lineRichMenuLock = useRef(false)
  const [lineRichMenuResult, setLineRichMenuResult] = useState<string | null>(null)
  const [lineRichMenuError, setLineRichMenuError] = useState<string | null>(null)

  const organizationQuery = useWorkspaceOrganization(user, formal)
  const renameOrganizationMutation = useMutation({
    mutationFn: () => formal ? supabaseRepos.renameCurrentOrganization(organizationName) : Promise.resolve(renamePreviewOrganization(user!.organizationId, organizationName)),
    onSuccess: () => {
      setOrganizationSaved(true)
      void queryClient.invalidateQueries({ queryKey: ['organization', user?.organizationId] })
    },
  })

  useEffect(() => {
    setReportThreshold(String(settings.reportReviewThresholdNtd))
  }, [settings])

  useEffect(() => {
    if (organizationQuery.data?.name) {
      setOrganizationName(organizationQuery.data.name)
    }
  }, [organizationQuery.data?.name])

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setSaved(false)
    await updateSettings({
      reportReviewThresholdNtd: Number(reportThreshold),
    })
    setSaved(true)
  }

  async function addCategory(event: FormEvent) {
    event.preventDefault()
    await createCategory({ name: newCategoryName, icon: newCategoryIcon || null })
    setNewCategoryName('')
    setNewCategoryIcon('')
  }

  async function renameCategory(id: string, currentName: string) {
    const name = window.prompt('修改支出分類名稱', currentName)?.trim()
    if (!name || name === currentName) return
    await updateCategory({ id, name })
  }

  async function editIcon(id: string, currentIcon: string | null) {
    const icon = window.prompt('分類圖示（可留空）', currentIcon ?? '')
    if (icon === null) return
    await updateCategory({ id, icon: icon.trim() || null })
  }

  async function moveCategory(index: number, direction: -1 | 1) {
    const otherIndex = index + direction
    if (otherIndex < 0 || otherIndex >= categories.length) return
    const current = categories[index]
    const other = categories[otherIndex]
    if (categoryMoveLock.current || isUpdatingCategory) return
    categoryMoveLock.current = true
    try {
      await swapCategoryOrder({ first: current, second: other })
    } catch {
      window.alert('排序操作尚未確認完成，請重新整理確認目前排序後再操作。')
    } finally { categoryMoveLock.current = false }
  }

  async function removeTemporaryLocation(id: string) {
    if (temporaryDeleteLock.current || isUpdatingTemporaryLocation || isMergingTemporaryLocation) return
    temporaryDeleteLock.current = true
    setDeletingTemporaryLocation(id)
    setTemporaryDeleteMessage('')
    setTemporaryDeleteError('')
    try {
      const result = await deleteTemporaryLocation(id, message => window.confirm(message))
      if (result) setTemporaryDeleteMessage(result.storagePending
        ? '暫存地點及帳務已刪除，部分附件尚待確認。請至工地頁的待清除附件手動處理。'
        : '暫存地點及專屬關聯資料已刪除。')
    } catch (error) {
      setTemporaryDeleteError(error instanceof Error ? error.message : '刪除結果未確認，請重新整理')
    } finally {
      temporaryDeleteLock.current = false
      setDeletingTemporaryLocation(null)
    }
  }

  async function createLineRichMenu() {
    if (lineRichMenuLock.current) return
    if (!supabase) {
      setLineRichMenuError('尚未設定 Supabase')
      return
    }
    if (!lineRichMenuImage) {
      setLineRichMenuError('請先選擇圖文選單圖片')
      return
    }
    if (!['image/png', 'image/jpeg'].includes(lineRichMenuImage.type)) {
      setLineRichMenuError('圖片必須是 PNG 或 JPEG')
      return
    }
    if (lineRichMenuImage.size > 1024 * 1024) {
      setLineRichMenuError('圖片需小於等於 1 MB')
      return
    }

    const expected =
      lineRichMenuKind === 'visitor'
        ? { width: 2500, height: 843 }
        : { width: 2500, height: 1686 }

    const connection = beginOnlineOperation()
    lineRichMenuLock.current = true
    setLineRichMenuBusy(true)
    setLineRichMenuError(null)
    setLineRichMenuResult(null)
    try {
    connection.assertConnected()
    const dimensions = await new Promise<{ width: number; height: number }>((resolve, reject) => {
      const url = URL.createObjectURL(lineRichMenuImage)
      const image = new Image()
      image.onload = () => {
        resolve({ width: image.naturalWidth, height: image.naturalHeight })
        URL.revokeObjectURL(url)
      }
      image.onerror = () => {
        URL.revokeObjectURL(url)
        reject(new Error('無法讀取圖片尺寸'))
      }
      image.src = url
    }).catch((error) => {
      setLineRichMenuError(error instanceof Error ? error.message : '無法讀取圖片')
      return null
    })
    if (!dimensions) return
    if (dimensions.width !== expected.width || dimensions.height !== expected.height) {
      setLineRichMenuError(
        `圖片尺寸必須是 ${expected.width}×${expected.height}，目前是 ${dimensions.width}×${dimensions.height}`,
      )
      return
    }

    try {
      const form = new FormData()
      form.append('kind', lineRichMenuKind)
      form.append('image', lineRichMenuImage)

      connection.assertConnected()
      const { data, error } = await supabase.functions.invoke('line-rich-menu-admin', {
        body: form,
      })

      if (error) {
        let message = error.message || '建立 LINE 圖文選單失敗'
        const context = (error as { context?: Response }).context
        if (context && typeof context.json === 'function') {
          try {
            const payload = (await context.json()) as { error?: string; detail?: string }
            message = payload.error || payload.detail || message
          } catch {
            // keep fallback message
          }
        }
        throw new Error(message)
      }

      const result = data as {
        richMenuId?: string
        message?: string
        linkedUsers?: { attempted?: number; linked?: number }
      } | null
      if (!result?.richMenuId) throw new Error('LINE 未回傳 richMenuId')

      const lines = [
        result.message || 'LINE 圖文選單已建立',
        `Rich Menu ID：${result.richMenuId}`,
      ]
      if (result.linkedUsers?.attempted) {
        lines.push(
          `已綁定人員同步：${result.linkedUsers.linked ?? 0}/${result.linkedUsers.attempted}`,
        )
      }
      setLineRichMenuResult(lines.join('\n'))
    } catch (error) {
      setLineRichMenuError(
        error instanceof Error ? error.message : '建立 LINE 圖文選單失敗',
      )
    }
    } catch (error) {
      setLineRichMenuError(error instanceof Error ? error.message : '目前無法完成操作')
    } finally {
      connection.dispose()
      lineRichMenuLock.current = false
      setLineRichMenuBusy(false)
    }
  }

  async function synchronizeLineWorkMenu() {
    if (!supabase || lineRichMenuLock.current) return
    if (!window.confirm('將所有已綁定且有效的團隊成員同步到現有工作選單，並移除舊管理員選單。確定？')) return
    const connection = beginOnlineOperation()
    lineRichMenuLock.current = true
    setLineRichMenuBusy(true)
    setLineRichMenuError(null)
    setLineRichMenuResult(null)
    try {
      const form = new FormData()
      form.append('action', 'sync_existing')
      connection.assertConnected()
      const {data,error} = await supabase.functions.invoke('line-rich-menu-admin',{body:form})
      connection.assertConnected()
      if (error) {
        const details = await (error as {context?:Response}).context?.json().catch(()=>null)
        throw new Error(details?.error || error.message || '同步失敗')
      }
      if (!data?.ok || !data?.richMenuId) throw new Error('同步結果尚未確認')
      setLineRichMenuResult(`全體成員同步：${data.linkedUsers.linked}/${data.linkedUsers.attempted}；已移除 ${data.retired} 張舊管理員選單。`)
    } catch (error) {
      setLineRichMenuError(error instanceof Error ? error.message : '同步結果尚未確認')
    } finally {
      connection.dispose()
      lineRichMenuLock.current = false
      setLineRichMenuBusy(false)
    }
  }

  if (!isBoss) {
    return (
      <div className="stack fade-up workspace-detail">
        <section className="panel stack">
          <strong className="workspace-icon-heading"><span className="workspace-menu-icon"><WorkIcon name="shield" /></span><span>收支審核設定</span></strong>
          <p className="muted" style={{ margin: 0 }}>
            僅管理員可調整收支設定、支出分類與暫存地點。
          </p>
          <Link to="/">回首頁</Link>
        </section>
      </div>
    )
  }

  return (
    <div className="stack fade-up workspace-detail mock-workspace refined-settings">
      <RefinedTitle title="團隊設定" />
      {(formal || previewTeamsEnabled) ? (
        <form
          className="panel stack"
          onSubmit={(event) => {
            event.preventDefault()
            setOrganizationSaved(false)
            renameOrganizationMutation.mutate()
          }}
        >
          <div>
            <strong className="workspace-icon-heading"><span className="workspace-menu-icon"><WorkIcon name="team" /></span><span>團隊名稱</span></strong>
            <p className="muted" style={{ margin: '4px 0 0', fontSize: '0.9rem' }}>
              會顯示在全站首頁頂端，例如「偉豐工程／高師傅」。
            </p>
          </div>
          <div className="field">
            <label htmlFor="organization-name">顯示名稱</label>
            <input
              id="organization-name"
              value={organizationName}
              onChange={(event) => setOrganizationName(event.target.value)}
              minLength={2}
              maxLength={50}
              required
              disabled={organizationQuery.isLoading || Boolean(organizationQuery.error) || renameOrganizationMutation.isPending}
            />
          </div>
          <button
            className="btn btn-steel"
            type="submit"
            disabled={organizationQuery.isLoading || Boolean(organizationQuery.error) || renameOrganizationMutation.isPending}
          >
            {renameOrganizationMutation.isPending ? '儲存中…' : '儲存團隊名稱'}
          </button>
          {organizationQuery.error ? (
            <p style={{ color: 'var(--danger)', margin: 0 }}>無法讀取團隊名稱，請重新整理後再試。</p>
          ) : null}
          {renameOrganizationMutation.error ? (
            <p style={{ color: 'var(--danger)', margin: 0 }}>
              {renameOrganizationMutation.error instanceof Error
                ? renameOrganizationMutation.error.message
                : '無法儲存團隊名稱'}
            </p>
          ) : null}
          {organizationSaved && !renameOrganizationMutation.error ? (
            <p role="status" className="muted" style={{ margin: 0 }}>團隊名稱已更新。</p>
          ) : null}
        </form>
      ) : <section className="panel stack"><strong className="workspace-icon-heading"><span className="workspace-menu-icon"><WorkIcon name="team" /></span>團隊名稱</strong><input aria-label="團隊名稱" value={previewOrganizationName(user?.organizationId)} readOnly /><button type="button" className="btn btn-primary" disabled>儲存團隊名稱</button><small className="muted">正式名稱需連線後儲存。</small></section>}
      {isLoading ? <div className="empty">載入中…</div> : null}
      {error ? (
        <div className="empty" style={{ color: 'var(--danger)' }}>{error.message}</div>
      ) : null}

      <form className="panel stack" onSubmit={(e) => void onSubmit(e)}>
        <strong className="workspace-icon-heading"><span className="workspace-menu-icon"><WorkIcon name="wallet" /></span><span>收支審核門檻</span></strong>
        <div className="field">
          <label htmlFor="report-threshold" className="sr-only">收支／現場支出審核門檻（NT$）</label><div className="refined-money-input"><span>NT$</span>
          <input
            id="report-threshold"
            type="number"
            min={0}
            step={1}
            value={reportThreshold}
            onChange={(e) => setReportThreshold(e.target.value)}
            required
          /></div>
          <p className="muted" style={{ margin: 0, fontSize: '0.85rem' }}>
            一般非代墊支出未達門檻自動確認；達門檻以上進待審核。所有師傅代墊均須由管理員手動核銷。
          </p>
        </div>
        <button className="btn btn-steel" type="submit" disabled={isUpdating}>
          {isUpdating ? '儲存中…' : '儲存設定'}
        </button>
        {updateError ? (
          <p style={{ color: 'var(--danger)', margin: 0 }}>{updateError.message}</p>
        ) : null}
        {saved && !updateError ? (
          <p className="muted" style={{ margin: 0 }}>
            已儲存 · 更新於{' '}
            {new Date(settings.updatedAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })}
            （台北）
          </p>
        ) : null}
      </form>

      <RefinedDisclosure icon="folder" title="支出分類管理" description="管理收支的分類項目">
        <div>
          <p className="muted" style={{ margin: '4px 0 0' }}>
            停用只會從新增記帳選單隱藏，不會刪除歷史帳務。
          </p>
        </div>

        <form className="grid-2" onSubmit={(e) => void addCategory(e)}>
          <div className="field">
            <label htmlFor="new-category-name">新分類名稱</label>
            <input
              id="new-category-name"
              value={newCategoryName}
              onChange={(e) => setNewCategoryName(e.target.value)}
              placeholder="例如：交際費、住宿費"
              required
            />
          </div>
          <div className="field">
            <label htmlFor="new-category-icon">圖示（選填）</label>
            <input
              id="new-category-icon"
              value={newCategoryIcon}
              onChange={(e) => setNewCategoryIcon(e.target.value)}
              placeholder="例如：🏨"
            />
          </div>
          <button className="btn btn-steel" type="submit" disabled={isCreating}>
            {isCreating ? '新增中…' : '新增分類'}
          </button>
        </form>

        {createError ? (
          <p style={{ color: 'var(--danger)', margin: 0 }}>{(createError as Error).message}</p>
        ) : null}
        {categoryUpdateError ? (
          <p style={{ color: 'var(--danger)', margin: 0 }}>
            {(categoryUpdateError as Error).message}
          </p>
        ) : null}
        {categoriesError ? (
          <p style={{ color: 'var(--danger)', margin: 0 }}>
            {(categoriesError as Error).message}
          </p>
        ) : null}

        {categoriesLoading ? (
          <div className="empty">載入分類中…</div>
        ) : categories.length === 0 ? (
          <div className="empty">尚無支出分類</div>
        ) : (
          categories.map((category, index) => (
            <div key={category.id} className="site-link stack">
              <div className="row between" style={{ alignItems: 'center', gap: 8 }}>
                <strong>
                  {category.icon ? `${category.icon} ` : ''}
                  {category.name}
                </strong>
                <span className={`badge ${category.isActive ? 'ok' : ''}`}>
                  {category.isActive ? '啟用' : '停用'}
                </span>
              </div>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => void renameCategory(category.id, category.name)}
                  disabled={isUpdatingCategory}
                >
                  改名稱
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => void editIcon(category.id, category.icon)}
                  disabled={isUpdatingCategory}
                >
                  改圖示
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => void moveCategory(index, -1)}
                  disabled={isUpdatingCategory || index === 0}
                >
                  上移
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => void moveCategory(index, 1)}
                  disabled={isUpdatingCategory || index === categories.length - 1}
                >
                  下移
                </button>
                <button
                  type="button"
                  className={`btn ${category.isActive ? 'btn-danger' : 'btn-steel'}`}
                  onClick={() =>
                    void updateCategory({ id: category.id, isActive: !category.isActive })
                  }
                  disabled={isUpdatingCategory}
                >
                  {category.isActive ? '停用' : '啟用'}
                </button>
              </div>
            </div>
          ))
        )}
      </RefinedDisclosure>
      <RefinedDisclosure icon="pin" title="暫存地點管理" description="管理常用與暫存地點">
        <div>
          <p className="muted" style={{ margin: '4px 0 0' }}>
            永久刪除會一併移除仍直接關聯的支出、收款、代墊與專屬附件。已合併至正式工地的帳務不會被刪除。
          </p>
        </div>

        <label className="row">
          <input type="checkbox" checked={showMergedLocations} onChange={e => setShowMergedLocations(e.target.checked)} disabled={Boolean(deletingTemporaryLocation)} />
          顯示已合併地點
        </label>
        {temporaryDeleteMessage ? <p role="status">{temporaryDeleteMessage} <Link to="/sites">工地列表</Link></p> : null}
        {temporaryDeleteError ? <p role="alert" style={{ color: 'var(--danger)' }}>{temporaryDeleteError}</p> : null}
        {temporaryLocationsError ? (
          <p style={{ color: 'var(--danger)', margin: 0 }}>
            {(temporaryLocationsError as Error).message}
          </p>
        ) : null}
        {updateTemporaryLocationError || mergeTemporaryLocationError ? (
          <p style={{ color: 'var(--danger)', margin: 0 }}>
            {(
              (updateTemporaryLocationError || mergeTemporaryLocationError) as Error
            ).message}
          </p>
        ) : null}

        {isLoadingTemporaryLocations ? (
          <div className="empty">載入暫存地點中…</div>
        ) : temporaryLocations.length === 0 ? (
          <div className="empty">目前沒有暫存地點</div>
        ) : (
          temporaryLocations.map((location) => {
            const merged = Boolean(location.mergedIntoSiteId)
            const targetSiteId = temporaryMergeTargets[location.id] ?? ''
            return (
              <div key={location.id} className="site-link stack">
                <div className="row between" style={{ alignItems: 'center', gap: 8 }}>
                  <strong>{location.name}</strong>
                  <span className={`badge ${
                    merged ? 'steel' : location.isActive ? 'ok' : ''
                  }`}>
                    {merged ? '已合併' : location.isActive ? '啟用' : '停用'}
                  </span>
                </div>

                {!merged ? (
                  <>
                    <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        disabled={isUpdatingTemporaryLocation || Boolean(deletingTemporaryLocation)}
                        onClick={() => {
                          const name = window
                            .prompt('修改暫存地點名稱', location.name)
                            ?.trim()
                          if (!name || name === location.name) return
                          void updateTemporaryLocation({
                            id: location.id,
                            name,
                          }).catch((error) =>
                            window.alert((error as Error).message),
                          )
                        }}
                      >
                        改名稱
                      </button>
                      <button
                        type="button"
                        className={`btn ${
                          location.isActive ? 'btn-danger' : 'btn-steel'
                        }`}
                        disabled={isUpdatingTemporaryLocation || Boolean(deletingTemporaryLocation)}
                        onClick={() =>
                          void updateTemporaryLocation({
                            id: location.id,
                            isActive: !location.isActive,
                          }).catch((error) =>
                            window.alert((error as Error).message),
                          )
                        }
                      >
                        {location.isActive ? '停用' : '重新啟用'}
                      </button>
                    </div>

                    <div className="row" style={{ gap: 8, alignItems: 'end', flexWrap: 'wrap' }}>
                      <div className="field" style={{ flex: '1 1 220px' }}>
                        <label htmlFor={`temp-merge-${location.id}`}>
                          合併至正式工地
                        </label>
                        <select
                          id={`temp-merge-${location.id}`}
                          value={targetSiteId}
                          onChange={(e) =>
                            setTemporaryMergeTargets((prev) => ({
                              ...prev,
                              [location.id]: e.target.value,
                            }))
                          }
                        >
                          <option value="">請選擇進行中／待結案工地</option>
                          {openSites.map((site) => (
                            <option key={site.id} value={site.id}>
                              {site.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <button
                        type="button"
                        className="btn btn-steel"
                        disabled={isMergingTemporaryLocation || Boolean(deletingTemporaryLocation) || !targetSiteId}
                        onClick={() => {
                          const site = openSites.find((x) => x.id === targetSiteId)
                          if (!site) return
                          if (
                            !window.confirm(
                              `確定把「${location.name}」的歷史支出、收款、代墊合併到「${site.name}」？`,
                            )
                          ) {
                            return
                          }
                          void mergeTemporaryLocation({
                            temporaryLocationId: location.id,
                            siteId: site.id,
                          })
                            .then(() =>
                              setTemporaryMergeTargets((prev) => ({
                                ...prev,
                                [location.id]: '',
                              })),
                            )
                            .catch((error) =>
                              window.alert((error as Error).message),
                            )
                        }}
                      >
                        {isMergingTemporaryLocation ? '合併中…' : '合併'}
                      </button>
                    </div>
                  </>
                ) : (
                  <p className="muted" style={{ margin: 0 }}>
                    此暫存地點已完成合併，不會再出現在前台記帳選單。
                  </p>
                )}
                <button type="button" className="btn btn-danger"
                  disabled={Boolean(deletingTemporaryLocation) || isUpdatingTemporaryLocation || isMergingTemporaryLocation}
                  onClick={() => void removeTemporaryLocation(location.id)}>
                  {deletingTemporaryLocation === location.id ? '刪除中…' : '永久刪除'}
                </button>
              </div>
            )
          })
        )}
      </RefinedDisclosure>
      <RefinedDisclosure icon="chat" title="LINE 圖文選單管理" description="設定 LINE 功能選單">
        <div>
          <p className="muted" style={{ margin: '4px 0 0' }}>
            團隊老闆、管理員及師傅使用同一套工作選單。
            系統會自動儲存 Rich Menu ID；內部選單建立後會同步目前已綁定的人員。
            訪客選單建立成功後會自動設為 LINE 全體預設，已綁定內部人員不受影響。
          </p>
        </div>

        {platformOperator.allowed && <button className="btn btn-primary" type="button" disabled={lineRichMenuBusy} onClick={()=>void synchronizeLineWorkMenu()}>同步全體工作選單</button>}

        <div className="field">
          <label htmlFor="line-rich-menu-kind">選單類型</label>
          <select
            id="line-rich-menu-kind"
            disabled={lineRichMenuBusy}
            value={lineRichMenuKind}
            onChange={(event) => {
              setLineRichMenuKind(
                event.target.value as 'visitor' | 'staff',
              )
              setLineRichMenuImage(null)
              setLineRichMenuResult(null)
              setLineRichMenuError(null)
            }}
          >
            <option value="visitor">訪客（三格）</option>
            <option value="staff">全體成員共用工作選單</option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="line-rich-menu-image">圖文選單圖片</label>
          <input
            key={lineRichMenuKind}
            id="line-rich-menu-image"
            disabled={lineRichMenuBusy}
            type="file"
            accept="image/png,image/jpeg"
            onChange={(event) => {
              setLineRichMenuImage(event.target.files?.[0] ?? null)
              setLineRichMenuResult(null)
              setLineRichMenuError(null)
            }}
          />
          <p className="muted" style={{ margin: 0, fontSize: '0.85rem' }}>
            {lineRichMenuKind === 'visitor'
              ? '訪客版：2500×843，PNG/JPEG，1 MB 以下'
              : '內部版：2500×1686，PNG/JPEG，1 MB 以下'}
          </p>
          {lineRichMenuImage ? (
            <p className="muted" style={{ margin: 0, fontSize: '0.85rem' }}>
              已選擇：{lineRichMenuImage.name} ·{' '}
              {(lineRichMenuImage.size / 1024).toFixed(0)} KB
            </p>
          ) : null}
        </div>

        <button
          type="button"
          className="btn btn-steel"
          disabled={!lineRichMenuImage || lineRichMenuBusy}
          onClick={() => void createLineRichMenu()}
        >
          {lineRichMenuBusy ? '建立中…' : '建立這張 LINE 選單'}
        </button>

        {lineRichMenuError ? (
          <p style={{ color: 'var(--danger)', margin: 0 }}>{lineRichMenuError}</p>
        ) : null}
        {lineRichMenuResult ? (
          <pre
            style={{
              margin: 0,
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-all',
              fontFamily: 'inherit',
            }}
          >
            {lineRichMenuResult}
          </pre>
        ) : null}
      </RefinedDisclosure>
    </div>
  )
}
