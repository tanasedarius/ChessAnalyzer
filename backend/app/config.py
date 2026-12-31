"""Application configuration loaded from environment / .env file.

Settings here are process-level defaults. Some of them (Gemini key, Stockfish
path, analysis depth, default username) can be overridden at runtime through the
Settings screen, which stores values in the app DB. The resolution helpers in
`app.services.settings_service` merge DB overrides over these defaults.
"""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

# Repository root = two levels up from this file (backend/app/config.py).
BACKEND_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = BACKEND_DIR.parent


class Settings(BaseSettings):
    """Environment-backed settings with sensible local defaults."""

    model_config = SettingsConfigDict(
        env_file=str(REPO_ROOT / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    stockfish_path: str = "stockfish"
    gemini_api_key: str = ""
    gemini_model: str = "gemini-3-flash-preview"
    analysis_depth: int = 18

    app_db_path: str = "data/app.db"
    puzzle_db_path: str = "data/puzzles.db"

    frontend_origin: str = "http://localhost:5173"

    def resolve_path(self, p: str) -> Path:
        """Resolve a possibly-relative DB path against the repo root."""
        path = Path(p)
        if not path.is_absolute():
            path = REPO_ROOT / path
        return path


@lru_cache
def get_settings() -> Settings:
    return Settings()
