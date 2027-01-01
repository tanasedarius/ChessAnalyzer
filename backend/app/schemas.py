"""Pydantic response/request models for the API."""
from __future__ import annotations

from pydantic import BaseModel


# --------------------------------------------------------------------------- #
# Games
# --------------------------------------------------------------------------- #
class ImportRequest(BaseModel):
    username: str
    year: int | None = None
    month: int | None = None
    # When set (and > 1), import the most recent N month archives instead of a
    # single month. `year`/`month` are ignored in that case.
    months: int | None = None


class ImportFailure(BaseModel):
    """One month that could not be imported, in a multi-month run."""

    archive: str  # "2024/06"
    error: str


class ArchiveInfo(BaseModel):
    year: int
    month: int
    label: str  # "2024-06"


class GameSummary(BaseModel):
    id: str
    url: str
    white: str
    black: str
    white_rating: int
    black_rating: int
    user_color: str
    user_result: str
    result_raw: str
    time_class: str
    time_control: str
    end_time: int
    archive: str
    eco: str
    opening_name: str
    analysis_status: str
    user_accuracy: float | None


class ImportResponse(BaseModel):
    username: str
    # The month imported, or the newest one in a multi-month run.
    archive: str
    imported: int
    total: int
    games: list[GameSummary]
    # Months successfully imported, newest first. One entry for a single month.
    archives: list[str] = []
    # Months that failed, so a partial import can say exactly what is missing
    # instead of throwing the whole run away.
    failed: list[ImportFailure] = []


# --------------------------------------------------------------------------- #
# Analysis
# --------------------------------------------------------------------------- #
class MoveDTO(BaseModel):
    ply: int
    move_number: int
    color: str
    san: str
    uci: str
    fen_before: str
    fen_after: str
    eval_before: int
    eval_after: int
    cpl: int
    best_move_uci: str
    best_move_san: str
    pv: list[str]
    # Empty for moves analysed before the second-best arrow existed.
    second_best_uci: str = ""
    second_best_san: str = ""
    classification: str


class TurningPoint(BaseModel):
    ply: int
    move_number: int
    color: str
    san: str
    swing: int  # centipawns


class PhaseStats(BaseModel):
    """Accuracy and a rough strength estimate for one phase of the game."""

    moves: int
    accuracy: float
    acpl: float
    # None when the phase had too few moves to say anything (see
    # classification.MIN_MOVES_PER_PHASE). A ROUGH heuristic, not a rating.
    estimated: int | None


class PlayerStats(BaseModel):
    accuracy: float
    acpl: float
    counts: dict[str, int]
    # Keyed by phase name: "opening" | "middlegame" | "endgame". Empty for
    # analyses produced before this field existed.
    phases: dict[str, PhaseStats] = {}


class GameDetail(BaseModel):
    id: str
    pgn: str
    white: str
    black: str
    white_rating: int
    black_rating: int
    user_color: str
    user_result: str
    result_raw: str
    eco: str
    opening_name: str
    analysis_status: str
    analysis_depth: int
    analysis_progress: float
    analysis_error: str
    white_stats: PlayerStats | None
    black_stats: PlayerStats | None
    turning_point: TurningPoint | None
    moves: list[MoveDTO]


class AnalysisStatus(BaseModel):
    game_id: str
    status: str
    progress: float
    depth: int
    error: str


# --------------------------------------------------------------------------- #
# Explore mode
# --------------------------------------------------------------------------- #
class ExploreRequest(BaseModel):
    # Position AFTER the explored move (what the board now shows).
    fen: str
    depth: int | None = None  # lighter default used if omitted
    # Optional: supply the position BEFORE the move plus the move itself to get
    # that move classified as well as evaluated.
    fen_before: str | None = None
    move_uci: str | None = None


class ExploreResponse(BaseModel):
    fen: str
    eval_cp: int
    best_move_uci: str
    best_move_san: str
    pv: list[str]
    # Populated only when fen_before + move_uci were supplied.
    classification: str = ""
    cpl: int = 0
    # The engine's second choice in this position, for the optional
    # second-best arrow. Empty when the position has only one legal move.
    second_best_uci: str = ""
    second_best_san: str = ""
    # Forced-mate distance in moves from the side-to-move's POV (positive = the
    # side to move mates, negative = it gets mated). None when not a mate.
    mate_in: int | None = None


class MateLineRequest(BaseModel):
    fen: str
    depth: int | None = None


class MateLineMove(BaseModel):
    uci: str
    san: str
    # Position after this move, so the frontend can step through without
    # re-deriving the line itself.
    fen_after: str


class MateLineResponse(BaseModel):
    fen: str
    mate_in: int | None
    moves: list[MateLineMove]
    # False when the search hit its budget before reaching mate; the caller
    # still gets the best line found.
    reaches_mate: bool


# --------------------------------------------------------------------------- #
# Explanations
# --------------------------------------------------------------------------- #
class ExplainRequest(BaseModel):
    game_id: str
    ply: int


class ExplainResponse(BaseModel):
    text: str
    cached: bool


# --------------------------------------------------------------------------- #
# Puzzles
# --------------------------------------------------------------------------- #
class PuzzleDTO(BaseModel):
    id: str
    fen: str
    rating: int
    themes: list[str]
    category: str
    # The side to move in the FEN makes the FIRST solution move; the UI plays
    # that opponent move automatically, then the user solves from there.
    first_move_uci: str
    solution_length: int
    game_url: str


class PuzzleResultRequest(BaseModel):
    puzzle_id: str
    category: str
    puzzle_rating: int
    solved: bool


class PuzzleSolution(BaseModel):
    puzzle_id: str
    moves: list[str]


class RatingDTO(BaseModel):
    category: str
    rating: float
    attempts: int


class PuzzleResultResponse(BaseModel):
    rating_before: float
    rating_after: float
    overall_before: float
    overall_after: float


# --------------------------------------------------------------------------- #
# Settings
# --------------------------------------------------------------------------- #
class SettingsDTO(BaseModel):
    default_username: str
    analysis_depth: int
    stockfish_path: str
    gemini_key_set: bool
    gemini_model: str
    # Known-good model names offered in the Settings picker.
    gemini_models: list[str]
    puzzle_min_rating: int | None
    puzzle_max_rating: int | None

    # Appearance
    app_theme: str
    board_theme: str
    piece_set: str
    show_coordinates: bool
    animation_ms: int

    # Sound
    sound_enabled: bool
    sound_volume: int

    # Analyzer behaviour
    best_move_arrow: bool
    auto_analyze: bool
    explore_depth: int

    # Puzzles
    puzzle_categories: list[str]  # empty = all categories


class SettingsUpdate(BaseModel):
    default_username: str | None = None
    analysis_depth: int | None = None
    stockfish_path: str | None = None
    gemini_api_key: str | None = None  # write-only; never returned
    gemini_model: str | None = None
    puzzle_min_rating: int | None = None
    puzzle_max_rating: int | None = None

    app_theme: str | None = None
    board_theme: str | None = None
    piece_set: str | None = None
    show_coordinates: bool | None = None
    animation_ms: int | None = None

    sound_enabled: bool | None = None
    sound_volume: int | None = None

    best_move_arrow: bool | None = None
    auto_analyze: bool | None = None
    explore_depth: int | None = None

    puzzle_categories: list[str] | None = None


class ConnectionTest(BaseModel):
    ok: bool
    message: str
