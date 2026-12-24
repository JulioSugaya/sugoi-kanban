# Running on the Raspberry Pi

For a 64-bit Pi on the home network. Devices on the home Wi-Fi open `https://<name>.<domain>`; nothing is reachable
from the internet. Two containers run: `caddy` (screens, certificate, port 443) and `api` (only reachable through Caddy).
Background and decisions: [design](../docs/superpowers/specs/2026-12-16-raspberry-pi-deployment-design.md).

Commands marked **Pi** run on the Pi over SSH, **Mac** on the Mac. Replace anything in `<...>`.

## 1. Home network

1. In the router, reserve the Pi's current address (DHCP reservation), so it never changes.
2. In the Cloudflare dashboard, open your domain's **DNS** records and add an `A` record: the name you want (for example
   `kanban`), the Pi's home address (`hostname -I` on the Pi shows it), and **DNS only** (grey cloud). With the orange
   cloud the app cannot open, because Cloudflare cannot reach an address inside the home.
3. In Cloudflare, under **My Profile > API Tokens**, create a custom token with the permissions **Zone / Zone / Read** and
   **Zone / DNS / Edit**, limited to this one domain. It is shown once; it goes only into `.env` on the Pi (step 4).
4. On a phone or computer on the Wi-Fi, check the name: `nslookup <name>.<domain>` must show the Pi's address. If it
   shows nothing, the router blocks names that point inside the home ("DNS rebind protection"): add an exception for
   the name.

## 2. Google

In the Google Cloud Console, open the OAuth client and **add** this redirect address, keeping the localhost one:

    https://<name>.<domain>/api/oauth/callback

Set the app's publishing status to **In production**, otherwise links are expected to expire after 7 days.

## 3. Docker (Pi)

On OpenMediaVault, install Docker with the **omv-extras** and **openmediavault-compose** plugins, so that
OpenMediaVault manages it. Otherwise follow https://docs.docker.com/engine/install/debian/. Check with:

    docker compose version

If `docker` needs `sudo`, use `sudo` for every `docker` command and script below.

## 4. The project (Pi)

    git clone https://github.com/JulioSugaya/sugoi-kanban.git
    cd sugoi-kanban/deploy
    cp .env.example .env && chmod 600 .env

Make one folder for the data and one for the backups, on two different disks. `1000` is the user inside the container.

    sudo install -d -o 1000 -g 1000 -m 700 /srv/<first-disk>/sugoi-kanban /srv/<second-disk>/sugoi-kanban-backups

Fill in `.env` (`nano .env`). Take the last five values from `api/.env` on the Mac. `TOKEN_KEY` must be the same one. Set `TZ` to your time zone, so daily tasks roll over at your midnight.

## 5. Move the data

**Mac:** stop the app (Ctrl+C in the API terminal), then copy the database:

    scp api/data/sugoi.db <user>@<pi-address>:/tmp/sugoi.db

**Pi:**

    sudo install -o 1000 -g 1000 -m 600 /tmp/sugoi.db /srv/<first-disk>/sugoi-kanban/sugoi.db
    rm /tmp/sugoi.db

From now on use only the Pi. The Mac keeps a separate, outdated copy.

## 6. Start (Pi)

    docker compose up -d --build     # the first build takes several minutes
    docker compose ps                # api must become "healthy"
    docker compose logs caddy        # look for "certificate obtained successfully"

Open `https://<name>.<domain>` from a phone, log in with your usual username, and check the board and accounts. Then
restart the Pi and check that the app and the media server come back by themselves.

To add a person's login: `docker compose exec api node dist/cli/add-user.js <username>`. Everyone sees and edits the
same board, calendars and linked Google accounts.

## 7. Nightly backup (Pi)

    ./backup.sh
    echo "30 3 * * * root $PWD/backup.sh 2>&1 | logger -t sugoi-backup" | sudo tee /etc/cron.d/sugoi-kanban

The newest 14 copies are kept. See results with `journalctl -t sugoi-backup`.

**Store `TOKEN_KEY` in a password manager.** Without it the Google links in a backup cannot be read.

To restore: `docker compose stop api`, copy a backup over `sugoi.db` as in step 5, then `docker compose start api`.

## Updating (Pi)

    ./update.sh

It backs up first, then installs the latest version from GitHub. The database upgrades itself when the new version starts; there is
nothing to migrate by hand.

## When something is wrong

| What you see | Check |
| --- | --- |
| The name does not open at all | Is the device on the home Wi-Fi? `nslookup <name>.<domain>` (step 1) |
| Works only with the VPN off on a phone | Allow local network access in the VPN app |
| No device can connect while the Pi uses a VPN | Allow local network access on the Pi too (NordVPN calls it LAN Discovery) |
| Certificate warning | `docker compose logs caddy`; does `CLOUDFLARE_API_TOKEN` have both permissions from step 1? |
| "expected 1 zone, got 0" in the Caddy log | Does the token cover this domain? If so, add `resolvers 1.1.1.1` below the `dns` line in `Caddyfile`, then `docker compose up -d --build` |
| `redirect_uri_mismatch` from Google | The address in step 2 must match exactly |
| "bind source path does not exist" | A folder from step 4 is missing, or its disk is not mounted |

## Going back

**Pi:** `docker compose down`. The data and backups stay in their folders. **Mac:** start the app as before, after copying
the Pi's `sugoi.db` back to `api/data/` if you want the latest data.
