#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
docker compose -f docker-compose.staging.yml --env-file .env.staging up -d --build
prod_helpers/print_server_start.sh docker-compose.staging.yml .env.staging
