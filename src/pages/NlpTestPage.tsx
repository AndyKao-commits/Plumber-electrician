import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { isBossLike } from '@/domain/roleGroups'
import { understandWorkText, type ManagedSemanticRule, type SemanticResult } from '@/domain/nlpEngine'
import { beginSemanticDraft, continueSemanticDraft, type SemanticDraft } from '@/domain/nlpConversation'
import { useUser } from '@/hooks/useUser'
import { useSites } from '@/hooks/useSites'
import { resolveAuthorizedSiteHint, type SiteCandidate } from '@/domain/nlpSiteResolution'
import { supabase } from '@/lib/supabase'

const INTENT_LABELS: Record<string, string> = {
  'attendance.clock_in': '上班',
  'attendance.clock_out': '下班',
  'expense.create': '新增支出',
  'expense.advance': '新增代墊支出',
  'receipt.create': '新增收款',
  'todo.create': '新增待辦',
  'todo.query': '查詢待辦',
  'site.query': '查詢工程',
  'quote.query': '查詢報價',
}
const SLOT_LABELS: Record<string, string> = {
  amount: '金額', date: '日期', time: '時間', siteHint: '案件線索', siteId: '已驗證案件 ID',
  item: '品項', task: '待辦內容',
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
    <strong>{result.status === 'ambiguous' ? '多筆候選案件，請選擇' : '找到一筆候選案件，正式操作仍需後端驗證'}</strong>
    {result.candidates.map(site => <Link key={site.id} to={`/sites/${site.id}`}>{site.name}</Link>)}
  </div>
}

export function NlpTestPage() {
  const { user } = useUser()
  const { sites, isLoading: sitesLoading, error: sitesError } = useSites()
  const [input, setInput] = useState('')
  const [result, setResult] = useState<SemanticResult | null>(null)
  const [draft, setDraft] = useState<SemanticDraft | null>(null)
  const [followup, setFollowup] = useState('')
  const [draftNotice, setDraftNotice] = useState('')
  const [rules, setRules] = useState<ManagedSemanticRule[]>([])
  const [ruleError, setRuleError] = useState(false)
  const [rulesLoading, setRulesLoading] = useState(true)
  useEffect(() => {
    if (!user || !isBossLike(user) || !supabase) { setRulesLoading(false); return }
    let active = true
    void supabase.from('nlp_rules').select('kind,intent_id,payload,priority,enabled')
      .eq('organization_id', user.organizationId).eq('enabled', true).limit(100).then(({ data, error }) => {
        if (!active) return
        setRuleError(Boolean(error))
        setRules(error ? [] : (data ?? []).filter(row => typeof row.payload?.term === 'string').map(row => ({
          kind: row.kind, intentId: row.intent_id, term: row.payload.term, priority: row.priority, enabled: row.enabled,
        })))
        setRulesLoading(false)
      })
    return () => { active = false }
  }, [user])
  if (!isBossLike(user)) {
    return <section className="panel stack" role="alert"><h1>權限不足</h1><p>此功能僅供管理者使用。</p><Link to="/more">返回更多</Link></section>
  }
  return (
    <div className="stack fade-up nlp-management">
      <section className="panel stack">
        <h1>語意測試</h1>
        <p className="muted">只在目前頁面判斷文字，不會保存語句或變更工程資料。</p>
        <Link to="/nlp-training">管理規則與版本</Link>
        {rulesLoading && <p>載入規則中…</p>}
        {ruleError && <p role="alert">自訂規則載入失敗，測試暫停。請確認資料庫版本與權限。</p>}
        {!rulesLoading && !ruleError && <p>已載入自訂規則：{rules.length} 筆</p>}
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
        <button type="button" style={{ minHeight: 48 }} disabled={!input.trim() || rulesLoading || ruleError} onClick={() => { const now = new Date(); const next = understandWorkText(input, now, rules); setResult(next); setDraft(next.actions.length === 1 && next.actions[0].missing.length ? beginSemanticDraft(next.actions[0], now) : null); setDraftNotice('') }}>測試判斷</button>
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
        <p>已擷取：{JSON.stringify(draft.action.slots)}</p>
        <p>仍需確認：{draft.action.missing.map(key => SLOT_LABELS[key] ?? key).join('、') || '待後端驗證'}</p>
      </section>}
      {draftNotice && <p role="status">{draftNotice}</p>}
      {result && (
        <section className="panel stack" aria-live="polite">
          <h2>判斷結果</h2>
          <p>{result.status === 'unknown' ? '目前無法辨識' : result.status === 'needs_clarification' ? '需要補充或確認資料' : '已辨識，尚未執行'}</p>
          {result.reason && <p>{result.reason}</p>}
          {result.actions.map((action, index) => (
            <div key={index} className="stack" style={{ borderTop: '1px solid var(--border, #E3EAED)', paddingTop: 16 }}>
              <strong>{INTENT_LABELS[action.intent] ?? action.intent}</strong>
              <p>命中詞：{action.matchedRules.join('、')} · 規則分數：{action.score}（不是正確機率）</p>
              {Object.entries(action.slots).map(([key, value]) => <p key={key}>{SLOT_LABELS[key] ?? key}：{value}</p>)}
              <CasePreview hint={action.slots.siteHint} sites={sites} loading={sitesLoading} error={Boolean(sitesError)} />
              {action.missing.length > 0 && <p>尚需確認：{action.missing.map(key => SLOT_LABELS[key] ?? key).join('、')}</p>}
              {action.ambiguities.map((value, n) => <p key={n} role="alert">{value}</p>)}
              <p className="muted">預計功能：{action.intent}；此頁不會執行操作。</p>
            </div>
          ))}
        </section>
      )}
    </div>
  )
}
