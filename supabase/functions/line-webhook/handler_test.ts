import { prepareActiveDraft } from './draftLifecycle.ts'
import { webhookHandler, acquireEventLease, refreshPhotoCount, storeLineImage, deletePhotoBatch, completePhotoBatch, submitFieldCash } from './handler.ts'
function equal(a: unknown, b: unknown) { if (a !== b) throw new Error(`expected ${b}, received ${a}`) }
async function signed(body: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('test-secret'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const bytes = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body))
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
}
async function request(body: string, signature?: string) {
  return webhookHandler(new Request('http://localhost/webhook', { method: 'POST', headers: { 'x-line-signature': signature ?? await signed(body) }, body }))
}
Deno.test('HTTP signature and routing regression', async (t) => {
  const keys = ['LINE_CHANNEL_SECRET', 'LINE_CHANNEL_ACCESS_TOKEN', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']
  const old = keys.map(k => Deno.env.get(k))
  Deno.env.set(keys[0], 'test-secret')
  Deno.env.set(keys[1], 'test-token')
  Deno.env.delete(keys[2]); Deno.env.delete(keys[3])
  const originalFetch = globalThis.fetch
  const replies: any[] = []
  globalThis.fetch = async (input, init) => {
    equal(String(input), 'https://api.line.me/v2/bot/message/reply')
    replies.push(JSON.parse(String(init?.body)))
    return new Response('{}', { status: 200 })
  }
  try {
    await t.step('GET health', async () => equal((await webhookHandler(new Request('http://localhost'))).status, 200))
    await t.step('reject invalid signature', async () => equal((await request('{"events":[]}', 'bad')).status, 401))
    await t.step('reject signed malformed JSON', async () => equal((await request('{')).status, 400))
    await t.step('reject unsupported method', async () => equal((await webhookHandler(new Request('http://localhost', { method: 'PUT' }))).status, 405))
    for (const command of ['綁定','綁定帳號','帳號綁定','綁定教學','註冊','啟用工程管理服務','登入','網站','進入網站']) {
      await t.step('visitor command: ' + command, async () => {
        const before = replies.length
        const body = JSON.stringify({ events: [{type:'message',replyToken:'test',source:{type:'user',userId:'test'},message:{type:'text',text:command}}] })
        equal((await request(body)).status, 200)
        equal(replies.length, before+1)
        equal(replies.at(-1).messages[0].type, 'flex')
      })
    }
    await t.step('group does not return personal binding or photo prompts', async () => {
      const before = replies.length
      const body = JSON.stringify({events:['綁定','上傳照片','報價'].map(text=>({type:'message',replyToken:'test',source:{type:'group',userId:'test'},message:{type:'text',text}}))})
      equal((await request(body)).status,200); equal(replies.length,before)
    })
    await t.step('missing source type or user ID is ignored', async () => {
      const before = replies.length
      const body = JSON.stringify({events:[{type:'message',replyToken:'test',source:{userId:'test'},message:{type:'text',text:'綁定'}},{type:'message',replyToken:'test',source:{type:'user'},message:{type:'text',text:'綁定'}}]})
      equal((await request(body)).status,200); equal(replies.length,before)
    })
    await t.step('visitor location keeps customer-service reply', async () => {
      const before = replies.length
      const body = JSON.stringify({events:[{type:'message',replyToken:'test',source:{type:'user',userId:'test'},message:{type:'location',latitude:25,longitude:121}}]})
      equal((await request(body)).status,200); equal(replies.length,before+1)
      equal(replies.at(-1).messages[0].text,'已收到您的訊息，我們確認後會直接透過 LINE 回覆您。')
    })
    await t.step('welcome remains unchanged', async () => {
      await request(JSON.stringify({events:[{type:'follow',replyToken:'test',source:{type:'user',userId:'test'}}]}))
      equal(replies.at(-1).messages[0].text,'歡迎加入。\n可使用下方選單傳送報修、詢價或其他問題，我們確認後會直接透過 LINE 回覆您。')
    })
  } finally {
    globalThis.fetch=originalFetch
    keys.forEach((k,i)=>old[i]===undefined?Deno.env.delete(k):Deno.env.set(k,old[i]!))
  }
})

Deno.test('lease acquired immediately', async () => {
  let calls = 0
  equal(await acquireEventLease(async () => { calls++; return true }, 3, 0), true)
  equal(calls, 1)
})
Deno.test('lease retries briefly during concurrent request', async () => {
  let calls = 0
  equal(await acquireEventLease(async () => ++calls === 3, 4, 0), true)
  equal(calls, 3)
})
Deno.test('busy lease fails closed after bounded retries', async () => {
  let calls = 0
  equal(await acquireEventLease(async () => { calls++; return false }, 3, 0), false)
  equal(calls, 3)
})
Deno.test('lease database error is not treated as success', async () => {
  let rejected = false
  try { await acquireEventLease(async () => { throw new Error('database unavailable') }, 3, 0) } catch { rejected = true }
  equal(rejected, true)
})

Deno.test('photo summary uses scoped database count instead of stale draft count', async () => {
  const filters: string[] = []
  const query = { select: () => query, eq: (key: string, value: string) => { filters.push(key+':'+value); return query }, in: () => Promise.resolve({count:3,error:null}) }
  const draft = {organization_id:'org',profile_id:'staff',draft_payload:{batchId:'batch',photoCount:99}}
  await refreshPhotoCount({from:()=>query} as any,draft as any)
  equal(draft.draft_payload.photoCount,3)
  equal(filters.join(','),'batch_id:batch,organization_id:org,uploaded_by:staff')
})
Deno.test('photo summary without batch is zero', async () => {
  const draft = {draft_payload:{photoCount:99}}
  await refreshPhotoCount({from:()=>{throw new Error('unexpected query')}} as any,draft as any)
  equal(draft.draft_payload.photoCount,0)
})
Deno.test('photo count query failure does not fabricate a count', async () => {
  const query = { select: () => query, eq: () => query, in: () => Promise.resolve({count:null,error:{message:'unavailable'}}) }
  const draft = {draft_payload:{batchId:'batch',photoCount:9}}
  let failed = false
  try { await refreshPhotoCount({from:()=>query} as any,draft as any) } catch { failed = true }
  equal(failed,true); equal(draft.draft_payload.photoCount,9)
})

function photoFixture(opts: {existing?: any; insertError?: boolean; uploadError?: boolean; removeError?: boolean; deleteError?: boolean; prepareError?: boolean; rows?: any[]} = {}) {
  const rows = [...(opts.rows ?? [])]
  const uploaded: string[] = [], removed: string[] = [], queries: any[] = []
  let lookups = 0, inserted = 0
  const client = {
    async rpc(name: string, p: any) {
      if(name==='r2_media_mode')return {data:'legacy',error:null}
      if (name==='prepare_line_draft_media_delete') {
        if(opts.prepareError) return {data:null,error:{message:'prepare failed'}}
        return {data:rows.filter(r=>r.organization_id===p.p_org&&r.uploaded_by===p.p_user&&r.batch_id===p.p_batch&&r.status==='pending'&&!r.formal).map(r=>({id:r.id,storage_path:r.storage_path,object_exists:!r.missing})),error:null}
      }
      if (name==='confirm_line_draft_media_delete') {
        if(opts.deleteError) return {data:null,error:{message:'confirm failed'}}
        const selected=rows.filter(r=>p.p_ids.includes(r.id)); for(const row of selected) rows.splice(rows.indexOf(row),1)
        return {data:selected.length,error:null}
      }
      throw new Error('unexpected RPC '+name)
    },
    from(table: string) {
      let mode = 'select', filters: any[] = [], head = false, patch: any = {}
      const filtered = () => rows.filter(row => filters.every(([key,value,op]) => op==='in' ? value.includes(row[key]) : row[key]===value))
      const q: any = {
        select(_columns: string, config?: any) { head=!!config?.head; return q },
        eq(key: string,value: any) { filters.push([key,value,'eq']); return q },
        in(key: string,value: any) { filters.push([key,value,'in']); return q },
        async maybeSingle() { lookups++; return {data:opts.existing ?? filtered()[0] ?? null,error:null} },
        async insert(row: any) { inserted++; if(opts.insertError) return {error:{message:'insert failed'}}; rows.push({id:'new-'+inserted,...row}); return {error:null} },
        delete() { mode='delete'; return q },
        update(value: any) { mode='update'; patch=value; return q },
        then(resolve: any,reject: any) {
          queries.push({table,mode,filters})
          let result: any
          if(table==='line_flow_drafts') result={error:null}
          else if(mode==='delete') {
            if(opts.deleteError) result={error:{message:'delete failed'}}
            else { for(const row of filtered()) rows.splice(rows.indexOf(row),1); result={error:null} }
          } else if(mode==='update') {
            for(const row of filtered()) Object.assign(row,patch)
            result={error:null}
          } else result={data:filtered(),count:head?filtered().length:null,error:null}
          return Promise.resolve(result).then(resolve,reject)
        }
      }
      return q
    },
    storage: {from: (_bucket: string)=>({
      async upload(path: string) { uploaded.push(path); return {error:opts.uploadError?{message:'upload failed'}:null} },
      async remove(paths: string[]) { removed.push(...paths); return {error:opts.removeError?{message:'remove failed'}:null} }
    })}
  }
  return {client:client as any,rows,uploaded,removed,queries,stats:()=>({lookups,inserted})}
}
const photoProfile = {id:'staff',organization_id:'org'} as any
const photoMeta = {siteId:'site',photoType:'during',batchId:'batch'}
async function withPhotoDownload(run: ()=>Promise<void>) {
  const original=globalThis.fetch
  globalThis.fetch=async()=>new Response(new Uint8Array([1,2,3]),{headers:{'content-type':'image/jpeg'}})
  try { await run() } finally { globalThis.fetch=original }
}
Deno.test('photo upload writes storage and one pending record',async()=>withPhotoDownload(async()=>{
  const f=photoFixture()
  const result=await storeLineImage(f.client,'test',photoProfile,'msg',photoMeta)
  equal(result.ok,true); equal(f.uploaded.length,1); equal(f.rows.length,1)
  equal(f.rows[0].storage_path,f.uploaded[0]); equal(f.rows[0].status,'pending')
}))
Deno.test('redelivered message in same batch does not upload again',async()=>{
  const f=photoFixture({existing:{storage_path:'existing',batch_id:'batch'}})
  const result=await storeLineImage(f.client,'test',photoProfile,'msg',photoMeta)
  equal(result.ok,true); equal(f.uploaded.length,0); equal(f.stats().inserted,0)
})
Deno.test('redelivery from another batch does not relink photo',async()=>{
  const f=photoFixture({existing:{storage_path:'existing',batch_id:'old'}})
  const result=await storeLineImage(f.client,'test',photoProfile,'msg',photoMeta)
  equal(result.ok,false); equal(f.uploaded.length,0); equal(f.stats().inserted,0)
})
Deno.test('failed metadata insert cleans newly uploaded object',async()=>withPhotoDownload(async()=>{
  const f=photoFixture({insertError:true})
  const result=await storeLineImage(f.client,'test',photoProfile,'msg',photoMeta)
  equal(result.ok,false); equal(f.uploaded.length,1); equal(f.removed[0],f.uploaded[0]); equal(f.rows.length,0)
}))
Deno.test('storage upload failure never inserts metadata',async()=>withPhotoDownload(async()=>{
  const f=photoFixture({uploadError:true})
  const result=await storeLineImage(f.client,'test',photoProfile,'msg',photoMeta)
  equal(result.ok,false); equal(f.stats().inserted,0)
}))
Deno.test('failed compensating storage deletion never reports successful upload',async()=>withPhotoDownload(async()=>{
  const f=photoFixture({insertError:true,removeError:true})
  const result=await storeLineImage(f.client,'test',photoProfile,'msg',photoMeta)
  equal(result.ok,false); equal(f.removed.length,1)
}))
function batchRows() {return [
  {id:'p',batch_id:'batch',organization_id:'org',uploaded_by:'staff',status:'pending',storage_path:'pending.jpg'},
  {id:'l',batch_id:'batch',organization_id:'org',uploaded_by:'staff',status:'linked',storage_path:'linked.jpg'},
  {id:'x',batch_id:'batch',organization_id:'other',uploaded_by:'other',status:'pending',storage_path:'other.jpg'}
]}
Deno.test('cancel deletes only owned pending photo and protects linked photos',async()=>{
  const f=photoFixture({rows:batchRows()})
  const result=await deletePhotoBatch(f.client,'batch','org','staff')
  equal(result.deleted,1); equal(f.removed.join(','),'pending.jpg')
  equal(f.rows.map(r=>r.id).sort().join(','),'l,x')
})
Deno.test('cancel storage failure leaves metadata available for retry',async()=>{
  const f=photoFixture({rows:batchRows(),removeError:true})
  const result=await deletePhotoBatch(f.client,'batch','org','staff')
  equal(result.failed,1); equal(f.rows.length,3)
})
Deno.test('cancel metadata failure is reported instead of success',async()=>{
  const f=photoFixture({rows:batchRows(),deleteError:true})
  const result=await deletePhotoBatch(f.client,'batch','org','staff')
  equal(result.failed,1); equal(f.rows.length,3)
})
Deno.test('complete links only owned pending photos in batch',async()=>{
  const f=photoFixture({rows:batchRows()})
  const draft={id:'draft',organization_id:'org',profile_id:'staff',draft_payload:{batchId:'batch',siteName:'工地',photoType:'during'}} as any
  const result=await completePhotoBatch(f.client,draft)
  equal(f.rows.find(r=>r.id==='p').status,'linked')
  equal(f.rows.find(r=>r.id==='x').status,'pending')
  equal(f.removed.length,0); equal(result[0].altText,'上傳完成')
})

Deno.test('draft cancel never removes formally referenced pending receipt',async()=>{
 const rows=batchRows(); rows.push({id:'f',batch_id:'batch',organization_id:'org',uploaded_by:'staff',status:'pending',storage_path:'formal.jpg',formal:true} as any)
 const f=photoFixture({rows})
 const result=await deletePhotoBatch(f.client,'batch','org','staff')
 equal(result.deleted,1); equal(f.removed.join(','),'pending.jpg'); equal(f.rows.some(r=>r.id==='f'),true)
})
Deno.test('draft cancel fails closed before Storage when prepare fails',async()=>{
 const f=photoFixture({rows:batchRows(),prepareError:true})
 const result=await deletePhotoBatch(f.client,'batch','org','staff')
 equal(Boolean(result.error),true); equal(f.removed.length,0); equal(f.rows.length,3)
})
Deno.test('explicit cancel confirms missing object without deleting again',async()=>{
 const rows=batchRows(); Object.assign(rows[0],{missing:true})
 const f=photoFixture({rows})
 const result=await deletePhotoBatch(f.client,'batch','org','staff')
 equal(result.deleted,1); equal(f.removed.length,0)
})

Deno.test('cash submit sends only the atomic draft RPC and uses persisted result',async()=>{
 const calls:any[]=[]
 const admin={async rpc(name:string,args:any){calls.push({name,args});return {data:{id:'expense-1',kind:'expense',status:'pending_review',amount:100,item:'材料',placeLabel:'工地'},error:null}}} as any
 const result=await submitFieldCash(admin,{id:'staff',organization_id:'org',line_user_id:'Utest'} as any,{id:'draft'} as any)
 equal(calls.length,1); equal(calls[0].name,'submit_line_cash_atomic'); equal(calls[0].args.p_draft_id,'draft'); equal(result[0].altText,'已送出支出（待審核）')
})
Deno.test('cash submission uncertainty does not automatically resend',async()=>{
 let calls=0
 const admin={async rpc(){calls++;return {data:null,error:{code:'network'}}}} as any
 const result=await submitFieldCash(admin,{id:'staff',organization_id:'org',line_user_id:'Utest'} as any,{id:'draft'} as any)
 equal(calls,1); equal(result[0].type,'text'); equal(String(result[0].text).includes('尚未確認'),true)
})

Deno.test('stale LINE photo draft from another team or actor is rejected before any media or draft mutation',async()=>{
 const profile={id:'actor-a',organization_id:'team-a',line_user_id:'line-a'} as Parameters<typeof prepareActiveDraft>[1]
 for(const ownership of [{profile_id:'actor-a',organization_id:'team-b'},{profile_id:'actor-b',organization_id:'team-a'}]){
  const calls:string[]=[]
  const row={...ownership,flow_type:'photo_upload',last_activity_at:new Date().toISOString()}
  const query={select:()=>query,eq:()=>query,in:()=>query,order:()=>query,limit:()=>query,maybeSingle:async()=>({data:row,error:null})}
  const admin={from:(table:string)=>{calls.push(table);return query},rpc:()=>{calls.push('rpc');throw Error('unexpected mutation')}}
  let message=''
  try {await prepareActiveDraft(admin as unknown as Parameters<typeof prepareActiveDraft>[0],profile)} catch(error){message=String(error)}
  equal(message,'Error: draft ownership mismatch')
  equal(calls.join(','),'line_flow_drafts')
 }
})
