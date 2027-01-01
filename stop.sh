#!/usr/bin/env bash
#
# Stop Chess Analyzer.
#
#   ./stop.sh
#
# Stops and removes the containers but KEEPS the data volume, so imported
# games, analysis results, settings and puzzle progress are all still there
# next time. (Only `docker compose down -v` would erase them.)
set -euo pipefail

cd "$(dirname "$(readlink -f "$0")")"

say() { printf '%s\n' "$*"; }

fail() {
  printf 'ERROR: %s\n' "$*" >&2
  if command -v notify-send >/dev/null 2>&1; then
    notify-send -u critical "Chess Analyzer" "$*" || true
  fi
  exit 1
}

if ! command -v docker >/dev/null 2>&1; then
  fail "Docker is not installed, so there is nothing to stop."
fi

if ! docker info >/dev/null 2>&1; then
  fail "The Docker daemon is not running, so there is nothing to stop."
fi

if docker compose version >/dev/null 2>&1; then
  compose() { docker compose "$@"; }
elif command -v docker-compose >/dev/null 2>&1; then
  compose() { docker-compose "$@"; }
else
  fail "Docker Compose is not available."
fi

say "Stopping Chess Analyzer…"
compose down || fail "Could not stop the containers. Try 'docker compose down' here."
say "Stopped. Your games, analysis and puzzle progress are kept."
