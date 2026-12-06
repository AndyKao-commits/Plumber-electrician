import { jsPDF } from 'jspdf'
import type { QuoteExportSnapshot } from '@/domain/types'
import { QUOTE_ITEM_KIND_LABELS } from '@/domain/rules'
import { PRODUCT } from '@/domain/rules'

export type QuotePdfOptions = {
  companyName?: string
  /** Customer contact; never reuse as the company's telephone. */
  contactPhone?: string | null
  companyPhone?: string | null
  constructionNotes?: string | null
  generatedAtLabel?: string
}

function money(n: number): string {
  return `NT$ ${Number(n || 0).toLocaleString('zh-TW')}`
}

function display(v: string | null | undefined, fallback = '—'): string {
  const s = String(v ?? '').trim()
  if (!s || s === 'undefined' || s === 'null') return fallback
  return s
}

export function quotePdfFilename(snapshot: QuoteExportSnapshot): string {
  const title = sanitizeFilename(snapshot.title || '報價案件')
  const date = (snapshot.quoteDate || new Date().toISOString().slice(0, 10)).replace(
    /-/g,
    '',
  )
  return `${title}_報價單_v${snapshot.versionNo}_${date}.pdf`
}

function sanitizeFilename(name: string): string {
  return name.replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, '_').slice(0, 60)
}

