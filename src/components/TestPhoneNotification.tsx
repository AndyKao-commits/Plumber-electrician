import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { activePushRegistration, phoneNotificationSupport } from '@/lib/phoneNotifications'
import { runOnlineOperation } from '@/lib/onlineOperation'
export function TestPhoneNotification() {
  const lock=useRef(false)
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  async function test() {
    if(lock.current)return
    lock.current=true;setBusy(true);setMessage('')
    try {
      await runOnlineOperation(async check=>{
        const unsupported=phoneNotificationSupport()
        if(unsupported)throw new Error(unsupported)
        const sub=await (await activePushRegistration()).pushManager.getSubscription()
        if(!sub || Notification.permission!=='granted')throw new Error('請先到個人中心啟用本機通知。')
        check()
        if(!supabase)throw new Error('通知服務尚未開放。')
        const {data,error}=await supabase.functions.invoke('web-push-events',{body:{action:'test',endpoint:sub.endpoint}})
        if(error || data?.accepted!==1)throw new Error('測試未送出，請確認通知設定；若剛測試過，請等一分鐘後再試。')
        setMessage('推播服務已接受測試通知，請查看手機通知中心；尚未代表手機已顯示。')
      })
    } catch(error) {setMessage(error instanceof Error?error.message:'測試未完成，請稍後再試。')}
    finally{lock.current=false;setBusy(false)}
  }
  return <div className="stack"><button className="btn btn-steel" style={{minHeight:48}} disabled={busy} onClick={()=>void test()}>{busy?'發送中…':'發送測試通知'}</button><Link to="/profile">手機通知設定</Link>{message?<p role="status">{message}</p>:null}</div>
}
