export type UserRole = 'boss' | 'employee'

export type PayType = 'monthly' | 'daily' | 'hourly'

export type SalaryEntryCategory =
  | 'base'
  | 'overtime'
  | 'sales_bonus'
  | 'case_bonus'
  | 'other_bonus'
  | 'deduction'
  | 'adjustment'

export type SalaryEntryStatus =
  | 'draft'
  | 'pending'
  | 'confirmed'
  | 'paid'
  | 'cancelled'

export interface EmployeePaySetting {
  id: string
  organizationId: string
  userId: string
  payType: PayType
  baseAmount: number
  effectiveFrom: string
  note?: string | null
  updatedBy?: string | null
  createdAt: string
  updatedAt: string
}

export type SalaryEntrySource = 'manual' | 'attendance_daily'

export interface SalaryEntry {
  id: string
  organizationId: string
  userId: string
  userName: string
  periodYear: number
  periodMonth: number
  entryDate: string
  category: SalaryEntryCategory
  amount: number
  title: string
  note?: string | null
  siteId?: string | null
  siteName?: string | null
  status: SalaryEntryStatus
  /** manual | attendance_daily (打卡自動日薪) */
  source?: SalaryEntrySource | null
  /** Taipei YYYY-MM-DD for auto daily wage */
  attendanceDate?: string | null
  /** 1 = 整天, 0.5 = 半天 */
  dayFraction?: number | null
  createdBy: string
  confirmedBy?: string | null
  confirmedAt?: string | null
  paidBy?: string | null
  paidAt?: string | null
  cancelledBy?: string | null
  cancelledAt?: string | null
  cancelReason?: string | null
  createdAt: string
  updatedAt: string
}

/** Actual cash paid toward a settlement month (may be multiple rows). */
export interface SalaryPayment {
  id: string
  organizationId: string
  employeeId: string
  employeeName: string
  settlementYear: number
  settlementMonth: number
  amount: number
  paidOn: string
  note?: string | null
  createdBy: string
  createdAt: string
}

export interface SalaryMonthSummary {
  /** 應領：已確認（含舊版已支付狀態） */
  confirmedTotal: number
  pendingTotal: number
  /** 實領／已付：付款紀錄加總（無付款時回退舊 status=paid） */
  paidTotal: number
  unpaidTotal: number
  /** 出工天數（整天＋半天） */
  workDays: number
}

export type JobType = 'project' | 'repair' | 'purchase' | 'office' | 'other'

export type ProjectKind = 'formal' | 'repair'

export type ProjectStatus =
  | 'active'
  | 'pending_close'
  | 'closed'
  | 'warranty'

export type AttendanceStatus = 'clocked_in' | 'clocked_out'

export type NoticeKind = 'notice' | 'todo'

export type NoticeStatus = 'open' | 'done' | 'cancelled'

export type PhotoUploadStatus = 'pending' | 'linked' | 'discarded'

export interface AppUser {
  id: string
  organizationId: string
  name: string
  role: UserRole
  email?: string
  /** Custom account name (optional; may map to synthetic Auth email). */
  loginId?: string | null
  /** True until the user changes the admin-assigned default password. */
  mustChangePassword?: boolean
  phone?: string
  /** V1.0 profile */
  nickname?: string | null
  birthDate?: string | null
  jobTitle?: string | null
  hiredAt?: string | null
  accountStatus?: 'active' | 'disabled'
  notes?: string | null
  payType?: PayType
  lineUserId?: string | null
  financeAuthorized?: boolean
  /** Boss-assigned display name for identity group */
  roleGroupName?: string | null
  roleGroupId?: string | null
  /** Spec-role template used for permission checks (employees) */
  accessTemplate?: 'owner' | 'admin' | 'member' | null
  /** Features inherited from role group (optional cache) */
  features?: Partial<import('@/domain/featureAccess').FeatureMap> | null
  /** Per-user overrides on top of role group */
  permissionOverrides?: Partial<
    import('@/domain/featureAccess').FeatureMap
  > | null
  createdAt: string
}

