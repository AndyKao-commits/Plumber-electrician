import { handleSemanticText, startFlow } from './handler.ts'

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message)
}
const profile = { id: 'staff', organization_id: 'org', line_user_id: 'Ustaff', role: 'worker', access_template: null } as any

function readOnlyRules() {
  const query: any = {
    select() { return query },
    eq() { return query },
    async limit() { return { data: [], error: null } },
  }
  return { from(table: string) {
    assert(table === 'nlp_rules', 'unexpected table ' + table)
    return query
  } } as any
}

Deno.test('semantic LINE writes only offer a confirmation form', async () => {
  const admin = readOnlyRules()
  const clock = await handleSemanticText(admin, profile, '收工')
  assert(clock?.[0]?.type === 'flex', 'clock-out did not offer a form')
  assert(JSON.stringify(clock).includes('/liff/attendance'), 'attendance form missing')
  const expense = await handleSemanticText(admin, profile, '今天買了水管2支800元')
  assert(expense?.[0]?.type === 'flex', 'expense did not offer a form')
  assert(JSON.stringify(expense).includes('amount=800'), 'recognized amount not offered for confirmation')
  const photo = await handleSemanticText(admin, profile, '幫我傳施工照片')
  assert(photo?.[0]?.type === 'flex' && JSON.stringify(photo).includes('a=photo_start'), 'native photo action missing')
  assert(!JSON.stringify(photo).includes('/liff/photos'), 'photo upload must not open LIFF')
})

Deno.test('negated and unknown LINE phrases do not become writes', async () => {
  const admin = readOnlyRules()
  assert(await handleSemanticText(admin, profile, '不要幫我打下班卡') === null, 'negated clock-out routed')
  assert(await handleSemanticText(admin, profile, '不要上傳照片') === null, 'negated photo routed')
  assert(await handleSemanticText(admin, profile, '今天過得怎麼樣') === null, 'unrelated chat routed')
})

Deno.test('multiple semantic actions stay as separate read-only form suggestions', async () => {
  const result = await handleSemanticText(readOnlyRules(), profile, '收工，另外加入待辦：檢查電箱')
  assert(result?.length === 2, 'two actions not represented')
  assert(result.every(message => message.type === 'flex'), 'unexpected LINE response')
  assert(JSON.stringify(result).includes('task='), 'todo prefill missing')
})

Deno.test('photo menu starts a scoped chat draft and lists selectable sites without LIFF', async () => {
  const worker = {...profile, role:'owner'}
  const drafts: any[] = []
  const updates: any[] = []
  const query: any = {
    insert(row: any) { drafts.push(row); return query },
    select() { return query },
    eq() { return query },
    in() { return query },
    order() { return query },
    update(patch: any) { updates.push(patch); return query },
    async single() { return { data: { id: 'draft', ...drafts[0] }, error: null } },
    async maybeSingle() { return { data: null, error: null } },
    then(resolve: any, reject: any) {
      return Promise.resolve({ data: [{id:'site-a',name:'測試工地'}],error:null }).then(resolve,reject)
    },
  }
  const messages = await startFlow({from:()=>query} as any, worker, 'photo_upload')
  assert(drafts.length===1 && drafts[0].organization_id==='org' && drafts[0].profile_id==='staff', 'draft scope missing')
  assert(drafts[0].current_step==='select_site', 'draft should start at site selection')
  assert(updates[0]?.draft_payload?.photoSiteIds?.[0]==='site-a', 'site choices missing')
  assert(JSON.stringify(messages).includes('a=photo_site&id=site-a'), 'site selection postback missing')
  assert(!JSON.stringify(messages).includes('/liff/'), 'unexpected LIFF navigation')
})
