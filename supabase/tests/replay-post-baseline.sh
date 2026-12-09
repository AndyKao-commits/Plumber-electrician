#!/usr/bin/env bash
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${PGHOST:-}" == 127.0.0.1 && "${PGPORT:-}" == 5432 && "${PGDATABASE:-}" == postgres && "${PGUSER:-}" == postgres ]] || { echo 'Only isolated CI is allowed'; exit 1; }
unset PGSERVICE PGSERVICEFILE PGHOSTADDR DATABASE_URL PGOPTIONS
cd "$(dirname "$0")/../.."
export LC_ALL=C
cutoff=$(node -p "JSON.parse(require('fs').readFileSync('supabase/schema/inventory.json','utf8')).migration.split('_')[0]")
[[ "$cutoff" =~ ^[0-9]{14}$ ]] || { echo 'Invalid baseline migration version'; exit 1; }
shopt -s nullglob
last=$cutoff
count=0
for file in supabase/migrations/*.sql; do
  name=${file##*/}
  version=${name%%_*}
  if [[ "$version" =~ ^[0-9]{8}$ && "$version" < "${cutoff:0:8}" ]]; then continue; fi
  [[ "$version" =~ ^[0-9]{14}$ ]] || { echo "Invalid migration version: $name"; exit 1; }
  [[ "$version" > "$cutoff" ]] || continue
  [[ "$version" > "$last" ]] || { echo "Duplicate or unordered migration version: $name"; exit 1; }
  echo "::group::Post-baseline migration: $name"
  psql -X -v ON_ERROR_STOP=1 -f "$file"
  echo "::endgroup::"
  last=$version
  count=$((count+1))
done
echo "Baseline version $cutoff; applied $count newer migrations in isolated CI."