export type ExpenseReportStatus =
  | 'pending_review'
  | 'confirmed'
  | 'returned'
  | 'cancelled'

export type CashReceiptStatus =
  | 'pending_confirm'
  | 'confirmed'
  | 'returned'
  | 'cancelled'

/** V1.0 employee expense report (awaiting boss review). */
export interface ExpenseReport {
  id: string
  organizationId: string
  /** Null = this expense is not assigned to a site/case. */
  siteId: string | null
  /** UI label; DB may keep site_name null when no site is assigned. */
  siteName: string
  /** Optional free-text place. */
  locationText?: string | null
  /** Category display name kept for backwards compatibility/export. */
  item: string
  expenseCategoryId?: string | null
  /** YYYY-MM-DD (Asia/Taipei) when the expense occurred. */
  spentOn?: string
  amount: number
  note?: string | null
  receiptPhotoPath?: string | null
  status: ExpenseReportStatus
  reportedBy: string
  reportedByName: string
  reportedAt: string
  reviewedBy?: string | null
  reviewedAt?: string | null
  reviewNote?: string | null
}

/** Employee advance (代墊) awaiting boss settlement into expense. */
export type EmployeeAdvanceStatus = 'open' | 'settled' | 'cancelled'

export interface EmployeeAdvance {
  id: string
  organizationId: string
  employeeId: string
  employeeName: string
  siteId: string | null
  siteName: string
  locationText?: string | null
  item: string
  amount: number
  note?: string | null
  receiptPhotoPath?: string | null
  status: EmployeeAdvanceStatus
  reportedAt: string
  settledAt?: string | null
  settledBy?: string | null
  expenseReportId?: string | null
}

/** V1.0 cash receipt report (awaiting boss confirm). */
export interface CashReceiptReport {
  id: string
  organizationId: string
  siteId: string | null
  siteName: string
  locationText?: string | null
  /** Optional quote; may be linked after the fact. */
  quotationId?: string | null
  /** YYYY-MM-DD (Asia/Taipei) when money was received. */
  receivedOn: string
  /**
   * Nth confirmed receipt for this site (site-scoped).
   * Assigned on confirm; never renumbered when quote is linked later.
   */
  siteSequenceNo?: number | null
  amount: number
  sourceNote?: string | null
  proofPhotoPath?: string | null
  status: CashReceiptStatus
  reportedBy: string
  reportedByName: string
  reportedAt: string
  confirmedBy?: string | null
  confirmedAt?: string | null
  confirmNote?: string | null
}

export interface AuditLogEntry {
  id: string
  organizationId: string
  action: string
  actorId: string
  actorName: string
  targetType: string
  targetId: string
  beforeJson?: string | null
  afterJson?: string | null
  result: 'ok' | 'error'
  message?: string | null
  createdAt: string
}

export interface SiteProject {
  id: string
  organizationId: string
  name: string
  kind: ProjectKind
  status: ProjectStatus
  address?: string
  customerName?: string
  notes?: string
  warrantyUntil?: string | null
  createdAt: string
  updatedAt: string
  version: number
}

export interface AttendanceRecord {
  id: string
  organizationId: string
  userId: string
  status: AttendanceStatus
  clockInAt: string
  clockOutAt?: string | null
  siteId?: string | null
  jobType?: JobType | null
  latitude?: number | null
  longitude?: number | null
  note?: string | null
  /** Resolved GPS address returned immediately after a clock event. */
  locationAddress?: string | null
}

export type AttendanceCorrectionStatus = 'pending' | 'approved' | 'rejected'

export interface AttendanceCorrection {
  id: string
  organizationId: string
  userId: string
  userName?: string
  attendanceId?: string | null
  proposedClockInAt: string
  proposedClockOutAt?: string | null
  proposedSiteId?: string | null
  reason: string
  status: AttendanceCorrectionStatus
  originalClockInAt?: string | null
  originalClockOutAt?: string | null
  originalSiteId?: string | null
  effectiveClockInAt?: string | null
  effectiveClockOutAt?: string | null
  effectiveSiteId?: string | null
  reviewedBy?: string | null
  reviewedAt?: string | null
  reviewNote?: string | null
  createdAt: string
}

