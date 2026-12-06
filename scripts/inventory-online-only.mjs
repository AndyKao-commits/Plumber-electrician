import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const paths = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(p => /^(src\/|supabase\/functions\/|api\/|scripts\/|public\/)/.test(p) && /\.(?:tsx?|jsx?|mjs|cjs)$/.test(p))
const patterns = {
  legacy: /formalOfflineDrafts|claimNextPending|removeSyncedOfflineItems|upsertFormalAttendanceDraft|patchFormalAttendanceDraft|removeFormalAttendanceDraft|updateOfflineQueueItem|enqueueOfflineOp|markAttendanceCorrectionSubmitted/,
  lifecycle: /useEffect\s*\(|visibilitychange|['"](?:online|offline)['"]|resumePausedMutations/,
  transport: /\bfetch\s*\(|\.rpc\s*\(|\.insert\s*\(|\.update\s*\(|\.upsert\s*\(|\.delete\s*\(|\.storage\b|\.auth\b|\.functions\b|supabaseRepos\./,
  retry: /networkMode\s*:|retry\s*:|BackgroundSync|retryDelay/,
  environment: /rhpzvqvkmllbdtkpouwn|SUPABASE_URL/,
}
console.log('Tracked source files scanned: ' + paths.length)
for (const [name, pattern] of Object.entries(patterns)) {
  let hits = 0
  for (const path of paths) {
    const lines = readFileSync(path, 'utf8').split(/\r?\n/)
    const matches = lines.flatMap((line, index) => pattern.test(line) ? [index + 1] : [])
    if (matches.length) {
      hits += matches.length
      console.log(name + ' ' + path + ':' + matches.join(','))
    }
  }
  console.log(name + ' matching lines: ' + hits)
}
console.log('Source inventory only; matching call paths require review.')
