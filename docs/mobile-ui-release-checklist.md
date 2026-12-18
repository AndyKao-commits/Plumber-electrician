# 工程管家 — Mobile UI V7 release checklist

## Local verification
- Preserve the existing blue-green theme, approved mobile layouts and navigation.
- Workspace route feature and role guard covers full site, child pages and LINE embedded pages. This is presentation authorization, not a replacement for RLS.
- Session verification errors suspend protected content; successful login resets other query caches.
- Notifications and tasks distinguish fetching/error from an actual empty list, limit displayed entries to current account/team, and report writes.
- Current team is obtained from the profile; formal team membership list is read-only using the existing own-row RLS policy. Never infer active team permissions from membership-role records. An organization name may be unavailable under current organization RLS.
- Local V7 HTML is isolated from formal service by configuration and CSP; the V6 dual-team sample remains interactive. No formal mutation, new migration, merge, or deployment performed.

## Release gates not established by this local review
1. Real iOS Safari / Android Chrome / LINE webview visual and full operational verification (including permission prompts, location, real photo upload, PDF, salary and payment flows).
2. Verify deployed migration ledger and actual authenticated RLS from two separate team accounts. The current membership capacity migration limits one owned and one joined team but does not implement safe context switching. The UI must not enable a production switch by changing a client id, profile fields, or navigation alone. Review all read/write/RPC/storage/LINE operations and role state before introducing switching.
3. A trusted platform-operator authorization boundary and global semantic rule governance. Existing NLP and announcement management checks are organization owner based; they are not a verified platform-only role. Team announcements and platform announcements are not yet distinguished in the backend.
4. Server-side delegated finance/payroll/attendance settlement permission review. Existing legacy owner-equivalent templates retain existing privileges; presentation changes do not establish the requested finer per-team authorization policy.
5. Actual team photo storage quota and enforcement. Demo totals are sample values, not actual usage.
6. Formal release requires reviewing CI results with the exact integration branch, not merely the local suite.

No database migrations were added or run in this stage.
