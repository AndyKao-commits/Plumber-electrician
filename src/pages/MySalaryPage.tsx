import { WorkIcon } from '@/components/WorkIcon'
import { useSalaryStatements } from '@/hooks/useSalaryStatements'
import { salaryStatementExportInput } from '@/domain/salaryStatement'
import { downloadSalarySlipExcel, downloadSalarySlipPdf } from '@/lib/salarySlipExport'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { buildMonthGrid } from '@/domain/attendanceCalendar'
import {
  PAY_TYPE_LABELS,
  SALARY_CATEGORY_LABELS,
  SALARY_STATUS_LABELS,
  currentTaipeiPeriod,
  summarizeSalaryMonth,
  summarizeUnpaidAcrossMonths,
} from '@/domain/salary'
import type { SalaryEntry } from '@/domain/types'
import { useSalaryPeriod } from '@/hooks/useSalary'
import { useUser } from '@/hooks/useUser'
import { useQueries } from '@tanstack/react-query'
import { isFormalMode } from '@/lib/dataMode'
import { localDb } from '@/lib/localDb'
import { supabaseRepos } from '@/lib/supabaseRepos'

function monthOptions(fromYear: number, fromMonth: number, count = 12) {
  const out: Array<{ year: number; month: number; label: string }> = []
  let y = fromYear
  let m = fromMonth
  for (let i = 0; i < count; i++) {
    out.push({ year: y, month: m, label: `${y} 年 ${m} 月` })
    m -= 1
    if (m < 1) {
      m = 12
      y -= 1
    }
  }
  return out
}

