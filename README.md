# Chess Analyzer

A local, single-user web app to analyze your chess.com games with Stockfish,
explain moves with a free AI (Google Gemini), and train on Lichess puzzles.
Runs entirely on `localhost`, free to run, nothing deployed.

- **Frontend:** React + TypeScript + Vite, `react-chessboard`, `chess.js`.
- **Backend:** Python + FastAPI + `python-chess` + Stockfish (UCI) + SQLite.
- **Databases:** SQLite — a mutable app DB (`data/app.db`, gitignored) and a
  committed puzzle DB (`data/puzzles.db`).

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

- **Games:** enter your chess.com username, import the latest month (page to
  older months with the dropdown), click a game to open the analyzer.
- **Analyzer:** click **Analyze with Stockfish** to run full-game analysis
  (eval bar, eval graph, per-move classification, accuracy, summary). Navigate
  with the buttons or the keyboard:
  - **←/→** previous/next move, **↑/↓** jump to start/end.
  - Click any move in the list to jump to it. **Flip** rotates the board.
  - **Explore:** drag pieces to play your own line off any position; the engine
    evaluates it live. **Back to game** returns to the real game (your
    exploration never touches the cached analysis).
  - **Explain this move:** on-demand Gemini explanation (needs a key), cached.
- **Puzzles:** pick a category, solve the line move by move, track your local
  rating per category and overall.
- **Settings:** default username, analysis depth, Stockfish path, Gemini key,
  puzzle difficulty window, plus "test connection" for Stockfish and Gemini.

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

## 9. Optional: one-command startup with Docker

A `docker-compose.yml` is included **(optional — not required)**. It builds a
backend image with Stockfish and a frontend dev server:

```bash
docker compose up --build
```

Set `GEMINI_API_KEY` in your environment or `.env` first if you want AI
explanations. The native setup above is the recommended path on Arch.

---

## 10. Project layout

```
backend/     FastAPI app, Stockfish wrapper, chess.com + Gemini clients, SQLite
  app/
    services/   engine, chesscom, gemini, classification, analysis, puzzles, ...
    routers/    games, analysis, explain, puzzles, settings
frontend/    React + Vite app (pages, components, api client, chess helpers)
scripts/     import_puzzles.py (one-time, re-runnable puzzle import)
data/        puzzles.db (committed) + app.db (created on first run, gitignored)
```

## 11. Troubleshooting

- **"Stockfish binary not found"** — install it (`sudo pacman -S stockfish`) or
  set the correct path in Settings; use the Test connection button.
- **"Network error: could not reach the backend"** — the FastAPI server isn't
  running on `:8000`.
- **chess.com "User not found" / rate limit** — check the username; wait a
  moment if rate-limited (the API is public and throttled).
- **No puzzles** — the committed `data/puzzles.db` is missing; run
  `python scripts/import_puzzles.py`.
```
