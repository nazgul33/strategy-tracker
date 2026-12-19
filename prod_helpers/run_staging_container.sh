#!/bin/bash
docker stop stratagy_tracker_staging
docker compose -f docker-compose.staging.yml --env-file .env.staging up -d --build