export type TaxMode = 'inclusive' | 'exclusive' | 'zero'

/** Legacy DB enum — kept for column compatibility; prefer workflowStatus. */
export type QuoteStatus = 'draft' | 'published' | 'void'

/**
 * Case-centric quote workflow (primary UI status).
 * Only `accepted` counts toward effective contract amount.
 */
export type QuoteWorkflowStatus =
  | 'editing'
  | 'exported'
  | 'sent_to_customer'
  | 'accepted'
  | 'rejected'
  | 'cancelled'

export interface Quotation {
  id: string
  organizationId: string
  /** Historical unassigned quotations may have no project. */
  projectId?: string | null
  title: string
  /** @deprecated use workflowStatus */
  status: QuoteStatus
  workflowStatus: QuoteWorkflowStatus
  quoteNumber: string
  customerName: string
  siteAddress: string
  taxMode: TaxMode
  taxRate: number
  /** Subtotal from items (before discount). */
  amountBeforeTax: number
  discount: number
  taxAmount: number
  amountAfterTax: number
  notes?: string | null
  constructionNotes?: string | null
  customerPhone?: string | null
  paymentTerms?: string | null
  validUntil?: string | null
  currentVersion: number
  lastExportedAt?: string | null
  /** Legacy; versions are the real freeze boundary. */
  frozen?: boolean
  createdAt: string
  updatedAt: string
  publishedAt?: string | null
  createdBy: string
  deletedAt?: string | null
  deletedBy?: string | null
  deleteReason?: string | null
}

/** FIN-02: material / labor shown separately; amounts sum once into header. */
export type QuotationItemKind = 'material' | 'labor' | 'other'

export interface QuotationItem {
  id: string
  organizationId: string
  quotationId: string
  lineNo: number
  kind: QuotationItemKind
  description: string
  qty: number
  unit: string
  unitPrice: number
  amount: number
  createdAt: string
  updatedAt?: string
}

export type QuoteExportFormat = 'snapshot' | 'pdf' | 'csv' | 'print'

export interface QuotationVersion {
  id: string
  organizationId: string
  quotationId: string
  versionNo: number
  quoteNumber: string
  snapshot: QuoteExportSnapshot
  exportedAt: string
  exportedBy?: string | null
  exportFormat: QuoteExportFormat
  deletedAt?: string | null
  deletedBy?: string | null
  deleteReason?: string | null
}

export interface QuoteExportSnapshot {
  quoteNumber: string
  versionNo: number
  quoteDate: string
  title: string
  customerName: string
  siteAddress: string
  taxMode: TaxMode
  taxRate: number
  items: Array<{
    lineNo: number
    kind: QuotationItemKind
    description: string
    qty: number
    unit: string
    unitPrice: number
    amount: number
  }>
  subtotal: number
  discount: number
  taxAmount: number
  total: number
  paymentTerms: string
  validUntil: string | null
  notes: string
}

/** FIN-002: 追加／追減；僅 accepted 計入有效合約。 */
export type ChangeOrderKind = 'addition' | 'reduction'

export type ChangeOrderStatus =
  | 'draft'
  | 'sent_to_customer'
  | 'accepted'
  | 'rejected'
  | 'cancelled'

export interface ChangeOrder {
  id: string
  organizationId: string
  quotationId: string
  changeNumber: string
  kind: ChangeOrderKind
  title: string
  status: ChangeOrderStatus
  taxMode: TaxMode
  taxRate: number
  amountBeforeTax: number
  discount: number
  taxAmount: number
  amountAfterTax: number
  notes?: string | null
  acceptedAt?: string | null
  acceptedBy?: string | null
  createdAt: string
  updatedAt: string
  createdBy: string
}

export interface ChangeOrderItem {
  id: string
  organizationId: string
  changeOrderId: string
  lineNo: number
  kind: QuotationItemKind
  description: string
  qty: number
  unit: string
  unitPrice: number
  amount: number
  createdAt: string
  updatedAt?: string
}

