import { assertCanApproveAttendanceCorrection } from '@/domain/permissions'
import { assertFeature } from '@/domain/featureAccess'
import {
  assertSiteStatus,
  assertSiteStatusTransition,
} from '@/domain/siteStatus'
import {
  buildSiteDeleteImpact,
  deletedSiteFinanceLabel,
} from '@/domain/siteDeleteImpact'
import {
  isBossLike,
  isPrimaryBoss,
  permissionRoleOf,
  withNormalizedFeatures,
} from '@/domain/roleGroups'
import {
  assertCanExportQuote,
  assertCanMarkQuoteAccept,
} from '@/domain/permissions'
import {
  assertBillingDocumentEditable,
  assertCanManageBilling,
  assertIssueDoesNotExceedContract,
  buildBillingSnapshot,
  calcBillingTotals,
  canCreateBillingForQuote,
  sumIssuedBillingAmount,
} from '@/domain/billing'
import {
  assertAdvanceApplicationFits,
  assertAllocationFits,
  assertCanManagePayments,
  billingDocumentOpenAmount,
  canRecordPaymentForQuote,
  sumAllocations,
} from '@/domain/payments'
import {
  assertCanManageRefunds,
  assertCreditNoteFits,
  assertRefundFits,
  canIssueCreditOrRefund,
  refundsOnPayment,
  sumIssuedCredits,
} from '@/domain/refunds'
import {
  assertCanRecordOperatingCost,
  assertOperatingCostAmount,
} from '@/domain/financeSummary'
import {
  assertCanMarkChangeOrderAccept,
  assertChangeOrderEditable,
  calcChangeOrderTotals,
  canCreateChangeOrder,
  effectiveContractAmountWithChangeOrders,
} from '@/domain/changeOrders'
import {
  assertCanSoftDeleteQuoteCase,
  assertCanSoftDeleteQuoteVersion,
} from '@/domain/quoteDelete'
import {
  assertQuoteAssociation,
  assertQuoteDraftEditable,
  calcQuoteItemAmount,
} from '@/domain/rules'
import {
  buildQuoteExportSnapshot,
  calcQuoteTotals,
  legacyStatusFromWorkflow,
} from '@/domain/quoteWorkflow'
import type {
  AdvanceApplication,
  AppNotice,
  AppUser,
  AttendanceCorrection,
  AttendanceRecord,
  LocationCheckin,
  TeamPresence,
  BillingDocument,
  BillingDocumentItem,
  BillingMilestone,
  ChangeOrder,
  ChangeOrderItem,
  ChangeOrderKind,
  ChangeOrderStatus,
  CaseOperatingCost,
  CustomerAdvance,
  CustomerCreditNote,
  CustomerPayment,
  CustomerRefund,
  OperatingCostKind,
  ExpenseReport,
  EmployeeAdvance,
  EmployeePaySetting,
  SalaryEntry,
  SalaryEntryCategory,
  SalaryEntryStatus,
  SalaryPayment,
  CashReceiptReport,
  PayType,
  AuditLogEntry,
  PaymentAllocation,
  PaymentMethod,
  Quotation,
  QuotationItem,
  QuotationItemKind,
  QuotationVersion,
  QuoteExportFormat,
  QuoteWorkflowStatus,
  RepairCase,
  SiteProject,
  TaxMode,
} from '@/domain/types'
import {
  assertBossCancelFinance,
  assertBossFinalize,
  assertCanCancelExpense,
  assertCanCancelReceipt,
  assertCanConfirmReceipt,
  assertCanReviewExpense,
  assertExpenseItem,
  assertPositiveMoney,
  computeCaseFinance,
  nextSiteReceiptSequence,
  resolveFieldCashTarget,
} from '@/domain/fieldFinance'
import {
  assertAdvanceItem,
  assertCanCancelAdvance,
  assertCanSettleAdvances,
  buildSettleExpenseItem,
} from '@/domain/employeeAdvances'
import {
  assertBossSalaryAction,
  assertCorrectionReason,
  assertPayType,
  assertSalaryAmount,
  assertSalaryCategory,
  canConfirmSalaryEntry,
  canMarkSalaryPaid,
  periodFromDate,
} from '@/domain/salary'
import { buildDailyWageDrafts } from '@/domain/salaryDailyWage'
import { buildAuditEntry, type AuditAction } from '@/domain/auditLog'
import {
  assertSpendSettingsInput,
  defaultOrgSpendSettings,
  requiresBossReview,
  type OrgSpendSettings,
} from '@/domain/orgSpendSettings'
import { filterSitesByAccess } from '@/domain/siteAccess'
import {
  assertAccountStatus,
  normalizeProfileFields,
  normalizeProfileName,
} from '@/domain/profileFields'
import { formatTaipei, taipeiDateString } from '@/lib/time'

const ORG_ID = 'org-demo'

const KEYS = {
  sessionUserId: 'eg.sessionUserId',
  users: 'eg.users.v2',
  sites: 'eg.sites.v2',
  attendance: 'eg.attendance.v2',
  attendanceCorrections: 'eg.attendanceCorrections.v1',
  locationCheckins: 'eg.locationCheckins.v1',
  notices: 'eg.notices.v1',
  shortcuts: 'eg.shortcuts.v2',
  repairCases: 'eg.repairCases.v2',
  quotations: 'eg.quotations.v2',
  quotationItems: 'eg.quotationItems.v1',
  quotationVersions: 'eg.quotationVersions.v1',
  changeOrders: 'eg.changeOrders.v1',
  changeOrderItems: 'eg.changeOrderItems.v1',
  billingMilestones: 'eg.billingMilestones.v1',
  billingDocuments: 'eg.billingDocuments.v1',
  billingDocumentItems: 'eg.billingDocumentItems.v1',
  customerPayments: 'eg.customerPayments.v1',
  paymentAllocations: 'eg.paymentAllocations.v1',
  customerAdvances: 'eg.customerAdvances.v1',
  advanceApplications: 'eg.advanceApplications.v1',
  customerCreditNotes: 'eg.customerCreditNotes.v1',
  customerRefunds: 'eg.customerRefunds.v1',
  caseOperatingCosts: 'eg.caseOperatingCosts.v1',
  expenseReports: 'eg.expenseReports.v1',
  cashReceipts: 'eg.cashReceipts.v1',
  employeeAdvances: 'eg.employeeAdvances.v1',
  employeePaySettings: 'eg.employeePaySettings.v1',
  salaryEntries: 'eg.salaryEntries.v1',
  salaryPayments: 'eg.salaryPayments.v1',
  salaryCorrections: 'eg.salaryCorrections.v1',
  auditLogs: 'eg.auditLogs.v1',
  orgSpendSettings: 'eg.orgSpendSettings.v1',
  siteMembers: 'eg.siteMembers.v1',
  roleGroups: 'eg.roleGroups.v1',
} as const

type SiteMemberRow = {
  siteId: string
  userId: string
  createdAt: string
}

const emptySiteMembers: SiteMemberRow[] = []

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

const emptyUsers: AppUser[] = []
const emptySites: SiteProject[] = []
const emptyAttendance: AttendanceRecord[] = []
const emptyNotices: AppNotice[] = []
const emptyRepairs: RepairCase[] = []
const emptyQuotes: Quotation[] = []
const emptyQuoteItems: QuotationItem[] = []
const emptyQuoteVersions: QuotationVersion[] = []
const emptyChangeOrders: ChangeOrder[] = []
const emptyChangeOrderItems: ChangeOrderItem[] = []
const emptyBillingMilestones: BillingMilestone[] = []
const emptyBillingDocuments: BillingDocument[] = []
const emptyBillingDocumentItems: BillingDocumentItem[] = []
const emptyCustomerPayments: CustomerPayment[] = []
const emptyPaymentAllocations: PaymentAllocation[] = []
const emptyCustomerAdvances: CustomerAdvance[] = []
const emptyAdvanceApplications: AdvanceApplication[] = []
const emptyCustomerCreditNotes: CustomerCreditNote[] = []
const emptyCustomerRefunds: CustomerRefund[] = []
const emptyCaseOperatingCosts: CaseOperatingCost[] = []
const emptyExpenseReports: ExpenseReport[] = []
const emptyCashReceipts: CashReceiptReport[] = []
const emptyEmployeeAdvances: EmployeeAdvance[] = []
const emptyEmployeePaySettings: EmployeePaySetting[] = []
const emptySalaryEntries: SalaryEntry[] = []
const emptySalaryPayments: SalaryPayment[] = []
const emptySalaryCorrections: Array<{
  id: string
  salaryEntryId: string
  beforeJson: string
  afterJson: string
  reason: string
  correctedBy: string
  createdAt: string
}> = []
const emptyAuditLogs: AuditLogEntry[] = []

function write<T>(key: string, value: T) {
  localStorage.setItem(key, JSON.stringify(value))
}

function normalizeLocalRepair(r: RepairCase & { title?: string }): RepairCase {
  const problemDescription =
    r.problemDescription?.trim() || r.title?.trim() || '（未填問題）'
  return {
    ...r,
    caseNumber: r.caseNumber || `RC-${r.id.slice(-6)}`,
    problemDescription,
    title: r.title?.trim() || problemDescription,
    status: r.status || 'pending_schedule',
    customerName: r.customerName ?? null,
    customerId: r.customerId ?? null,
    siteId: r.siteId ?? null,
    updatedAt: r.updatedAt || r.createdAt,
  }
}

function normalizeLocalQuote(q: Quotation): Quotation {
  const workflowStatus =
    q.workflowStatus ||
    (q.status === 'published'
      ? 'exported'
      : q.status === 'void'
        ? 'cancelled'
        : 'editing')
  return {
    ...q,
    workflowStatus,
    quoteNumber: q.quoteNumber || `Q-${q.id.slice(-8).toUpperCase()}`,
    customerName: q.customerName || '',
    siteAddress: q.siteAddress || '',
    discount: Number(q.discount ?? 0) || 0,
    currentVersion: Number(q.currentVersion ?? 0) || 0,
    updatedAt: q.updatedAt || q.createdAt,
    paymentTerms: q.paymentTerms ?? '依約定',
  }
}

