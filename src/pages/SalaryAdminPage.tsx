import { SalaryDeleteButton } from '@/components/SalaryDeleteButton'
import { runSalaryMemberBatch, assertCompleteSalaryExport } from '@/domain/salaryBatch'
import { beginOnlineOperation } from '@/lib/onlineOperation'
import { useSearchParams } from 'react-router-dom'
import { salaryStatementRepo } from '@/lib/salaryStatementRepo'
import { useSalaryStatements } from '@/hooks/useSalaryStatements'
import { salaryStatementExportInput } from '@/domain/salaryStatement'
import { useEffect, useMemo, useRef, useState } from 'react'
import { buildMonthGrid } from '@/domain/attendanceCalendar'
import { isBossLike } from '@/domain/roleGroups'
import {
  PAY_TYPE_LABELS,
  SALARY_CATEGORIES,
  SALARY_CATEGORY_LABELS,
  SALARY_STATUS_LABELS,
  canConfirmSalaryEntry,
  currentTaipeiPeriod,
  defaultSettlementPeriod,
  summarizeSalaryMonth,
} from '@/domain/salary'
import type { PayType, SalaryEntry, SalaryEntryCategory } from '@/domain/types'
import { useSalaryPeriod } from '@/hooks/useSalary'
import { useUser, userKeys } from '@/hooks/useUser'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { isFormalMode } from '@/lib/dataMode'
import { localDb } from '@/lib/localDb'
import {
  downloadSalarySlipExcel,
  downloadSalarySlipPdf,
  downloadSalaryPreviewBatch,
  downloadReleasedSalaryZip,
} from '@/lib/salarySlipExport'
import { supabaseRepos } from '@/lib/supabaseRepos'
import { supabase } from '@/lib/supabase'
import { taipeiDateString } from '@/lib/time'

