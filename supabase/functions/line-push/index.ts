// DEC-007: retain the legacy endpoint for compatibility, without push or outbox mutation.
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

export function handleDisabledPush(req: Request): Response {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }
  return new Response(JSON.stringify({
    ok: true,
    sent: 0,
    failed: 0,
    skipped: 0,
    mode: 'reply_only',
    reason: 'proactive_push_disabled',
  }), {
    status: 200,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

if (import.meta.main) Deno.serve(handleDisabledPush)
