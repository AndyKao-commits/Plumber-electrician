import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { isBossLike } from '@/domain/roleGroups'
import { useExpenseCategories } from '@/hooks/useExpenseCategories'
import { useOrgSpendSettings } from '@/hooks/useOrgSpendSettings'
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

  const [reportThreshold, setReportThreshold] = useState('')
  const [saved, setSaved] = useState(false)
  const [newCategoryName, setNewCategoryName] = useState('')
  const [newCategoryIcon, setNewCategoryIcon] = useState('')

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
            僅老闆／同等管理權限者可調整收支設定與支出分類。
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
