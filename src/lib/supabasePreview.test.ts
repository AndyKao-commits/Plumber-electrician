import { afterEach, describe, expect, it, vi } from 'vitest'
import { previewReadOnlyFetch } from './supabase'

afterEach(() => vi.unstubAllGlobals())

describe('read-only preview network guard', () => {
  it('allows profile reads and authentication sessions', async () => {
    const network = vi.fn().mockResolvedValue(new Response(null, { status: 200 }))
    vi.stubGlobal('fetch', network)
    await previewReadOnlyFetch('https://example.supabase.co/rest/v1/profiles', { method: 'GET' })
    await previewReadOnlyFetch('https://example.supabase.co/auth/v1/token?grant_type=password', { method: 'POST' })
    await previewReadOnlyFetch('https://example.supabase.co/auth/v1/token?grant_type=refresh_token', { method: 'POST' })
    expect(network).toHaveBeenCalledTimes(3)
  })

  it('rejects business writes, RPC calls, storage uploads and signup', async () => {
    const network = vi.fn()
    vi.stubGlobal('fetch', network)
    for (const url of [
      'https://example.supabase.co/rest/v1/expenses',
      'https://example.supabase.co/rest/v1/rpc/approve_expense',
      'https://example.supabase.co/storage/v1/object/photos/x',
      'https://example.supabase.co/auth/v1/signup',
    ]) {
      await expect(previewReadOnlyFetch(url, { method: 'POST' })).rejects.toThrow('預覽模式僅供讀取')
    }
    expect(network).not.toHaveBeenCalled()
  })
})
