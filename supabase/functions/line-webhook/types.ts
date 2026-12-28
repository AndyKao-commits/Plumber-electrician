import type { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1'

export type Sb = ReturnType<typeof createClient>

export type LineEvent = {
  type?: string
  timestamp?: number
  replyToken?: string
  source?: { type?: string; userId?: string }
  message?: {
    type?: string
    text?: string
    id?: string
    title?: string
    address?: string
    latitude?: number
    longitude?: number
  }
  postback?: { data?: string }
}

export type LineWebhookBody = { events?: LineEvent[] }

export type Profile = {
  id: string
  organization_id: string
  name: string | null
  line_user_id: string | null
  role: string | null
  access_template: string | null
  /** Server-validated candidate scope; never taken from a LINE payload. */
  canonical_line_epoch?: string
}

export type FlowType = 'photo_upload' | 'todos' | 'attendance' | 'purchase' | 'location'

export type FlowStatus =
  | 'idle'
  | 'collecting'
  | 'awaiting_confirmation'
  | 'processing'
  | 'completed'
  | 'cancelled'
  | 'paused'
  | 'expired'

export type DraftRow = {
  id: string
  organization_id: string
  profile_id: string
  line_user_id: string
  flow_type: FlowType
  flow_status: FlowStatus
  current_step: string | null
  draft_payload: Record<string, unknown>
  last_activity_at: string
  paused_at: string | null
  expires_at: string | null
}

export type LineMessage = Record<string, unknown>
