# LMeve 2

LMeve 2 helps EVE Online corporations assign manufacturing and planetary work, confirm deliveries and track monthly pilot payouts. It also tracks members, assets, wallet activity, sales and buyback contracts.

## One-line install

Run this command in a terminal on the Ubuntu or Debian machine where you want to install LMeve 2.

```bash
curl -fsSL https://raw.githubusercontent.com/dstevens79/LmEvE-2/main/install.sh | sudo bash
```

The command downloads the source and opens the local installer. Choose a setup, review the plan and type `APPLY` to begin.

1. **Web + SQL** installs both on this machine.
2. **Web + remote SQL** connects to an existing database or sets one up over SSH.
3. **SQL only** prepares this machine for a separate web host.

## First sign-in

Sign in as `admin` with the password you chose during setup. Verify the database connection under **Settings → Connectivity**, then configure EVE SSO. Sign in with your CEO pilot to register the corporation and check the first sync.

## Upgrading

Back up the database and server settings, then pause the poller. Run the same command and select **Update**. Update SQL before the web app. On older installations, run **Settings → Connectivity → Initialize Schema** before resuming sync.

## Project guide

- **Manufacturing and PI** — Assign work to pilots and track deliveries.
- **Payouts** — Review monthly earnings and record payments. Each corporation can opt into paying only for confirmed assignments.
- **ESI** — Pilots choose their personal permissions separately from the corporation’s access.

Inspired by the original LMeve. This project is independent of CCP Games.
