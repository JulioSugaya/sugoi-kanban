#!/bin/sh
# Backs up, then installs the latest version from GitHub. The old version keeps running until the new one is built.
set -eu
cd "$(dirname "$0")"
./backup.sh
git pull --ff-only
docker compose build --pull
docker compose up -d
docker compose ps
