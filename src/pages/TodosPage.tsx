import { hasFeature } from '@/domain/featureAccess'
import { workspaceRouteAllowed } from '@/domain/workspaceRouteAccess'
import { useWorkAction } from '@/hooks/useWorkAction'
import { WorkIcon } from '@/components/WorkIcon'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { selectOpenSites } from '@/domain/siteStatus'
import { useNotices, noticeKeys } from '@/hooks/useNotices'
import { useSites } from '@/hooks/useSites'
import { useUser, userKeys } from '@/hooks/useUser'
import { isFormalMode } from '@/lib/dataMode'
import { toUserMessage } from '@/lib/errors'
import { localDb } from '@/lib/localDb'
import { isBrowserOnline } from '@/lib/connectivity'
import { supabaseRepos } from '@/lib/supabaseRepos'
import { ensureLiffReady } from '@/lib/liffApp'

export function TodosPage({ variant = 'full' }: { variant?: 'full'|'liff' }) {
  const liff = variant==='liff'
  const { user } = useUser()
  const { notices: allNotices, isLoading: noticesLoading, error: noticesError, refetch: reloadNotices, complete, deleteNotice, isDeleting } = useNotices(user?.id)
  const notices=allNotices.filter(n=>n.organizationId===user?.organizationId&&n.userId===user?.id)
  const todos=notices.filter(n=>n.kind==='todo'&&n.status==='open')
  const action=useWorkAction()
  const deleting = useRef(false)
  const [deleteFeedback, setDeleteFeedback] = useState<{ text: string; error: boolean } | null>(null)

  async function removeTodo(id: string, title: string) {
    if (deleting.current || action.running || !window.confirm(`永久刪除待辦「${title}」？不會刪除關聯工地或其他業務資料。`)) return
    deleting.current = true
    setDeleteFeedback(null)
    try {
      await deleteNotice(id)
      setDeleteFeedback({ text: '待辦已刪除', error: false })
    } catch (error) {
      setDeleteFeedback({ text: toUserMessage(error, '無法刪除待辦'), error: true })
    } finally {
      deleting.current = false
    }
  }
  const canSites=hasFeature(user,'sites')
  const { sites, isLoading: sitesLoading, error: sitesError } = useSites({enabled:canSites})
  const openSites = useMemo(() => selectOpenSites(canSites?sites.filter(s=>s.organizationId===user?.organizationId):[]), [sites,canSites,user?.organizationId])
  const queryClient = useQueryClient()
  const formal = isFormalMode()
  const [title, setTitle] = useState('')
  const [detail, setDetail] = useState('')
  const [siteId, setSiteId] = useState('')
  const [assigneeId, setAssigneeId] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [todoFilter,setTodoFilter] = useState<'all'|'open'|'done'|'cancelled'>(liff?'all':'open')
  const completed = notices.filter(n=>n.kind==='todo' && n.status==='done')
  const cancelled = notices.filter(n=>n.kind==='todo' && n.status==='cancelled')
  const ready=!noticesLoading&&!noticesError
  const displayed = todoFilter==='all' ? [...todos,...completed,...cancelled] : todoFilter==='open' ? todos : todoFilter==='done' ? completed : cancelled
  useEffect(() => {
    if (window.location.pathname !== '/liff/todos') return
    let active = true
    void ensureLiffReady('hub').then(() => {
      if (!active) return
      const task = new URLSearchParams(window.location.search).get('task')?.trim() ?? ''
      if (task.length >= 2 && task.length <= 200) {
        setTitle(current => current || task)
        setShowForm(true)
      }
    })
    return () => { active = false }
  }, [])


  const membersQuery = useQuery({
    queryKey: [...userKeys.directory(), 'todo-assignees', user?.organizationId],
    enabled: Boolean(user),
    queryFn: async () => {
      if (!user) return []
      if (formal) return supabaseRepos.listActiveOrgMembers(user)
      return localDb.getUsers().filter((u) => u.accountStatus !== 'disabled')
    },
  })

  const createTodo = useMutation({
    networkMode: 'always',
    mutationFn: async () => {
      const href = siteId ? `/sites/${siteId}` : '/todos'
      const detailText =
        detail ||
        (siteId
          ? `工地：${sites.find((s) => s.id === siteId)?.name || ''}`
          : '')
      const assignee =
        assigneeId ||
        user?.id ||
        ''
      if (!user) throw new Error('尚未登入')
      if (!hasFeature(user,'todos')) throw new Error('無權新增待辦')
      if (siteId && (!canSites || sitesLoading || sitesError || !openSites.some(site=>site.id===siteId))) throw new Error('請重新選擇關聯工地')
      if (assignee !== user.id && (membersQuery.isLoading || membersQuery.error || !teammates.some(t=>t.id===assignee))) throw new Error('無法確認指派對象')
      if (!isBrowserOnline()) throw new Error('目前網路未連線，請重新連線後再新增待辦')
      if (!formal) {
        return localDb.createAssignedTodo(
          { id: user.id, name: user.name },
          {
            title,
            detail: detailText,
            assigneeUserId: assignee,
            href,
          },
        )
      }
      await supabaseRepos.createAssignedTodo(user, {
        title,
        detail: detailText,
        href,
        assigneeUserId: assignee,
      })
      return { queued: false as const }
    },
    onSuccess: () => {
      if (!user) return
      void queryClient.invalidateQueries({ queryKey: noticeKeys.list(user.id) })
      setTitle('')
      setDetail('')
      setSiteId('')
      setAssigneeId('')
      setShowForm(false)
    },
  })

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    await action.run(async()=>{await createTodo.mutateAsync();return '待辦已新增'})
  }

  const teammates = useMemo(() => {
    const rows = (membersQuery.data ?? []).filter(m=>m.organizationId===user?.organizationId && m.accountStatus!=='disabled')
    // De-dupe by id; keep self even if somehow missing.
    const byId = new Map(rows.map((u) => [u.id, u]))
    if (user && !byId.has(user.id)) byId.set(user.id, user)
    return [...byId.values()].sort((a, b) =>
      a.name.localeCompare(b.name, 'zh-Hant'),
    )
  }, [membersQuery.data, user])

  return (
    <div className="stack fade-up workspace-detail mock-workspace mock-todos">
      <section className="panel stack">
        <div className="mock-page-title">
          {!liff && <h1><WorkIcon name="checklist" /> 待辦中心</h1>}
          <button type="button" className="btn btn-steel" onClick={()=>setShowForm(v=>!v)}><WorkIcon name={showForm?'close':'plus'} /> {showForm?'取消':liff?'新增':'新增／指派'}</button>
        </div>
        <div className="mock-tabs" role="group" aria-label="待辦狀態">{([...(liff?[{id:'all' as const,label:`全部 (${ready?todos.length+completed.length+cancelled.length:'—'})`}]:[]),{id:'open',label:`進行中 (${ready?todos.length:'—'})`},{id:'done',label:`已完成 (${ready?completed.length:'—'})`},{id:'cancelled',label:`已取消 (${ready?cancelled.length:'—'})`}] as const).map(t=><button key={t.id} type="button" aria-pressed={todoFilter===t.id} onClick={()=>setTodoFilter(t.id)}>{t.label}</button>)}</div>
      </section>

      <section className="panel mock-todo-list">
        {action.message && <p role="status" className="operation-feedback is-success">{action.message}</p>}
        {action.error && <p role="alert" className="operation-feedback is-error">{action.error}</p>}
        {deleteFeedback ? <p role={deleteFeedback.error ? 'alert' : 'status'} className={deleteFeedback.error ? 'error' : 'muted'}>{deleteFeedback.text}</p> : null}
        {noticesLoading ? <p role="status" className="empty">讀取待辦中…</p> : noticesError ? <div className="stack"><p role="alert" className="operation-feedback is-error">待辦讀取失敗，請重新讀取。</p><button type="button" className="btn btn-ghost" onClick={()=>void reloadNotices()}>重新讀取</button></div> : displayed.length === 0 ? (
          <div className="panel empty">目前沒有待辦</div>
        ) : (
          displayed.map((todo) => (
            <div key={todo.id} className="mock-todo-row"><span className="mock-row-icon"><WorkIcon name="checklist" /></span><div className="mock-todo-text">
              <strong className={todo.status==='done'?'liff-todo-done':undefined}>{todo.title}</strong>{liff && <span className={`badge ${todo.status==='done'?'ok':'steel'}`}>{todo.status==='done'?'已完成':todo.status==='cancelled'?'已取消':'進行中'}</span>}<small><WorkIcon name="calendar" /> {new Date(todo.createdAt).toLocaleDateString("zh-TW",{timeZone:"Asia/Taipei"})}</small>
              <p className="muted" style={{ margin: 0 }}>
                {todo.detail}
              </p>
              </div><div className="mock-todo-actions">
                {todo.status === "open" &&
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={action.running||isDeleting} onClick={()=>void action.run(async()=>{await complete(todo.id);return '待辦已完成'})}
                >
                  <WorkIcon name="check" /> 完成
                </button>}
                <button type="button" className="btn btn-ghost" disabled={isDeleting||action.running} onClick={() => void removeTodo(todo.id, todo.title)}>
                  <WorkIcon name="trash" /> 刪除
                </button>
                {todo.href && workspaceRouteAllowed(user,todo.href) ? (
                  <Link className="btn btn-ghost" to={todo.href}>
                    <WorkIcon name="right" /> 前往處理
                  </Link>
                ) : null}
              </div>
            </div>
          ))
        )}
      </section>
      {showForm ? (
        <section className="panel stack mock-form"><strong>新增待辦</strong>
          <form className="stack" onSubmit={(e) => void onSubmit(e)}>
            <div className="field">
              <label htmlFor="todo-title">標題</label>
              <input
                id="todo-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                placeholder="例如：補拍水電完工照"
              />
            </div>
            <div className="field">
              <label htmlFor="todo-detail">說明</label>
              <textarea
                id="todo-detail"
                rows={3}
                value={detail}
                onChange={(e) => setDetail(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="todo-assignee">指派給</label>
              <select
                id="todo-assignee"
                disabled={membersQuery.isLoading || Boolean(membersQuery.error) || action.running}
                value={assigneeId || user?.id || ''}
                onChange={(e) => setAssigneeId(e.target.value)}
              >
                {teammates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                    {t.id === user?.id ? '（自己）' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="todo-site">關聯工地（選填）</label>
              <select
                id="todo-site"
                disabled={!canSites || sitesLoading || Boolean(sitesError) || action.running}
                value={siteId}
                onChange={(e) => setSiteId(e.target.value)}
              >
                <option value="">不指定</option>
                {openSites.map((site) => (
                  <option key={site.id} value={site.id}>
                    {site.name}
                  </option>
                ))}
              </select>
            </div>
            {createTodo.error ? (
              <p style={{ color: 'var(--danger)', margin: 0 }}>
                {toUserMessage(createTodo.error)}
              </p>
            ) : null}
            <div className="grid-2"><button type="button" className="btn btn-ghost" onClick={()=>setShowForm(false)}>取消</button><button
              className="btn btn-primary"
              type="submit"
              disabled={createTodo.isPending || action.running || isDeleting || !title.trim()}
            >
              <WorkIcon name="plus" /> {createTodo.isPending ? '新增中…' : '新增'}
            </button></div>
          </form>
        </section>
      ) : null}

    </div>
  )
}
