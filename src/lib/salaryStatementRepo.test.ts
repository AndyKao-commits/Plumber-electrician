import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppUser } from '@/domain/types'

const state = vi.hoisted(() => ({
  rows: [] as Array<{ id: string; version: number }>,
  ranges: [] as Array<[number, number]>,
  failOffset: -1,
}))

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: (table: string) => {
      if (table !== 'salary_statements') throw new Error('unexpected table')
      let offset = 0
      let end = 0
      const query = {
        select: () => query,
        eq: () => query,
        order: () => query,
        range: (start: number, last: number) => {
          offset = start
          end = last
          state.ranges.push([start, last])
          return query
        },
        then: (resolve: (value: unknown) => void) => Promise.resolve(
          offset === state.failOffset
            ? { data: null, error: { message: '第二頁故障' } }
            : { data: state.rows.slice(offset, end + 1), error: null },
        ).then(resolve),
      }
      return query
    },
  },
}))

import { salaryStatementRepo } from './salaryStatementRepo'
const actor = { id: 'employee', organizationId: 'org', role: 'employee' } as AppUser

describe('salary statement repository pagination', () => {
  beforeEach(() => {
    state.rows = []
    state.ranges = []
    state.failOffset = -1
  })

  it('loads beyond the 100-row page boundary without losing versions', async () => {
    state.rows = Array.from({ length: 101 }, (_, index) => ({ id: String(index), version: 101 - index }))
    const rows = await salaryStatementRepo.list(actor, 2026, 11, 'employee', true)
    expect(rows).toHaveLength(101)
    expect(rows[100].id).toBe('100')
    expect(state.ranges).toEqual([[0, 99], [100, 199]])
  })

  it('rejects a failed later page instead of returning an incomplete batch', async () => {
    state.rows = Array.from({ length: 101 }, (_, index) => ({ id: String(index), version: 101 - index }))
    state.failOffset = 100
    await expect(salaryStatementRepo.list(actor, 2026, 11, 'employee', true)).rejects.toThrow('第二頁故障')
    expect(state.ranges).toEqual([[0, 99], [100, 199]])
  })
})
