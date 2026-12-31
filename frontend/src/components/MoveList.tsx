import { Fragment, useEffect, useRef } from 'react';
import type { MoveDTO } from '../api/types';
import { classStyle } from '../chess/classification';

// Two-column (white/black) SAN move list with per-move classification badges.
// currentPly is the ply currently shown on the board (0 = start position).
export function MoveList({
  moves,
  currentPly,
  onSelect,
}: {
  moves: MoveDTO[];
  currentPly: number;
  onSelect: (ply: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const currentRef = useRef<HTMLDivElement>(null);

  // Keep the current move scrolled into view as you navigate.
  useEffect(() => {
    currentRef.current?.scrollIntoView({ block: 'nearest' });
  }, [currentPly]);

  // Group plies into full moves: [{num, white?, black?}].
  const rows: { num: number; white?: MoveDTO; black?: MoveDTO }[] = [];
  for (const m of moves) {
    const last = rows[rows.length - 1];
    if (m.color === 'white') {
      rows.push({ num: m.move_number, white: m });
    } else if (last && last.num === m.move_number && !last.black) {
      last.black = m;
    } else {
      rows.push({ num: m.move_number, black: m });
    }
  }

  const cell = (m: MoveDTO | undefined) => {
    if (!m) return <div />;
    const style = classStyle(m.classification);
    const isCurrent = m.ply === currentPly;
    return (
      <div
        ref={isCurrent ? currentRef : undefined}
        className={`move-cell${isCurrent ? ' current' : ''}`}
        onClick={() => onSelect(m.ply)}
      >
        <span>{m.san}</span>
        {style && (
          <span
            className="class-badge"
            title={style.label}
            style={{ background: style.color, color: style.text }}
          >
            {style.symbol}
          </span>
        )}
      </div>
    );
  };

  return (
    <div className="card">
      <div className="move-list" ref={containerRef}>
        {rows.map((r) => (
          <Fragment key={r.num}>
            <div className="movenum">{r.num}.</div>
            <div>{cell(r.white)}</div>
            <div>{cell(r.black)}</div>
          </Fragment>
        ))}
      </div>
    </div>
  );
}
