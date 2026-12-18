title="Database installer"
left="01  DATABASE"; right="02  MAINTENANCE"; half=6
schema="$base/server/schema/lmeve-schema.sql"
sql(){ mysql --no-defaults --protocol=socket -uroot --batch --skip-column-names --connect-timeout=4 "$@"; }
inspect(){
  engine='' dbport=3306 detected=Fresh
  local version='' summary='Schemas unknown'
  if command -v mysql >/dev/null; then
    version=$(timeout 5 mysql --no-defaults --protocol=socket -uroot -Nse 'SELECT @@version,@@port' 2>/dev/null || :)
  fi
  if [[ -n $version ]]; then
    dbport=${version##*$'\t'}
    engine=MySQL; [[ $version != *MariaDB* ]] || engine=MariaDB
    summary=$(sql -e "SELECT GROUP_CONCAT(schema_name) FROM information_schema.schemata WHERE schema_name IN ('lmeve2','EveStaticData')")
    [[ $summary != NULL ]] || summary="No default schemas"
    detected=Repair
  elif [[ -d /var/lib/mysql ]] || command -v mysqld >/dev/null || command -v mariadbd >/dev/null; then
    detected=Repair; engine=Unknown
    summary="Stopped or socket access unavailable"
  fi
  if [[ -n $engine && $engine != Unknown ]]; then
    local count
    count=$(sql -e "SELECT COUNT(*) FROM information_schema.tables WHERE TABLE_SCHEMA='lmeve2'")
    status="$engine active  /  $summary  /  lmeve2 tables $count"
  else
    status="${engine:-No local server}  /  $summary"
  fi
}
defaults(){
  local mode=${1:-$detected} create=No apply=No lock=engine p=port
  keys=()
  if [[ $mode == Fresh ]]; then create=Yes; apply=Yes; fi
  if [[ $mode == Update ]]; then apply=Yes; fi
  if [[ -n $engine ]]; then lock=locked; p=locked; fi
  field mode Mode mode "$mode"
  field engine Engine "$lock" "${engine:-MySQL}"
  field port Port "$p" "$dbport"
  field database "LMeve schema" text lmeve2
  field host "Web host IP" text "${LMEVE_WEB_IP:-localhost}"
  field user "App user" text lmeve
  field grant "Create login" bool "$create"
  field schema "Add missing tables" bool "$apply"
  field sde "Import SDE" bool No
  field icons "Import icons" bool No
  field firewall "Allow in UFW" bool No
  field deps "Install packages" bool "$create"
}
prepare(){
  db=${values[database]}; host=${values[host]}; user=${values[user]}; port=${values[port]}
  [[ $db =~ ^[a-zA-Z][a-zA-Z0-9]{0,62}$ && $user =~ ^[a-zA-Z][a-zA-Z0-9_]{0,30}$ ]] ||
    { notice="Use alphanumeric schema and login names (underscores allowed in login)."; return 1; }
  case ${db,,} in mysql|sys|information_schema|performance_schema|evestaticdata) notice="Reserved schema."; return 1;; esac
  [[ ${user,,} != root ]] || { notice="Choose a dedicated app user."; return 1; }
  [[ $host == localhost ]] || ip_ok "$host" || { notice="Use localhost or an exact web host IPv4 address."; return 1; }
  if [[ ${values[mode]} == Fresh ]]; then
    [[ -z $engine && ${values[deps]} == Yes && ${values[schema]} == Yes && ${values[grant]} == Yes ]] ||
      { notice="Fresh requires a new server, packages, tables and login. Use Repair for existing servers."; return 1; }
  elif [[ -z $engine || $engine == Unknown ]]; then
    notice="Existing server with local root socket access required."; return 1
  fi
  if [[ ${values[firewall]} == Yes && $host == localhost ]]; then notice="Set a remote web host for UFW."; return 1; fi
  if [[ ${values[deps]} == Yes ]]; then
    task "Install dependencies${engine:+ (keep server)}" db_packages
  fi
  if [[ -z $engine ]]; then
    task "Start ${values[engine]} on port $port, bind $(if [[ $host == localhost ]]; then echo 127.0.0.1; else echo 0.0.0.0; fi)" start_db
  fi
  task "Check local database and server port" db_check
  if [[ ${values[schema]} == Yes ]]; then task "Ensure $db and EveStaticData, add missing tables and pilot owner field" apply_tables; fi
  if [[ ${values[grant]} == Yes ]]; then task "Create NEW $user@$host for $db and EveStaticData" db_login; fi
  if [[ ${values[firewall]} == Yes ]]; then task "Allow $host to port $port in UFW (keep firewall state)" db_firewall; fi
  task "Verify expected tables and report missing ones" verify_tables
  if [[ ${values[sde]} == Yes || ${values[icons]} == Yes ]]; then
    task "Create temporary import login limited to EveStaticData" create_importer
  fi
  if [[ ${values[sde]} == Yes ]]; then task "Publish SDE in EveStaticData" db_sde; fi
  if [[ ${values[icons]} == Yes ]]; then task "Publish icon pack in EveStaticData" db_icons; fi
  if [[ ${values[sde]} == Yes || ${values[icons]} == Yes ]]; then task "Retire temporary import login" drop_importer; fi
  finish="SQL ready. Web connection: schema $db / port $port / login $user. Existing passwords preserved."
}
before_apply(){
  [[ -s $schema ]] || die "Missing schema. Check the repository source."
  if [[ ${values[sde]} == Yes || ${values[icons]} == Yes ]]; then
    [[ -s $base/scripts/catalog.py ]] || die "Missing catalog importer. Check the repository source."
  fi
  if [[ -z $engine ]]; then
    [[ ! -e /var/lib/mysql ]] || die "Database files detected. Refusing fresh install."
  else
    db_check
  fi
  if [[ ${values[grant]} == Yes ]]; then
    if [[ -n $engine ]]; then check_login; fi
    password "New database app password"
  fi
}
db_packages(){
  local list=(python3 curl ca-certificates)
  if [[ -z $engine ]]; then
    if [[ ${values[engine]} == MariaDB ]]; then list+=(mariadb-server); else list+=(mysql-server); fi
  fi
  if [[ ${values[firewall]} == Yes ]]; then list+=(ufw); fi
  packages "${list[@]}"
}
start_db(){
  local service=mysql bind=127.0.0.1
  [[ ${values[engine]} != MariaDB ]] || service=mariadb
  [[ $host == localhost ]] || bind=0.0.0.0
  local conf=/etc/mysql/mysql.conf.d/zz-lmeve.cnf
  [[ $service != mariadb ]] || conf=/etc/mysql/mariadb.conf.d/zz-lmeve.cnf
  [[ ! -e $conf ]] || die "Existing server overrides found."
  printf '[mysqld]\nport = %s\nbind-address = %s\n' "$port" "$bind" > "$conf"
  systemctl enable "$service"
  systemctl restart "$service"
}
db_check(){
  [[ $(sql -e 'SELECT @@port') == "$port" ]] || die "Check the local root socket and detected port."
}
apply_tables(){
  sql -e "CREATE DATABASE IF NOT EXISTS $db CHARACTER SET utf8mb4; CREATE DATABASE IF NOT EXISTS EveStaticData CHARACTER SET utf8mb4;"
  sql "$db" < "$schema"
  if [[ -z $(sql "$db" -e "SHOW COLUMNS FROM users LIKE 'eve_owner_hash'") ]]; then
    sql "$db" -e "ALTER TABLE users ADD COLUMN eve_owner_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL"
  fi
}
check_login(){
  [[ $(sql -e "SELECT COUNT(*) FROM mysql.user WHERE User='$user' AND Host='$host'") == 0 ]] ||
    die "Login already exists. Turn off Create login to preserve it."
}
db_login(){
  check_login
  local escaped
  escaped=$(printf '%s' "$secret" | sed "s/'/''/g")
  # Do not put credentials in process arguments, history, or installer output.
  if ! printf "SET SESSION sql_mode='NO_BACKSLASH_ESCAPES'; CREATE USER '%s'@'%s' IDENTIFIED BY '%s';\n" "$user" "$host" "$escaped" | sql 2>/dev/null; then
    die "Could not create login. Check account and password policy."
  fi
  unset secret escaped
  sql -e "GRANT ALL PRIVILEGES ON $db.* TO '$user'@'$host'; GRANT ALL PRIVILEGES ON EveStaticData.* TO '$user'@'$host';"
}
db_firewall(){ ufw allow from "$host" to any port "$port" proto tcp; }
verify_tables(){
  local expected present missing
  expected=$(awk '/^CREATE TABLE IF NOT EXISTS /{gsub(/`/,"",$6); print $6}' "$schema" | sort -u)
  present=$(sql "$db" -e 'SHOW TABLES' | sort)
  missing=$(comm -23 <(echo "$expected") <(echo "$present"))
  [[ -z $missing ]] || die "Missing tables in $db. Enable Add missing tables: $missing"
  sql EveStaticData -e 'SELECT 1' >/dev/null
  printf '%d expected tables found.\n' "$(wc -l <<< "$expected")"
}
# Never run downloaded catalog SQL with server administration privileges.
importer=''
create_importer(){
  local name
  name=lm_tmp_$(od -An -N8 -tx1 /dev/urandom | tr -d ' ')
  import_pw=$(od -An -N24 -tx1 /dev/urandom | tr -d ' ')Zx7!
  printf "CREATE USER '%s'@'localhost' IDENTIFIED BY '%s';\n" "$name" "$import_pw" | sql 2>/dev/null
  importer=$name
  sql -e "GRANT ALL PRIVILEGES ON EveStaticData.* TO '$importer'@'localhost'"
}
drop_importer(){
  if [[ -n $importer ]]; then
    sql -e "DROP USER '$importer'@'localhost'" || { echo "Check temporary importer $importer" >&2; return 1; }
    importer=''; unset import_pw
  fi
}
catalog(){
  MYSQL_PWD=$import_pw DB_USER=$importer DB_PORT=$port DB_HOST=localhost python3 -u "$base/scripts/catalog.py" "$1"
}
db_sde(){ catalog sde; }
db_icons(){ catalog icons; }
