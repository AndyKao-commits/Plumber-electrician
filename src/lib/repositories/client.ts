import { AppError } from '@/lib/errors'
import { supabase } from '@/lib/supabase'

export function sb() {
  if (!supabase) throw new AppError('尚未設定 Supabase，無法使用正式模式')
  return supabase
}
