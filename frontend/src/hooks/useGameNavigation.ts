import { useCallback, useEffect, useState } from 'react';

// Tracks the current ply (0 = starting position, N = after Nth half-move) and
// wires Left/Right/Up/Down keyboard navigation. Disabled while `locked` (e.g.
// when a text input is focused or explore mode owns the board).
// `initialPly` lets a caller restore a remembered position on mount.
export function useGameNavigation(
  totalPlies: number,
  locked: boolean,
  initialPly = 0,
) {
  const [ply, setPly] = useState(initialPly);

  const clamp = useCallback(
    (p: number) => Math.max(0, Math.min(totalPlies, p)),
    [totalPlies],
  );

  const goTo = useCallback((p: number) => setPly(clamp(p)), [clamp]);
  const prev = useCallback(() => setPly((p) => clamp(p - 1)), [clamp]);
  const next = useCallback(() => setPly((p) => clamp(p + 1)), [clamp]);
  const start = useCallback(() => setPly(0), []);
  const end = useCallback(() => setPly(totalPlies), [totalPlies]);

  useEffect(() => {
    if (locked) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      switch (e.key) {
        case 'ArrowLeft':
          e.preventDefault();
          prev();
          break;
        case 'ArrowRight':
          e.preventDefault();
          next();
          break;
        case 'ArrowUp':
          e.preventDefault();
          start();
          break;
        case 'ArrowDown':
          e.preventDefault();
          end();
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [locked, prev, next, start, end]);

  return { ply, goTo, prev, next, start, end };
}
