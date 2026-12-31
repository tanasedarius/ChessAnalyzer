"""FastAPI application entrypoint.

Run with:  uvicorn app.main:app --reload  (from the backend/ directory)
"""
from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .config import get_settings
from .db import init_db
from .routers import analysis, explain, games, puzzles, settings
from .services.engine import shutdown_pool


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Startup: create DB schema if missing.
    init_db()
    yield
    # Shutdown: terminate any Stockfish processes so none leak.
    shutdown_pool()


app = FastAPI(title="Chess Analyzer", version="1.0.0", lifespan=lifespan)

_settings = get_settings()
app.add_middleware(
    CORSMiddleware,
    # Allow the Vite dev origin plus localhost variants.
    allow_origins=[
        _settings.frontend_origin,
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(games.router)
app.include_router(analysis.router)
app.include_router(explain.router)
app.include_router(puzzles.router)
app.include_router(settings.router)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
