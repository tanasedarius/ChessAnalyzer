"""Score conversion and terminal-position handling.

No Stockfish process is started anywhere here: `PovScore` / `Cp` / `Mate` are
plain data classes from python-chess, and `_terminal_result` is a staticmethod,
so the whole module runs without the engine binary installed.
"""
from __future__ import annotations

import chess
import chess.engine as ce
import pytest

from app.services.engine import (
    MATE_DISTANCE_LIMIT,
    MATE_SCORE,
    EnginePool,
    mate_in_from_cp,
    score_to_cp_white,
    score_to_mate_in,
)


def _pov(score: ce.Score, turn: chess.Color = chess.WHITE) -> ce.PovScore:
    return ce.PovScore(score, turn)


# --------------------------------------------------------------------------- #
# Ordinary centipawn scores
# --------------------------------------------------------------------------- #

@pytest.mark.parametrize("cp", [-450, -35, 0, 35, 450])
def test_centipawn_scores_pass_through_in_white_pov(cp: int) -> None:
    assert score_to_cp_white(_pov(ce.Cp(cp))) == cp


def test_a_black_pov_score_is_converted_to_white_pov() -> None:
    """A +200 score reported from Black's side is -200 for White."""
    assert score_to_cp_white(_pov(ce.Cp(200), chess.BLACK)) == -200


def test_an_unscored_position_reads_as_equal() -> None:
    assert score_to_cp_white(_pov(ce.Cp(0))) == 0


# --------------------------------------------------------------------------- #
# Mate encoding
# --------------------------------------------------------------------------- #

def test_mate_for_white_is_a_large_positive_score() -> None:
    cp = score_to_cp_white(_pov(ce.Mate(3)))
    assert cp > MATE_SCORE - MATE_DISTANCE_LIMIT


def test_mate_against_white_is_a_large_negative_score() -> None:
    cp = score_to_cp_white(_pov(ce.Mate(-3)))
    assert cp < -(MATE_SCORE - MATE_DISTANCE_LIMIT)


def test_a_closer_mate_outranks_a_longer_one() -> None:
    """Mate in 1 must evaluate above mate in 5, for White and against."""
    scores = [score_to_cp_white(_pov(ce.Mate(n))) for n in (1, 2, 3, 5, 9)]
    assert scores == sorted(scores, reverse=True)

    against = [score_to_cp_white(_pov(ce.Mate(-n))) for n in (1, 2, 3, 5, 9)]
    assert against == sorted(against)


def test_any_mate_beats_any_material_advantage() -> None:
    """The encoding must sit clear of normal evals so ordering never mixes."""
    huge_material = score_to_cp_white(_pov(ce.Cp(3000)))
    assert score_to_cp_white(_pov(ce.Mate(20))) > huge_material
    assert score_to_cp_white(_pov(ce.Mate(-20))) < -huge_material


# --------------------------------------------------------------------------- #
# Side-to-move mate distance
# --------------------------------------------------------------------------- #

def test_mate_distance_is_relative_to_the_side_to_move() -> None:
    """Positive = the side to move mates, whichever colour that is."""
    assert score_to_mate_in(_pov(ce.Mate(4), chess.WHITE)) == 4
    assert score_to_mate_in(_pov(ce.Mate(4), chess.BLACK)) == 4
    assert score_to_mate_in(_pov(ce.Mate(-4), chess.WHITE)) == -4
    assert score_to_mate_in(_pov(ce.Mate(-4), chess.BLACK)) == -4


def test_a_non_mate_score_has_no_mate_distance() -> None:
    assert score_to_mate_in(_pov(ce.Cp(500))) is None


# --------------------------------------------------------------------------- #
# Recovering the mate distance from a stored score
# --------------------------------------------------------------------------- #

@pytest.mark.parametrize("distance", [1, 2, 5, 12])
def test_mate_distance_round_trips_through_the_stored_score(distance: int) -> None:
    """What analysis writes to the DB must read back as the same mate."""
    white_mates = score_to_cp_white(_pov(ce.Mate(distance)))
    # White to move and mating: positive distance.
    assert mate_in_from_cp(white_mates, white_to_move=True) == distance
    # Same stored score with Black to move means Black is getting mated.
    assert mate_in_from_cp(white_mates, white_to_move=False) == -distance

    black_mates = score_to_cp_white(_pov(ce.Mate(-distance)))
    assert mate_in_from_cp(black_mates, white_to_move=False) == distance
    assert mate_in_from_cp(black_mates, white_to_move=True) == -distance


def test_an_ordinary_score_is_not_mistaken_for_a_mate() -> None:
    for cp in (0, 250, -250, MATE_SCORE - MATE_DISTANCE_LIMIT - 1):
        assert mate_in_from_cp(cp, white_to_move=True) is None


def test_a_mate_already_on_the_board_reports_zero_not_none() -> None:
    """0 means "mated right now": a real mate, but no sequence left to play."""
    assert mate_in_from_cp(-MATE_SCORE, white_to_move=True) == 0
    assert mate_in_from_cp(MATE_SCORE, white_to_move=False) == 0


# --------------------------------------------------------------------------- #
# Terminal positions, derived without the engine
# --------------------------------------------------------------------------- #

def _fools_mate() -> chess.Board:
    """1. f3 e5 2. g4 Qh4# — White is checkmated. Asserted, not assumed."""
    board = chess.Board()
    for san in ["f3", "e5", "g4", "Qh4#"]:
        board.push_san(san)
    assert board.is_checkmate()
    assert board.turn == chess.WHITE
    return board


def test_checkmated_white_scores_minus_mate() -> None:
    result = EnginePool._terminal_result(_fools_mate())
    assert result.score_cp == -MATE_SCORE
    assert result.mate_in == 0
    assert result.best_move_uci == ""
    assert result.pv_uci == []


def test_checkmated_black_scores_plus_mate() -> None:
    """Back-rank mate, reached by pushing the move so the position is real."""
    board = chess.Board("6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 40")
    assert board.is_valid()
    board.push_san("Ra8#")
    assert board.is_checkmate()
    assert board.turn == chess.BLACK
    result = EnginePool._terminal_result(board)
    assert result.score_cp == MATE_SCORE
    assert result.mate_in == 0


def test_stalemate_scores_as_a_draw() -> None:
    board = chess.Board("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1")
    assert board.is_valid()
    assert board.is_stalemate()
    result = EnginePool._terminal_result(board)
    assert result.score_cp == 0
    # Not a mate at all, so no distance — distinct from the 0 above.
    assert result.mate_in is None


def test_insufficient_material_scores_as_a_draw() -> None:
    board = chess.Board("8/8/4k3/8/8/4K3/8/8 w - - 0 60")
    assert board.is_valid()
    assert board.is_insufficient_material()
    result = EnginePool._terminal_result(board)
    assert result.score_cp == 0
    assert result.mate_in is None


def test_the_terminal_score_agrees_with_the_stored_score_decoder() -> None:
    """The cached-eval path and the live path must not disagree about mate."""
    board = _fools_mate()
    result = EnginePool._terminal_result(board)
    decoded = mate_in_from_cp(result.score_cp, white_to_move=board.turn == chess.WHITE)
    assert decoded == result.mate_in == 0
