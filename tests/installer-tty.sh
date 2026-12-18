#!/usr/bin/env bash
# Exercise the piped CLI with a controlling terminal and a local repository fixture.
set -Eeuo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
mkdir -p "$tmp/source" "$tmp/bin"
mkdir "$tmp/source/server"
cp -R scripts "$tmp/source/"
cp -R server/schema "$tmp/source/server/"
tar -C "$tmp" -czf "$tmp/source.tgz" source/scripts source/server/schema
cat >"$tmp/bin/curl" <<'MOCK'
#!/usr/bin/env bash
set -eu
[[ "$*" == *https://codeload.github.com/dstevens79/LmEvE-2/tar.gz/refs/heads/main* ]]
cp "$FIXTURE" "${!#}"
MOCK
chmod 755 "$tmp/bin/curl"
export PATH="$tmp/bin:$PATH" FIXTURE="$tmp/source.tgz" TERM=dumb
check(){
  local input=$1
  shift
  printf '%b' "$input" | timeout 20 script -qec 'cat install.sh | bash -s -- --preview' /dev/null >"$tmp/log" ||
    { cat "$tmp/log"; exit 1; }
  for term in "$@"; do grep -Fq "$term" "$tmp/log" || { cat "$tmp/log"; exit 1; }; done
}
check 'q\n' 'Web + SQL here' 'SQL only on this machine'
check '1\nq\nq\n' 'Database installer' 'Web installer' 'localhost'
check '2\n192.0.2.22\n1\nq\n' 'Web installer' '192.0.2.22' 'Link new database'
check '2\n192.0.2.22\n2\npilot\n192.0.2.21\n\nq\n' 'No SSH connection' 'Web installer'
check '3\nq\n' 'Database installer'
if grep -Fq 'Web installer' "$tmp/log"; then exit 1; fi
echo 'PASS piped installer, terminal, local, remote, SSH preview and SQL-only routes'
