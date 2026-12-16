#!/bin/sh
# Copies the database to BACKUP_DIR while the app keeps running. Keeps the newest 14.
set -eu
cd "$(dirname "$0")"
docker compose exec -T api node dist/cli/backup.js /backups
