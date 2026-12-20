import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppUser, Quotation, SiteProject, ExpenseReport, CashReceiptReport, EmployeeAdvance } from '@/domain/types'
import { QuotesPage } from './QuotesPage'
import { QuoteDetailPage } from './QuoteDetailPage'
import { ExpensesPage } from './ExpensesPage'
import { MySalaryPage } from './MySalaryPage'

const fake = vi.hoisted(() => ({
  user: null as AppUser | null,
  formal: false,
  sites: [] as SiteProject[],
  expenses: [] as ExpenseReport[],
  receipts: [] as CashReceiptReport[],
  advances: [] as EmployeeAdvance[],
  quotes: [] as Quotation[],
  quote: undefined as Quotation | undefined,
  listError: null as Error | null,
  billingError: null as Error | null,
  ledgerError: null as Error | null,
  salaryError: null as Error | null,
}))
vi.mock('@/hooks/useUser', () => ({ useUser: () => ({ user: fake.user, isFormalMode: fake.formal }), userKeys: { directory: () => ['directory'] } }))
vi.mock('@/hooks/useQuotes', () => ({
  useQuotes: () => ({ quotes: fake.quotes, changeOrders: [], billingDocuments: [], listError: fake.listError, isLoading: false }),
  useQuoteDetail: () => ({ quote: fake.quote, items: [], versions: [], changeOrders: [], billingMilestones: [], billingDocuments: [], payments: [], paymentAllocations: [], advances: [], advanceApplications: [], creditNotes: [], refunds: [], operatingCosts: [], billingError: fake.billingError, isLoading: false }),
}))
vi.mock('@/hooks/useSites', () => ({ useSites: () => ({ sites: fake.sites, isLoading: false }) }))
vi.mock('@/hooks/useExpenseCategories', () => ({ useExpenseCategories: () => ({ categories: [], isLoading: false }) }))
vi.mock('@/hooks/useTemporaryLocations', () => ({ useTemporaryLocations: () => ({ temporaryLocations: [], isLoadingTemporaryLocations: false }) }))
vi.mock('@/hooks/useFieldFinance', () => ({ useFieldFinance: () => ({ expenses: fake.expenses, receipts: fake.receipts, advances: fake.advances, receiptPaymentLinks: [], receiptPaymentReady: true, ledgerError: fake.ledgerError }) }))
vi.mock('@/hooks/useSalary', () => ({ useSalaryPeriod: () => ({ setting: null, entries: [], payments: [], error: fake.salaryError, isLoading: false }) }))
vi.mock('@/hooks/useSalaryStatements', () => ({ useSalaryStatements: () => ({ statements: [], enabled: false, loading: false, error: null }) }))

function render(path: string, node: React.ReactNode, route = path.split('?')[0]) {
  return renderToStaticMarkup(h(QueryClientProvider, { client: new QueryClient() }, h(MemoryRouter, { initialEntries: [path] }, h(Routes, null, h(Route, { path: route, element: node })))))
}
function quotation(org: string): Quotation {
  return {
    id: 'q1', organizationId: org, projectId: 's1', title: org === 'test-org' ? '本團隊案件' : '別團隊私密案件', quoteNumber: 'Q001',
    customerName: '林先生', siteAddress: '台北市', status: 'draft', workflowStatus: 'editing',
    taxMode: 'zero', taxRate: 0, discount: 0, amountBeforeTax: 0, taxAmount: 0, amountAfterTax: 0, currentVersion: 0,
    createdAt: '2026-12-19T00:00:00Z', updatedAt: '2026-12-19T00:00:00Z', createdBy: 'u1',
  }
}
beforeEach(() => {
  fake.user = { id: 'u1', organizationId: 'test-org', name: '高師傅', role: 'boss', accessTemplate: 'owner', createdAt: '2026-01-01T00:00:00Z' }
  fake.formal = false; fake.sites = []; fake.expenses = []; fake.receipts = []; fake.advances = []
  fake.quote = undefined; fake.quotes = []; fake.listError = null; fake.billingError = null; fake.ledgerError = null; fake.salaryError = null
})
describe('報價、收支、薪資頁面的資料狀態', () => {
  it('報價讀取錯誤不冒充空清單', () => {
    fake.listError = new Error('報價讀取失敗')
    const html = render('/quotes', h(QuotesPage))
    expect(html).toContain('報價讀取失敗')
    expect(html).not.toContain('尚無報價案件')
  })
  it('報價清單不顯示其他團隊資料', () => {
    fake.quotes = [quotation('test-org'), quotation('another-org')]
    const html = render('/quotes', h(QuotesPage))
    expect(html).toContain('本團隊案件')
    expect(html).not.toContain('別團隊私密案件')
  })
  it('師傅沒有報價功能時不能由網址直接進入清單或明細', () => {
    fake.user!.role = 'employee'; fake.user!.accessTemplate = 'member'
    expect(render('/quotes', h(QuotesPage))).toContain('目前沒有報價功能權限')
    expect(render('/quotes/q1', h(QuoteDetailPage), '/quotes/:quoteId')).toContain('目前沒有報價功能權限')
  })
  it('報價明細拒絕其他團隊的案件', () => {
    fake.quote = quotation('another-org')
    const html = render('/quotes/q1', h(QuoteDetailPage), '/quotes/:quoteId')
    expect(html).toContain('找不到報價案件或無權存取')
    expect(html).not.toContain('別團隊私密案件')
  })
  it('收支讀取錯誤不顯示零元摘要', () => {
    fake.ledgerError = new Error('收支讀取失敗')
    const html = render('/expenses', h(ExpensesPage))
    expect(html).toContain('收支讀取失敗')
    expect(html).toContain('尚未確認收支資料')
    expect(html).toMatch(/收款<\/span><strong>—<\/strong>/)
  })
  it('薪資讀取錯誤不冒充未設定的薪資', () => {
    fake.salaryError = new Error('薪資讀取失敗')
    const html = render('/my-salary', h(MySalaryPage))
    expect(html).toContain('薪資讀取失敗')
    expect(html).not.toContain('尚未設定')
  })
})

