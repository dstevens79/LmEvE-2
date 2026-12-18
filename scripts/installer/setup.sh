#!/usr/bin/env bash
set -Eeuo pipefail
umask 022
unset secret confirm sql_password MYSQL_PWD MYSQL_HOST MYSQL_TCP_PORT MYSQL_UNIX_PORT
export LC_ALL=C
here=$(cd -- "$(dirname -- "$0")" && pwd)
base=$(cd "$here/../.." && pwd)
role=${1:-}
case $role in web|db) shift;; *) echo "Usage: bash setup.sh web|db [--preview | --status]" >&2; exit 2;; esac
case ${1:-} in ''|--preview|--status) action=${1:-};; *) echo "Use --preview or --status" >&2; exit 2;; esac
(( $# <= 1 )) || exit 2
source "$here/menu.sh"
source "$here/$role.sh"
system_info
inspect
defaults
if [[ $action == --status ]]; then draw; exit 0; fi
[[ -t 0 && -t 1 ]] || die "Interactive terminal required. Use --status to inspect only."
cleanup(){ :; }
if [[ $role == db ]]; then cleanup(){ drop_importer; }; fi
if [[ $role == web ]]; then work=; scratch=; source "$here/rollback.sh"; fi
trap 'unset secret confirm; cleanup' EXIT
trap 'exit 130' INT TERM HUP
trap 'printf "\nStopped at %s. Check the error above.\n" "${step:-preflight}" >&2' ERR
menu
