export type SalaryBatchResult<T> = {
  done: number
  skipped: number
  failures: string[]
  values: T[]
  notAttempted?: number
  interrupted?: string
}

/** Run each member independently; a failed member must not prevent later members. */
export async function runSalaryMemberBatch<Member extends { name: string }, T>(
  members: readonly Member[],
  action: (member: Member) => Promise<T | null>,
  assertConnected?: () => void,
): Promise<SalaryBatchResult<T>> {
  const result: SalaryBatchResult<T> = { done: 0, skipped: 0, failures: [], values: [] }
  for (let index = 0; index < members.length; index++) {
    const member = members[index]
    try {
      assertConnected?.()
    } catch (error) {
      result.notAttempted = members.length - index
      result.interrupted = error instanceof Error ? error.message : '操作已中斷'
      break
    }
    try {
      const value = await action(member)
      if (value === null) result.skipped++
      else {
        result.done++
        result.values.push(value)
      }
    } catch (error) {
      result.failures.push(member.name + '：' + (error instanceof Error ? error.message : '操作失敗'))
    }
  }
  return result
}

/** Never export a ZIP that silently omits a member whose data failed to load. */
export function assertCompleteSalaryExport(failures: readonly string[]): void {
  if (failures.length) throw new Error('有成員資料載入失敗，未產生不完整ZIP：' + failures.join('；'))
}
