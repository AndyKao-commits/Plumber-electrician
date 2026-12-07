import { describe, expect, it } from 'vitest'
import { assertCompleteSalaryExport, runSalaryMemberBatch } from './salaryBatch'
import { beginOnlineOperation } from '@/lib/onlineOperation'

describe('salary batch partial failures', () => {
  it('continues to later members and reports exactly which member failed', async () => {
    const attempted: string[] = []
    const result = await runSalaryMemberBatch(
      [{ name: '甲' }, { name: '乙' }, { name: '丙' }, { name: '丁' }],
      async ({ name }) => {
        attempted.push(name)
        if (name === '乙') throw new Error('資料載入失敗')
        if (name === '丙') return null
        return name
      },
    )
    expect(attempted).toEqual(['甲', '乙', '丙', '丁'])
    expect(result).toEqual({
      done: 2, skipped: 1, failures: ['乙：資料載入失敗'], values: ['甲', '丁'],
    })
    expect(() => assertCompleteSalaryExport(result.failures)).toThrow('未產生不完整ZIP')
  })

  it('allows complete exports after skipped members', async () => {
    const result = await runSalaryMemberBatch(
      [{ name: '甲' }, { name: '乙' }],
      async ({ name }) => name === '甲' ? '已發放快照' : null,
    )
    expect(result.values).toEqual(['已發放快照'])
    expect(() => assertCompleteSalaryExport(result.failures)).not.toThrow()
  })
})

it('stops the batch after a network interruption even if connectivity returns', async () => {
  const events = new EventTarget()
  const connection = beginOnlineOperation(events, () => true)
  const attempted: string[] = []
  try {
    const result = await runSalaryMemberBatch([{name:'甲'},{name:'乙'},{name:'丙'}], async ({name}) => {
      attempted.push(name)
      events.dispatchEvent(new Event('offline'))
      events.dispatchEvent(new Event('online'))
      return name
    }, connection.assertConnected)
    expect(attempted).toEqual(['甲'])
    expect(result).toMatchObject({done:1,notAttempted:2,interrupted:expect.stringContaining('網路中斷')})
  } finally { connection.dispose() }
})
