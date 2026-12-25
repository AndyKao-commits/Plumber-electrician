import type { OrgSpendSettings } from '@/domain/orgSpendSettings'
import type { AdvanceApplication, AppUser, AttendanceRecord, BillingDocument, BillingDocumentItem, BillingMilestone, ChangeOrder, ChangeOrderItem, CustomerAdvance, CustomerCreditNote, CustomerPayment, CustomerRefund, ExpenseReport, EmployeeAdvance, EmployeePaySetting, SalaryEntry, SalaryEntryCategory, SalaryEntryStatus, CashReceiptReport, PaymentAllocation, Quotation, QuotationItem, QuotationVersion, QuoteExportFormat, SiteProject } from '@/domain/types'

// Cross-module calls use the original composed receiver, with a narrow typed contract.
export interface RepositoryContext {
  addBillingDocumentItem(actor: AppUser, input: {
      billingDocumentId: string
      description: string
      qty: number
      unit?: string
      unitPrice: number
    }): Promise<BillingDocumentItem>
  createSalaryEntry(actor: AppUser, input: {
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
      assertConnected?: () => void
    }): Promise<SalaryEntry>
  exportQuotationVersion(actor: AppUser, quoteId: string, format?: QuoteExportFormat): Promise<{ quote: Quotation; version: QuotationVersion }>
  getChangeOrder(changeOrderId: string): Promise<ChangeOrder>
  getCurrentUser(): Promise<AppUser | null>
  getEmployeePaySetting(actor: AppUser, userId: string): Promise<EmployeePaySetting | null>
  getOpenAttendance(userId: string, assertConnected?: () => void): Promise<AttendanceRecord | null>
  getOrgSpendSettings(actor: AppUser): Promise<OrgSpendSettings>
  getQuotation(quoteId: string): Promise<Quotation>
  getSite(id: string, actor?: AppUser): Promise<SiteProject | null>
  listAdvanceApplications(filters: {
    advanceId?: string
    billingDocumentId?: string
    quotationId?: string
  }): Promise<AdvanceApplication[]>
  listAllowedSiteIds(userId: string): Promise<string[]>
  listAttendanceForMonth(actor: AppUser, input: { userId: string; year: number; month: number }): Promise<AttendanceRecord[]>
  listBillingDocumentItems(documentId: string): Promise<BillingDocumentItem[]>
  listBillingDocuments(quotationId?: string): Promise<BillingDocument[]>
  listBillingMilestones(quotationId: string): Promise<BillingMilestone[]>
  listCashReceipts(actor: AppUser): Promise<CashReceiptReport[]>
  listChangeOrderItems(changeOrderId: string): Promise<ChangeOrderItem[]>
  listChangeOrders(quotationId?: string): Promise<ChangeOrder[]>
  listCustomerAdvances(quotationId: string): Promise<CustomerAdvance[]>
  listCustomerCreditNotes(quotationId: string): Promise<CustomerCreditNote[]>
  listCustomerPayments(quotationId: string): Promise<CustomerPayment[]>
  listCustomerRefunds(quotationId: string): Promise<CustomerRefund[]>
  listEmployeeAdvances(actor: AppUser): Promise<EmployeeAdvance[]>
  listExpenseReports(actor: AppUser): Promise<ExpenseReport[]>
  listPaymentAllocations(filters: {
    paymentId?: string
    billingDocumentId?: string
    quotationId?: string
  }): Promise<PaymentAllocation[]>
  listQuotationItems(quotationId: string): Promise<QuotationItem[]>
  listQuotations(): Promise<Quotation[]>
  listSalaryEntries(actor: AppUser, input: { year: number; month: number; userId?: string }): Promise<SalaryEntry[]>
  listSites(actor?: AppUser): Promise<SiteProject[]>
  orgHasSiteAssignments(organizationId: string): Promise<boolean>
  syncLineRichMenu(): Promise<{ message: string; richMenuId: string }>
}
