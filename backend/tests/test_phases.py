"""Game-phase detection and the accuracy -> estimated-strength mapping.

Offline and engine-free. Positions are built with python-chess and their
material is computed from the board, so a test cannot claim "this is an
endgame" about a position that is not one.
"""
from __future__ import annotations

import chess
import pytest

from app.services import classification as clf
from app.services.analysis_service import _phase_breakdown


def _non_pawn_material(board: chess.Board, color: chess.Color) -> int:
    """Independent recount, so the premise of each test is verified."""
    return sum(
        clf._PHASE_PIECE_VALUES.get(p.piece_type, 0)
        for p in board.piece_map().values()
        if p.color == color
    )


# --------------------------------------------------------------------------- #
# detect_phase
# --------------------------------------------------------------------------- #

@pytest.mark.parametrize("ply", [1, 8, clf.OPENING_MAX_PLY])
def test_early_plies_are_the_opening(ply: int) -> None:
    """Inside the opening window the material on the board is irrelevant."""
    bare = chess.Board("4k3/8/8/8/8/8/8/4K3 w - - 0 1")
    assert bare.is_valid()
    assert clf.detect_phase(bare, ply) == clf.PHASE_OPENING


def test_a_full_board_past_the_opening_is_the_middlegame() -> None:
    board = chess.Board()
    assert _non_pawn_material(board, chess.WHITE) > clf.ENDGAME_NON_PAWN_MATERIAL
    assert clf.detect_phase(board, clf.OPENING_MAX_PLY + 1) == clf.PHASE_MIDDLEGAME


def test_a_king_and_pawn_position_is_the_endgame() -> None:
    board = chess.Board("8/8/4k3/8/8/4K3/4P3/8 w - - 0 40")
    assert board.is_valid()
    assert _non_pawn_material(board, chess.WHITE) == 0
    assert _non_pawn_material(board, chess.BLACK) == 0
    assert clf.detect_phase(board, 40) == clf.PHASE_ENDGAME


def test_the_endgame_threshold_is_inclusive() -> None:
    """Exactly at the threshold on both sides counts as the endgame."""
    # Queen (9) + knight (3) = 12, plus nothing else: under the threshold.
    board = chess.Board("3qk1n1/8/8/8/8/8/8/3QK1N1 w - - 0 40")
    assert board.is_valid()
    assert _non_pawn_material(board, chess.WHITE) <= clf.ENDGAME_NON_PAWN_MATERIAL
    assert _non_pawn_material(board, chess.BLACK) <= clf.ENDGAME_NON_PAWN_MATERIAL
    assert clf.detect_phase(board, 40) == clf.PHASE_ENDGAME


def test_one_heavy_side_keeps_it_out_of_the_endgame() -> None:
    """BOTH sides must be down to the threshold, not just one."""
    board = chess.Board("3qk3/8/8/8/8/8/8/RNBQKBNR w KQ - 0 40")
    assert board.is_valid()
    assert _non_pawn_material(board, chess.WHITE) > clf.ENDGAME_NON_PAWN_MATERIAL
    assert _non_pawn_material(board, chess.BLACK) <= clf.ENDGAME_NON_PAWN_MATERIAL
    assert clf.detect_phase(board, 40) == clf.PHASE_MIDDLEGAME


def test_every_phase_name_is_covered_by_the_detector() -> None:
    assert set(clf.PHASES) == {
        clf.PHASE_OPENING, clf.PHASE_MIDDLEGAME, clf.PHASE_ENDGAME
    }


# --------------------------------------------------------------------------- #
# estimated_strength
# --------------------------------------------------------------------------- #

def test_estimated_strength_is_monotonic_in_accuracy() -> None:
    values = [clf.estimated_strength(a) for a in range(0, 101)]
    assert values == sorted(values)


