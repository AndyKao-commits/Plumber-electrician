import { assertEquals } from 'jsr:@std/assert@1'
import { noticePushContent } from './index.ts'

Deno.test('self-created todo shows a creation confirmation and its actual title', () => {
  assertEquals(noticePushContent({ kind: 'todo', title: '明天購買水電材料', detail: '由 高澤濬 指派', href: '/todos' }, true), {
    title: '待辦已建立', body: '明天購買水電材料', url: '/todos',
  })
})

Deno.test('assigned todo names the task and its assigner', () => {
  assertEquals(noticePushContent({ kind: 'todo', title: '確認錦州街施工進度', detail: '由 高澤濬 指派', href: '/todos' }, false), {
    title: '你有新的待辦', body: '確認錦州街施工進度\n高澤濬指派給你', url: '/todos',
  })
})

Deno.test('ordinary notice uses its exact title, detail, and safe destination', () => {
  assertEquals(noticePushContent({ kind: 'notice', title: '支出申請已核准', detail: '材料支出 NT$3,000 已核准', href: 'https://evil.test' }, false), {
    title: '支出申請已核准', body: '材料支出 NT$3,000 已核准', url: '/notifications',
  })
})
