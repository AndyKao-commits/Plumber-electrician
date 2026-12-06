import { onlineManager } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { queryClient } from './queryClient'

afterEach(() => {
  onlineManager.setOnline(true)
  queryClient.clear()
  queryClient.unmount()
})

describe('online-only mutation execution', () => {
  it('rejects offline writes without invoking the mutation or replaying on reconnect', async () => {
    queryClient.mount()
    const write = vi.fn(async () => 'saved')
    onlineManager.setOnline(false)
    const mutation = queryClient.getMutationCache().build(queryClient, { mutationFn: write })
    await expect(mutation.execute(undefined)).rejects.toThrow(/網路未連線/)
    expect(mutation.state.isPaused).toBe(false)
    expect(write).not.toHaveBeenCalled()
    onlineManager.setOnline(true)
    await queryClient.resumePausedMutations()
    expect(write).not.toHaveBeenCalled()
    const manual = queryClient.getMutationCache().build(queryClient, { mutationFn: write })
    await expect(manual.execute(undefined)).resolves.toBe('saved')
    expect(write).toHaveBeenCalledTimes(1)
  })

  it('does not retry a failed request, and queries remain available', async () => {
    onlineManager.setOnline(true)
    const write = vi.fn(async () => { throw new Error('request failed') })
    const mutation = queryClient.getMutationCache().build(queryClient, { mutationFn: write })
    await expect(mutation.execute(undefined)).rejects.toThrow('request failed')
    expect(write).toHaveBeenCalledTimes(1)
    await expect(queryClient.fetchQuery({ queryKey: ['online-only-test'], queryFn: async () => 'read' })).resolves.toBe('read')
  })
})
