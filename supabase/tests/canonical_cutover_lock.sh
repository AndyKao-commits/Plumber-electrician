#!/usr/bin/env bash
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${PGHOST:-}" == 127.0.0.1 &&
   "${PGPORT:-}" == 5432 && "${PGDATABASE:-}" == postgres &&
   "${PGUSER:-}" == postgres && $# == 1 ]] || exit 1
unset PGSERVICE PGSERVICEFILE PGHOSTADDR DATABASE_URL PGOPTIONS

tmp=$(mktemp -d)
mkfifo "$tmp/commands"
exec 3<>"$tmp/commands"
PGAPPNAME=ci_canonical_cutover_writer psql -X -v ON_ERROR_STOP=1 <"$tmp/commands" >"$tmp/writer" 2>&1 3>&- &
writer=$!
trap 'printf "ROLLBACK;\n\\\\q\n" >&3; wait "$writer" || true; rm -rf "$tmp"' EXIT
printf "BEGIN;\nLOCK TABLE public.line_flow_drafts IN ROW EXCLUSIVE MODE;\n" >&3

ready=false
for _ in $(seq 1 100); do
  if [[ $(psql -XAt -c "SELECT count(*) FROM pg_locks l JOIN pg_stat_activity a USING (pid) WHERE a.application_name='ci_canonical_cutover_writer' AND l.relation='public.line_flow_drafts'::regclass AND l.mode='RowExclusiveLock' AND l.granted") == 1 ]]; then
    ready=true
    break
  fi
  sleep .05
done
[[ "$ready" == true ]] || { cat "$tmp/writer"; exit 1; }

if psql -X -v ON_ERROR_STOP=1 -v VERBOSITY=verbose --single-transaction -f "$1" >"$tmp/cutover" 2>&1; then
  echo 'Canonical migration committed while a LINE writer held its lock'
  exit 1
fi
grep -E '55P03.*line_flow_drafts' "$tmp/cutover" || { cat "$tmp/cutover"; exit 1; }
[[ $(psql -XAt -c "SELECT to_regprocedure('public.candidate_runtime_contract()') IS NULL AND to_regclass('workspace_private.candidate_cutover_membership_archive') IS NULL") == t ]]
