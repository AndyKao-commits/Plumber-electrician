# R2 media transport rollout

This change adds actual private cloud transport for web photos, receipts, and LINE
photos. It does not migrate the remaining source objects or enable new writes.

Keep these flags unset until the corresponding delete/cleanup flows are verified:

- Supabase Edge secret `R2_MEDIA_WRITE_ENABLED`: web upload endpoint.
- Vercel build environment `VITE_R2_MEDIA_WRITE_ENABLED`: web upload routing.
- Supabase Edge secret `R2_LINE_WRITE_ENABLED`: LINE image routing.

They are intentionally disabled by default. Do not enable independently on a
live team: current legacy deletion and quota handling are not a complete R2
cutover. Existing Storage objects remain readable using the original provider.
New namespace readers select R2 only and never fall back on authorization failure.
Existing verified legacy copies are not active aliases yet.

Required before enabling:
- Authenticated deletion intent for both web and LINE, including site purge.
- Provider absence verification before releasing ledger quota.
- Cleanup/reconciliation of uncertain metadata commits and legacy copies.
- End-to-end authenticated cross-team and authorization verification.
- Stop legacy writes before enforcing the 2,000,000,000-byte hard team quota.
- Validate existing source bytes and activate migrated aliases; only remove source
  objects after verified successful reads and deletion path support.

No automatic retries or fallback writes. Failed/uncertain uploads retain their
ledger reservations; server-side manual reconciliation is required.

## Verified deletion (new R2 namespace)
The browser and LINE now route prepared new R2 keys to a private deletion
coordinator. It locks the existing business intent, changes the ledger to
`delete_pending`, performs DELETE and HEAD 404, then releases capacity.
Construction-photo, site purge, finance purge and LINE draft confirmation
continue to use the original business RPCs. Direct deletion of attached
evidence, unregistered uploads, or uncertain writes is not authorized.
Legacy source/copy reconciliation and activation are still required before
enabling the global write switches. Do not activate legacy aliases until
alias-specific delete and read routing is supported.
