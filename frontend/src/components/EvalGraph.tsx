import { useMemo } from 'react';
import type { MoveDTO } from '../api/types';
import { CLASS_STYLES, GRAPH_MARKED } from '../chess/classification';
import { whiteBarFraction } from '../chess/eval';

// chess.com-style evaluation graph: the area above the equality line is filled
// light (White better) and below it dark (Black better), with a dot at every
// inaccuracy / mistake / miss / blunder in that classification's colour.
// Clicking anywhere jumps to the nearest ply.
const WIDTH = 320;
const HEIGHT = 96;
const MID = HEIGHT / 2;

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
    return { line: path, area: `${path} L${WIDTH},${MID} L0,${MID} Z`, points: pts };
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
      preserveAspectRatio="none"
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

      {/* Backdrop: light half on top, dark half below. */}
      <rect x={0} y={0} width={WIDTH} height={MID} fill="#f4f3f1" />
      <rect x={0} y={MID} width={WIDTH} height={HEIGHT - MID} fill="#8b8987" />

      {/* Advantage fills. */}
      <path d={area} fill="#ffffff" clipPath="url(#eg-clip-white)" />
      <path d={area} fill="#3d3b39" clipPath="url(#eg-clip-black)" />

      {/* Equality line. */}
      <line
        x1={0}
        y1={MID}
        x2={WIDTH}
        y2={MID}
        stroke="#6f6d6a"
        strokeWidth={1}
        strokeDasharray="4 3"
      />

      {/* Eval curve. */}
      <path
        d={line}
        fill="none"
        stroke="#4a4845"
        strokeWidth={1.4}
        strokeLinejoin="round"
      />

      {/* Error markers in classification colours. */}
      {markers.map((p) => {
        const style =
          CLASS_STYLES[p.move.classification as keyof typeof CLASS_STYLES];
        return (
          <circle
            key={p.ply}
            cx={p.x}
            cy={p.y}
            r={3.6}
            fill={style.color}
            stroke="#ffffff"
            strokeWidth={1.2}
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
          stroke="#81b64c"
          strokeWidth={1.8}
        />
      )}
    </svg>
  );
}
