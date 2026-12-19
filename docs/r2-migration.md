# R2 migration gate

This branch is a storage transport foundation only. It does not redirect live uploads or expose any API surface. Existing site-photos and personal-workspace-covers remain on Supabase.

## Production preconditions
- Verify credentials with a synthetic object: write, read contents, verify size, delete, confirm 404; don't log credentials or signed links.
- Keep R2 private. Use server-side identity/authorization; retain the current org/profile/site/feature/receipt restrictions.
- Use durable provider and object-state metadata. Verify exact byte size; enforce the 2,000,000,000-byte per-team limit transactionally, including concurrent reservations and existing objects.
- Adapt the existing photo read, creation, receipt, LINE batch completion/cancellation, construction report, site purge, and finance attachment guards. Current SQL checks storage.objects, and cannot treat a missing Supabase object as proof of an R2 deletion.
- Block direct client mutation of R2 state and authorize short-lived download URLs only after an RLS-filtered query. Preserve old paths and existing reference integrity.
- Copy legacy objects and verify size and checksum before changing each provider pointer. Do not delete source copies until validated and explicitly approved.
- Verify direct web upload, LINE upload, receipt attachments, multi-team isolation, quota races, compensation, purge and cleanup before production cutover.

No live application change is authorized by merging this foundation alone.
