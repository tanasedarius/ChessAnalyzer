# Chess Analyzer

A local, single-user web app to analyze your chess.com games with Stockfish,
explain moves with a free AI (Google Gemini), and train on Lichess puzzles.
Runs entirely on `localhost`, free to run, nothing deployed.

- **Frontend:** React + TypeScript + Vite, `react-chessboard`, `chess.js`.
- **Backend:** Python + FastAPI + `python-chess` + Stockfish (UCI) + SQLite.
- **Databases:** SQLite — a mutable app DB (`data/app.db`, gitignored) and a
  committed puzzle DB (`data/puzzles.db`).

---

# Easy: run with Docker (any OS)

**The simplest way to run Chess Analyzer — nothing to install except Docker.**
Everything (Python, Node, Stockfish, the 5,000-puzzle database) is inside the
containers. Works the same on Windows, macOS and Linux.

### 1. Install Docker Desktop
<https://www.docker.com/products/docker-desktop/> — install it and start it.
Wait until its whale icon says it is running.

### 2. Get the project
Either `git clone https://github.com/tanasedarius/ChessAnalyzer.git`, or use
GitHub's green **Code → Download ZIP** button and unzip it.

### 3. Add your AI key (optional)
In the project folder, make a copy of `.env.example` and name the copy `.env`.

- On Windows, right-click `.env.example` → Copy, then Paste, then rename to
  `.env` (if Windows hides extensions, enable *View → File name extensions*).

Open `.env` in Notepad and paste a **free** Gemini key after `GEMINI_API_KEY=`:

```
GEMINI_API_KEY=your-key-here
```

Get one at <https://aistudio.google.com/apikey> (free, no card needed).
**You can skip this entirely** — leave it blank or don't create `.env` at all.
Everything works without a key; only the "Explain this move" button is disabled.

The key stays in *your* `.env`, which is gitignored and never committed — each
person who runs this fills in their own (or none).

### 4. Start it

**One-click launch (easiest)**

- **Windows:** double-click **`start.bat`**. It starts the app in the
  background, waits until it is ready, and opens it in your browser. When you
  are done, double-click **`stop.bat`**. That is the whole routine — no
  terminal to keep open.
- **Linux / macOS:** run **`./start.sh`**, and **`./stop.sh`** to stop. Same
  behaviour: detached, waits for the app, then opens your browser.
- **Linux app-menu icon:** run `./install-desktop-entry.sh` once and "Chess
  Analyzer" appears in your application menu with an icon, launching without a
  terminal. Remove it again with `./install-desktop-entry.sh --uninstall`.
  (Prefer to do it by hand? Edit the `Exec=` and `Icon=` paths in
  `ChessAnalyzer.desktop` to point at your clone, then copy it to
  `~/.local/share/applications/`.)

> The **first** launch builds the images: a few hundred MB and several minutes.
> Every launch after that takes a few seconds.

**Manual (the fallback, and what those scripts run for you)**

Open a terminal **in the project folder** (on Windows: right-click the folder →
*Open in Terminal*, or in Explorer type `cmd` in the address bar) and run:

```bash
docker compose up --build     # first time
docker compose up             # every time after that
```

### 5. Open the app
<http://localhost:8080>

(`start.bat` / `start.sh` open this for you.)

That's it. To stop it: double-click `stop.bat`, run `./stop.sh`, or press
`Ctrl+C` in the terminal you started it from.

> The first build downloads a few hundred MB and takes several minutes. Later
> starts take a few seconds. Your imported games, analysis and puzzle progress
> live in a Docker volume, so they survive restarts; `docker compose down -v`
> would erase them.

---

# Developers: native setup (Arch Linux / CachyOS)

Prefer running the servers directly? Follow the sections below.

---

## 1. Prerequisites (Arch Linux / CachyOS)

Install Stockfish, Python, and Node:

```bash
sudo pacman -S stockfish python nodejs npm
```

The Stockfish binary lands on your `PATH` as `stockfish` (usually
`/usr/bin/stockfish`). Confirm:

```bash
which stockfish && stockfish --help | head -1
```

If you keep Stockfish elsewhere, set `STOCKFISH_PATH` (see below) or enter the
absolute path in the in-app **Settings** screen.

---

## 2. Configuration

```bash
cp .env.example .env
```

`.env` keys (every one has a working default except the optional Gemini key):

