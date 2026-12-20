# R2 migration gate

This branch is a storage transport foundation only. It does not redirect live uploads or expose any API surface. Existing site-photos and personal-workspace-covers remain on Supabase.

## Connection verification (2026-12-20 Taiwan time)
- Production Edge Function verified synthetic write, read contents, HEAD size, short-lived signed GET, DELETE and subsequent HEAD 404. No real photo moved; temporary diagnostic disabled.
- R2 credentials stay only in backend secrets. Prior 403 was resolved after the credential refresh.

## Production preconditions
- Verify credentials with a synthetic object: write, read contents, verify size, delete, confirm 404; don't log credentials or signed links.
- Keep R2 private. Use server-side identity/authorization; retain the current org/profile/site/feature/receipt restrictions.
- Use durable provider and object-state metadata. Verify exact byte size; enforce the 2,000,000,000-byte per-team limit transactionally, including concurrent reservations and existing objects.
- Adapt the existing photo read, creation, receipt, LINE batch completion/cancellation, construction report, site purge, and finance attachment guards. Current SQL checks storage.objects, and cannot treat a missing Supabase object as proof of an R2 deletion.
- Block direct client mutation of R2 state and authorize short-lived download URLs only after an RLS-filtered query. Preserve old paths and existing reference integrity.
- Copy legacy objects and verify size and checksum before changing each provider pointer. Do not delete source copies until validated and explicitly approved.
- Verify direct web upload, LINE upload, receipt attachments, multi-team isolation, quota races, compensation, purge and cleanup before production cutover.

No live application change is authorized by merging this foundation alone.

## Phase 2: quota ledger and internal upload coordinator

- Private ledger counts legacy files, confirmed R2 objects, pending deletions and reserved/in-flight bytes. Exactly 2 GB means 2,000,000,000 bytes. Unknown legacy sizes block new reservations. Per-team database locking prevents concurrent R2 reservations from exceeding the checked capacity.
- The service-only coordinator reserves first, claims once, uses a conditional PUT, verifies HEAD metadata and reads back the exact SHA-256 before marking stored. Uncertain writes remain charged; there is no automatic timeout release or retry. A trusted future cleanup worker must verify no business references and actual object absence before releasing deletion capacity.
- The existing authenticated usage RPC remains scoped to its current team and returns additive metrics. The UI distinguishes reserved bytes and warns at 80%, 90% and 100%.
- No live upload endpoints call this coordinator yet. Legacy direct uploads are not gated by this reservation lock; the combined hard quota cannot be guaranteed until legacy writers are retired or brought under the same gate. No source file deletion, provider pointer change or migration of real files in this phase.
- Next gates: durable provider-aware business references, authenticated web/LINE and receipt routes, authorization of private downloads, reconciliation and safe cleanup (including site/organization purge), concurrent legacy writer cutoff, then verified migration. R2 ledger tombstones must not be removed prematurely.

## Phase 3: real copy verification

- A restricted, temporary operator transfer copies each inventoried source from private Supabase Storage using the server-side credentials, not the browser. Keys use the validated team/actor prefix and original object identity plus SHA-256. It cannot overwrite a different object.
- Each copy requires exact size/type, a destination HEAD, a complete independent R2 GET and hash comparison, and another source read. A source catalog version/timestamp check is required before storing operator-only evidence.
- On 2026-12-20, five existing team objects (469,699 bytes) were copied and independently verified. The temporary endpoint was retired immediately. Personal account covers are outside this transfer. No real path or credentials are committed.
- The evidence table is private and does not affect the logical team quota until the corresponding source is replaced. Copy evidence is not a read authorization; a subsequent cutover must route all existing read/write/delete guards, detect changed or deleted sources, and reconcile provisional copies before retiring the legacy bucket.

## Phase 4: provider-aware business catalog (no active provider change)

- The private catalog preserves existing Supabase metadata snapshots and adds logical R2 presence/verified readiness. All 11 affected business routines are explicitly replaced only if the baseline body fingerprint matches; the original physical Supabase cleanup policy keeps validating its own object identity.
- Unclaimed/writing/delete-pending R2 records cannot be mistaken for a deleted object. Only a unique ready record qualifies for a new finance attachment. R2 photo metadata is tied to the confirmed actor, team, site, purpose, size and type; the reserved namespace cannot be populated by direct browser Storage uploads.
- A migrated copy can retain its original logical path and identity after its source is removed. Copies remain inactive in this phase. An exact retained source counts once; conflicting records fail closed. No operator activation API, provider pointers, actual source deletion or real upload/download endpoint is enabled.
- A caller-scoped locator uses current authenticated membership and existing photo/site/receipt authorization; it returns a ready R2 key only for a registered non-deleting photo. The later Edge Function must sign URLs server-side. No keys or credentials are sent by an unauthenticated RPC.
- Remaining gates: authenticated transport for web and LINE (including actual image size/type validation and receipt registration), reference-checked deletion protocol and cleanup for migrated copies and uncertain writes, cutover of old writers, production read/write/delete tests and source retirement.

The R2 media-read Edge Function uses the caller JWT (no service-role lookup), validates the database locator's path and team/actor key, and signs the exact R2 object for five minutes only after HEAD succeeds. Requests are bounded and missing/unauthorized/legacy objects are omitted without distinguishing them. This endpoint is not yet called by web pages; it does not enable any legacy copy or write cutover.
