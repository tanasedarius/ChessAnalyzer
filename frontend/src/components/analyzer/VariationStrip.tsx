import type { ExploreResponse } from '../../api/types';
import { formatEval } from '../../chess/eval';
import type { ExploreMove } from '../../hooks/useExplore';
import { ClassificationIcon, ICON_SIZE } from '../ClassificationIcon';
import { Spinner } from '../Spinner';

/** The moves played in the current variation, plus the engine's view of it. */
export function VariationStrip({
  moves,
  info,
  thinking,
}: {
  moves: ExploreMove[];
  info: ExploreResponse | null;
  thinking: boolean;
}) {
  return (
    <div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          flexWrap: 'wrap',
        }}
      >
        <span className="variation-tag">Variation</span>
        {moves.map((m, i) => (
          <span
            key={`${i}-${m.san}`}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}
          >
            <span style={{ fontWeight: 600 }}>{m.san}</span>
            {m.classification && (
              <ClassificationIcon
                classification={m.classification}
                size={ICON_SIZE.compact}
              />
            )}
          </span>
        ))}
      </div>
      <div className="muted" style={{ marginTop: 4 }}>
        {thinking ? (
          <Spinner label="Engine thinking…" />
        ) : info ? (
          <>
            Engine: {formatEval(info.eval_cp)} · best {info.best_move_san}
          </>
        ) : (
          'Engine unavailable for this position.'
        )}
      </div>
    </div>
  );
}