export function SalaryAdminPage() {
  const { user } = useUser()
  const formal = isFormalMode()
  const now = currentTaipeiPeriod()
  const [params] = useSearchParams()
  const requestedYear = Number(params.get('year'))
  const requestedMonth = Number(params.get('month'))
  const [year, setYear] = useState(requestedYear === now.year || requestedYear === now.year - 1 ? requestedYear : now.year)
  const [month, setMonth] = useState(Number.isInteger(requestedMonth) && requestedMonth >= 1 && requestedMonth <= 12 ? requestedMonth : now.month)
  const [selectedUserId, setSelectedUserId] = useState('')
  const [selectedDay, setSelectedDay] = useState<string | null>(null)
  const [batchExporting, setBatchExporting] = useState(false)
  const [batchStatus, setBatchStatus] = useState('')
  const batchLock = useRef(false)
  const qc = useQueryClient()

  const directoryQuery = useQuery({
    queryKey: [...userKeys.directory(), 'salary'],
    enabled: Boolean(user && isBossLike(user)),
    queryFn: async () => {
      if (!user) return []
      return formal
        ? supabaseRepos.listOrgProfiles(user)
        : localDb
            .getUsers()
            .filter((u) => u.organizationId === user.organizationId)
    },
  })

  const members = directoryQuery.data ?? []
  const activeUserId = selectedUserId || members[0]?.id || ''
  const activeMember = members.find((m) => m.id === activeUserId)
  const statements = useSalaryStatements(year, month, activeUserId)
  const [showPayHistory, setShowPayHistory] = useState(false)
  const payHistory = useQuery({
    queryKey: ['salary', 'setting-history', user?.organizationId, activeUserId],
    enabled: Boolean(formal && isBossLike(user) && activeUserId && showPayHistory),
    queryFn: async () => {
      if (!supabase || !user || !isBossLike(user) || !activeUserId) throw new Error('無權讀取薪資設定')
      const { data, error } = await supabase.from('employee_pay_settings')
        .select('id,pay_type,base_amount,effective_from')
        .eq('organization_id', user.organizationId)
        .eq('user_id', activeUserId)
        .order('effective_from', { ascending: false })
      if (error) throw new Error('無法載入歷史薪資設定')
      return data ?? []
    },
  })

  const {
    setting,
    entries,
    payments,
    allEntries,
    allPayments,
    isTeamSalaryReady,
    teamSalaryError,
    upsertSetting,
    createEntry,
    updateEntryStatus,
    correctEntry,
    createPayment,
    syncDailyWages,
    isSaving,
    isLoading,
  } = useSalaryPeriod(year, month, activeUserId || undefined)

  const [payType, setPayType] = useState<PayType>('daily')
  const [baseAmount, setBaseAmount] = useState('')
  const [effectiveFrom, setEffectiveFrom] = useState(taipeiDateString())

  const [category, setCategory] = useState<SalaryEntryCategory>('other_bonus')
  const [amount, setAmount] = useState('')
  const [title, setTitle] = useState('')
  const [entryDate, setEntryDate] = useState(taipeiDateString())
  const [formError, setFormError] = useState<string | null>(null)

  const defaultSettle = defaultSettlementPeriod()
  const [payAmount, setPayAmount] = useState('')
  const [paidOn, setPaidOn] = useState(taipeiDateString())
  const [paySettleYear, setPaySettleYear] = useState(defaultSettle.year)
  const [paySettleMonth, setPaySettleMonth] = useState(defaultSettle.month)
  const [syncMsg, setSyncMsg] = useState<string | null>(null)

  useEffect(() => {
    if (!setting) {
      setBaseAmount('')
      setEffectiveFrom(taipeiDateString())
      setPayType('daily')
      return
    }
    setPayType(setting.payType)
    setBaseAmount(String(setting.baseAmount))
    setEffectiveFrom(setting.effectiveFrom)
  }, [activeUserId, setting?.id, setting?.payType, setting?.baseAmount, setting?.effectiveFrom])

  useEffect(() => {
    if (!activeMember || !activeUserId) return
    if (setting?.payType !== 'daily') return
    void syncDailyWages({
      userId: activeUserId,
      userName: activeMember.name,
      year,
      month,
    })
      .then((r) => {
        if (r.created > 0) setSyncMsg(`已依打卡產生 ${r.created} 筆待確認日薪`)
      })
      .catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeUserId, year, month, setting?.payType, setting?.baseAmount])

  const summary = useMemo(
    () => summarizeSalaryMonth(entries, payments),
    [entries, payments],
  )

  const teamRows = useMemo(() => {
    return members.map((m) => {
      const e = allEntries.filter((x) => x.userId === m.id)
      const p = allPayments.filter((x) => x.employeeId === m.id)
      const s = summarizeSalaryMonth(e, p)
      return { userId: m.id, name: m.name, ...s }
    })
  }, [members, allEntries, allPayments])

  const grid = useMemo(() => buildMonthGrid(year, month - 1), [year, month])
  const byDay = useMemo(() => {
    const map = new Map<string, SalaryEntry[]>()
    for (const e of entries) {
      const list = map.get(e.entryDate) ?? []
      list.push(e)
      map.set(e.entryDate, list)
    }
    return map
  }, [entries])

  const dayEntries = selectedDay ? byDay.get(selectedDay) ?? [] : []

  if (!user) return <div className="empty">請先登入</div>
  if (!isBossLike(user)) {
    return <div className="empty">僅老闆可進入薪資管理</div>
  }

  async function runStatementBatch(action: 'confirm' | 'release' | 'csv' | 'pdf') {
    if (!user || !isBossLike(user) || !formal || batchLock.current || isSaving || statements.busy || !directoryQuery.isSuccess || directoryQuery.isFetching) return
    if ((action === 'confirm' || action === 'release') && !window.confirm(`${year}/${month} 全員批次${action==='confirm'?'確認快照':'發放已確認版本'}？不會執行付款。`)) return
    const connection = beginOnlineOperation()
    batchLock.current = true
    setBatchExporting(true)
    setBatchStatus('')
    setFormError(null)
    try {
      connection.assertConnected()
      const result = await runSalaryMemberBatch(members, async (member) => {
        if (action === 'confirm') {
          if (!allEntries.some(e => e.userId === member.id && e.status !== 'cancelled')) return null
          connection.assertConnected()
          await salaryStatementRepo.confirm(user, member.id, year, month)
          return true as const
        }
        const versions = await salaryStatementRepo.list(user, year, month, member.id, action === 'csv' || action === 'pdf')
        const latest = versions[0]
        if (!latest || (action === 'release' && latest.status === 'released')) return null
        if (action === 'release') {
          connection.assertConnected()
          await salaryStatementRepo.release(user, latest.id)
          return true as const
        }
        return latest
      }, connection.assertConnected)
      const { done, skipped, failures, notAttempted, interrupted } = result
      if (action === 'csv' || action === 'pdf') {
        if (interrupted) throw new Error(interrupted)
        assertCompleteSalaryExport(failures)
        const released = result.values.filter((value): value is import('@/domain/salaryStatement').SalaryStatement => value !== true)
        await downloadReleasedSalaryZip(released, year, month, action)
      }
      setBatchStatus(`完成 ${done} 人、略過 ${skipped} 人、失敗 ${failures.length} 人${failures.length?'：'+failures.join('；'):''}${notAttempted ? `；中斷，尚未處理 ${notAttempted} 人，請重新整理確認` : ''}`)
    } catch(err) { setFormError(err instanceof Error ? err.message : '批次操作失敗') }
    finally {
      connection.dispose()
      await qc.invalidateQueries({queryKey:['salary','statements']})
      batchLock.current=false
      setBatchExporting(false)
    }
  }

  async function exportTeamPreview(format: 'csv' | 'pdf') {
    if (!isTeamSalaryReady || batchExporting || !user || !isBossLike(user)) return
    setBatchExporting(true)
    setFormError(null)
    try {
      const batch = members.flatMap(m => {
        const memberEntries = allEntries.filter(e => e.userId === m.id && e.status !== 'cancelled')
        const memberPayments = allPayments.filter(p => p.employeeId === m.id)
        return memberEntries.length || memberPayments.length ? [{ userId: m.id, input: { employeeName: m.name, year, month, setting: null, entries: memberEntries, payments: memberPayments } }] : []
      })
      await downloadSalaryPreviewBatch(batch, year, month, format)
    } catch (error) {
      setFormError(error instanceof Error ? error.message : '批次匯出失敗')
    } finally { setBatchExporting(false) }
  }

  return (
    <div className="stack fade-up">
      <section className="panel stack">
        <strong>薪資管理</strong>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <select
            value={year}
            disabled={batchExporting}
            onChange={(e) => setYear(Number(e.target.value))}
          >
            {[now.year, now.year - 1].map((y) => (
              <option key={y} value={y}>
                {y} 年
              </option>
            ))}
          </select>
          <select
            value={month}
            disabled={batchExporting}
            onChange={(e) => setMonth(Number(e.target.value))}
          >
            {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
              <option key={m} value={m}>
                {m} 月
              </option>
            ))}
          </select>
        </div>
      </section>

      <section className="panel stack">
        <strong>全員正式薪資單</strong>
        <p className="muted">確認及發放分開執行。下載每人最新已發放版本，不會變更付款紀錄。</p>
        <div className="grid-2">
          <button type="button" className="btn btn-steel" disabled={!formal || !isTeamSalaryReady || batchExporting || isSaving || statements.busy || !directoryQuery.isSuccess || directoryQuery.isFetching} onClick={()=>void runStatementBatch('confirm')}>批次確認</button>
          <button type="button" className="btn btn-steel" disabled={!formal || batchExporting || isSaving || statements.busy || !directoryQuery.isSuccess || directoryQuery.isFetching} onClick={()=>void runStatementBatch('release')}>批次發放</button>
          <button type="button" className="btn btn-ghost" disabled={!formal || batchExporting || !directoryQuery.isSuccess || directoryQuery.isFetching} onClick={()=>void runStatementBatch('csv')}>正式 CSV ZIP</button>
          <button type="button" className="btn btn-ghost" disabled={!formal || batchExporting || !directoryQuery.isSuccess || directoryQuery.isFetching} onClick={()=>void runStatementBatch('pdf')}>正式 PDF ZIP</button>
        </div>
        {batchStatus ? <p role="status">{batchStatus}</p> : null}
      </section>
      <section className="panel stack">
        <strong>全員薪資預覽匯出</strong>
        <p className="muted">依選定月份下載個別檔案的 ZIP，包含待確認項目；不是正式發放薪資單，不會變更薪資狀態。</p>
        <div className="grid-2">
          <button type="button" className="btn btn-steel" disabled={!isTeamSalaryReady || batchExporting || directoryQuery.isFetching || !directoryQuery.isSuccess} onClick={() => void exportTeamPreview('csv')}>批次 Excel（CSV）</button>
          <button type="button" className="btn btn-steel" disabled={!isTeamSalaryReady || batchExporting || directoryQuery.isFetching || !directoryQuery.isSuccess} onClick={() => void exportTeamPreview('pdf')}>批次 PDF</button>
        </div>
        {batchExporting ? <p role="status">匯出中…</p> : null}
        {teamSalaryError || formError ? <p role="alert">{teamSalaryError?.message || formError}</p> : null}
      </section>
      <section className="panel stack">
        <strong>
          {year}/{month} 尚未支付
        </strong>
        {teamRows.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            尚無成員
          </p>
        ) : (
          teamRows.map((r) => (
            <button
              key={r.userId}
              type="button"
              className="site-link"
              style={{ textAlign: 'left', width: '100%' }}
              onClick={() => setSelectedUserId(r.userId)}
            >
              <div className="row between">
                <strong style={{ margin: 0 }}>{r.name}</strong>
                <span className="badge pending">
                  尚未支付 NT${r.unpaidTotal.toLocaleString()}
                </span>
              </div>
              <p className="muted" style={{ margin: '6px 0 0' }}>
                應領 {r.confirmedTotal.toLocaleString()} · 實領{' '}
                {r.paidTotal.toLocaleString()} · 出工 {r.workDays} 天
              </p>
            </button>
          ))
        )}
      </section>

      {activeMember ? (
        <>
          <section className="panel stack">
            <strong>正式薪資單 · {activeMember.name}</strong>
            <p className="muted">確認後保留快照；發放僅提供薪資單，不代表付款。</p>
            {!statements.enabled ? <p>正式薪資單需連線至正式資料服務。</p> : <>
              <button type="button" className="btn btn-steel" disabled={batchExporting || statements.busy || isSaving || statements.loading} onClick={() => { if(window.confirm('確認本月薪資單快照？')) void statements.confirm().catch(()=>undefined) }}>確認薪資單</button>
              {statements.loading ? <p>載入中…</p> : null}
              {statements.error ? <p role="alert">{statements.error.message}</p> : null}
              {statements.statements.map((s,index) => <div className="site-link stack" key={s.id}>
                <strong>V{s.version} · {s.status === 'released' ? '已發放' : '已確認'}</strong>
                <p>{s.confirmed_at.slice(0,10)} 確認</p>
                {index === 0 && s.status === 'confirmed' ? <button type="button" className="btn btn-steel" disabled={batchExporting || statements.busy || isSaving} onClick={()=>{if(window.confirm('發放此版本薪資單？不會執行付款。')) void statements.release(s.id).catch(()=>undefined)}}>發放薪資單</button> : null}
                <div className="grid-2">
                  <button type="button" className="btn btn-ghost" onClick={()=>downloadSalarySlipExcel(salaryStatementExportInput(s),`薪資單_${s.employee_name}_${year}-${month}_V${s.version}`)}>CSV</button>
                  <button type="button" className="btn btn-ghost" onClick={()=>void downloadSalarySlipPdf(salaryStatementExportInput(s),`薪資單_${s.employee_name}_${year}-${month}_V${s.version}`).catch(err=>setFormError(String(err)))}>PDF</button>
                </div>
                <SalaryDeleteButton kind="statement" recordId={s.id} disabled={batchExporting || statements.busy || isSaving} />
              </div>)}
              {!statements.loading && !statements.statements.length ? <p>尚無正式薪資單</p> : null}
            </>}
          </section>

          <section className="panel stack">
            <strong>{activeMember.name} · 薪資設定</strong>
            <div className="field">
              <label>方式</label>
              <select
                value={payType}
                onChange={(e) => setPayType(e.target.value as PayType)}
              >
                {(Object.keys(PAY_TYPE_LABELS) as PayType[]).map((t) => (
                  <option key={t} value={t}>
                    {PAY_TYPE_LABELS[t]}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>基準金額（日薪＝一天）</label>
              <input
                inputMode="numeric"
                value={baseAmount}
                onChange={(e) => setBaseAmount(e.target.value)}
              />
            </div>
            <div className="field">
              <label>生效日</label>
              <input
                type="date"
                value={effectiveFrom}
                onChange={(e) => setEffectiveFrom(e.target.value)}
              />
            </div>
            <p className="muted" style={{ margin: 0, fontSize: '0.85rem' }}>
              日薪：打卡當日工時加總，&gt;4 小時整天、其餘半天，自動進待確認。月薪不自動產薪。
            </p>
            <button
              type="button"
              className="btn btn-steel"
              disabled={isSaving}
              onClick={() =>
                void upsertSetting({
                  userId: activeMember.id,
                  payType,
                  baseAmount: Number(baseAmount),
                  effectiveFrom,
                }).catch((e) => setFormError((e as Error).message))
              }
            >
              儲存設定
            </button>
            {formal ? <>
              <button type="button" className="btn btn-ghost" aria-expanded={showPayHistory} onClick={() => setShowPayHistory(v => !v)}>
                {showPayHistory ? '收起歷史薪資設定' : '查看歷史薪資設定'}
              </button>
              {showPayHistory ? <div className="stack">
                {payHistory.isLoading ? <p className="muted">載入中…</p> : payHistory.error ? <p role="alert">無法載入歷史薪資設定，請重新整理。</p> :
                  payHistory.data?.length ? payHistory.data.map(row => <div className="site-link stack" key={row.id}>
                    <div className="row between">
                      <strong>{row.effective_from} 生效</strong>
                      {row.id === setting?.id ? <span className="badge ok">目前設定</span> : null}
                    </div>
                    <span>{PAY_TYPE_LABELS[row.pay_type as PayType] ?? row.pay_type} · NT${Number(row.base_amount).toLocaleString()}</span>
                    <SalaryDeleteButton kind="setting" recordId={row.id} disabled={isSaving || batchExporting || statements.busy} />
                  </div>) : <p className="muted">尚無薪資設定</p>}
              </div> : null}
            </> : null}
            {syncMsg ? (
              <p className="muted" style={{ margin: 0 }}>
                {syncMsg}
              </p>
            ) : null}
          </section>

          <section className="panel stack">
            <div className="row between">
              <strong>
                {activeMember.name} · {year}/{month}
              </strong>
              <div className="row" style={{ gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() =>
                    downloadSalarySlipExcel(
                      {
                        employeeName: activeMember.name,
                        year,
                        month,
                        setting,
                        entries,
                        payments,
                      },
                      `薪資單_${activeMember.name}_${year}-${month}`,
                    )
                  }
                >
                  匯出 CSV
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() =>
                    void downloadSalarySlipPdf(
                      {
                        employeeName: activeMember.name,
                        year,
                        month,
                        setting,
                        entries,
                        payments,
                      },
                      `薪資單_${activeMember.name}_${year}-${month}`,
                    )
                  }
                >
                  匯出 PDF
                </button>
              </div>
            </div>
            <div className="grid-2">
              <div className="site-link">
                <p>出工天數</p>
                <h3>{summary.workDays}</h3>
              </div>
              <div className="site-link">
                <p>應領</p>
                <h3>NT${summary.confirmedTotal.toLocaleString()}</h3>
              </div>
              <div className="site-link">
                <p>實領</p>
                <h3>NT${summary.paidTotal.toLocaleString()}</h3>
              </div>
              <div className="site-link">
                <p>尚未支付</p>
                <h3>NT${summary.unpaidTotal.toLocaleString()}</h3>
              </div>
            </div>
            {summary.pendingTotal ? (
              <p className="muted" style={{ margin: 0 }}>
                另有待確認 NT${summary.pendingTotal.toLocaleString()}
              </p>
            ) : null}
          </section>

          <section className="panel stack">
            <strong>明細日曆</strong>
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
                const sum = list.reduce((s, e) => s + e.amount, 0)
                return (
                  <button
                    key={cell.day}
                    type="button"
                    className={`attendance-cal-day${selectedDay === cell.day ? ' selected' : ''}${list.length ? ' has-work' : ''}`}
                    style={
                      list.length
                        ? {
                            borderColor: hasPending ? 'var(--status-pending-line)' : 'transparent',
                            borderWidth: hasPending ? 2 : 1,
                            background: hasPending ? 'var(--status-pending-bg)' : 'var(--color-surface)',
                            color: hasPending ? 'var(--status-pending-ink)' : color,
                          }
                        : undefined
                    }
                    onClick={() => setSelectedDay(cell.day)}
                  >
                    <span className="cal-num">{Number(cell.day.slice(8))}</span>
                    {list.length ? (
                      <span style={{ fontSize: 9, lineHeight: 1 }}>
                        {sum >= 1000 ? `${Math.round(sum / 1000)}k` : sum}
                      </span>
                    ) : null}
                  </button>
                )
              })}
            </div>
            <p className="muted" style={{ margin: 0, fontSize: '0.8rem' }}>
              填色＝已確認；框線＝待確認。顏色依項目類別。
            </p>
            {selectedDay ? (
              <div className="stack" style={{ gap: 8 }}>
                <strong>{selectedDay}</strong>
                {dayEntries.length === 0 ? (
                  <div className="empty">當日無薪資項目</div>
                ) : (
                  dayEntries.map((e) => (
                    <SalaryEntryCard
                      key={e.id}
                      entry={e}
                      busy={isSaving || batchExporting || statements.busy}
                      onConfirm={() =>
                        void updateEntryStatus({
                          id: e.id,
                          status: 'confirmed',
                        }).catch((err) =>
                          setFormError((err as Error).message),
                        )
                      }
                      onCancel={() =>
                        void updateEntryStatus({
                          id: e.id,
                          status: 'cancelled',
                          reason: '取消',
                        }).catch((err) =>
                          setFormError((err as Error).message),
                        )
                      }
                      onCorrect={(nextAmount, reason) =>
                        void correctEntry({
                          id: e.id,
                          amount: nextAmount,
                          reason,
                        }).catch((err) =>
                          setFormError((err as Error).message),
                        )
                      }
                    />
                  ))
                )}
              </div>
            ) : null}
          </section>

          <section className="panel stack">
            <strong>
              支付 {paySettleYear}/{paySettleMonth} 月薪資
            </strong>
            <p className="muted" style={{ margin: 0, fontSize: '0.88rem' }}>
              結算月是薪水所屬月份；支付日是實際給錢的日子（例如支付 10 月薪 ·
              11/5）。
            </p>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <select
                value={paySettleYear}
                onChange={(e) => setPaySettleYear(Number(e.target.value))}
              >
                {[now.year, now.year - 1].map((y) => (
                  <option key={y} value={y}>
                    {y} 年
                  </option>
                ))}
              </select>
              <select
                value={paySettleMonth}
                onChange={(e) => setPaySettleMonth(Number(e.target.value))}
              >
                {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                  <option key={m} value={m}>
                    {m} 月
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>實付金額</label>
              <input
                inputMode="numeric"
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                placeholder="例如 15000"
              />
            </div>
            <div className="field">
              <label>支付日</label>
              <input
                type="date"
                value={paidOn}
                onChange={(e) => setPaidOn(e.target.value)}
              />
            </div>
            <button
              type="button"
              className="btn btn-primary btn-block"
              disabled={isSaving || !payAmount}
              onClick={() => {
                setFormError(null)
                void createPayment({
                  employeeId: activeMember.id,
                  employeeName: activeMember.name,
                  settlementYear: paySettleYear,
                  settlementMonth: paySettleMonth,
                  amount: Number(payAmount),
                  paidOn,
                })
                  .then(() => setPayAmount(''))
                  .catch((e) => setFormError((e as Error).message))
              }}
            >
              確認支付 {paySettleMonth} 月薪資
            </button>
            {payments.length > 0 ? (
              <div className="stack" style={{ gap: 6 }}>
                <strong style={{ fontSize: '0.95rem' }}>本月結算之付款</strong>
                {payments.map((p) => (
                  <div key={p.id} className="site-link">
                    <div className="row between">
                      <span>
                        {p.paidOn} · NT${p.amount.toLocaleString()}
                      </span>
                    </div>
                    <SalaryDeleteButton kind="payment" recordId={p.id} disabled={isSaving || batchExporting || statements.busy} />
                  </div>
                ))}
              </div>
            ) : null}
          </section>

          <section className="panel stack">
            <strong>新增其他項目（待確認）</strong>
            <div className="field">
              <label>日期</label>
              <input
                type="date"
                value={entryDate}
                onChange={(e) => setEntryDate(e.target.value)}
              />
            </div>
            <div className="field">
              <label>類別</label>
              <select
                value={category}
                onChange={(e) =>
                  setCategory(e.target.value as SalaryEntryCategory)
                }
              >
                {SALARY_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {SALARY_CATEGORY_LABELS[c]}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>名稱</label>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：案件分紅"
              />
            </div>
            <div className="field">
              <label>金額</label>
              <input
                inputMode="numeric"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>
            <button
              type="button"
              className="btn btn-steel btn-block"
              disabled={isSaving || isLoading}
              onClick={() => {
                setFormError(null)
                void createEntry({
                  userId: activeMember.id,
                  userName: activeMember.name,
                  entryDate,
                  category,
                  amount: Number(amount),
                  title: title || SALARY_CATEGORY_LABELS[category],
                  status: 'pending',
                })
                  .then(() => {
                    setAmount('')
                    setTitle('')
                  })
                  .catch((e) => setFormError((e as Error).message))
              }}
            >
              新增待確認項目
            </button>
          </section>
        </>
      ) : null}

      {formError ? (
        <p style={{ color: 'var(--danger)', margin: 0 }}>{formError}</p>
      ) : null}
    </div>
  )
}

