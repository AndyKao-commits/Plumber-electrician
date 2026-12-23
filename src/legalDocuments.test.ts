import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read=(name:string)=>readFileSync(new URL('../public/'+name,import.meta.url),'utf8')

describe('public legal candidate documents',()=>{
  it.each(['privacy.html','terms.html'])('%s is a labelled draft and never claims acceptance',name=>{
    const html=read(name)
    expect(html).toContain('對外開放前草案（v0.1）')
    expect(html).toContain('尚待')
    expect(html).not.toMatch(/已生效|視為同意|已完成法律審查/)
  })
  it('privacy draft describes sensitive data, processors and unresolved retention',()=>{
    const html=read('privacy.html')
    for(const text of ['GPS','薪資','LINE','Supabase','Cloudflare R2','Vercel','保存期限','匯出','刪除'])expect(html).toContain(text)
  })
  it('terms draft preserves the fixed platform rules and unresolved exit process',()=>{
    const html=read('terms.html')
    for(const text of ['封閉註冊','一個帳號最多擁有一個團隊','團隊老闆、管理員及師傅','連線使用','不得跨團隊','團隊解散'])expect(html).toContain(text)
  })
})