function seedIfNeeded() {
  const users = read(KEYS.users, emptyUsers)
  if (users.length > 0) return

  const now = new Date().toISOString()
  const seededUsers: AppUser[] = [
    {
      id: 'user-boss',
      organizationId: ORG_ID,
      name: '老闆',
      role: 'boss',
      email: 'boss@example.com',
      payType: 'monthly',
      financeAuthorized: true,
      nickname: '老闆',
      jobTitle: '負責人',
      accountStatus: 'active',
      createdAt: now,
    },
    {
      id: 'user-worker',
      organizationId: ORG_ID,
      name: '師傅阿明',
      role: 'employee',
      email: 'ming@example.com',
      payType: 'daily',
      financeAuthorized: false,
      nickname: '阿明',
      jobTitle: '水電',
      hiredAt: '2024-01-15',
      accountStatus: 'active',
      createdAt: now,
    },
    {
      id: 'user-worker-2',
      organizationId: ORG_ID,
      name: '師傅阿強',
      role: 'employee',
      email: 'qiang@example.com',
      payType: 'daily',
      financeAuthorized: false,
      nickname: '阿強',
      jobTitle: '水電',
      hiredAt: '2024-06-01',
      accountStatus: 'active',
      createdAt: now,
    },
  ]

  const seededSites: SiteProject[] = [
    {
      id: 'site-a',
      organizationId: ORG_ID,
      name: '忠孝東路住家整修',
      kind: 'formal',
      status: 'active',
      address: '台北市大安區忠孝東路四段',
      customerName: '林先生',
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
    {
      id: 'site-b',
      organizationId: ORG_ID,
      name: '臨時漏水維修',
      kind: 'repair',
      status: 'active',
      address: '新北市板橋區文化路',
      customerName: '陳小姐',
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
  ]

  const seededNotices: AppNotice[] = [
    {
      id: 'notice-1',
      organizationId: ORG_ID,
      userId: 'user-boss',
      kind: 'todo',
      title: '採購申請待核准',
      detail: '最終應付金額 NT$3,150 · 系統內通知（無 LINE 推播）',
      status: 'open',
      unread: true,
      createdAt: now,
      href: '/purchases',
    },
    {
      id: 'notice-2',
      organizationId: ORG_ID,
      userId: 'user-boss',
      kind: 'notice',
      title: '明日工地行程更新',
      detail: '忠孝東路住家整修行程已調整',
      status: 'open',
      unread: true,
      createdAt: now,
      href: '/sites/site-a',
    },
    {
      id: 'notice-3',
      organizationId: ORG_ID,
      userId: 'user-worker',
      kind: 'todo',
      title: '補登目前工地',
      detail: '上班後記得選擇正在施工的工地',
      status: 'open',
      unread: true,
      createdAt: now,
      href: '/attendance',
    },
  ]

  const seededRepairs: RepairCase[] = [
    {
      id: 'repair-1',
      organizationId: ORG_ID,
      caseNumber: 'RC-SEED-0001',
      problemDescription: '廚房水管漏水',
      title: '廚房水管漏水',
      status: 'pending_schedule',
      siteId: 'site-b',
      customerName: '陳小姐',
      createdAt: now,
      updatedAt: now,
    },
  ]

  write(KEYS.users, seededUsers)
  write(KEYS.sites, seededSites)
  write(KEYS.attendance, emptyAttendance)
  write(KEYS.notices, seededNotices)
  // Keep the read-only historical quotation fixture without overwriting existing records.
  if (localStorage.getItem(KEYS.repairCases) === null) write(KEYS.repairCases, seededRepairs)
  write(KEYS.quotations, emptyQuotes)
  write(KEYS.quotationItems, emptyQuoteItems)
  write(KEYS.quotationVersions, emptyQuoteVersions)
  write(KEYS.changeOrders, emptyChangeOrders)
  write(KEYS.changeOrderItems, emptyChangeOrderItems)
  write(KEYS.billingMilestones, emptyBillingMilestones)
  write(KEYS.billingDocuments, emptyBillingDocuments)
  write(KEYS.billingDocumentItems, emptyBillingDocumentItems)
  write(KEYS.customerPayments, emptyCustomerPayments)
  write(KEYS.paymentAllocations, emptyPaymentAllocations)
  write(KEYS.customerAdvances, emptyCustomerAdvances)
  write(KEYS.advanceApplications, emptyAdvanceApplications)
  write(KEYS.customerCreditNotes, emptyCustomerCreditNotes)
  write(KEYS.customerRefunds, emptyCustomerRefunds)
  write(KEYS.caseOperatingCosts, emptyCaseOperatingCosts)
  write(KEYS.expenseReports, emptyExpenseReports)
  write(KEYS.employeeAdvances, emptyEmployeeAdvances)
  write(KEYS.employeePaySettings, emptyEmployeePaySettings)
  write(KEYS.salaryEntries, emptySalaryEntries)
  write(KEYS.salaryPayments, emptySalaryPayments)
  write(KEYS.salaryCorrections, emptySalaryCorrections)
  write(KEYS.cashReceipts, emptyCashReceipts)
  write(KEYS.auditLogs, emptyAuditLogs)
  write(KEYS.orgSpendSettings, defaultOrgSpendSettings(ORG_ID))
  write(KEYS.siteMembers, [
    {
      siteId: 'site-a',
      userId: 'user-worker',
      createdAt: now,
    },
    {
      siteId: 'site-b',
      userId: 'user-worker',
      createdAt: now,
    },
    {
      siteId: 'site-a',
      userId: 'user-worker-2',
      createdAt: now,
    },
  ] satisfies SiteMemberRow[])
  write(KEYS.shortcuts, [
    'sites',
    'cash',
    'clock',
    'photos',
    'quotes',
    'todos',
    'team',
    'audit',
    'settings',
    'profile',
    'notices',
  ])
}

seedIfNeeded()

export const localDb = {
  orgId: ORG_ID,

  getUsers(): AppUser[] {
    return read(KEYS.users, emptyUsers)
  },

  getUser(id: string): AppUser | null {
    return this.getUsers().find((u) => u.id === id) ?? null
  },

  getSessionUserId(): string | null {
    return localStorage.getItem(KEYS.sessionUserId)
  },

  setSessionUserId(id: string | null) {
    if (!id) localStorage.removeItem(KEYS.sessionUserId)
    else localStorage.setItem(KEYS.sessionUserId, id)
  },

  getSites(
    actor?: {
      id: string
      role: AppUser['role']
      accessTemplate?: AppUser['accessTemplate']
    } | null,
  ): SiteProject[] {
    const all = read(KEYS.sites, emptySites).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt),
    )
    if (!actor) return all
    const members = read(KEYS.siteMembers, emptySiteMembers)
    return filterSitesByAccess({
      role: actor.role,
      accessTemplate: actor.accessTemplate,
      sites: all,
      allowedSiteIds: members
        .filter((m) => m.userId === actor.id)
        .map((m) => m.siteId),
      orgHasAssignments: members.length > 0,
    })
  },

  listAllowedSiteIds(userId: string): string[] {
    return read(KEYS.siteMembers, emptySiteMembers)
      .filter((m) => m.userId === userId)
      .map((m) => m.siteId)
  },

  orgHasSiteAssignments(): boolean {
    return read(KEYS.siteMembers, emptySiteMembers).length > 0
  },

  listSiteMembers(siteId: string): string[] {
    return read(KEYS.siteMembers, emptySiteMembers)
      .filter((m) => m.siteId === siteId)
      .map((m) => m.userId)
  },

  setSiteMembers(
    actor: {
      id: string
      role: AppUser['role']
      accessTemplate?: AppUser['accessTemplate']
    },
    siteId: string,
    userIds: string[],
  ): void {
    if (!isBossLike(actor)) throw new Error('僅老闆可設定工地權限')
    if (!read(KEYS.sites, emptySites).some((s) => s.id === siteId)) {
      throw new Error('找不到工地')
    }
    const now = new Date().toISOString()
    const others = read(KEYS.siteMembers, emptySiteMembers).filter(
      (m) => m.siteId !== siteId,
    )
    const next: SiteMemberRow[] = [
      ...others,
      ...userIds.map((userId) => ({ siteId, userId, createdAt: now })),
    ]
    write(KEYS.siteMembers, next)
  },

  updateProfile(
    actor: {
      id: string
      role: AppUser['role']
      accessTemplate?: AppUser['accessTemplate']
    },
    targetUserId: string,
    input: {
      name?: string | null
      nickname?: string | null
      birthDate?: string | null
      jobTitle?: string | null
      hiredAt?: string | null
      notes?: string | null
      accountStatus?: string | null
    },
  ): AppUser {
    const users = this.getUsers()
    const idx = users.findIndex((u) => u.id === targetUserId)
    if (idx < 0) throw new Error('找不到使用者')
    const self = actor.id === targetUserId
    if (!self && !isBossLike(actor)) {
      throw new Error('僅本人或老闆可更新資料')
    }
    const fields = normalizeProfileFields(input)
    let nextStatus = users[idx].accountStatus ?? 'active'
    if (input.accountStatus != null) {
      if (!isBossLike(actor)) throw new Error('僅老闆可停用帳號')
      nextStatus = assertAccountStatus(input.accountStatus)
    }
    const nextName =
      input.name != null
        ? normalizeProfileName(input.name)
        : users[idx].name
    const existingHired = users[idx].hiredAt ?? null
    let nextHired = existingHired
    if (input.hiredAt !== undefined) {
      if (existingHired && !isBossLike(actor)) {
        if (fields.hiredAt !== existingHired) {
          throw new Error('到職日已鎖定，僅老闆可修改')
        }
        nextHired = existingHired
      } else {
        nextHired = fields.hiredAt
      }
    }
    const updated: AppUser = {
      ...users[idx],
      ...fields,
      name: nextName,
      hiredAt: nextHired,
      accountStatus: nextStatus,
    }
    users[idx] = updated
    write(KEYS.users, users)
    return updated
  },

  getSite(id: string): SiteProject | null {
    return this.getSites().find((s) => s.id === id) ?? null
  },

  upsertSite(site: SiteProject) {
    const sites = read(KEYS.sites, emptySites).filter((s) => s.id !== site.id)
    sites.unshift(site)
    write(KEYS.sites, sites)
  },

  updateSiteStatus(
    actor: {
      id: string
      role: AppUser['role']
      accessTemplate?: AppUser['accessTemplate']
    },
    siteId: string,
    status: SiteProject['status'],
  ): SiteProject {
    if (!isBossLike(actor)) throw new Error('僅老闆可結案／重開工地')
    const next = assertSiteStatus(status)
    const all = read(KEYS.sites, emptySites)
    const idx = all.findIndex((s) => s.id === siteId)
    if (idx < 0) throw new Error('找不到工地')
    assertSiteStatusTransition({ from: all[idx].status, to: next })
    const updated: SiteProject = {
      ...all[idx],
      status: next,
      updatedAt: new Date().toISOString(),
      version: (all[idx].version || 1) + 1,
    }
    all[idx] = updated
    write(KEYS.sites, all)
    return updated
  },

  getSiteDeleteImpact(siteId: string) {
    const site = this.getSite(siteId)
    if (!site) throw new Error('找不到工地')
    const expenses = this.listExpenseReports().filter((e) => e.siteId === siteId)
    const receipts = this.listCashReceipts().filter((r) => r.siteId === siteId)
    const attendance = this.getAttendance().filter((a) => a.siteId === siteId)
    const quotes = this.getQuotations().filter((q) => q.projectId === siteId)
    return buildSiteDeleteImpact({
      siteId,
      siteName: site.name,
      photoCount: 0,
      pendingExpenseCount: expenses.filter((e) => e.status === 'pending_review')
        .length,
      confirmedExpenseCount: expenses.filter((e) => e.status === 'confirmed')
        .length,
      pendingReceiptCount: receipts.filter((r) => r.status === 'pending_confirm')
        .length,
      confirmedReceiptCount: receipts.filter((r) => r.status === 'confirmed')
        .length,
      attendanceCount: attendance.length,
      quoteCount: quotes.length,
      defectCount: 0,
    })
  },

  deleteSite(
    actor: AppUser,
    siteId: string,
  ): void {
    assertFeature(actor, 'site_delete')
    const impact = this.getSiteDeleteImpact(siteId)
    if (impact.blocked) throw new Error(impact.blockReason || '不可刪除')
    const sites = read(KEYS.sites, emptySites)
    if (!sites.some((s) => s.id === siteId)) throw new Error('找不到工地')

    const label = deletedSiteFinanceLabel(impact.siteName)
    const expenses = this.listExpenseReports().map((e) =>
      e.siteId === siteId
        ? { ...e, siteId: null, siteName: label }
        : e,
    )
    write(KEYS.expenseReports, expenses)
    const receipts = this.listCashReceipts().map((r) =>
      r.siteId === siteId
        ? { ...r, siteId: null, siteName: label }
        : r,
    )
    write(KEYS.cashReceipts, receipts)
    const attendance = this.getAttendance().map((a) =>
      a.siteId === siteId ? { ...a, siteId: undefined } : a,
    )
    write(KEYS.attendance, attendance)

    write(
      KEYS.sites,
      sites.filter((s) => s.id !== siteId),
    )
    write(
      KEYS.siteMembers,
      read(KEYS.siteMembers, emptySiteMembers).filter((m) => m.siteId !== siteId),
    )
  },

  listRoleGroups(): import('@/domain/roleGroups').RoleGroupDefinition[] {
    return read(
      KEYS.roleGroups,
      [] as import('@/domain/roleGroups').RoleGroupDefinition[],
    ).map((g) => withNormalizedFeatures(g))
  },

  createRoleGroup(
    input: Omit<import('@/domain/roleGroups').RoleGroupDefinition, 'id' | 'builtIn'>,
  ): import('@/domain/roleGroups').RoleGroupDefinition {
    if (input.template === 'finance') throw new Error('財務身分已停用')
    const all = this.listRoleGroups()
    const group = withNormalizedFeatures({
      id: `rg-${crypto.randomUUID()}`,
      name: input.name.trim(),
      template: input.template,
      financeAuthorized: input.template === 'owner',
      features: input.features,
    })
    if (!group.name) throw new Error('請輸入身分組名稱')
    if (all.some((g) => g.name === group.name)) throw new Error('身分組名稱已存在')
    all.push(group)
    write(KEYS.roleGroups, all)
    return group
  },

  updateRoleGroupFeatures(
    groupId: string,
    features: import('@/domain/featureAccess').FeatureMap,
  ): import('@/domain/roleGroups').RoleGroupDefinition {
    const all = this.listRoleGroups()
    const idx = all.findIndex((g) => g.id === groupId)
    if (idx < 0) throw new Error('找不到身分組')
    if (all[idx].builtIn && all[idx].template === 'owner') {
      throw new Error('不可修改老闆身分組')
    }
    const next = { ...all[idx], features: { ...features } }
    all[idx] = next
    write(KEYS.roleGroups, all)
    return next
  },

  setMemberAccess(
    actor: AppUser,
    targetUserId: string,
    input: {
      roleGroupId?: string | null
      roleGroupName: string
      accessTemplate: 'owner' | 'admin' | 'member'
      financeAuthorized: boolean
      features?: import('@/domain/featureAccess').FeatureMap | null
      permissionOverrides?: Partial<
        import('@/domain/featureAccess').FeatureMap
      > | null
    },
  ): AppUser {
    if (!isBossLike(actor)) throw new Error('僅管理員可管理身分及權限')
    if (input.accessTemplate === 'owner' && !isBossLike(actor)) {
      throw new Error('僅老闆等級帳號可授權等同老闆權限')
    }
    const users = this.getUsers()
    const idx = users.findIndex((u) => u.id === targetUserId)
    if (idx < 0) throw new Error('找不到使用者')
    if (users[idx].organizationId !== actor.organizationId) throw new Error('不得跨組織設定')
    if (isPrimaryBoss(users[idx])) throw new Error('不可變更老闆帳號的身分組')
    const updated: AppUser = {
      ...users[idx],
      roleGroupId: input.roleGroupId ?? null,
      roleGroupName: input.roleGroupName,
      accessTemplate: input.accessTemplate,
      financeAuthorized: input.accessTemplate === 'owner',
      features: input.features ?? null,
      permissionOverrides: input.permissionOverrides ?? null,
    }
    users[idx] = updated
    write(KEYS.users, users)
    return updated
  },

  getAttendance(): AttendanceRecord[] {
    return read(KEYS.attendance, emptyAttendance)
  },

  getOpenAttendance(userId: string): AttendanceRecord | null {
    return (
      this.getAttendance().find(
        (a) => a.userId === userId && a.status === 'clocked_in',
      ) ?? null
    )
  },

  saveAttendance(record: AttendanceRecord) {
    const all = this.getAttendance().filter((a) => a.id !== record.id)
    all.unshift(record)
    write(KEYS.attendance, all)
  },

  getLocationCheckins(): LocationCheckin[] {
    return read(KEYS.locationCheckins, [] as LocationCheckin[])
  },

  saveLocationCheckin(row: LocationCheckin) {
    const all = this.getLocationCheckins().filter((c) => c.id !== row.id)
    all.unshift(row)
    write(KEYS.locationCheckins, all)
  },

  listLocationCheckinsForDay(userId: string, day: string): LocationCheckin[] {
    return this.getLocationCheckins()
      .filter((c) => {
        if (c.userId !== userId) return false
        return formatTaipei(c.recordedAt, 'yyyy-MM-dd') === day
      })
      .sort((a, b) => a.recordedAt.localeCompare(b.recordedAt))
  },

  listAttendanceForMonth(
    userId: string,
    year: number,
    month: number,
  ): AttendanceRecord[] {
    const prefix = `${year}-${String(month).padStart(2, '0')}`
    return this.getAttendance()
      .filter(
        (a) =>
          a.userId === userId &&
          formatTaipei(a.clockInAt, 'yyyy-MM').startsWith(prefix),
      )
      .sort((a, b) => a.clockInAt.localeCompare(b.clockInAt))
  },

  getEmployeePaySetting(userId: string): EmployeePaySetting | null {
    return (
      read(KEYS.employeePaySettings, emptyEmployeePaySettings)
        .filter((s) => s.userId === userId)
        .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0] ??
      null
    )
  },

  upsertEmployeePaySetting(
    actor: { id: string; role: AppUser['role'] },
    input: {
      userId: string
      payType: PayType
      baseAmount: number
      effectiveFrom: string
      note?: string | null
    },
  ): EmployeePaySetting {
    assertBossSalaryAction(actor)
    const payType = assertPayType(input.payType)
    const baseAmount = Math.round(Number(input.baseAmount))
    if (!Number.isFinite(baseAmount) || baseAmount < 0) {
      throw new Error('基本薪資需為 0 以上整數')
    }
    const effectiveFrom = input.effectiveFrom.slice(0, 10)
    const all = read(KEYS.employeePaySettings, emptyEmployeePaySettings)
    const idx = all.findIndex(
      (s) => s.userId === input.userId && s.effectiveFrom === effectiveFrom,
    )
    const now = new Date().toISOString()
    const row: EmployeePaySetting =
      idx >= 0
        ? {
            ...all[idx],
            payType,
            baseAmount,
            note: input.note?.trim() || null,
            updatedBy: actor.id,
            updatedAt: now,
          }
        : {
            id: `payset-${crypto.randomUUID()}`,
            organizationId: ORG_ID,
            userId: input.userId,
            payType,
            baseAmount,
            effectiveFrom,
            note: input.note?.trim() || null,
            updatedBy: actor.id,
            createdAt: now,
            updatedAt: now,
          }
    if (idx >= 0) all[idx] = row
    else all.unshift(row)
    write(KEYS.employeePaySettings, all)
    const users = this.getUsers()
    const uidx = users.findIndex((u) => u.id === input.userId)
    if (uidx >= 0) {
      users[uidx] = { ...users[uidx], payType }
      write(KEYS.users, users)
    }
    return row
  },

  listSalaryEntries(filter: {
    year: number
    month: number
    userId?: string
  }): SalaryEntry[] {
    return read(KEYS.salaryEntries, emptySalaryEntries)
      .filter((e) => {
        if (e.periodYear !== filter.year || e.periodMonth !== filter.month) {
          return false
        }
        if (filter.userId && e.userId !== filter.userId) return false
        return true
      })
      .sort((a, b) => a.entryDate.localeCompare(b.entryDate))
  },

  createSalaryEntry(
    actor: { id: string; role: AppUser['role']; accessTemplate?: AppUser['accessTemplate'] },
    input: {
      userId: string
      userName: string
      entryDate: string
      category: SalaryEntryCategory
      amount: number
      title: string
      note?: string | null
      siteId?: string | null
      siteName?: string | null
      status?: SalaryEntryStatus
      source?: SalaryEntry['source']
      attendanceDate?: string | null
      dayFraction?: number | null
    },
  ): SalaryEntry {
    assertBossSalaryAction(actor)
    const category = assertSalaryCategory(input.category)
    const amount = assertSalaryAmount(input.amount, category)
    const entryDate = input.entryDate.slice(0, 10)
    const { year, month } = periodFromDate(entryDate)
    const now = new Date().toISOString()
    const row: SalaryEntry = {
      id: `sal-${crypto.randomUUID()}`,
      organizationId: ORG_ID,
      userId: input.userId,
      userName: input.userName,
      periodYear: year,
      periodMonth: month,
      entryDate,
      category,
      amount,
      title: input.title.trim(),
      note: input.note?.trim() || null,
      siteId: input.siteId || null,
      siteName: input.siteName || null,
      status: input.status ?? 'pending',
      source: input.source ?? 'manual',
      attendanceDate: input.attendanceDate?.slice(0, 10) || null,
      dayFraction: input.dayFraction ?? null,
      createdBy: actor.id,
      createdAt: now,
      updatedAt: now,
    }
    const all = read(KEYS.salaryEntries, emptySalaryEntries)
    all.unshift(row)
    write(KEYS.salaryEntries, all)
    return row
  },

  listSalaryPayments(filter: {
    year: number
    month: number
    employeeId?: string
  }): SalaryPayment[] {
    return read(KEYS.salaryPayments, emptySalaryPayments)
      .filter((p) => {
        if (
          p.settlementYear !== filter.year ||
          p.settlementMonth !== filter.month
        ) {
          return false
        }
        if (filter.employeeId && p.employeeId !== filter.employeeId) return false
        return true
      })
      .sort((a, b) => a.paidOn.localeCompare(b.paidOn))
  },

  createSalaryPayment(
    actor: {
      id: string
      role: AppUser['role']
      accessTemplate?: AppUser['accessTemplate']
    },
    input: {
      employeeId: string
      employeeName: string
      settlementYear: number
      settlementMonth: number
      amount: number
      paidOn: string
      note?: string | null
    },
  ): SalaryPayment {
    assertBossSalaryAction(actor)
    const amount = Math.round(Number(input.amount))
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new Error('實付金額需為正整數')
    }
    const row: SalaryPayment = {
      id: `salpay-${crypto.randomUUID()}`,
      organizationId: ORG_ID,
      employeeId: input.employeeId,
      employeeName: input.employeeName.trim() || '員工',
      settlementYear: input.settlementYear,
      settlementMonth: input.settlementMonth,
      amount,
      paidOn: input.paidOn.slice(0, 10),
      note: input.note?.trim() || null,
      createdBy: actor.id,
      createdAt: new Date().toISOString(),
    }
    const all = read(KEYS.salaryPayments, emptySalaryPayments)
    all.unshift(row)
    write(KEYS.salaryPayments, all)
    return row
  },

  syncAttendanceDailyWages(
    actor: {
      id: string
      role: AppUser['role']
      accessTemplate?: AppUser['accessTemplate']
    },
    input: {
      userId: string
      userName: string
      year: number
      month: number
    },
  ): { created: number } {
    assertBossSalaryAction(actor)
    const setting = this.getEmployeePaySetting(input.userId)
    if (!setting || setting.payType !== 'daily') return { created: 0 }
    const attendance = this.listAttendanceForMonth(
      input.userId,
      input.year,
      input.month,
    )
    const existing = this.listSalaryEntries({
      year: input.year,
      month: input.month,
      userId: input.userId,
    })
    const drafts = buildDailyWageDrafts({
      attendance,
      dailyRate: setting.baseAmount,
      existingEntries: existing,
    })
    for (const d of drafts) {
      this.createSalaryEntry(actor, {
        userId: input.userId,
        userName: input.userName,
        entryDate: d.attendanceDate,
        category: 'base',
        amount: d.amount,
        title: d.title,
        note: d.note,
        status: 'pending',
        source: 'attendance_daily',
        attendanceDate: d.attendanceDate,
        dayFraction: d.dayFraction,
      })
    }
    return { created: drafts.length }
  },

  updateSalaryEntryStatus(
    actor: { id: string; role: AppUser['role'] },
    input: {
      id: string
      status: 'confirmed' | 'paid' | 'cancelled' | 'pending'
      reason?: string | null
    },
  ): SalaryEntry {
    assertBossSalaryAction(actor)
    const all = read(KEYS.salaryEntries, emptySalaryEntries)
    const idx = all.findIndex((e) => e.id === input.id)
    if (idx < 0) throw new Error('找不到薪資項目')
    const before = all[idx]
    const now = new Date().toISOString()
    let next = { ...before, status: input.status as SalaryEntryStatus, updatedAt: now }
    if (input.status === 'confirmed') {
      if (!canConfirmSalaryEntry(before.status)) throw new Error('此狀態不可確認')
      next = { ...next, confirmedBy: actor.id, confirmedAt: now }
    } else if (input.status === 'paid') {
      if (!canMarkSalaryPaid(before.status)) {
        throw new Error('僅已確認項目可標記支付')
      }
      next = { ...next, paidBy: actor.id, paidAt: now }
    } else if (input.status === 'cancelled') {
      next = {
        ...next,
        cancelledBy: actor.id,
        cancelledAt: now,
        cancelReason: input.reason?.trim() || null,
      }
    }
    all[idx] = next
    write(KEYS.salaryEntries, all)
    return next
  },

  correctSalaryEntry(
    actor: { id: string; role: AppUser['role'] },
    input: {
      id: string
      amount: number
      title?: string
      note?: string | null
      reason: string
    },
  ): SalaryEntry {
    assertBossSalaryAction(actor)
    const reason = assertCorrectionReason(input.reason)
    const all = read(KEYS.salaryEntries, emptySalaryEntries)
    const idx = all.findIndex((e) => e.id === input.id)
    if (idx < 0) throw new Error('找不到薪資項目')
    const before = all[idx]
    if (before.status !== 'confirmed' && before.status !== 'paid') {
      throw new Error('僅已確認／已支付項目需走更正流程')
    }
    const amount = assertSalaryAmount(input.amount, before.category)
    const after: SalaryEntry = {
      ...before,
      amount,
      title: input.title?.trim() || before.title,
      note: input.note !== undefined ? input.note?.trim() || null : before.note,
      updatedAt: new Date().toISOString(),
    }
    all[idx] = after
    write(KEYS.salaryEntries, all)
    const corr = read(KEYS.salaryCorrections, emptySalaryCorrections)
    corr.unshift({
      id: `salcorr-${crypto.randomUUID()}`,
      salaryEntryId: before.id,
      beforeJson: JSON.stringify(before),
      afterJson: JSON.stringify(after),
      reason,
      correctedBy: actor.id,
      createdAt: new Date().toISOString(),
    })
    write(KEYS.salaryCorrections, corr)
    return after
  },

  listTeamPresenceToday(): TeamPresence[] {
    const day = formatTaipei(new Date(), 'yyyy-MM-dd')
    const sites = this.getSites()
    const users = this.getUsers().filter(
      (u) =>
        u.accountStatus !== 'disabled' &&
        !(u.name ?? '').includes('（已刪除）'),
    )
    const out: TeamPresence[] = []
    for (const user of users) {
      const shifts = this.getAttendance()
        .filter(
          (a) =>
            a.userId === user.id &&
            formatTaipei(a.clockInAt, 'yyyy-MM-dd') === day,
        )
        .sort((a, b) => b.clockInAt.localeCompare(a.clockInAt))
      if (shifts.length === 0) continue
      const shift = shifts[0]
      const site = shift.siteId
        ? sites.find((s) => s.id === shift.siteId)
        : null
      const locs = this.listLocationCheckinsForDay(user.id, day)
      const lastLoc = locs.length ? locs[locs.length - 1] : null
      let lastLocation: string | null = null
      let lastLocationAt: string | null = null
      if (lastLoc) {
        lastLocationAt = lastLoc.recordedAt
        lastLocation =
          lastLoc.siteName ||
          lastLoc.label ||
          lastLoc.address ||
          (lastLoc.latitude != null && lastLoc.longitude != null
            ? `${lastLoc.latitude.toFixed(4)}, ${lastLoc.longitude.toFixed(4)}`
            : null)
      } else if (site) {
        lastLocation = site.name
        lastLocationAt = shift.clockInAt
      }
      out.push({
        userId: user.id,
        name: user.name,
        clockedIn: shift.status === 'clocked_in',
        siteName: site?.name ?? null,
        lastLocation,
        lastLocationAt,
        clockInAt: shift.clockInAt,
        clockOutAt: shift.clockOutAt ?? null,
      })
    }
    return out.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'))
  },

  getRepairCases(): RepairCase[] {
    return read(KEYS.repairCases, emptyRepairs)
      .map(normalizeLocalRepair)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  },

  getQuotations(): Quotation[] {
    return this.getAllQuotationsRaw().filter((q) => !q.deletedAt)
  },

  getAllQuotationsRaw(): Quotation[] {
    return read(KEYS.quotations, emptyQuotes).map(normalizeLocalQuote)
  },

  getQuotation(quoteId: string): Quotation | null {
    return this.getQuotations().find((q) => q.id === quoteId) ?? null
  },

  getQuotationItems(quotationId: string): QuotationItem[] {
    return read(KEYS.quotationItems, emptyQuoteItems)
      .filter((i) => i.quotationId === quotationId)
      .sort((a, b) => a.lineNo - b.lineNo)
  },

  getQuotationVersions(quotationId: string): QuotationVersion[] {
    return read(KEYS.quotationVersions, emptyQuoteVersions)
      .filter((v) => v.quotationId === quotationId && !v.deletedAt)
      .sort((a, b) => b.versionNo - a.versionNo)
  },

  recalcQuoteHeader(quoteId: string): Quotation {
    const all = read(KEYS.quotations, emptyQuotes).map(normalizeLocalQuote)
    const idx = all.findIndex((q) => q.id === quoteId && !q.deletedAt)
    if (idx < 0) throw new Error('找不到報價')
    const current = all[idx]
    assertQuoteDraftEditable({ workflowStatus: current.workflowStatus })
    const items = this.getQuotationItems(quoteId)
    const totals = calcQuoteTotals({
      items,
      discount: current.discount,
      taxMode: current.taxMode,
      taxRate: current.taxRate,
    })
    const next: Quotation = {
      ...current,
      amountBeforeTax: totals.subtotal,
      discount: totals.discount,
      taxAmount: totals.taxAmount,
      amountAfterTax: totals.total,
      taxRate: totals.taxRate,
      updatedAt: new Date().toISOString(),
      workflowStatus:
        current.workflowStatus === 'exported' ||
        current.workflowStatus === 'sent_to_customer'
          ? 'editing'
          : current.workflowStatus,
      status: legacyStatusFromWorkflow(
        current.workflowStatus === 'exported' ||
          current.workflowStatus === 'sent_to_customer'
          ? 'editing'
          : current.workflowStatus,
      ),
    }
    all[idx] = next
    write(KEYS.quotations, all)
    return next
  },

  createQuotation(input: {
    createdBy: string
    title: string
    projectId?: string | null
    repairCaseId?: string | null
    taxMode: TaxMode
    customerName?: string
    siteAddress?: string
    paymentTerms?: string
    validUntil?: string | null
    notes?: string
    discount?: number
  }): Quotation {
    assertQuoteAssociation(input)
    if (!input.taxMode) throw new Error('建立報價必須選擇稅務模式（REV-03）')
    const now = new Date().toISOString()
    const id = `quo-${crypto.randomUUID()}`
    const quote: Quotation = {
      id,
      organizationId: ORG_ID,
      projectId: input.projectId ?? null,
      repairCaseId: input.repairCaseId ?? null,
      title: input.title.trim(),
      status: 'draft',
      workflowStatus: 'editing',
      quoteNumber: `Q-${now.slice(0, 10).replace(/-/g, '')}-${id.slice(-4).toUpperCase()}`,
      customerName: (input.customerName || '').trim(),
      siteAddress: (input.siteAddress || '').trim(),
      taxMode: input.taxMode,
      taxRate: input.taxMode === 'zero' ? 0 : 0.05,
      amountBeforeTax: 0,
      discount: Number(input.discount ?? 0) || 0,
      taxAmount: 0,
      amountAfterTax: 0,
      notes: input.notes ?? null,
      paymentTerms: input.paymentTerms ?? '依約定',
      validUntil: input.validUntil ?? null,
      currentVersion: 0,
      lastExportedAt: null,
      frozen: false,
      createdAt: now,
      updatedAt: now,
      createdBy: input.createdBy,
    }
    const all = this.getAllQuotationsRaw()
    all.unshift(quote)
    write(KEYS.quotations, all)
    return quote
  },

  updateQuotationMeta(
    quoteId: string,
    patch: Partial<{
      title: string
      customerName: string
      siteAddress: string
      taxMode: TaxMode
      discount: number
      notes: string | null
      paymentTerms: string | null
      validUntil: string | null
    }>,
  ): Quotation {
    const all = this.getAllQuotationsRaw()
    const idx = all.findIndex((q) => q.id === quoteId)
    if (idx < 0) throw new Error('找不到報價')
    const current = all[idx]
    if (current.deletedAt) throw new Error('報價案件已刪除')
    assertQuoteDraftEditable({ workflowStatus: current.workflowStatus })
    all[idx] = {
      ...current,
      ...patch,
      updatedAt: new Date().toISOString(),
      workflowStatus:
        current.workflowStatus === 'exported' ||
        current.workflowStatus === 'sent_to_customer'
          ? 'editing'
          : current.workflowStatus,
    }
    write(KEYS.quotations, all)
    return this.recalcQuoteHeader(quoteId)
  },

  addQuotationItem(input: {
    quotationId: string
    kind: QuotationItemKind
    description: string
    qty: number
    unit?: string
    unitPrice: number
  }): QuotationItem {
    const quote = this.getQuotation(input.quotationId)
    if (!quote) throw new Error('找不到報價')
    assertQuoteDraftEditable({ workflowStatus: quote.workflowStatus })

    const description = input.description.trim()
    if (!description) throw new Error('請填寫細項說明')
    const amount = calcQuoteItemAmount({
      qty: input.qty,
      unitPrice: input.unitPrice,
    })
    const existing = this.getQuotationItems(input.quotationId)
    const lineNo = existing.reduce((max, i) => Math.max(max, i.lineNo), 0) + 1
    const now = new Date().toISOString()
    const item: QuotationItem = {
      id: `qit-${crypto.randomUUID()}`,
      organizationId: ORG_ID,
      quotationId: input.quotationId,
      lineNo,
      kind: input.kind,
      description,
      qty: Number(input.qty),
      unit: (input.unit || '式').trim() || '式',
      unitPrice: Number(input.unitPrice),
      amount,
      createdAt: now,
      updatedAt: now,
    }
    const all = read(KEYS.quotationItems, emptyQuoteItems)
    all.push(item)
    write(KEYS.quotationItems, all)
    this.recalcQuoteHeader(input.quotationId)
    return item
  },

  updateQuotationItem(
    itemId: string,
    patch: Partial<{
      kind: QuotationItemKind
      description: string
      qty: number
      unit: string
      unitPrice: number
    }>,
  ): QuotationItem {
    const all = read(KEYS.quotationItems, emptyQuoteItems)
    const idx = all.findIndex((i) => i.id === itemId)
    if (idx < 0) throw new Error('找不到細項')
    const item = all[idx]
    const quote = this.getQuotation(item.quotationId)
    if (!quote) throw new Error('找不到報價')
    assertQuoteDraftEditable({ workflowStatus: quote.workflowStatus })
    const next = {
      ...item,
      ...patch,
      description: (patch.description ?? item.description).trim(),
      updatedAt: new Date().toISOString(),
    }
    next.amount = calcQuoteItemAmount({
      qty: next.qty,
      unitPrice: next.unitPrice,
    })
    all[idx] = next
    write(KEYS.quotationItems, all)
    this.recalcQuoteHeader(item.quotationId)
    return next
  },

  removeQuotationItem(itemId: string): void {
    const all = read(KEYS.quotationItems, emptyQuoteItems)
    const idx = all.findIndex((i) => i.id === itemId)
    if (idx < 0) throw new Error('找不到細項')
    const item = all[idx]
    const quote = this.getQuotation(item.quotationId)
    if (!quote) throw new Error('找不到報價')
    assertQuoteDraftEditable({ workflowStatus: quote.workflowStatus })
    all.splice(idx, 1)
    write(KEYS.quotationItems, all)
    this.recalcQuoteHeader(item.quotationId)
  },

  reorderQuotationItems(quotationId: string, orderedIds: string[]): void {
    const quote = this.getQuotation(quotationId)
    if (!quote) throw new Error('找不到報價')
    assertQuoteDraftEditable({ workflowStatus: quote.workflowStatus })
    const all = read(KEYS.quotationItems, emptyQuoteItems)
    const others = all.filter((i) => i.quotationId !== quotationId)
    const mine = all.filter((i) => i.quotationId === quotationId)
    const byId = new Map(mine.map((i) => [i.id, i]))
    const reordered: QuotationItem[] = []
    orderedIds.forEach((id, index) => {
      const row = byId.get(id)
      if (row) {
        reordered.push({
          ...row,
          lineNo: index + 1,
          updatedAt: new Date().toISOString(),
        })
        byId.delete(id)
      }
    })
    for (const leftover of byId.values()) {
      reordered.push({
        ...leftover,
        lineNo: reordered.length + 1,
      })
    }
    write(KEYS.quotationItems, [...others, ...reordered])
    this.recalcQuoteHeader(quotationId)
  },

  exportQuotationVersion(
    actor: { id: string; role: string },
    quoteId: string,
    format: QuoteExportFormat = 'snapshot',
  ): { quote: Quotation; version: QuotationVersion } {
    assertCanExportQuote(permissionRoleOf(actor))
    const all = this.getAllQuotationsRaw()
    const idx = all.findIndex((q) => q.id === quoteId)
    if (idx < 0) throw new Error('找不到報價')
    const current = all[idx]
    if (current.deletedAt) throw new Error('報價案件已刪除')
    if (current.workflowStatus === 'cancelled') {
      throw new Error('已取消報價不可匯出')
    }
    const items = this.getQuotationItems(quoteId)
    const versionNo = current.currentVersion + 1
    const snapshot = buildQuoteExportSnapshot({
      quote: current,
      items,
      versionNo,
    })
    const version: QuotationVersion = {
      id: `qver-${crypto.randomUUID()}`,
      organizationId: ORG_ID,
      quotationId: quoteId,
      versionNo,
      quoteNumber: current.quoteNumber,
      snapshot,
      exportedAt: new Date().toISOString(),
      exportedBy: actor.id,
      exportFormat: format,
    }
    const versions = read(KEYS.quotationVersions, emptyQuoteVersions)
    versions.unshift(version)
    write(KEYS.quotationVersions, versions)
    const next: Quotation = {
      ...current,
      currentVersion: versionNo,
      lastExportedAt: version.exportedAt,
      workflowStatus: 'exported',
      status: 'published',
      updatedAt: version.exportedAt,
    }
    all[idx] = next
    write(KEYS.quotations, all)
    return { quote: next, version }
  },

  /** @deprecated use exportQuotationVersion */
  publishQuotation(quoteId: string, actorRole = 'boss'): Quotation {
    return this.exportQuotationVersion(
      { id: 'local', role: actorRole },
      quoteId,
      'snapshot',
    ).quote
  },

  setQuoteWorkflowStatus(
    actor: { id: string; role: string },
    quoteId: string,
    workflowStatus: QuoteWorkflowStatus,
  ): Quotation {
    if (
      workflowStatus === 'accepted' ||
      workflowStatus === 'rejected' ||
      workflowStatus === 'sent_to_customer'
    ) {
      assertCanMarkQuoteAccept(permissionRoleOf(actor))
    }
    const all = read(KEYS.quotations, emptyQuotes).map(normalizeLocalQuote)
    const idx = all.findIndex((q) => q.id === quoteId && !q.deletedAt)
    if (idx < 0) throw new Error('找不到報價')
    const current = all[idx]
    if (
      workflowStatus === 'accepted' &&
      current.workflowStatus !== 'exported' &&
      current.workflowStatus !== 'sent_to_customer' &&
      current.workflowStatus !== 'rejected'
    ) {
      throw new Error('請先匯出或提供客戶後再標記接受')
    }
    const next: Quotation = {
      ...current,
      workflowStatus,
      status: legacyStatusFromWorkflow(workflowStatus),
      updatedAt: new Date().toISOString(),
    }
    all[idx] = next
    write(KEYS.quotations, all)
    return next
  },

  softDeleteQuotationVersion(
    actor: { id: string; role: string },
    versionId: string,
    reason?: string,
  ): void {
    const all = read(KEYS.quotationVersions, emptyQuoteVersions)
    const idx = all.findIndex((v) => v.id === versionId)
    if (idx < 0) throw new Error('找不到版本')
    const ver = all[idx]
    const quote = this.getQuotation(ver.quotationId)
    if (!quote) throw new Error('找不到報價')
    assertCanSoftDeleteQuoteVersion(permissionRoleOf(actor), quote, ver)
    all[idx] = {
      ...ver,
      deletedAt: new Date().toISOString(),
      deletedBy: actor.id,
      deleteReason: reason?.trim() || '使用者刪除歷史版本',
    }
    write(KEYS.quotationVersions, all)
  },

  listChangeOrders(quotationId?: string): ChangeOrder[] {
    return read(KEYS.changeOrders, emptyChangeOrders)
      .filter((c) => (quotationId ? c.quotationId === quotationId : true))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  },

  getChangeOrder(changeOrderId: string): ChangeOrder | null {
    return (
      read(KEYS.changeOrders, emptyChangeOrders).find(
        (c) => c.id === changeOrderId,
      ) ?? null
    )
  },

  getChangeOrderItems(changeOrderId: string): ChangeOrderItem[] {
    return read(KEYS.changeOrderItems, emptyChangeOrderItems)
      .filter((i) => i.changeOrderId === changeOrderId)
      .sort((a, b) => a.lineNo - b.lineNo)
  },

  createChangeOrder(
    actor: { id: string; role: string },
    input: {
      quotationId: string
      kind: ChangeOrderKind
      title: string
      notes?: string
      discount?: number
    },
  ): ChangeOrder {
    const quote = this.getQuotation(input.quotationId)
    if (!quote) throw new Error('找不到報價')
    const gate = canCreateChangeOrder(actor.role, quote)
    if (!gate.ok) throw new Error(gate.reason)
    const now = new Date().toISOString()
    const id = `cho-${crypto.randomUUID()}`
    const co: ChangeOrder = {
      id,
      organizationId: ORG_ID,
      quotationId: input.quotationId,
      changeNumber: `CO-${now.slice(0, 10).replace(/-/g, '')}-${id.slice(-4).toUpperCase()}`,
      kind: input.kind,
      title: input.title.trim() || (input.kind === 'addition' ? '追加' : '追減'),
      status: 'draft',
      taxMode: quote.taxMode,
      taxRate: quote.taxRate,
      amountBeforeTax: 0,
      discount: Number(input.discount ?? 0) || 0,
      taxAmount: 0,
      amountAfterTax: 0,
      notes: input.notes ?? null,
      acceptedAt: null,
      acceptedBy: null,
      createdAt: now,
      updatedAt: now,
      createdBy: actor.id,
    }
    const all = read(KEYS.changeOrders, emptyChangeOrders)
    all.unshift(co)
    write(KEYS.changeOrders, all)
    return co
  },

  recalcChangeOrder(changeOrderId: string): ChangeOrder {
    const all = read(KEYS.changeOrders, emptyChangeOrders)
    const idx = all.findIndex((c) => c.id === changeOrderId)
    if (idx < 0) throw new Error('找不到追加減')
    const current = all[idx]
    assertChangeOrderEditable({ status: current.status })
    const items = this.getChangeOrderItems(changeOrderId)
    const totals = calcChangeOrderTotals({
      items,
      discount: current.discount,
      taxMode: current.taxMode,
      taxRate: current.taxRate,
    })
    const next: ChangeOrder = {
      ...current,
      amountBeforeTax: totals.subtotal,
      discount: totals.discount,
      taxAmount: totals.taxAmount,
      amountAfterTax: totals.total,
      taxRate: totals.taxRate,
      updatedAt: new Date().toISOString(),
    }
    all[idx] = next
    write(KEYS.changeOrders, all)
    return next
  },

  addChangeOrderItem(input: {
    changeOrderId: string
    kind: QuotationItemKind
    description: string
    qty: number
    unit?: string
    unitPrice: number
  }): ChangeOrderItem {
    const co = this.getChangeOrder(input.changeOrderId)
    if (!co) throw new Error('找不到追加減')
    assertChangeOrderEditable({ status: co.status })
    const existing = this.getChangeOrderItems(input.changeOrderId)
    const amount = calcQuoteItemAmount({
      qty: input.qty,
      unitPrice: input.unitPrice,
    })
    const item: ChangeOrderItem = {
      id: `choi-${crypto.randomUUID()}`,
      organizationId: ORG_ID,
      changeOrderId: input.changeOrderId,
      lineNo: existing.length + 1,
      kind: input.kind,
      description: input.description.trim(),
      qty: input.qty,
      unit: input.unit || '式',
      unitPrice: input.unitPrice,
      amount,
      createdAt: new Date().toISOString(),
    }
    const all = read(KEYS.changeOrderItems, emptyChangeOrderItems)
    all.push(item)
    write(KEYS.changeOrderItems, all)
    this.recalcChangeOrder(input.changeOrderId)
    return item
  },

  removeChangeOrderItem(itemId: string): void {
    const all = read(KEYS.changeOrderItems, emptyChangeOrderItems)
    const item = all.find((i) => i.id === itemId)
    if (!item) throw new Error('找不到細項')
    const co = this.getChangeOrder(item.changeOrderId)
    if (!co) throw new Error('找不到追加減')
    assertChangeOrderEditable({ status: co.status })
    const others = all.filter((i) => i.changeOrderId !== item.changeOrderId)
    const mine = all
      .filter((i) => i.changeOrderId === item.changeOrderId && i.id !== itemId)
      .sort((a, b) => a.lineNo - b.lineNo)
      .map((i, idx) => ({ ...i, lineNo: idx + 1 }))
    write(KEYS.changeOrderItems, [...others, ...mine])
    this.recalcChangeOrder(item.changeOrderId)
  },

  setChangeOrderStatus(
    actor: { id: string; role: string },
    changeOrderId: string,
    status: ChangeOrderStatus,
  ): ChangeOrder {
    if (
      status === 'accepted' ||
      status === 'rejected' ||
      status === 'sent_to_customer'
    ) {
      assertCanMarkChangeOrderAccept(permissionRoleOf(actor))
    }
    const all = read(KEYS.changeOrders, emptyChangeOrders)
    const idx = all.findIndex((c) => c.id === changeOrderId)
    if (idx < 0) throw new Error('找不到追加減')
    const current = all[idx]
    if (current.status === 'accepted' || current.status === 'cancelled') {
      throw new Error('已接受或已取消的追加減不可再改狀態')
    }
    if (status === 'accepted') {
      const items = this.getChangeOrderItems(changeOrderId)
      if (items.length === 0) throw new Error('請先新增至少一筆細項再標記接受')
    }
    const now = new Date().toISOString()
    const next: ChangeOrder = {
      ...current,
      status,
      updatedAt: now,
      acceptedAt: status === 'accepted' ? now : current.acceptedAt,
      acceptedBy: status === 'accepted' ? actor.id : current.acceptedBy,
    }
    all[idx] = next
    write(KEYS.changeOrders, all)
    return next
  },

  manageBillingRecord(actor: { id: string; role: string }, input: {
    quotationId: string
    id: string
    action: 'void_document' | 'delete_draft' | 'edit_milestone' | 'cancel_milestone'
    title?: string
    amount?: number
  }): void {
    assertCanManageBilling(permissionRoleOf(actor))
    const milestones = read(KEYS.billingMilestones, emptyBillingMilestones)
    const docs = read(KEYS.billingDocuments, emptyBillingDocuments)
    const now = new Date().toISOString()
    if (input.action === 'void_document' || input.action === 'delete_draft') {
      const d = docs.find(x => x.id === input.id && x.quotationId === input.quotationId)
      if (!d) throw new Error('找不到請款文件')
      if (read(KEYS.paymentAllocations, emptyPaymentAllocations).some(x => x.billingDocumentId === d.id) ||
          read(KEYS.advanceApplications, emptyAdvanceApplications).some(x => x.billingDocumentId === d.id)) throw new Error('已有收款或預收抵充關聯')
      if (input.action === 'void_document' && d.status === 'issued') {
        write(KEYS.billingDocuments, docs.map(x => x.id === d.id ? { ...x, status: 'void', updatedAt: now } : x))
        write(KEYS.billingMilestones, milestones.map(x => x.id === d.milestoneId && x.status === 'billed' ? { ...x, status: 'planned', updatedAt: now } : x))
      } else if (input.action === 'delete_draft' && d.status === 'draft') {
        write(KEYS.billingDocumentItems, read(KEYS.billingDocumentItems, emptyBillingDocumentItems).filter(x => x.billingDocumentId !== d.id))
        write(KEYS.billingDocuments, docs.filter(x => x.id !== d.id))
      } else throw new Error('文件狀態不允許此操作')
      return
    }
    const m = milestones.find(x => x.id === input.id && x.quotationId === input.quotationId)
    if (!m || m.status !== 'planned') throw new Error('僅待請款節點可操作')
    if (docs.some(x => x.milestoneId === m.id && x.status !== 'void')) throw new Error('請先處理關聯文件')
    if (input.action === 'cancel_milestone') {
      write(KEYS.billingMilestones, milestones.map(x => x.id === m.id ? { ...x, status: 'cancelled', updatedAt: now } : x))
    } else if (input.action === 'edit_milestone') {
      if (!input.title?.trim() || input.amount === undefined || !Number.isFinite(input.amount) || input.amount < 0) throw new Error('請輸入正確名稱及金額')
      write(KEYS.billingMilestones, milestones.map(x => x.id === m.id ? { ...x, title: input.title!.trim(), plannedAmount: input.amount!, updatedAt: now } : x))
    } else throw new Error('未知操作')
  },

  listBillingMilestones(quotationId: string): BillingMilestone[] {
    return read(KEYS.billingMilestones, emptyBillingMilestones)
      .filter((m) => m.quotationId === quotationId)
      .sort((a, b) => a.sequence - b.sequence)
  },

  listBillingDocuments(quotationId?: string): BillingDocument[] {
    return read(KEYS.billingDocuments, emptyBillingDocuments)
      .filter((d) => (quotationId ? d.quotationId === quotationId : true))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  },

  getBillingDocumentItems(documentId: string): BillingDocumentItem[] {
    return read(KEYS.billingDocumentItems, emptyBillingDocumentItems)
      .filter((i) => i.billingDocumentId === documentId)
      .sort((a, b) => a.lineNo - b.lineNo)
  },

  createBillingMilestone(
    actor: { id: string; role: string },
    input: {
      quotationId: string
      code: string
      title: string
      plannedAmount: number
      sequence?: number
    },
  ): BillingMilestone {
    assertCanManageBilling(permissionRoleOf(actor))
    const quote = this.getQuotation(input.quotationId)
    if (!quote) throw new Error('找不到報價')
    const gate = canCreateBillingForQuote(quote)
    if (!gate.ok) throw new Error(gate.reason)
    const code = input.code.trim().toUpperCase()
    if (!code) throw new Error('請款節點代碼不可空白')
    const existing = this.listBillingMilestones(input.quotationId)
    if (existing.some((m) => m.code === code)) {
      throw new Error('同一報價不可重複請款節點代碼')
    }
    const now = new Date().toISOString()
    const milestone: BillingMilestone = {
      id: `bms-${crypto.randomUUID()}`,
      organizationId: ORG_ID,
      quotationId: input.quotationId,
      code,
      title: input.title.trim() || code,
      sequence: input.sequence ?? existing.length + 1,
      plannedAmount: Math.max(0, Number(input.plannedAmount) || 0),
      status: 'planned',
      createdAt: now,
      updatedAt: now,
      createdBy: actor.id,
    }
    const all = read(KEYS.billingMilestones, emptyBillingMilestones)
    all.push(milestone)
    write(KEYS.billingMilestones, all)
    return milestone
  },

  createBillingDocument(
    actor: { id: string; role: string },
    input: {
      quotationId: string
      milestoneId: string
      title?: string
      notes?: string
    },
  ): BillingDocument {
    assertCanManageBilling(permissionRoleOf(actor))
    const quote = this.getQuotation(input.quotationId)
    if (!quote) throw new Error('找不到報價')
    const gate = canCreateBillingForQuote(quote)
    if (!gate.ok) throw new Error(gate.reason)
    const milestones = this.listBillingMilestones(input.quotationId)
    const milestone = milestones.find((m) => m.id === input.milestoneId)
    if (!milestone) throw new Error('找不到請款節點')
    if (milestone.status === 'cancelled') {
      throw new Error('已取消的請款節點不可開立請款')
    }
    const issued = this.listBillingDocuments(input.quotationId).filter(
      (d) => d.milestoneId === milestone.id && d.status === 'issued',
    )
    if (issued.length > 0) {
      throw new Error('此請款節點已有正式請款單，不得重複開立')
    }
    const now = new Date().toISOString()
    const id = `bd-${crypto.randomUUID()}`
    const doc: BillingDocument = {
      id,
      organizationId: ORG_ID,
      quotationId: input.quotationId,
      milestoneId: milestone.id,
      documentNumber: `BILL-${now.slice(0, 10).replace(/-/g, '')}-${id.slice(-4).toUpperCase()}`,
      title: (input.title || milestone.title).trim(),
      status: 'draft',
      taxMode: quote.taxMode,
      taxRate: quote.taxRate,
      amountBeforeTax: 0,
      taxAmount: 0,
      amountAfterTax: 0,
      notes: input.notes ?? null,
      snapshot: null,
      issuedAt: null,
      issuedBy: null,
      createdAt: now,
      updatedAt: now,
      createdBy: actor.id,
    }
    const all = read(KEYS.billingDocuments, emptyBillingDocuments)
    all.unshift(doc)
    write(KEYS.billingDocuments, all)
    if (milestone.plannedAmount > 0) {
      this.addBillingDocumentItem({
        billingDocumentId: doc.id,
        description: milestone.title,
        qty: 1,
        unit: '式',
        unitPrice: milestone.plannedAmount,
      })
    }
    return this.listBillingDocuments(input.quotationId).find((d) => d.id === doc.id)!
  },

  recalcBillingDocument(documentId: string): BillingDocument {
    const all = read(KEYS.billingDocuments, emptyBillingDocuments)
    const idx = all.findIndex((d) => d.id === documentId)
    if (idx < 0) throw new Error('找不到請款單')
    const current = all[idx]
    assertBillingDocumentEditable({ status: current.status })
    const items = this.getBillingDocumentItems(documentId)
    const totals = calcBillingTotals({
      items,
      taxMode: current.taxMode,
      taxRate: current.taxRate,
    })
    const next: BillingDocument = {
      ...current,
      amountBeforeTax: totals.amountBeforeTax,
      taxAmount: totals.taxAmount,
      amountAfterTax: totals.amountAfterTax,
      taxRate: totals.taxRate,
      updatedAt: new Date().toISOString(),
    }
    all[idx] = next
    write(KEYS.billingDocuments, all)
    return next
  },

  addBillingDocumentItem(input: {
    billingDocumentId: string
    description: string
    qty: number
    unit?: string
    unitPrice: number
  }): BillingDocumentItem {
    const docs = read(KEYS.billingDocuments, emptyBillingDocuments)
    const doc = docs.find((d) => d.id === input.billingDocumentId)
    if (!doc) throw new Error('找不到請款單')
    assertBillingDocumentEditable({ status: doc.status })
    const existing = this.getBillingDocumentItems(input.billingDocumentId)
    const amount = calcQuoteItemAmount({
      qty: input.qty,
      unitPrice: input.unitPrice,
    })
    const item: BillingDocumentItem = {
      id: `bdi-${crypto.randomUUID()}`,
      organizationId: ORG_ID,
      billingDocumentId: input.billingDocumentId,
      lineNo: existing.length + 1,
      description: input.description.trim(),
      qty: input.qty,
      unit: input.unit || '式',
      unitPrice: input.unitPrice,
      amount,
      createdAt: new Date().toISOString(),
    }
    const all = read(KEYS.billingDocumentItems, emptyBillingDocumentItems)
    all.push(item)
    write(KEYS.billingDocumentItems, all)
    this.recalcBillingDocument(input.billingDocumentId)
    return item
  },

  issueBillingDocument(
    actor: { id: string; role: string },
    documentId: string,
  ): BillingDocument {
    assertCanManageBilling(permissionRoleOf(actor))
    const all = read(KEYS.billingDocuments, emptyBillingDocuments)
    const idx = all.findIndex((d) => d.id === documentId)
    if (idx < 0) throw new Error('找不到請款單')
    const current = all[idx]
    assertBillingDocumentEditable({ status: current.status })
    const items = this.getBillingDocumentItems(documentId)
    if (items.length === 0) throw new Error('請先新增請款細項再開立')
    const fresh = this.recalcBillingDocument(documentId)
    const quote = this.getQuotation(fresh.quotationId)
    if (!quote) throw new Error('找不到報價')
    const contract = effectiveContractAmountWithChangeOrders({
      quotes: [quote],
      changeOrders: this.listChangeOrders(quote.id),
    })
    const alreadyIssued = sumIssuedBillingAmount(
      this.listBillingDocuments(quote.id),
    )
    assertIssueDoesNotExceedContract({
      contract,
      alreadyIssued,
      issuingAmount: fresh.amountAfterTax,
    })
    const otherIssued = this.listBillingDocuments(quote.id).some(
      (d) =>
        d.milestoneId === fresh.milestoneId &&
        d.status === 'issued' &&
        d.id !== fresh.id,
    )
    if (otherIssued) {
      throw new Error('此請款節點已有正式請款單，不得重複開立')
    }
    const milestones = read(KEYS.billingMilestones, emptyBillingMilestones)
    const mIdx = milestones.findIndex((m) => m.id === fresh.milestoneId)
    if (mIdx < 0) throw new Error('找不到請款節點')
    const milestone = milestones[mIdx]
    const now = new Date().toISOString()
    const snapshot = buildBillingSnapshot({
      document: fresh,
      milestone,
      quote,
      items,
      issuedAt: now,
    })
    const next: BillingDocument = {
      ...fresh,
      status: 'issued',
      snapshot,
      issuedAt: now,
      issuedBy: actor.id,
      updatedAt: now,
    }
    const docs = read(KEYS.billingDocuments, emptyBillingDocuments)
    const dIdx = docs.findIndex((d) => d.id === documentId)
    docs[dIdx] = next
    write(KEYS.billingDocuments, docs)
    milestones[mIdx] = {
      ...milestone,
      status: 'billed',
      updatedAt: now,
    }
    write(KEYS.billingMilestones, milestones)
    return next
  },

  listCustomerPayments(quotationId: string): CustomerPayment[] {
    return read(KEYS.customerPayments, emptyCustomerPayments)
      .filter((p) => p.quotationId === quotationId)
      .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
  },

  listPaymentAllocations(filters?: {
    paymentId?: string
    billingDocumentId?: string
    quotationId?: string
  }): PaymentAllocation[] {
    let rows = read(KEYS.paymentAllocations, emptyPaymentAllocations)
    if (filters?.paymentId) {
      rows = rows.filter((a) => a.paymentId === filters.paymentId)
    }
    if (filters?.billingDocumentId) {
      rows = rows.filter((a) => a.billingDocumentId === filters.billingDocumentId)
    }
    if (filters?.quotationId) {
      const payIds = new Set(
        this.listCustomerPayments(filters.quotationId).map((p) => p.id),
      )
      rows = rows.filter((a) => payIds.has(a.paymentId))
    }
    return rows
  },

  listCustomerAdvances(quotationId: string): CustomerAdvance[] {
    return read(KEYS.customerAdvances, emptyCustomerAdvances)
      .filter((a) => a.quotationId === quotationId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  },

  listAdvanceApplications(filters?: {
    advanceId?: string
    billingDocumentId?: string
    quotationId?: string
  }): AdvanceApplication[] {
    let rows = read(KEYS.advanceApplications, emptyAdvanceApplications)
    if (filters?.advanceId) {
      rows = rows.filter((a) => a.advanceId === filters.advanceId)
    }
    if (filters?.billingDocumentId) {
      rows = rows.filter((a) => a.billingDocumentId === filters.billingDocumentId)
    }
    if (filters?.quotationId) {
      const advIds = new Set(
        this.listCustomerAdvances(filters.quotationId).map((a) => a.id),
      )
      rows = rows.filter((a) => advIds.has(a.advanceId))
    }
    return rows
  },

  createCustomerPayment(
    actor: { id: string; role: string },
    input: {
      quotationId: string
      amount: number
      method: PaymentMethod
      notes?: string
      receivedAt?: string
    },
  ): CustomerPayment {
    assertCanManagePayments(permissionRoleOf(actor))
    const quote = this.getQuotation(input.quotationId)
    if (!quote) throw new Error('找不到報價')
    const gate = canRecordPaymentForQuote(quote)
    if (!gate.ok) throw new Error(gate.reason)
    const amount = Number(input.amount) || 0
    if (amount <= 0) throw new Error('收款金額必須大於 0')
    const now = new Date().toISOString()
    const id = `pay-${crypto.randomUUID()}`
    const payment: CustomerPayment = {
      id,
      organizationId: ORG_ID,
      quotationId: quote.id,
      paymentNumber: `PAY-${now.slice(0, 10).replace(/-/g, '')}-${id.slice(-4).toUpperCase()}`,
      amount,
      method: input.method,
      status: 'confirmed',
      receivedAt: input.receivedAt || now,
      notes: input.notes ?? null,
      createdAt: now,
      createdBy: actor.id,
    }
    const all = read(KEYS.customerPayments, emptyCustomerPayments)
    all.unshift(payment)
    write(KEYS.customerPayments, all)
    return payment
  },

  allocatePayment(
    actor: { id: string; role: string },
    input: {
      paymentId: string
      billingDocumentId: string
      amount: number
    },
  ): PaymentAllocation {
    assertCanManagePayments(permissionRoleOf(actor))
    const payments = read(KEYS.customerPayments, emptyCustomerPayments)
    const payment = payments.find((p) => p.id === input.paymentId)
    if (!payment || payment.status !== 'confirmed') {
      throw new Error('找不到已確認收款')
    }
    const docs = this.listBillingDocuments(payment.quotationId)
    const doc = docs.find((d) => d.id === input.billingDocumentId)
    if (!doc || doc.status !== 'issued') {
      throw new Error('只能分配到已開立的請款單')
    }
    const onPayment = this.listPaymentAllocations({ paymentId: payment.id })
    const onBilling = this.listPaymentAllocations({
      billingDocumentId: doc.id,
    })
    const onBillingAdv = this.listAdvanceApplications({
      billingDocumentId: doc.id,
    })
    const open = billingDocumentOpenAmount({
      document: doc,
      allocations: onBilling,
      advanceApplications: onBillingAdv,
    })
    assertAllocationFits({
      paymentAmount: payment.amount,
      alreadyAllocatedOnPayment: sumAllocations(onPayment),
      allocating: input.amount,
      billingOpenAmount: open,
    })
    const now = new Date().toISOString()
    const row: PaymentAllocation = {
      id: `pal-${crypto.randomUUID()}`,
      organizationId: ORG_ID,
      paymentId: payment.id,
      billingDocumentId: doc.id,
      amount: Number(input.amount),
      createdAt: now,
      createdBy: actor.id,
    }
    const all = read(KEYS.paymentAllocations, emptyPaymentAllocations)
    all.push(row)
    write(KEYS.paymentAllocations, all)
    return row
  },

  createCustomerAdvance(
    actor: { id: string; role: string },
    input: {
      quotationId: string
      amount: number
      notes?: string
      receivedAt?: string
    },
  ): CustomerAdvance {
    assertCanManagePayments(permissionRoleOf(actor))
    const quote = this.getQuotation(input.quotationId)
    if (!quote) throw new Error('找不到報價')
    const gate = canRecordPaymentForQuote(quote)
    if (!gate.ok) throw new Error(gate.reason)
    const amount = Number(input.amount) || 0
    if (amount <= 0) throw new Error('預收金額必須大於 0')
    const now = new Date().toISOString()
    const id = `adv-${crypto.randomUUID()}`
    const advance: CustomerAdvance = {
      id,
      organizationId: ORG_ID,
      quotationId: quote.id,
      advanceNumber: `ADV-${now.slice(0, 10).replace(/-/g, '')}-${id.slice(-4).toUpperCase()}`,
      amount,
      remainingAmount: amount,
      status: 'open',
      receivedAt: input.receivedAt || now,
      notes: input.notes ?? null,
      createdAt: now,
      createdBy: actor.id,
    }
    const all = read(KEYS.customerAdvances, emptyCustomerAdvances)
    all.unshift(advance)
    write(KEYS.customerAdvances, all)
    return advance
  },

  applyCustomerAdvance(
    actor: { id: string; role: string },
    input: {
      advanceId: string
      billingDocumentId: string
      amount: number
    },
  ): AdvanceApplication {
    assertCanManagePayments(permissionRoleOf(actor))
    const advances = read(KEYS.customerAdvances, emptyCustomerAdvances)
    const aIdx = advances.findIndex((a) => a.id === input.advanceId)
    if (aIdx < 0) throw new Error('找不到預收款')
    const advance = advances[aIdx]
    if (advance.status !== 'open') throw new Error('預收款已關閉或作廢')
    const docs = this.listBillingDocuments(advance.quotationId)
    const doc = docs.find((d) => d.id === input.billingDocumentId)
    if (!doc || doc.status !== 'issued') {
      throw new Error('只能抵充已開立的請款單')
    }
    const onBilling = this.listPaymentAllocations({
      billingDocumentId: doc.id,
    })
    const onBillingAdv = this.listAdvanceApplications({
      billingDocumentId: doc.id,
    })
    const open = billingDocumentOpenAmount({
      document: doc,
      allocations: onBilling,
      advanceApplications: onBillingAdv,
    })
    assertAdvanceApplicationFits({
      advanceRemaining: advance.remainingAmount,
      applying: input.amount,
      billingOpenAmount: open,
    })
    const amt = Number(input.amount)
    const now = new Date().toISOString()
    const row: AdvanceApplication = {
      id: `aap-${crypto.randomUUID()}`,
      organizationId: ORG_ID,
      advanceId: advance.id,
      billingDocumentId: doc.id,
      amount: amt,
      createdAt: now,
      createdBy: actor.id,
    }
    const apps = read(KEYS.advanceApplications, emptyAdvanceApplications)
    apps.push(row)
    write(KEYS.advanceApplications, apps)
    const remaining = Math.round((advance.remainingAmount - amt) * 100) / 100
    advances[aIdx] = {
      ...advance,
      remainingAmount: remaining,
      status: remaining <= 0.009 ? 'closed' : 'open',
    }
    write(KEYS.customerAdvances, advances)
    // Explicitly do NOT create a customer_payment — no new cash inflow
    return row
  },

  listCustomerCreditNotes(quotationId: string): CustomerCreditNote[] {
    return read(KEYS.customerCreditNotes, emptyCustomerCreditNotes)
      .filter((n) => n.quotationId === quotationId)
      .sort((a, b) => b.issuedAt.localeCompare(a.issuedAt))
  },

  listCustomerRefunds(quotationId: string): CustomerRefund[] {
    return read(KEYS.customerRefunds, emptyCustomerRefunds)
      .filter((r) => r.quotationId === quotationId)
      .sort((a, b) => b.refundedAt.localeCompare(a.refundedAt))
  },

  createCustomerCreditNote(
    actor: { id: string; role: string },
    input: {
      quotationId: string
      amount: number
      reason: string
      billingDocumentId?: string | null
    },
  ): CustomerCreditNote {
    assertCanManageRefunds(permissionRoleOf(actor))
    const quote = this.getQuotation(input.quotationId)
    if (!quote) throw new Error('找不到報價')
    const gate = canIssueCreditOrRefund(quote)
    if (!gate.ok) throw new Error(gate.reason)
    const billed = sumIssuedBillingAmount(
      this.listBillingDocuments(quote.id),
    )
    assertCreditNoteFits({
      billed,
      alreadyCredited: sumIssuedCredits(
        this.listCustomerCreditNotes(quote.id),
      ),
      crediting: input.amount,
    })
    if (input.billingDocumentId) {
      const doc = this.listBillingDocuments(quote.id).find(
        (d) => d.id === input.billingDocumentId,
      )
      if (!doc || doc.status !== 'issued') {
        throw new Error('折讓僅能關聯已開立請款單')
      }
    }
    const now = new Date().toISOString()
    const id = `cn-${crypto.randomUUID()}`
    const note: CustomerCreditNote = {
      id,
      organizationId: ORG_ID,
      quotationId: quote.id,
      billingDocumentId: input.billingDocumentId ?? null,
      creditNumber: `CN-${now.slice(0, 10).replace(/-/g, '')}-${id.slice(-4).toUpperCase()}`,
      amount: Number(input.amount),
      reason: input.reason.trim() || '折讓',
      status: 'issued',
      issuedAt: now,
      createdAt: now,
      createdBy: actor.id,
    }
    const all = read(KEYS.customerCreditNotes, emptyCustomerCreditNotes)
    all.unshift(note)
    write(KEYS.customerCreditNotes, all)
    return note
  },

  createCustomerRefund(
    actor: { id: string; role: string },
    input: {
      quotationId: string
      paymentId: string
      amount: number
      method: PaymentMethod
      reason: string
    },
  ): CustomerRefund {
    assertCanManageRefunds(permissionRoleOf(actor))
    const quote = this.getQuotation(input.quotationId)
    if (!quote) throw new Error('找不到報價')
    const gate = canIssueCreditOrRefund(quote)
    if (!gate.ok) throw new Error(gate.reason)
    const payment = this.listCustomerPayments(quote.id).find(
      (p) => p.id === input.paymentId,
    )
    if (!payment || payment.status !== 'confirmed') {
      throw new Error('退款必須對應已確認的原收款（原收款保留）')
    }
    const prior = this.listCustomerRefunds(quote.id)
    assertRefundFits({
      paymentAmount: payment.amount,
      alreadyRefundedOnPayment: refundsOnPayment(payment.id, prior),
      refunding: input.amount,
    })
    const now = new Date().toISOString()
    const id = `ref-${crypto.randomUUID()}`
    const refund: CustomerRefund = {
      id,
      organizationId: ORG_ID,
      quotationId: quote.id,
      paymentId: payment.id,
      refundNumber: `REF-${now.slice(0, 10).replace(/-/g, '')}-${id.slice(-4).toUpperCase()}`,
      amount: Number(input.amount),
      method: input.method,
      status: 'confirmed',
      reason: input.reason.trim() || '退款',
      refundedAt: now,
      createdAt: now,
      createdBy: actor.id,
    }
    const all = read(KEYS.customerRefunds, emptyCustomerRefunds)
    all.unshift(refund)
    write(KEYS.customerRefunds, all)
    return refund
  },

  listCaseOperatingCosts(quotationId: string): CaseOperatingCost[] {
    return read(KEYS.caseOperatingCosts, emptyCaseOperatingCosts)
      .filter((c) => c.quotationId === quotationId)
      .sort((a, b) => b.confirmedAt.localeCompare(a.confirmedAt))
  },

  createCaseOperatingCost(
    actor: { id: string; role: string; accessTemplate?: string | null; financeAuthorized?: boolean },
    input: {
      quotationId: string
      kind: OperatingCostKind
      description: string
      amount: number
      warrantyFree?: boolean
    },
  ): CaseOperatingCost {
    assertCanRecordOperatingCost(permissionRoleOf(actor), false)
    assertOperatingCostAmount(input.amount)
    const quote = this.getQuotation(input.quotationId)
    if (!quote) throw new Error('找不到報價')
    if (quote.deletedAt) throw new Error('報價案件已刪除')
    const now = new Date().toISOString()
    const id = `cost-${crypto.randomUUID()}`
    const row: CaseOperatingCost = {
      id,
      organizationId: ORG_ID,
      quotationId: quote.id,
      kind: input.kind,
      description: input.description.trim() || '已確認營運成本',
      amount: Number(input.amount),
      status: 'confirmed',
      warrantyFree: Boolean(input.warrantyFree),
      confirmedAt: now,
      createdAt: now,
      createdBy: actor.id,
    }
    const all = read(KEYS.caseOperatingCosts, emptyCaseOperatingCosts)
    all.unshift(row)
    write(KEYS.caseOperatingCosts, all)
    return row
  },

  softDeleteQuotation(
    actor: { id: string; role: string },
    quoteId: string,
    reason?: string,
  ): void {
    const allRaw = this.getAllQuotationsRaw()
    const quote = allRaw.find((q) => q.id === quoteId) ?? null
    if (!quote) throw new Error('找不到報價')
    assertCanSoftDeleteQuoteCase(permissionRoleOf(actor), quote)
    const now = new Date().toISOString()
    const all = allRaw
    const idx = all.findIndex((q) => q.id === quoteId)
    if (idx < 0) throw new Error('找不到報價')
    all[idx] = {
      ...all[idx],
      deletedAt: now,
      deletedBy: actor.id,
      deleteReason: reason?.trim() || '使用者刪除報價案件',
      updatedAt: now,
    }
    write(KEYS.quotations, all)
    const versions = read(KEYS.quotationVersions, emptyQuoteVersions).map((v) =>
      v.quotationId === quoteId && !v.deletedAt
        ? {
            ...v,
            deletedAt: now,
            deletedBy: actor.id,
            deleteReason: '隨案件刪除而隱藏',
          }
        : v,
    )
    write(KEYS.quotationVersions, versions)
  },

  appendAudit(
    actor: { id: string; name: string },
    input: {
      action: AuditAction
      targetType: string
      targetId: string
      before?: unknown
      after?: unknown
      result?: 'ok' | 'error'
      message?: string
    },
  ): AuditLogEntry {
    const built = buildAuditEntry({
      action: input.action,
      actorId: actor.id,
      actorName: actor.name,
      targetType: input.targetType,
      targetId: input.targetId,
      before: input.before,
      after: input.after,
      result: input.result || 'ok',
      message: input.message,
    })
    const row: AuditLogEntry = {
      id: built.id,
      organizationId: ORG_ID,
      action: built.action,
      actorId: built.actorId,
      actorName: built.actorName,
      targetType: built.targetType,
      targetId: built.targetId,
      beforeJson: input.before == null ? null : JSON.stringify(input.before),
      afterJson: input.after == null ? null : JSON.stringify(input.after),
      result: built.result,
      message: built.message || null,
      createdAt: built.createdAt,
    }
    const all = read(KEYS.auditLogs, emptyAuditLogs)
    all.unshift(row)
    write(KEYS.auditLogs, all)
    return row
  },

  listAuditLogs(limit = 50): AuditLogEntry[] {
    return read(KEYS.auditLogs, emptyAuditLogs).slice(0, limit)
  },

  listExpenseReports(filter?: {
    status?: ExpenseReport['status']
    reportedBy?: string
  }): ExpenseReport[] {
    let all = read(KEYS.expenseReports, emptyExpenseReports)
    if (filter?.status) all = all.filter((e) => e.status === filter.status)
    if (filter?.reportedBy) {
      all = all.filter((e) => e.reportedBy === filter.reportedBy)
    }
    return all.sort((a, b) => b.reportedAt.localeCompare(a.reportedAt))
  },

  listEmployeeAdvances(filter?: {
    status?: EmployeeAdvance['status']
    employeeId?: string
  }): EmployeeAdvance[] {
    let all = read(KEYS.employeeAdvances, emptyEmployeeAdvances)
    if (filter?.status) all = all.filter((e) => e.status === filter.status)
    if (filter?.employeeId) {
      all = all.filter((e) => e.employeeId === filter.employeeId)
    }
    return all.sort((a, b) => b.reportedAt.localeCompare(a.reportedAt))
  },

  createEmployeeAdvance(
    actor: { id: string; name: string; role: AppUser['role'] },
    input: {
      siteId?: string | null
      item: string
      amount: number
      note?: string | null
      locationText?: string | null
      receiptPhotoPath?: string | null
      misc?: boolean
    },
  ): EmployeeAdvance {
    let target = resolveFieldCashTarget({
      siteId: input.siteId,
      locationText: input.locationText,
      misc: input.misc,
    })
    if (!target.isMisc) {
      const site = this.getSites(actor).find((s) => s.id === target.siteId)
      if (!site) throw new Error('找不到工地／案件')
      target = { ...target, siteId: site.id, siteName: site.name }
    }
    const row: EmployeeAdvance = {
      id: `adv-${crypto.randomUUID()}`,
      organizationId: ORG_ID,
      employeeId: actor.id,
      employeeName: actor.name,
      siteId: target.siteId,
      siteName: target.siteName,
      locationText: target.locationText,
      item: assertAdvanceItem(input.item),
      amount: assertPositiveMoney(input.amount, '代墊金額'),
      note: input.note?.trim() || null,
      receiptPhotoPath: input.receiptPhotoPath?.trim() || null,
      status: 'open',
      reportedAt: new Date().toISOString(),
      settledAt: null,
      settledBy: null,
      expenseReportId: null,
    }
    const all = read(KEYS.employeeAdvances, emptyEmployeeAdvances)
    all.unshift(row)
    write(KEYS.employeeAdvances, all)
    return row
  },

  batchSettleEmployeeAdvances(
    actor: { id: string; name: string; role: AppUser['role'] },
    input: { advanceIds: string[]; note?: string | null },
  ): { expense: ExpenseReport; advances: EmployeeAdvance[] } {
    assertCanSettleAdvances({
      actorRole: permissionRoleOf(actor),
      selectedIds: input.advanceIds,
    })
    const all = read(KEYS.employeeAdvances, emptyEmployeeAdvances)
    const selected = all.filter(
      (a) => input.advanceIds.includes(a.id) && a.status === 'open',
    )
    if (selected.length === 0) throw new Error('沒有可核銷的代墊')
    const total = selected.reduce((s, a) => s + a.amount, 0)
    const names = [...new Set(selected.map((a) => a.employeeName))].join('、')
    const expense = this.createExpenseReport(actor, {
      misc: true,
      item: buildSettleExpenseItem(selected.length),
      amount: total,
      note:
        input.note?.trim() ||
        `核銷 ${selected.length} 筆代墊（${names}）`,
    })
    // Force confirmed for settle even if threshold would leave pending
    const expenses = read(KEYS.expenseReports, emptyExpenseReports)
    const expIdx = expenses.findIndex((e) => e.id === expense.id)
    if (expIdx >= 0) {
      expenses[expIdx] = {
        ...expenses[expIdx],
        status: 'confirmed',
        reviewedBy: actor.id,
        reviewedAt: new Date().toISOString(),
        reviewNote: '代墊批量核銷',
        siteName: '代墊核銷',
      }
      write(KEYS.expenseReports, expenses)
    }
    const now = new Date().toISOString()
    const next = all.map((a) =>
      selected.some((s) => s.id === a.id)
        ? {
            ...a,
            status: 'settled' as const,
            settledAt: now,
            settledBy: actor.id,
            expenseReportId: expense.id,
          }
        : a,
    )
    write(KEYS.employeeAdvances, next)
    return {
      expense: expenses[expIdx] ?? expense,
      advances: next.filter((a) => selected.some((s) => s.id === a.id)),
    }
  },

  cancelEmployeeAdvance(
    actor: { id: string; name: string; role: AppUser['role'] },
    input: { id: string; note?: string | null },
  ): EmployeeAdvance {
    const all = read(KEYS.employeeAdvances, emptyEmployeeAdvances)
    const idx = all.findIndex((a) => a.id === input.id)
    if (idx < 0) throw new Error('找不到代墊')
    const current = all[idx]
    assertCanCancelAdvance({ actorRole: permissionRoleOf(actor), status: current.status })

    if (current.status === 'settled' && current.expenseReportId) {
      const linked = this.listExpenseReports().find(
        (e) => e.id === current.expenseReportId,
      )
      if (linked && linked.status !== 'cancelled') {
        this.cancelExpenseReport(actor, {
          id: linked.id,
          note: input.note?.trim() || '取消代墊核銷連帶取消支出',
        })
      }
    }

    const updated: EmployeeAdvance = {
      ...current,
      status: 'cancelled',
      note:
        input.note?.trim() ||
        current.note ||
        (current.status === 'settled' ? '老闆取消已核銷代墊' : '老闆取消代墊'),
    }
    all[idx] = updated
    write(KEYS.employeeAdvances, all)
    this.appendAudit(actor, {
      action: 'advance.cancel',
      targetType: 'employee_advance',
      targetId: updated.id,
      before: current,
      after: updated,
    })
    return updated
  },

  createExpenseReport(
    actor: { id: string; name: string; role: AppUser['role'] },
    input: {
      siteId?: string | null
      item: string
      amount: number
      note?: string | null
      locationText?: string | null
      receiptPhotoPath?: string | null
      misc?: boolean
    },
  ): ExpenseReport {
    let target = resolveFieldCashTarget({
      siteId: input.siteId,
      locationText: input.locationText,
      misc: input.misc,
    })
    if (!target.isMisc) {
      const site = this.getSites(actor).find((s) => s.id === target.siteId)
      if (!site) throw new Error('找不到工地／案件')
      target = {
        ...target,
        siteId: site.id,
        siteName: site.name,
      }
    }
    const amount = assertPositiveMoney(input.amount, '支出金額')
    const settings = this.getOrgSpendSettings()
    const needsReview = requiresBossReview(
      amount,
      settings.reportReviewThresholdNtd,
    )
    const now = new Date().toISOString()
    const row: ExpenseReport = {
      id: `exp-${crypto.randomUUID()}`,
      organizationId: ORG_ID,
      siteId: target.siteId,
      siteName: target.siteName,
      locationText: target.locationText,
      item: assertExpenseItem(input.item),
      amount,
      note: input.note?.trim() || null,
      receiptPhotoPath: input.receiptPhotoPath?.trim() || null,
      status: needsReview ? 'pending_review' : 'confirmed',
      reportedBy: actor.id,
      reportedByName: actor.name,
      reportedAt: now,
      reviewedBy: needsReview ? null : actor.id,
      reviewedAt: needsReview ? null : now,
      reviewNote: needsReview
        ? null
        : `小額免審（門檻 NT$${settings.reportReviewThresholdNtd.toLocaleString()}）`,
    }
    const all = read(KEYS.expenseReports, emptyExpenseReports)
    all.unshift(row)
    write(KEYS.expenseReports, all)
    this.appendAudit(actor, {
      action: 'expense.create',
      targetType: 'expense_report',
      targetId: row.id,
      after: row,
    })
    return row
  },

  reviewExpenseReport(
    actor: { id: string; name: string; role: AppUser['role'] },
    input: {
      id: string
      decision: 'confirm' | 'return' | 'cancel'
      note?: string | null
    },
  ): ExpenseReport {
    const all = read(KEYS.expenseReports, emptyExpenseReports)
    const idx = all.findIndex((e) => e.id === input.id)
    if (idx < 0) throw new Error('找不到支出回報')
    const current = all[idx]
    assertBossFinalize({
      actorRole: permissionRoleOf(actor),
      actorId: actor.id,
      reporterId: current.reportedBy,
    })
    assertCanReviewExpense(current.status)
    const status =
      input.decision === 'confirm'
        ? 'confirmed'
        : input.decision === 'return'
          ? 'returned'
          : 'cancelled'
    const updated: ExpenseReport = {
      ...current,
      status,
      reviewedBy: actor.id,
      reviewedAt: new Date().toISOString(),
      reviewNote: input.note?.trim() || null,
    }
    all[idx] = updated
    write(KEYS.expenseReports, all)
    this.appendAudit(actor, {
      action:
        input.decision === 'confirm'
          ? 'expense.confirm'
          : input.decision === 'return'
            ? 'expense.return'
            : 'expense.cancel',
      targetType: 'expense_report',
      targetId: updated.id,
      before: current,
      after: updated,
    })
    return updated
  },

  cancelExpenseReport(
    actor: { id: string; name: string; role: AppUser['role'] },
    input: { id: string; note?: string | null },
  ): ExpenseReport {
    assertBossCancelFinance(permissionRoleOf(actor))
    const all = read(KEYS.expenseReports, emptyExpenseReports)
    const idx = all.findIndex((e) => e.id === input.id)
    if (idx < 0) throw new Error('找不到支出回報')
    const current = all[idx]
    assertCanCancelExpense(current.status)
    const updated: ExpenseReport = {
      ...current,
      status: 'cancelled',
      reviewedBy: actor.id,
      reviewedAt: new Date().toISOString(),
      reviewNote:
        input.note?.trim() ||
        (current.status === 'confirmed' ? '老闆刪除已確認支出' : '老闆刪除支出'),
    }
    all[idx] = updated
    write(KEYS.expenseReports, all)
    this.appendAudit(actor, {
      action: 'expense.cancel',
      targetType: 'expense_report',
      targetId: updated.id,
      before: current,
      after: updated,
    })
    return updated
  },

  purgeExpenseReport(
    actor: { id: string; name: string; role: AppUser['role'] },
    input: { id: string },
  ): void {
    assertBossCancelFinance(permissionRoleOf(actor))
    const all = read(KEYS.expenseReports, emptyExpenseReports)
    const idx = all.findIndex((e) => e.id === input.id)
    if (idx < 0) throw new Error('找不到支出回報')
    const current = all[idx]
    if (current.status !== 'cancelled') {
      throw new Error('僅已取消（作廢）的支出可永久刪除')
    }
    all.splice(idx, 1)
    write(KEYS.expenseReports, all)
    this.appendAudit(actor, {
      action: 'expense.cancel',
      targetType: 'expense_report',
      targetId: current.id,
      before: current,
      after: { purged: true },
      message: '永久刪除已作廢支出',
    })
  },

  listCashReceipts(filter?: {
    status?: CashReceiptReport['status']
    reportedBy?: string
  }): CashReceiptReport[] {
    let all = read(KEYS.cashReceipts, emptyCashReceipts).map((r) => ({
      ...r,
      quotationId: r.quotationId ?? null,
      receivedOn:
        r.receivedOn && /^\d{4}-\d{2}-\d{2}$/.test(r.receivedOn)
          ? r.receivedOn
          : taipeiDateString(r.reportedAt),
      siteSequenceNo: r.siteSequenceNo ?? null,
    }))
    if (filter?.status) all = all.filter((e) => e.status === filter.status)
    if (filter?.reportedBy) {
      all = all.filter((e) => e.reportedBy === filter.reportedBy)
    }
    return all.sort((a, b) => b.reportedAt.localeCompare(a.reportedAt))
  },

  createCashReceipt(
    actor: { id: string; name: string; role: AppUser['role'] },
    input: {
      siteId?: string | null
      amount: number
      sourceNote?: string | null
      locationText?: string | null
      proofPhotoPath?: string | null
      misc?: boolean
      quotationId?: string | null
      receivedOn?: string | null
    },
  ): CashReceiptReport {
    let target = resolveFieldCashTarget({
      siteId: input.siteId,
      locationText: input.locationText,
      misc: input.misc,
    })
    if (!target.isMisc) {
      const site = this.getSites(actor).find((s) => s.id === target.siteId)
      if (!site) throw new Error('找不到工地／案件')
      target = {
        ...target,
        siteId: site.id,
        siteName: site.name,
      }
    }
    let quotationId = input.quotationId?.trim() || null
    if (quotationId) {
      const q = this.getQuotations().find((x) => x.id === quotationId)
      if (!q || q.deletedAt) throw new Error('找不到報價')
      if (target.siteId && q.projectId && q.projectId !== target.siteId) {
        throw new Error('報價不屬於此工地')
      }
    }
    const receivedOn =
      (input.receivedOn && /^\d{4}-\d{2}-\d{2}$/.test(input.receivedOn)
        ? input.receivedOn
        : null) || taipeiDateString()
    const row: CashReceiptReport = {
      id: `cr-${crypto.randomUUID()}`,
      organizationId: ORG_ID,
      siteId: target.siteId,
      siteName: target.siteName,
      locationText: target.locationText,
      quotationId,
      receivedOn,
      siteSequenceNo: null,
      amount: assertPositiveMoney(input.amount, '收款金額'),
      sourceNote: input.sourceNote?.trim() || null,
      proofPhotoPath: input.proofPhotoPath?.trim() || null,
      status: 'pending_confirm',
      reportedBy: actor.id,
      reportedByName: actor.name,
      reportedAt: new Date().toISOString(),
      confirmedBy: null,
      confirmedAt: null,
      confirmNote: null,
    }
    const all = read(KEYS.cashReceipts, emptyCashReceipts)
    all.unshift(row)
    write(KEYS.cashReceipts, all)
    this.appendAudit(actor, {
      action: 'receipt.create',
      targetType: 'cash_receipt',
      targetId: row.id,
      after: row,
    })
    return row
  },

  confirmCashReceipt(
    actor: Pick<AppUser, 'id' | 'name' | 'role' | 'accessTemplate' | 'organizationId'>,
    input: {
      id: string
      decision: 'confirm' | 'return' | 'cancel'
      note?: string | null
    },
  ): CashReceiptReport {
    const all = read(KEYS.cashReceipts, emptyCashReceipts)
    const idx = all.findIndex((e) => e.id === input.id)
    if (idx < 0) throw new Error('找不到收款回報')
    const current = all[idx]
    assertBossFinalize({
      actorRole: permissionRoleOf(actor),
      actorId: actor.id,
      reporterId: current.reportedBy,
    })
    if (actor.organizationId !== current.organizationId) throw new Error('不得存取其他組織資料')
    assertCanConfirmReceipt(current.status)
    const status =
      input.decision === 'confirm'
        ? 'confirmed'
        : input.decision === 'return'
          ? 'returned'
          : 'cancelled'
    const siteSequenceNo =
      status === 'confirmed' && current.siteId
        ? nextSiteReceiptSequence(all, current.siteId)
        : current.siteSequenceNo ?? null
    const updated: CashReceiptReport = {
      ...current,
      status,
      siteSequenceNo,
      confirmedBy: actor.id,
      confirmedAt: new Date().toISOString(),
      confirmNote: input.note?.trim() || null,
    }
    all[idx] = updated
    write(KEYS.cashReceipts, all)
    this.appendAudit(actor, {
      action:
        input.decision === 'confirm'
          ? 'receipt.confirm'
          : input.decision === 'return'
            ? 'receipt.return'
            : 'receipt.cancel',
      targetType: 'cash_receipt',
      targetId: updated.id,
      before: current,
      after: updated,
    })
    return updated
  },

  linkCashReceiptQuote(
    actor: { id: string; name: string; role: AppUser['role'] },
    input: { id: string; quotationId: string | null },
  ): CashReceiptReport {
    if (!isBossLike(actor)) throw new Error('僅老闆可關聯報價')
    const all = read(KEYS.cashReceipts, emptyCashReceipts)
    const idx = all.findIndex((e) => e.id === input.id)
    if (idx < 0) throw new Error('找不到收款回報')
    const current = all[idx]
    let quotationId = input.quotationId?.trim() || null
    if (quotationId) {
      const q = this.getQuotations().find((x) => x.id === quotationId)
      if (!q || q.deletedAt) throw new Error('找不到報價')
      if (current.siteId && q.projectId && q.projectId !== current.siteId) {
        throw new Error('報價不屬於此工地')
      }
    }
    const updated: CashReceiptReport = { ...current, quotationId }
    all[idx] = updated
    write(KEYS.cashReceipts, all)
    this.appendAudit(actor, {
      action: 'receipt.link_quote',
      targetType: 'cash_receipt',
      targetId: updated.id,
      before: current,
      after: updated,
    })
    return updated
  },

  cancelCashReceipt(
    actor: { id: string; name: string; role: AppUser['role'] },
    input: { id: string; note?: string | null },
  ): CashReceiptReport {
    assertBossCancelFinance(permissionRoleOf(actor))
    const all = read(KEYS.cashReceipts, emptyCashReceipts)
    const idx = all.findIndex((e) => e.id === input.id)
    if (idx < 0) throw new Error('找不到收款回報')
    const current = all[idx]
    assertCanCancelReceipt(current.status)
    const updated: CashReceiptReport = {
      ...current,
      status: 'cancelled',
      confirmedBy: actor.id,
      confirmedAt: new Date().toISOString(),
      confirmNote:
        input.note?.trim() ||
        (current.status === 'confirmed' ? '老闆刪除已確認收款' : '老闆刪除收款'),
    }
    all[idx] = updated
    write(KEYS.cashReceipts, all)
    this.appendAudit(actor, {
      action: 'receipt.cancel',
      targetType: 'cash_receipt',
      targetId: updated.id,
      before: current,
      after: updated,
    })
    return updated
  },

  purgeCashReceipt(
    actor: { id: string; name: string; role: AppUser['role'] },
    input: { id: string },
  ): void {
    assertBossCancelFinance(permissionRoleOf(actor))
    const all = read(KEYS.cashReceipts, emptyCashReceipts)
    const idx = all.findIndex((e) => e.id === input.id)
    if (idx < 0) throw new Error('找不到收款回報')
    const current = all[idx]
    if (current.status !== 'cancelled') {
      throw new Error('僅已取消（作廢）的收款可永久刪除')
    }
    all.splice(idx, 1)
    write(KEYS.cashReceipts, all)
    this.appendAudit(actor, {
      action: 'receipt.cancel',
      targetType: 'cash_receipt',
      targetId: current.id,
      before: current,
      after: { purged: true },
      message: '永久刪除已作廢收款',
    })
  },

  getOrgCaseFinanceSummary(acceptedContractTotal = 0) {
    const expenses = this.listExpenseReports()
    const receipts = this.listCashReceipts()
    return computeCaseFinance({
      acceptedContractAmount: acceptedContractTotal,
      confirmedExpenseTotal: expenses
        .filter((e) => e.status === 'confirmed')
        .reduce((s, e) => s + e.amount, 0),
      pendingExpenseTotal: expenses
        .filter((e) => e.status === 'pending_review')
        .reduce((s, e) => s + e.amount, 0),
      confirmedReceiptTotal: receipts
        .filter((e) => e.status === 'confirmed')
        .reduce((s, e) => s + e.amount, 0),
      pendingReceiptTotal: receipts
        .filter((e) => e.status === 'pending_confirm')
        .reduce((s, e) => s + e.amount, 0),
    })
  },

  getNotices(userId: string): AppNotice[] {
    return read(KEYS.notices, emptyNotices)
      .filter((n) => n.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  },

  markNoticeRead(id: string) {
    const all = read(KEYS.notices, emptyNotices).map((n) =>
      n.id === id ? { ...n, unread: false } : n,
    )
    write(KEYS.notices, all)
  },

  completeNotice(id: string) {
    const all = read(KEYS.notices, emptyNotices).map((n) =>
      n.id === id ? { ...n, unread: false, status: 'done' as const } : n,
    )
    write(KEYS.notices, all)
  },

  deleteNotice(userId: string, id: string) {
    const all = read(KEYS.notices, emptyNotices).filter(
      (n) => !(n.id === id && n.userId === userId),
    )
    write(KEYS.notices, all)
  },

  clearReadNotices(userId: string): number {
    const all = read(KEYS.notices, emptyNotices)
    const next = all.filter((n) => !(n.userId === userId && !n.unread))
    const removed = all.length - next.length
    write(KEYS.notices, next)
    return removed
  },

getOrgSpendSettings(): OrgSpendSettings {
    return read(KEYS.orgSpendSettings, defaultOrgSpendSettings(ORG_ID))
  },

  updateOrgSpendSettings(
    actor: { id: string; role: AppUser['role'] },
    input: {
      reportReviewThresholdNtd: number
      emergencySingleLimitNtd: number
      emergencyDailyLimitNtd: number
      dailyPurchaseLimitNtd: number
    },
  ): OrgSpendSettings {
    if (!isBossLike(actor)) throw new Error('僅老闆可設定額度')
    const next = assertSpendSettingsInput(input)
    const row: OrgSpendSettings = {
      organizationId: ORG_ID,
      ...next,
      updatedAt: new Date().toISOString(),
      updatedBy: actor.id,
    }
    write(KEYS.orgSpendSettings, row)
    this.appendAudit(
      { id: actor.id, name: '老闆' },
      {
        action: 'permission.update',
        targetType: 'org_spend_settings',
        targetId: ORG_ID,
        after: row,
      },
    )
    return row
  },

  getAttendanceCorrections(): AttendanceCorrection[] {
    return read(KEYS.attendanceCorrections, [] as AttendanceCorrection[])
  },

  saveAttendanceCorrection(record: AttendanceCorrection) {
    const all = this.getAttendanceCorrections().filter((c) => c.id !== record.id)
    all.unshift(record)
    write(KEYS.attendanceCorrections, all)
  },

  applyAttendanceCorrection(input: {
    userId: string
    attendanceId?: string | null
    proposedClockInAt: string
    proposedClockOutAt?: string | null
    proposedSiteId?: string | null
    reason: string
  }): AttendanceCorrection {
    const user = this.getUser(input.userId)
    if (!user) throw new Error('尚未登入')
    const reason = input.reason.trim()
    if (reason.length < 2) throw new Error('請填寫補打卡原因')

    const clockIn = new Date(input.proposedClockInAt)
    if (Number.isNaN(clockIn.getTime())) throw new Error('上班時間無效')
    let clockOutIso: string | null = null
    if (input.proposedClockOutAt) {
      const clockOut = new Date(input.proposedClockOutAt)
      if (Number.isNaN(clockOut.getTime())) throw new Error('下班時間無效')
      if (clockOut.getTime() < clockIn.getTime()) {
        throw new Error('下班時間不可早於上班時間')
      }
      clockOutIso = clockOut.toISOString()
    }

    let originalClockInAt: string | null = null
    let originalClockOutAt: string | null = null
    let originalSiteId: string | null = null
    const attendanceId = input.attendanceId || null
    if (attendanceId) {
      const att = this.getAttendance().find((a) => a.id === attendanceId)
      if (!att) throw new Error('找不到出勤紀錄')
      if (att.userId !== user.id) throw new Error('只能更正自己的出勤')
      originalClockInAt = att.clockInAt
      originalClockOutAt = att.clockOutAt ?? null
      originalSiteId = att.siteId ?? null
    }

    const record: AttendanceCorrection = {
      id: `ac-${crypto.randomUUID()}`,
      organizationId: user.organizationId,
      userId: user.id,
      attendanceId,
      proposedClockInAt: clockIn.toISOString(),
      proposedClockOutAt: clockOutIso,
      proposedSiteId: input.proposedSiteId || null,
      reason,
      status: 'pending',
      originalClockInAt,
      originalClockOutAt,
      originalSiteId,
      createdAt: new Date().toISOString(),
    }
    this.saveAttendanceCorrection(record)

    const notices = read(KEYS.notices, emptyNotices)
    notices.unshift({
      id: `notice-${crypto.randomUUID()}`,
      organizationId: ORG_ID,
      userId: 'user-boss',
      kind: 'todo',
      title: `補打卡待核准：${user.name}`,
      detail: reason,
      status: 'open',
      unread: true,
      createdAt: record.createdAt,
      href: '/attendance',
    })
    write(KEYS.notices, notices)
    return record
  },

  approveAttendanceCorrection(input: {
    correctionId: string
    actorId: string
  }): AttendanceCorrection {
    const actor = this.getUser(input.actorId)
    const current = this.getAttendanceCorrections().find(
      (c) => c.id === input.correctionId,
    )
    if (!actor || !current) throw new Error('找不到補打卡或操作者')
    if (current.status !== 'pending') throw new Error('此申請不在待核准狀態')
    assertCanApproveAttendanceCorrection({
      actorRole: permissionRoleOf(actor),
      actorId: actor.id,
      requesterId: current.userId,
    })
    const effectiveIn = current.proposedClockInAt
    const effectiveOut = current.proposedClockOutAt ?? null
    const effectiveSite = current.proposedSiteId ?? null

    if (current.attendanceId) {
      const att = this.getAttendance().find((a) => a.id === current.attendanceId)
      if (!att) throw new Error('找不到要覆蓋的出勤紀錄')
      this.saveAttendance({
        ...att,
        clockInAt: effectiveIn,
        clockOutAt: effectiveOut,
        siteId: effectiveSite,
        status: effectiveOut ? 'clocked_out' : 'clocked_in',
      })
    } else {
      this.saveAttendance({
        id: `att-${crypto.randomUUID()}`,
        organizationId: current.organizationId,
        userId: current.userId,
        clockInAt: effectiveIn,
        clockOutAt: effectiveOut,
        siteId: effectiveSite,
        status: effectiveOut ? 'clocked_out' : 'clocked_in',
        jobType: 'project',
        latitude: null,
        longitude: null,
        note: `補打卡核准：${current.reason}`,
      })
    }

    const updated: AttendanceCorrection = {
      ...current,
      status: 'approved',
      effectiveClockInAt: effectiveIn,
      effectiveClockOutAt: effectiveOut,
      effectiveSiteId: effectiveSite,
      reviewedBy: actor.id,
      reviewedAt: new Date().toISOString(),
    }
    this.saveAttendanceCorrection(updated)

    const notices = read(KEYS.notices, emptyNotices)
    notices.unshift({
      id: `notice-${crypto.randomUUID()}`,
      organizationId: ORG_ID,
      userId: current.userId,
      kind: 'notice',
      title: '補打卡已核准（已覆蓋出勤）',
      detail: current.reason,
      status: 'open',
      unread: true,
      createdAt: updated.reviewedAt!,
      href: '/attendance',
    })
    write(KEYS.notices, notices)
    return updated
  },

  rejectAttendanceCorrection(input: {
    correctionId: string
    actorId: string
    reason: string
  }): AttendanceCorrection {
    const actor = this.getUser(input.actorId)
    const current = this.getAttendanceCorrections().find(
      (c) => c.id === input.correctionId,
    )
    if (!actor || !current) throw new Error('找不到補打卡或操作者')
    if (current.status !== 'pending') throw new Error('此申請不在待核准狀態')
    assertCanApproveAttendanceCorrection({
      actorRole: permissionRoleOf(actor),
      actorId: actor.id,
      requesterId: current.userId,
    })
    const trimmed = input.reason.trim()
    if (!trimmed) throw new Error('駁回必須填寫原因')
    const updated: AttendanceCorrection = {
      ...current,
      status: 'rejected',
      reviewNote: trimmed,
      reviewedBy: actor.id,
      reviewedAt: new Date().toISOString(),
    }
    this.saveAttendanceCorrection(updated)

    const notices = read(KEYS.notices, emptyNotices)
    notices.unshift({
      id: `notice-${crypto.randomUUID()}`,
      organizationId: ORG_ID,
      userId: current.userId,
      kind: 'notice',
      title: '補打卡已駁回',
      detail: trimmed,
      status: 'open',
      unread: true,
      createdAt: updated.reviewedAt!,
      href: '/attendance',
    })
    write(KEYS.notices, notices)
    return updated
  },

  getShortcutIds(): string[] {
    // V1.0: home no longer hosts a shortcut grid; More page owns secondary links.
    const defaults = ['photos', 'quotes', 'todos', 'team', 'profile']
    const stored = read(KEYS.shortcuts, defaults)
    const blocked = new Set([
      'sites',
      'cash',
      'clock',
      'purchase',
      'inventory',
      'petty',
      'suppliers',
      'complaints',
      'analytics',
      'customers',
      'repairs',
      'reports',
      'audit',
      'settings',
      'notices',
    ])
    const filtered = stored.filter((id) => !blocked.has(id))
    return [...new Set([...filtered, ...defaults])].filter(
      (id) => !blocked.has(id),
    )
  },

  createAssignedTodo(
    actor: { id: string; name: string },
    input: {
      title: string
      detail?: string
      assigneeUserId: string
      href?: string | null
    },
  ): AppNotice {
    const title = input.title.trim()
    if (!title) throw new Error('請填寫待辦標題')
    const assignee = this.getUsers().find((u) => u.id === input.assigneeUserId)
    if (!assignee) throw new Error('找不到指派對象')
    const row: AppNotice = {
      id: `todo-${crypto.randomUUID()}`,
      organizationId: ORG_ID,
      userId: assignee.id,
      kind: 'todo',
      title,
      detail:
        input.detail?.trim() ||
        `由 ${actor.name} 指派`,
      status: 'open',
      unread: true,
      createdAt: new Date().toISOString(),
      href: input.href ?? '/todos',
    }
    const all = read(KEYS.notices, emptyNotices)
    all.unshift(row)
    write(KEYS.notices, all)
    this.appendAudit(actor, {
      action: 'todo.assign',
      targetType: 'todo',
      targetId: row.id,
      after: { ...row, assignedBy: actor.id },
    })
    return row
  },

  setShortcutIds(ids: string[]) {
    write(KEYS.shortcuts, ids)
  },
}
