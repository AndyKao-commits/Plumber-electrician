export type SitePurgePreview = {
  site_id: string
  site_name: string
  limited_scope?: true
  fk_paths: Array<{ path: string; depth: number; count: number }>
  known_attachment_inventory: {
    known_distinct_paths: number
    eligible_paths: number
    shared_or_conflicting: number
    manual_review_paths: number
    catalog_missing: number
  }
  attendance_salary_inventory: { shared_attendance: number }
  shared_or_unresolved_salary_statements: number
  cross_site_finance_links: number
  exact_site_href_notices: number
  known_site_line_drafts: number
  salary_statements_referencing_site_entries: number
  inventory_only: true
  storage_verified: false
}
export type SitePurgeCleanup = {
  site_id: string
  site_name: string
  requested_at: string
  pending_count: number
}

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}
function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
export function parseSitePurgePreview(value: unknown, id: string): SitePurgePreview {
  if (!object(value) || value.site_id !== id || typeof value.site_name !== 'string' || !value.site_name
    || value.inventory_only !== true || value.storage_verified !== false
    || !Array.isArray(value.fk_paths) || value.fk_paths.some(row => !object(row)
      || typeof row.path !== 'string' || !count(row.depth) || !count(row.count))
    || !object(value.known_attachment_inventory) || !object(value.attendance_salary_inventory)) {
    throw new Error('案件刪除預覽不完整，請重新整理')
  }
  const media = value.known_attachment_inventory
  const attendance = value.attendance_salary_inventory
  if (![media.known_distinct_paths, media.eligible_paths, media.shared_or_conflicting,
    media.manual_review_paths, media.catalog_missing, attendance.shared_attendance,
    value.shared_or_unresolved_salary_statements, value.cross_site_finance_links,
    value.exact_site_href_notices, value.known_site_line_drafts, value.salary_statements_referencing_site_entries].every(count)) {
    throw new Error('案件刪除預覽數量不完整，請重新整理')
  }
  // Preserve all server fields, including fingerprints; the server compares
  // the exact snapshot under locks before performing any deletion.
  return value as unknown as SitePurgePreview
}

const labels: Record<string, string> = {
  attendance:'出勤（保留）', attendance_corrections:'出勤更正（保留）', salary_entries:'薪資明細（保留）',
  salary_entry_corrections:'薪資更正（保留）', location_checkins:'施工地點', site_members:'人員指派',
  daily_logs:'施工日誌', daily_log_versions:'日誌版本', construction_reports:'施工回報',
  site_defects:'施工缺失', photo_uploads:'照片紀錄', quotations:'報價', quotation_items:'報價細項',
  quotation_versions:'報價版本', billing_milestones:'請款節點', billing_documents:'請款單',
  billing_document_items:'請款細項', change_orders:'追加減', change_order_items:'追加減細項',
  customer_payments:'付款', payment_allocations:'付款分配', customer_advances:'預收款',
  advance_applications:'預收抵充', customer_refunds:'退款', customer_credit_notes:'折讓',
  case_operating_costs:'工程成本', expense_reports:'支出', cash_receipt_reports:'收款',
  receipt_payment_links:'收款付款關聯', employee_advances:'代墊', purchases:'採購',
  repair_cases:'維修案件', repair_assignments:'維修指派', repair_visits:'維修到訪',
  customer_site_links:'客戶工地關聯', emergency_limit_events:'採購額度紀錄', temporary_locations:'暫存地點',
  warranties:'保固', warranty_assessments:'保固評估', complaints:'客訴', related_repair_cases:'相關維修案件',
  material_usages:'材料使用', stock_locations:'歷史 ERP 庫位（解除關聯）', stock_balances:'歷史庫存餘量（保留）',
  stock_reservations:'庫存預留', stock_movements:'庫存流水', material_serials:'材料序號',
}
export function sitePurgeImpactLines(preview: SitePurgePreview) {
  const known = preview.fk_paths.filter(row => row.count > 0)
  return known.map(row => {
    const label = row.path.split(' -> ').map(part => labels[part.split('.')[0]] ?? '其他關聯資料').join('／')
    return { key:row.path, label, count:row.count }
  })
}

export function parsePendingSiteCleanups(value: unknown): SitePurgeCleanup[] {
  if (!Array.isArray(value) || value.some(row => !object(row) || typeof row.site_id !== 'string'
    || typeof row.site_name !== 'string' || typeof row.requested_at !== 'string'
    || !count(row.pending_count) || row.pending_count === 0)
    || new Set(value.map(row => row.site_id)).size !== value.length) {
    throw new Error('待清除附件列表不完整，請重新整理')
  }
  return value as SitePurgeCleanup[]
}