/** Professional A4 HTML used for PDF render and print. */
export function buildQuotePrintHtml(
  snapshot: QuoteExportSnapshot,
  options: QuotePdfOptions = {},
): string {
  const company = display(options.companyName, PRODUCT.name)
  const phone = display(options.contactPhone, '')
  const companyPhone = display(options.companyPhone, '')
  const construction = display(options.constructionNotes, '')
  const notes = display(snapshot.notes, '')
  const generated =
    options.generatedAtLabel ||
    new Date().toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })

  const itemRows =
    snapshot.items.length === 0
      ? `<tr><td colspan="7" style="text-align:center;padding:18px;color:#666">尚未建立報價細項</td></tr>`
      : snapshot.items
          .map(
            (i) => `
      <tr>
        <td class="c">${i.lineNo}</td>
        <td>${escapeHtml(QUOTE_ITEM_KIND_LABELS[i.kind] || '工程項目')}</td>
        <td>${escapeHtml(display(i.description))}</td>
        <td class="r">${formatQty(i.qty)}</td>
        <td class="c">${escapeHtml(display(i.unit))}</td>
        <td class="r">${money(i.unitPrice)}</td>
        <td class="r">${money(i.amount)}</td>
      </tr>`,
          )
          .join('')

  return `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(snapshot.quoteNumber)} v${snapshot.versionNo}</title>
<style>
  @page { size: A4 portrait; margin: 14mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 0;
    color: #1c2430;
    font-family: "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif;
    font-size: 12px;
    line-height: 1.45;
    background: #fff;
  }
  .sheet { width: 210mm; max-width: 794px; padding: 18mm 16mm; margin: 0 auto; background: #fff; }
  .brand { font-size: 13px; letter-spacing: 0.08em; color: #4a5568; }
  .doc-title { font-size: 26px; font-weight: 700; margin: 6px 0 2px; color: #0f2744; }
  .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 24px; margin: 14px 0 18px; }
  .meta-grid .k { color: #718096; font-size: 11px; }
  .meta-grid .v { font-weight: 600; }
  .section { margin-top: 16px; }
  .section h2 {
    font-size: 13px; margin: 0 0 8px; padding-bottom: 4px;
    border-bottom: 2px solid #0f2744; color: #0f2744;
  }
  table.items { width: 100%; border-collapse: collapse; table-layout: fixed; }
  table.items th, table.items td {
    border: 1px solid #d8dee8; padding: 7px 6px; vertical-align: top;
    word-break: break-word;
  }
  table.items th {
    background: #edf2f7; font-size: 11px; color: #2d3748; font-weight: 700;
  }
  table.items .c { text-align: center; }
  table.items .r { text-align: right; white-space: nowrap; }
  .totals {
    width: 280px; margin: 14px 0 0 auto; border-collapse: collapse;
  }
  .totals td { padding: 5px 0; }
  .totals .lab { color: #4a5568; }
  .totals .amt { text-align: right; font-variant-numeric: tabular-nums; }
  .totals .grand td {
    border-top: 2px solid #0f2744; padding-top: 8px;
    font-size: 15px; font-weight: 800; color: #0f2744;
  }
  .footer-block { margin-top: 18px; padding-top: 10px; border-top: 1px solid #e2e8f0; }
  .footer-block p { margin: 4px 0; }
  .muted { color: #718096; font-size: 11px; }
  tr { page-break-inside: avoid; break-inside: avoid; }
  @media print {
    .sheet { width: auto; max-width: none; padding: 0; margin: 0; }
    .totals, .footer-block { break-inside: avoid; }
    .section h2 { break-after: avoid; }
    body { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
  }
  thead { display: table-header-group; }
</style>
</head>
<body>
  <div class="sheet" id="quote-sheet">
    <div class="brand">${escapeHtml(company)}</div>
    <div class="doc-title">工程報價單</div>
    <div class="meta-grid">
      <div><div class="k">報價單編號</div><div class="v">${escapeHtml(display(snapshot.quoteNumber))}</div></div>
      <div><div class="k">報價版本</div><div class="v">v${snapshot.versionNo}</div></div>
      <div><div class="k">報價日期</div><div class="v">${escapeHtml(display(snapshot.quoteDate))}</div></div>
      <div><div class="k">有效期限</div><div class="v">${escapeHtml(display(snapshot.validUntil))}</div></div>
    </div>

    <div class="section">
      <h2>客戶與案件資訊</h2>
      <div class="meta-grid">
        <div><div class="k">客戶名稱</div><div class="v">${escapeHtml(display(snapshot.customerName))}</div></div>
        <div><div class="k">聯絡方式</div><div class="v">${escapeHtml(phone || '—')}</div></div>
        <div><div class="k">案件名稱</div><div class="v">${escapeHtml(display(snapshot.title))}</div></div>
        <div><div class="k">工地地址</div><div class="v">${escapeHtml(display(snapshot.siteAddress))}</div></div>
      </div>
    </div>

    <div class="section">
      <h2>報價明細</h2>
      <table class="items">
        <thead>
          <tr>
            <th style="width:8%">項次</th>
            <th style="width:12%">工程項目</th>
            <th style="width:30%">說明</th>
            <th style="width:10%">數量</th>
            <th style="width:10%">單位</th>
            <th style="width:15%">單價</th>
            <th style="width:15%">小計</th>
          </tr>
        </thead>
        <tbody>${itemRows}</tbody>
      </table>
    </div>

    <table class="totals">
      <tr><td class="lab">小計</td><td class="amt">${money(snapshot.subtotal)}</td></tr>
      <tr><td class="lab">折扣</td><td class="amt">${money(snapshot.discount)}</td></tr>
      <tr><td class="lab">稅額</td><td class="amt">${money(snapshot.taxAmount)}</td></tr>
      <tr class="grand"><td>報價總金額</td><td class="amt">${money(snapshot.total)}</td></tr>
    </table>

    <div class="footer-block">
      <p><strong>付款方式</strong>：${escapeHtml(display(snapshot.paymentTerms, '依約定'))}</p>
      ${
        construction
          ? `<p><strong>施工備註</strong>：${escapeHtml(construction)}</p>`
          : ''
      }
      ${notes ? `<p><strong>報價備註</strong>：${escapeHtml(notes)}</p>` : ''}
      <p><strong>聯絡資訊</strong>：${escapeHtml(company)}${companyPhone ? `　${escapeHtml(companyPhone)}` : ''}</p>
      <p class="muted">版本產生時間：${escapeHtml(generated)}</p>
    </div>
  </div>
</body>
</html>`
}