| Key | Default | Purpose |
| --- | --- | --- |
| `STOCKFISH_PATH` | `stockfish` | Path to the Stockfish binary. |
| `GEMINI_API_KEY` | *(empty)* | Optional. Enables AI move explanations. |
| `GEMINI_MODEL` | `gemini-3-flash-preview` | Gemini model for explanations. |
| `ANALYSIS_DEPTH` | `18` | Default Stockfish search depth. |
| `APP_DB_PATH` | `data/app.db` | Mutable app database. |
| `PUZZLE_DB_PATH` | `data/puzzles.db` | Committed puzzle database. |
| `FRONTEND_ORIGIN` | `http://localhost:5173` | CORS origin. |

### Free Gemini API key (optional)

AI explanations use the Gemini free tier. To enable them:

1. Go to **https://aistudio.google.com/apikey** and sign in with a Google account.
2. Click **Create API key** (free tier, no billing needed).
3. Paste it either into `.env` as `GEMINI_API_KEY=...` **or** into the app's
   **Settings** screen (stored in the local app DB, never committed).

Without a key, everything works except the "Explain this move" button, which is
disabled with a tooltip.

**Model note:** the default is `gemini-3-flash-preview`, picked after testing
against current free-tier keys. `gemini-flash-latest` works but is a rolling
alias that intermittently returns 503 "high demand"; `gemini-2.0-flash` and
`gemini-2.5-flash-lite` now 404. Pick a model in the Settings screen or via
`GEMINI_MODEL`.

These are "thinking" models, so the client disables the thinking budget and
allows a larger output cap — otherwise they spend the whole allowance on hidden
reasoning and return empty text. Some models reject that flag with a 400, so the
client retries once without it. Transient 503s and connection errors are retried
up to 3 times with backoff; quota (429) and auth (401/403) errors surface at
once.

---

## 3. Backend

```bash
cd backend
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload
```

- Serves on **http://localhost:8000**.
- The SQLite schema is auto-created on first run.
- Health check: `curl http://localhost:8000/api/health` → `{"status":"ok"}`.
- API docs (FastAPI): http://localhost:8000/docs

### Running tests

```bash
cd backend
pip install -r requirements-dev.txt    # pytest; NOT needed to run the app
python -m pytest
```

The suite covers the correctness-critical math: move classification (the label
ladder, the Book window, the Brilliant/Great gates, and that a White blunder and
a mirrored Black blunder classify identically), the accuracy formulas, phase
detection, the accuracy → estimated-strength curve, and the mate-score
encoding.

It is deliberately **offline and engine-free** — every position is built with
python-chess and the scoring functions are called directly, so no Stockfish
binary and no network are needed. Run it before and after changing anything in
`app/services/classification.py` or `app/services/engine.py`.

---

## 4. Frontend

```bash
cd frontend
npm install
npm run dev
```

Open **http://localhost:5173**. Vite proxies `/api/*` to the backend on `:8000`,
so run both processes at once (two terminals).

---

## 5. Puzzles

The puzzle DB (`data/puzzles.db`, ~5,000 puzzles) is **committed**, so puzzles
work out of the box — you do not need to run the import.

To refresh/rebuild it from the latest Lichess dump:

```bash
# from the repo root, with the backend venv active (needs httpx + zstandard)
python scripts/import_puzzles.py            # download + import ~5000 puzzles
python scripts/import_puzzles.py --limit 8000
python scripts/import_puzzles.py --input /path/to/lichess_db_puzzle.csv.zst
python scripts/import_puzzles.py --keep-download   # keep the raw .zst
```

The script downloads `lichess_db_puzzle.csv.zst`, decompresses it on the fly,
filters to a spread of ratings across categories (Opening, Middlegame, Endgame,
Mate, Fork, Pin, Skewer, Discovered Attack), and rewrites `data/puzzles.db`.

