import { useCallback, useEffect, useState } from 'react';
import { Chessboard } from 'react-chessboard';
import { api, ApiError } from '../api/client';
import type { ConnectionTest, SettingsUpdate } from '../api/types';
import { useSettings } from '../context/SettingsContext';
import { BOARD_STYLE, BOARD_THEMES, squareStylesFor } from '../chess/boardTheme';
import {
  availablePieceSets,
  customPiecesFor,
  PIECE_SETS,
} from '../chess/pieceSets';
import { playSound } from '../audio/sounds';
import { Spinner } from '../components/Spinner';

// Sentinel for the "Custom…" option in the model picker.
const CUSTOM_MODEL = '__custom__';

// App themes offered in the picker, grouped light/dark. Each value matches a
// variable set in styles.css (`dark` is the :root default), so adding a theme
// there and a row here is the whole job.
const APP_THEMES: { group: string; themes: { value: string; label: string }[] }[] =
  [
    {
      group: 'Dark',
      themes: [
        { value: 'dark', label: 'Dark (default)' },
        { value: 'midnight', label: 'Midnight' },
        { value: 'slate', label: 'Slate' },
        { value: 'dark-plus', label: 'Dark+ (VS Code)' },
        { value: 'monokai', label: 'Monokai' },
        { value: 'dracula', label: 'Dracula' },
        { value: 'nord', label: 'Nord' },
        { value: 'solarized-dark', label: 'Solarized Dark' },
      ],
    },
    {
      group: 'Light',
      themes: [
        { value: 'light', label: 'Light+ (VS Code)' },
        { value: 'solarized-light', label: 'Solarized Light' },
      ],
    },
  ];

// A midgame position for the Appearance preview — enough pieces on both
// colours of square to judge a board theme at a glance.
const PREVIEW_FEN =
  'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 6 5';