/** Build a text PDF using the existing snapshot, without canvas rasterization. */
export function buildQuoteTextPdf(snapshot: QuoteExportSnapshot, fontBase64: string, options: QuotePdfOptions = {}): jsPDF {
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', putOnlyUsedFonts: true, compress: true })
  pdf.addFileToVFS('NotoSansTC.ttf', fontBase64)
  pdf.addFont('NotoSansTC.ttf', 'NotoSansTC', 'normal')
  pdf.setFont('NotoSansTC', 'normal')
  const left = 14, right = 196, bottom = 280
  let y = 16
  const lineHeight = 5.5
  const company = display(options.companyName, PRODUCT.name)
  const page = () => { pdf.addPage(); y = 16 }
  const ensure = (height: number) => { if (y + height > bottom) page() }
  const wrap = (value: string, width: number): string[] => pdf.splitTextToSize(value, width) as string[]
  const paragraph = (value: string, size = 11) => {
    pdf.setFontSize(size)
    const height = Math.max(lineHeight, size * 0.3528 * 1.35)
    for (const line of wrap(value, right - left)) {
      ensure(height)
      pdf.text(line, left, y + height * 0.78)
      y += height
    }
  }
  pdf.setTextColor(15, 39, 68)
  paragraph(company, 11)
  paragraph('工程報價單', 17)
  y += 5
  pdf.setTextColor(18, 26, 36)
  paragraph('報價單編號：' + display(snapshot.quoteNumber) + '    版本：v' + snapshot.versionNo)
  paragraph('報價日期：' + display(snapshot.quoteDate) + '    有效期限：' + display(snapshot.validUntil))
  paragraph('客戶名稱：' + display(snapshot.customerName))
  paragraph('聯絡方式：' + display(options.contactPhone))
  paragraph('案件名稱：' + display(snapshot.title))
  paragraph('工地地址：' + display(snapshot.siteAddress))
  y += 5
  const widths = [12, 24, 48, 15, 13, 35, 35] // 182 mm, exactly the usable A4 width
  const headers = ['項次', '工程項目', '說明', '數量', '單位', '單價', '小計']
  const row = (lines: string[][], count: number, header = false) => {
    const height = count * lineHeight + 4
    let x = left
    pdf.setDrawColor(176, 187, 200)
    pdf.setFontSize(10)
    for (let c = 0; c < widths.length; c++) {
      if (header) pdf.setFillColor(225, 233, 240)
      pdf.rect(x, y, widths[c], height, header ? 'FD' : 'S')
      for (let l = 0; l < lines[c].length; l++) {
        const numeric = c === 3 || c >= 5
        pdf.text(lines[c][l], numeric ? x + widths[c] - 2 : x + 2, y + 5.5 + l * lineHeight, { align: numeric ? 'right' : 'left' })
      }
      x += widths[c]
    }
    y += height
  }
  const tableHeader = () => { pdf.setFontSize(10); const lines = headers.map((v, i) => wrap(v, widths[i] - 4)); row(lines, Math.max(...lines.map(v => v.length)), true) }
  ensure(18)
  tableHeader()
  for (const item of snapshot.items) {
    pdf.setFontSize(10)
    const values = [String(item.lineNo), QUOTE_ITEM_KIND_LABELS[item.kind] || '工程項目', display(item.description), formatQty(item.qty), display(item.unit), money(item.unitPrice), money(item.amount)]
    const lines = values.map((v, i) => wrap(v, widths[i] - 4))
    const total = Math.max(...lines.map(v => v.length))
    if (total * lineHeight + 4 <= bottom - 25 && y + total * lineHeight + 4 > bottom) { page(); tableHeader() }
    let offset = 0
    while (offset < total) {
      const capacity = Math.floor((bottom - y - 4) / lineHeight)
      if (capacity < 1) { page(); tableHeader(); continue }
      const n = Math.min(capacity, total - offset)
      row(lines.map(v => v.slice(offset, offset + n)), n)
      offset += n
      if (offset < total) { page(); tableHeader() }
    }
  }
  if (!snapshot.items.length) paragraph('尚未建立報價細項')
  ensure(36)
  y += 5
  for (const [label, amount] of [['小計', snapshot.subtotal], ['折扣', snapshot.discount], ['稅額', snapshot.taxAmount], ['報價總金額', snapshot.total]] as const) {
    pdf.setFontSize(label === '報價總金額' ? 14 : 11)
    pdf.text(label, 115, y + 4)
    pdf.text(money(amount), right, y + 4, { align: 'right' })
    y += 7
  }
  y += 5
  paragraph('付款方式：' + display(snapshot.paymentTerms, '依約定'))
  if (options.constructionNotes) paragraph('施工備註：' + options.constructionNotes)
  if (snapshot.notes) paragraph('報價備註：' + snapshot.notes)
  paragraph('聯絡資訊：' + company + (options.companyPhone ? ' ' + options.companyPhone : ''))
  paragraph('版本產生時間：' + (options.generatedAtLabel || new Date().toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })), 9)
  for (let p = 1; p <= pdf.getNumberOfPages(); p++) {
    pdf.setPage(p)
    pdf.setFontSize(10)
    pdf.text(p + ' / ' + pdf.getNumberOfPages(), right, 289, { align: 'right' })
  }
  return pdf
}

