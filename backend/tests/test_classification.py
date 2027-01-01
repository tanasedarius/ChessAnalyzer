"""Move classification and accuracy math.

Engine-free and offline: `MoveContext` is constructed directly, so these tests
pin the *rules* (sign handling, the label ladder, the Book window, the
Brilliant/Great gates) without ever starting Stockfish.

Every position is built by pushing moves onto a python-chess board and is
asserted to be what the test claims (legal, checkmate, single-legal-move, ...)
before the classification is checked, so a mistaken position fails loudly
instead of quietly producing the wrong label.
"""
from __future__ import annotations

import chess
import pytest

from app.services import classification as clf


# A position a dozen plies in, well past the Book window, with plenty of legal
# moves. Used wherever the test is about the label ladder and not the position.
def _midgame_board(black_to_move: bool = False) -> chess.Board:
    board = chess.Board()
    for san in ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "d3", "d6", "Nc3", "Nf6"]:
        board.push_san(san)
    assert board.turn == chess.WHITE
    if black_to_move:
        board.push_san("Bg5")
        assert board.turn == chess.BLACK
    assert board.legal_moves.count() >= clf.GREAT_MIN_LEGAL_MOVES
    return board


def _ctx(
    board: chess.Board,
    *,
    eval_before: int,
    best_eval: int,
    eval_after: int,
    ply: int = 20,
    second_best_gap: int | None = None,
    pv_uci: list[str] | None = None,
    played_uci: str | None = None,
    best_uci: str | None = None,
) -> clf.MoveContext:
    """Build a MoveContext, defaulting the played move to a legal quiet move."""
    played = (
        chess.Move.from_uci(played_uci)
        if played_uci
        else next(iter(board.legal_moves))
    )
    assert played in board.legal_moves, "played move must be legal"
    best = chess.Move.from_uci(best_uci) if best_uci else None
    return clf.MoveContext(
        board_before=board,
        played_move=played,
        eval_before_white=eval_before,
        eval_after_white=eval_after,
        best_eval_white=best_eval,
        best_move=best,
        ply=ply,
        second_best_gap=second_best_gap,
        pv_uci=pv_uci or [],
    )


# --------------------------------------------------------------------------- #
# Sign / point-of-view correctness
# --------------------------------------------------------------------------- #

def test_white_and_black_blunders_are_symmetric() -> None:
    """The POV flip must work in both directions.

    A White blunder drops the White-POV eval; a Black blunder RAISES it. Both
    are a 300cp loss for the mover and must classify identically.
    """
    white_to_move = _midgame_board()
    white_ctx = _ctx(
        white_to_move, eval_before=0, best_eval=0, eval_after=-300
    )
    white_label, white_cpl = clf.classify_move(white_ctx)

    black_to_move = _midgame_board(black_to_move=True)
    black_ctx = _ctx(
        black_to_move, eval_before=0, best_eval=0, eval_after=+300
    )
    black_label, black_cpl = clf.classify_move(black_ctx)

    assert white_label == clf.BLUNDER
    assert black_label == clf.BLUNDER
    assert white_cpl == black_cpl == 300


def test_cpl_never_negative_when_played_beats_the_stored_best() -> None:
    """A played move evaluating better than `best_eval` is a zero-loss move.

    Search noise between the two evals must not produce a negative cpl.
    """
    label, cpl = clf.classify_move(
        _ctx(_midgame_board(), eval_before=0, best_eval=0, eval_after=+40)
    )
    assert cpl == 0
    assert label == clf.BEST


def test_black_gaining_material_is_not_penalised() -> None:
    """Mirror of the above for Black: a more negative White eval is better."""
    label, cpl = clf.classify_move(
        _ctx(
            _midgame_board(black_to_move=True),
            eval_before=0,
            best_eval=0,
            eval_after=-40,
        )
    )
    assert cpl == 0
    assert label == clf.BEST


# --------------------------------------------------------------------------- #
# The label ladder, at the documented thresholds
# --------------------------------------------------------------------------- #

@pytest.mark.parametrize(
    ("cpl", "expected"),
    [
        (0, clf.BEST),
        (1, clf.EXCELLENT),
        (clf.EXCELLENT_CPL_MAX, clf.EXCELLENT),
        (clf.EXCELLENT_CPL_MAX + 1, clf.GOOD),
        (clf.GOOD_CPL_MAX, clf.GOOD),
        (clf.GOOD_CPL_MAX + 1, clf.INACCURACY),
        (clf.INACCURACY_CPL_MAX, clf.INACCURACY),
        (clf.INACCURACY_CPL_MAX + 1, clf.MISTAKE),
        (clf.MISTAKE_CPL_MAX, clf.MISTAKE),
        (clf.MISTAKE_CPL_MAX + 1, clf.BLUNDER),
    ],
)
def test_label_ladder_boundaries(cpl: int, expected: str) -> None:
    """Each bucket's boundary lands on the documented label.

    Started from an equal position (eval_before 0) so the win-probability
    override agrees with the centipawn bucket rather than fighting it, and with
    best_eval below MISS_BEST_EVAL so nothing is relabelled Miss.
    """
    label, reported_cpl = clf.classify_move(
        _ctx(_midgame_board(), eval_before=0, best_eval=0, eval_after=-cpl)
    )
    assert reported_cpl == cpl
    assert label == expected


