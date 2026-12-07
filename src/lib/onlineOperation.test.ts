import { describe, expect, it } from 'vitest'
import { beginOnlineOperation, runOnlineOperation } from './onlineOperation'

describe('online-only multi-step operation', () => {
  it('rejects an operation started offline even if connectivity returns', () => {
    const events = new EventTarget()
    let online = false
    const op = beginOnlineOperation(events, () => online)
    online = true
    events.dispatchEvent(new Event('online'))
    expect(() => op.assertConnected()).toThrow(/網路中斷/)
    op.dispose()
  })

  it('never resumes an interrupted operation after reconnect', () => {
    const events = new EventTarget()
    let online = true
    const op = beginOnlineOperation(events, () => online)
    op.assertConnected()
    online = false
    events.dispatchEvent(new Event('offline'))
    online = true
    events.dispatchEvent(new Event('online'))
    expect(() => op.assertConnected()).toThrow(/網路中斷/)
    op.dispose()
    const next = beginOnlineOperation(events, () => online)
    expect(() => next.assertConnected()).not.toThrow()
    next.dispose()
  })

  it('detects offline state before dispatch even without an offline event', () => {
    const events = new EventTarget()
    let online = true
    const op = beginOnlineOperation(events, () => online)
    online = false
    expect(() => op.assertConnected()).toThrow(/網路中斷/)
    online = true
    expect(() => op.assertConnected()).toThrow(/網路中斷/)
    op.dispose()
  })

  it('rejects late callbacks after operation disposal', () => {
    const op = beginOnlineOperation(new EventTarget(), () => true)
    op.dispose()
    expect(() => op.assertConnected()).toThrow(/操作已結束/)
  })

  it('shares one interrupted guard across location creation, upload and final write', async () => {
    const events = new EventTarget()
    const connection = beginOnlineOperation(events, () => true)
    const writes: string[] = []
    await expect(runOnlineOperation(async assertConnected => {
      writes.push('location')
      events.dispatchEvent(new Event('offline'))
      events.dispatchEvent(new Event('online'))
      await runOnlineOperation(async () => { writes.push('attachment') }, assertConnected)
      writes.push('finance')
    }, connection.assertConnected)).rejects.toThrow(/網路中斷/)
    expect(writes).toEqual(['location'])
    connection.dispose()
  })
})
