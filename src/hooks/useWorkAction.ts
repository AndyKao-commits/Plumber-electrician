import { useRef, useState } from 'react'
import { toUserMessage } from '@/lib/errors'

/** Guard against a second tap before React commits the pending UI. */
export function useWorkAction() {
  const lock = useRef(false)
  const [running, setRunning] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  async function run(action: () => Promise<string>) {
    if (lock.current) return
    lock.current = true
    setRunning(true)
    setMessage('')
    setError('')
    try {
      setMessage(await action())
    } catch (cause) {
      setError(toUserMessage(cause, '操作失敗，請稍後再試'))
    } finally {
      lock.current = false
      setRunning(false)
    }
  }
  return { run, running, message, error }
}
