import { describe, expect, it } from 'vitest'
import { readFileSync, mkdtempSync, writeFileSync, rmSync, mkdirSync, copyFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import type { QuoteExportSnapshot } from '@/domain/types'
import {
  buildQuoteCsv,
  buildQuoteTextPdf,
  buildQuotePrintHtml,
  quotePdfFilename,
} from './quoteExport'

const baseSnap: QuoteExportSnapshot = {
  quoteNumber: 'Q-20261111-ABCD',
  versionNo: 2,
  quoteDate: '2026-11-11',
  title: '廚房配管工程',
  customerName: '王小明',
  siteAddress: '台北市信義區',
  taxMode: 'exclusive',
  taxRate: 0.05,
  items: [
    {
      lineNo: 1,
      kind: 'material',
      description: 'PPR 管材',
      qty: 10,
      unit: '米',
      unitPrice: 100,
      amount: 1000,
    },
    {
      lineNo: 2,
      kind: 'labor',
      description: '工資',
      qty: 1,
      unit: '式',
      unitPrice: 5000,
      amount: 5000,
    },
  ],
  subtotal: 6000,
  discount: 0,
  taxAmount: 300,
  total: 6300,
  paymentTerms: '完工後 7 日',
  validUntil: '2026-12-31',
  notes: '含保固一年',
}

describe('quote PDF／CSV 版面', () => {
  it('檔名格式為 案件_報價單_v版本_日期.pdf', () => {
    expect(quotePdfFilename(baseSnap)).toBe(
      '廚房配管工程_報價單_v2_20261111.pdf',
    )
  })

  it('HTML 含正式報價單結構與繁中標籤', () => {
    const html = buildQuotePrintHtml(baseSnap, {
      companyName: '工程管家',
      contactPhone: '0912-345-678',
      constructionNotes: '需停水施工',
      generatedAtLabel: '2026/11/11 01:00',
    })
    expect(html).toContain('工程報價單')
    expect(html).toContain('報價單編號')
    expect(html).toContain('Q-20261111-ABCD')
    expect(html).toContain('v2')
    expect(html).toContain('王小明')
    expect(html).toContain('PPR 管材')
    expect(html).toContain('報價總金額')
    expect(html).toContain('NT$ 6,300')
    expect(html).toContain('付款方式')
    expect(html).toContain('施工備註')
    expect(html).toContain('版本產生時間')
    expect(html).not.toContain('undefined')
    expect(html).not.toContain('null')
  })

  it('顯示實際公司名稱並跳脫 HTML', () => {
    const html = buildQuotePrintHtml(baseSnap, { companyName: '甲&乙水電' })
    expect(html).toContain('甲&amp;乙水電')
  })

  it('無細項時顯示提示文字', () => {
    const html = buildQuotePrintHtml({ ...baseSnap, items: [] })
    expect(html).toContain('尚未建立報價細項')
  })

  it('多筆細項仍為單一表格（可分頁列印）', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({
      lineNo: i + 1,
      kind: 'other' as const,
      description: `項目 ${i + 1}`,
      qty: 1,
      unit: '式',
      unitPrice: 100,
      amount: 100,
    }))
    const html = buildQuotePrintHtml({ ...baseSnap, items: many })
    expect(html.match(/<tr>/g)?.length).toBeGreaterThan(40)
    expect(html).toContain('@page { size: A4 portrait')
    expect(html).toContain('page-break-inside: avoid')
  })

  it('CSV 含 BOM 與中文欄位', () => {
    const csv = buildQuoteCsv(baseSnap)
    expect(csv.startsWith('\uFEFF')).toBe(true)
    expect(csv).toContain('報價總金額')
    expect(csv).toContain('廚房配管工程')
  })
})

