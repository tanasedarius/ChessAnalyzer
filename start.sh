#!/usr/bin/env bash
#
# Start Chess Analyzer and open it in the browser.
#
#   ./start.sh
#
# Starts the containers detached, waits until the app actually answers, then
# opens http://localhost:8080. Nothing stays attached to this shell, so it is
# safe to run from an app-menu launcher (see ChessAnalyzer.desktop).
#
# Stop it again with ./stop.sh
set -euo pipefail

APP_URL="http://localhost:8080"
# How long to wait for the app to come up. The first run has to build images,
# which can take several minutes on a slow connection.
WAIT_SECONDS=300

# Work from the repo, whatever directory we were launched from. readlink -f
# resolves a symlink, so a link to this script elsewhere still works.
cd "$(dirname "$(readlink -f "$0")")"

say() { printf '%s\n' "$*"; }

# Launched from the app menu there is no terminal to read, so failures also go
# to the desktop notification daemon when one is available.
fail() {
  printf 'ERROR: %s\n' "$*" >&2
  if command -v notify-send >/dev/null 2>&1; then
    notify-send -u critical "Chess Analyzer" "$*" || true
  fi
  exit 1
}

# --- Docker ---------------------------------------------------------------
if ! command -v docker >/dev/null 2>&1; then
  fail "Docker is not installed. Install Docker, then run this again."
fi

if ! docker info >/dev/null 2>&1; then
  fail "The Docker daemon is not running. Start it (sudo systemctl start docker) and try again."
fi

# Compose v2 is a docker subcommand; fall back to the old standalone binary.
if docker compose version >/dev/null 2>&1; then
  compose() { docker compose "$@"; }
elif command -v docker-compose >/dev/null 2>&1; then
  compose() { docker-compose "$@"; }
else
  fail "Docker Compose is not available. Install the compose plugin and try again."
fi

# --- Start ----------------------------------------------------------------
# `compose images -q` prints an image id per service once they are built and
# nothing at all before that, which is how we tell a first run from a later one
# without depending on the project (directory) name.
if [ -z "$(compose images -q 2>/dev/null || true)" ]; then
  say "First run: building the images. This downloads a few hundred MB and"
  say "takes several minutes. Later starts take a few seconds."
  compose up -d --build || fail "Build failed. Run 'docker compose up --build' here to see why."
else
  say "Starting Chess Analyzer…"
  compose up -d || fail "Could not start the containers. Run 'docker compose up' here to see why."
fi

# --- Wait for the app to answer -------------------------------------------
# Opening the browser immediately would land on a connection-refused page.
ready() {
  if command -v curl >/dev/null 2>&1; then
    curl -fsS -o /dev/null --max-time 3 "$APP_URL"
  elif command -v wget >/dev/null 2>&1; then
    wget -q -O /dev/null -T 3 "$APP_URL"
  else
    # No HTTP client: settle for the port accepting a connection.
    (exec 3<>/dev/tcp/localhost/8080) 2>/dev/null
  fi
}

say "Waiting for the app to be ready…"
waited=0
until ready; do
  if [ "$waited" -ge "$WAIT_SECONDS" ]; then
    fail "The app did not come up within ${WAIT_SECONDS}s. Check 'docker compose logs'."
  fi
  sleep 2
  waited=$((waited + 2))
done

# --- Open the browser ------------------------------------------------------
say "Opening in your browser: $APP_URL"
if command -v xdg-open >/dev/null 2>&1; then
  # Detached and silent: xdg-open can otherwise hold the terminal open for as
  # long as the browser lives.
  nohup xdg-open "$APP_URL" >/dev/null 2>&1 &
  disown || true
else
  say "Could not find xdg-open — open $APP_URL yourself."
fi

say "Chess Analyzer is running. Stop it with ./stop.sh"
