# Raspberry Pi deployment: design

Status: approved on 2026-12-16; DuckDNS replaced by the owner's own domain at Cloudflare the same day. The guide is in [deploy/README.md](../../../deploy/README.md).

## Intent

Run the app for the household on the Raspberry Pi that is already the media server, reachable from any device on the
home Wi-Fi, without disturbing the media server or opening the home network to the internet.

## What we know

- Pi: 64-bit, with memory and disk space to spare. No Docker yet.
- Port 80 is taken by the media server's admin page, so the app uses only 443.
- The Pi and some phones may use a VPN.
- The production build of the API was tried on a Mac: it starts with `node dist/server.js` and used about 170 MB.
- Google accepts only `https://` names or `localhost` as a sign-in return address, never a plain IP address.
- The database is one SQLite file, so exactly one copy of the app may run.

## Approaches

- **Docker Compose (recommended):** pinned versions, automatic restart, removable without a trace. Needs Docker installed.
- **Node and Caddy installed directly:** lighter, but their versions and a custom Caddy build are maintained by hand.
- **Kubernetes (k3s):** made for several machines or copies; adds load and upkeep with no gain on one Pi. Rejected.

Access: **home Wi-Fi only (picked by the user)**. Tailscale was dropped because phones allow one VPN at a time and the
household may already use one. Publishing the app through Cloudflare's proxy was dropped because it is not
needed; Cloudflare only provides the name.

## Design

    phone on Wi-Fi -- https://<name>.<domain> --> Pi: Caddy :443 --+-- screens (static files)
                                                                   +-- /api --> API on 127.0.0.1:3000 --> SQLite

- **Two containers.** `caddy` holds the built screens and the certificate. `api` runs the compiled API on Node 22 as a
  non-root user.
- **Host networking** for both. The API keeps listening on 127.0.0.1 only, so it is reachable only through Caddy, and
  a VPN's firewall has no separate Docker network to interfere with.
- **Address and certificate.** A name in the owner's Cloudflare domain points to the Pi's home address (DNS only,
  not proxied). Caddy, built with the Cloudflare module, gets and renews a
  Let's Encrypt certificate through DNS, so no router port is opened.
- **Data.** The database lives in a folder on the Pi outside the containers, so updates never touch it.
- **Secrets.** `deploy/.env` on the Pi, readable only by its owner and ignored by git.
- **Backups.** Every night a consistent copy of the database goes to a disk other than the SD card; the last 14 are
  kept. `TOKEN_KEY` is stored separately, in a password manager: a backup is useless without it.
- **Updates.** One script: pull from GitHub, rebuild, restart.

## Changes to the app

- Trust the visitor address passed on by Caddy, from this machine only. Without it everyone shares one address, and one
  person's five wrong passwords would lock that username for the whole household for 15 minutes.
- A backup command.
- New `deploy/` folder: Dockerfiles, Compose file, Caddyfile, example settings, update script, guide.

## Steps

1. **Check the Pi:** ports 80 and 443 free, system version, disks, VPN settings.
2. **Build and test on the Mac:** the app changes, test-first, then both containers.
3. **Prepare the home network:** fixed address for the Pi in the router; create the Cloudflare record and
   API token; confirm a phone on Wi-Fi can resolve the name.
4. **Prepare Google:** add `https://<name>.<domain>/api/oauth/callback` next to the localhost address, and publish
   the app to Production so links are not expected to expire after 7 days.
5. **Install on the Pi:** Docker, the project, the settings; start with an empty database and open the page.
6. **Move the data:** stop the app on the Mac, copy the database and the same `TOKEN_KEY`, start, and check that
   accounts, calendars and tasks are there. The Mac copy stays unused as a fallback.
7. **Prove it:** log in from a phone, move a task, link an account, restart the Pi, restore one backup to a test file,
   and confirm the media server still works.

To undo at any point: stop the containers and start the app on the Mac again.

## Risks

- A VPN can block other devices at home. The media server presumably works with it already, so the same setting
  should cover this app; step 1 confirms it.
- Some routers refuse names that point to a home address. Found in step 3; fixed by a router exception.
- The Cloudflare token can change the domain's DNS records. It is limited to that one domain and stays in `deploy/.env`.
- The Mac and the Pi must not both be used afterwards: each would have its own database and they would drift apart.

## Non-goals

Access from outside the home; high availability; moving the media server into containers; automatic updates.
