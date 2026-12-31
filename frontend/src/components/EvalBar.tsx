import type { CSSProperties } from 'react';
import { formatEval, whiteBarFraction } from '../chess/eval';

// Vertical eval bar. The white portion fills from the bottom (or the top, when
// the board is flipped so White sits at the top). Height matches the board.
export function EvalBar({ cp, flipped }: { cp: number; flipped: boolean }) {
  const whitePct = whiteBarFraction(cp) * 100;
  const label = formatEval(cp);

  const whiteStyle: CSSProperties = {
    position: 'absolute',
    left: 0,
    right: 0,
    height: `${whitePct}%`,
    ...(flipped ? { top: 0 } : { bottom: 0 }),
  };
  const numStyle: CSSProperties = {
    position: 'absolute',
    left: 0,
    right: 0,
    color: whitePct > 50 ? '#222' : '#eee',
    ...(flipped ? { top: 2 } : { bottom: 2 }),
  };

  return (
    <div className="eval-bar" title={`Evaluation: ${label}`} style={{ position: 'relative' }}>
      <div className="white-part" style={whiteStyle} />
      <div className="eval-num" style={numStyle}>
        {label}
      </div>
    </div>
  );
}
