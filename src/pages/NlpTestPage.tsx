import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { isBossLike } from '@/domain/roleGroups'
import { understandWorkText, type ManagedSemanticRule, type SemanticResult } from '@/domain/nlpEngine'
import { beginSemanticDraft, continueSemanticDraft, type SemanticDraft } from '@/domain/nlpConversation'
import { useUser } from '@/hooks/useUser'
import { useSites } from '@/hooks/useSites'
import { resolveAuthorizedSiteHint, type SiteCandidate } from '@/domain/nlpSiteResolution'
import { supabase } from '@/lib/supabase'
import { intentLabel, statusLabel } from '@/domain/nlpLabels'

const EXAMPLES = [
  { label: '下班打卡', text: '收工' },
  { label: '員工代墊', text: '今天買水管花了八百塊，我先墊的' },
  { label: '材料數量與價格', text: '今天買了水管2支800元' },
  { label: '查詢案件', text: '查案件' },
  { label: '施工照片', text: '上傳施工照片' },
  { label: '施工地點', text: '紀錄施工地點' },
] as const
const SLOT_LABELS: Record<string, string> = {
  amount: '金額', date: '日期', time: '時間', siteHint: '案件線索', siteId: '案件（尚未確認）',
  item: '品項', quantity: '數量', unit: '單位', task: '待辦內容', photos: '照片（需於表單選擇）', location: '位置（需於表單取得）',
}

function CasePreview({ hint, sites, loading, error }: {
  hint?: string; sites: SiteCandidate[]; loading: boolean; error: boolean
}) {
  if (!hint) return null
  if (loading) return <p>查詢授權案件中…</p>
  if (error) return <p role="alert">案件查詢失敗，無法確認案件。</p>
  const result = resolveAuthorizedSiteHint(hint, sites)
  if (result.status === 'no_match') return <p>找不到符合權限的案件，請補充案件資訊。</p>
  if (result.status === 'missing') return null
  return <div className="stack">
    <strong>{result.status === 'ambiguous'
      ? '找到多筆候選案件；此頁無法選定，正式操作前需由使用者確認'
      : '找到一筆候選案件；正式操作前仍需確認並由後端驗證'}</strong>
    <ul>
      {result.candidates.map(site => <li key={site.id}>{site.name}</li>)}
    </ul>
  </div>
}