function financeSite(id: string, name: string, organizationId = 'test-org'): SiteProject {
  return { id, name, organizationId, kind: 'formal', status: 'active',
    createdAt: '2025-01-01T00:00:00Z', updatedAt: '2025-01-01T00:00:00Z', version: 1 }
}
function seedSiteFinance() {
  const site = financeSite('s1', '阿德東湖')
  fake.sites = [site, financeSite('s2', '別的工地')]
  const base = { organizationId: 'test-org', siteId: site.id, siteName: site.name,
    amount: 100, reportedBy: 'u1', reportedByName: '高師傅', reportedAt: '2025-01-01T00:00:00Z' }
  fake.expenses = [
    ...Array.from({ length: 10 }, (_, i): ExpenseReport => ({ ...base, id: 'e' + i, item: '本工地支出' + (i + 1), status: 'confirmed' })),
    { ...base, id: 'other', siteId: 's2', siteName: '別的工地', item: '其他工地支出', status: 'confirmed' },
    { ...base, id: 'foreign', organizationId: 'other-org', item: '跨團隊支出', status: 'confirmed' },
    { ...base, id: 'misc', siteId: null, item: '未指定支出', status: 'confirmed' },
    { ...base, id: 'voided', item: '已作廢支出', amount: 9999, status: 'cancelled' },
    { ...base, id: 'coworker', reportedBy: 'u2', item: '同事支出', amount: 50, status: 'confirmed' },
  ]
  fake.receipts = [
    { ...base, id: 'r1', amount: 3000, sourceNote: '本工地收款', receivedOn: '2025-01-02', status: 'confirmed' },
    { ...base, id: 'r2', siteId: 's2', siteName: '別的工地', sourceNote: '其他工地收款', receivedOn: '2025-01-02', status: 'confirmed' },
    { ...base, id: 'r3', organizationId: 'foreign-org', sourceNote: '跨團隊收款', receivedOn: '2025-01-02', status: 'confirmed' },
  ]
  fake.advances = [
    { ...base, employeeId: 'u1', employeeName: '高師傅', id: 'a1', item: '本工地代墊', status: 'open' },
    { ...base, employeeId: 'u1', employeeName: '高師傅', id: 'a2', siteId: 's2', item: '其他工地代墊', status: 'open' },
  ]
  fake.quotes = [
    { ...quotation('test-org'), title: '本工地報價', workflowStatus: 'accepted' },
    { ...quotation('test-org'), id: 'q2', projectId: 's2', title: '其他工地報價', workflowStatus: 'accepted' },
    { ...quotation('foreign-org'), id: 'q3', title: '跨團隊報價', workflowStatus: 'accepted' },
  ]
  return site
}

describe('工地專屬帳務', () => {
  it('顯示完整跨月份明細、累計金額與永久刪除，沒有其他工地選項', () => {
    const site = seedSiteFinance()
    fake.formal = true
    const html = render('/sites/s1', h(ExpensesPage, { siteScope: site }))
    expect(html).toContain('工地累計收支')
    expect(html).toContain('NT$ 3,000')
    expect(html).toContain('NT$ 1,050')
    expect(html).toContain('NT$ 1,950')
    expect(html).toContain('本工地支出10')
    expect(html).toContain('本工地收款')
    expect(html).toContain('本工地代墊')
    expect(html).toContain('本工地報價')
    expect(html).toContain('永久刪除支出')
    expect(html).toContain('永久刪除收款')
    expect(html).toContain('永久刪除代墊')
    expect(html).toContain('匯出 Excel')
    expect(html).toContain('匯出 PDF')
    expect(html).not.toMatch(/其他工地|跨團隊|別的工地|未指定支出|已作廢支出|工地／地點|id="led-site"|id="prog-site"/)
  })
  it('師傅只看自己紀錄，不能永久刪除', () => {
    const site = seedSiteFinance()
    fake.formal = true
    fake.user!.role = 'employee'; fake.user!.accessTemplate = 'member'
    const html = render('/sites/s1', h(ExpensesPage, { siteScope: site }))
    expect(html).toContain('本工地支出10')
    expect(html).not.toContain('同事支出')
    expect(html).not.toContain('永久刪除')
  })
  it('拒絕其他團隊的工地，沒有帳務操作', () => {
    const site = seedSiteFinance()
    const html = render('/sites/s1', h(ExpensesPage, { siteScope: { ...site, organizationId: 'other-org' } }))
    expect(html).toContain('無權存取帳務')
    expect(html).not.toContain('回報支出')
  })
  it('保留結案工地的歷史帳務，但禁止新增', () => {
    const site = seedSiteFinance()
    site.status = 'closed'
    const html = render('/sites/s1', h(ExpensesPage, { siteScope: site }))
    expect(html).toContain('此工地目前不可登記新帳務')
    expect(html).toContain('本工地支出10')
    expect(html).toMatch(/<button type="button" disabled=""><svg[^]*?回報支出<\/button>/)
  })
  it('原本底部收支仍可選工地與暫存地點、顯示本月摘要', () => {
    seedSiteFinance()
    const html = render('/expenses', h(ExpensesPage))
    expect(html).toContain('本月摘要')
    expect(html).toContain('工地／地點')
    expect(html).toContain('其他地點／尚未建立工地')
    expect(html).toContain('全部工地')
    expect(html).toContain('別的工地')
    expect(html).not.toContain('工地累計收支')
  })
})
