import { WorkIcon } from '@/components/WorkIcon'
import { RefinedTitle, PlatformBanner } from '@/components/RefinedPage'
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { usePlatformOperator } from '@/hooks/usePlatformOperator'
import { listBuiltInTerms, type IntentId } from '@/domain/nlpEngine'
import { NlpCasePanel } from '@/components/NlpCasePanel'
import { checkRuleActivation, type TrainingCase } from '@/domain/nlpEvaluation'
import type { ManagedSemanticRule, SemanticStatus } from '@/domain/nlpEngine'
import { useUser } from '@/hooks/useUser'
import { supabase } from '@/lib/supabase'
import { isPreviewReadOnly } from '@/lib/supabaseConfig'
import { intentLabel, NLP_KIND_LABELS } from '@/domain/nlpLabels'

const INTENTS: IntentId[] = [
  'attendance.clock_in', 'attendance.clock_out', 'expense.create', 'expense.advance',
  'receipt.create', 'todo.create', 'todo.query', 'site.query', 'quote.query', 'photo.upload', 'location.record',
]
type Kind = 'intent' | 'synonym' | 'example'
type Row = {
  id: string; rule_key: string; kind: Kind; intent_id: IntentId
  payload: { term?: string }; priority: number; enabled: boolean; revision: number
}
type Version = { id: number; rule_id: string; revision: number; change_kind: string; snapshot: Row; changed_at: string }
type Unknown = { id: string; redacted_text: string; status: string; classified_intent: string | null }

