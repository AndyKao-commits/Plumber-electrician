#!/usr/bin/env bash
set -euo pipefail
# This script is intentionally incompatible with remote database connections.
[[ "${GITHUB_ACTIONS:-}" == true && "${PGHOST:-}" == 127.0.0.1 && "${PGDATABASE:-}" == postgres && "${PGPORT:-}" == 5432 ]] || { echo "Only the ephemeral CI database is allowed"; exit 1; }
unset PGSERVICE PGSERVICEFILE PGHOSTADDR DATABASE_URL
cd "$(dirname "$0")/../.."
# Old installation scripts are intentionally absent from the current tree.
# Only the ephemeral CI upgrade test reads the pinned historical SQL.
baseline=0a4bb2267c48339e1182a2e0e579d29a1da1daf4
fixture_dir="$(mktemp -d)"
trap 'rm -rf "$fixture_dir"' EXIT
git cat-file -e "$baseline^{commit}" 2>/dev/null || git fetch --no-tags --depth=1 origin "$baseline"
history=d8b26fd9611deaaffd10ac39f130024345471c3d
git cat-file -e "$history^{commit}" 2>/dev/null || git fetch --no-tags --depth=1 origin "$history"
git archive "$history" supabase/migrations | tar -x -C "$fixture_dir"
git show "$baseline:supabase/schema.sql" > "$fixture_dir/schema.sql"
git show "$baseline:supabase/apply.sql" > "$fixture_dir/apply.sql"
for retired in supabase/schema.sql supabase/apply.sql supabase/seed.sql; do
  [[ ! -e "$retired" ]] || { echo "Retired installer still exists: $retired"; exit 1; }
done
run() { echo "::group::$1"; psql -X -v ON_ERROR_STOP=1 -f "$1"; echo "::endgroup::"; }
# The combined installer contains the core schema and a number of historical patches.
# The legacy installer references quotation_items before its formal-security patch.
# Build core tables, install the helper functions, then run the quotation dependencies.
run "$fixture_dir/schema.sql"
# The combined installer creates a login_id index before its later ALTER patches.
run "$fixture_dir"/supabase/migrations/20261112_login_id_auth.sql
# Extract only the existing helper definitions, not the later trigger loop.
awk '/^create or replace function public.current_user_org_id\(\)/{emit=1} /^create or replace function public.protect_profile_privileged_columns\(\)/{emit=0} emit' "$fixture_dir/apply.sql" > "$fixture_dir/helpers.sql"
run "$fixture_dir/helpers.sql"
run "$fixture_dir"/supabase/migrations/20261111_quotation_items.sql
run "$fixture_dir"/supabase/migrations/20261111_quote_case_export.sql
# The postgres image alone does not run Storage API service migrations.
# Supply the bucket metadata columns used by the application in this CI-only fixture.
psql -X -v ON_ERROR_STOP=1 <<'SQL'
alter table storage.buckets
  add column if not exists public boolean not null default false,
  add column if not exists file_size_limit bigint,
  add column if not exists allowed_mime_types text[];
SQL
# Empty CI-only legacy petty cash tables conflict with the later PET-001 definitions.
# Recreate them using the canonical historical migration rather than inventing columns.
psql -X -v ON_ERROR_STOP=1 <<'SQL'
do $guard$
begin
  if exists(select 1 from public.petty_cash_accounts)
     or exists(select 1 from public.petty_cash_top_up_requests)
     or exists(select 1 from public.petty_cash_disbursements)
     or exists(select 1 from public.petty_cash_ledger_entries) then
    raise exception 'CI petty cash bootstrap must be empty';
  end if;
end $guard$;
drop table public.petty_cash_ledger_entries;
drop table public.petty_cash_disbursements;
drop table public.petty_cash_top_up_requests;
drop table public.petty_cash_accounts;
SQL
run "$fixture_dir"/supabase/migrations/20261111_petty_cash.sql
run "$fixture_dir/apply.sql"
# Explicit ordering for remaining historical dependencies; do not replay old patches blindly.
for name in \
  20261110_attendance_corrections \
  20261110_line_bind_code_fix_random \
  20261110_line_flow_drafts \
  20261110_sync_operations \
  20261111_org_spend_settings \
  20261111_profile_grants_web_gps \
  20261111_role_groups_and_site_delete \
  20261111_site_members_profile \
  20261111_boss_set_member_access_apply \
  20261111_location_checkins \
  20261112_attendance_site_visit \
  20261111_line_flow_phase2 \
  20261112_boss_access_bypass_profile_guard \
  20261112_login_id_auth \
  20261117_boss_delegate_access \
  20261117_salary_payments_daily_wage \
  20261120_owner_equivalent_permissions \
  20261130_employee_advances_optional_site \
  20261130_expense_categories_liff_accounting \
  20261130_expense_category_org_guard \
  20261130_temporary_accounting_locations \
  20261130_fix_temp_location_org_trigger_order \
  20261130_three_roles_temp_location_admin \
  20261201_line_rich_menu_role_routing; do
  run "$fixture_dir/supabase/migrations/$name.sql"
done
# Simulate known PR120 objects before applying V1.1 candidates.
run supabase/tests/v11_upgrade_legacy_fixture.sql
# The deployment candidates must all compile and run in order.
shopt -s nullglob
for file in "$fixture_dir"/supabase/migrations/20261206*.sql "$fixture_dir"/supabase/migrations/20261207*.sql "$fixture_dir"/supabase/migrations/20261208*.sql "$fixture_dir"/supabase/migrations/20261209*.sql; do run "$file"; done

run supabase/tests/v11_upgrade_legacy_verify.sql
