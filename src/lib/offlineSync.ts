/** Offline operations are disabled. Keep historical queue records untouched. */
export type SyncFlushResult = { processed: number; synced: number; failed: number; conflict: number }
const listeners = new Set<() => void>()
export function subscribeOfflineQueue(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export function notifyOfflineQueueChanged(): void {
  for (const listener of listeners) listener()
}
export async function flushOfflineQueue(): Promise<SyncFlushResult> {
  return { processed: 0, synced: 0, failed: 0, conflict: 0 }
}
export function startOfflineSyncListeners(): void {
  // Deliberately do not register reconnect or visibility listeners.
}