export function SettingsPage() {
  const { settings, refresh } = useSettings();

  // Typed-into fields: committed with the Save button.
  const [username, setUsername] = useState('');
  const [stockfishPath, setStockfishPath] = useState('stockfish');
  const [geminiKey, setGeminiKey] = useState('');
  const [geminiKeySet, setGeminiKeySet] = useState(false);
  const [geminiModel, setGeminiModel] = useState('');
  const [knownModels, setKnownModels] = useState<string[]>([]);
  const [minRating, setMinRating] = useState<string>('');
  const [maxRating, setMaxRating] = useState<string>('');

  // Sliders: live locally while dragging, committed on release.
  const [depth, setDepth] = useState(18);
  const [animationMs, setAnimationMs] = useState(220);
  const [volume, setVolume] = useState(40);
  const [exploreDepth, setExploreDepth] = useState(12);

  const [allCategories, setAllCategories] = useState<string[]>([]);

  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [sfTest, setSfTest] = useState<ConnectionTest | null>(null);
  const [geminiTest, setGeminiTest] = useState<ConnectionTest | null>(null);
  const [testingSf, setTestingSf] = useState(false);
  const [testingGemini, setTestingGemini] = useState(false);

  // Populate the form from loaded settings.
  useEffect(() => {
    if (!settings) return;
    setUsername(settings.default_username);
    setDepth(settings.analysis_depth);
    setStockfishPath(settings.stockfish_path);
    setGeminiKeySet(settings.gemini_key_set);
    setGeminiModel(settings.gemini_model);
    setKnownModels(settings.gemini_models);
    setMinRating(settings.puzzle_min_rating?.toString() ?? '');
    setMaxRating(settings.puzzle_max_rating?.toString() ?? '');
    setAnimationMs(settings.animation_ms);
    setVolume(settings.sound_volume);
    setExploreDepth(settings.explore_depth);
  }, [settings]);

  // The category list for the puzzle filter comes from the puzzle DB.
  useEffect(() => {
    void api
      .puzzleCategories()
      .then(setAllCategories)
      .catch(() => setAllCategories([]));
  }, []);

  /**
   * Persist one or more settings right away and refresh the context so the
   * whole app (boards, sounds, theme) reflects it without a reload. Used by the
   * discrete controls — selects, checkboxes, and slider release.
   */
  const applyPatch = useCallback(
    async (patch: SettingsUpdate) => {
      setError(null);
      try {
        await api.updateSettings(patch);
        await refresh();
      } catch (err) {
        setError(err instanceof ApiError ? err.message : String(err));
      }
    },
    [refresh],
  );

  // Whether the stored model is one we offer in the dropdown.
  const modelIsKnown = knownModels.includes(geminiModel);
  const selectedCategories = settings?.puzzle_categories ?? [];
  const preview = squareStylesFor(settings?.board_theme);

  const save = async () => {
    setSaving(true);
    setSaved(false);
    setError(null);
    const body: SettingsUpdate = {
      default_username: username,
      analysis_depth: depth,
      stockfish_path: stockfishPath,
      gemini_model: geminiModel.trim(),
      puzzle_min_rating: minRating ? Number(minRating) : undefined,
      puzzle_max_rating: maxRating ? Number(maxRating) : undefined,
    };
    // Only send the key if the user typed something (avoid clobbering with blank).
    if (geminiKey.trim()) body.gemini_api_key = geminiKey.trim();
    try {
      const updated = await api.updateSettings(body);
      setGeminiKeySet(updated.gemini_key_set);
      setGeminiKey('');
      setSaved(true);
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const clearGeminiKey = async () => {
    setSaving(true);
    try {
      const updated = await api.updateSettings({ gemini_api_key: '' });
      setGeminiKeySet(updated.gemini_key_set);
      setGeminiKey('');
      await refresh();
    } finally {
      setSaving(false);
    }
  };

  const testSf = async () => {
    setTestingSf(true);
    setSfTest(null);
    try {
      setSfTest(await api.testStockfish());
    } finally {
      setTestingSf(false);
    }
  };

  const testGemini = async () => {
    setTestingGemini(true);
    setGeminiTest(null);
    try {
      setGeminiTest(await api.testGemini());
    } finally {
      setTestingGemini(false);
    }
  };

  const toggleCategory = (category: string) => {
    const next = selectedCategories.includes(category)
      ? selectedCategories.filter((c) => c !== category)
      : [...selectedCategories, category];
    void applyPatch({ puzzle_categories: next });
  };

  // A click is a user gesture, so the audio context is allowed to start here.
  const previewSound = () => playSound('move', volume / 100);

  if (!settings) {
    return (
      <div>
        <h2>Settings</h2>
        <Spinner label="Loading settings…" />
      </div>
    );
  }

  return (
    <div>
      <h2>Settings</h2>
      {error && <div className="error">{error}</div>}

      <div className="settings-form">
        {/* ------------------ Account & Analysis ------------------ */}
        <section className="card">
          <h3 style={{ marginTop: 0 }}>Account &amp; Analysis</h3>

          <div className="field">
            <label htmlFor="set-username">Default chess.com username</label>
            <input
              id="set-username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="set-depth">Analysis depth ({depth})</label>
            <input
              id="set-depth"
              type="range"
              min={8}
              max={26}
              value={depth}
              onChange={(e) => setDepth(Number(e.target.value))}
            />
            <span className="hint">
              Higher = stronger but slower. 18 is a good default. Applies to the
              next full-game analysis.
            </span>
          </div>

          <div className="field">
            <label htmlFor="set-explore-depth">
              Explore depth ({exploreDepth})
            </label>
            <input
              id="set-explore-depth"
              type="range"
              min={6}
              max={20}
              value={exploreDepth}
              onChange={(e) => setExploreDepth(Number(e.target.value))}
              onPointerUp={() => void applyPatch({ explore_depth: exploreDepth })}
              onKeyUp={() => void applyPatch({ explore_depth: exploreDepth })}
            />
            <span className="hint">
              Depth used when you play your own moves on the analyzer board.
              Lower is snappier; the move-type badge there uses this too.
            </span>
          </div>

          <div className="field">
            <label>
              <input
                type="checkbox"
                checked={settings.auto_analyze}
                onChange={(e) =>
                  void applyPatch({ auto_analyze: e.target.checked })
                }
              />{' '}
              Auto-analyze games on open
            </label>
            <span className="hint">
              Start Stockfish as soon as you open an unanalysed game, instead of
              waiting for the button. Off by default.
            </span>
          </div>

          <div className="field">
            <label>
              <input
                type="checkbox"
                checked={settings.best_move_arrow}
                onChange={(e) =>
                  void applyPatch({ best_move_arrow: e.target.checked })
                }
              />{' '}
              Best-move arrow on by default
            </label>
            <span className="hint">
              The analyzer's own toolbar toggle still overrides this per game.
            </span>
          </div>

          <div className="field">
            <label htmlFor="set-sf-path">Stockfish path</label>
            <input
              id="set-sf-path"
              value={stockfishPath}
              onChange={(e) => setStockfishPath(e.target.value)}
            />
            <span className="hint">
              On Arch, <code>stockfish</code> on PATH works after{' '}
              <code>sudo pacman -S stockfish</code>.
            </span>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <button className="btn secondary" onClick={testSf} disabled={testingSf}>
                {testingSf ? <Spinner /> : 'Test connection'}
              </button>
              {sfTest && (
                <span className={`test-result ${sfTest.ok ? 'ok' : 'fail'}`}>
                  {sfTest.message}
                </span>
              )}
            </div>
          </div>
        </section>

        {/* ------------------------ Appearance ------------------------ */}
        <section className="card">
          <h3 style={{ marginTop: 0 }}>Appearance</h3>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 200px',
              gap: 16,
              alignItems: 'start',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div className="field">
                <label htmlFor="set-app-theme">App theme</label>
                <select
                  id="set-app-theme"
                  value={settings.app_theme}
                  onChange={(e) => void applyPatch({ app_theme: e.target.value })}
                >
                  {APP_THEMES.map((g) => (
                    <optgroup key={g.group} label={g.group}>
                      {g.themes.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <span className="hint">Applies instantly, across the app.</span>
              </div>

              <div className="field">
                <label htmlFor="set-board-theme">Board theme</label>
                <select
                  id="set-board-theme"
                  value={settings.board_theme}
                  onChange={(e) => void applyPatch({ board_theme: e.target.value })}
                >
                  {Object.entries(BOARD_THEMES).map(([value, theme]) => (
                    <option key={value} value={value}>
                      {theme.label}
                    </option>
                  ))}
                </select>
                <span className="hint">
                  Used by the analyzer and the puzzle trainer.
                </span>
              </div>

              <div className="field">
                <label htmlFor="set-piece-set">Piece set</label>
                <select
                  id="set-piece-set"
                  value={settings.piece_set}
                  onChange={(e) => void applyPatch({ piece_set: e.target.value })}
                >
                  {availablePieceSets().map((name) => (
                    <option key={name} value={name}>
                      {PIECE_SETS[name]?.label ?? name}
                    </option>
                  ))}
                </select>
                <span className="hint">
                  {(() => {
                    const info = PIECE_SETS[settings.piece_set];
                    if (!info) return 'Shown on every board.';
                    return (
                      <>
                        {info.author} ·{' '}
                        <a href={info.licenseUrl} target="_blank" rel="noreferrer">
                          {info.license}
                        </a>
                        . Bundled with the app; see Info for full credits.
                      </>
                    );
                  })()}
                </span>
              </div>

              <div className="field">
                <label>
                  <input
                    type="checkbox"
                    checked={settings.show_coordinates}
                    onChange={(e) =>
                      void applyPatch({ show_coordinates: e.target.checked })
                    }
                  />{' '}
                  Show coordinates on the board
                </label>
              </div>

              <div className="field">
                <label htmlFor="set-anim">
                  Board animation speed ({animationMs} ms)
                </label>
                <input
                  id="set-anim"
                  type="range"
                  min={0}
                  max={600}
                  step={20}
                  value={animationMs}
                  onChange={(e) => setAnimationMs(Number(e.target.value))}
                  onPointerUp={() => void applyPatch({ animation_ms: animationMs })}
                  onKeyUp={() => void applyPatch({ animation_ms: animationMs })}
                />
                <span className="hint">
                  How long pieces take to slide. 0 disables animation; 220 ms is
                  the default.
                </span>
              </div>
            </div>

            {/* Live preview so the theme can be judged without leaving. */}
            <div>
              <span className="hint" style={{ display: 'block', marginBottom: 6 }}>
                Preview
              </span>
              <Chessboard
                position={PREVIEW_FEN}
                arePiecesDraggable={false}
                boardWidth={200}
                customBoardStyle={BOARD_STYLE}
                customLightSquareStyle={preview.light}
                customDarkSquareStyle={preview.dark}
                showBoardNotation={settings.show_coordinates}
                customPieces={customPiecesFor(settings.piece_set)}
              />
            </div>
          </div>
        </section>

        {/* -------------------------- Sound -------------------------- */}
        <section className="card">
          <h3 style={{ marginTop: 0 }}>Sound</h3>

          <div className="field">
            <label>
              <input
                type="checkbox"
                checked={settings.sound_enabled}
                onChange={(e) =>
                  void applyPatch({ sound_enabled: e.target.checked })
                }
              />{' '}
              Sound effects
            </label>
            <span className="hint">
              Move, capture, check, castle, promotion, game end, and puzzle
              feedback. Tones are generated in the browser — no audio files, and
              none of chess.com's audio is used.
            </span>
          </div>

          <div className="field">
            <label htmlFor="set-volume">Volume ({volume}%)</label>
            <input
              id="set-volume"
              type="range"
              min={0}
              max={100}
              step={5}
              value={volume}
              disabled={!settings.sound_enabled}
              onChange={(e) => setVolume(Number(e.target.value))}
              onPointerUp={() => void applyPatch({ sound_volume: volume })}
              onKeyUp={() => void applyPatch({ sound_volume: volume })}
            />
            <button
              className="btn secondary"
              onClick={previewSound}
              disabled={!settings.sound_enabled}
              style={{ alignSelf: 'flex-start' }}
            >
              ♪ Test sound
            </button>
          </div>
        </section>

        {/* -------------------------- Puzzles -------------------------- */}
        <section className="card">
          <h3 style={{ marginTop: 0 }}>Puzzles</h3>

          <div className="field">
            <label>Puzzle difficulty window (optional)</label>
            <div style={{ display: 'flex', gap: 10 }}>
              <input
                type="number"
                placeholder="min rating"
                value={minRating}
                onChange={(e) => setMinRating(e.target.value)}
              />
              <input
                type="number"
                placeholder="max rating"
                value={maxRating}
                onChange={(e) => setMaxRating(e.target.value)}
              />
            </div>
            <span className="hint">
              Leave blank to serve puzzles near your current rating
              automatically.
            </span>
          </div>

          <div className="field">
            <label>Categories</label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 14px' }}>
              {allCategories.map((c) => (
                <label key={c} style={{ fontWeight: 500, fontSize: 13 }}>
                  <input
                    type="checkbox"
                    checked={
                      selectedCategories.length === 0 ||
                      selectedCategories.includes(c)
                    }
                    onChange={() => toggleCategory(c)}
                  />{' '}
                  {c}
                </label>
              ))}
              {allCategories.length === 0 && (
                <span className="muted">No puzzle categories found.</span>
              )}
            </div>
            <span className="hint">
              Which categories the "All" tab draws from. With none ticked every
              category is eligible.
            </span>
            {selectedCategories.length > 0 && (
              <button
                className="btn secondary"
                style={{ alignSelf: 'flex-start' }}
                onClick={() => void applyPatch({ puzzle_categories: [] })}
              >
                Include all categories
              </button>
            )}
          </div>
        </section>

        {/* --------------------------- Gemini --------------------------- */}
        <section className="card">
          <h3 style={{ marginTop: 0 }}>Gemini</h3>

          <div className="field">
            <label htmlFor="set-gemini-key">
              Gemini API key{' '}
              {geminiKeySet && <span className="muted">(a key is saved)</span>}
            </label>
            <input
              id="set-gemini-key"
              type="password"
              placeholder={geminiKeySet ? '•••••••• (saved)' : 'paste key to enable AI'}
              value={geminiKey}
              onChange={(e) => setGeminiKey(e.target.value)}
            />
            <span className="hint">
              Free key from{' '}
              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noreferrer"
              >
                Google AI Studio
              </a>
              . Stored in the local app DB, never committed. Optional — the app
              works fully without it except AI explanations.
            </span>
            <label htmlFor="set-gemini-model" style={{ fontSize: 13, marginTop: 4 }}>
              Model
            </label>
            {/* Known-good names come from the backend so there is one source of
                truth; "custom" keeps a free-text escape hatch for new releases. */}
            <select
              id="set-gemini-model"
              value={modelIsKnown ? geminiModel : CUSTOM_MODEL}
              onChange={(e) => {
                const picked = e.target.value;
                setGeminiModel(picked === CUSTOM_MODEL ? '' : picked);
              }}
            >
              {knownModels.map((m) => (
                <option key={m} value={m}>
                  {m}
                  {m === knownModels[0] ? ' (recommended)' : ''}
                </option>
              ))}
              <option value={CUSTOM_MODEL}>Custom…</option>
            </select>
            {!modelIsKnown && (
              <input
                value={geminiModel}
                onChange={(e) => setGeminiModel(e.target.value)}
                placeholder="model name"
              />
            )}
            <span className="hint">
              <code>gemini-3-flash-preview</code> is the tested default.{' '}
              <code>gemini-flash-latest</code> is a rolling alias that
              intermittently returns 503 "high demand" or hits quota.
            </span>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <button
                className="btn secondary"
                onClick={testGemini}
                disabled={testingGemini}
              >
                {testingGemini ? <Spinner /> : 'Test connection'}
              </button>
              {geminiKeySet && (
                <button
                  className="btn secondary"
                  onClick={clearGeminiKey}
                  disabled={saving}
                >
                  Clear key
                </button>
              )}
              {geminiTest && (
                <span className={`test-result ${geminiTest.ok ? 'ok' : 'fail'}`}>
                  {geminiTest.message}
                </span>
              )}
            </div>
          </div>
        </section>

        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <button className="btn" onClick={save} disabled={saving}>
            {saving ? <Spinner label="Saving" /> : 'Save settings'}
          </button>
          {saved && <span className="test-result ok">Saved.</span>}
          <span className="hint">
            Appearance, sound and the toggles above save instantly. This button
            commits the text fields and the analysis-depth slider.
          </span>
        </div>
      </div>
    </div>
  );
}
