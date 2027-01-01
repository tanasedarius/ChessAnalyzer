import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, ApiError } from '../api/client';
import type { ArchiveInfo, GameSummary, ImportFailure } from '../api/types';
import { useSettings } from '../context/SettingsContext';
import { useSession } from '../context/SessionContext';
import { Spinner } from '../components/Spinner';

/** How many months the "Import recent" button pulls. */
const RECENT_MONTHS = 3;

type ResultFilter = '' | 'win' | 'loss' | 'draw';
type StatusFilter = '' | 'analyzed' | 'unanalyzed';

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

/** Turn an import response's "YYYY/MM" into a picker entry. */
function archiveFromKey(key: string): ArchiveInfo | null {
  const [year, month] = key.split('/').map(Number);
  if (!Number.isFinite(year) || !Number.isFinite(month)) return null;
  return {
    year,
    month,
    label: `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`,
  };
}

/**
 * Add any month we just imported that the archive index does not list yet.
 *
 * chess.com's archives index lags its per-month games endpoint, so right after
 * a rollover an import can pull a month the index has never heard of. Without
 * this the picker would point at a month it has no option for.
 * Self-correcting: once the index catches up the union is a no-op.
 */
function withImportedMonths(
  listed: ArchiveInfo[],
  imported: string[],
): ArchiveInfo[] {
  const have = new Set(listed.map((a) => a.label));
  const extra = imported
    .map(archiveFromKey)
    .filter((a): a is ArchiveInfo => a !== null && !have.has(a.label));
  if (extra.length === 0) return listed;
  return [...listed, ...extra].sort(
    (a, b) => b.year - a.year || b.month - a.month,
  );
}

