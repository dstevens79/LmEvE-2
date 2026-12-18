# Shell-only UI. Probe on entry and R, never while typing.
cyan='' green='' amber='' dim='' reset='' bold=''
if [[ -t 1 && ${TERM:-dumb} != dumb && ! -v NO_COLOR ]]; then
  cyan=$'\e[96m'; green=$'\e[92m'; amber=$'\e[93m'; dim=$'\e[37m'; reset=$'\e[0m'; bold=$'\e[1m'
fi
die(){ echo "$*" >&2; exit 1; }
declare -a keys plan actions
declare -A names values kinds initial
field(){
  keys+=("$1"); names[$1]=$2; kinds[$1]=$3; values[$1]=$4; initial[$1]=$4
}
task(){ plan+=("$1"); actions+=("$2"); }
port_ok(){ [[ $1 =~ ^[1-9][0-9]{0,4}$ ]] && (( $1 <= 65535 )); }
ip_ok(){
  local a b c d
  [[ $1 =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || return 1
  IFS=. read -r a b c d <<< "$1"
  (( 10#$a>0 && 10#$a<224 && 10#$b<256 && 10#$c<256 && 10#$d<256 ))
}
system_info(){
  machine=$(hostname)
  platform=$(awk -F= '$1=="PRETTY_NAME" {gsub(/"/,"",$2);print $2;exit}' /etc/os-release 2>/dev/null || echo Linux)
  ram=$(awk '/^MemTotal:/{printf "%.1f GiB",$2/1048576}' /proc/meminfo 2>/dev/null || :)
  cpu=$(awk -F': ' '/model name/{print $2; exit}' /proc/cpuinfo 2>/dev/null || :)
}
edit(){
  local k=$1 v=${values[$1]} ans
  case ${kinds[$k]} in
    bool) if [[ $v == Yes ]]; then v=No; else v=Yes; fi;;
    mode) case $v in Fresh) v=Update;; Update) v=Repair;; Repair) v=Fresh;; esac
          defaults "$v"; return;;
    engine) if [[ $v == MySQL ]]; then v=MariaDB; else v=MySQL; fi;;
    locked) notice="Detected on this host. Read only."; return;;
    *)
      read -r -e -p "${names[$k]} [$v] > " ans || exit 1
      [[ -n $ans ]] || return 0
      if [[ ! $ans =~ ^[[:print:]]+$ || ${#ans} -gt 180 ]]; then notice="Invalid text"; return; fi
      if [[ ${kinds[$k]} == port ]] && ! port_ok "$ans"; then notice="Use a port from 1 to 65535"; return; fi
      v=$ans;;
  esac
  values[$k]=$v
}
size(){
  rows=24 cols=80
  if [[ -t 1 ]]; then read -r rows cols < <(stty size 2>/dev/null) || :; fi
  (( cols>0 )) || cols=80
  (( rows>0 )) || rows=24
}
cell(){
  local i=$1 w=$2 key=${keys[$1]} color=$dim mark=' ' text
  local v=${values[$key]} room=$((w-24))
  [[ $v != Yes ]] || color=$green
  if [[ $v != "${initial[$key]}" ]]; then color=$amber; mark='*'; fi
  if (( room<6 )); then printf '%2d) %s %s%s%s' "$((i+1))" "${names[$key]}" "$color" "$v" "$reset"; return; fi
  if (( ${#v}>room )); then v="...${v: -$((room-3))}"; fi
  printf '%s%2d)%s %-19s%s%s%*s%s' "$cyan" "$((i+1))" "$reset" "${names[$key]}" "$mark" "$color" "$room" "$v" "$reset"
}
banner(){
  size
  if [[ -t 1 && ${TERM:-dumb} != dumb && $action != --status ]]; then printf '\033[H\033[2J'; fi
  if (( cols>=94 && rows>=24 )); then
    printf '%s' "$cyan"
    printf '%s\n' ' L     M   M  EEEEE  V   V  EEEEE   2222' ' L     MM MM  E      V   V  E          2' ' L     M M M  EEEE   V   V  EEEE    2222' ' L     M   M  E       V V   E       2' ' LLLL  M   M  EEEEE    V    EEEEE   2222'
    printf '%s' "$reset"
  fi
  printf '%sLMeve 2  /  %s%s    %s  %s\n' "$bold" "$title" "$reset" "${machine:-}" "${action:-}"
  if (( rows>=23 )); then
    printf '%.*s\n' "$((cols-1))" "${platform:-Linux}  /  ${ram:-}  /  ${cpu:-}"
  fi
  printf '%s%.*s%s\n' "$cyan" "$((cols-1))" "$status" "$reset"
}
draw(){
  banner
  local i width=$(((cols-6)/2))
  if (( width>56 )); then width=56; fi
  if (( cols>=94 )); then
    printf '\n%s%-*s    %s%s\n' "$bold" "$width" "$left" "$right" "$reset"
    for ((i=0;i<half;i++)); do cell "$i" "$width"; printf '    '; if ((i+half<${#keys[@]})); then cell "$((i+half))" "$width"; fi; echo; done
  else
    for i in "${!keys[@]}"; do
      if ((i==0)); then echo "$left"; elif ((i==half)); then echo "$right"; fi
      cell "$i" "$((cols>68?68:cols-1))"; echo
    done
  fi
  printf '\n%s%s%s\n' "$amber" "${notice:-* changed   Mode and R reset the form}" "$reset"
}
password(){
  [[ $action != --preview ]] || return 0
  read -rs -p "$1 (12-64 characters): " secret || exit 1; echo
  read -rs -p "Repeat password: " confirm || exit 1; echo
  [[ $secret == "$confirm" && $secret =~ ^[[:graph:]]{12,64}$ ]] || die "Use matching printable passwords without spaces."
  unset confirm
}
review(){
  local k i answer
  plan=(); actions=()
  if ! prepare; then return 0; fi
  if (( ! ${#plan[@]} )); then notice="No actions selected"; return 0; fi
  banner
  printf '\n%sREVIEW  /  %s%s\n' "$bold" "${values[mode]}" "$reset"
  for k in "${keys[@]}"; do
    if [[ ${values[link]:-} == No && $k =~ ^(sqlhost|sqlport|schema|login)$ ]]; then continue; fi
    case ${kinds[$k]} in bool|mode) continue;; esac
    printf '  %-20s %s\n' "${names[$k]}" "${values[$k]}"
  done
  for i in "${!plan[@]}"; do printf '%s%2d%s  %s\n' "$cyan" "$((i+1))" "$reset" "${plan[$i]}"; done
  if [[ $action == --preview ]]; then
    read -r -p "Preview only. Enter to return > " answer || exit 0; return
  fi
  read -r -p "Type APPLY to run this plan, Enter to go back > " answer || exit 1
  [[ $answer == APPLY ]] || return 0
  (( EUID==0 )) || die "Run the installer with sudo to apply."
  [[ -f /etc/debian_version ]] || die "Ubuntu or Debian required."
  exec 9>/run/lock/lmeve2-installer.lock
  flock -n 9 || die "An installer is already running."
  before_apply
  for i in "${!plan[@]}"; do
    step=${plan[$i]}
    printf '\n%s[%d/%d] %s%s\n' "$cyan" "$((i+1))" "${#plan[@]}" "$step" "$reset"
    start=$SECONDS
    "${actions[$i]}"
    printf '%s[OK] %ds%s\n' "$green" "$((SECONDS-start))" "$reset"
  done
  printf '\n%sFinished.%s %s\n' "$green" "$reset" "$finish"
  exit 0
}
menu(){
  local choice
  notice=''
  while :; do
    draw; notice=''
    read -r -p "1-${#keys[@]} edit   Enter review   R rescan   Q quit > " choice || exit 1
    case $choice in
      q|Q) if [[ ${LMEVE_CHAIN:-} == 1 ]]; then echo "SQL setup cancelled. Web installation skipped."; exit 2; fi; exit 0;;
      r|R) inspect; defaults; notice="Refreshed defaults";;
      '') review;;
      *) if [[ $choice =~ ^[1-9][0-9]?$ ]] && ((choice<=${#keys[@]})); then edit "${keys[choice-1]}"
         else notice="Choose a field number, R or Q."; fi;;
    esac
  done
}
packages(){
  export DEBIAN_FRONTEND=noninteractive
  apt-get update
  apt-get install -y --no-remove --no-install-recommends "$@"
}