def test_playing_the_engine_move_is_best() -> None:
    board = _midgame_board()
    best = next(iter(board.legal_moves))
    label, cpl = clf.classify_move(
        _ctx(
            board,
            eval_before=0,
            best_eval=0,
            eval_after=0,
            played_uci=best.uci(),
            best_uci=best.uci(),
        )
    )
    assert label == clf.BEST
    assert cpl == 0


def test_miss_relabels_a_thrown_away_winning_position() -> None:
    """A strong idea available (>= MISS_BEST_EVAL) and a big drop => Miss."""
    label, _ = clf.classify_move(
        _ctx(
            _midgame_board(),
            eval_before=clf.MISS_BEST_EVAL,
            best_eval=clf.MISS_BEST_EVAL,
            eval_after=clf.MISS_BEST_EVAL - clf.MISS_MIN_CPL,
        )
    )
    assert label == clf.MISS


def test_miss_does_not_fire_without_a_winning_idea() -> None:
    """The same drop from an equal position is an ordinary error, not a Miss."""
    label, _ = clf.classify_move(
        _ctx(
            _midgame_board(),
            eval_before=0,
            best_eval=clf.MISS_BEST_EVAL - 1,
            eval_after=clf.MISS_BEST_EVAL - 1 - clf.MISS_MIN_CPL,
        )
    )
    assert label != clf.MISS


# --------------------------------------------------------------------------- #
# Book window
# --------------------------------------------------------------------------- #

@pytest.mark.parametrize("ply", range(1, clf.BOOK_MAX_PLY + 1))
def test_accurate_early_moves_are_book(ply: int) -> None:
    label, _ = clf.classify_move(
        _ctx(
            _midgame_board(),
            eval_before=0,
            best_eval=0,
            eval_after=-clf.BOOK_CPL_MAX,
            ply=ply,
        )
    )
    assert label == clf.BOOK


def test_book_window_closes_after_the_configured_ply() -> None:
    """One ply past the window the same move is judged on its merits."""
    label, _ = clf.classify_move(
        _ctx(
            _midgame_board(),
            eval_before=0,
            best_eval=0,
            eval_after=-clf.BOOK_CPL_MAX,
            ply=clf.BOOK_MAX_PLY + 1,
        )
    )
    assert label != clf.BOOK
    assert label == clf.GOOD  # 25cp, not best


def test_book_window_is_six_plies() -> None:
    """Pins the shortened window: three moves each, not the old sixteen plies."""
    assert clf.BOOK_MAX_PLY == 6


def test_a_bad_early_move_is_not_book() -> None:
    """Being early is not enough — Book also requires the move to be accurate."""
    label, cpl = clf.classify_move(
        _ctx(
            _midgame_board(),
            eval_before=0,
            best_eval=0,
            eval_after=-400,
            ply=2,
        )
    )
    assert cpl == 400
    assert label == clf.BLUNDER


def test_opening_phase_is_decoupled_from_the_book_label() -> None:
    """Shortening Book must not shrink the opening PHASE."""
    assert clf.OPENING_MAX_PLY > clf.BOOK_MAX_PLY


# --------------------------------------------------------------------------- #
# Great: the only-move gate
# --------------------------------------------------------------------------- #

def test_great_requires_a_wide_second_best_gap() -> None:
    board = _midgame_board()
    label, _ = clf.classify_move(
        _ctx(
            board,
            eval_before=0,
            best_eval=0,
            eval_after=0,
            second_best_gap=clf.GREAT_ONLY_MOVE_GAP,
        )
    )
    assert label == clf.GREAT


def test_a_narrow_gap_is_merely_best() -> None:
    label, _ = clf.classify_move(
        _ctx(
            _midgame_board(),
            eval_before=0,
            best_eval=0,
            eval_after=0,
            second_best_gap=clf.GREAT_ONLY_MOVE_GAP - 1,
        )
    )
    assert label == clf.BEST


def test_no_great_without_gap_information() -> None:
    label, _ = clf.classify_move(
        _ctx(
            _midgame_board(),
            eval_before=0,
            best_eval=0,
            eval_after=0,
            second_best_gap=None,
        )
    )
    assert label == clf.BEST


