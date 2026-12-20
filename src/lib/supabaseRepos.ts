// Stable repository entry point; domain modules share one client and use the composed receiver.
import { teamsRepos } from './repositories/teams'
import { authRepos } from './repositories/auth'
import { membersRepos } from './repositories/members'
import { sitesRepos } from './repositories/sites'
import { notificationsRepos } from './repositories/notifications'
import { attendanceRepos } from './repositories/attendance'
import { salaryRepos } from './repositories/salary'
import { quotesRepos } from './repositories/quotes'
import { changeOrdersRepos } from './repositories/changeOrders'
import { billingRepos } from './repositories/billing'
import { paymentsRepos } from './repositories/payments'
import { lineAccountsRepos } from './repositories/lineAccounts'
import { locationsRepos } from './repositories/locations'
import { photosRepos } from './repositories/photos'
import { reportsRepos } from './repositories/reports'
import { todosRepos } from './repositories/todos'
import { auditRepos } from './repositories/audit'
import { financeRepos } from './repositories/finance'
import { dailyLogsRepos } from './repositories/dailyLogs'

export type { LocationCheckinDeletePreview, ConstructionReportDeletePreview } from './repositories/deletePreviews'

import type { RepositoryContext } from './repositories/context'

export const supabaseRepos = {
  ...teamsRepos,
  ...authRepos,
  ...membersRepos,
  ...sitesRepos,
  ...notificationsRepos,
  ...attendanceRepos,
  ...salaryRepos,
  ...quotesRepos,
  ...changeOrdersRepos,
  ...billingRepos,
  ...paymentsRepos,
  ...lineAccountsRepos,
  ...locationsRepos,
  ...photosRepos,
  ...reportsRepos,
  ...todosRepos,
  ...auditRepos,
  ...financeRepos,
  ...dailyLogsRepos,
} satisfies RepositoryContext
