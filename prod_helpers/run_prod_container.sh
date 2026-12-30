#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
prod_helpers/print_server_start.sh docker-compose.prod.yml .env.prod
