import { onlineManager, QueryObserver } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { queryClient, writeBearingQueryOptions } from './queryClient'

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

it('does not replay a write-bearing attendance query on reconnect', async () => {
  queryClient.mount()
  onlineManager.setOnline(false)
  const readWithWrite = vi.fn(async () => {
    if (!onlineManager.isOnline()) throw new Error('offline')
    return 'read'
  })
  const observer = new QueryObserver(queryClient, {
    ...writeBearingQueryOptions,
    queryKey: ['write-bearing-attendance-test'],
    queryFn: readWithWrite,
  })
  const unsubscribe = observer.subscribe(() => {})
  try {
    await vi.waitFor(() => expect(observer.getCurrentResult().isError).toBe(true))
    expect(observer.getCurrentResult().fetchStatus).toBe('idle')
    expect(readWithWrite).toHaveBeenCalledTimes(1)
    onlineManager.setOnline(true)
    await queryClient.resumePausedMutations()
    await Promise.resolve()
    expect(readWithWrite).toHaveBeenCalledTimes(1)
    await expect(observer.refetch()).resolves.toMatchObject({ data: 'read' })
    expect(readWithWrite).toHaveBeenCalledTimes(2)
  } finally { unsubscribe() }
})