export function GamesPage() {
  const navigate = useNavigate();
  const { settings } = useSettings();
  // Browse state is session-scoped: leaving for Puzzles/Settings and coming
  // back restores the same username, month and imported list.
  const { browse, patchBrowse } = useSession();
  const { username, archives, selectedArchive, games } = browse;

  // Transient per-visit state stays local.
  const [loading, setLoading] = useState(false);
  const [loadingLabel, setLoadingLabel] = useState('Loading');
  const [error, setError] = useState<string | null>(null);
  // Months that failed inside a multi-month import, so a partial result can say
  // what is missing instead of looking complete.
  const [failedMonths, setFailedMonths] = useState<ImportFailure[]>([]);

  // Filters run over the games already loaded — no refetching.
  const [resultFilter, setResultFilter] = useState<ResultFilter>('');
  const [timeClassFilter, setTimeClassFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('');

  const setUsername = useCallback(
    (value: string) => patchBrowse({ username: value }),
    [patchBrowse],
  );

  // Prefill the username from saved settings once loaded.
  useEffect(() => {
    if (settings?.default_username && !username) {
      patchBrowse({ username: settings.default_username });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings?.default_username]);

  const load = useCallback(
    async (
      user: string,
      opts: { year?: number; month?: number; months?: number; label: string },
    ) => {
      setLoading(true);
      setLoadingLabel(opts.label);
      setError(null);
      setFailedMonths([]);
      try {
        const resp = await api.importGames(
          user,
          opts.year,
          opts.month,
          opts.months,
        );
        setFailedMonths(resp.failed ?? []);

        // Re-read the archive list on EVERY import, not just when it is empty.
        // A list cached from an earlier session is missing any month that has
        // started since — a new year like 2027/01 most visibly — and the month
        // picker can only offer what is in this list, so a stale one leaves the
        // newest games unreachable.
        let refreshed: ArchiveInfo[] | null = null;
        try {
          refreshed = await api.archives(user);
        } catch {
          // Non-fatal, as before: the picker keeps the list it already had.
        }

        // One patch, so the picker's selection, its options and the games on
        // screen all come from this same import rather than disagreeing for a
        // render while the archive list catches up.
        patchBrowse({
          games: resp.games,
          selectedArchive: resp.archive,
          // Only when the refresh succeeded; otherwise keep the list we had,
          // which is the documented non-fatal behaviour above.
          ...(refreshed
            ? { archives: withImportedMonths(refreshed, resp.archives ?? []) }
            : {}),
        });
      } catch (err) {
        setError(err instanceof ApiError ? err.message : String(err));
        patchBrowse({ games: [] });
      } finally {
        setLoading(false);
      }
    },
    [patchBrowse],
  );

  const requireUsername = (): string | null => {
    const user = username.trim();
    if (!user) {
      setError('Enter a chess.com username.');
      return null;
    }
    return user;
  };

  /**
   * Import the newest month and re-read the archive list with it.
   *
   * Shared by "Import latest month" and "Refresh" — they are the same
   * operation, so the only difference is what the spinner says. Note it no
   * longer clears `archives` first: that only existed to force the old
   * refetch-when-empty branch, and it made the month picker disappear
   * mid-load.
   */
  const importLatestMonth = async (label: string) => {
    const user = requireUsername();
    if (!user) return;
    await load(user, { label });
  };

  const onImportLatest = () => importLatestMonth('Importing');

  // Pulls a game you finished minutes ago, including into a month that did not
  // exist the last time this page looked.
  const onRefresh = () => importLatestMonth('Refreshing');

  const onImportRecent = async () => {
    const user = requireUsername();
    if (!user) return;
    await load(user, {
      months: RECENT_MONTHS,
      label: `Importing ${RECENT_MONTHS} months`,
    });
  };

  const onPickArchive = async (label: string) => {
    const user = username.trim();
    if (!user) return;
    const [y, m] = label.split('-').map(Number);
    await load(user, { year: y, month: m, label: 'Loading' });
  };

  // Time classes actually present, so the filter never offers an empty option.
  const timeClasses = useMemo(
    () => [...new Set(games.map((g) => g.time_class).filter(Boolean))].sort(),
    [games],
  );

  const filtered = useMemo(
    () =>
      games.filter((g) => {
        if (resultFilter && g.user_result !== resultFilter) return false;
        if (timeClassFilter && g.time_class !== timeClassFilter) return false;
        if (statusFilter === 'analyzed' && g.analysis_status !== 'done') {
          return false;
        }
        if (statusFilter === 'unanalyzed' && g.analysis_status === 'done') {
          return false;
        }
        return true;
      }),
    [games, resultFilter, timeClassFilter, statusFilter],
  );

  const filtersActive = !!(resultFilter || timeClassFilter || statusFilter);
  const clearFilters = () => {
    setResultFilter('');
    setTimeClassFilter('');
    setStatusFilter('');
  };

  // Which control owns the spinner: Refresh runs the same load as Import, so
  // the label is what tells them apart.
  const refreshing = loading && loadingLabel === 'Refreshing';

  return (
    <div>
      <h2>Game History</h2>
      <div className="import-row">
        <input
          placeholder="chess.com username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && onImportLatest()}
          style={{ minWidth: 220 }}
        />
        <button className="btn" onClick={onImportLatest} disabled={loading}>
          {loading && !refreshing ? (
            <Spinner label={loadingLabel} />
          ) : (
            'Import latest month'
          )}
        </button>
        <button
          className="btn secondary"
          onClick={onImportRecent}
          disabled={loading}
          title={`Import the most recent ${RECENT_MONTHS} months, one request at a time`}
        >
          Import recent ({RECENT_MONTHS} months)
        </button>
        <button
          className="btn secondary"
          onClick={onRefresh}
          disabled={loading || !username.trim()}
          title="Check chess.com for new months and re-import the newest one"
          aria-label="Refresh games and months"
        >
          {refreshing ? <Spinner label="Refreshing" /> : '↻ Refresh'}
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

      {/* A multi-month import that partly succeeded says exactly what is
          missing, rather than silently looking complete. */}
      {failedMonths.length > 0 && (
        <div className="warn-box">
          Imported what was available. These months could not be fetched:{' '}
          {failedMonths.map((f) => f.archive).join(', ')}.
          <span className="muted"> ({failedMonths[0].error})</span>
        </div>
      )}

      {loading && games.length === 0 && (
        <div className="card">
          <Spinner label={`${loadingLabel}…`} />
        </div>
      )}

      {games.length > 0 && (
        <>
          <div className="filter-row">
            <label>
              <span className="muted">Result</span>
              <select
                value={resultFilter}
                onChange={(e) => setResultFilter(e.target.value as ResultFilter)}
              >
                <option value="">All</option>
                <option value="win">Wins</option>
                <option value="loss">Losses</option>
                <option value="draw">Draws</option>
              </select>
            </label>
            <label>
              <span className="muted">Time</span>
              <select
                value={timeClassFilter}
                onChange={(e) => setTimeClassFilter(e.target.value)}
              >
                <option value="">All</option>
                {timeClasses.map((tc) => (
                  <option key={tc} value={tc}>
                    {tc}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="muted">Analysis</span>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
              >
                <option value="">All</option>
                <option value="analyzed">Analyzed</option>
                <option value="unanalyzed">Not analyzed</option>
              </select>
            </label>
            <span className="muted">
              {filtered.length} of {games.length} games
            </span>
            {filtersActive && (
              <button className="btn secondary btn-compact" onClick={clearFilters}>
                Clear filters
              </button>
            )}
          </div>

          {filtered.length === 0 ? (
            <div className="card">
              <p className="muted" style={{ margin: 0 }}>
                No games match these filters.
              </p>
              <button
                className="btn secondary"
                style={{ marginTop: 10 }}
                onClick={clearFilters}
              >
                Clear filters
              </button>
            </div>
          ) : (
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
                  {filtered.map((g) => (
                    <tr key={g.id} onClick={() => navigate(`/game/${g.id}`)}>
                      <td>
                        <span className={`result-pill ${resultClass(g.user_result)}`}>
                          {resultLetter(g.user_result)}
                        </span>
                      </td>
                      <td>
                        {opponentOf(g)}{' '}
                        <span className="muted">
                          (
                          {g.user_color === 'white'
                            ? g.black_rating
                            : g.white_rating}
                          )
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
        </>
      )}

      {!loading && games.length === 0 && !error && (
        <div className="card">
          <p style={{ marginTop: 0 }}>No games imported yet.</p>
          <p className="muted" style={{ marginBottom: 0 }}>
            Enter your chess.com username above, then use{' '}
            <strong>Import latest month</strong> for the newest month or{' '}
            <strong>Import recent</strong> for the last {RECENT_MONTHS}.
          </p>
        </div>
      )}
    </div>
  );
}