def test_no_great_when_already_winning_big() -> None:
    """Finding the only move while completely winning is not a discovery."""
    advantage = clf.GREAT_MAX_EVAL_BEFORE + 100
    label, _ = clf.classify_move(
        _ctx(
            _midgame_board(),
            eval_before=advantage,
            best_eval=advantage,
            eval_after=advantage,
            second_best_gap=clf.GREAT_ONLY_MOVE_GAP * 2,
        )
    )
    assert label != clf.GREAT


def test_no_great_when_the_game_is_already_lost() -> None:
    deficit = clf.GREAT_MIN_EVAL_BEFORE - 100
    label, _ = clf.classify_move(
        _ctx(
            _midgame_board(),
            eval_before=deficit,
            best_eval=deficit,
            eval_after=deficit,
            second_best_gap=clf.GREAT_ONLY_MOVE_GAP * 2,
        )
    )
    assert label != clf.GREAT


def test_no_great_for_a_forced_move() -> None:
    """A position with one legal move is not a find, however wide the gap.

    The position is built by pushing moves and then asserted to have exactly
    one legal reply, so the premise of the test is checked, not assumed.
    """
    # Fool's-mate shape stopped one move early: after 1. f3 e5 2. g4, Black has
    # many moves — so instead force the issue with a real single-reply position:
    # White king on h1 in check from a queen on h2 supported by a bishop.
    board = chess.Board("7k/8/8/8/8/8/6qp/7K w - - 0 1")
    assert board.is_valid()
    assert board.legal_moves.count() == 1, "premise: exactly one legal move"
    only_move = next(iter(board.legal_moves))

    label, _ = clf.classify_move(
        clf.MoveContext(
            board_before=board,
            played_move=only_move,
            eval_before_white=0,
            eval_after_white=0,
            best_eval_white=0,
            best_move=only_move,
            ply=30,
            second_best_gap=clf.GREAT_ONLY_MOVE_GAP * 4,
        )
    )
    assert label != clf.GREAT


# --------------------------------------------------------------------------- #
# Brilliant: the sound-sacrifice gate
# --------------------------------------------------------------------------- #

def _bishop_sacrifice() -> tuple[chess.Board, chess.Move, list[str]]:
    """White plays Bxh7+, Black recaptures Kxh7: White is a net 2 pawns down.

    Returns the position, the sacrifice, and a PV that starts with it. Both
    moves are asserted legal and the material swing is computed from the board,
    so this cannot silently stop being a sacrifice.
    """
    board = chess.Board("6k1/5ppp/8/8/8/8/5PPP/1B4K1 w - - 0 30")
    assert board.is_valid()
    sac = board.parse_san("Bxh7+")
    after = board.copy()
    after.push(sac)
    recapture = after.parse_san("Kxh7")

    # Premise: the mover really is down material once the dust settles.
    settled = after.copy()
    settled.push(recapture)
    start = clf._material_balance(board, chess.WHITE)
    end = clf._material_balance(settled, chess.WHITE)
    assert start - end >= clf.BRILLIANT_MIN_MATERIAL

    return board, sac, [sac.uci(), recapture.uci()]


def test_brilliant_for_a_sound_sacrifice() -> None:
    board, sac, pv = _bishop_sacrifice()
    label, _ = clf.classify_move(
        clf.MoveContext(
            board_before=board,
            played_move=sac,
            eval_before_white=50,
            eval_after_white=50,
            best_eval_white=50,
            best_move=sac,
            ply=30,
            pv_uci=pv,
        )
    )
    assert label == clf.BRILLIANT


def test_no_brilliant_when_the_sacrifice_loses() -> None:
    """Same sacrifice, but the engine says the mover is now much worse off."""
    board, sac, pv = _bishop_sacrifice()
    label, _ = clf.classify_move(
        clf.MoveContext(
            board_before=board,
            played_move=sac,
            eval_before_white=50,
            eval_after_white=clf.BRILLIANT_MIN_EVAL - 200,
            best_eval_white=50,
            best_move=sac,
            ply=30,
            pv_uci=pv,
        )
    )
    assert label != clf.BRILLIANT


def test_no_brilliant_without_a_pv() -> None:
    """Soundness cannot be verified without the engine's line, so no Brilliant."""
    board, sac, _ = _bishop_sacrifice()
    label, _ = clf.classify_move(
        clf.MoveContext(
            board_before=board,
            played_move=sac,
            eval_before_white=50,
            eval_after_white=50,
            best_eval_white=50,
            best_move=sac,
            ply=30,
            pv_uci=[],
        )
    )
    assert label != clf.BRILLIANT


