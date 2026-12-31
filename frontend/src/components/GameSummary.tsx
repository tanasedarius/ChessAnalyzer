import type { GameDetail } from '../api/types';
import { CLASS_ORDER, classStyle } from '../chess/classification';

// Per-player accuracy, classification counts, opening, and turning point.
export function GameSummary({
  game,
  onJumpToPly,
}: {
  game: GameDetail;
  onJumpToPly: (ply: number) => void;
}) {
  const { white_stats: ws, black_stats: bs, turning_point: tp } = game;
  if (!ws || !bs) return null;

  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Summary</h3>

      <div className="accuracy-row">
        <div className="acc-box">
          <div className="muted">{game.white || 'White'}</div>
          <div className="big">{ws.accuracy.toFixed(1)}%</div>
          <div className="muted">ACPL {ws.acpl.toFixed(0)}</div>
        </div>
        <div className="acc-box">
          <div className="muted">{game.black || 'Black'}</div>
          <div className="big">{bs.accuracy.toFixed(1)}%</div>
          <div className="muted">ACPL {bs.acpl.toFixed(0)}</div>
        </div>
      </div>

      <div style={{ margin: '12px 0' }}>
        <div className="muted">Opening</div>
        <div>
          {game.opening_name || '—'} {game.eco && <span className="muted">({game.eco})</span>}
        </div>
      </div>

      <div className="summary-counts">
        <div className="muted" style={{ gridColumn: '1' }}>
          Classification
        </div>
        <div className="muted" style={{ textAlign: 'right' }}>
          {game.white || 'W'}
        </div>
        <div className="muted" style={{ textAlign: 'right' }}>
          {game.black || 'B'}
        </div>
        {CLASS_ORDER.map((c) => {
          const w = ws.counts[c] ?? 0;
          const b = bs.counts[c] ?? 0;
          if (w === 0 && b === 0) return null;
          const style = classStyle(c);
          return (
            <Row key={c} label={c} color={style?.color ?? '#888'} w={w} b={b} />
          );
        })}
      </div>

      {tp && (
        <div style={{ marginTop: 12 }}>
          <div className="muted">Biggest turning point</div>
          <button className="btn secondary" onClick={() => onJumpToPly(tp.ply)}>
            {tp.move_number}
            {tp.color === 'white' ? '.' : '...'} {tp.san} — swing{' '}
            {(tp.swing / 100).toFixed(1)}
          </button>
        </div>
      )}
    </div>
  );
}

function Row({
  label,
  color,
  w,
  b,
}: {
  label: string;
  color: string;
  w: number;
  b: number;
}) {
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span
          style={{
            width: 10,
            height: 10,
            borderRadius: 2,
            background: color,
            display: 'inline-block',
          }}
        />
        {label}
      </div>
      <div style={{ textAlign: 'right' }}>{w}</div>
      <div style={{ textAlign: 'right' }}>{b}</div>
    </>
  );
}
