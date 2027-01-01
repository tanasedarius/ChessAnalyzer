import { Spinner } from '../Spinner';

/**
 * The card shown while a game has no finished analysis: either the live
 * progress of a run, or the prompt to start one.
 */
export function AnalysisProgressCard({
  analyzing,
  progress,
  onStart,
}: {
  analyzing: boolean;
  /** 0..1 */
  progress: number;
  onStart: () => void;
}) {
  if (analyzing) {
    return (
      <div className="card">
        <div style={{ marginBottom: 8 }}>
          <Spinner label={`Analyzing… ${Math.round(progress * 100)}%`} />
        </div>
        <div className="progress-bar">
          <div className="fill" style={{ width: `${progress * 100}%` }} />
        </div>
        <span className="hint" style={{ display: 'block', marginTop: 8 }}>
          You can keep stepping through the game while this runs.
        </span>
      </div>
    );
  }

  return (
    <div className="card">
      <p className="muted" style={{ marginTop: 0 }}>
        This game is not analysed yet.
      </p>
      <button className="btn" onClick={onStart}>
        Analyze with Stockfish
      </button>
    </div>
  );
}