export function MySalaryPage() {
  const { user } = useUser()
  const formal = isFormalMode()
  const now = currentTaipeiPeriod()
  const [year, setYear] = useState(now.year)
  const [month, setMonth] = useState(now.month)
  const [selectedDay, setSelectedDay] = useState<string | null>(null)
  const [view, setView] = useState<'home' | 'month'>('month')

  const { setting, entries, payments, isLoading, error } = useSalaryPeriod(
    year,
    month,
    user?.id,
  )
  const statements = useSalaryStatements(year,month,user?.id ?? '',true)
  const [downloadError,setDownloadError] = useState('')
  const summary = useMemo(
    () => summarizeSalaryMonth(entries, payments),
    [entries, payments],
  )
  const options = monthOptions(now.year, now.month)

  const historyQueries = useQueries({
    queries: options.map((o) => ({
      queryKey: ['salary', 'balance', user?.id, o.year, o.month],
      enabled: Boolean(user?.id),
      queryFn: async () => {
        if (!user) return { year: o.year, month: o.month, entries: [], payments: [] }
        const [ents, pays] = await Promise.all([
          formal
            ? supabaseRepos.listSalaryEntries(user, {
                year: o.year,
                month: o.month,
                userId: user.id,
              })
            : Promise.resolve(
                localDb.listSalaryEntries({
                  year: o.year,
                  month: o.month,
                  userId: user.id,
                }),
              ),
          formal
            ? supabaseRepos.listSalaryPayments(user, {
                year: o.year,
                month: o.month,
                employeeId: user.id,
              })
            : Promise.resolve(
                localDb.listSalaryPayments({
                  year: o.year,
                  month: o.month,
                  employeeId: user.id,
                }),
              ),
        ])
        return { year: o.year, month: o.month, entries: ents, payments: pays }
      },
    })),
  })

  const historyError = historyQueries.find(q=>q.error)?.error
  const historyLoading = historyQueries.some(q=>q.isLoading)
  const historyReady = !historyError && !historyLoading
  const unpaidOverview = useMemo(() => {
    const months = historyQueries
      .map((q) => q.data)
      .filter(Boolean)
      .map((d) => ({
        year: d!.year,
        month: d!.month,
        summary: summarizeSalaryMonth(d!.entries, d!.payments),
      }))
    return summarizeUnpaidAcrossMonths(months)
  }, [historyQueries])

  const grid = useMemo(() => buildMonthGrid(year, month - 1), [year, month])
  const byDay = useMemo(() => {
    const map = new Map<string, SalaryEntry[]>()
    for (const e of entries) {
      if (e.status === 'cancelled') continue
      const list = map.get(e.entryDate) ?? []
      list.push(e)
      map.set(e.entryDate, list)
    }
    return map
  }, [entries])
  const dayEntries = selectedDay ? byDay.get(selectedDay) ?? [] : []

  if (!user) return <div className="empty">請先登入</div>

  if (view === 'home') {
    return (
      <div className="stack fade-up workspace-detail mock-workspace mock-salary">
        <section className="panel stack">
          <div className="row between">
            <strong className="workspace-icon-heading"><span className="workspace-menu-icon"><WorkIcon name="wallet" /></span><span>我的薪資</span></strong>
            <Link className="btn btn-ghost" to="/profile">
              <WorkIcon name="person" /> 個人資料
            </Link>
          </div>
          <div className="workspace-salary-balance">
            <p><WorkIcon name="wallet" /> 目前累計尚未領到</p>
            <h2 style={{ margin: '8px 0 0' }}>
              {historyReady ? "NT$"+unpaidOverview.unpaidTotal.toLocaleString() : "—"}
            </h2>
            <p className="muted" style={{ margin: '8px 0 0', fontSize: '0.85rem' }}>
              僅計最近 {options.length} 個月已確認應領 − 已付款；待確認另計
            </p>
          </div>
        </section>

        <section className="panel stack">
          <strong className="workspace-icon-heading"><span className="workspace-menu-icon"><WorkIcon name="calendar" /></span><span>各月明細</span></strong>
          {historyError ? <p role="alert" className="operation-feedback is-error">{historyError.message}，累計金額尚未確認。</p> : historyLoading ? <p role="status">讀取歷月薪資中…</p> : unpaidOverview.months.length === 0 ? (
            <div className="empty">尚無薪資紀錄</div>
          ) : (
            unpaidOverview.months.map((m) => (
              <button
                key={`${m.year}-${m.month}`}
                type="button"
                className="site-link"
                style={{ textAlign: 'left', width: '100%' }}
                onClick={() => {
                  setYear(m.year)
                  setMonth(m.month)
                  setView('month')
                }}
              >
                <div className="row between">
                  <strong style={{ margin: 0 }}>
                    {m.year} 年 {m.month} 月
                  </strong>
                  <span className={`badge ${m.unpaidTotal > 0 ? 'pending' : m.unpaidTotal === 0 ? 'ok' : ''}`}>
                    {m.unpaidTotal > 0
                      ? `尚未收到 NT$${m.unpaidTotal.toLocaleString()}`
                      : m.unpaidTotal < 0
                        ? `溢付 NT$${Math.abs(m.unpaidTotal).toLocaleString()}`
                        : '已結清'}
                  </span>
                </div>
                <p className="muted" style={{ margin: '6px 0 0' }}>
                  出工 {m.workDays} 天 · 應領 {m.confirmedTotal.toLocaleString()} ·
                  實領 {m.paidTotal.toLocaleString()}
                </p>
              </button>
            ))
          )}
        </section>
      </div>
    )
  }

  return (
    <div className="stack fade-up workspace-detail mock-workspace mock-salary">
      <section className="panel stack">
        <div className="mock-page-title"><h1><WorkIcon name="person" /> 我的薪資</h1><button type="button" className="mock-small-btn" onClick={() => setView('home')}>累計總覽 <WorkIcon name="chevron" /></button></div>
        <div className="mock-period">
          <button type="button" className="mock-icon-link" aria-label="上個月" disabled={options.findIndex(o=>o.year===year&&o.month===month)===options.length-1} onClick={()=>{const i=options.findIndex(o=>o.year===year&&o.month===month);const o=options[i+1];if(o){setYear(o.year);setMonth(o.month);setSelectedDay(null)}}}><WorkIcon name="left" /></button>
          <select aria-label="薪資月份" id="sal-month" value={`${year}-${month}`} onChange={e=>{const [y,m]=e.target.value.split('-').map(Number);setYear(y);setMonth(m);setSelectedDay(null)}}>{options.map(o=><option key={o.label} value={`${o.year}-${o.month}`}>{o.label}</option>)}</select>
          <button type="button" className="mock-icon-link" aria-label="下個月" disabled={options.findIndex(o=>o.year===year&&o.month===month)<=0} onClick={()=>{const i=options.findIndex(o=>o.year===year&&o.month===month);const o=options[i-1];if(o){setYear(o.year);setMonth(o.month);setSelectedDay(null)}}}><WorkIcon name="right" /></button>
        </div>
      </section>

      {error ? <section className="panel stack"><p role="alert" className="operation-feedback is-error">{error.message}，請重新整理。</p></section> : isLoading ? <section className="panel empty" role="status">讀取本月薪資中…</section> : <>
      <section className="panel stack">
        <div className="salary-summary-grid">
          <div>
            <p className="workspace-stat-label"><WorkIcon name="calendar" /> 出工天數</p>
            <h3>{summary.workDays} <small>天</small></h3>
          </div>
          <div>
            <p className="workspace-stat-label"><WorkIcon name="wallet" /> 應領薪資</p>
            <h3>NT${summary.confirmedTotal.toLocaleString()}</h3>
          </div>
          <div>
            <p className="workspace-stat-label"><WorkIcon name="check" /> 實領薪資</p>
            <h3>NT${summary.paidTotal.toLocaleString()}</h3>
          </div>
          <div>
            <p className="workspace-stat-label"><WorkIcon name="clock" /> 尚未收到</p>
            <h3>NT${summary.unpaidTotal.toLocaleString()}</h3>
          </div>
        </div>
        {payments[0] ? (
          <p className="muted" style={{ margin: 0 }}>
            最近支付：{payments.map((p) => `${p.paidOn} NT$${p.amount.toLocaleString()}`).join('、')}
          </p>
        ) : null}
        <p className="muted" style={{ margin: 0 }}>
          設定：
          {setting
            ? `${PAY_TYPE_LABELS[setting.payType]} NT$${setting.baseAmount.toLocaleString()}`
            : '尚未設定'}
          {summary.pendingTotal
            ? ` · 待確認 NT$${summary.pendingTotal.toLocaleString()}`
            : ''}
        </p>
      </section>

      <section className="panel stack">
        <strong className="workspace-icon-heading"><span className="workspace-menu-icon"><WorkIcon name="calendar" /></span><span>出工明細日曆</span></strong><Link className="mock-inline-link" to="/attendance">查看出勤 <WorkIcon name="chevron" /></Link>
        {isLoading ? <div className="empty">載入中…</div> : null}
        <div className="attendance-cal">
          {['日', '一', '二', '三', '四', '五', '六'].map((d) => (
            <div key={d} className="attendance-cal-head">
              {d}
            </div>
          ))}
          {grid.map((cell, idx) => {
            if (!cell.day) {
              return (
                <div key={`e-${idx}`} className="attendance-cal-day muted" />
              )
            }
            const list = byDay.get(cell.day) ?? []
            const hasPending = list.some((e) => e.status === 'pending')
            const color = list.length ? 'var(--color-ink)' : undefined
            return (
              <button
                key={cell.day}
                type="button"
                className={`attendance-cal-day${selectedDay === cell.day ? ' selected' : ''}`}
                style={
                  list.length
                    ? {
                        borderColor: hasPending ? 'var(--status-pending-line)' : 'transparent',
                        borderWidth: hasPending ? 2 : 1,
                        background: hasPending ? 'var(--status-pending-bg)' : 'var(--status-ok-bg)',
                        color: hasPending ? 'var(--status-pending-ink)' : color,
                      }
                    : undefined
                }
                onClick={() => setSelectedDay(cell.day)}
              >
                <span className="cal-num">{Number(cell.day.slice(8))}</span>
              </button>
            )
          })}
        </div>
        {selectedDay ? (
          <div className="stack">
            <strong>{selectedDay}</strong>
            {dayEntries.length === 0 ? (
              <div className="empty">當日無項目</div>
            ) : (
              dayEntries.map((e) => (
                <div key={e.id} className="site-link stack">
                  <div className="row between">
                    <strong style={{ color: 'var(--color-ink)' }}>
                      {e.title} · NT${e.amount.toLocaleString()}
                    </strong>
                    <span className={`badge ${e.status === 'pending' ? 'pending' : e.status === 'confirmed' || e.status === 'paid' ? 'ok' : e.status === 'cancelled' ? 'cancel' : ''}`}>
                      {SALARY_STATUS_LABELS[e.status]}
                    </span>
                  </div>
                  <p className="muted" style={{ margin: 0 }}>
                    {SALARY_CATEGORY_LABELS[e.category]}
                  </p>
                </div>
              ))
            )}
          </div>
        ) : null}
      </section>
      </>}
      <section className="panel stack">
        <strong className="workspace-icon-heading"><span className="workspace-menu-icon"><WorkIcon name="document" /></span><span>已發放薪資單</span></strong>
        {statements.loading ? <p>載入中…</p> : null}
        {statements.error || downloadError ? <p role="alert">{statements.error?.message || downloadError}</p> : null}
        {!statements.error && statements.statements.map(s=><div className="site-link stack" key={s.id}>
          <strong>V{s.version} · 已發放</strong>
          <p>發放日期：{s.released_at?.slice(0,10)}</p>
          <div className="salary-download-grid">
            <button type="button" className="btn btn-primary" onClick={()=>void downloadSalarySlipPdf(salaryStatementExportInput(s),`薪資單_${year}-${month}_V${s.version}`).catch(err=>setDownloadError(String(err)))}><WorkIcon name="download" /> 下載 PDF</button>
            <button type="button" className="btn btn-ghost" onClick={()=>downloadSalarySlipExcel(salaryStatementExportInput(s),`薪資單_${year}-${month}_V${s.version}`)}><WorkIcon name="download" /> CSV</button>
          </div>
          <div className="salary-slip-lines">
            <strong>薪資單內容</strong>
            {s.entries.filter(e => e.status === 'confirmed' || e.status === 'paid').map(e => (
              <div className="row between" key={e.id}>
                <span>{SALARY_CATEGORY_LABELS[e.category]} · {e.title}</span>
                <span>NT${e.amount.toLocaleString()}</span>
              </div>
            ))}
            <div className="row between"><strong>應領</strong><strong>NT${summarizeSalaryMonth(s.entries, s.payments).confirmedTotal.toLocaleString()}</strong></div>
            <div className="row between"><span>實領</span><span>NT${summarizeSalaryMonth(s.entries, s.payments).paidTotal.toLocaleString()}</span></div>
            <div className="row between"><span>尚未收到</span><span>NT${summarizeSalaryMonth(s.entries, s.payments).unpaidTotal.toLocaleString()}</span></div>
          </div>
        </div>)}
        {!statements.enabled ? <p className="muted">正式薪資單需連線正式資料服務。</p> : !statements.loading && !statements.error && !statements.statements.length ? <p>本月尚無已發放薪資單</p> : null}
      </section>

    </div>
  )
}
