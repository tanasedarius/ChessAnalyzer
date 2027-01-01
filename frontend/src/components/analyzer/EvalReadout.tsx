import type { MoveDTO } from '../../api/types';
import type { ClassStyle } from '../../chess/classification';
import { formatEval } from '../../chess/eval';
import { ClassificationIcon, ICON_SIZE } from '../ClassificationIcon';

/**
 * The line under the board: the eval, a mate chip when one is forced, and the
 * classification of the move that produced the position.
 *
 * Shown in BOTH modes — while exploring it describes the mainline move the
 * variation branched from, which is why the caller passes `exploring`.
 */
export function EvalReadout({
  evalCp,
  mateIn,
  move,
  style,
  exploring,
}: {
  evalCp: number;
  /** Forced-mate distance from the side to move; null when not a mate. */
  mateIn: number | null;
  move: MoveDTO | undefined;
  style: ClassStyle | null;
  exploring: boolean;
}) {
  return (
    <div style={{ marginTop: 6 }} className="muted">
      Eval: <strong>{formatEval(evalCp)}</strong>
      {mateIn !== null && mateIn !== 0 && (
        <>
          {' '}
          <span
            className="variation-tag mate-tag"
            title={
              mateIn > 0
                ? `The side to move mates in ${mateIn}`
                : `The side to move is mated in ${Math.abs(mateIn)}`
            }
          >
            M{Math.abs(mateIn)}
          </span>
        </>
      )}
      {move && style && (
        <>
          {' '}· {exploring ? 'branched from ' : ''}
          {move.san}{' '}
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              verticalAlign: 'middle',
            }}
          >
            <ClassificationIcon
              classification={move.classification}
              size={ICON_SIZE.inline}
            />
            <strong style={{ color: style.color }}>{style.label}</strong>
          </span>
        </>
      )}
    </div>
  );
}
