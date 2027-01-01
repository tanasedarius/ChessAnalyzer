import { Spinner } from '../Spinner';

/**
 * Label for the forced-mate button.
 *
 * The old label read "Show mate (M4) against", which was confusing in both
 * directions: the dangling "against" said nothing about who was mating, and M1
 * read as "mate in 1 move" only by luck of the abbreviation.
 */
function mateButtonLabel(mateIn: number): string {
  const n = Math.abs(mateIn);
  const moves = `${n} move${n === 1 ? '' : 's'}`;
  return mateIn > 0 ? `♛ Show mate in ${moves}` : `♛ Opponent mates in ${moves}`;
}

/**
 * The transport bar under the board: ⏮ ◀ [▶▶ auto] ▶ ⏭, flip, the gear toggle,
 * and the situational "return to game" / "show mate" buttons.
 *
 * Presentational. `onNavigate` wraps each step so the page can cancel auto-play
 * and leave explore/mate mode in one place.
 */
export function PlaybackControls({
  onNavigate,
  nav,
  autoPlaying,
  onToggleAutoPlay,
  onFlip,
  analysisPanelOpen,
  onToggleAnalysisPanel,
  exploring,
  onExitExplore,
  mateIn,
  mateLoading,
  onShowMate,
}: {
  /** Runs an action as deliberate navigation (stops auto-play, exits modes). */
  onNavigate: (action: () => void) => void;
  nav: { start: () => void; prev: () => void; next: () => void; end: () => void };
  autoPlaying: boolean;
  onToggleAutoPlay: () => void;
  onFlip: () => void;
  analysisPanelOpen: boolean;
  onToggleAnalysisPanel: () => void;
  exploring: boolean;
  onExitExplore: () => void;
  /** Forced-mate distance from the side to move, or null when not a mate. */
  mateIn: number | null;
  mateLoading: boolean;
  onShowMate: () => void;
}) {
  const navButton = (label: string, action: () => void) => (
    <button className="btn secondary" onClick={() => onNavigate(action)}>
      {label}
    </button>
  );

  return (
    <div className="toolbar">
      {navButton('⏮', nav.start)}
      {navButton('◀', nav.prev)}
      {/* Auto-play sits in the middle of the transport controls. */}
      <button
        className={`btn${autoPlaying ? '' : ' secondary'}`}
        onClick={onToggleAutoPlay}
        aria-pressed={autoPlaying}
        title={
          autoPlaying ? 'Pause auto-play' : 'Play the game through automatically'
        }
      >
        {autoPlaying ? '❚❚' : '▶▶'}
      </button>
      {navButton('▶', nav.next)}
      {navButton('⏭', nav.end)}
      <button className="btn secondary" onClick={onFlip}>
        ⇅ Flip
      </button>
      {/* Display options live in the gear panel, not on this bar. */}
      <button
        className="btn secondary"
        onClick={onToggleAnalysisPanel}
        aria-expanded={analysisPanelOpen}
        title="Analysis display settings"
      >
        ⚙ Analysis
      </button>
      {exploring && (
        <button className="btn" onClick={onExitExplore}>
          ← Return to game
        </button>
      )}
      {/* Only shown when the engine says this position is a forced mate with a
          sequence left to play. */}
      {mateIn !== null && (
        <button
          className="btn btn-mate"
          onClick={onShowMate}
          disabled={mateLoading}
          title={
            mateIn > 0
              ? `The side to move forces mate in ${mateIn}`
              : `The side to move is mated in ${Math.abs(mateIn)}`
          }
        >
          {mateLoading ? <Spinner /> : mateButtonLabel(mateIn)}
        </button>
      )}
    </div>
  );
}