export function NlpTrainingPage() {
  const { user, isLoading: userLoading } = useUser()
  const [rows, setRows] = useState<Row[]>([])
  const [versions, setVersions] = useState<Version[]>([])
  const [unknown, setUnknown] = useState<Unknown[]>([])
  const [term, setTerm] = useState('')
  const [unknownText, setUnknownText] = useState('')
  const [unknownConsent, setUnknownConsent] = useState(false)
  const [unknownIntent, setUnknownIntent] = useState<IntentId>('todo.create')
  const [kind, setKind] = useState<Kind>('synonym')
  const [intent, setIntent] = useState<IntentId>('expense.advance')
  const [message, setMessage] = useState('')
  const [ruleNotice, setRuleNotice] = useState<{ id: string; text: string } | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const platform=usePlatformOperator(user)
  const manager = platform.allowed
  const builtIn = listBuiltInTerms()

  const load = useCallback(async (): Promise<boolean> => {
    if (!user || !manager) return false
    if (!supabase) { setLoading(false); setMessage('資料庫未連線，規則管理暫停。'); return false }
    setLoading(true)
    try {
      const [rulesResult, versionsResult, unknownResult] = await Promise.all([
        supabase.from('nlp_rules').select('id,rule_key,kind,intent_id,payload,priority,enabled,revision').eq('organization_id', user.organizationId).order('updated_at', { ascending: false }).limit(100),
        supabase.from('nlp_rule_versions').select('id,rule_id,revision,change_kind,snapshot,changed_at').eq('organization_id', user.organizationId).order('changed_at', { ascending: false }).limit(30),
        supabase.from('nlp_unknown_phrases').select('id,redacted_text,status,classified_intent').eq('organization_id', user.organizationId).order('created_at', { ascending: false }).limit(30),
      ])
      if (rulesResult.error || versionsResult.error || unknownResult.error) {
        setMessage('規則資料讀取失敗，請確認連線與資料庫版本。')
        return false
      }
      setRows((rulesResult.data ?? []) as Row[])
      setVersions((versionsResult.data ?? []) as Version[])
      setUnknown((unknownResult.data ?? []) as Unknown[])
      setMessage('')
      return true
    } catch {
      setMessage('連線中斷，清單未更新。請重新整理頁面。')
      return false
    } finally { setLoading(false) }
  }, [user, manager])

  useEffect(() => { void load() }, [load])

  async function mutate(task: () => Promise<{ error: { message: string } | null }>): Promise<boolean> {
    setBusy(true)
    try {
      const result = await task()
      if (result.error) {
        if (result.error.message === 'stale') {
          await load()
          setMessage('規則已被其他操作修改，清單已更新；請重新檢查後再操作。')
        } else setMessage('操作失敗，請檢查權限或規則內容。')
        return false
      }
      const refreshed = await load()
      setMessage(refreshed ? '已更新規則資料。測試確認後才啟用規則。' : '已寫入，但清單更新失敗。請重新整理頁面。')
      return true
    } catch {
      setMessage('連線中斷，無法確認結果。請重新整理清單後再試。')
      return false
    } finally { setBusy(false) }
  }

  async function create() {
    const value = term.normalize('NFKC').trim()
    if (!user || !supabase || value.length < 2 || value.length > 80) {
      setMessage('詞彙或語句請輸入 2 至 80 字。'); return
    }
    const saved = await mutate(async () => {
      const result = await supabase!.from('nlp_rules').insert({
        organization_id: user.organizationId,
        rule_key: 'custom.' + crypto.randomUUID(),
        kind, intent_id: intent, payload: { term: value },
        enabled: false, created_by: user.id, updated_by: user.id,
      })
      return { error: result.error }
    })
    if (saved) setTerm('')
  }

  async function toggleRule(row: Row) {
    if (!supabase || !user || busy) return
    setBusy(true)
    setRuleNotice(null)
    const report = (text: string) => {
      setMessage(text)
      setRuleNotice({ id: row.id, text })
    }
    try {
      if (!row.enabled) {
        const inventory = await supabase.from('nlp_rules').select('id', { count: 'exact', head: true })
          .eq('organization_id', user.organizationId)
        if (inventory.error || inventory.count !== rows.length) {
          report('規則清單未完整載入，無法驗證所有規則；請整理規則後再啟用。'); return
        }
        const result = await supabase.from('nlp_training_cases')
          .select('id,redacted_text,expected_intent,expected_status,expected_slots,reference_at,verified', { count: 'exact' })
          .eq('organization_id', user.organizationId).limit(500)
        if (result.error || !result.data || result.count !== result.data.length) {
          report('無法完整讀取回歸樣本，規則保持停用。'); return
        }
        const cases: TrainingCase[] = result.data.map(item => ({
          id: item.id, redactedText: item.redacted_text, expectedIntent: item.expected_intent,
          expectedStatus: item.expected_status as SemanticStatus, expectedSlots: item.expected_slots,
          referenceAt: item.reference_at, verified: item.verified,
        }))
        const managed: ManagedSemanticRule[] = rows.map(item => ({
          kind: item.kind, intentId: item.intent_id, term: item.payload?.term ?? '',
          priority: item.priority, enabled: item.enabled,
        }))
        const check = checkRuleActivation(cases, managed, rows.findIndex(item => item.id === row.id))
        if (check !== 'pass') {
          report(check === 'missing_sample'
            ? `請先在第 2 步找到或新增「${row.payload?.term ?? '這句話'}」的例句，確認它應判成「${intentLabel(row.intent_id)}」，按「確認標註」後再回來啟用。`
            : check === 'regression'
              ? '啟用後會讓原本通過的例句判斷錯誤，規則保持停用。'
              : '這條說法的已確認例句仍不相符，請核對分類與擷取結果。')
          return
        }
      }
      const result = await supabase.from('nlp_rules').update({ enabled: !row.enabled })
        .eq('id', row.id).eq('organization_id', user.organizationId)
        .eq('revision', row.revision).select('id')
      if (result.error) { report('規則更新失敗，請確認權限。'); return }
      if (!result.data?.length) {
        await load()
        report('規則已被其他操作修改，清單已更新；請重新檢查後再操作。')
        return
      }
      const refreshed = await load()
      report(refreshed ? (row.enabled ? '規則已停用。' : '規則已啟用，請到語意測試頁確認。')
        : '已寫入，但清單更新失敗。請重新整理頁面。')
    } catch {
      report('連線中斷，無法確認結果。請重新整理清單後再試。')
    } finally { setBusy(false) }
  }

  if (userLoading) return <section className="panel stack"><p>載入帳號中…</p></section>
  if (platform.loading) return <div className="empty">正在確認平台權限…</div>
  if (!manager) return <section className="panel stack" role="alert"><h1>權限不足</h1><Link to="/more">返回更多</Link></section>
  return (
    <div className="stack fade-up nlp-management mock-workspace mock-nlp">
      <PlatformBanner /><RefinedTitle title="語意培訓中心" />
      <section className="refined-nlp-steps stack">
        <div className="mock-steps">{['新增一句說法','確認測試例句','檢查並啟用'].map((label,i)=><div key={label}><span>{i+1}</span><small>{label}</small></div>)}</div>
        {isPreviewReadOnly() && <p role="status">預覽站連接正式資料庫；僅允許管理者修改語意規則、標註與未知語句，業務操作維持停用。</p>}
        <Link className="mock-inline-link" to="/nlp-test">前往語意測試 <WorkIcon name="chevron" /></Link>
        {message && <p role="status">{message}</p>}
        {loading && <p>載入中…</p>}

      </section>
      <section className="panel stack">
        <h2>新增一句說法</h2>

        <details>
          <summary style={{ minHeight: 44, display: 'flex', alignItems: 'center', cursor: 'pointer' }}>進階：說法類別</summary>
          <label htmlFor="nlp-kind">類別</label>
          <select id="nlp-kind" value={kind} onChange={e => setKind(e.target.value as Kind)} style={{ minHeight: 48 }}>
            <option value="synonym">同義詞</option><option value="intent">操作詞</option><option value="example">完整語句範例</option>
          </select>
        </details>
        <div className="refined-nlp-form"><div className="field"><label htmlFor="nlp-term">工作用語</label><input id="nlp-term" placeholder="例如：收工了" maxLength={80} value={term} onChange={e=>setTerm(e.target.value)} /></div>
        <div className="field"><label htmlFor="nlp-intent">系統動作</label><select id="nlp-intent" value={intent} onChange={e=>setIntent(e.target.value as IntentId)}>{INTENTS.map(id=><option key={id} value={id}>{intentLabel(id)}</option>)}</select></div></div>
        <button className="btn btn-primary" type="button" disabled={busy || !supabase} onClick={() => void create()}>先保存這句說法</button><small className="muted">新增後保持停用，確認例句後再啟用。</small>
      </section>

      <section className="panel stack">
        <h2>說法規則清單（{rows.length}）</h2>
        <details><summary>啟用規則說明</summary><p className="muted">每條說法都要有已確認例句；啟用時不能讓既有例句退步。啟用後仍只用於判斷，不會直接執行業務操作。</p></details>
        {!loading && rows.length === 0 && <p>尚無自訂規則。</p>}
        {rows.map(row => <details key={row.id} className="refined-rule-detail"><summary className="refined-rule-row"><WorkIcon name="chat" /><span><strong>{row.payload?.term ?? "(空白)"}</strong><small>→ {intentLabel(row.intent_id)}</small></span><span className={`badge ${row.enabled?"ok":"cancel"}`}>{row.enabled?"已啟用":"已停用"}</span><WorkIcon name="chevron" /></summary><div className="stack refined-rule-actions"><small className="muted">{NLP_KIND_LABELS[row.kind]} · 版本 {row.revision}</small>
          <div className="row">
            <button type="button" disabled={busy} onClick={() => void toggleRule(row)}>{row.enabled ? '停用' : '檢查並啟用'}</button>
            <button type="button" disabled={busy} onClick={() => {
              const value = window.prompt('修改詞彙或語句（2 至 80 字）', row.payload?.term ?? '')?.normalize('NFKC').trim()
              if (!value) return
              if (value.length < 2 || value.length > 80) { setMessage('字數需介於 2 至 80。'); return }
              if (supabase) void mutate(async () => {
                const result = await supabase!.from('nlp_rules').update({ payload: { term: value }, enabled: false })
                  .eq('id', row.id).eq('organization_id', user!.organizationId).eq('revision', row.revision).select('id')
                return { error: result.error ?? (result.data?.length ? null : { message: 'stale' }) }
              })
            }}>修改</button>
            <button type="button" disabled={busy} onClick={() => {
              if (supabase && window.confirm('確定刪除此規則？歷史版本仍保留供稽核。')) void mutate(async () => {
                const result = await supabase!.from('nlp_rules').delete()
                  .eq('id', row.id).eq('organization_id', user!.organizationId).eq('revision', row.revision).select('id')
                return { error: result.error ?? (result.data?.length ? null : { message: 'stale' }) }
              })
            }}>刪除</button>
          </div>
          {ruleNotice?.id === row.id && <p role="status">{ruleNotice.text}</p>}
        </div></details>)}
      </section>
      {user && <NlpCasePanel organizationId={user.organizationId} userId={user.id} rules={rows} />}
      <section className="panel stack">
        <h2>內建基礎語句</h2>
        <p className="muted">目前支援 {builtIn.length} 種操作、{builtIn.reduce((n, rule) => n + rule.terms.length, 0)} 個內建說法，可直接參與測試；下方自訂規則另行管理。</p>
        <details>
          <summary style={{ minHeight: 44, display: 'flex', alignItems: 'center', cursor: 'pointer' }}>查看內建說法</summary>
          {builtIn.map(rule => <p key={rule.intent}><strong>{intentLabel(rule.intent)}</strong>：{rule.terms.join('、')}</p>)}
        </details>
      </section>
      <section className="panel stack">
        <h2>版本紀錄</h2>
        {!loading && versions.length === 0 && <p>尚無修改紀錄。</p>}
        {versions.map(v => <div key={v.id} className="row between">
          <span>{v.snapshot?.payload?.term ?? v.rule_id} · {intentLabel(v.snapshot?.intent_id)} · 第 {v.revision} 版 · {({ created: '新增', updated: '修改', deleted: '刪除' } as Record<string, string>)[v.change_kind] ?? '變更'}</span>
          <button type="button" disabled={busy} onClick={() => {
            if (!supabase || !window.confirm('確定回復這筆規則？回復後會保持停用，請重新測試。')) return
            const current = rows.find(row => row.id === v.rule_id)
            void mutate(async () => {
              const values = { kind: v.snapshot.kind, intent_id: v.snapshot.intent_id, payload: v.snapshot.payload, priority: v.snapshot.priority, enabled: false }
              if (current) {
                const result = await supabase!.from('nlp_rules').update(values)
                  .eq('id', current.id).eq('organization_id', user!.organizationId)
                  .eq('revision', current.revision).select('id')
                return { error: result.error ?? (result.data?.length ? null : { message: 'stale' }) }
              }
              const result = await supabase!.from('nlp_rules').insert({
                ...values, organization_id: user!.organizationId, rule_key: v.snapshot.rule_key,
                created_by: user!.id, updated_by: user!.id,
              })
              return { error: result.error }
            })
          }}>回復為停用</button>
        </div>)}
      </section>
      <section className="panel stack">
        <h2>未知語句</h2>
        <p className="muted">僅管理者手動登錄已去識別語句；不自動保存 LINE 訊息。</p>
        <label htmlFor="nlp-unknown-text">待分類語句</label>
        <textarea id="nlp-unknown-text" rows={2} maxLength={500} value={unknownText} onChange={e => setUnknownText(e.target.value)} style={{ width: '100%' }} />
        <label><input type="checkbox" checked={unknownConsent} onChange={e => setUnknownConsent(e.target.checked)} /> 我已移除個資並確認保存</label>
        <button type="button" disabled={busy || !supabase || !unknownConsent || !unknownText.trim()} onClick={() => {
          const value = unknownText.normalize('NFKC').trim()
          if (value.length < 2 || value.length > 500) { setMessage('語句請輸入 2 至 500 字。'); return }
          if (supabase) void mutate(async () => {
            const result = await supabase!.from('nlp_unknown_phrases').insert({ organization_id: user!.organizationId, redacted_text: value })
            return { error: result.error }
          })
        }}>加入待分類</button>
        <label htmlFor="nlp-unknown-intent">這句話要做什麼？</label>
        <select id="nlp-unknown-intent" value={unknownIntent} onChange={e => setUnknownIntent(e.target.value as IntentId)} style={{ minHeight: 48 }}>
          {INTENTS.map(id => <option key={id} value={id}>{intentLabel(id)}</option>)}
        </select>
        {!loading && unknown.length === 0 && <p>目前沒有經授權收集的未知語句。</p>}
        {unknown.map(item => <div key={item.id} className="stack">
          <p>{item.redacted_text} · {item.status === 'pending' ? '待分類' : item.status === 'classified' ? '已分類' : '已捨棄'}</p>
          {item.status === 'pending' && <button type="button" disabled={busy} onClick={() => {
            if (supabase && window.confirm('確認將這筆去識別語句標註為「' + intentLabel(unknownIntent) + '」？此動作不會自動啟用規則。')) void mutate(async () => {
              const result = await supabase!.from('nlp_unknown_phrases').update({
                status: 'classified', classified_intent: unknownIntent, reviewed_by: user!.id, reviewed_at: new Date().toISOString(),
              }).eq('id', item.id).eq('organization_id', user!.organizationId)
              return { error: result.error }
            })
          }}>確認分類</button>}
          <button type="button" disabled={busy} onClick={() => {
            if (supabase && window.confirm('確定刪除此語句？')) void mutate(async () => {
              const result = await supabase!.from('nlp_unknown_phrases').delete().eq('id', item.id).eq('organization_id', user!.organizationId)
              return { error: result.error }
            })
          }}>刪除語句</button>
        </div>)}
      </section>
      <section className="panel stack">
        <h2>培訓統計</h2>
        <p>詞彙：{rows.filter(r => r.kind === 'synonym').length}　語句範例：{rows.filter(r => r.kind === 'example').length}　啟用規則：{rows.filter(r => r.enabled).length}　待處理未知語句：{unknown.filter(r => r.status === 'pending').length}</p>
        <p className="muted">標註樣本的回歸結果見上方；此處清單最多載入規則 100 筆、未知語句 30 筆，不能視為全量統計或實際使用正確率。</p>
      </section>
    </div>
  )
}
