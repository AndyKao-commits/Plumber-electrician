import { describe, expect, it, vi } from 'vitest'

vi.mock('./supabase', () => ({
  supabase: null,
}))

describe('safeNotify non-blocking', () => {
  it('does not throw when supabase is not configured', async () => {
    const { safeNotify, safeNotifyApprovers } = await import('./lineNotify')
    await expect(
      safeNotify({
        recipientIds: ['u1'],
        eventType: 'purchase.approved',
        title: 't',
      }),
    ).resolves.toBeUndefined()
    await expect(
      safeNotifyApprovers({
        eventType: 'purchase.pending',
        title: 't',
      }),
    ).resolves.toBeUndefined()
  })
})

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }))
describe('online-only notice RPC', () => {
  it('does not call RPC offline, and sends once when explicitly called online', async () => {
    vi.resetModules()
    vi.doMock('./supabase', () => ({ supabase: { rpc: mocks.rpc } }))
    vi.stubGlobal('navigator', { onLine: false })
    try {
      mocks.rpc.mockResolvedValue({ data: ['u1'], error: null })
      const { safeNotify, safeNotifyApprovers } = await import('./lineNotify')
      const input = { recipientIds: ['u1'], eventType: 'purchase.approved' as const, title: 't' }
      await safeNotify(input)
      await safeNotifyApprovers(input)
      expect(mocks.rpc).not.toHaveBeenCalled()
      vi.stubGlobal('navigator', { onLine: true })
      expect(mocks.rpc).not.toHaveBeenCalled()
      await safeNotify(input)
      expect(mocks.rpc).toHaveBeenCalledTimes(1)
      expect(mocks.rpc).toHaveBeenCalledWith('create_org_notices', expect.any(Object))
    } finally {
      vi.unstubAllGlobals()
      vi.doUnmock('./supabase')
      vi.resetModules()
    }
  })
})
