import { Spinner } from '../Spinner';

/** The AI-explanation card. Always about the MAINLINE move at the current ply. */
export function ExplainPanel({
  available,
  hasMove,
  loading,
  text,
  error,
  onExplain,
}: {
  /** False when no Gemini key is configured. */
  available: boolean;
  /** False at the start position, where there is no move to explain. */
  hasMove: boolean;
  loading: boolean;
  text: string | null;
  error: string | null;
  onExplain: () => void;
}) {
  return (
    <div className="card">
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
        }}
      >
        <strong>AI explanation</strong>
        <button
          className="btn secondary"
          onClick={onExplain}
          disabled={!available || !hasMove || loading}
          title={
            !available
              ? 'Add a Gemini API key in Settings to enable explanations.'
              : !hasMove
                ? 'Step to a move first.'
                : ''
          }
        >
          {loading ? <Spinner /> : 'Explain this move'}
        </button>
      </div>
      {error && <div className="error">{error}</div>}
      {loading && !text && (
        <div className="muted" style={{ marginTop: 10 }}>
          <Spinner label="Asking the model…" />
        </div>
      )}
      {text && (
        <div className="explain-box" style={{ marginTop: 10 }}>
          {text}
        </div>
      )}
      {!loading && !text && !error && (
        <p className="hint" style={{ marginBottom: 0, marginTop: 10 }}>
          {!available
            ? 'Add a Gemini API key in Settings to enable explanations.'
            : hasMove
              ? 'Ask for a plain-language explanation of this move.'
              : 'Step to a move to explain it.'}
        </p>
      )}
    </div>
  );
}