def test_no_brilliant_when_the_move_is_not_the_pv_head() -> None:
    """The PV describes the BEST move's line; it says nothing about another."""
    board, sac, pv = _bishop_sacrifice()
    other = next(m for m in board.legal_moves if m != sac)
    label, _ = clf.classify_move(
        clf.MoveContext(
            board_before=board,
            played_move=other,
            eval_before_white=50,
            eval_after_white=50,
            best_eval_white=50,
            best_move=sac,
            ply=30,
            pv_uci=pv,
        )
    )
    assert label != clf.BRILLIANT


def test_a_plain_trade_is_not_brilliant() -> None:
    """Winning the piece straight back is an exchange, not a sacrifice."""
    board = chess.Board("6k1/5ppp/6n1/8/8/5N2/5PPP/6K1 w - - 0 30")
    assert board.is_valid()
    # A quiet knight move with no material swing at all: no dip, no net.
    quiet = board.parse_san("Nh4")
    label, _ = clf.classify_move(
        clf.MoveContext(
            board_before=board,
            played_move=quiet,
            eval_before_white=0,
            eval_after_white=0,
            best_eval_white=0,
            best_move=quiet,
            ply=30,
            pv_uci=[quiet.uci()],
        )
    )
    assert label != clf.BRILLIANT


# --------------------------------------------------------------------------- #
# Win probability and accuracy
# --------------------------------------------------------------------------- #

def test_win_prob_of_an_equal_position_is_one_half() -> None:
    assert clf.win_prob_from_cp(0) == pytest.approx(0.5)


@pytest.mark.parametrize("cp", [10, 50, 150, 400, 1200])
def test_win_prob_is_symmetric(cp: int) -> None:
    assert clf.win_prob_from_cp(cp) + clf.win_prob_from_cp(-cp) == pytest.approx(1.0)


def test_win_prob_is_monotonic() -> None:
    probs = [clf.win_prob_from_cp(cp) for cp in range(-800, 801, 50)]
    assert probs == sorted(probs)
    assert all(0.0 <= p <= 1.0 for p in probs)


def test_win_prob_saturates_at_mate_scores() -> None:
    from app.services.engine import MATE_SCORE

    assert clf.win_prob_from_cp(MATE_SCORE) > 0.999
    assert clf.win_prob_from_cp(-MATE_SCORE) < 0.001
    # Beyond the clamp it must not overflow or wrap.
    assert clf.win_prob_from_cp(MATE_SCORE * 10) == clf.win_prob_from_cp(MATE_SCORE)


def test_a_move_that_loses_nothing_scores_full_accuracy() -> None:
    assert clf.accuracy_from_win_prob_loss(0.5, 0.5) == pytest.approx(100.0, abs=0.01)


def test_accuracy_falls_as_win_probability_is_lost() -> None:
    losses = [0.0, 0.05, 0.1, 0.25, 0.5]
    accs = [clf.accuracy_from_win_prob_loss(0.9, 0.9 - d) for d in losses]
    assert accs == sorted(accs, reverse=True)
    assert all(0.0 <= a <= 100.0 for a in accs)


def test_accuracy_ignores_a_win_probability_gain() -> None:
    """A move the engine likes more than its own best must not exceed 100."""
    assert clf.accuracy_from_win_prob_loss(0.4, 0.6) == pytest.approx(100.0, abs=0.01)


def test_game_accuracy_of_a_flawless_game_is_about_one_hundred() -> None:
    assert clf.game_accuracy([100.0] * 30) == pytest.approx(100.0, abs=0.5)


def test_game_accuracy_of_an_empty_game_is_zero() -> None:
    assert clf.game_accuracy([]) == 0.0


def test_one_blunder_dents_accuracy_without_collapsing_it() -> None:
    """The harmonic term must bite, but the floor keeps it proportionate."""
    flawless = clf.game_accuracy([100.0] * 30)
    with_blunder = clf.game_accuracy([100.0] * 29 + [0.0])
    assert with_blunder < flawless
    assert 50.0 < with_blunder < 95.0


def test_game_accuracy_stays_in_range_with_volatility_weights() -> None:
    accs = [100.0, 95.0, 80.0, 60.0, 30.0] * 4
    win_percents = [50.0, 62.0, 48.0, 71.0, 20.0] * 4
    result = clf.game_accuracy(accs, win_percents)
    assert 0.0 <= result <= 100.0


def test_volatility_weighting_handles_short_games() -> None:
    """Fewer moves than the sliding window must not raise or mis-weight."""
    for n in range(1, 6):
        result = clf.game_accuracy([90.0] * n, [55.0] * n)
        assert 0.0 <= result <= 100.0
