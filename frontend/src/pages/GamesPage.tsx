import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, ApiError } from '../api/client';
import type { ArchiveInfo, GameSummary } from '../api/types';
import { useSettings } from '../context/SettingsContext';
import { Spinner } from '../components/Spinner';

function resultClass(r: GameSummary['user_result']): string {
  return r === 'win' ? 'result-win' : r === 'loss' ? 'result-loss' : 'result-draw';
}

function resultLetter(r: GameSummary['user_result']): string {
  return r === 'win' ? 'W' : r === 'loss' ? 'L' : 'D';
}

function opponentOf(g: GameSummary): string {
  return g.user_color === 'white' ? g.black : g.white;
}

function formatDate(epoch: number): string {
  if (!epoch) return '';
  return new Date(epoch * 1000).toLocaleDateString();
}

export function GamesPage() {
  const navigate = useNavigate();
  const { settings } = useSettings();

  const [username, setUsername] = useState('');
  const [archives, setArchives] = useState<ArchiveInfo[]>([]);
  const [selectedArchive, setSelectedArchive] = useState<string>('');
  const [games, setGames] = useState<GameSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Prefill the username from saved settings once loaded.
  useEffect(() => {
    if (settings?.default_username && !username) {
      setUsername(settings.default_username);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings?.default_username]);

  const loadMonth = useCallback(
    async (user: string, year?: number, month?: number) => {
      setLoading(true);
      setError(null);
      try {
        const resp = await api.importGames(user, year, month);
        setGames(resp.games);
        setSelectedArchive(resp.archive);
        // Make sure the archive list is populated for paging.
        if (archives.length === 0) {
          try {
            setArchives(await api.archives(user));
          } catch {
            // Non-fatal: paging just won't be available.
          }
        }
      } catch (err) {
        setError(err instanceof ApiError ? err.message : String(err));
        setGames([]);
      } finally {
        setLoading(false);
      }
    },
    [archives.length],
  );

  const onImport = async () => {
    const user = username.trim();
    if (!user) {
      setError('Enter a chess.com username.');
      return;
    }
    setArchives([]);
    await loadMonth(user);
  };

  const onPickArchive = async (label: string) => {
    const [y, m] = label.split('-').map(Number);
    await loadMonth(username.trim(), y, m);
  };

  return (
    <div>
      <h2>Game History</h2>
      <div className="import-row">
        <input
          placeholder="chess.com username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && onImport()}
          style={{ minWidth: 220 }}
        />
        <button className="btn" onClick={onImport} disabled={loading}>
          {loading ? <Spinner label="Loading" /> : 'Import latest month'}
        </button>
        {archives.length > 0 && (
          <select
            value={selectedArchive.replace('/', '-')}
            onChange={(e) => onPickArchive(e.target.value)}
            disabled={loading}
          >
            {archives.map((a) => (
              <option key={a.label} value={a.label}>
                {a.label}
              </option>
            ))}
          </select>
        )}
      </div>

      {error && <div className="error">{error}</div>}

      {games.length > 0 && (
        <div className="card">
          <table className="games-table">
            <thead>
              <tr>
                <th>Result</th>
                <th>Opponent</th>
                <th>Color</th>
                <th>Opening</th>
                <th>Time</th>
                <th>Date</th>
                <th>Accuracy</th>
              </tr>
            </thead>
            <tbody>
              {games.map((g) => (
                <tr key={g.id} onClick={() => navigate(`/game/${g.id}`)}>
                  <td>
                    <span className={`result-pill ${resultClass(g.user_result)}`}>
                      {resultLetter(g.user_result)}
                    </span>
                  </td>
                  <td>
                    {opponentOf(g)}{' '}
                    <span className="muted">
                      ({g.user_color === 'white' ? g.black_rating : g.white_rating})
                    </span>
                  </td>
                  <td className="muted">{g.user_color}</td>
                  <td>{g.opening_name || g.eco || '—'}</td>
                  <td className="muted">{g.time_class}</td>
                  <td className="muted">{formatDate(g.end_time)}</td>
                  <td>
                    {g.user_accuracy != null ? (
                      `${g.user_accuracy.toFixed(1)}%`
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {!loading && games.length === 0 && !error && (
        <p className="muted">
          Enter your chess.com username and import a month to get started.
        </p>
      )}
    </div>
  );
}
