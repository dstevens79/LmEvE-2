# LMeve 2 sign-in and ESI review

14 December 2026 · Bionic Web Host (.210) and MySQL (.220)

## What was going wrong

The “first login” message appeared after PHP had already exchanged the code, saved the pilot and created a session. React was checking the cookie. The callback had a second copy of the misleading wording. Neither screen measured how long a first login should take.

The larger issue was a shared write to the pilot token columns. Basic login could erase personal consent. Corporation registration could leave the same rotating refresh token in two stores. An older browser exchange still existed, and the Members account editor could report a successful link or deletion after only changing browser storage.

On the VM, the shared PHP cleanup interval was 24 minutes while LMeve expected a 12-hour session. The old signed OAuth request could also be accepted outside the browser that started it. Merely clearing the session copy did not invalidate the signed copy.

Two later EVE callbacks returned success. Only the second had a follow-up session read, which also succeeded. That points to a possible browser startup or stale app problem. The logs alone cannot establish why the first page stopped. The current homepage and authenticated entry both use no-store. An already open tab still needs to reload.

## Data after login

The corporation worker imports data to MySQL. The shared [page cache](../src/lib/page-cache.ts) keeps successful reads for 15 seconds within the current user and corporation. Concurrent reads share one request. Refresh skips completed entries and the sync monitor clears the cache when sync results change. Session and service checks stay separate from page data.

Personal Assets reads the authorized pilot’s last saved inventory. **Sync from EVE** replaces the snapshot only after successful retrieval. The database needs the pilot_asset_snapshots table in the current schema. Name lookups use local cached names, corporation members and EVE static data. Unknown private locations may still appear as IDs.

## Comparison with original LMeve

I reviewed roxlukas/lmeve at commit f839ae856b9aaeeb6774323bb51001aff965bd2e.

