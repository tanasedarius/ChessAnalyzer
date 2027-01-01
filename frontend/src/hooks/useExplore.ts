import { useCallback, useRef, useState } from 'react';
import { api } from '../api/client';
import type { Classification, ExploreResponse } from '../api/types';

/** One move played inside a variation, with the badge it earned when played. */
export interface ExploreMove {
  san: string;
  from: string;
  to: string;
  classification: Classification;
}

/** A move the user played on the board, ready to be appended to a variation. */
export interface PlayedMove {
  /** Position the move was played from. */
  baseFen: string;
  /** Position it produced. */
  fenAfter: string;
  san: string;
  from: string;
  to: string;
  /**
   * Eval to seed the bar with when this move STARTS a variation, so the bar
   * never blanks on entry. Ignored while already exploring.
   */
  seedEvalCp: number;
}

export interface Explore {
  exploring: boolean;
  /** Position on the board while exploring; "" when not. */
  fen: string;
  moves: ExploreMove[];
  /** Engine's view of the explored position; null while unavailable. */
  info: ExploreResponse | null;
  /** Held across requests so the eval bar keeps a real number in flight. */
  evalCp: number;
  thinking: boolean;
  /** Append a move, entering explore mode if we were on the mainline. */
  playMove: (move: PlayedMove) => void;
  /** Leave the variation and invalidate any in-flight evaluation. */
  exit: () => void;
}

/**
 * Explore ("variation") mode: the state behind playing your own moves on the
 * analyzer board, plus the sequence-guarded engine evaluation of each one.
 *
 * A variation never touches the cached mainline analysis — nothing here writes
 * to the server.
 */
export function useExplore(): Explore {
  const [exploring, setExploring] = useState(false);
  const [fen, setFen] = useState('');
  // Each explored move keeps the classification it was given when played.
  const [moves, setMoves] = useState<ExploreMove[]>([]);
  const [info, setInfo] = useState<ExploreResponse | null>(null);
  // Held separately from `info` so the eval bar keeps showing a real number
  // while an engine request is in flight, instead of dropping to zero.
  const [evalCp, setEvalCp] = useState(0);
  const [thinking, setThinking] = useState(false);
  // Guards against a slow earlier response overwriting a newer position's eval
  // or landing a badge on the wrong move.
  const seqRef = useRef(0);

  const exit = useCallback(() => {
    seqRef.current += 1; // invalidate any in-flight eval
    setExploring(false);
    setFen('');
    setMoves([]);
    setInfo(null);
    setThinking(false);
  }, []);

  /** Evaluate an explored position AND classify the move that produced it.
   *
   * One request does both (the backend reuses the full-game classification
   * code at the lighter explore depth). The sequence guard means a slow earlier
   * reply can neither flicker the eval bar nor badge the wrong move. */
  const evaluate = useCallback(
    (fenBefore: string, moveUci: string, fenAfter: string, moveIndex: number) => {
      const seq = ++seqRef.current;
      setThinking(true);
      void api
        .explore({ fen: fenAfter, fenBefore, moveUci })
        .then((r) => {
          if (seq !== seqRef.current) return; // superseded
          setInfo(r);
          setEvalCp(r.eval_cp);
          if (r.classification) {
            setMoves((prev) =>
              prev.map((m, i) =>
                i === moveIndex ? { ...m, classification: r.classification } : m,
              ),
            );
          }
        })
        .catch(() => {
          if (seq !== seqRef.current) return;
          setInfo(null); // keep the last eval on the bar
        })
        .finally(() => {
          if (seq === seqRef.current) setThinking(false);
        });
    },
    [],
  );

  const playMove = useCallback(
    ({ baseFen, fenAfter, san, from, to, seedEvalCp }: PlayedMove) => {
      const entry: ExploreMove = { san, from, to, classification: '' };
      // Index this move will occupy, so the async classification lands on it.
      const moveIndex = exploring ? moves.length : 0;
      if (!exploring) {
        setExploring(true);
        setMoves([entry]);
        // Seed the bar with the mainline eval so it never blanks on entry.
        setEvalCp(seedEvalCp);
      } else {
        setMoves((prev) => [...prev, entry]);
      }
      setFen(fenAfter);
      evaluate(baseFen, `${from}${to}`, fenAfter, moveIndex);
    },
    [exploring, moves.length, evaluate],
  );

  return {
    exploring,
    fen,
    moves,
    info,
    evalCp,
    thinking,
    playMove,
    exit,
  };
}
