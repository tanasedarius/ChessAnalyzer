# Backend image: FastAPI + Stockfish, self-contained.
#
# Build context is the REPO ROOT (see docker-compose.yml), because the image
# needs the committed puzzle DB from data/ as well as backend/.
#
#   docker build -f backend/Dockerfile -t chessanalyzer-backend .
FROM python:3.12-slim

# Stockfish from Debian's repos (bookworm ships 17.x), so nobody has to install
# an engine on the host. Debian puts the binary in /usr/games, which is NOT on
# Docker's default PATH — hence both the PATH addition and the absolute
# STOCKFISH_PATH below.
RUN apt-get update \
    && apt-get install -y --no-install-recommends stockfish \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY backend/app ./app

# The committed puzzle DB is baked in READ-ONLY at its own path, deliberately
# outside /data. /data is a named volume for the mutable app DB; if the puzzle DB
# lived there too, the volume would mask it on first run and then pin a stale
# copy forever.
COPY data/puzzles.db /puzzles/puzzles.db

ENV STOCKFISH_PATH=/usr/games/stockfish \
    PATH="/usr/games:${PATH}" \
    APP_DB_PATH=/data/app.db \
    PUZZLE_DB_PATH=/puzzles/puzzles.db \
    PYTHONUNBUFFERED=1

# Created here so the directory exists even before the volume is attached.
RUN mkdir -p /data

EXPOSE 8000

# No curl in the slim image, so probe with the interpreter we already have.
HEALTHCHECK --interval=10s --timeout=5s --start-period=10s --retries=6 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=3)" \
    || exit 1

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
