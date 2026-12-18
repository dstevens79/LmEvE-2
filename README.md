# LMeve 2

LMeve 2 helps EVE Online corporations assign manufacturing and planetary work, confirm deliveries and track monthly pilot payouts. The web app also reports on members, inventory, wallets, sales and buyback contracts.

## Install or upgrade

From an interactive terminal on the target Ubuntu or Debian machine, run

```bash
curl -fsSL https://raw.githubusercontent.com/dstevens79/LmEvE-2/main/install.sh | sudo bash
```

Choose **1** for web and SQL together, **2** for a remote SQL host, or **3** for a dedicated SQL machine. The command runs code from this repository as root. To inspect it first, review the source and run `sudo bash install.sh` from a local checkout. Use `bash install.sh --preview` to explore without applying changes.

The [installation guide](INSTALLSTEPS.md) covers SSH provisioning, existing databases and upgrades. Web deployments build locally. The SQL-only path skips the frontend entirely.

1. Back up the application database and private server storage. Pause the poller during an upgrade.
2. Update the SQL host first. Update the web host from the same revision. For older installations run **Settings → Connectivity → Initialize Schema** before resuming sync. Resolve duplicate contract items manually if prompted.
3. Check the saved connection, static data and EVE callback URL. Sign in with a pilot, register a corporation with its CEO and verify the first sync. Personal ESI grants are separate.
4. Review the [release changes](docs/UPGRADE.md) before recording payouts or importing any earlier browser records.

## Build and check

Use Node.js 22.13 or later in the 22 series, npm, Python 3 and Bash. Run from the repository root.

```sh
npm ci
npm run lint
npm test
bash tests/installer.sh
bash tests/installer-tty.sh
npm run build
npm run test:connectivity
```

The build checks TypeScript before generating the frontend. The last test requires Chrome and intercepts the app's requests. The Vite development server alone cannot run PHP or the poller.

For PHP integration tests use a disposable installation with the schema, the static data catalog and a configured database account with temporary table privileges. From `public/` run `php ../tests/bootstrap.php` and `php ../tests/finance.php`. Then run `php ../tests/workflows.php`, `payouts.php`, `channels.php`, `revisions.php` and `sso.php` from the same tests directory. The database fixtures use connection-local temporary tables.

## Project guide

- [Sign-in and ESI grants](docs/SSO-REVIEW.md)
- [Permissions](docs/PERMISSIONS.md)
- [Monthly reports](docs/MONTHLY-REPORTS.md)
- [PHP API](public/api/README.md)
- [Release tooling](scripts/README.md)
- [Reporting a security issue](SECURITY.md)

Inspired by [the original LMeve](https://github.com/roxlukas/lmeve). This project is independent of CCP Games.
