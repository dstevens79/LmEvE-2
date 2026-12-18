# LMeve-2 PHP API

Endpoints are deployed alongside the built app and provide server-side database access without a separate daemon.

- Common helper: `public/api/_lib/common.php` (also `_lib/session.php`, `_lib/esi-identity.php`, `_lib/bootstrap-auth.php`)
- Connection test: `POST /api/test-connection.php` (authenticated administrator) → `{ ok, latencyMs, currentUser, hasLmeveDb, canSelectLmeve, hasSdeDb, canSelectSde }`

## Saved MySQL connection

Site administrators read the masked connection with `GET /api/settings.php?section=database`. The response includes a revision. The browser keeps the last confirmed settings and any unsaved draft in memory for that account. Returning to Connectivity refreshes a clean form. A failed refresh leaves the last confirmed settings visible. A failed first read offers Retry without an editable default host.

Send the database object alone with its revision to `POST /api/settings.php?section=database`. Stale submissions return 409. The server checks that the application account can open the selected database before replacing the settings file. A rejected connection returns 422. The worker reads that same file. Only a response with `ok: true` and the confirmed database object marks the form saved.

The readiness response distinguishes `databaseConfigured`, connection health and `databaseSchemaReady`. An outage does not require first-time setup again.

## LMeve data reads (server session required)

The app reads stored corporation data through these endpoints. Shared page reads have a 15-second in-memory cache per user and corporation. Refresh bypasses completed entries.

Personal Assets requires a signed-in pilot with personal asset consent.

- `GET /api/lmeve/get-personal-assets.php` returns the current account and pilot’s saved snapshot and sync time.
- `POST /api/lmeve/get-personal-assets.php` with `{"action":"sync","characterId":123}` explicitly imports the signed-in pilot’s assets. A failed import preserves the previous snapshot.

Corporation queries accept a JSON body with optional `limit` where supported.


- `POST /api/lmeve/get-corporations.php`
- `POST /api/lmeve/get-characters.php` `{ corporationId? }`
- `POST /api/lmeve/get-assets.php` `{ ownerId? }`
- `POST /api/lmeve/get-industry-jobs.php` `{ status? }`
- `POST /api/lmeve/get-market-orders.php`
- `POST /api/lmeve/get-market-order-history.php`
- `POST /api/lmeve/get-market-prices.php`
- `POST /api/lmeve/get-wallet-transactions.php`
- `POST /api/lmeve/get-wallet-divisions.php`
- `POST /api/lmeve/get-mining-ledger.php`
- `POST /api/lmeve/get-contracts.php`
- `POST /api/lmeve/get-income.php`
- `POST /api/lmeve/get-names.php` (local name cache, member records and EVE static data)

### Monthly data

Wallet transactions, income, mining ledger and closed orders accept a `month` in `YYYY-MM` format, defaulting to the current UTC month. Wallet transactions also accept a division from 1 to 7. The response separates market trades in `rows` from `journal` cash movements and `trend` totals. Income returns `products`, `pilots`, `work`, `matches` and a 12-month `trend`. See [monthly reporting rules](../../docs/MONTHLY-REPORTS.md).

## ESI sync (server-side, vaulted corp token)

The system cron poller runs due processes; the UI triggers manual runs. No browser tokens are involved:

- `GET/POST /api/lmeve/esi/sync-settings.php` — per-process schedule/status for a corporation (`sync_process_config`, `corp_sync_log`)
- `POST /api/lmeve/esi/sync-run.php` `{ processType, corporationId }` — enqueue/dedupe a high-priority segment sync; the request may drain its own job when the worker is free
- `GET /api/lmeve/esi/sync-jobs.php?jobId=N` — read an authorized sync job's queued/running/completed status and sanitized result

Corporation ESI work is persisted in `esi_sync_jobs`. At most one active job per
corporation + segment exists, and a database worker lease serializes ESI calls
from the UI and cron poller. `public/bin/poller.php` enqueues due work then
drains the queue in priority order.

## Role & permission config (site roles as data)

Backed by `role_definitions` / `permission_mappings`, resolved at SSO login:

- `GET/POST /api/lmeve/role-definitions.php` — list/save/delete role definitions (per-corp overrides over global built-ins; super_admin permissions locked server-side)
- `GET/POST /api/lmeve/permission-mappings.php` — EVE corp role / title → site-role rules with priority
- `POST /api/lmeve/resolve-role.php` `{ corporationId, eveRoles, titles }` — preview resolution for a character
- `GET/POST /api/lmeve/users.php` — server-persisted user list; assign roles / enable-disable accounts

## Auth (EVE SSO + local)

Use a single PHP callback at `/api/auth/esi/callback.php`. Set `LMEVE_PUBLIC_URL` to the public site origin and register the full URL with EVE. A LAN sign-in moves to this host before OAuth starts. Begin account linking and permission changes on the public host in the same browser.

- `POST /api/auth/esi/start.php` accepts a scopeType of basic, link, enhanced, personal-assets or corporation. The client never supplies credentials or a list of scopes. The server holds one pending request per browser for 15 minutes.
- `GET /api/auth/esi/callback.php` shows progress. Its POST consumes the nonce, verifies the pilot and saves the intended grant. Legacy establish.php returns 410.
- `GET /api/auth/enter.php` serves the app after EVE authorization with public account fields from the browser session. Never cache this response.
- `GET /api/auth/session.php` checks the cookie against the account. Use `POST /api/auth/manual-login.php` for local login and `POST /api/auth/logout.php` for logout.
- `POST /api/auth/esi/refresh.php` rotates a personal grant. The worker independently rotates corporation grants.
- `POST /api/lmeve/set-corporation-active.php` changes registration status for site administrators. Disabling a corporation retains the stored grant and import history.

Existing installations need the nullable users.eve_owner_hash column. Initialize Schema checks for it. Read [the sign-in review](../../docs/SSO-REVIEW.md) before upgrading.

## SDE helpers

Connectivity's **Initialize Schema** action uses the saved application database account and creates missing tables in an existing database. That account needs `CREATE`, `ALTER`, and ordinary data permissions on the selected database. **Update SDE Data** uses the same account with access to `EveStaticData`; **Clear All Data** uses the separately configured database admin account. The production build includes the SQL schema and SDE import script used by these actions. `GET /api/db-admin-actions.php?action=sde-status` returns the current import status and recent log lines to site admins.

- `POST /api/sde/get-type-names.php` `{ typeIds: number[] }` → `{ ok, rows: [{ typeID, typeName }] }` (batched)
- `GET /api/sde-latest.php`, `GET /api/app-metrics.php` — operational probes

Notes:
- All endpoints return `{ ok: boolean, ... }`; expected errors are HTTP 200 with an `error` message unless a hard failure.
- All non-auth-flow APIs require the `LMEVESESSID` server session. Database credentials and database names come only from server-side settings — never from client payloads (except explicit administrator connection tests and validated settings changes).