/** FIN-003: 請款節點（分期）。 */
export type BillingMilestoneStatus = 'planned' | 'billed' | 'cancelled'

export interface BillingMilestone {
  id: string
  organizationId: string
  quotationId: string
  code: string
  title: string
  sequence: number
  plannedAmount: number
  status: BillingMilestoneStatus
  createdAt: string
  updatedAt: string
  createdBy: string
}

/** 請款單 ≠ 法定統一發票 ≠ 收款 ≠ 會計收入。 */
export type BillingDocumentStatus = 'draft' | 'issued' | 'void'

export interface BillingDocument {
  id: string
  organizationId: string
  quotationId: string
  milestoneId: string
  documentNumber: string
  title: string
  status: BillingDocumentStatus
  taxMode: TaxMode
  taxRate: number
  amountBeforeTax: number
  taxAmount: number
  amountAfterTax: number
  notes?: string | null
  /** Frozen payload when issued. */
  snapshot?: BillingDocumentSnapshot | null
  issuedAt?: string | null
  issuedBy?: string | null
  createdAt: string
  updatedAt: string
  createdBy: string
}

export interface BillingDocumentItem {
  id: string
  organizationId: string
  billingDocumentId: string
  lineNo: number
  description: string
  qty: number
  unit: string
  unitPrice: number
  amount: number
  createdAt: string
}

export interface BillingDocumentSnapshot {
  documentNumber: string
  milestoneCode: string
  milestoneTitle: string
  quoteNumber: string
  title: string
  customerName: string
  issuedAt: string
  taxMode: TaxMode
  taxRate: number
  items: Array<{
    lineNo: number
    description: string
    qty: number
    unit: string
    unitPrice: number
    amount: number
  }>
  amountBeforeTax: number
  taxAmount: number
  amountAfterTax: number
  notes: string
}

/** FIN-004: 實際收款（現金流）≠ 請款 ≠ 會計收入。 */
export type PaymentMethod = 'cash' | 'transfer' | 'check' | 'other'
export type PaymentStatus = 'confirmed' | 'void'

export interface CustomerPayment {
  id: string
  organizationId: string
  quotationId: string
  paymentNumber: string
  amount: number
  method: PaymentMethod
  status: PaymentStatus
  receivedAt: string
  notes?: string | null
  createdAt: string
  createdBy: string
}

/** One explicit identity between a confirmed field receipt and its accounting payment. */
export interface ReceiptPaymentLink {
  receiptId: string
  paymentId: string
  organizationId: string
  linkedBy: string
  linkedAt: string
}

export interface PaymentAllocation {
  id: string
  organizationId: string
  paymentId: string
  billingDocumentId: string
  amount: number
  createdAt: string
  createdBy: string
}

export type CustomerAdvanceStatus = 'open' | 'closed' | 'void'

export interface CustomerAdvance {
  id: string
  organizationId: string
  quotationId: string
  advanceNumber: string
  amount: number
  remainingAmount: number
  status: CustomerAdvanceStatus
  receivedAt: string
  notes?: string | null
  createdAt: string
  createdBy: string
}

/** 預收抵充：不新增現金流入。 */
export interface AdvanceApplication {
  id: string
  organizationId: string
  advanceId: string
  billingDocumentId: string
  amount: number
  createdAt: string
  createdBy: string
}

/** FIN-005: 折讓（減應收，非現金流出）。 */
export type CustomerCreditNoteStatus = 'issued' | 'void'

export interface CustomerCreditNote {
  id: string
  organizationId: string
  quotationId: string
  billingDocumentId?: string | null
  creditNumber: string
  amount: number
  reason: string
  status: CustomerCreditNoteStatus
  issuedAt: string
  createdAt: string
  createdBy: string
}

/** FIN-005: 退款（現金流出；保留原收款紀錄）。 */
export type CustomerRefundStatus = 'confirmed' | 'void'

export interface CustomerRefund {
  id: string
  organizationId: string
  quotationId: string
  paymentId: string
  refundNumber: string
  amount: number
  method: PaymentMethod
  status: CustomerRefundStatus
  reason: string
  refundedAt: string
  createdAt: string
  createdBy: string
}

