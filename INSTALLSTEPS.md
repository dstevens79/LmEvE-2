# LMeve 2 installation

Open a terminal on the machine where LMeve should run. Use Ubuntu or Debian with Bash, curl, tar, sudo, systemd and an internet connection. Back up your database and private settings before an upgrade.

```bash
curl -fsSL https://raw.githubusercontent.com/dstevens79/LmEvE-2/main/install.sh | sudo bash
```

This runs the bootstrap from `main` with administrator privileges. It fetches repository source and reconnects to your terminal for the menu. For a reviewed or pinned checkout, run `sudo bash install.sh` at the repository root instead. Use `bash install.sh --status` to inspect the local machine or `bash install.sh --preview` for a dry run. The SSH preview makes no connection.

## Choose the topology

1. **Web + SQL here** opens the local database menu first. Apply the SQL plan to continue to the web menu. Quitting SQL cancels the installation. Keep the SQL address and web host grant set to localhost.
2. **Web here, SQL on another machine** asks for the SQL server IPv4 address. Select existing SQL to skip provisioning, or SSH to open the database menu on the remote machine. For SSH enter a remote user with sudo access and this web machine's exact IPv4 address as seen by SQL. Verify the SSH host key. The installer transfers the SQL scripts and schema over SSH, then opens a terminal for the remote review. SSH can prompt again for the second connection.
3. **SQL only** runs the database menu on this machine. Enter the web host IP for the app login. Later use option 2 with existing SQL on the web machine.

For a new web installation, check **Link new database**, SQL address, port, schema and app user. Match any custom values chosen in the SQL menu. Enter the SQL app password again on the web host when prompted. Passwords are never copied between hosts. The installer checks access and the pilot schema before writing new settings. For an existing installation, leave linking off to preserve saved settings and change the connection through **Settings → Connectivity**.

The web build runs on the target as an unprivileged user. It uses system Node 22.13+ from the 22 series with npm, or fetches a checksum-verified temporary Node 22 runtime for Linux x64 or arm64. Use a distribution compatible with Node 22 and an executable temporary directory. SQL-only hosts do not need Node. The web build downloads dependencies from npm.

Enter a field number and press Enter. Toggles change in place. Text fields open for editing. Field 1 cycles Fresh, Update and Repair and resets the form. R re-detects the host and resets choices. Q exits. Empty Enter opens the review. Only **APPLY** starts changes. Passwords are entered privately after review. Set NO_COLOR=1 for plain text.

## Existing installations

Detected sites and servers start in Repair with checks only. Keep the existing public ESI origin, database accounts, host configuration and schedules unless intentionally changing them. The database script uses the local root Unix socket. If the server cannot be inspected without privileges, run `sudo bash scripts/setup-lmeve-db.sh --status`. Stop if the detected host is unexpected.

1. Back up data before upgrading. On SQL, Update adds missing tables from the shared schema and the pilot owner column. It preserves existing users, database service, ports and passwords. It does not reconcile every historical column or index. Use the application's Connectivity schema action to apply earlier column and index migrations before enabling sync. The two catalogs use the fixed EveStaticData database.
2. On web, Update builds the app from source. It stages and PHP-lints before switching, preserves published item icons and the external settings, and attempts to restore the old site and Apache configuration if activation or reload fails. The previous deployment stays in the private recovery path printed at completion. Inspect it before removing it. Package installs, TLS, SQL and service changes are not rolled back.
3. Check the login page, saved settings, callback, poller and scheduled updates. Existing Apache and cron files are retained unless their menu actions are enabled. For custom vhosts leave Write Apache site off. Enabling it replaces lmeve2.conf and disables the Apache welcome site. Use a dedicated directory below /var/www without symlinks. Keep the sibling server/storage directory outside every public document root.

## New installations

On a new SQL host choose the database engine (where packaged), port and app login. Use the **web host's exact IP** instead of localhost for a separate web VM. This enables remote listening on a new database server. Restrict inbound database access to that machine. The optional UFW rule permits that host only and does not enable UFW. A remote login on an existing server still requires the DBA to configure listening and access. The installer does not replace existing logins or set a database root password.

On the web host set the full public origin used by EVE, including an external nonstandard port if needed. The detected LAN address is just a suggestion. For Certbot use a public HTTPS domain and an email. For externally terminated TLS leave Certbot off. The optional UFW rules do not enable UFW. Register the printed callback with EVE.

Sign in as admin with the offline password you chose. Verify the database under Settings > Connectivity. Configure ESI and verify the poller. The web host schedules ESI every five minutes by default on fresh setup. Optional daily catalog jobs use the saved app connection. SDE and icon imports can also run on the SQL machine through a temporary account scoped to EveStaticData. Avoid running two imports at the same time.

See [installer design and checks](scripts/README.md).

## Offline account recovery

The installer provisions the reserved admin login. No default password is created at runtime. From the deployed app directory, run `sudo -u www-data php bin/recover-admin.php /var/www/html/server/storage` in an interactive terminal. Use your site's actual storage path. Review and move aside any damaged account file first. Recovery preserves valid non-admin accounts.
