export type SalaryBatchResult<T> = {
  done: number
  skipped: number
  failures: string[]
  values: T[]
}

/** Run each member independently; a failed member must not prevent later members. */
export async function runSalaryMemberBatch<Member extends { name: string }, T>(
  members: readonly Member[],
  action: (member: Member) => Promise<T | null>,
): Promise<SalaryBatchResult<T>> {
  const result: SalaryBatchResult<T> = { done: 0, skipped: 0, failures: [], values: [] }
  for (const member of members) {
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
