import { describe, expect, expectTypeOf, it } from 'vitest'
import { supabaseRepos } from './supabaseRepos'
import type { RepositoryContext } from './repositories/context'
import { attendanceRepos } from './repositories/attendance'
import { auditRepos } from './repositories/audit'
import { authRepos } from './repositories/auth'
import { billingRepos } from './repositories/billing'
import { changeOrdersRepos } from './repositories/changeOrders'
import { dailyLogsRepos } from './repositories/dailyLogs'
import { financeRepos } from './repositories/finance'
import { lineAccountsRepos } from './repositories/lineAccounts'
import { locationsRepos } from './repositories/locations'
import { membersRepos } from './repositories/members'
import { notificationsRepos } from './repositories/notifications'
import { paymentsRepos } from './repositories/payments'
import { photosRepos } from './repositories/photos'
import { quotesRepos } from './repositories/quotes'
import { reportsRepos } from './repositories/reports'
import { salaryRepos } from './repositories/salary'
import { sitesRepos } from './repositories/sites'
import { teamsRepos } from './repositories/teams'
import { todosRepos } from './repositories/todos'

// The public API before the split: intentional additions/removals require updating this contract.
const expectedMethods = [
  'addBillingDocumentItem', 'addChangeOrderItem', 'addQuotationItem', 'advanceSiteDefect',
  'allocatePayment', 'appendAuditLog', 'applyAttendanceCorrection', 'applyCustomerAdvance',
  'approveAttendanceCorrection', 'assignSite', 'batchSettleEmployeeAdvances', 'bindLineUserId',
  'cancelCashReceipt', 'cancelEmployeeAdvance', 'cancelExpenseReport', 'changeOwnPassword',
  'classifyPhotoUpload', 'clearReadNotices', 'clockIn', 'clockOut',
  'completeNotice', 'confirmCashReceipt', 'confirmSiteMediaCleanup', 'correctSalaryEntry',
  'createAssignedTodo', 'createBillingDocument', 'createBillingMilestone', 'createCaseOperatingCost',
  'createCashReceipt', 'createChangeOrder', 'createConstructionReport', 'createCustomerAdvance',
  'createCustomerCreditNote', 'createCustomerPayment', 'createCustomerRefund', 'createEmployeeAdvance',
  'createExpenseReport', 'createLineBindCode', 'createLocationCheckin', 'createManualTodo',
  'createMemberAccount', 'createQuotation', 'createRoleGroup', 'createSalaryEntry',
  'createSalaryPayment', 'createSite', 'createSiteDefect', 'deleteConstructionReportConfirmed',
  'deleteLocationCheckinConfirmed', 'deleteMemberAccount', 'deleteNotice', 'deletePhotoUploads',
  'deleteSite', 'deleteSitePermanently', 'discardPhotoUpload', 'downloadPhotoBlobs',
  'ensureDailyLogDraft', 'ensureWarrantyNotices', 'exportQuotationVersion', 'getChangeOrder',
  'getClockInAddress', 'getConstructionReportDeletePreview', 'getCurrentOrganization', 'getCurrentUser',
  'getEmployeePaySetting', 'getLocationCheckinDeletePreview', 'getOpenAttendance', 'getOrgSpendSettings',
  'getQuotation', 'getQuoteOrganizationName', 'getSite', 'getSiteDeleteImpact',
  'getSitePurgePreview', 'issueBillingDocument', 'linkCashReceiptQuote', 'linkPhotoUpload',
  'linkReceiptPayment', 'listActiveOrgMembers', 'listAdvanceApplications', 'listAllowedSiteIds',
  'listAttendance', 'listAttendanceCorrections', 'listAttendanceForMonth', 'listAuditLogs',
  'listBillingDocumentItems', 'listBillingDocuments', 'listBillingMilestones', 'listCaseOperatingCosts',
  'listCashReceipts', 'listChangeOrderItems', 'listChangeOrders', 'listConstructionReports',
  'listCustomerAdvances', 'listCustomerCreditNotes', 'listCustomerPayments', 'listCustomerRefunds',
  'listDailyLogVersions', 'listDailyLogs', 'listEmployeeAdvances', 'listExpenseReports',
  'listLocationCheckins', 'listNotices', 'listOrgProfiles', 'listOwnWorkspaceMemberships',
  'listPaymentAllocations', 'listPendingAttendanceCorrections', 'listPendingSitePurgeCleanups', 'listPhotoUploads',
  'listQuotationItems', 'listQuotationVersions', 'listQuotations', 'listReceiptPaymentLinks',
  'listRoleGroups', 'listSalaryEntries', 'listSalaryPayments', 'listSiteDefects',
  'listSiteMemberIds', 'listSites', 'listTeamPresence', 'manageBillingRecord',
  'markNoticeRead', 'orgHasSiteAssignments', 'publishDailyLog', 'publishQuotation',
  'purgeCashReceipt', 'purgeExpenseReport', 'rejectAttendanceCorrection', 'removeChangeOrderItem',
  'removeQuotationItem', 'renameCurrentOrganization', 'reorderQuotationItems', 'reviewExpenseReport',
  'setChangeOrderStatus', 'setMemberAccess', 'setQuoteWorkflowStatus', 'setSiteMembers',
  'signIn', 'signOut', 'signUp', 'softDeleteQuotation',
  'softDeleteQuotationVersion', 'syncAttendanceDailyWages', 'syncLineRichMenu', 'updateDailyLogBody',
  'updateOrgSpendSettings', 'updateProfile', 'updateQuotationItem', 'updateQuotationMeta',
  'updateRoleGroupFeatures', 'updateSalaryEntryStatus', 'updateSiteDetails', 'updateSiteStatus',
  'updateSiteWarranty', 'uploadAppPhoto', 'uploadReceiptPhoto', 'upsertEmployeePaySetting',
  'voidLinkedReceiptPayment',
]

const modules = [
  attendanceRepos,
  auditRepos,
  authRepos,
  billingRepos,
  changeOrdersRepos,
  dailyLogsRepos,
  financeRepos,
  lineAccountsRepos,
  locationsRepos,
  membersRepos,
  notificationsRepos,
  paymentsRepos,
  photosRepos,
  quotesRepos,
  reportsRepos,
  salaryRepos,
  sitesRepos,
  teamsRepos,
  todosRepos,
]

describe('repository composition', () => {
  it('retains every public method without duplicate keys or overwritten implementations', () => {
    const methods = modules.flatMap(module => Object.keys(module))
    expect(methods.sort()).toEqual([...expectedMethods].sort())
    expect(new Set(methods).size).toBe(methods.length)
    expect(Object.keys(supabaseRepos).sort()).toEqual([...expectedMethods].sort())
    for (const module of modules) {
      for (const [name, implementation] of Object.entries(module)) {
        expect(supabaseRepos[name as keyof typeof supabaseRepos]).toBe(implementation)
      }
    }
  })
  it('keeps cross-module method signatures aligned with the composed API', () => {
    expectTypeOf<Pick<typeof supabaseRepos, keyof RepositoryContext>>().toEqualTypeOf<RepositoryContext>()
  })
})
