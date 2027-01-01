import type { CSSProperties } from 'react';
import { formatEval, whiteBarFraction } from '../chess/eval';

// Vertical eval bar, chess.com-style: White fills from the bottom, Black from
// the top. The ends are labelled "W" / "B" so the sides are unambiguous, and
// both the fill direction and the labels follow the board orientation — when
// the board is flipped, White sits at the top and the labels swap with it.
//
// Height is driven by the flex row it lives in (`.board-row`), so it always
// matches the board and never stretches down past it.
export function EvalBar({ cp, flipped }: { cp: number; flipped: boolean }) {
  const whitePct = whiteBarFraction(cp) * 100;
  const label = formatEval(cp);

  // Which physical end White occupies, given the board orientation.
  const whiteEnd: 'top' | 'bottom' = flipped ? 'top' : 'bottom';
  const blackEnd: 'top' | 'bottom' = flipped ? 'bottom' : 'top';

  const whiteStyle: CSSProperties = {
    position: 'absolute',
    left: 0,
    right: 0,
    height: `${whitePct}%`,
    [whiteEnd]: 0,
  };

  // The numeric eval sits on White's end, so it is dark text on the white fill
  // once White has any meaningful share of the bar. Each ink is the OPPOSITE
  // fill's colour, so contrast holds under every theme without extra tokens.
  const numStyle: CSSProperties = {
    position: 'absolute',
    left: 0,
    right: 0,
    textAlign: 'center',
    color: whitePct > 12 ? 'var(--eval-black)' : 'var(--eval-white)',
    [whiteEnd]: 14,
  };

  const endLabel = (side: 'top' | 'bottom', text: string): CSSProperties => ({
    position: 'absolute',
    left: 0,
    right: 0,
    textAlign: 'center',
    fontSize: 9,
    fontWeight: 800,
    lineHeight: '12px',
    letterSpacing: '0.02em',
    pointerEvents: 'none',
    [side]: 1,
    // Each label sits on its own side's colour, so invert against it.
    color: text === 'W' ? 'var(--eval-black)' : 'var(--eval-white)',
  });

  return (
    <div
      className="eval-bar"
      title={`Evaluation ${label} (White bottom, Black top)`}
      style={{ position: 'relative' }}
    >
      <div className="white-part" style={whiteStyle} />
      {/* Labels are drawn last so they stay above the fill. */}
      <div style={endLabel(blackEnd, 'B')}>B</div>
      <div className="eval-num" style={numStyle}>
        {label}
      </div>
      <div style={endLabel(whiteEnd, 'W')}>W</div>
    </div>
  );
}
