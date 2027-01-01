// Typed fetch wrapper. All calls hit /api/* which Vite proxies to :8000.
import type {
  AnalysisStatus,
  ArchiveInfo,
  ConnectionTest,
  ExplainResponse,
  ExploreResponse,
  GameDetail,
  GameSummary,
  ImportResponse,
  MateLineResponse,
  PuzzleDTO,
  PuzzleResultResponse,
  PuzzleSolution,
  RatingDTO,
  SettingsDTO,
  SettingsUpdate,
} from './types';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
    this.name = 'ApiError';
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let resp: Response;
  try {
    resp = await fetch(path, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    });
  } catch (err) {
    throw new ApiError(
      `Network error: could not reach the backend. Is it running on :8000? (${String(err)})`,
      0,
    );
  }

  if (!resp.ok) {
    let detail = `Request failed (${resp.status})`;
    try {
      const body = (await resp.json()) as { detail?: string };
      if (body.detail) detail = body.detail;
    } catch {
      // non-JSON error body; keep default
    }
    throw new ApiError(detail, resp.status);
  }

  if (resp.status === 204) return undefined as T;
  return (await resp.json()) as T;
}

export const api = {
  health: () => request<{ status: string }>('/api/health'),

  // Games
  archives: (username: string) =>
    request<ArchiveInfo[]>(`/api/archives?username=${encodeURIComponent(username)}`),
  /** Import one month, or — with `months` — the most recent N months. */
  importGames: (
    username: string,
    year?: number,
    month?: number,
    months?: number,
  ) =>
    request<ImportResponse>('/api/import', {
      method: 'POST',
      body: JSON.stringify({ username, year, month, months }),
    }),
  listGames: (username: string, archive?: string) => {
    const q = new URLSearchParams({ username });
    if (archive) q.set('archive', archive);
    return request<GameSummary[]>(`/api/games?${q.toString()}`);
  },

  // Analysis
  getGame: (id: string) => request<GameDetail>(`/api/games/${encodeURIComponent(id)}`),
  /** `force` discards the cached analysis and restarts from scratch. */
  analyze: (id: string, opts?: { force?: boolean }) =>
    request<AnalysisStatus>(
      `/api/games/${encodeURIComponent(id)}/analyze${
        opts?.force ? '?force=true' : ''
      }`,
      { method: 'POST' },
    ),
  status: (id: string) =>
    request<AnalysisStatus>(`/api/games/${encodeURIComponent(id)}/status`),
  // `fenBefore` + `moveUci` additionally ask the backend to classify the move
  // that produced `fen` (explore-mode move-type badge).
  explore: (params: {
    fen: string;
    depth?: number;
    fenBefore?: string;
    moveUci?: string;
  }) =>
    request<ExploreResponse>('/api/explore', {
      method: 'POST',
      body: JSON.stringify({
        fen: params.fen,
        depth: params.depth,
        fen_before: params.fenBefore,
        move_uci: params.moveUci,
      }),
    }),

  /** The engine's forced line from a position, extended until checkmate. */
  mateLine: (fen: string, depth?: number) =>
    request<MateLineResponse>('/api/mate-line', {
      method: 'POST',
      body: JSON.stringify({ fen, depth }),
    }),

  // Explanations
  explainAvailable: () => request<{ available: boolean }>('/api/explain/available'),
  explain: (gameId: string, ply: number) =>
    request<ExplainResponse>('/api/explain', {
      method: 'POST',
      body: JSON.stringify({ game_id: gameId, ply }),
    }),

  // Puzzles
  puzzleCategories: () => request<string[]>('/api/puzzles/categories'),
  nextPuzzle: (category?: string, exclude?: string[]) => {
    const q = new URLSearchParams();
    if (category) q.set('category', category);
    if (exclude && exclude.length) q.set('exclude', exclude.join(','));
    const qs = q.toString();
    return request<PuzzleDTO>(`/api/puzzles/next${qs ? `?${qs}` : ''}`);
  },
  puzzleSolution: (id: string) =>
    request<PuzzleSolution>(`/api/puzzles/${encodeURIComponent(id)}/solution`),
  puzzleResult: (
    puzzleId: string,
    category: string,
    puzzleRating: number,
    solved: boolean,
  ) =>
    request<PuzzleResultResponse>('/api/puzzles/result', {
      method: 'POST',
      body: JSON.stringify({
        puzzle_id: puzzleId,
        category,
        puzzle_rating: puzzleRating,
        solved,
      }),
    }),
  puzzleRatings: () => request<RatingDTO[]>('/api/puzzles/ratings'),

  // Settings
  getSettings: () => request<SettingsDTO>('/api/settings'),
  updateSettings: (body: SettingsUpdate) =>
    request<SettingsDTO>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  testStockfish: () =>
    request<ConnectionTest>('/api/settings/test/stockfish', { method: 'POST' }),
  testGemini: () =>
    request<ConnectionTest>('/api/settings/test/gemini', { method: 'POST' }),
};
