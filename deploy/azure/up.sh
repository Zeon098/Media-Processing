#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../.."

if [[ ! -f .env ]]; then
  echo "Create .env from .env.azure.example before deploying." >&2
  exit 1
fi

if ! grep -Eq '^APP_DOMAIN=[A-Za-z0-9.-]+\.[A-Za-z]{2,}$' .env; then
  echo "Set APP_DOMAIN to a real DNS name in .env." >&2
  exit 1
fi

if ! grep -Eq '^APP_PASSWORD=[[:xdigit:]]{64}$' .env; then
  echo "Set APP_PASSWORD to 64 hex characters (for example: openssl rand -hex 32)." >&2
  exit 1
fi

if ! grep -Eq '^POSTGRES_PASSWORD=[[:xdigit:]]{64}$' .env; then
  echo "Set POSTGRES_PASSWORD to 64 hex characters (for example: openssl rand -hex 32)." >&2
  exit 1
fi

chmod 600 .env
compose=(docker compose -f docker-compose.yml -f deploy/azure/docker-compose.yml)
"${compose[@]}" config --quiet
"${compose[@]}" build api
"${compose[@]}" up -d --no-build api worker1 worker2 db redis caddy