describe('actual searchable quote PDF', () => {
  const font = () => readFileSync('public/fonts/NotoSansTC.ttf').toString('base64')
  function verify(snapshot: QuoteExportSnapshot, multiple: boolean) {
    expect(snapshot.items.reduce((sum, item) => sum + item.amount, 0)).toBe(snapshot.subtotal)
    const dir = mkdtempSync(join(tmpdir(), 'quote-pdf-'))
    const artifactRoot = process.env.QUOTE_PDF_ARTIFACT_DIR
    const label = multiple ? 'multi-page' : snapshot.taxMode
    try {
      const pdf = buildQuoteTextPdf(snapshot, font(), { companyName: '測試水電工程', generatedAtLabel: '2026/12/06 12:00' })
      const file = join(dir, 'quote.pdf')
      writeFileSync(file, Buffer.from(pdf.output('arraybuffer')))
      execFileSync('pdftoppm', ['-scale-to', '1000', '-png', file, join(dir, 'render')])
      const extracted = execFileSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8' })
      writeFileSync(join(dir, 'extracted.txt'), extracted)
      const fonts = execFileSync('pdffonts', [file], { encoding: 'utf8' })
      writeFileSync(join(dir, 'fonts.txt'), fonts)
      // pdffonts columns are emb, sub, uni. Subset naming is not required for Unicode extraction.
      expect(fonts).toMatch(/NotoSansTC[^\n]*\byes\s+(?:yes|no)\s+yes\b/i)
      const normalized = extracted.replace(/\s+/g, '')
      for (const value of ['測試水電工程', '工程報價單', '廚房配管工程', '王小明', '含保固一年', '報價總金額', 'NT$' + snapshot.total.toLocaleString('zh-TW'), 'NT$' + snapshot.taxAmount.toLocaleString('zh-TW')]) {
        expect(normalized).toContain(value.replace(/\s+/g, ''))
      }
      expect(pdf.getNumberOfPages() > 1).toBe(multiple)
      if (multiple) {
        expect(normalized.match(/工程項目/g)?.length).toBeGreaterThan(1)
        expect(normalized).toContain('最後一筆施工明細')
      }
      const bounds = execFileSync('pdftotext', ['-bbox', file, '-'], { encoding: 'utf8' })
      writeFileSync(join(dir, 'bounds.html'), bounds)
      const words = [...bounds.matchAll(/<word xMin="([^"]+)" yMin="([^"]+)" xMax="([^"]+)" yMax="([^"]+)"/g)]
      expect(words.length).toBeGreaterThan(20)
      for (const word of words) {
        expect(Number(word[1])).toBeGreaterThanOrEqual(30)
        expect(Number(word[3])).toBeLessThanOrEqual(565)
        expect(Number(word[2])).toBeGreaterThanOrEqual(20)
        expect(Number(word[4])).toBeLessThanOrEqual(835)
      }

    } finally {
      if (artifactRoot) {
        const output = join(artifactRoot, label)
        mkdirSync(output, { recursive: true })
        for (const name of readdirSync(dir)) copyFileSync(join(dir, name), join(output, name))
      }
      rmSync(dir, { recursive: true, force: true })
    }
  }
  it('extracts traditional Chinese and exclusive tax from actual single-page PDF', () => verify(baseSnap, false))
  it('extracts inclusive tax and zero-tax amounts without recomputing snapshot', () => {
    verify({ ...baseSnap, taxMode: 'inclusive', subtotal: 6000, taxAmount: 286, total: 6000 }, false)
    verify({ ...baseSnap, taxMode: 'zero', taxAmount: 0, total: 6000 }, false)
  })
  it('preserves long descriptions and repeated headers across pages', () => verify({
    ...baseSnap,
    subtotal: 45000,
    taxAmount: 2250,
    total: 47250,
    items: Array.from({ length: 45 }, (_, i) => ({ ...baseSnap.items[0], lineNo: i + 1, description: i === 44 ? '最後一筆施工明細' : '冷熱水管配置與電路施工'.repeat(8) })),
  }, true))
})
