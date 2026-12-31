import { useMemo } from 'react';
import type { MoveDTO } from '../api/types';
import { CLASS_STYLES, GRAPH_MARKED } from '../chess/classification';
import { whiteBarFraction } from '../chess/eval';

// chess.com-style evaluation graph.
//
// The viewBox matches the rendered aspect ratio and scales with
// `preserveAspectRatio="xMidYMid meet"` (plus `height: auto` in CSS), so the
// chart never stretches vertically. The previous 320x96 box with
// `preserveAspectRatio="none"` was squashed into whatever width the board
// column happened to be.
//
// Reading it: a mid-grey field with the area under the curve filled near-WHITE
// above the equality line (White is better) and near-BLACK below it (Black is
// better) — three clearly distinct tones. Dots mark every inaccuracy, mistake,
// miss and blunder in that classification's colour.
const WIDTH = 480;
const HEIGHT = 150;
const MID = HEIGHT / 2;

// Colours come from the central theme (styles.css) via CSS custom properties;
// SVG `fill`/`stroke` resolve var() the same way CSS does.
const FIELD = 'var(--graph-field)';
const WHITE_FILL = 'var(--graph-white)';
const BLACK_FILL = 'var(--graph-black)';
const CURVE = 'var(--graph-line)';
const EQUALITY = 'var(--graph-equality)';
const HALO = 'var(--graph-halo)';

export function EvalGraph({
  moves,
  currentPly,
  onSelect,
}: {
  moves: MoveDTO[];
  currentPly: number;
  onSelect: (ply: number) => void;
}) {
  const { line, area, points } = useMemo(() => {
    if (moves.length === 0) {
      return {
        line: '',
        area: '',
        points: [] as { x: number; y: number; ply: number; move: MoveDTO }[],
      };
    }
    const n = moves.length;
    const pts = moves.map((m, i) => ({
      x: (i / Math.max(1, n - 1)) * WIDTH,
      // whiteBarFraction: 1 = White winning -> small y (top of the chart).
      y: (1 - whiteBarFraction(m.eval_after)) * HEIGHT,
      ply: m.ply,
      move: m,
    }));

    const path = pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
      .join(' ');

    // One closed area down to the equality line; the two clip paths below split
    // it into the White-advantage part (above) and Black-advantage part (below).
    return {
      line: path,
      area: `${path} L${WIDTH},${MID} L0,${MID} Z`,
      points: pts,
    };
  }, [moves]);

  if (moves.length === 0) return null;

  const current = points.find((p) => p.ply === currentPly);
  const markers = points.filter((p) =>
    GRAPH_MARKED.includes(
      p.move.classification as (typeof GRAPH_MARKED)[number],
    ),
  );

  const jumpFromEvent = (clientX: number, target: SVGElement) => {
    const svg = target.ownerSVGElement ?? (target as SVGSVGElement);
    const rect = svg.getBoundingClientRect();
    const relX = ((clientX - rect.left) / rect.width) * WIDTH;
    let best = points[0];
    for (const p of points) {
      if (Math.abs(p.x - relX) < Math.abs(best.x - relX)) best = p;
    }
    onSelect(best.ply);
  };

  return (
    <svg
      className="eval-graph"
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      preserveAspectRatio="xMidYMid meet"
      onClick={(e) => jumpFromEvent(e.clientX, e.target as SVGElement)}
    >
      <defs>
        {/* Clip the White fill to everything above equality, Black below. */}
        <clipPath id="eg-clip-white">
          <rect x={0} y={0} width={WIDTH} height={MID} />
        </clipPath>
        <clipPath id="eg-clip-black">
          <rect x={0} y={MID} width={WIDTH} height={HEIGHT - MID} />
        </clipPath>
      </defs>

      {/* Neutral field. */}
      <rect x={0} y={0} width={WIDTH} height={HEIGHT} fill={FIELD} />

      {/* Advantage fills. */}
      <path d={area} fill={WHITE_FILL} clipPath="url(#eg-clip-white)" />
      <path d={area} fill={BLACK_FILL} clipPath="url(#eg-clip-black)" />

      {/* Equality line. */}
      <line
        x1={0}
        y1={MID}
        x2={WIDTH}
        y2={MID}
        stroke={EQUALITY}
        strokeWidth={1.2}
        strokeDasharray="6 4"
      />

      {/* Eval curve. */}
      <path
        d={line}
        fill="none"
        stroke={CURVE}
        strokeWidth={1.6}
        strokeLinejoin="round"
      />

      {/* Side legend. Stroked underneath (paint-order) so the labels stay
          readable whichever fill happens to sit behind them. */}
      <text
        x={7}
        y={14}
        fontSize={11}
        fontWeight={800}
        fill="var(--text)"
        stroke={HALO}
        strokeWidth={2.5}
        paintOrder="stroke"
        fontFamily="'Segoe UI', system-ui, sans-serif"
        style={{ pointerEvents: 'none' }}
      >
        White better ▲
      </text>
      <text
        x={7}
        y={HEIGHT - 6}
        fontSize={11}
        fontWeight={800}
        fill="var(--text)"
        stroke={HALO}
        strokeWidth={2.5}
        paintOrder="stroke"
        fontFamily="'Segoe UI', system-ui, sans-serif"
        style={{ pointerEvents: 'none' }}
      >
        Black better ▼
      </text>

      {/* Marked moves (errors plus Brilliant/Great), each in its own
          classification colour — see GRAPH_MARKED. */}
      {markers.map((p) => {
        const style =
          CLASS_STYLES[p.move.classification as keyof typeof CLASS_STYLES];
        return (
          <circle
            key={p.ply}
            cx={p.x}
            cy={p.y}
            r={4.2}
            fill={style.color}
            stroke={HALO}
            strokeWidth={1.3}
            style={{ cursor: 'pointer' }}
            onClick={(e) => {
              e.stopPropagation();
              onSelect(p.ply);
            }}
          >
            <title>{`${p.move.move_number}${
              p.move.color === 'white' ? '.' : '...'
            } ${p.move.san} — ${style.label}`}</title>
          </circle>
        );
      })}

      {/* Current ply indicator. */}
      {current && (
        <line
          x1={current.x}
          y1={0}
          x2={current.x}
          y2={HEIGHT}
          stroke="var(--accent)"
          strokeWidth={2}
        />
      )}
    </svg>
  );
}
