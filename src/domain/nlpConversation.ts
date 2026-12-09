import {
  extractAmount, extractDate, normalizeWorkText, understandWorkText,
  type ManagedSemanticRule, type SemanticAction,
} from './nlpEngine'

export interface SemanticDraft {
  action: SemanticAction
  createdAt: string
  lastActivityAt: string
}
export type DraftTurn =
  | { status: 'collecting' | 'paused' | 'switch_confirmation'; draft: SemanticDraft; message: string }
  | { status: 'cancelled' | 'expired'; draft: null; message: string }

const PAUSE_MS = 30 * 60 * 1000
const EXPIRE_MS = 24 * 60 * 60 * 1000

export function beginSemanticDraft(action: SemanticAction, now: Date): SemanticDraft {
  return { action: { ...action, slots: { ...action.slots }, missing: [...action.missing],
    ambiguities: [...action.ambiguities], execution: 'none' },
    createdAt: now.toISOString(), lastActivityAt: now.toISOString() }
}

/** An in-memory prototype. Callers must not treat a draft as an authorized business command. */
export function continueSemanticDraft(
  draft: SemanticDraft, input: string, now: Date,
  rules: readonly ManagedSemanticRule[] = [],
): DraftTurn {
  const last = new Date(draft.lastActivityAt).getTime()
  const created = new Date(draft.createdAt).getTime()
  if (!Number.isFinite(last) || !Number.isFinite(created) || !Number.isFinite(now.getTime()) ||
    now.getTime() < last || now.getTime() - created > EXPIRE_MS) {
    return { status: 'expired', draft: null, message: '草稿已過期，請重新開始。' }
  }
  const text = normalizeWorkText(input.slice(0, 500))
  if (input.length > 500 || !text) return { status: 'collecting', draft, message: '請輸入 1 至 500 字。' }
  if (/^(取消|不要了|放棄)$/.test(text)) {
    return { status: 'cancelled', draft: null, message: '已取消語意草稿。' }
  }
  if (now.getTime() - last > PAUSE_MS && !/^(繼續|繼續操作)$/.test(text)) {
    return { status: 'paused', draft, message: '草稿已暫停，請輸入「繼續」或「取消」。' }
  }
  if (/^(繼續|繼續操作)$/.test(text)) {
    return { status: 'collecting', draft: { ...draft, lastActivityAt: now.toISOString() },
      message: '請補充：' + draft.action.missing.join('、') }
  }
  const detected = understandWorkText(text, now, rules)
  if (detected.actions.some(action => action.intent !== draft.action.intent)) {
    return { status: 'switch_confirmation', draft, message: '目前有未完成操作，請先取消或完成，再切換功能。' }
  }
  const slots = { ...draft.action.slots }
  const ambiguities = [...draft.action.ambiguities]
  if (draft.action.missing.includes('amount')) {
    const money = extractAmount(text)
    if (money.amount !== undefined) slots.amount = money.amount
    if (money.ambiguous && !ambiguities.includes('金額有多個或格式不明')) ambiguities.push('金額有多個或格式不明')
  }
  if (draft.action.missing.includes('date')) slots.date = extractDate(text, now) ?? slots.date
  if (draft.action.missing.includes('item')) {
    const item = text.match(/^品項(?:是|為|:|：)\s*(.{1,30})$/)
    if (item?.[1]) slots.item = item[1]
  }
  if (draft.action.missing.includes('siteId')) {
    const site = text.match(/^(?:工地|案件)(?:是|為|:|：)\s*(.{2,40})$/)
    if (site?.[1]) slots.siteHint = site[1]
    // User text never resolves siteId; only the existing authorized site API may do so.
  }
  if (draft.action.missing.includes('task')) {
    const task = text.match(/^待辦(?:是|為|:|：)\s*(.{1,100})$/)
    if (task?.[1]) slots.task = task[1]
  }
  const missing = draft.action.missing.filter(key => key === 'siteId' || slots[key as keyof typeof slots] === undefined)
  const next: SemanticDraft = {
    ...draft, lastActivityAt: now.toISOString(),
    action: { ...draft.action, slots, missing, ambiguities, execution: 'none' },
  }
  return { status: 'collecting', draft: next,
    message: missing.length ? '仍需確認：' + missing.join('、') : '資訊已整理，仍需後端權限驗證與使用者確認。' }
}
