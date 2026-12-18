# Build only for a web deployment. No permanent Node or npm installation.
build_site(){
  local root="$scratch/build" path=/usr/bin:/bin arch digest
  mkdir -m 0700 "$root"
  chmod 0711 "$scratch"
  if ! /usr/bin/node -e 'process.exit(+process.versions.node.split(".")[0]===22 && +process.versions.node.split(".")[1]>=13 ? 0 : 1)' 2>/dev/null ||
     [[ ! -x /usr/bin/npm ]]; then
    case $(uname -m) in
      x86_64) arch=x64; digest=041b90ba23e6cdf953295aa9eb437e4eba1e161eb492d52b63c1860ae428a463;;
      aarch64) arch=arm64; digest=c43161714546e5d65752727747aa2cec49248b03429bc26d406a8c1b097cee85;;
      *) die "Install Node 22.13+ and npm in /usr/bin on this architecture.";;
    esac
    echo "Fetching temporary Node.js 22.24.0 for $arch"
    curl -fsSL --proto '=https' --proto-redir '=https' --connect-timeout 15 --max-time 240 --retry 2 \
      "https://nodejs.org/dist/v22.24.0/node-v22.24.0-linux-$arch.tar.gz" -o "$scratch/node.tgz"
    printf '%s  %s\n' "$digest" "$scratch/node.tgz" | sha256sum -c -
    mkdir "$scratch/node"
    tar -xzf "$scratch/node.tgz" --strip-components=1 --no-same-owner -C "$scratch/node"
    path="$scratch/node/bin:$path"
  fi
  cp -R "$base"/{package.json,package-lock.json,index.html,tsconfig.json,vite.config.ts,tailwind.config.js,src,public} "$root/"
  mkdir -p "$root/server" "$root/scripts" "$root/home"
  cp -R "$base/server/schema" "$root/server/"
  cp "$base"/scripts/{catalog.py,catalog.php,export-icons.php,import-sde.sh} "$root/scripts/"
  [[ -z $(find "$root" -type l -print -quit) ]] || die "Unexpected source symlink."
  chown -R nobody "$root"
  (
    cd "$root"
    runuser -u nobody -- env -i HOME="$root/home" PATH="$path" CI=true \
      bash -ec 'node --version; npm ci --ignore-scripts --no-audit --no-fund --include=dev; npm run build'
  )
  site_dist="$root/dist"
  [[ -d $site_dist && ! -L $site_dist && -z $(find "$site_dist" ! -type f ! -type d -print -quit) ]] ||
    die "Unexpected build output."
  local f
  for f in index.html api/_lib/common.php bin/poller.php bin/link-database.php scripts/catalog.php scripts/catalog.py server/schema/lmeve-schema.sql; do
    [[ -s $site_dist/$f ]] || die "Incomplete web build. Missing $f"
  done
}
