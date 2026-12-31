import { useEffect, useState } from 'react';
import { api, ApiError } from '../api/client';
import type { ConnectionTest, SettingsUpdate } from '../api/types';
import { useSettings } from '../context/SettingsContext';
import { Spinner } from '../components/Spinner';

// Sentinel for the "Custom…" option in the model picker.
const CUSTOM_MODEL = '__custom__';

export function SettingsPage() {
  const { settings, refresh } = useSettings();

  const [username, setUsername] = useState('');
  const [depth, setDepth] = useState(18);
  const [stockfishPath, setStockfishPath] = useState('stockfish');
  const [geminiKey, setGeminiKey] = useState('');
  const [geminiKeySet, setGeminiKeySet] = useState(false);
  const [geminiModel, setGeminiModel] = useState('');
  const [knownModels, setKnownModels] = useState<string[]>([]);
  const [minRating, setMinRating] = useState<string>('');
  const [maxRating, setMaxRating] = useState<string>('');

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
  }, [settings]);

  // Whether the stored model is one we offer in the dropdown.
  const modelIsKnown = knownModels.includes(geminiModel);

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

  return (
    <div>
      <h2>Settings</h2>
      {error && <div className="error">{error}</div>}

      <div className="settings-form">
        <div className="field">
          <label>Default chess.com username</label>
          <input value={username} onChange={(e) => setUsername(e.target.value)} />
        </div>

        <div className="field">
          <label>Analysis depth ({depth})</label>
          <input
            type="range"
            min={8}
            max={26}
            value={depth}
            onChange={(e) => setDepth(Number(e.target.value))}
          />
          <span className="hint">
            Higher = stronger but slower. 18 is a good default.
          </span>
        </div>

        <div className="field">
          <label>Stockfish path</label>
          <input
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

        <div className="field">
          <label>
            Gemini API key{' '}
            {geminiKeySet && <span className="muted">(a key is saved)</span>}
          </label>
          <input
            type="password"
            placeholder={geminiKeySet ? '•••••••• (saved)' : 'paste key to enable AI'}
            value={geminiKey}
            onChange={(e) => setGeminiKey(e.target.value)}
          />
          <span className="hint">
            Free key from{' '}
            <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">
              Google AI Studio
            </a>
            . Stored in the local app DB, never committed. Optional — the app
            works fully without it except AI explanations.
          </span>
          <label style={{ fontWeight: 600, fontSize: 13, marginTop: 4 }}>
            Model
          </label>
          {/* Known-good names come from the backend so there is one source of
              truth; "custom" keeps a free-text escape hatch for new releases. */}
          <select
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
              <button className="btn secondary" onClick={clearGeminiKey} disabled={saving}>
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
            Leave blank to serve puzzles near your current rating automatically.
          </span>
        </div>

        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <button className="btn" onClick={save} disabled={saving}>
            {saving ? <Spinner label="Saving" /> : 'Save settings'}
          </button>
          {saved && <span className="test-result ok">Saved.</span>}
        </div>
      </div>
    </div>
  );
}
