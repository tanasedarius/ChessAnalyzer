import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import {
  BEST_MOVE_ARROW_COLOR,
  SECOND_BEST_ARROW_COLOR,
} from '../chess/boardTheme';
import { useSession } from '../context/SessionContext';
import { useSettings } from '../context/SettingsContext';

/**
 * The ⚙ Analysis panel, shared by the analyzer and the puzzle page.
 *
 * One panel component over one preferences source (SessionContext's
 * AnalyzerPrefs, plus the stored explore depth) means the two boards cannot
 * drift apart: a toggle flipped on either page applies to both.
 *
 * Rendered inline by its host, under the board controls, so it can never
 * overlap or shift the board.
 */
export function AnalysisDisplayPanel({
  onClose,
  showAutoPlay = false,
  idPrefix = 'an',
}: {
  onClose: () => void;
  /** Auto-play is an analyzer-only control; the puzzle board has no playback. */
  showAutoPlay?: boolean;
  /** Keeps input ids unique if two panels ever render at once. */
  idPrefix?: string;
}) {
  const { analyzerPrefs, patchAnalyzerPrefs } = useSession();
  const { settings, refresh: refreshSettings } = useSettings();

  // Mirrors the stored explore depth while the slider is being dragged; the
  // value is written back to the settings table on release.
  const [exploreDepth, setExploreDepth] = useState(settings?.explore_depth ?? 12);
  useEffect(() => {
    if (settings) setExploreDepth(settings.explore_depth);
  }, [settings?.explore_depth]);

  const commitExploreDepth = useCallback(() => {
    void api
      .updateSettings({ explore_depth: exploreDepth })
      .then(() => refreshSettings())
      .catch(() => {
        /* non-fatal: the slider just will not persist */
      });
  }, [exploreDepth, refreshSettings]);

  return (
    <div className="card analysis-panel">
      <div className="analysis-panel-head">
        <strong>Analysis display</strong>
        <button
          className="btn secondary analysis-panel-close"
          onClick={onClose}
          aria-label="Close analysis settings"
        >
          ✕
        </button>
      </div>

      <label className="analysis-opt">
        <input
          type="checkbox"
          checked={analyzerPrefs.bestArrow}
          onChange={(e) => patchAnalyzerPrefs({ bestArrow: e.target.checked })}
        />
        <span
          className="arrow-swatch"
          style={{ background: BEST_MOVE_ARROW_COLOR }}
        />
        Best move arrow
      </label>

      <label className="analysis-opt">
        <input
          type="checkbox"
          checked={analyzerPrefs.secondBestArrow}
          onChange={(e) =>
            patchAnalyzerPrefs({ secondBestArrow: e.target.checked })
          }
        />
        <span
          className="arrow-swatch"
          style={{ background: SECOND_BEST_ARROW_COLOR }}
        />
        Second best move arrow
      </label>

      <label className="analysis-opt">
        <input
          type="checkbox"
          checked={analyzerPrefs.moveTypeIcon}
          onChange={(e) =>
            patchAnalyzerPrefs({ moveTypeIcon: e.target.checked })
          }
        />
        Move-type icon on the board
      </label>

      <label className="analysis-opt">
        <input
          type="checkbox"
          checked={analyzerPrefs.evalBar}
          onChange={(e) => patchAnalyzerPrefs({ evalBar: e.target.checked })}
        />
        Eval bar beside the board
      </label>

      <div className="field">
        <label htmlFor={`${idPrefix}-explore-depth`}>
          Explore engine depth ({exploreDepth})
        </label>
        <input
          id={`${idPrefix}-explore-depth`}
          type="range"
          min={6}
          max={20}
          value={exploreDepth}
          onChange={(e) => setExploreDepth(Number(e.target.value))}
          onPointerUp={commitExploreDepth}
          onKeyUp={commitExploreDepth}
        />
        <span className="hint">
          Used when you play your own moves on the board, here and in puzzle free
          play. Lower is snappier; takes effect on the next explored move.
        </span>
      </div>

      {showAutoPlay && (
        <div className="field">
          <label htmlFor={`${idPrefix}-autoplay`}>
            Auto-play speed ({(analyzerPrefs.autoPlayMs / 1000).toFixed(1)}s per
            move)
          </label>
          <input
            id={`${idPrefix}-autoplay`}
            type="range"
            min={200}
            max={3000}
            step={100}
            value={analyzerPrefs.autoPlayMs}
            onChange={(e) =>
              patchAnalyzerPrefs({ autoPlayMs: Number(e.target.value) })
            }
          />
          <span className="hint">
            Speed of the ▶▶ button in the controls above.
          </span>
        </div>
      )}
    </div>
  );
}
