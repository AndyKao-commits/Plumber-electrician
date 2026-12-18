import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppUser, Quotation } from '@/domain/types'
import { QuotesPage } from './QuotesPage'
import { QuoteDetailPage } from './QuoteDetailPage'
import { ExpensesPage } from './ExpensesPage'
import { MySalaryPage } from './MySalaryPage'

const fake = vi.hoisted(() => ({
  user: null as AppUser | null,
  quotes: [] as Quotation[],
  quote: undefined as Quotation | undefined,
  listError: null as Error | null,
  billingError: null as Error | null,
  ledgerError: null as Error | null,
  salaryError: null as Error | null,
}))
vi.mock('@/hooks/useUser', () => ({ useUser: () => ({ user: fake.user, isFormalMode: false }), userKeys: { directory: () => ['directory'] } }))
vi.mock('@/hooks/useQuotes', () => ({
  useQuotes: () => ({ quotes: fake.quotes, changeOrders: [], billingDocuments: [], listError: fake.listError, isLoading: false }),
  useQuoteDetail: () => ({ quote: fake.quote, items: [], versions: [], changeOrders: [], billingMilestones: [], billingDocuments: [], payments: [], paymentAllocations: [], advances: [], advanceApplications: [], creditNotes: [], refunds: [], operatingCosts: [], billingError: fake.billingError, isLoading: false }),
}))
vi.mock('@/hooks/useSites', () => ({ useSites: () => ({ sites: [], isLoading: false }) }))
vi.mock('@/hooks/useExpenseCategories', () => ({ useExpenseCategories: () => ({ categories: [], isLoading: false }) }))
vi.mock('@/hooks/useTemporaryLocations', () => ({ useTemporaryLocations: () => ({ temporaryLocations: [], isLoadingTemporaryLocations: false }) }))
vi.mock('@/hooks/useFieldFinance', () => ({ useFieldFinance: () => ({ expenses: [], receipts: [], advances: [], receiptPaymentLinks: [], receiptPaymentReady: true, ledgerError: fake.ledgerError }) }))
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