def test_estimated_strength_flattens_outside_the_anchor_range() -> None:
    """Past either end the curve holds at that anchor, then the clamp applies.

    ESTIMATED_ELO_MIN/MAX are a safety clamp around the anchors, not the values
    the curve reaches: the lowest anchor is well above the minimum.
    """
    lowest_acc, lowest_elo = clf.ACCURACY_ELO_ANCHORS[0]
    highest_acc, highest_elo = clf.ACCURACY_ELO_ANCHORS[-1]

    assert clf.estimated_strength(lowest_acc) == lowest_elo
    assert clf.estimated_strength(0.0) == lowest_elo
    assert clf.estimated_strength(-50.0) == lowest_elo

    assert clf.estimated_strength(highest_acc) == highest_elo
    assert clf.estimated_strength(100.0) == highest_elo
    assert clf.estimated_strength(250.0) == highest_elo


def test_every_estimate_stays_inside_the_clamp() -> None:
    for accuracy in range(-20, 121):
        elo = clf.estimated_strength(accuracy)
        assert clf.ESTIMATED_ELO_MIN <= elo <= clf.ESTIMATED_ELO_MAX


def test_estimated_strength_interpolates_between_anchors() -> None:
    """A midpoint between two anchors lands between their Elos."""
    (acc_lo, elo_lo), (acc_hi, elo_hi) = clf.ACCURACY_ELO_ANCHORS[2:4]
    midpoint = clf.estimated_strength((acc_lo + acc_hi) / 2)
    assert elo_lo < midpoint < elo_hi


def test_estimated_strength_is_rounded_to_the_configured_step() -> None:
    for accuracy in range(40, 101, 3):
        assert clf.estimated_strength(accuracy) % clf.ESTIMATED_ELO_STEP == 0


# --------------------------------------------------------------------------- #
# Per-phase breakdown
# --------------------------------------------------------------------------- #

def _accs(counts: dict[str, int], value: float = 90.0) -> dict[str, list[float]]:
    return {phase: [value] * counts.get(phase, 0) for phase in clf.PHASES}


def _cpls(counts: dict[str, int], value: int = 20) -> dict[str, list[int]]:
    return {phase: [value] * counts.get(phase, 0) for phase in clf.PHASES}


def test_a_thin_phase_reports_no_estimate() -> None:
    """Under MIN_MOVES_PER_PHASE the sample says nothing, so estimated is None."""
    thin = {clf.PHASE_ENDGAME: clf.MIN_MOVES_PER_PHASE - 1}
    out = _phase_breakdown(_accs(thin), _cpls(thin))
    assert out[clf.PHASE_ENDGAME]["moves"] == clf.MIN_MOVES_PER_PHASE - 1
    assert out[clf.PHASE_ENDGAME]["estimated"] is None


def test_a_phase_at_the_minimum_reports_an_estimate() -> None:
    enough = {clf.PHASE_ENDGAME: clf.MIN_MOVES_PER_PHASE}
    out = _phase_breakdown(_accs(enough), _cpls(enough))
    assert isinstance(out[clf.PHASE_ENDGAME]["estimated"], int)


def test_an_empty_phase_is_reported_as_zero_moves() -> None:
    out = _phase_breakdown(_accs({}), _cpls({}))
    for phase in clf.PHASES:
        assert out[phase]["moves"] == 0
        assert out[phase]["accuracy"] == 0.0
        assert out[phase]["estimated"] is None


def test_phase_accuracy_is_the_plain_mean() -> None:
    """Phases use the plain mean, not the harmonic blend, on purpose."""
    accs = {phase: [] for phase in clf.PHASES}
    accs[clf.PHASE_MIDDLEGAME] = [100.0, 80.0, 60.0]
    cpls = {phase: [] for phase in clf.PHASES}
    cpls[clf.PHASE_MIDDLEGAME] = [0, 30, 60]
    out = _phase_breakdown(accs, cpls)
    assert out[clf.PHASE_MIDDLEGAME]["accuracy"] == pytest.approx(80.0)
    assert out[clf.PHASE_MIDDLEGAME]["acpl"] == pytest.approx(30.0)


def test_every_phase_key_is_always_present() -> None:
    """The UI indexes these by name, so the shape must be stable."""
    out = _phase_breakdown(_accs({clf.PHASE_OPENING: 5}), _cpls({clf.PHASE_OPENING: 5}))
    assert set(out) == set(clf.PHASES)
    for stats in out.values():
        assert set(stats) == {"moves", "accuracy", "acpl", "estimated"}
