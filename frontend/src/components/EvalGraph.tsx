import { useMemo } from 'react';
import type { MoveDTO } from '../api/types';
import { whiteBarFraction } from '../chess/eval';

// Area graph of the eval across the game (White-POV). Clicking jumps to a move.
export function EvalGraph({
  moves,
  currentPly,
  onSelect,
}: {
  moves: MoveDTO[];
  currentPly: number;
  onSelect: (ply: number) => void;
}) {
  const width = 320;
  const height = 90;

  const { path, area, points } = useMemo(() => {
    if (moves.length === 0) {
      return { path: '', area: '', points: [] as { x: number; y: number; ply: number }[] };
    }
    const n = moves.length;
    const pts = moves.map((m, i) => {
      const frac = whiteBarFraction(m.eval_after); // 0..1, 1 = white winning
      const x = (i / Math.max(1, n - 1)) * width;
      const y = (1 - frac) * height; // invert: white up = small y
      return { x, y, ply: m.ply };
    });
    const line = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const areaPath = `${line} L${width},${height} L0,${height} Z`;
    return { path: line, area: areaPath, points: pts };
  }, [moves]);

  if (moves.length === 0) return null;

  const midY = height / 2;
  const current = points.find((p) => p.ply === currentPly);

  return (
    <svg
      className="eval-graph"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      onClick={(e) => {
        const rect = (e.target as SVGElement).ownerSVGElement?.getBoundingClientRect();
        if (!rect) return;
        const relX = ((e.clientX - rect.left) / rect.width) * width;
        // Nearest point.
        let best = points[0];
        for (const p of points) if (Math.abs(p.x - relX) < Math.abs(best.x - relX)) best = p;
        onSelect(best.ply);
      }}
    >
      <rect x={0} y={0} width={width} height={midY} fill="#2f2d2a" />
      <rect x={0} y={midY} width={width} height={midY} fill="#232120" />
      <path d={area} fill="rgba(240,240,240,0.18)" />
      <path d={path} fill="none" stroke="#f0f0f0" strokeWidth={1.5} />
      <line x1={0} y1={midY} x2={width} y2={midY} stroke="#555" strokeDasharray="3 3" />
      {current && (
        <line
          x1={current.x}
          y1={0}
          x2={current.x}
          y2={height}
          stroke="#81b64c"
          strokeWidth={1.5}
        />
      )}
    </svg>
  );
}
