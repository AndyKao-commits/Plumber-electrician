import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { isBossLike } from '@/domain/roleGroups'
import { useExpenseCategories } from '@/hooks/useExpenseCategories'
import { useOrgSpendSettings } from '@/hooks/useOrgSpendSettings'
import { useTemporaryLocations } from '@/hooks/useTemporaryLocations'
import { useSites } from '@/hooks/useSites'
import { selectAccountingSites } from '@/domain/siteStatus'
import { useUser } from '@/hooks/useUser'

export function SettingsPage() {
  const { user } = useUser()
  const {
    settings,
    isLoading,
    error,
    updateSettings,
    isUpdating,
    updateError,
  } = useOrgSpendSettings(user)
  const isBoss = isBossLike(user)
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
    isUpdating: isUpdatingCategory,
    updateError: categoryUpdateError,
  } = useExpenseCategories(user, { includeInactive: true })
  const {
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
    includeMerged: true,
  })

  const [reportThreshold, setReportThreshold] = useState('')
  const [saved, setSaved] = useState(false)
  const [newCategoryName, setNewCategoryName] = useState('')
  const [newCategoryIcon, setNewCategoryIcon] = useState('')
  const [temporaryMergeTargets, setTemporaryMergeTargets] = useState<Record<string, string>>({})

  useEffect(() => {
    setReportThreshold(String(settings.reportReviewThresholdNtd))
  }, [settings])

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setSaved(false)
    await updateSettings({
      reportReviewThresholdNtd: Number(reportThreshold),
      emergencySingleLimitNtd: settings.emergencySingleLimitNtd,
      emergencyDailyLimitNtd: settings.emergencyDailyLimitNtd,
      dailyPurchaseLimitNtd: settings.dailyPurchaseLimitNtd,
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
    await updateCategory({ id: current.id, sortOrder: other.sortOrder })
    await updateCategory({ id: other.id, sortOrder: current.sortOrder })
  }

  if (!isBoss) {
    return (
      <div className="stack fade-up">
        <section className="panel stack">
          <strong>收支審核設定</strong>
          <p className="muted" style={{ margin: 0 }}>
            僅管理員可調整收支設定、支出分類與暫存地點。
          </p>
          <Link to="/">回首頁</Link>
        </section>
      </div>
    )
  }

  return (
    <div className="stack fade-up">
      <section className="panel stack">
        <strong>收支審核設定</strong>
        <p className="muted" style={{ margin: 0, fontSize: '0.9rem' }}>
          支出分類由資料庫統一管理，網站與 LINE LIFF 會讀取相同清單。
        </p>
      </section>

      {isLoading ? <div className="empty">載入中…</div> : null}
      {error ? (
        <div className="empty" style={{ color: 'var(--danger)' }}>{error.message}</div>
      ) : null}

      <form className="panel stack" onSubmit={(e) => void onSubmit(e)}>
        <strong>審核門檻</strong>
        <div className="field">
          <label htmlFor="report-threshold">收支／現場支出審核門檻（NT$）</label>
          <input
            id="report-threshold"
            type="number"
            min={0}
            step={1}
            value={reportThreshold}
            onChange={(e) => setReportThreshold(e.target.value)}
            required
          />
          <p className="muted" style={{ margin: 0, fontSize: '0.85rem' }}>
            未達門檻自動確認；達門檻以上進待審核。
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

      <section className="panel stack">
        <div>
          <strong>暫存地點管理</strong>
          <p className="muted" style={{ margin: '4px 0 0' }}>
            前台只顯示啟用且尚未合併的暫存地點；停用或已合併項目會保留歷史資料，但不再出現在記帳選單。
          </p>
        </div>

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
                        disabled={isUpdatingTemporaryLocation}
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
                        disabled={isUpdatingTemporaryLocation}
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
                        disabled={isMergingTemporaryLocation || !targetSiteId}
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
              </div>
            )
          })
        )}
      </section>

      <section className="panel stack">
        <div>
          <strong>支出分類管理</strong>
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
      </section>
    </div>
  )
}
