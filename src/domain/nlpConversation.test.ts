import { describe, expect, it } from 'vitest'
import { beginSemanticDraft, continueSemanticDraft } from './nlpConversation'
import { understandWorkText } from './nlpEngine'

const now = new Date('2026-12-09T17:30:00Z')
function sample() {
  return beginSemanticDraft(understandWorkText('我先墊錢', now).actions[0], now)
}

describe('語意草稿多輪安全界線', () => {
  it('補金額和日期，但案件 ID 保持待驗證', () => {
    const first = continueSemanticDraft(sample(), '800元', new Date(now.getTime() + 1000))
    expect(first.status).toBe('collecting')
    if (!first.draft) throw new Error('draft missing')
    expect(first.draft.action.slots.amount).toBe(800)
    const second = continueSemanticDraft(first.draft, '今天', new Date(now.getTime() + 2000))
    if (!second.draft) throw new Error('draft missing')
    expect(second.draft.action.slots.date).toBe('2026-12-10')
    const site = continueSemanticDraft(second.draft, '工地是錦州街', new Date(now.getTime() + 3000))
    if (!site.draft) throw new Error('draft missing')
    expect(site.draft.action.slots.siteHint).toBe('錦州街')
    expect(site.draft.action.missing).toContain('siteId')
    expect(site.draft.action.execution).toBe('none')
  })

  it('暫停、恢復、逾期和取消都不觸發業務操作', () => {
    const draft = sample()
    const later = new Date(now.getTime() + 31 * 60 * 1000)
    expect(continueSemanticDraft(draft, '800元', later).status).toBe('paused')
    const resumed = continueSemanticDraft(draft, '繼續', later)
    expect(resumed.status).toBe('collecting')
    expect(continueSemanticDraft(draft, '取消', later).status).toBe('cancelled')
    expect(continueSemanticDraft(draft, '繼續', new Date(now.getTime() + 25 * 3600000)).status).toBe('expired')
  })

  it('切換意圖要求人工決定', () => {
    const turn = continueSemanticDraft(sample(), '下班', new Date(now.getTime() + 1000))
    expect(turn.status).toBe('switch_confirmation')
    expect(turn.draft?.action.intent).toBe('expense.advance')
  })
})
