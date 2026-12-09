import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useUser } from '@/hooks/useUser'
import { isFormalMode } from '@/lib/dataMode'
import { salaryStatementRepo } from '@/lib/salaryStatementRepo'

export function useSalaryStatements(year: number, month: number, employeeId: string, releasedOnly = false) {
  const {user} = useUser()
  const qc = useQueryClient()
  const enabled = Boolean(isFormalMode() && user && employeeId)
  const query = useQuery({
    queryKey:['salary','statements',user?.organizationId,user?.id,employeeId,year,month,releasedOnly],
    enabled,
    queryFn:()=>salaryStatementRepo.list(user!,year,month,employeeId,releasedOnly),
  })
  const invalidate = () => qc.invalidateQueries({queryKey:['salary','statements']})
  const confirm = useMutation({mutationFn:()=>salaryStatementRepo.confirm(user!,employeeId,year,month),onSuccess:invalidate})
  const release = useMutation({mutationFn:(id:string)=>salaryStatementRepo.release(user!,id),onSuccess:invalidate})
  return {enabled, statements:query.data ?? [], loading:query.isLoading, error:query.error ?? confirm.error ?? release.error, confirm:confirm.mutateAsync, release:release.mutateAsync, busy:confirm.isPending || release.isPending}
}
