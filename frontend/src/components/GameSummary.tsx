import { Fragment } from 'react';
import type { Classification, GameDetail, PlayerStats } from '../api/types';
import { CLASS_ORDER } from '../chess/classification';
import { ClassificationIcon, ICON_SIZE } from './ClassificationIcon';

/** A small ⓘ whose explanation appears on hover or keyboard focus. */
function InfoTip({ text, label }: { text: string; label: string }) {
  return (
    <button type="button" className="info-tip" aria-label={label} title={text}>
      i
      <span className="info-tip-text" role="tooltip">
        {text}
      </span>
    </button>
  );
}

const ACPL_HELP =
  'Average Centipawn Loss — the average evaluation given up per move versus ' +
  "the engine's best move, in hundredths of a pawn. Lower is better.";

const PHASE_HELP =
  'A rough approximation derived from accuracy — NOT an official rating. ' +
  'Phase accuracy is mapped onto an Elo-like scale through fixed anchor ' +
  'points (roughly 70% ≈ 1100, 80% ≈ 1500, 85% ≈ 1750, 90% ≈ 2050, 96% ≈ ' +
  '2500) and rounded to the nearest 25. Accuracy measures lost win ' +
  'probability, so a phase whose result was already decided can score high ' +
  'even on loose moves — read the endgame figure with that in mind. Phases ' +
  'with fewer than 3 moves show a dash.';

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
          <div className="player-colour">White</div>
          <div className="muted">{game.white || '—'}</div>
          <div className="big">{ws.accuracy.toFixed(1)}%</div>
          <div className="muted">
            ACPL {ws.acpl.toFixed(0)}
            <InfoTip text={ACPL_HELP} label="What is ACPL?" />
          </div>
        </div>
        <div className="acc-box">
          <div className="player-colour">Black</div>
          <div className="muted">{game.black || '—'}</div>
          <div className="big">{bs.accuracy.toFixed(1)}%</div>
          <div className="muted">
            ACPL {bs.acpl.toFixed(0)}
            <InfoTip text={ACPL_HELP} label="What is ACPL?" />
          </div>
        </div>
      </div>

      <div style={{ margin: '12px 0' }}>
        <div className="muted">Opening</div>
        <div>
          {game.opening_name || '—'} {game.eco && <span className="muted">({game.eco})</span>}
        </div>
      </div>

      <PhaseStrength white={ws} black={bs} game={game} />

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
          return <Row key={c} label={c} w={w} b={b} />;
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
  w,
  b,
}: {
  label: Exclude<Classification, ''>;
  w: number;
  b: number;
}) {
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <ClassificationIcon classification={label} size={ICON_SIZE.summary} />
        {label}
      </div>
      <div style={{ textAlign: 'right' }}>{w}</div>
      <div style={{ textAlign: 'right' }}>{b}</div>
    </>
  );
}

// Phases in the order they occur, with the backend's key for each.
const PHASE_ROWS: { key: string; label: string }[] = [
  { key: 'opening', label: 'Opening' },
  { key: 'middlegame', label: 'Middlegame' },
  { key: 'endgame', label: 'Endgame' },
];

/**
 * Per-phase accuracy and estimated strength.
 *
 * Hidden entirely for analyses cached before the per-phase fields existed, so
 * an old game shows the summary it always did until it is re-analysed.
 */
function PhaseStrength({
  white,
  black,
  game,
}: {
  white: PlayerStats;
  black: PlayerStats;
  game: GameDetail;
}) {
  const hasData =
    Object.keys(white.phases ?? {}).length > 0 ||
    Object.keys(black.phases ?? {}).length > 0;
  if (!hasData) return null;

  const cell = (stats: PlayerStats, key: string) => {
    const p = stats.phases?.[key];
    if (!p || p.moves === 0) {
      return { accuracy: '—', estimate: '—', title: 'No moves in this phase' };
    }
    return {
      accuracy: `${p.accuracy.toFixed(1)}%`,
      estimate: p.estimated === null ? '—' : `~${p.estimated}`,
      title:
        p.estimated === null
          ? `Only ${p.moves} move${p.moves === 1 ? '' : 's'} — too few to estimate from`
          : `${p.moves} moves, ACPL ${p.acpl.toFixed(0)}`,
    };
  };

  return (
    <div style={{ margin: '12px 0' }}>
      <div className="muted">
        Estimated strength by phase
        <InfoTip
          text={PHASE_HELP}
          label="How estimated strength is calculated"
        />
      </div>
      <div className="phase-table">
        <div className="phase-head" />
        <div className="phase-head" title={game.white}>
          {game.white || 'White'}
        </div>
        <div className="phase-head" title={game.black}>
          {game.black || 'Black'}
        </div>

        {PHASE_ROWS.map(({ key, label }) => {
          const w = cell(white, key);
          const b = cell(black, key);
          return (
            <Fragment key={key}>
              <div className="phase-label">{label}</div>
              <div className="phase-cell" title={w.title}>
                <span className="phase-est">{w.estimate}</span>
                <span className="muted phase-acc">{w.accuracy}</span>
              </div>
              <div className="phase-cell" title={b.title}>
                <span className="phase-est">{b.estimate}</span>
                <span className="muted phase-acc">{b.accuracy}</span>
              </div>
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}
