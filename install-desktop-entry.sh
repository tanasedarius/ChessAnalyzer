#!/usr/bin/env bash
#
# Put a "Chess Analyzer" entry in your application menu.
#
#   ./install-desktop-entry.sh              install (or update) it
#   ./install-desktop-entry.sh --uninstall  remove it
#
# Writes ChessAnalyzer.desktop to ~/.local/share/applications/ with the paths
# of THIS clone filled in, and installs the icon into the user icon theme. No
# root needed; nothing outside your home directory is touched.
set -euo pipefail

REPO_DIR="$(dirname "$(readlink -f "$0")")"
APP_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
ICON_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor/scalable/apps"
DESKTOP_FILE="$APP_DIR/ChessAnalyzer.desktop"
ICON_NAME="chess-analyzer"

say() { printf '%s\n' "$*"; }

refresh_caches() {
  # Both are best-effort: menus still pick the entry up without them, just not
  # always immediately.
  if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "$APP_DIR" >/dev/null 2>&1 || true
  fi
  if command -v gtk-update-icon-cache >/dev/null 2>&1; then
    gtk-update-icon-cache -q -t -f "${ICON_DIR%/scalable/apps}" >/dev/null 2>&1 || true
  fi
}

if [ "${1:-}" = "--uninstall" ]; then
  rm -f "$DESKTOP_FILE" "$ICON_DIR/$ICON_NAME.svg"
  refresh_caches
  say "Removed the Chess Analyzer menu entry."
  exit 0
fi

if [ ! -x "$REPO_DIR/start.sh" ]; then
  printf 'ERROR: %s\n' "start.sh is missing or not executable in $REPO_DIR" >&2
  printf '%s\n' "Run: chmod +x '$REPO_DIR/start.sh'" >&2
  exit 1
fi

mkdir -p "$APP_DIR" "$ICON_DIR"

# Icon into the user theme, so the entry can reference it by name and every
# menu/dock/switcher resolves it the normal way.
install -m 644 "$REPO_DIR/assets/$ICON_NAME.svg" "$ICON_DIR/$ICON_NAME.svg"

cat > "$DESKTOP_FILE" <<ENTRY
[Desktop Entry]
Type=Application
Version=1.0
Name=Chess Analyzer
GenericName=Chess Analysis
Comment=Analyze your chess.com games with Stockfish and train on puzzles
Exec=$REPO_DIR/start.sh
Icon=$ICON_NAME
Path=$REPO_DIR
Terminal=false
Categories=Game;BoardGame;
Keywords=chess;stockfish;analysis;puzzles;
StartupNotify=true
ENTRY
chmod 644 "$DESKTOP_FILE"

refresh_caches

say "Installed:"
say "  entry  $DESKTOP_FILE"
say "  icon   $ICON_DIR/$ICON_NAME.svg"
say "  runs   $REPO_DIR/start.sh"
say ""
say "Search your app menu for \"Chess Analyzer\"."
say "Remove it again with: $0 --uninstall"
