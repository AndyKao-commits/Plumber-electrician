import { supabase } from './supabase'
import { isCanonicalWorkspaceCandidate,isPreviewReadOnly } from './supabaseConfig'
import { runOnlineOperation } from './onlineOperation'
import { downloadBlob } from './pdfHtml'

export const teamRecordDatasets = ['audit_logs', 'org_role_groups', 'org_spend_settings', 'organizations', 'profiles', 'site_defects', 'site_members', 'sites', 'construction_reports', 'daily_log_versions', 'daily_logs', 'photo_uploads', 'temporary_locations', 'attendance', 'attendance_corrections', 'location_checkins', 'advance_applications', 'case_operating_costs', 'cash_receipt_reports', 'customer_advances', 'customer_credit_notes', 'customer_payments', 'customer_refunds', 'employee_advances', 'expense_categories', 'expense_reports', 'payment_allocations', 'receipt_payment_links', 'quotation_items', 'quotation_versions', 'quotations', 'billing_document_items', 'billing_documents', 'billing_milestones', 'change_order_items', 'change_orders', 'employee_pay_settings', 'salary_entries', 'salary_entry_corrections', 'salary_payments', 'salary_statements', 'notices', 'org_announcement_dismissals', 'org_announcements', 'r2_media_objects'] as const
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function object(value:unknown):value is Record<string,unknown> {
  return typeof value==='object'&&value!==null&&!Array.isArray(value)
}
export function validateTeamRecordsExport(raw:unknown,organizationId:string):string {
  const fail=()=>new Error('匯出資料不完整或團隊不符，未下載檔案')
  if(typeof raw!=='string'||new TextEncoder().encode(raw).length>8000000)throw fail()
  let parsed:unknown
  try{parsed=JSON.parse(raw)}catch{throw fail()}
  if(!object(parsed)||parsed.format!=='eg-team-records-v1'||parsed.organization_id!==organizationId||
    parsed.attachments_included!==false||typeof parsed.exported_at!=='string'||!Number.isFinite(Date.parse(parsed.exported_at))||
    !object(parsed.records)||!object(parsed.counts))throw fail()
  if(Object.keys(parsed.records).length!==teamRecordDatasets.length||Object.keys(parsed.counts).length!==teamRecordDatasets.length)throw fail()
  for(const key of teamRecordDatasets){
    const rows=parsed.records[key]
    if(!Array.isArray(rows)||rows.length>10000||parsed.counts[key]!==rows.length||
      rows.some(row=>!object(row)||row[key==='organizations'?'id':'organization_id']!==organizationId))throw fail()
    if(key==='organizations'&&rows.length!==1)throw fail()
  }
  return raw // preserve original SQL numeric values, not JS-rounded JSON numbers
}
export async function downloadTeamRecords(organizationId:string):Promise<void>{
  if(!supabase||isPreviewReadOnly()||!isCanonicalWorkspaceCandidate()||!uuid.test(organizationId))
    throw new Error('團隊資料匯出尚未開放')
  await runOnlineOperation(async check=>{
    const {data,error}=await supabase!.rpc('candidate_export_team_records',{p_organization:organizationId})
    check()
    if(error?.code==='54000')throw new Error('資料超過單次安全匯出上限，請聯絡平台協助完整匯出。')
    if(error)throw new Error('無法取得團隊資料，請確認團隊及權限。')
    const raw=validateTeamRecordsExport(data,organizationId)
    check()
    downloadBlob(new Blob([raw],{type:'application/json;charset=utf-8'}),`engineering-team-${organizationId}-${new Date().toISOString().slice(0,10)}.json`)
  })
}