let fontPromise: Promise<string> | undefined
function loadQuotePdfFont(): Promise<string> {
  if (!fontPromise) {
    fontPromise = fetch(import.meta.env.BASE_URL + 'fonts/NotoSansTC.ttf')
      .then(async response => {
        if (!response.ok) throw new Error('中文字型載入失敗')
        const bytes = new Uint8Array(await response.arrayBuffer())
        let binary = ''
        for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
        return btoa(binary)
      }).catch(error => { fontPromise = undefined; throw error })
  }
  return fontPromise
}

export async function generateQuotePdfBlob(snapshot: QuoteExportSnapshot, options: QuotePdfOptions = {}): Promise<Blob> {
  const pdf = buildQuoteTextPdf(snapshot, await loadQuotePdfFont(), options)
  return pdf.output('blob')
}

export function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob)
  try {
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.rel = 'noopener'
    document.body.appendChild(a)
    a.click()
    a.remove()
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1500)
  }
}

export function buildQuoteCsv(snapshot: QuoteExportSnapshot): string {
  const lines: string[] = [
    ['報價單編號', '版本', '報價日期', '客戶', '案件', '工地'].join(','),
    [
      csv(snapshot.quoteNumber),
      String(snapshot.versionNo),
      csv(snapshot.quoteDate),
      csv(snapshot.customerName),
      csv(snapshot.title),
      csv(snapshot.siteAddress),
    ].join(','),
    '',
    ['項次', '工程項目', '說明', '數量', '單位', '單價', '小計'].join(','),
  ]
  if (snapshot.items.length === 0) {
    lines.push(['', '', '尚未建立報價細項', '', '', '', ''].join(','))
  } else {
    for (const i of snapshot.items) {
      lines.push(
        [
          i.lineNo,
          csv(QUOTE_ITEM_KIND_LABELS[i.kind] || i.kind),
          csv(i.description),
          i.qty,
          csv(i.unit),
          i.unitPrice,
          i.amount,
        ].join(','),
      )
    }
  }
  lines.push('')
  lines.push(['小計', snapshot.subtotal].join(','))
  lines.push(['折扣', snapshot.discount].join(','))
  lines.push(['稅額', snapshot.taxAmount].join(','))
  lines.push(['報價總金額', snapshot.total].join(','))
  lines.push(['付款方式', csv(snapshot.paymentTerms)].join(','))
  lines.push(['有效期限', csv(snapshot.validUntil || '')].join(','))
  lines.push(['備註', csv(snapshot.notes)].join(','))
  return '\uFEFF' + lines.join('\n')
}

export function downloadTextFile(filename: string, content: string, mime: string) {
  downloadBlob(filename, new Blob([content], { type: mime }))
}

/**
 * Print using a same-document hidden iframe (not a blank popup).
 * Avoids noopener blank windows and popup blockers.
 */
export function printHtmlDocument(html: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const iframe = document.createElement('iframe')
    iframe.setAttribute('title', 'quote-print')
    iframe.style.cssText =
      'position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;pointer-events:none'
    document.body.appendChild(iframe)

    const win = iframe.contentWindow
    const doc = iframe.contentDocument
    if (!win || !doc) {
      iframe.remove()
      reject(new Error('無法建立列印內容，請稍後再試'))
      return
    }

    doc.open()
    doc.write(html)
    doc.close()

    const cleanup = () => {
      setTimeout(() => iframe.remove(), 800)
    }

    const run = () => {
      try {
        win.focus()
        win.print()
        cleanup()
        resolve()
      } catch {
        cleanup()
        reject(new Error('列印失敗，請檢查瀏覽器列印設定'))
      }
    }

    // Wait for layout
    setTimeout(run, 250)
  })
}

/** @deprecated use printHtmlDocument — kept for call-site migration */
export function openPrintWindow(html: string) {
  return printHtmlDocument(html)
}

function formatQty(n: number): string {
  if (Number.isInteger(n)) return String(n)
  return String(Number(n.toFixed(3)))
}

function csv(v: string): string {
  const s = String(v ?? '')
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`
  return s
}

function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}
