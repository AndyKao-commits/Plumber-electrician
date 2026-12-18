import { WorkIcon } from '@/components/WorkIcon'
import { useMemo, useRef, useState, type FormEvent } from 'react'
import {
  BILLING_DOCUMENT_STATUS_LABELS,
  BILLING_MILESTONE_STATUS_LABELS,
  billingRemainingAgainstContract,
  canCreateBillingForQuote,
  canManageBilling,
} from '@/domain/billing'
import type {
  BillingDocument,
  BillingMilestone,
  ChangeOrder,
  Quotation,
} from '@/domain/types'
import { formatTaipei } from '@/lib/time'
import { QuoteFinanceDeleteButton } from '@/components/QuoteFinanceDeleteButton'

type BillingAction = { id: string; action: 'void_document' | 'delete_draft' | 'edit_milestone' | 'cancel_milestone'; title?: string; amount?: number }

type Props = {
  quote: Quotation
  changeOrders: ChangeOrder[]
  milestones: BillingMilestone[]
  documents: BillingDocument[]
  userRole: string
  saving: boolean
  createBillingMilestone: (input: {
    code: string
    title: string
    plannedAmount: number
  }) => Promise<BillingMilestone>
  createBillingDocument: (input: {
    milestoneId: string
    title?: string
  }) => Promise<BillingDocument>
  issueBillingDocument: (documentId: string) => Promise<BillingDocument>
  manageBillingRecord: (input: BillingAction) => Promise<void>
  onError: (message: string) => void
  onSuccess: (message: string) => void
}

