import { useCallback, useEffect, useRef, useState } from 'react';

export interface AutoPlay {
  playing: boolean;
  /** Begin stepping forward. Restarts from the top if already at the end. */
  start: () => void;
  stop: () => void;
}

/**
 * Whole-game auto-play: steps the mainline forward on a timer.
 *
 * One move per tick, so each lands with the board's own animation instead of
 * several collapsing into one jump. It stops by itself at the final ply, and
 * whenever `blocked` goes true (the analyzer passes explore mode, which takes
 * over the board).
 *
 * Callers stop it explicitly on deliberate navigation; the timer calls `next`
 * directly so auto-play never cancels itself.
 */
export function useAutoPlay({
  ply,
  totalPlies,
  next,
  goToStart,
  blocked,
  delayMs,
}: {
  ply: number;
  totalPlies: number;
  next: () => void;
  goToStart: () => void;
  blocked: boolean;
  delayMs: number;
}): AutoPlay {
  const [playing, setPlaying] = useState(false);
  const timerRef = useRef<number | null>(null);

  const stop = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setPlaying(false);
  }, []);

  const start = useCallback(() => {
    // Restart from the beginning if we are already at the end.
    if (ply >= totalPlies) goToStart();
    setPlaying(true);
  }, [ply, totalPlies, goToStart]);

  useEffect(() => {
    if (!playing) return;
    if (blocked || ply >= totalPlies) {
      stop();
      return;
    }
    timerRef.current = window.setTimeout(() => {
      next();
    }, delayMs);
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [playing, ply, totalPlies, blocked, delayMs, next, stop]);

  // Never leave a timer behind.
  useEffect(() => stop, [stop]);

  return { playing, start, stop };
}
