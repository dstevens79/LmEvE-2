#!/usr/bin/env bash
set -Eeuo pipefail
umask 022
here=$(cd -- "$(dirname -- "$0")" && pwd)
base=$(cd "$here/../.." && pwd)
source "$here/menu.sh"
action=${1:-}
title="Installation"
status="Choose where the database runs"
system_info
show_modes(){
  banner
  printf '\n%s  1)%s  Web + SQL here\n%s  2)%s  Web here, SQL on another machine\n%s  3)%s  SQL only on this machine\n\n' \
    "$cyan" "$reset" "$cyan" "$reset" "$cyan" "$reset"
}
# Copy only SQL setup files. The second connection has a real terminal for
# SSH, sudo and the database menu. Neither password travels in arguments.
provision_remote(){
  local host=$1 login=$2 web=$3 remote
  local -a ssh_cmd=(ssh)
  if (( EUID==0 )) && [[ -n ${SUDO_USER:-} && $SUDO_USER != root ]]; then
    ssh_cmd=(runuser -u "$SUDO_USER" -- ssh)
  fi
  local target="$login@$host"
  command -v ssh >/dev/null || die "Install openssh-client to provision over SSH."
  remote=$(tar -C "$base" -czf - scripts/installer/{setup,menu,db}.sh scripts/catalog.py server/schema/lmeve-schema.sql |
    "${ssh_cmd[@]}" "$target" 'set -e; d=$(mktemp -d /tmp/lmeve-sql.XXXXXXXX); tar -xzf - -C "$d"; echo "$d"')
  [[ $remote =~ ^/tmp/lmeve-sql\.[a-zA-Z0-9]{8}$ ]] || die "Unexpected remote staging path."
  "${ssh_cmd[@]}" -t "$target" "cd '$remote' || exit 1; trap 'rm -rf -- $remote' EXIT; sudo env LMEVE_CHAIN=1 LMEVE_WEB_IP=$web bash scripts/installer/setup.sh db"
}
if [[ $action == --status ]]; then
  show_modes
  bash "$here/setup.sh" db --status
  bash "$here/setup.sh" web --status
  exit
fi
[[ -t 0 && -t 1 ]] || die "Interactive terminal required."
unset LMEVE_CHAIN LMEVE_WEB_IP LMEVE_SQL_HOST
while :; do
  show_modes
  read -r -p '1-3 select   Q quit > ' choice || exit 0
  case $choice in
    q|Q) exit 0;;
    1)
      export LMEVE_SQL_HOST=localhost
      if [[ $action == --preview ]]; then
        bash "$here/setup.sh" db --preview
      else
        LMEVE_CHAIN=1 bash "$here/setup.sh" db
      fi
      break;;
    2)
      read -r -p 'SQL server IPv4 address > ' addr || exit 1
      if ! ip_ok "$addr" || [[ $addr == 127.* ]]; then status="Enter the address of the remote SQL machine."; continue; fi
      export LMEVE_SQL_HOST="$addr"
      read -r -p '1 existing SQL (default)   2 configure SQL over SSH   Q quit > ' mode || exit 1
      case $mode in
        1|'') ;;
        2)
          read -r -p "SSH username on $addr > " login || exit 1
          [[ $login =~ ^[a-zA-Z_][a-zA-Z0-9_.-]{0,63}$ ]] || die "Invalid SSH username."
          read -r -p 'IPv4 address of this web host as seen by SQL > ' web || exit 1
          ip_ok "$web" && [[ $web != 127.* && $web != "$addr" ]] || die "Check the web host address."
          if [[ $action == --preview ]]; then
            echo "Preview: SQL setup on $login@$addr for $web. No SSH connection."
            read -r -p 'Enter to preview the web settings > ' _ || exit 0
          else
            (( EUID==0 )) || die "Run with sudo for remote provisioning."
            read -r -p "Type SSH to open the database menu on $login@$addr > " answer || exit 1
            [[ $answer == SSH ]] || exit 0
            provision_remote "$addr" "$login" "$web"
          fi;;
        q|Q) exit 0;;
        *) status="Choose existing SQL or SSH provisioning."; continue;;
      esac
      break;;
    3) exec bash "$here/setup.sh" db "$@";;
    *) status="Choose 1, 2 or 3.";;
  esac
done
exec bash "$here/setup.sh" web "$@"
