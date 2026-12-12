import { useCallback, useEffect, useMemo, useState } from 'react'
import { evaluateTrainingCases, type TrainingCase } from '@/domain/nlpEvaluation'
import type { IntentId, ManagedSemanticRule, SemanticStatus } from '@/domain/nlpEngine'
import { supabase } from '@/lib/supabase'
import { intentLabel, statusLabel } from '@/domain/nlpLabels'

const INTENTS: IntentId[] = [
  'attendance.clock_in', 'attendance.clock_out', 'expense.create', 'expense.advance',
  'receipt.create', 'todo.create', 'todo.query', 'site.query', 'quote.query', 'photo.upload', 'location.record',
]
type StoredCase = {
  id: string; redacted_text: string; expected_intent: IntentId | null
  expected_status: SemanticStatus; expected_slots: Record<string, string | number>
  reference_at: string; verified: boolean
}
type RuleRow = {
  kind: ManagedSemanticRule['kind']; intent_id: IntentId
  payload: { term?: string }; priority: number; enabled: boolean
}

export function NlpCasePanel({ organizationId, userId, rules }: {
  organizationId: string; userId: string; rules: RuleRow[]
}) {
  const [cases, setCases] = useState<StoredCase[]>([])
  const [text, setText] = useState('')
  const [intent, setIntent] = useState<IntentId | ''>('')
  const [status, setStatus] = useState<SemanticStatus>('unknown')
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState('')
  const [time, setTime] = useState('')
  const [site, setSite] = useState('')
  const [item, setItem] = useState('')
  const [task, setTask] = useState('')
  const [consent, setConsent] = useState(false)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(false)

  const reload = useCallback(async (): Promise<boolean> => {
    if (!supabase) { setMessage('資料庫未連線，標註功能暫停。'); setLoaded(true); return false }
    try {
      const { data, error } = await supabase.from('nlp_training_cases')
        .select('id,redacted_text,expected_intent,expected_status,expected_slots,reference_at,verified')
        .eq('organization_id', organizationId).order('created_at', { ascending: false }).limit(500)
      if (error) { setMessage('標註資料載入失敗，請確認資料庫版本及權限。'); return false }
      setCases((data ?? []) as StoredCase[])
      return true
    } catch {
      setMessage('連線中斷，標註清單未更新。請重新整理頁面。')
      return false
    } finally { setLoaded(true) }
  }, [organizationId])
  useEffect(() => { void reload() }, [reload])

  const managed = useMemo<ManagedSemanticRule[]>(() => rules
    .filter(row => typeof row.payload?.term === 'string')
    .map(row => ({ kind: row.kind, intentId: row.intent_id, term: row.payload.term!,
      priority: row.priority, enabled: row.enabled })), [rules])
  const evaluation = useMemo(() => evaluateTrainingCases(
    cases.map((row): TrainingCase => ({
      id: row.id, redactedText: row.redacted_text, expectedIntent: row.expected_intent,
      expectedStatus: row.expected_status, expectedSlots: row.expected_slots,
      referenceAt: row.reference_at, verified: row.verified,
    })), managed,
  ), [cases, managed])

  async function save() {
    const value = text.normalize('NFKC').trim()
    if (!supabase || !consent || value.length < 2 || value.length > 500) {
      setMessage('請確認已移除個資，並輸入 2 至 500 字。'); return
    }
    if ((!intent && status !== 'unknown') || (intent && status === 'unknown')) {
      setMessage('選擇「無法辨識」時不要指定操作；其他狀態需選擇操作。'); return
    }
    const slots: Record<string, string | number> = {}
    if (amount) {
      const n = Number(amount)
      if (!Number.isSafeInteger(n) || n <= 0) { setMessage('金額請輸入正整數。'); return }
      slots.amount = n
    }
    if (date) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { setMessage('日期格式請使用 YYYY-MM-DD。'); return }
      slots.date = date
    }
    if (time) {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) { setMessage('時間格式請使用 24 小時 HH:mm。'); return }
      slots.time = time
    }
    if (site.trim()) slots.siteHint = site.trim()
    if (item.trim()) slots.item = item.trim()
    if (task.trim()) slots.task = task.trim()
    setBusy(true)
    try {
      const { error } = await supabase.from('nlp_training_cases').insert({
        organization_id: organizationId, redacted_text: value, expected_intent: intent || null,
        expected_status: status, expected_slots: slots, reference_at: new Date().toISOString(),
        verified: false, created_by: userId,
      })
      if (error) { setMessage('儲存標註失敗，請檢查欄位及權限。'); return }
      setText(''); setConsent(false)
      const refreshed = await reload()
      setMessage(refreshed ? '已建立待確認標註。' : '已寫入，但清單更新失敗。請重新整理頁面。')
    } catch { setMessage('連線中斷，無法確認結果。請重新整理清單後再試。') }
    finally { setBusy(false) }
  }

  async function change(id: string, patch: Record<string, unknown>, success: string) {
    if (!supabase || busy) return
    setBusy(true)
    try {
      const { data, error } = await supabase.from('nlp_training_cases').update(patch)
        .eq('organization_id', organizationId).eq('id', id).eq('verified', false).select('id')
      if (error) { setMessage('更新失敗，請確認權限及資料狀態。'); return }
      const refreshed = await reload()
      setMessage(!data?.length ? '這筆例句已被修改或刪除，請核對更新後的清單。'
        : refreshed ? success : '已寫入，但清單更新失敗。請重新整理頁面。')
    } catch { setMessage('連線中斷，無法確認結果。請重新整理清單後再試。') }
    finally { setBusy(false) }
  }

  async function remove(id: string) {
    if (!supabase || busy || !window.confirm('確定刪除此標註及其測試紀錄？')) return
    setBusy(true)
    try {
      const { data, error } = await supabase.from('nlp_training_cases').delete()
        .eq('organization_id', organizationId).eq('id', id).select('id')
      if (error) { setMessage('刪除失敗，請確認權限。'); return }
      const refreshed = await reload()
      setMessage(!data?.length ? '這筆例句已不在清單中，請核對更新後的資料。'
        : refreshed ? '標註已刪除。' : '已刪除，但清單更新失敗。請重新整理頁面。')
    } catch { setMessage('連線中斷，無法確認結果。請重新整理清單後再試。') }
    finally { setBusy(false) }
  }

  return <section className="panel stack">
    <h2>第 2 步：用例句確認判斷</h2>
    <p>輸入一句話，選你希望判成的操作，再按「新增待確認例句」。列表出現後，核對內容並按「確認標註」。</p>
    <p className="muted">只用已移除姓名、電話、地址等個資的例句。參考時間會固定保存，讓「今天」之後仍能重測。</p>
    <p className="muted">預置的新說法尚未啟用，因此它的例句目前可能顯示「不相符」。核對並確認例句後，按第 3 步的「檢查並啟用」才會用新說法重新檢查。</p>
    <button type="button" onClick={() => {
      setText('準備打烊'); setIntent('attendance.clock_out'); setStatus('recognized')
      setAmount(''); setDate(''); setTime(''); setSite(''); setItem(''); setTask(''); setConsent(false)
    }}>填入教學例句（不會自動保存）</button>
    <label htmlFor="nlp-case-text">師傅說的話（請先移除個資）</label>
    <textarea id="nlp-case-text" rows={3} maxLength={500} value={text} onChange={e => setText(e.target.value)} style={{ width: '100%' }} />
    <label htmlFor="nlp-case-intent">這句話應該判成什麼？</label>
    <select id="nlp-case-intent" value={intent} onChange={e => {
      const value = e.target.value as IntentId | ''
      setIntent(value); setStatus(value ? 'recognized' : 'unknown')
    }} style={{ minHeight: 48 }}>
      <option value="">無法辨識（不指定操作）</option>{INTENTS.map(id => <option key={id} value={id}>{intentLabel(id)}</option>)}
    </select>
    <label htmlFor="nlp-case-status">預期狀態</label>
    <select id="nlp-case-status" value={status} onChange={e => setStatus(e.target.value as SemanticStatus)} style={{ minHeight: 48 }}>
      <option value="unknown">未知</option><option value="recognized">已辨識</option>
      <option value="needs_clarification">需要補充</option>
    </select>
    <details>
      <summary style={{ minHeight: 44, display: 'flex', alignItems: 'center', cursor: 'pointer' }}>進階：這句話還有金額、日期或案件嗎？</summary>
      <p className="muted">沒有就全部留空；只有句子明確提到的資料才填。</p>
    <label htmlFor="nlp-case-amount">金額</label><input id="nlp-case-amount" inputMode="numeric" value={amount} onChange={e => setAmount(e.target.value)} />
    <label htmlFor="nlp-case-date">日期 YYYY-MM-DD</label><input id="nlp-case-date" value={date} onChange={e => setDate(e.target.value)} />
    <label htmlFor="nlp-case-time">時間 HH:mm</label><input id="nlp-case-time" value={time} onChange={e => setTime(e.target.value)} />
    <label htmlFor="nlp-case-site">案件線索</label><input id="nlp-case-site" value={site} onChange={e => setSite(e.target.value)} />
    <label htmlFor="nlp-case-item">品項</label><input id="nlp-case-item" value={item} onChange={e => setItem(e.target.value)} />
    <label htmlFor="nlp-case-task">待辦內容</label><input id="nlp-case-task" value={task} onChange={e => setTask(e.target.value)} />
    </details>
    <label><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} /> 我已移除個資，並確認可保存這筆標註</label>
    <button type="button" disabled={busy || !supabase} onClick={() => void save()} style={{ minHeight: 48 }}>新增待確認例句</button>
    {message && <p role="status">{message}</p>}
    {!loaded && <p>載入標註中…</p>}
    {loaded && cases.length === 0 && <p>尚無標註語句。</p>}
    {loaded && <p>已載入 {evaluation.total} 筆；通過 {evaluation.passed} 筆。
      已確認標註 {evaluation.verifiedTotal} 筆，其中判斷相符 {evaluation.verifiedPassed} 筆。
      {evaluation.verifiedTotal > 0 && ' 此為已標註樣本的比對結果，不代表實際使用正確率。'}
    </p>}
    {cases.map(row => {
      const verdict = evaluation.verdicts.find(v => v.id === row.id)
      return <div key={row.id} className="stack" style={{ borderTop: '1px solid var(--border, #E3EAED)', paddingTop: 16 }}>
        <strong>{row.redacted_text}</strong>
        <span>預期：{intentLabel(row.expected_intent)} · {statusLabel(row.expected_status)} · {row.verified ? '已確認標註' : '待人工確認'}</span>
        <span>回歸：{verdict?.passed ? '相符' : '不相符'}{verdict?.differences.length ? '（' + verdict.differences.map(key => ({ amount: '金額', date: '日期', time: '時間', siteHint: '案件線索', item: '品項', task: '待辦內容', intent: '操作', status: '狀態' } as Record<string, string>)[key] ?? key).join('、') + '）' : ''}</span>
        <div className="row">
          {!row.verified && <button type="button" disabled={busy} onClick={() => {
            if (window.confirm('確認此語句及預期欄位的標註正確？')) void change(row.id, { verified: true, verified_by: userId }, '標註已確認。')
          }}>確認標註</button>}
          <button type="button" disabled={busy} onClick={() => void remove(row.id)}>刪除</button>
        </div>
      </div>
    })}
  </section>
}
