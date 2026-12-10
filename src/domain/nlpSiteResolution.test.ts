import { describe, expect, it } from 'vitest'
import { resolveAuthorizedSiteHint } from './nlpSiteResolution'

describe('案件線索僅對授權結果比對', () => {
  const visible = [
    { id: 'a', name: '錦州街', status: 'active' },
    { id: 'b', name: '錦州街二期', status: 'active' },
    { id: 'c', name: '舊工地', status: 'closed' },
  ]
  it('先用精確名稱，再用局部名稱；同名時要求選擇', () => {
    expect(resolveAuthorizedSiteHint('錦州街', visible)).toMatchObject({ status: 'unique', candidates: [{ id: 'a' }] })
    expect(resolveAuthorizedSiteHint('錦州', visible).status).toBe('ambiguous')
    expect(resolveAuthorizedSiteHint('錦州街', [...visible, { id: 'd', name: '錦州街', status: 'active' }]).status).toBe('ambiguous')
  })
  it('不可從未授權或已結案候選中猜案件 ID', () => {
    expect(resolveAuthorizedSiteHint('舊工地', visible).status).toBe('no_match')
    expect(resolveAuthorizedSiteHint('錦州街', []).status).toBe('no_match')
    expect(resolveAuthorizedSiteHint(undefined, visible).status).toBe('missing')
  })
})
