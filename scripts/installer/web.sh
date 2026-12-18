title="Web installer"
source "$base/scripts/installer/build.sh"
left="01  SITE"; right="02  SERVICES"; half=6
vhost=/etc/apache2/sites-available/lmeve2.conf
inspect(){
  detected=Fresh
  target=/var/www/html/lmeve2
  origin=${LMEVE_PUBLIC_URL:-}
  port=80
  if [[ -r $vhost ]]; then
    target=$(awk '$1=="DocumentRoot"{gsub(/"/,"",$2);print $2;exit}' "$vhost")
    origin=$(awk '$2=="LMEVE_PUBLIC_URL"{gsub(/"/,"",$3);print $3;exit}' "$vhost")
    port=$(sed -nE 's/^<VirtualHost [*]:([0-9]+)>.*/\1/p' "$vhost" | head -1)
  fi
  target=${target:-/var/www/html/lmeve2}
  port=${port:-80}
  if [[ -e $target || -e $vhost ]]; then detected=Repair; fi
  ip=$(hostname -I 2>/dev/null | awk '{print $1}' || :)
  origin=${origin:-http://${ip:-localhost}}
  local app=absent http=missing php=missing
  if [[ -f $target/api/_lib/common.php ]]; then app=present; fi
  if command -v apache2 >/dev/null; then http=installed; fi
  if command -v php >/dev/null; then php=$(php -r 'echo PHP_MAJOR_VERSION,".",PHP_MINOR_VERSION,".",PHP_RELEASE_VERSION;' 2>/dev/null || echo unknown); fi
  local cron=missing cache=missing
  if [[ -s /etc/cron.d/lmeve2 ]]; then cron=present; fi
  if [[ -s /var/lib/lmeve2/snapshot.key ]]; then cache=present; fi
  status="App $app | Apache $http | PHP $php | Poller $cron | Key $cache"
}
defaults(){
  local mode=${1:-$detected} fresh=No deploy=Yes
  keys=()
  if [[ $mode == Fresh ]]; then fresh=Yes; fi
  if [[ $mode == Repair ]]; then deploy=No; fi
  field mode Mode mode "$mode"
  field target "Install directory" text "$target"
  field origin "Public ESI origin" text "$origin"
  field port "HTTP port" port "$port"
  field deploy "Deploy app" bool "$deploy"
  field deps "Install packages" bool "$fresh"
  field apache "Write Apache site" bool "$fresh"
  field tls "Certbot HTTPS" bool No
  field email "Certificate email" text unset
  field firewall "Allow in UFW" bool No
  field poller "Install poller" bool "$fresh"
  field catalog "Daily SDE + icons" bool No
  half=6
  if [[ -n ${LMEVE_SQL_HOST:-} ]]; then
    field link "Link new database" bool "$fresh"
    field sqlhost "SQL server" text "$LMEVE_SQL_HOST"
    field sqlport "SQL port" port 3306
    field schema "LMeve schema" text lmeve2
    field login "SQL app user" text lmeve
    half=9
    left="01  SITE"; right="02  SERVICES + SQL"
  fi
}
existing_app(){ [[ -f $dest/api/_lib/common.php && -f $dest/bin/poller.php ]]; }
prepare(){
  dest=${values[target]}; url=${values[origin]%/}; http_port=${values[port]}
  [[ $dest =~ ^/var/www/([A-Za-z0-9_-]+/)*[A-Za-z0-9_-]+$ && $dest != /var/www/html && $(realpath -m "$dest") == "$dest" ]] ||
    { notice="Use a dedicated directory below /var/www without symlinks."; return 1; }
  if [[ ${values[apache]} == Yes && -e $vhost && ( ! -f $target/api/_lib/common.php || $target != "$dest" ) ]]; then
    notice="Existing vhost points elsewhere. Review the Apache site configuration."; return 1
  fi
  [[ $url =~ ^https?://([a-zA-Z0-9][a-zA-Z0-9.-]*)(:([0-9]+))?$ ]] ||
    { notice="Enter a full public origin, e.g. https://eve.example.org"; return 1; }
  server=${BASH_REMATCH[1]}; local url_port=${BASH_REMATCH[3]}
  if [[ -n $url_port ]] && ! port_ok "$url_port"; then notice="Invalid public port."; return 1; fi
  if [[ ${values[mode]} == Fresh ]]; then
    if [[ -e $dest || -e $vhost || ${values[apache]} != Yes || ${values[deploy]} != Yes ]]; then
      notice="Fresh requires an unused site and Apache + deployment enabled."; return 1
    fi
  elif ! existing_app; then
    notice="No existing LMeve installation detected in this directory."; return 1
  fi
  if [[ ${values[apache]} != Yes && ( $http_port != "$port" || $url != "$origin" ) ]]; then
    notice="Enable Write Apache site to apply public origin or HTTP port edits."; return 1
  fi
  if [[ ${values[tls]} == Yes && ( $url != https://* || ! $server =~ [a-zA-Z] || $server != *.* || ! ${values[email]} =~ ^[a-zA-Z0-9_.+-]+@[a-zA-Z0-9.-]+$ ) ]]; then
    notice="Certbot requires an HTTPS domain origin and certificate email."; return 1
  fi
  storage="$(dirname "$dest")/server/storage"
  if [[ ${values[link]:-No} == Yes ]]; then
    if [[ ${values[deploy]} != Yes || ! ${values[schema]} =~ ^[a-zA-Z][a-zA-Z0-9_]{0,62}$ ||
          ! ${values[login]} =~ ^[a-zA-Z][a-zA-Z0-9_]{0,30}$ || ${values[login],,} == root ]]; then
      notice="Enable deployment and choose a dedicated database login and schema."; return 1
    fi
    if [[ ${values[sqlhost]} != localhost ]] && ! ip_ok "${values[sqlhost]}"; then
      notice="Use localhost or an exact SQL IPv4 address."; return 1
    fi
  fi
  if [[ ${values[deploy]} == Yes ]]; then task "Build web app locally from repository source" build_site; fi
  if [[ ${values[deps]} == Yes ]]; then task "Install web dependencies" web_packages; fi
  if [[ ${values[deploy]} == Yes ]]; then task "Stage local build and validate PHP" stage_app; fi
  if [[ ${values[mode]} == Fresh || ${values[deploy]} == Yes || ${values[poller]} == Yes || ${values[catalog]} == Yes || ${values[apache]} == Yes ]]; then
    task "Preserve settings, initialize missing admin and snapshot key" storage_setup
  fi
  if [[ ${values[apache]} == Yes ]]; then task "Write lmeve2.conf and validate Apache (disable default welcome site)" configure_apache; fi
  if [[ ${values[deploy]} == Yes ]]; then task "Switch app directory and check files" activate; fi
  if [[ ${values[deploy]} == Yes || ${values[apache]} == Yes ]]; then task "Validate and reload Apache" reload_http; fi
  if [[ ${values[link]:-No} == Yes ]]; then
    task "Verify and link ${values[login]}@${values[sqlhost]}:${values[sqlport]}/${values[schema]} (new settings only)" link_database
  fi
  if [[ ${values[poller]} == Yes ]]; then task "Schedule the ESI poller every five minutes" schedule_poller; fi
  if [[ ${values[catalog]} == Yes ]]; then task "Schedule SDE and icon updates daily" schedule_catalog; fi
  if [[ ${values[firewall]} == Yes ]]; then task "Allow web ports in UFW (keep firewall state)" web_firewall; fi
  if [[ ${values[tls]} == Yes ]]; then task "Request certificate for $server via Certbot" https; fi
  task "Check application, PHP modules and service configuration" web_check
  finish="Site: $url   EVE callback: $url/api/auth/esi/callback.php"
}
before_apply(){
  work=; switched=0; changed=0; committed=0
  scratch=$(mktemp -d /tmp/lmeve-config.XXXXXXXX)
  site_enabled=No; welcome=No
  if [[ -L /etc/apache2/sites-enabled/lmeve2.conf ]]; then site_enabled=Yes; fi
  if [[ -L /etc/apache2/sites-enabled/000-default.conf ]]; then welcome=Yes; fi
  if [[ ${values[deploy]} == Yes ]]; then
    [[ ! -e $dest/server/storage ]] || die "Move in-tree settings to external storage before upgrading."
  fi
  if [[ ${values[link]:-No} == Yes && -e $storage/settings.json ]]; then
    die "Settings already exist. Disable Link new database and use Connectivity to change the connection."
  fi
  if [[ -e $storage/bootstrap-users.json && ! -s $storage/bootstrap-users.json ]]; then die "Empty offline login file. Review storage before continuing."; fi
  if [[ -e /var/lib/lmeve2/settings.json && ! -s $storage/settings.json && ( ${values[deploy]} == Yes || ${values[apache]} == Yes || ${values[poller]} == Yes || ${values[catalog]} == Yes ) ]]; then
    die "Existing settings in /var/lib/lmeve2. Reconcile the active storage path before changing the site."
  fi
  if [[ ! -e $storage/bootstrap-users.json && ( ${values[apache]} == Yes || ${values[deploy]} == Yes || ${values[poller]} == Yes || ${values[catalog]} == Yes ) ]]; then
    if [[ -e /var/lib/lmeve2/bootstrap-users.json || -e /var/lib/lmeve2/settings.json || -e $storage/settings.json ]]; then
      die "Existing settings under /var/lib/lmeve2. Reconcile the storage path before continuing."
    fi
    password "New offline admin password"
  fi
}
link_database(){
  local sql_password answer
  while :; do
    read -rs -p "Password for ${values[login]} on ${values[sqlhost]} (SQL app login): " sql_password || exit 1
    echo
    if printf '%s' "$sql_password" | runuser -u www-data -- php "$dest/bin/link-database.php" \
        "$storage" "${values[sqlhost]}" "${values[sqlport]}" "${values[schema]}" "${values[login]}"; then
      return 0
    fi
    unset sql_password
    read -r -p 'Enter to retry, S to finish setup and connect in Settings > ' answer || exit 1
    if [[ $answer == [sS] ]]; then
      finish+="   Database pending: Settings > Connectivity."
      return 0
    fi
  done
}
web_packages(){
  local list=(apache2 php-cli libapache2-mod-php php-mysql php-curl php-xml php-zip php-gd php-mbstring unzip curl ca-certificates cron python3 default-mysql-client)
  if [[ ${values[tls]} == Yes ]]; then list+=(certbot python3-certbot-apache); fi
  if [[ ${values[firewall]} == Yes ]]; then list+=(ufw); fi
  packages "${list[@]}"
}
php_check(){
  php -r 'foreach(["mysqli","curl","mbstring","openssl","json"] as $ext) if(!extension_loaded($ext)){fwrite(STDERR,"Missing php-$ext\n");exit(1);}'
}
assemble_site(){
  mkdir "$work/site"
  # Only static browser files come from the unprivileged build.
  cp -R "$site_dist/index.html" "$site_dist/assets" "$work/site/"
  [[ -z $(find "$work/site" \( -type l -o -iname '*.php*' -o -name '.htaccess' \) -print -quit) ]] ||
    die "Unexpected executable content in frontend output."
  cp -R "$base/public/." "$work/site/"
  mkdir -p "$work/site/server/schema" "$work/site/scripts"
  cp "$base/server/schema/lmeve-schema.sql" "$work/site/server/schema/"
  cp "$base"/scripts/{catalog.py,catalog.php,export-icons.php,import-sde.sh} "$work/site/scripts/"
  find "$work/site" -name '*.php' -type f -print0 | xargs -0 -n1 php -l >/dev/null
}
stage_app(){
  php_check
  mkdir -p "$(dirname "$dest")"
  work=$(mktemp -d /var/www/.lmeve-stage.XXXXXXXX)
  [[ $(stat -c %d "$work") == "$(stat -c %d "$(dirname "$dest")")" ]] || die "Deploy on the same filesystem as /var/www."
  assemble_site
  if [[ -d $dest/assets/type-icons && ! -L $dest/assets/type-icons ]]; then
    cp -a "$dest/assets/type-icons" "$work/site/assets/"
  fi
  install -d -o www-data -g www-data -m 0755 "$work/site/assets/type-icons"
  # An interrupted release should leave the running installation untouched.
  find "$work/site" -type d -exec chmod 0755 {} +
  find "$work/site" -type f -exec chmod 0644 {} +
}
storage_setup(){
  [[ $(realpath -m "$storage") == "$storage" ]] || die "Unexpected storage symlink."
  install -d -m 0750 -o www-data -g www-data "$storage"
  mkdir -p /var/lib/lmeve2
  local key=/var/lib/lmeve2/snapshot.key
  if [[ ! -e $key ]]; then
    (umask 077; set -C; head -c 32 /dev/urandom > "$key")
    chown root:www-data "$key"; chmod 0640 "$key"
  fi
  [[ $(stat -c %s "$key") == 32 ]] || die "Existing snapshot key has unexpected length. Left intact."
  if [[ ! -e $storage/bootstrap-users.json ]]; then
    local site=${work:+$work/site}
    printf '%s' "$secret" | php -r '
      require $argv[1]."/api/_lib/bootstrap-auth.php";
      $data=bootstrap_initial_admin(stream_get_contents(STDIN));
      umask(0077);
      $out=fopen($argv[2]."/bootstrap-users.json","x");
      if(!$out || !fwrite($out,json_encode($data)))exit(1);
    ' "${site:-$dest}" "$storage"
    chown www-data:www-data "$storage/bootstrap-users.json"
    chmod 0600 "$storage/bootstrap-users.json"
    unset secret
  fi
}
configure_apache(){
  a2enmod rewrite headers env
  if [[ -e $vhost ]]; then cp -p "$vhost" "$scratch/site.old"; fi
  changed=1
  cat > "$vhost" <<EOF
<VirtualHost *:$http_port>
    ServerName $server
    DocumentRoot "$dest"
    SetEnv LMEVE_STORAGE_DIR "$storage"
    SetEnv LMEVE_PUBLIC_URL "$url"
    <Directory "$dest">
        Options -Indexes +FollowSymLinks
        AllowOverride None
        Require all granted
        FallbackResource /index.html
    </Directory>
    <Directory "$(dirname "$storage")">
        Require all denied
    </Directory>
    <Directory "/var/www/.lmeve-stage.*">
        Require all denied
    </Directory>
    <LocationMatch "^/(server|scripts|bin|tools)/">
        Require all denied
    </LocationMatch>
    <Files "index.html">
        Header always set Cache-Control "no-store"
    </Files>
    Header always set X-Frame-Options "SAMEORIGIN"
    Header always set X-Content-Type-Options "nosniff"
    ErrorLog \${APACHE_LOG_DIR}/lmeve2-error.log
    CustomLog \${APACHE_LOG_DIR}/lmeve2-access.log "%h %l %u %t %m %U %>s %b"
</VirtualHost>
EOF
  if [[ $http_port != 80 ]] && ! grep -Eq "^[[:space:]]*Listen[[:space:]]+$http_port([[:space:]]|$)" /etc/apache2/ports.conf; then
    sed -i "1i Listen $http_port" "$vhost"
  fi
  a2ensite lmeve2
  if [[ -L /etc/apache2/sites-enabled/000-default.conf ]]; then a2dissite 000-default; fi
  apache2ctl configtest
}
activate(){
  if [[ -d $dest ]]; then mv -T "$dest" "$work/previous"; fi
  mv -T "$work/site" "$dest"
  switched=1
  [[ -s $dest/index.html && -s $dest/api/_lib/common.php ]] || die "Incomplete release"
}
reload_http(){
  apache2ctl configtest
  systemctl reload apache2
  check_site_access
  committed=1
}
schedule_poller(){
  printf '*/5 * * * * www-data LMEVE_STORAGE_DIR=%s /usr/bin/php %s/bin/poller.php\n' "$storage" "$dest" > /etc/cron.d/lmeve2
  chmod 0644 /etc/cron.d/lmeve2
  systemctl enable --now cron
}
schedule_catalog(){
  printf '17 5 * * * www-data LMEVE_STORAGE_DIR=%s /usr/bin/php %s/scripts/catalog.php sde\n47 5 * * * www-data LMEVE_STORAGE_DIR=%s /usr/bin/php %s/scripts/catalog.php icons\n' "$storage" "$dest" "$storage" "$dest" > /etc/cron.d/lmeve2-catalog
  chmod 0644 /etc/cron.d/lmeve2-catalog
  systemctl enable --now cron
}
web_firewall(){ ufw allow "$http_port/tcp"; if [[ $url == https://* ]]; then ufw allow 443/tcp; fi; }
https(){ certbot --apache -d "$server" --non-interactive --agree-tos --email "${values[email]}"; }
check_site_access(){
  php_check
  [[ -s $dest/index.html && -f $dest/api/_lib/common.php ]] || die "App files missing."
  apache2ctl configtest
  systemctl is-active --quiet apache2
  runuser -u www-data -- test -r /var/lib/lmeve2/snapshot.key || die "Snapshot key unreadable."
  runuser -u www-data -- test -w "$storage" || die "Storage is not writable."
}
web_check(){
  check_site_access
  [[ -s /etc/cron.d/lmeve2 ]] || echo "Poller cron file missing. Enable Install poller in Repair."
}
