#!/usr/bin/env bash
# Read-only checks: exercise plan selection, validation, and rendering.
set -Eeuo pipefail
export LC_ALL=C
base=$(cd "$(dirname "$0")/.." && pwd)
cd "$base"
action=--preview
source scripts/installer/menu.sh
function check_plan {
  plan=(); actions=()
  prepare || die "$notice"
  for item in "${actions[@]}"; do declare -F "$item" >/dev/null; done
  [[ "${actions[*]}" == "$1" ]] || die "Unexpected plan: ${actions[*]}"
}
function reject { if prepare; then die "Invalid selection accepted"; fi; }
(
  source scripts/installer/db.sh
  engine='' dbport=3306
  defaults Fresh
  check_plan 'db_packages start_db db_check apply_tables db_login verify_tables'
  values[host]='%'; reject
  values[host]=192.0.2.10; values[database]='x; DROP'; reject
  engine=MySQL; defaults Fresh; reject
  defaults Repair; check_plan 'db_check verify_tables'
  defaults Update; check_plan 'db_check apply_tables verify_tables'
  values[icons]=Yes
  check_plan 'db_check apply_tables verify_tables create_importer db_icons drop_importer'
  edit icons; [[ ${values[icons]} == No ]]
  status=TEST; notice=''
  size(){ cols=126; rows=24; }
  display=$(draw)
  [[ $display == *'12) Install packages'* && $display == *'LLLL'* ]]
  size(){ cols=80; rows=24; }
  display=$(draw)
  [[ $display == *'12) Install packages'* && $display != *'LLLL'* ]]
  sql(){
    if [[ $* == *'SHOW TABLES'* ]]; then
      sed -nE 's/^CREATE TABLE IF NOT EXISTS `?([A-Za-z0-9_]+).*/\1/p' "$schema"
    fi
  }
  verify_tables
  grep -q "tracking_at" "$schema" || die "Member tracking missing"
  for table in esi_sync_jobs corp_sync_batch manufacturing_tasks manufacturing_skills industry_payouts industry_credits industry_pay_policy buyback_contracts pi_deliveries; do
    grep -Eq "^CREATE TABLE IF NOT EXISTS .?$table .?" "$schema" || die "Missing $table"
  done
  echo 'PASS database modes, input checks, widths and catalog plan'
)
(
  source scripts/installer/web.sh
  target=/var/www/lmeve-preview-only
  origin=https://industry.example.org; port=80; vhost=/not-a-site
  defaults Fresh
  check_plan 'build_site web_packages stage_app storage_setup configure_apache activate reload_http schedule_poller web_check'
  LMEVE_SQL_HOST=192.0.2.22
  defaults Fresh
  check_plan 'build_site web_packages stage_app storage_setup configure_apache activate reload_http link_database schedule_poller web_check'
  [[ ${values[sqlhost]} == 192.0.2.22 ]]
  values[sqlhost]='bad;host'; reject
  defaults Fresh; values[login]=root; reject
  defaults Fresh
  values[target]=/; reject
  values[target]=/var/www/html; reject
  values[target]=/var/www/../etc; reject
  defaults Fresh; values[origin]='https://bad/path'; reject
  existing_app(){ return 0; }
  defaults Repair; check_plan 'web_check'
  defaults Update; check_plan 'build_site stage_app storage_setup activate reload_http web_check'
  echo 'PASS web modes and path guards'
  source scripts/installer/rollback.sh
  scratch=$(mktemp -d)
  trap 'rm -rf -- "$scratch"' EXIT
  dest=$scratch/live
  work=$scratch/stage
  mkdir -p "$dest" "$work/site/api/_lib"
  echo original > "$dest/index.html"
  echo incoming > "$work/site/index.html"
  echo php > "$work/site/api/_lib/common.php"
  committed=0; changed=0; switched=0
  activate
  [[ $(cat "$dest/index.html") == incoming ]]
  cleanup
  set -e
  [[ $(cat "$dest/index.html") == original && $(cat "$work/site/index.html") == incoming ]]
  echo 'PASS site switch rollback in disposable directory' 

)
for f in scripts/installer/*.sh scripts/setup-lmeve*.sh; do bash -n "$f"; done
if bash scripts/setup-lmeve-db.sh </dev/null 2>/dev/null; then exit 1; fi
echo 'PASS EOF cannot apply'
