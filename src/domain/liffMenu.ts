import { hasFeature, type FeatureKey } from './featureAccess'
import type { WorkIconName } from '@/components/WorkIcon'

type MenuItem = {path:string; label:string; icon:WorkIconName; feature?:FeatureKey}
const menu: readonly MenuItem[] = [
  {path:'/liff/photos',label:'上傳照片',icon:'image',feature:'photos'},
  {path:'/liff/attendance',label:'出勤打卡',icon:'clock',feature:'attendance'},
  {path:'/liff/location',label:'紀錄地點',icon:'pin',feature:'attendance'},
  {path:'/liff/expense',label:'記帳',icon:'cash',feature:'expenses'},
  {path:'/liff/todos',label:'待辦事項',icon:'checklist',feature:'todos'},
  {path:'/',label:'進入網站',icon:'home'},
]

export function liffMenuItems(user: Parameters<typeof hasFeature>[0]): MenuItem[] {
  return user ? menu.filter(item=>!item.feature || hasFeature(user,item.feature)) : []
}
