import { handleSemanticText } from './handler.ts'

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
  assert(photo?.[0]?.type === 'flex' && JSON.stringify(photo).includes('/liff/photos'), 'photo form missing')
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