export function BillingPanel({
  quote,
  changeOrders,
  milestones,
  documents,
  userRole,
  saving,
  createBillingMilestone,
  createBillingDocument,
  issueBillingDocument,
  manageBillingRecord,
  onError,
  onSuccess,
}: Props) {
  const canManage = canManageBilling(userRole)
  const createGate = canCreateBillingForQuote(quote)
  const rem = useMemo(
    () =>
      billingRemainingAgainstContract({
        quotes: [quote],
        changeOrders,
        billingDocuments: documents,
      }),
    [quote, changeOrders, documents],
  )

  const [code, setCode] = useState('DEPOSIT')
  const [title, setTitle] = useState('訂金')
  const [planned, setPlanned] = useState('')
  const [milestoneId, setMilestoneId] = useState('')

  const [editing, setEditing] = useState<BillingMilestone | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [editAmount, setEditAmount] = useState('')
  const [confirmation, setConfirmation] = useState<{ input: BillingAction; message: string } | null>(null)
  const [processing, setProcessing] = useState(false)
  const actionLock = useRef(false)
  async function submitOnce(action: () => Promise<void>) {
    if (actionLock.current || saving) return
    actionLock.current = true
    setProcessing(true)
    try { await action() }
    finally { actionLock.current = false; setProcessing(false) }
  }
  async function applyAction(input: BillingAction) {
    await submitOnce(async () => {
      try {
        await manageBillingRecord(input)
        setConfirmation(null)
        setEditing(null)
        onSuccess('請款紀錄已更新')
      } catch (err) { onError(err instanceof Error ? err.message : '請款操作失敗') }
    })
  }
  async function onIssueDocument(id: string) {
    await submitOnce(async () => {
      try {
        await issueBillingDocument(id)
        onSuccess('已開立正式請款單（內容已凍結）')
      } catch (err) {
        onError(err instanceof Error ? err.message : '開立失敗')
      }
    })
  }
  const selectableMilestones = milestones.filter(
    (m) =>
      m.status !== 'cancelled' &&
      !documents.some((d) => d.milestoneId === m.id && d.status !== 'void'),
  )
  const selectedMilestoneId =
    milestoneId && selectableMilestones.some((m) => m.id === milestoneId)
      ? milestoneId
      : (selectableMilestones[0]?.id ?? '')

  async function onCreateMilestone(e: FormEvent) {
    e.preventDefault()
    await submitOnce(async () => {
      try {
        await createBillingMilestone({
          code,
          title,
          plannedAmount: Number(planned) || 0,
        })
        setPlanned('')
        onSuccess('已建立請款節點（尚未開立正式請款單）')
      } catch (err) {
        onError(err instanceof Error ? err.message : '建立節點失敗')
      }
    })
  }

  async function onCreateDoc() {
    if (!selectedMilestoneId) {
      onError('請先建立請款節點')
      return
    }
    await submitOnce(async () => {
      try {
        await createBillingDocument({ milestoneId: selectedMilestoneId })
        onSuccess('已建立請款單草稿')
      } catch (err) {
        onError(err instanceof Error ? err.message : '建立請款單失敗')
      }
    })
  }

  return (
    <section className="panel stack workspace-billing">
      <h2 className="workspace-section-title">請款管理</h2>
      {quote.workflowStatus === 'accepted' ? (
        <div className="workspace-finance-metrics">
          <div><small><WorkIcon name="document" />有效合約</small><strong>NT$ {rem.contract.toLocaleString()}</strong></div>
          <div><small><WorkIcon name="check" />已開立請款</small><strong>NT$ {rem.billed.toLocaleString()}</strong></div>
          <div><small><WorkIcon name="clock" />尚未請款</small><strong>NT$ {rem.remaining.toLocaleString()}</strong></div>
        </div>
      ) : (
        <p className="muted" style={{ margin: 0 }}>
          報價尚未「客戶已接受」，無法建立請款節點。
        </p>
      )}

      <div className="stack">
        <strong>請款節點（{milestones.length} 項）</strong>
        {milestones.length === 0 ? (
          <div className="empty">尚無請款節點</div>
        ) : (
          milestones.map((m) => (
            <div key={m.id} className={`site-link stack workspace-billing-milestone refined-billing-node is-${m.status}`}>
              <div className="row between">
                <div className="refined-billing-title"><span className="refined-billing-dot"><WorkIcon name={m.status==='billed'?'check':m.status==='cancelled'?'close':'clock'} /></span><div><strong>{m.title}</strong><p className="muted">{m.code} · NT$ {m.plannedAmount.toLocaleString()}</p></div></div>
                <span className={`badge ${m.status === 'billed' ? 'ok' : m.status === 'cancelled' ? 'cancel' : 'pending'}`}>{BILLING_MILESTONE_STATUS_LABELS[m.status]}</span>
              </div>
              {canManage && m.status === 'planned' && !documents.some(d => d.milestoneId === m.id && d.status !== 'void') ? (
                <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <button type="button" className="btn btn-ghost" disabled={saving || processing} onClick={() => { setEditing(m); setEditTitle(m.title); setEditAmount(String(m.plannedAmount)) }}>編輯</button>
                  <button type="button" className="btn btn-ghost" disabled={saving || processing} onClick={() => setConfirmation({input:{id:m.id, action:'cancel_milestone'},message:'確認取消此請款節點？歷史文件將保留。'})}>取消節點</button>
                </div>
              ) : null}
              <QuoteFinanceDeleteButton kind="milestone" recordId={m.id} disabled={saving || processing} />
              {editing?.id === m.id && <form className="stack" onSubmit={e => { e.preventDefault(); if (!editTitle.trim() || !editAmount.trim() || !Number.isFinite(Number(editAmount)) || Number(editAmount)<0) { onError('請輸入正確名稱及金額'); return }; void applyAction({id:m.id,action:'edit_milestone',title:editTitle,amount:Number(editAmount)}) }}>
                <label>節點名稱<input value={editTitle} onChange={e=>setEditTitle(e.target.value)} required /></label>
                <label>計畫金額<input type="number" min="0" step="0.01" value={editAmount} onChange={e=>setEditAmount(e.target.value)} required /></label>
                <button className="btn btn-steel" disabled={saving || processing}>儲存</button>
                <button type="button" className="btn btn-ghost" onClick={()=>setEditing(null)}>返回</button>
              </form>}
            </div>
          ))
        )}
      </div>

      {canManage && createGate.ok ? (
        <>
          <details className="workspace-billing-create"><summary>＋ 新增請款節點</summary><form className="stack" onSubmit={(e) => void onCreateMilestone(e)}>

            <div className="grid-2">
              <div className="field">
                <label>代碼</label>
                <input
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="DEPOSIT"
                  required
                />
              </div>
              <div className="field">
                <label>名稱</label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="訂金"
                  required
                />
              </div>
            </div>
            <div className="field">
              <label>計畫金額</label>
              <input
                type="number"
                min="0"
                value={planned}
                onChange={(e) => setPlanned(e.target.value)}
                required
              />
            </div>
            <button className="btn btn-ghost" type="submit" disabled={saving || processing}>
              建立節點
            </button>
          </form></details>

          <div className="stack">
            <strong>開立請款單草稿</strong>
            {selectableMilestones.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>
                無可開立的節點（請先新增，或節點已有正式請款）
              </p>
            ) : (
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <select
                  value={selectedMilestoneId}
                  onChange={(e) => setMilestoneId(e.target.value)}
                >
                  {selectableMilestones.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.code} · {m.title} · NT$
                      {m.plannedAmount.toLocaleString()}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn-steel"
                  disabled={saving || processing}
                  onClick={() => void onCreateDoc()}
                >
                  建立草稿
                </button>
              </div>
            )}
          </div>
        </>
      ) : createGate.ok && !canManage ? (
        <p className="muted">請款管理需老闆／管理員權限</p>
      ) : null}

      <div className="stack">
        <strong>請款單據</strong>
        {documents.length === 0 ? (
          <div className="empty">尚無請款單</div>
        ) : (
          documents.map((d) => {
            const ms = milestones.find((m) => m.id === d.milestoneId)
            return (
              <div key={d.id} className="site-link stack">
                <div className="row between" style={{ gap: 8 }}>
                  <div>
                    <strong>
                      {d.documentNumber} · {d.title}
                    </strong>
                    <p className="muted" style={{ margin: 0 }}>
                      節點 {ms?.code || '—'} ·{' '}
                      {BILLING_DOCUMENT_STATUS_LABELS[d.status]} · NT${' '}
                      {d.amountAfterTax.toLocaleString()}
                      {d.issuedAt
                        ? ` · 開立 ${formatTaipei(d.issuedAt, 'MM/dd HH:mm')}`
                        : ''}
                    </p>
                  </div>
                  {canManage && d.status === 'draft' ? (
                    <button
                      type="button"
                      className="btn btn-steel"
                      disabled={saving || processing}
                      onClick={() => void onIssueDocument(d.id)}
                    >
                      開立正式請款
                    </button>
                  ) : null}
                </div>
                {canManage && d.status === 'issued' && <button type="button" className="btn btn-ghost" disabled={saving || processing} onClick={() => setConfirmation({input:{id:d.id,action:'void_document'},message:'確認作廢正式請款？原始編號及紀錄保留，已有收款或預收抵充關聯時不得作廢。'})}>作廢請款</button>}
                <QuoteFinanceDeleteButton kind="document" recordId={d.id} disabled={saving || processing} />
              </div>
            )
          })
        )}
      </div>
      {confirmation && <div className="panel stack" role="alertdialog" aria-label="確認請款操作">
        <strong>{confirmation.message}</strong>
        <button type="button" className="btn btn-steel" disabled={saving || processing} onClick={()=>void applyAction(confirmation.input)}>確認操作</button>
        <button type="button" className="btn btn-ghost" disabled={processing} onClick={()=>setConfirmation(null)}>返回</button>
      </div>}
    </section>
  )
}
