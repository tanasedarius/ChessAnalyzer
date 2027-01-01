"""Move classification + accuracy math.

IMPORTANT: chess.com's exact move-classification formula is closed and
unpublished. Everything here is a *documented approximation* built from signals
anyone can compute from an engine:

  * centipawn loss (cpl): how much worse the played move is than the engine's
    best move, measured from the mover's point of view;
  * whether the move matches the engine's top choice ("is best");
  * win-probability swing: cpl re-expressed on a 0..1 win-probability scale via
    a standard logistic mapping, because a 100cp blunder matters far more in an
    equal position than in a winning one;
  * a few heuristics for the "spectacular" labels (Brilliant / Great / Miss).

ALL tunable numbers live in the THRESHOLDS block below so they are easy to find
and adjust. Change them freely; nothing else in the app hard-codes these cuts.

Labels mirror chess.com's UI exactly:
  Brilliant (!!), Great (!), Best, Excellent, Good, Book,
  Inaccuracy (?!), Mistake (?), Blunder (??), Miss.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field

import chess

from .engine import MATE_SCORE

# --------------------------------------------------------------------------- #
# Canonical label names (match chess.com's wording).
# --------------------------------------------------------------------------- #
BRILLIANT = "Brilliant"
GREAT = "Great"
BEST = "Best"
EXCELLENT = "Excellent"
GOOD = "Good"
BOOK = "Book"
INACCURACY = "Inaccuracy"
MISTAKE = "Mistake"
MISS = "Miss"
BLUNDER = "Blunder"

ALL_LABELS = [
    BRILLIANT, GREAT, BEST, EXCELLENT, GOOD, BOOK,
    INACCURACY, MISTAKE, MISS, BLUNDER,
]

# --------------------------------------------------------------------------- #
# THRESHOLDS — tune here.
# --------------------------------------------------------------------------- #

# Logistic steepness for centipawns -> win probability. 0.00368 is the constant
# used by Lichess (win% = 50 + 50*(2/(1+exp(-0.00368*cp)) - 1)). We keep the same
# so accuracy numbers line up with the widely-used Lichess-style scale.
WIN_PROB_K = 0.00368

# Centipawn-loss buckets (used together with win-prob swing). Values are the
# UPPER bound of each bucket, in centipawns, for a move that is NOT the engine's
# top move. A move at or below EXCELLENT_MAX but not best is "Excellent", etc.
BEST_MATCH_CPL_MAX = 0      # exactly the engine move (or equal-eval) => Best
EXCELLENT_CPL_MAX = 20
GOOD_CPL_MAX = 50
INACCURACY_CPL_MAX = 100
MISTAKE_CPL_MAX = 250
# Anything above MISTAKE_CPL_MAX is a Blunder.

# Win-probability swing (0..1) overrides for the error labels. A move is at
# least this bad on the win-prob scale to earn the label, whichever of cpl/swing
# is harsher wins. This catches big practical swings the raw cp buckets miss.
INACCURACY_WP_SWING = 0.06
MISTAKE_WP_SWING = 0.12
BLUNDER_WP_SWING = 0.22

# "Book" moves: if we are still within the opening (<= this many plies) and the
# move is reasonable (small loss), label it Book instead of Best/Excellent.
#
# Kept deliberately SHORT — 6 plies, i.e. the first three moves each. A longer
# window swallows the whole early game: at 16 plies every accurate move up to
# move 8 read as "Book", which hid whether those moves were actually best,
# inaccurate or outright errors. Three moves covers the genuinely rote part of
# most openings while letting real decisions be judged on their merits.
#
# NOTE: this is NOT the opening-PHASE boundary. See OPENING_MAX_PLY, which is
# separate on purpose so shortening the label does not shrink the phase used by
# per-phase strength.
BOOK_MAX_PLY = 6
BOOK_CPL_MAX = 25

# Brilliant / Great heuristics.
# Brilliant: the move is the engine's top choice AND it is a SOUND SACRIFICE —
# the mover deliberately gives up material and is still not winning it straight
# back, yet the engine's eval stays in their favour.
#
# Detection walks the engine's own principal variation (which we already have,
# so no extra searches): push the played move, follow the PV for a few plies,
# and track the mover's material balance along the way.
#   * dip  = the most material the mover is down at any point in that line.
#   * net  = how much they are still down at the END of the walked line.
# Requiring BOTH a real dip and a sustained net deficit is what separates a true
# sacrifice from an ordinary trade or a sac-and-immediate-recapture.
BRILLIANT_MIN_MATERIAL = 2.0     # pawns: the dip must be a minor piece or more
BRILLIANT_MIN_SUSTAINED = 1.0    # pawns: still down this much at the end of PV
BRILLIANT_MIN_EVAL = -50         # position still ~equal-or-better after the sac
BRILLIANT_MAX_CPL = 10           # must be best (or nearly)
BRILLIANT_PV_PLIES = 6           # how far down the PV to verify soundness

# Great: the move is best/near-best AND it was the *only* good move at a moment
# that actually mattered. Measured by the gap between the engine's best and
# second-best line, from the mover's POV.
#
# Two guards keep this rare (chess.com awards "Great" sparingly):
#   * the gap must be wide — a merely "clearly better" move is just Best;
#   * the position must still be in the balance. Finding the one continuation
#     while already completely winning is the obvious move, not a discovery, so
#     we skip Great once the mover is up more than GREAT_MAX_EVAL_BEFORE, and
#     likewise when the game is already lost (GREAT_MIN_EVAL_BEFORE);
#   * the player must have had a real choice: a position with a single legal
#     move (a forced recapture, a king with one flight square) is not a find,
#     even though its "gap to the second-best move" is nominally infinite.
GREAT_MAX_CPL = 15
GREAT_ONLY_MOVE_GAP = 250        # best is this much better than any alternative
GREAT_MAX_EVAL_BEFORE = 300      # skip once the mover is already winning big
GREAT_MIN_EVAL_BEFORE = -500     # skip when the position is already lost anyway
GREAT_MIN_LEGAL_MOVES = 2        # a forced move is not a "find"

# Miss: chess.com flags "Miss" when the player had a clearly winning/strong shot
# (often a tactic) and chose something that throws most of it away. Approximated
# as: engine had a strong advantage available (>= MISS_BEST_EVAL) and the played
# move is at least a Mistake-sized drop.
MISS_BEST_EVAL = 200
MISS_MIN_CPL = 150

# Accuracy blend: the harmonic-mean term is what makes a single disaster hurt,
# but a literal harmonic mean is dominated by its smallest value — one move
# scoring ~0 would drag a 30-move game to near zero regardless of the rest.
# Flooring each term keeps the penalty severe but proportionate. 5% is about
# where the per-move accuracy curve bottoms out for a total collapse.
HARMONIC_ACCURACY_FLOOR = 5.0

# --------------------------------------------------------------------------- #
# GAME PHASES — tune here.
# --------------------------------------------------------------------------- #
PHASE_OPENING = "opening"
PHASE_MIDDLEGAME = "middlegame"
PHASE_ENDGAME = "endgame"

PHASES = [PHASE_OPENING, PHASE_MIDDLEGAME, PHASE_ENDGAME]

# Where the opening PHASE ends, for per-phase accuracy and strength.
#
# Independent of BOOK_MAX_PLY on purpose. The Book *label* answers "was this
# still rote theory?" and wants a short window; the opening *phase* answers
# "which part of the game was this?" and wants a realistic span of development.
# Tying them together meant shortening one silently shrank the other.
OPENING_MAX_PLY = 16

# Non-pawn material per side, in the usual 9/5/3/3 points, at or below which the
# position counts as an endgame. 13 is one queen plus a minor, or two rooks plus
# a minor — the point where king activity starts to matter. Each side starts on
# 31 (Q9 + 2R10 + 2B6 + 2N6), so this needs substantial trading.
ENDGAME_NON_PAWN_MATERIAL = 13

# Values used for that count. The king is not material and pawns are excluded by
# definition — a king-and-pawn position is the endgame regardless of pawn count.
_PHASE_PIECE_VALUES: dict[chess.PieceType, int] = {
    chess.KNIGHT: 3,
    chess.BISHOP: 3,
    chess.ROOK: 5,
    chess.QUEEN: 9,
}

# Below this many moves in a phase the sample is too thin to say anything, so
# callers report "not enough data" instead of a number.
MIN_MOVES_PER_PHASE = 3

# --------------------------------------------------------------------------- #
# ACCURACY -> ESTIMATED STRENGTH — tune here.
# --------------------------------------------------------------------------- #
# A ROUGH heuristic, not a rating. Engine accuracy correlates with strength but
# is heavily confounded by position sharpness, time control and opponent, so
# this is presented to the user as an approximation everywhere it appears.
#
# Implemented as piecewise-linear interpolation between published-ish anchor
# points rather than a fitted formula: the anchors are legible and individually
# adjustable, where a curve's constants would not be.
#
# Anchors read as "this accuracy over a phase looks roughly like this strength".
ACCURACY_ELO_ANCHORS: list[tuple[float, int]] = [
    (50.0, 600),
    (60.0, 850),
    (70.0, 1100),
    (75.0, 1300),
    (80.0, 1500),
    (85.0, 1750),
    (90.0, 2050),
    (93.0, 2250),
    (96.0, 2500),
    (99.0, 2750),
]

# Clamped to this range: the curve says nothing useful outside it.
ESTIMATED_ELO_MIN = 400
ESTIMATED_ELO_MAX = 2900

# Rounded to this granularity, so the output never implies precision it lacks.
ESTIMATED_ELO_STEP = 25


def detect_phase(board: chess.Board, ply: int) -> str:
    """Which phase the position in front of `board` belongs to.

    The rule, in order:
      1. still inside the opening book window  -> opening
      2. non-pawn material down to the endgame threshold on BOTH sides
         -> endgame
      3. otherwise                             -> middlegame

    Evaluated per position rather than as a one-way state machine, which keeps
    it simple and predictable. A position can therefore in principle be labelled
    endgame and then middlegame again (a promotion restoring material); that is
    rare and harmless for the per-phase averages this feeds.
    """
    if ply <= OPENING_MAX_PLY:
        return PHASE_OPENING

    white_material = 0
    black_material = 0
    for piece in board.piece_map().values():
        value = _PHASE_PIECE_VALUES.get(piece.piece_type, 0)
        if piece.color == chess.WHITE:
            white_material += value
        else:
            black_material += value

    if (
        white_material <= ENDGAME_NON_PAWN_MATERIAL
        and black_material <= ENDGAME_NON_PAWN_MATERIAL
    ):
        return PHASE_ENDGAME
    return PHASE_MIDDLEGAME


def estimated_strength(accuracy: float) -> int:
    """Map an accuracy percentage to a rough Elo-like estimate.

    Piecewise-linear through ACCURACY_ELO_ANCHORS, clamped and rounded. This is
    a heuristic for orientation only — see the note on the anchors.
    """
    anchors = ACCURACY_ELO_ANCHORS
    if accuracy <= anchors[0][0]:
        elo = float(anchors[0][1])
    elif accuracy >= anchors[-1][0]:
        elo = float(anchors[-1][1])
    else:
        elo = float(anchors[-1][1])
        for (acc_lo, elo_lo), (acc_hi, elo_hi) in zip(anchors, anchors[1:]):
            if acc_lo <= accuracy <= acc_hi:
                span = acc_hi - acc_lo
                t = 0.0 if span == 0 else (accuracy - acc_lo) / span
                elo = elo_lo + t * (elo_hi - elo_lo)
                break

    clamped = max(ESTIMATED_ELO_MIN, min(ESTIMATED_ELO_MAX, elo))
    return int(round(clamped / ESTIMATED_ELO_STEP) * ESTIMATED_ELO_STEP)


def win_prob_from_cp(cp: int) -> float:
    """Map centipawns (mover POV) to win probability in [0, 1].

    Lichess-style logistic. Mate scores saturate near 0/1.
    """
    cp = max(-MATE_SCORE, min(MATE_SCORE, cp))
    return 1.0 / (1.0 + math.exp(-WIN_PROB_K * cp))


def accuracy_from_win_prob_loss(win_before: float, win_after: float) -> float:
    """Per-move accuracy % from the drop in win probability.

    Uses the Lichess formula:
        accuracy = 103.1668 * exp(-4.0355 * wp_loss) - 3.1669
    clamped to [0, 100], where wp_loss is the win-probability lost by the move
    (from the mover's POV, in 0..1). A perfect move (no loss) => ~100.
    """
    wp_loss = max(0.0, win_before - win_after)
    acc = 103.1668 * math.exp(-4.0355 * wp_loss) - 3.1669
    return max(0.0, min(100.0, acc))


def game_accuracy(
    move_accuracies: list[float], win_percents: list[float] | None = None
) -> float:
    """Combine per-move accuracies into one game accuracy for a player.

    Mirrors Lichess's published approach (lila `AccuracyPercent.fromWinPercents`,
    see https://github.com/lichess-org/lila — `modules/analyse/src/main/`):
    average a *volatility-weighted mean* with a *harmonic mean* of the per-move
    accuracies.

      * The weighted mean weights each move by how sharp the position was around
        it: the standard deviation of win% over a sliding window (clamped to
        [0.5, 12]). Moves in volatile positions count for more, so a quiet
        shuffling phase cannot pad the score.
      * The harmonic mean punishes single catastrophic moves far harder than an
        arithmetic mean does, which is why one blunder visibly dents accuracy.

    `win_percents` is this player's win probability (0..100, their own POV) at
    each of their positions; it supplies the volatility signal. Without it we
    fall back to the plain arithmetic/harmonic blend.

    Returns 0..100.
    """
    if not move_accuracies:
        return 0.0

    harmonic = _harmonic_mean(move_accuracies)

    n = len(move_accuracies)
    if not win_percents or len(win_percents) != n or n < 2:
        # No usable volatility signal: blend the plain mean with the harmonic.
        plain = sum(move_accuracies) / n
        return max(0.0, min(100.0, (plain + harmonic) / 2.0))

    # Sliding-window volatility, following lila's window sizing.
    window_size = max(2, min(8, n // 10))
    first_window = win_percents[:window_size]
    windows: list[list[float]] = [first_window] * (window_size - 1)
    windows += [
        win_percents[i : i + window_size]
        for i in range(0, n - window_size + 1)
    ]
    # Guard: keep one weight per accuracy even for short games.
    windows = windows[:n]
    while len(windows) < n:
        windows.append(first_window)

    weights = [max(0.5, min(12.0, _pstdev(w))) for w in windows]

    weight_total = sum(weights)
    if weight_total <= 0:
        weighted = sum(move_accuracies) / n
    else:
        weighted = (
            sum(a * w for a, w in zip(move_accuracies, weights)) / weight_total
        )

    return max(0.0, min(100.0, (weighted + harmonic) / 2.0))


def _harmonic_mean(values: list[float]) -> float:
    """Harmonic mean with each term floored at HARMONIC_ACCURACY_FLOOR.

    A literal harmonic mean is dominated by its smallest element, so a single
    move scoring ~0% would collapse the whole game's accuracy regardless of how
    well the rest was played. The floor keeps blunders painful but
    proportionate.
    """
    if not values:
        return 0.0
    denom = sum(1.0 / max(HARMONIC_ACCURACY_FLOOR, v) for v in values)
    return len(values) / denom if denom > 0 else 0.0


def _pstdev(values: list[float]) -> float:
    """Population standard deviation (0 for a single sample)."""
    n = len(values)
    if n < 2:
        return 0.0
    mean = sum(values) / n
    variance = sum((v - mean) ** 2 for v in values) / n
    return math.sqrt(variance)


@dataclass
class MoveContext:
    """Everything the classifier needs about one played move."""

    board_before: chess.Board      # position before the move
    played_move: chess.Move        # the move actually played
    eval_before_white: int         # engine eval before, White POV (cp)
    eval_after_white: int          # engine eval after the played move, White POV
    best_eval_white: int           # eval if the engine's best move were played
    best_move: chess.Move | None   # engine's top move in this position
    ply: int                       # 1-based half-move index
    # Gap (cp) between best and the next-best alternative, if known (>=0), else None.
    second_best_gap: int | None = None
    # The engine's principal variation from `board_before` (UCI). Used to verify
    # sacrifices without launching extra searches.
    pv_uci: list[str] = field(default_factory=list)


def _mover_pov(cp_white: int, white_to_move: bool) -> int:
    """Flip a White-POV eval to the mover's POV."""
    return cp_white if white_to_move else -cp_white


# Material values in pawns, used only by the sacrifice heuristic.
_PIECE_VALUES: dict[chess.PieceType, float] = {
    chess.PAWN: 1.0,
    chess.KNIGHT: 3.0,
    chess.BISHOP: 3.0,
    chess.ROOK: 5.0,
    chess.QUEEN: 9.0,
    chess.KING: 0.0,
}


def _material_balance(board: chess.Board, color: chess.Color) -> float:
    """Material balance in pawns from `color`'s point of view."""
    total = 0.0
    for piece in board.piece_map().values():
        value = _PIECE_VALUES.get(piece.piece_type, 0.0)
        total += value if piece.color == color else -value
    return total


def _is_sound_sacrifice(ctx: MoveContext) -> bool:
    """Decide whether the played move is a sound material sacrifice.

    Walks the engine's own best line (the PV we already computed) from the
    position after the move and checks that the mover:
      1. actually goes down material at some point (the `dip`), and
      2. is STILL down material once the line settles (the `net`) — so ordinary
         trades and sac-then-recapture sequences do not qualify, and
      3. is nonetheless doing fine on the engine's eval.

    This is a documented approximation of chess.com's (closed) "Brilliant" rule,
    not a reproduction of it.
    """
    board = ctx.board_before
    mover = board.turn

    # The PV only describes the line that FOLLOWS the engine's top move, so we
    # can only verify soundness when the played move IS that top move.
    if not ctx.pv_uci:
        return False
    try:
        if chess.Move.from_uci(ctx.pv_uci[0]) != ctx.played_move:
            return False
    except ValueError:
        return False

    material_start = _material_balance(board, mover)

    walk = board.copy()
    walk.push(ctx.played_move)

    material_min = _material_balance(walk, mover)
    material_end = material_min

    # Follow the engine's continuation a few plies to see how the line settles.
    for uci in ctx.pv_uci[1 : 1 + BRILLIANT_PV_PLIES]:
        try:
            move = chess.Move.from_uci(uci)
        except ValueError:
            break
        if move not in walk.legal_moves:
            break
        walk.push(move)
        material_end = _material_balance(walk, mover)
        material_min = min(material_min, material_end)

    dip = material_start - material_min
    net = material_start - material_end
    eval_after_mover = _mover_pov(ctx.eval_after_white, mover == chess.WHITE)

    return (
        dip >= BRILLIANT_MIN_MATERIAL
        and net >= BRILLIANT_MIN_SUSTAINED
        and eval_after_mover >= BRILLIANT_MIN_EVAL
    )


def classify_move(ctx: MoveContext) -> tuple[str, int]:
    """Classify a move and return (label, cpl).

    cpl is centipawn loss from the mover's POV, >= 0.
    """
    white_to_move = ctx.board_before.turn == chess.WHITE

    best_mover = _mover_pov(ctx.best_eval_white, white_to_move)
    played_mover = _mover_pov(ctx.eval_after_white, white_to_move)
    cpl = max(0, best_mover - played_mover)

    is_best = (
        ctx.best_move is not None and ctx.played_move == ctx.best_move
    ) or cpl <= BEST_MATCH_CPL_MAX

    # Win-probability swing from the mover's POV.
    wp_before = win_prob_from_cp(_mover_pov(ctx.eval_before_white, white_to_move))
    wp_after = win_prob_from_cp(played_mover)
    wp_swing = max(0.0, wp_before - wp_after)

    # --- Book: early + accurate ---------------------------------------------
    if ctx.ply <= BOOK_MAX_PLY and cpl <= BOOK_CPL_MAX:
        return BOOK, cpl

    # --- Brilliant: best + sound sacrifice ----------------------------------
    if cpl <= BRILLIANT_MAX_CPL and _is_sound_sacrifice(ctx):
        return BRILLIANT, cpl

    # --- Great: best/near-best AND the only move that holds -----------------
    eval_before_mover = _mover_pov(ctx.eval_before_white, white_to_move)
    legal_count = ctx.board_before.legal_moves.count()
    if (
        cpl <= GREAT_MAX_CPL
        and ctx.second_best_gap is not None
        and ctx.second_best_gap >= GREAT_ONLY_MOVE_GAP
        # There had to be a genuine choice to get right.
        and legal_count >= GREAT_MIN_LEGAL_MOVES
        # Only a "find" while the game is still in the balance.
        and GREAT_MIN_EVAL_BEFORE <= eval_before_mover <= GREAT_MAX_EVAL_BEFORE
    ):
        return GREAT, cpl

    # --- Error ladder, harsher of cp-bucket and win-prob swing --------------
    label_by_cp = _label_by_cpl(cpl, is_best)
    label_by_swing = _label_by_swing(wp_swing)
    label = _harsher(label_by_cp, label_by_swing)

    # --- Miss: a strong/winning idea was available and thrown away ----------
    if best_mover >= MISS_BEST_EVAL and cpl >= MISS_MIN_CPL:
        # Only relabel if we were about to call it Mistake/Blunder anyway.
        if label in {MISTAKE, BLUNDER}:
            return MISS, cpl

    return label, cpl


def _label_by_cpl(cpl: int, is_best: bool) -> str:
    if is_best:
        return BEST
    if cpl <= EXCELLENT_CPL_MAX:
        return EXCELLENT
    if cpl <= GOOD_CPL_MAX:
        return GOOD
    if cpl <= INACCURACY_CPL_MAX:
        return INACCURACY
    if cpl <= MISTAKE_CPL_MAX:
        return MISTAKE
    return BLUNDER


def _label_by_swing(wp_swing: float) -> str:
    if wp_swing >= BLUNDER_WP_SWING:
        return BLUNDER
    if wp_swing >= MISTAKE_WP_SWING:
        return MISTAKE
    if wp_swing >= INACCURACY_WP_SWING:
        return INACCURACY
    # Below the inaccuracy threshold the swing signal says nothing; return the
    # mildest label so it never overrides the cp-bucket (which may be Best).
    return BEST


# Severity ordering so we can pick the harsher of two labels.
_SEVERITY = {
    BEST: 0, EXCELLENT: 1, GOOD: 2, BOOK: 2,
    INACCURACY: 3, MISTAKE: 4, MISS: 4, BLUNDER: 5,
    GREAT: 0, BRILLIANT: 0,
}


def _harsher(a: str, b: str) -> str:
    return a if _SEVERITY.get(a, 0) >= _SEVERITY.get(b, 0) else b