**Data source & license:** puzzles come from the
[Lichess puzzle database](https://database.lichess.org/#puzzles), released under
the **Creative Commons CC0** (public domain) license. Thanks, Lichess.

---

## 6. Using the app

- **Games:** enter your chess.com username, import the latest month or the last
  three months in one click (page to older months with the dropdown), then click
  a game to open the analyzer. Filter the loaded list by result, time class or
  whether it has been analysed.
- **Analyzer:** click **Analyze with Stockfish** to run full-game analysis
  (eval bar, eval graph, per-move classification, accuracy, summary). Navigate
  with the buttons or the keyboard:
  - **←/→** previous/next move, **↑/↓** jump to start/end, **F** flip,
    **Space** start/pause auto-play. Press **?** for the full list.
  - Click any move in the list to jump to it. **Flip** rotates the board.
  - **Explore:** drag pieces to play your own line off any position; the engine
    evaluates it live. **Back to game** returns to the real game (your
    exploration never touches the cached analysis).
  - **⚙ Analysis:** best/second-best move arrows, move-type icons, the eval bar,
    explore depth and auto-play speed. The same panel is on the puzzle board.
  - **Explain this move:** on-demand Gemini explanation (needs a key), cached.
- **Puzzles:** pick a category, solve the line move by move, track your local
  rating per category and overall.
- **Settings:** default username, analysis depth, Stockfish path, Gemini key,
  puzzle difficulty window, plus "test connection" for Stockfish and Gemini.
- **Keyboard:** press **?** anywhere for the shortcut list.

---

## 7. Customization (Settings screen)

Every preference below lives in the app DB's generic `settings` table, so it
survives a restart. Defaults reproduce the app's original behaviour exactly, so
an untouched install looks and behaves as it always did.

**Appearance**
- *App theme*: `Dark` (default), `Midnight`, `Slate`. Implemented as CSS
  variable sets in `frontend/src/styles.css` keyed on `data-theme`, so adding a
  theme means adding one variable block.
- *Board theme*: `Green` (default), `Brown / Wood`, `Blue`, `Gray` — square
  colour pairs in `frontend/src/chess/boardTheme.ts`, applied to the analyzer
  and puzzle boards alike.
- *Show coordinates* and *Board animation speed* (0–600 ms).
- A live board preview sits beside these controls.

**Sound** — on/off plus a volume slider, with a "Test sound" button.
Effects cover move, capture, check, castle, promotion, game end, and puzzle
correct/wrong.

> **No audio files are shipped.** Every effect is synthesised at runtime with
> the Web Audio API (short oscillator envelopes in
> `frontend/src/audio/sounds.ts`). That means no asset licensing question at
> all, and in particular **none of chess.com's audio is used**. Sound starts
> only on a real user action, so nothing trips browser autoplay policies.

**Analyzer behaviour**
- *Best-move arrow default* — the analyzer's toolbar toggle still wins per game.
- *Auto-analyze on open* (default off) — starts Stockfish as soon as you open an
  unanalysed game.
- *Explore depth* (6–20, default 12) — depth used when you play your own moves
  on the analyzer board, including the move-type badge there.

**Puzzles** — the rating window plus a category filter controlling which
categories the "All" tab draws from.

**Piece sets** are not offered: `react-chessboard` bundles exactly one piece set
and its `customPieces` prop expects you to supply your own artwork, so a
selector would mean committing third-party piece images of uncertain licence.

---

## 8. Move classification — an approximation

chess.com's exact move-classification formula is **closed and unpublished**.
This app uses a **documented approximation** that mirrors chess.com's *labels*
exactly (Brilliant `!!`, Great `!`, Best, Excellent, Good, Book, Inaccuracy
`?!`, Mistake `?`, Blunder `??`, and Miss) but derives them from signals you can
compute from any engine:

- centipawn loss vs. the engine's best move,
- whether the move matches the engine's top choice,
- win-probability swing (a standard centipawn→win% logistic mapping),
- heuristics for Brilliant (a sound sacrifice that is still best) and Great
  (the only move that holds), and Miss (a strong idea thrown away).

All thresholds live in one tunable, commented module:
`backend/app/services/classification.py`. Accuracy % uses the standard
Lichess-style win%→accuracy mapping. Tune the thresholds freely; nothing else
hard-codes them.

---

## 9. Docker details

See [**Easy: run with Docker**](#easy-run-with-docker-any-os) at the top for the
step-by-step version. What the stack actually does:

| Service | Image | Port | Notes |
| --- | --- | --- | --- |
| `backend` | `python:3.12-slim` + Stockfish 17 | `8000` | API and engine. `/docs` for the OpenAPI UI. |
| `frontend` | built with Node, served by `nginx:alpine` | `8080` | Serves the built SPA and proxies `/api` to `backend`. |

- Stockfish is installed inside the backend image (Debian puts it at
  `/usr/games/stockfish`, which is **not** on Docker's default `PATH` — the
  image sets `STOCKFISH_PATH` to the absolute path).
- The committed puzzle DB is baked into the image at `/puzzles/puzzles.db`,
  deliberately outside `/data` so the volume cannot mask it.
- The app DB lives on the named volume `app-data` at `/data/app.db`.
- `docker-compose.yml` re-declares the path variables in `environment:` so that
  a `.env` copied from `.env.example` (which carries *host* paths) cannot break
  the container — `environment:` outranks `env_file:`.
- The frontend is a production build behind nginx rather than the Vite dev
  server: one port, no HMR websocket to misconfigure, and `/api` same-origin.

## 10. Project layout

```
start.sh / stop.sh       one-click launch + stop (Linux/macOS)
start.bat / stop.bat     one-click launch + stop (Windows, double-click)
install-desktop-entry.sh installs the app-menu entry + icon (Linux)
ChessAnalyzer.desktop    app-menu entry template (edit the paths, or use the installer)
assets/                  app icon (original artwork)
backend/     FastAPI app, Stockfish wrapper, chess.com + Gemini clients, SQLite
  app/
    services/   engine, chesscom, gemini, classification, analysis, puzzles, ...
    routers/    games, analysis, explain, puzzles, settings
  tests/        offline pytest suite for the scoring/classification math
frontend/    React + Vite app
  src/
    pages/         one per screen
    components/    shared UI; components/analyzer/ holds the analyzer's blocks
    hooks/         useExplore, useAutoPlay, useMatePlayback, navigation, prefs
    chess/         pgn, eval, arrows, board + classification palettes
  scripts/       check-theme-contrast.py (run after editing a theme)
scripts/     import_puzzles.py (one-time, re-runnable puzzle import)
data/        puzzles.db (committed) + app.db (created on first run, gitignored)
```

### Concurrency

Full-game analyses are capped at **2 at a time** (`MAX_CONCURRENT_ANALYSES` in
`app/services/analysis_service.py`), matching the Stockfish pool size
(`ENGINE_POOL_SIZE`). Extra requests are not rejected — they are marked running
at 0% and wait their turn, so the UI's existing progress polling carries them
through. The cap keeps simultaneous analyses from tying up the shared thread
pool that the interactive endpoints (explore, mate-line) depend on.

---

## 11. Credits & asset licenses

The app's own code aside, these bundled assets are third-party work, used under
the licenses below. **None of chess.com's assets (artwork, icons or audio) are
used anywhere in this project.**

### App icon
`assets/chess-analyzer.svg` (and the 256px PNG beside it) is original artwork
drawn for this project — a knight silhouette in the app's own board colours.
Not derived from any third-party piece set.

### Chess piece sets
Selectable under *Settings → Appearance → Piece set*. Files live in
`frontend/src/assets/pieces/<set>/`.

| Set | Author | License | Source |
| --- | --- | --- | --- |
| Default | react-chessboard | [MIT](https://github.com/Clariity/react-chessboard/blob/main/LICENSE) | Built into the library |
| Cburnett | Colin M.L. Burnett | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) | [Wikimedia Commons](https://commons.wikimedia.org/wiki/Category:SVG_chess_pieces) |
| Chessnut | Alexis Luengas | [Apache-2.0](https://github.com/LexLuengas/chessnut-pieces/blob/master/LICENSE.txt) | [chessnut-pieces](https://github.com/LexLuengas/chessnut-pieces) |
| Fantasy | Maurizio Monge | [MIT](https://github.com/maurimo/chess-art/blob/main/LICENSE) | [chess-art](https://github.com/maurimo/chess-art) |

The Cburnett SVGs were modified only by adding a `viewBox` and removing the
fixed pixel size, so they scale to any board size. CC BY-SA 3.0 permits
modification with attribution; no other change was made.

### Puzzles
Positions come from the [Lichess puzzle database](https://database.lichess.org/#puzzles),
released under **CC0** (public domain).

### Sound
No audio files are shipped. Every effect is synthesised at runtime with the Web
Audio API (`frontend/src/audio/sounds.ts`).

### Move classification icons
Drawn from scratch for this project (`frontend/src/components/ClassificationIcon.tsx`).
They echo chess.com's colour language but contain none of its artwork.

## 12. Troubleshooting

- **"Stockfish binary not found"** — install it (`sudo pacman -S stockfish`) or
  set the correct path in Settings; use the Test connection button.
- **"Network error: could not reach the backend"** — the FastAPI server isn't
  running on `:8000`.
- **chess.com "User not found" / rate limit** — check the username; wait a
  moment if rate-limited (the API is public and throttled).
- **No puzzles** — the committed `data/puzzles.db` is missing; run
  `python scripts/import_puzzles.py`.
```
