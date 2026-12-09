import { isBrowserOnline } from '@/lib/connectivity'

/** An interrupted operation must be explicitly started again, even after reconnect. */
export function beginOnlineOperation(
  events: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> = window,
  isOnline: () => boolean = isBrowserOnline,
) {
  let interrupted = !isOnline()
  let disposed = false
  const onOffline = () => { interrupted = true }
  events.addEventListener('offline', onOffline)
  return {
    assertConnected() {
      if (!isOnline()) interrupted = true
      if (interrupted || disposed) {
        throw new Error('操作期間網路中斷或操作已結束，請重新連線後再試一次')
      }
    },
    dispose() {
      disposed = true
      events.removeEventListener('offline', onOffline)
    },
  }
}

/** Reuse the caller's guard across nested requests; never start a new operation after an await. */
export async function runOnlineOperation<T>(
  work: (assertConnected: () => void) => Promise<T>,
  parentGuard?: () => void,
): Promise<T> {
  const connection = parentGuard ? null : beginOnlineOperation()
  const assertConnected = parentGuard ?? connection!.assertConnected
  try {
    assertConnected()
    return await work(assertConnected)
  } finally {
    connection?.dispose()
  }
}

/** All business operations require connectivity before dispatch. */
export function assertOnlineForOp(_operation: string, online: boolean): void {
  if (!online) throw new Error('此操作需連線後才能完成')
}
