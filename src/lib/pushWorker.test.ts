import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

function worker() {
  const handlers: Record<string, (event: any) => void> = {}
  const showNotification = vi.fn().mockResolvedValue(undefined)
  const openWindow = vi.fn().mockResolvedValue(undefined)
  const navigate = vi.fn().mockResolvedValue(undefined)
  const focus = vi.fn().mockResolvedValue(undefined)
  const self = {
    location: { origin: 'https://example.test' },
    addEventListener: (name: string, callback: (event: any) => void) => { handlers[name] = callback },
    registration: { showNotification },
    clients: { openWindow, matchAll: async () => [{ url: 'https://example.test/profile', navigate, focus }] },
  }
  vm.runInNewContext(readFileSync('public/push-notifications.js', 'utf8'), { self, URL })
  return { handlers, showNotification, openWindow, navigate, focus }
}

describe('phone push worker', () => {
  it('displays a notification and permits only internal destinations', async () => {
    const w = worker()
    let work: Promise<unknown> | undefined
    w.handlers.push({ data: { json: () => ({ title: '早安', body: '記得打卡', url: 'https://evil.test' }) }, waitUntil: (p: Promise<unknown>) => { work = p } })
    await work
    expect(w.showNotification).toHaveBeenCalledWith('早安', expect.objectContaining({ body: '記得打卡', icon: '/app-icon-v2-192.png', data: { url: '/' } }))
  })
  it('keeps a safe internal notice destination', async () => {
    const w = worker()
    let work: Promise<unknown> | undefined
    w.handlers.push({ data: { json: () => ({ title: '待辦已建立', body: '購買材料', url: '/todos?filter=open' }) }, waitUntil: (p: Promise<unknown>) => { work = p } })
    await work
    expect(w.showNotification).toHaveBeenCalledWith('待辦已建立', expect.objectContaining({ data: { url: '/todos?filter=open' } }))
  })
  it('displays a visible fallback for a null payload', () => {
    const w = worker()
    w.handlers.push({ data: { json: () => null }, waitUntil: () => {} })
    expect(w.showNotification).toHaveBeenCalledWith('工程管家提醒', expect.anything())
  })
  it('always displays a visible fallback for invalid JSON', async () => {
    const w = worker()
    w.handlers.push({ data: { json: () => { throw new Error('bad JSON') } }, waitUntil: () => {} })
    expect(w.showNotification).toHaveBeenCalledWith('工程管家提醒', expect.anything())
  })
  it('focuses the existing window and opens the attendance page without making a data write', async () => {
    const w = worker()
    let work: Promise<unknown> | undefined
    const close = vi.fn()
    w.handlers.notificationclick({ notification: { close, data: { url: '/attendance' } }, waitUntil: (p: Promise<unknown>) => { work = p } })
    await work
    expect(close).toHaveBeenCalledOnce()
    expect(w.navigate).toHaveBeenCalledWith('https://example.test/attendance')
    expect(w.focus).toHaveBeenCalledOnce()
    expect(w.openWindow).not.toHaveBeenCalled()
  })
})
