import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { bootstrapLiffEntry } from './lib/liffApp'
import './index.css'

const root=createRoot(document.getElementById('root')!)
// A primary LIFF redirect can contain credentials. Initialize the LINE SDK
// before importing App (and thus Supabase) or allowing router/auth redirects.
async function start(){
 root.render(<main className="empty">載入中…</main>)
 if(!await bootstrapLiffEntry()){
  root.render(<main className="panel stack auth-state-panel" role="alert">
   <h1>暫時無法開啟 LINE 工作頁面</h1>
   <p>請關閉此頁，重新從 LINE 工作選單開啟。尚未執行任何業務操作。</p>
  </main>)
  return
 }
 const {default:App}=await import('./App.tsx')
 root.render(<StrictMode><App /></StrictMode>)
}
void start().catch(()=>{
 root.render(<main role="alert" className="panel">系統載入失敗，請重新開啟。</main>)
})