function SalaryEntryCard(props: {
  entry: SalaryEntry
  busy: boolean
  onConfirm: () => void
  onCancel: () => void
  onCorrect: (amount: number, reason: string) => void
}) {
  const { entry: e, busy } = props
  const [showCorrections, setShowCorrections] = useState(false)
  const corrections = useQuery({
    queryKey: ['salary', 'corrections', e.id],
    enabled: showCorrections && isFormalMode(),
    queryFn: async () => {
      if (!supabase) throw new Error('尚未設定資料服務')
      const { data, error } = await supabase.from('salary_entry_corrections').select('id,reason').eq('salary_entry_id', e.id).order('id')
      if (error) throw new Error('無法載入更正紀錄')
      return data ?? []
    },
  })
  const [correcting, setCorrecting] = useState(false)
  const [amt, setAmt] = useState(String(e.amount))
  const [reason, setReason] = useState('')
  const color = 'var(--color-ink)'
  const pending = e.status === 'pending'

  return (
    <div
      className="site-link stack"
      style={{
        borderColor: pending ? 'var(--status-pending-line)' : undefined,
        borderWidth: pending ? 2 : undefined,
        borderStyle: pending ? 'solid' : undefined,
      }}
    >
      <div className="row between">
        <strong style={{ margin: 0, color }}>
          {e.title} · NT${e.amount.toLocaleString()}
        </strong>
        <span className={`badge ${e.status === 'pending' ? 'pending' : e.status === 'confirmed' || e.status === 'paid' ? 'ok' : e.status === 'cancelled' ? 'cancel' : ''}`}>{SALARY_STATUS_LABELS[e.status]}</span>
      </div>
      <p className="muted" style={{ margin: 0, fontSize: '0.85rem' }}>
        {SALARY_CATEGORY_LABELS[e.category]}
        {e.dayFraction === 0.5
          ? ' · 半天'
          : e.dayFraction === 1
            ? ' · 整天'
            : ''}
        {e.note ? ` · ${e.note}` : ''}
      </p>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        {canConfirmSalaryEntry(e.status) ? (
          <button
            type="button"
            className="btn btn-steel"
            disabled={busy}
            onClick={props.onConfirm}
          >
            確認
          </button>
        ) : null}
        {e.status !== 'cancelled' ? (
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy}
            onClick={props.onCancel}
          >
            取消
          </button>
        ) : null}
        {e.status === 'confirmed' || e.status === 'paid' ? (
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy}
            onClick={() => setCorrecting((v) => !v)}
          >
            更正金額
          </button>
        ) : null}
      </div>
      <SalaryDeleteButton kind="entry" recordId={e.id} disabled={busy} />
      {isFormalMode() ? <button type="button" className="btn btn-ghost" onClick={() => setShowCorrections(v => !v)} aria-expanded={showCorrections}>
        {showCorrections ? '收起更正紀錄' : '查看更正紀錄'}
      </button> : null}
      {showCorrections ? <div className="stack">
        {corrections.isLoading ? <p className="muted">載入中…</p> : corrections.error ? <p role="alert">無法載入更正紀錄</p> :
          corrections.data?.length ? corrections.data.map(row => <div key={row.id} className="site-link stack">
            <span>{row.reason}</span>
            <SalaryDeleteButton kind="correction" recordId={row.id} disabled={busy} />
          </div>) : <p className="muted">尚無更正紀錄</p>}
      </div> : null}
      {correcting ? (
        <div className="stack">
          <input
            inputMode="numeric"
            value={amt}
            onChange={(ev) => setAmt(ev.target.value)}
          />
          <input
            value={reason}
            onChange={(ev) => setReason(ev.target.value)}
            placeholder="更正原因"
          />
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => {
              props.onCorrect(Number(amt), reason)
              setCorrecting(false)
            }}
          >
            儲存更正
          </button>
        </div>
      ) : null}
    </div>
  )
}
