import type { MatePlayback } from '../../hooks/useMatePlayback';

/** Header tag for the mate playback panel; never leaves a dangling "against". */
function mateTagLabel(mateIn: number): string {
  const n = Math.abs(mateIn);
  const moves = `${n} move${n === 1 ? '' : 's'}`;
  return mateIn > 0 ? `Forced mate in ${moves}` : `Mated in ${moves}`;
}

/**
 * Mate playback controls, replacing the usual move readout while a forced line
 * is being stepped through. Purely presentational: every action is a callback.
 */
export function MatePanel({
  playback,
  onStep,
  onExit,
}: {
  playback: MatePlayback;
  onStep: (to: number | ((current: number) => number)) => void;
  onExit: () => void;
}) {
  const atStart = playback.index === 0;
  const atEnd = playback.index >= playback.moves.length;

  return (
    <div className="card mate-panel">
      <div className="mate-panel-row">
        <span className="variation-tag mate-tag">
          {mateTagLabel(playback.mateIn)}
        </span>
        <span className="muted" style={{ fontSize: '0.8125rem' }}>
          move {playback.index} / {playback.moves.length}
        </span>
        <div className="spacer" />
        <button
          className="btn secondary"
          onClick={() => onStep(0)}
          disabled={atStart}
        >
          ⏮
        </button>
        <button
          className="btn secondary"
          onClick={() => onStep((i) => i - 1)}
          disabled={atStart}
        >
          ◀
        </button>
        <button
          className="btn secondary"
          onClick={() => onStep((i) => i + 1)}
          disabled={atEnd}
        >
          ▶
        </button>
        <button
          className="btn secondary"
          onClick={() => onStep(playback.moves.length)}
          disabled={atEnd}
        >
          ⏭
        </button>
        <button className="btn" onClick={onExit}>
          ← Return to game
        </button>
      </div>

      {/* The line itself; click any move to jump to it. */}
      <div className="mate-line">
        {playback.moves.map((m, i) => (
          <button
            key={`${i}-${m.uci}`}
            className={`btn secondary mate-move${
              playback.index === i + 1 ? ' is-current' : ''
            }`}
            onClick={() => onStep(i + 1)}
          >
            {m.san}
          </button>
        ))}
      </div>

      {!playback.reachesMate && (
        <span className="hint">
          The engine ran out of search budget before reaching mate; this is the
          best forced line it found.
        </span>
      )}
    </div>
  );
}