/**
 * FIN-006: 已確認營運成本（≠ 薪資自動認列 ≠ 會計收入）。
 * 免費保固仍可登錄成本（warrantyFree）；客戶收費可為 0。
 */
export type OperatingCostKind = 'material' | 'labor_ops' | 'other'
export type OperatingCostStatus = 'confirmed' | 'void'

export interface CaseOperatingCost {
  id: string
  organizationId: string
  quotationId: string
  kind: OperatingCostKind
  description: string
  amount: number
  status: OperatingCostStatus
  warrantyFree: boolean
  confirmedAt: string
  createdAt: string
  createdBy: string
}

export interface AppNotice {
  id: string
  organizationId: string
  userId: string
  kind: NoticeKind
  title: string
  detail: string
  status: NoticeStatus
  unread: boolean
  createdAt: string
  href?: string
}

export interface TeamPresence {
  userId: string
  name: string
  /** True when currently clocked_in */
  clockedIn: boolean
  /** Assigned site while on shift (may be empty) */
  siteName?: string | null
  /** 最後地點（足跡或工地名稱）；無則前端顯示「尚未紀錄」 */
  lastLocation?: string | null
  lastLocationAt?: string | null
  clockInAt?: string | null
  clockOutAt?: string | null
}

export type LocationCheckinSource =
  | 'manual'
  | 'line_location'
  | 'line_site'
  | 'web_gps'
  | 'attendance_site'

export interface LocationCheckin {
  id: string
  organizationId: string
  userId: string
  recordedAt: string
  source: LocationCheckinSource
  siteId?: string | null
  siteName?: string | null
  label?: string | null
  address?: string | null
  latitude?: number | null
  longitude?: number | null
  note?: string | null
  attendanceId?: string | null
}

export type AttendanceTimelineKind = 'clock_in' | 'location' | 'clock_out'

export interface AttendanceTimelineEvent {
  id: string
  kind: AttendanceTimelineKind
  at: string
  title: string
  placeLabel?: string | null
  address?: string | null
  note?: string | null
  latitude?: number | null
  longitude?: number | null
}

export type PhotoType =
  | 'before'
  | 'during'
  | 'after'
  | 'acceptance'
  | 'unclassified'

export interface PhotoUpload {
  id: string
  organizationId: string
  uploadedBy: string
  uploaderName?: string
  siteId?: string | null
  siteName?: string | null
  photoType?: PhotoType | null
  storagePath: string
  contentType?: string | null
  byteSize?: number | null
  source: string
  status: PhotoUploadStatus
  previewUrl?: string | null
  createdAt: string
}

export interface ConstructionReport {
  id: string
  organizationId: string
  siteId: string
  siteName?: string
  authorId: string
  authorName?: string
  body: string
  photoUploadId?: string | null
  photoPreviewUrl?: string | null
  createdAt: string
}

export type DefectSeverity = 'normal' | 'safety'
export type DefectStatus = 'open' | 'fixed' | 'reinspected' | 'closed'

export interface SiteDefect {
  id: string
  organizationId: string
  siteId: string
  reportedBy: string
  reporterName?: string
  title: string
  detail: string
  severity: DefectSeverity
  status: DefectStatus
  fixedAt?: string | null
  fixedNote?: string | null
  reinspectedAt?: string | null
  reinspectNote?: string | null
  closedAt?: string | null
  createdAt: string
}

export type DailyLogStatus = 'draft' | 'published'

export interface DailyLogSummary {
  reportCount: number
  photoCount: number
  defectCount: number
  attendanceCount: number
}

export interface DailyLog {
  id: string
  organizationId: string
  siteId: string
  logDate: string
  status: DailyLogStatus
  body: string
  summary: DailyLogSummary
  currentVersion: number
  publishedAt?: string | null
  updatedAt: string
  createdAt: string
}

export interface DailyLogVersion {
  id: string
  dailyLogId: string
  version: number
  body: string
  summary: DailyLogSummary
  createdAt: string
  createdBy: string
}