export function NlpTestPage() {
  const { user } = useUser()
  const [input, setInput] = useState('')
  const [result, setResult] = useState<SemanticResult | null>(null)
  const needsSites = isBossLike(user) && Boolean(result?.actions.some(action => action.slots.siteHint))
  const { sites, isLoading: sitesLoading, error: sitesError } = useSites({ enabled: needsSites })
  const [draft, setDraft] = useState<SemanticDraft | null>(null)
  const [followup, setFollowup] = useState('')
  const [draftNotice, setDraftNotice] = useState('')
  const [rules, setRules] = useState<ManagedSemanticRule[]>([])
  const [ruleError, setRuleError] = useState(false)
  const [rulesLoading, setRulesLoading] = useState(true)
  useEffect(() => {
    if (!user || !isBossLike(user) || !supabase) { setRulesLoading(false); return }
    let active = true
    void (async () => {
      try {
        const { data, error } = await supabase.from('nlp_rules').select('kind,intent_id,payload,priority,enabled')
          .eq('organization_id', user.organizationId).eq('enabled', true).limit(100)
        if (!active) return
        setRuleError(Boolean(error))
        setRules(error ? [] : (data ?? []).filter(row => typeof row.payload?.term === 'string').map(row => ({
          kind: row.kind, intentId: row.intent_id, term: row.payload.term, priority: row.priority, enabled: row.enabled,
        })))
      } catch {
        if (!active) return
        setRuleError(true); setRules([])
      } finally {
        if (active) setRulesLoading(false)
      }
    })()
    return () => { active = false }
  }, [user])
  function runTest(text: string) {
    const now = new Date()
    const next = understandWorkText(text, now, rules)
    setInput(text)
    setResult(next)
    setDraft(next.actions.length === 1 && next.actions[0].missing.length ? beginSemanticDraft(next.actions[0], now) : null)
    setDraftNotice('')
  }
  if (!isBossLike(user)) {
    return <section className="panel stack" role="alert"><h1>權限不足</h1><p>此功能僅供管理者使用。</p><Link to="/more">返回更多</Link></section>
  }
  return (
    <div className="stack fade-up nlp-management">
      <section className="panel stack">
        <h1>試一句工作用語</h1>
        <p>按下方示範，畫面會告訴你「想做什麼」和「還缺什麼」。例如按「下班打卡」，可看到系統如何判斷「收工」。</p>
        <p className="muted">這裡只練習判斷，不保存語句，也不會真的打卡、記帳或修改工程資料。</p>
        <Link to="/nlp-training">我要教系統新的說法</Link>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {EXAMPLES.map(example => <button key={example.label} type="button" disabled={rulesLoading} style={{ minHeight: 44 }} onClick={() => runTest(example.text)}>試試：{example.label}</button>)}
        </div>
        {rulesLoading && <p>載入規則中…</p>}
        {ruleError && <p role="alert">自訂規則尚未載入；目前只使用內建規則測試。培訓功能需先確認資料庫版本與權限。</p>}
        {!rulesLoading && !ruleError && <p>目前已啟用自訂說法：{rules.length} 筆。停用中的說法不參與判斷；內建說法仍可使用。</p>}
        <label htmlFor="nlp-text">輸入工作用語</label>
        <textarea
          id="nlp-text"
          value={input}
          maxLength={500}
          rows={4}
          onChange={event => { setInput(event.target.value); setResult(null); setDraft(null); setDraftNotice('') }}
          placeholder="例如：今天錦州街買水管花了八百塊，我先墊的"
          style={{ width: '100%', minHeight: 100 }}
        />
        <button type="button" style={{ minHeight: 48 }} disabled={!input.trim() || rulesLoading} onClick={() => runTest(input)}>測試判斷</button>
      </section>
      {draft && <section className="panel stack">
        <h2>多輪草稿測試</h2>
        <p className="muted">草稿僅在此頁記憶體中；未查詢案件 ID，也不會執行業務操作。</p>
        <label htmlFor="nlp-followup">補充資料、繼續或取消</label>
        <input id="nlp-followup" maxLength={500} value={followup} onChange={event => setFollowup(event.target.value)} style={{ minHeight: 48 }} />
        <button type="button" disabled={!followup.trim()} onClick={() => {
          const turn = continueSemanticDraft(draft, followup, new Date(), rules)
          setDraft(turn.draft); setDraftNotice(turn.message); setFollowup('')
        }} style={{ minHeight: 48 }}>測試下一輪</button>
        <p>已擷取：{Object.entries(draft.action.slots).filter(([, value]) => value !== undefined && value !== '').map(([key, value]) => `${SLOT_LABELS[key] ?? '資料'}：${value}`).join('、') || '尚無'}</p>
        <p>仍需確認：{draft.action.missing.map(key => SLOT_LABELS[key] ?? key).join('、') || '待後端驗證'}</p>
      </section>}
      {draftNotice && <p role="status">{draftNotice}</p>}
      {result && (
        <section className="panel stack" aria-live="polite">
          <h2>系統聽懂了嗎？</h2>
          <p><strong>{statusLabel(result.status)}</strong></p>
          {result.reason && <p>{result.reason}</p>}
          {result.actions.map((action, index) => (
            <div key={index} className="stack" style={{ borderTop: '1px solid var(--border, #E3EAED)', paddingTop: 16 }}>
              <strong>{intentLabel(action.intent)}</strong>
              <p>聽到的關鍵字：{action.matchedRules.join('、') || '無'}</p>
              {Object.entries(action.slots).filter(([, value]) => value !== undefined && value !== '').map(([key, value]) => <p key={key}>{SLOT_LABELS[key] ?? key}：{value}</p>)}
              {action.intent.startsWith('attendance.') && !action.slots.date && !action.slots.time &&
                <p className="muted">這句話沒有提供日期或時間；測試不會猜測或建立打卡紀錄。</p>}
              <CasePreview hint={action.slots.siteHint} sites={sites} loading={sitesLoading} error={Boolean(sitesError)} />
              {action.missing.length > 0 && <p>尚需確認：{action.missing.map(key => SLOT_LABELS[key] ?? key).join('、')}</p>}
              {action.ambiguities.map((value, n) => <p key={n} role="alert">{value}</p>)}
              <p className="muted">這只是判斷示範，沒有執行「{intentLabel(action.intent)}」。</p>
            </div>
          ))}
          <details>
            <summary style={{ minHeight: 44, display: 'flex', alignItems: 'center', cursor: 'pointer' }}>查看判斷細節</summary>
            {result.actions.map((action, index) => <p key={index}>{intentLabel(action.intent)}：規則分數 {action.score}（只用於排序，不是正確機率）</p>)}
          </details>
        </section>
      )}
    </div>
  )
}
