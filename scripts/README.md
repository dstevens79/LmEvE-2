# LMeve installer

Start with [installation and maintenance](../INSTALLSTEPS.md). Run `bash install.sh --preview` from a checkout to review options.

The root bootstrap runs directly from the checkout or fetches the current repository source when piped into Bash. The web host builds its own assets. The SQL host uses the source schema and catalog importer. No GitHub build or release artifact is required.

## Components

- installer/launch.sh selects the topology. Optional SSH provisioning stages only SQL setup files and uses a remote terminal for sudo.
- installer/build.sh uses a disposable build directory, a locked dependency install and the standard TypeScript and Vite build.
- installer/setup.sh checks arguments and terminal capability. menu.sh renders complete rows and collects a plan before applying it.
- installer/web.sh stages the local build, checks PHP, and manages optional Apache, TLS, UFW, poller and catalog jobs. rollback.sh protects the site switch and Apache configuration.
- installer/db.sh checks local socket access, creates only requested databases and new accounts, and reads server/schema/lmeve-schema.sql. It does not purge a server, upgrade the OS or install Webmin.
- catalog.py handles SDE and icon imports. The web service invokes it through catalog.php and publishes local icons through export-icons.php. The SQL menu reuses that importer without installing a web server.
- Tests check plan composition and input validation without applying changes. Verify a release on disposable hosts before a production rollout.
