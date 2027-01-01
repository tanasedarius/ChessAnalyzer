import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api/client';
import type { MateLineMove } from '../api/types';
import { soundForSan } from '../audio/sounds';
import type { SoundName } from '../audio/sounds';

/** How long to linger on each move when the mate line auto-advances. */
const MATE_STEP_MS = 900;

/** A forced mating line being stepped through on the board. */
export interface MatePlayback {
  /** Position the line starts from (index 0). */
  baseFen: string;
  /** Eval of that position, so the bar stays meaningful during playback. */
  baseEvalCp: number;
  /** Side-to-move-relative distance; negative = the side to move gets mated. */
  mateIn: number;
  moves: MateLineMove[];
  /** 0 = base position, N = after N moves of the line. */
  index: number;
  reachesMate: boolean;
}

export interface MatePlaybackController {
  playback: MatePlayback | null;
  loading: boolean;
  /** The move that produced the position on screen, or null at the base. */
  currentStep: MateLineMove | null;
  /** Fetch the forced line from a position and start playing it. */
  show: (baseFen: string, evalCp: number, mateIn: number) => Promise<void>;
  /** Move within the line. Any manual step stops the auto-advance. */
  step: (to: number | ((current: number) => number), manual?: boolean) => void;
  exit: () => void;
}

/**
 * Guided "show the mate" playback.
 *
 * Like explore mode this is a view over a variation and never touches the
 * cached mainline analysis.
 */
export function useMatePlayback({
  playSoundEffect,
  onBeforeStart,
  onError,
}: {
  playSoundEffect: (name: SoundName) => void;
  /** Runs just before a line starts, so the caller can leave explore mode. */
  onBeforeStart: () => void;
  onError: (message: string) => void;
}): MatePlaybackController {
  const [playback, setPlayback] = useState<MatePlayback | null>(null);
  const [loading, setLoading] = useState(false);
  const [auto, setAuto] = useState(false);
  const timerRef = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const exit = useCallback(() => {
    clearTimer();
    setAuto(false);
    setPlayback(null);
  }, [clearTimer]);

  const step = useCallback(
    (to: number | ((current: number) => number), manual = true) => {
      if (manual) {
        clearTimer();
        setAuto(false);
      }
      setPlayback((prev) => {
        if (!prev) return prev;
        const target = typeof to === 'function' ? to(prev.index) : to;
        const index = Math.max(0, Math.min(prev.moves.length, target));
        if (index !== prev.index && index > 0) {
          playSoundEffect(soundForSan(prev.moves[index - 1].san));
        }
        return { ...prev, index };
      });
    },
    [clearTimer, playSoundEffect],
  );

  /** The line comes from the backend rather than the move's cached PV: that PV
   * is truncated when stored, so for anything past a short mate it would stop
   * before checkmate. */
  const show = useCallback(
    async (baseFen: string, evalCp: number, mateIn: number) => {
      setLoading(true);
      try {
        const line = await api.mateLine(baseFen);
        if (line.moves.length === 0) {
          onError('The engine did not return a mating line for this position.');
          return;
        }
        onBeforeStart();
        setPlayback({
          baseFen,
          baseEvalCp: evalCp,
          mateIn: line.mate_in ?? mateIn,
          moves: line.moves,
          index: 0,
          reachesMate: line.reaches_mate,
        });
        setAuto(true);
      } catch (err) {
        onError(err instanceof ApiError ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [onBeforeStart, onError],
  );

  // Auto-advance one move at a time, so each step animates on the board.
  useEffect(() => {
    if (!auto || !playback) return;
    if (playback.index >= playback.moves.length) {
      setAuto(false);
      return;
    }
    timerRef.current = window.setTimeout(() => {
      step((i) => i + 1, false);
    }, MATE_STEP_MS);
    return clearTimer;
  }, [auto, playback, step, clearTimer]);

  // Never leave a timer running behind us.
  useEffect(() => clearTimer, [clearTimer]);

  const currentStep =
    playback && playback.index > 0 ? playback.moves[playback.index - 1] : null;

  return { playback, loading, currentStep, show, step, exit };
}