- [Original sign-in](https://github.com/roxlukas/lmeve/blob/f839ae856b9aaeeb6774323bb51001aff965bd2e/wwwroot/ssologin.php#L55-L103) requires a known linked character, checks ownership and establishes a site session.
- [Adding an ESI key](https://github.com/roxlukas/lmeve/blob/f839ae856b9aaeeb6774323bb51001aff965bd2e/wwwroot/ssologin.php#L105-L151) is a separate action. It compares granted scopes and stores a renewable key.
- [Token and ownership functions](https://github.com/roxlukas/lmeve/blob/f839ae856b9aaeeb6774323bb51001aff965bd2e/include/ssofunctions.php#L45-L132) handle rotation and character transfers. The [poller](https://github.com/roxlukas/lmeve/blob/f839ae856b9aaeeb6774323bb51001aff965bd2e/bin/poller-esi.php#L47-L61) imports data independently.

LMeve 2 keeps that separation and allows new pilots to sign in before a corporation is tracked. Basic sign-in requests the corporation-roles scope for in-game permissions. New accounts start as corp_member. The database controls site assignments. A verified CEO or Director has leadership rights within the pilot's corporation. Site administration controls installation credentials and offline accounts. The current CEO must authorize corporation imports.

## What each action does

| Action | Required proof | Result |
| --- | --- | --- |
| Local sign-in | Offline maintenance or active database account | Browser session. Offline maintenance remains available during database setup. |
| Basic EVE sign-in | Browser request, verified pilot and owner | Create or update the pilot. Preserve separate personal consent. No registration or import. |
| Link EVE pilot | Unlinked numeric local account and EVE proof | Preserve user ID and role. For an external invitation, clear the temporary password and mark the invitation linked. |
| Personal assets or Update Permissions | Consent from the signed-in pilot | Store personal tokens and scopes on users. Assets-only requests two scopes. Enhanced requests five. |
| Register or renew Corporation ESI | Current CEO, all eleven scopes and renewable token | Commit corporation skeleton, separate grant and one batch of enabled jobs together. Start the worker after commit. |
| Reload | Browser cookie and active account | Refresh the site session, then load corporation metadata independently. No EVE token refresh. |
| Logout | Sign out in the app | End the browser session. Scheduled work continues. |

[CCP’s SSO documentation](https://developers.eveonline.com/docs/services/sso/) describes the code exchange and token lifetimes. The LMeve session has its own lifetime.

## Request handling

1. [Start](../public/api/auth/esi/start.php) checks the configured client and database schema. A LAN sign-in visits the public start endpoint before EVE. Begin manual account linking and signed-in permission changes on the public host.
2. [Session helpers](../public/api/_lib/session.php) hold one pending request per browser for 15 minutes. Starting another replaces the previous one. GET displays progress. POST consumes the request before exchange. Cancellation also consumes it.
3. [Callback](../public/api/auth/esi/callback.php) releases the session lock during EVE network calls, verifies identity and token claims, then confirms the request is still current before writing. A timeout can occur after commit, so check the account before repeating registration.
4. [Identity](../public/api/_lib/esi-identity.php) checks character and corporation. CEO registration skips optional enrichment. Ordinary sign-in uses cached alliance names and fetches titles only for applicable mappings. If the character profile is unavailable, sign-in can proceed without corporation access. The prior profile stays in the database. Registration requires a positive CEO check.
5. [Pilot persistence](../public/api/_lib/pilot-login.php) locks the account and checks ownership. Basic sign-in discards its temporary credentials. Corporation credentials go to corporation_esi_grants. Personal refresh is serialized by character. Both rotation paths check that the previous refresh token still matches before replacing it.
6. After the callback, [the entry page](../public/api/auth/enter.php) checks the browser cookie and returns the current app with only approved account fields. [React](../src/lib/auth-provider.tsx) consumes that identity without a second request. The ordinary homepage checks the session once. Late checks cannot overwrite a new login or logout. [App](../src/App.tsx) opens the dashboard for a pilot and the ESI controls for corporation setup. Members and Settings use the same [database account controls](../src/components/settings/PermissionsTab.tsx).
7. Session files use a private directory with a 12-hour application limit. Browser closure or a shorter configured inactivity timeout may end a session sooner. Protected API activity rechecks database accounts after 60 seconds. Ordinary homepage reloads force an account check. EVE roles are refreshed on sign-in.

## Verification and remaining work

- The production build and 21 frontend tests passed. Strict TypeScript checking still lists 22 pre-existing errors across notifications, settings, killmails, blueprints and data services. The production build skips full type checking.
- [CLI regression checks](../tests/sso.php) passed on the VM with temporary tables based on the installed schema. They cover single use, expiry, manual links, preserved roles, ownership changes, disabled pilots, grant separation, profile failure, nine deduplicated jobs and rollback.
- An isolated callback harness used simulated EVE replies for pilot and CEO success, wrong pilot, wrong CEO, missing scopes and disabled-session rejection. Browser tests used simulated signed-in responses for startup, retry, renewal controls and navigation. Both live origins passed cancellation, wrong-browser and replay rejection and generated the expected EVE requests. No real EVE authorization code was redeemed.
- The nine enabled jobs had successful last runs. The historical killmail failure belongs to a disabled job. The stored grant lacks esi-corporations.read_divisions.v1 and esi-corporations.track_members.v1. After CEO approval, check Data Sync for the new batch, division names and member tracking rows.
- **Highest deployment priority** — the public origin still uses HTTP. Configure HTTPS for the entire site with a trusted certificate and update LMEVE_PUBLIC_URL and the EVE application callback together. See [OWASP session guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html). New Apache sign-in records omit queries and referrers. Existing log history was left intact.
- **Follow-up** — leadership can change while a session is open. Add a background membership and role recheck for faster in-game revocation. Grants remain in database token columns, so restrict database and backup access. An owner mismatch blocks sign-in pending administrator review.
- **Upgrade note** — existing databases need users.eve_owner_hash. The installer and Initialize Schema cover this migration. Existing rows without a fingerprint bind on their next verified sign-in. On this deployment the pilot and corporation grants agreed on ownership, so the existing pilot was bound during deployment. The migration preserved roles, grants and imported data.
