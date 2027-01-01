// Shared API types mirroring the backend Pydantic schemas.

export interface ArchiveInfo {
  year: number;
  month: number;
  label: string;
}

export interface GameSummary {
  id: string;
  url: string;
  white: string;
  black: string;
  white_rating: number;
  black_rating: number;
  user_color: 'white' | 'black';
  user_result: 'win' | 'loss' | 'draw';
  result_raw: string;
  time_class: string;
  time_control: string;
  end_time: number;
  archive: string;
  eco: string;
  opening_name: string;
  analysis_status: AnalysisStatusKind;
  user_accuracy: number | null;
}

export interface ImportFailure {
  /** "2024/06" */
  archive: string;
  error: string;
}

export interface ImportResponse {
  username: string;
  /** The month imported, or the newest one of a multi-month run. */
  archive: string;
  imported: number;
  total: number;
  games: GameSummary[];
  /** Months successfully imported, newest first. */
  archives: string[];
  /** Months that failed; the rest of the run still imported. */
  failed: ImportFailure[];
}

export type Classification =
  | 'Brilliant'
  | 'Great'
  | 'Best'
  | 'Excellent'
  | 'Good'
  | 'Book'
  | 'Inaccuracy'
  | 'Mistake'
  | 'Miss'
  | 'Blunder'
  | '';

export interface MoveDTO {
  ply: number;
  move_number: number;
  color: 'white' | 'black';
  san: string;
  uci: string;
  fen_before: string;
  fen_after: string;
  eval_before: number;
  eval_after: number;
  cpl: number;
  best_move_uci: string;
  best_move_san: string;
  /** Engine's runner-up move; "" when only one legal move / not stored. */
  second_best_uci: string;
  second_best_san: string;
  pv: string[];
  classification: Classification;
}

export interface TurningPoint {
  ply: number;
  move_number: number;
  color: 'white' | 'black';
  san: string;
  swing: number;
}

/** Accuracy and a rough strength estimate for one phase of the game. */
export interface PhaseStats {
  moves: number;
  accuracy: number;
  acpl: number;
  /** null when the phase had too few moves to estimate from. */
  estimated: number | null;
}

export interface PlayerStats {
  accuracy: number;
  acpl: number;
  counts: Record<string, number>;
  /** Keyed "opening" | "middlegame" | "endgame". Empty for analyses cached
   *  before this existed — re-analyse the game to populate it. */
  phases: Record<string, PhaseStats>;
}

export type AnalysisStatusKind = 'none' | 'running' | 'done' | 'error';

export interface GameDetail {
  id: string;
  pgn: string;
  white: string;
  black: string;
  white_rating: number;
  black_rating: number;
  user_color: 'white' | 'black';
  user_result: 'win' | 'loss' | 'draw';
  result_raw: string;
  eco: string;
  opening_name: string;
  analysis_status: AnalysisStatusKind;
  analysis_depth: number;
  analysis_progress: number;
  analysis_error: string;
  white_stats: PlayerStats | null;
  black_stats: PlayerStats | null;
  turning_point: TurningPoint | null;
  moves: MoveDTO[];
}

export interface AnalysisStatus {
  game_id: string;
  status: AnalysisStatusKind;
  progress: number;
  depth: number;
  error: string;
}

export interface ExploreResponse {
  fen: string;
  eval_cp: number;
  best_move_uci: string;
  best_move_san: string;
  /** Engine's runner-up move; "" when the position has one legal move. */
  second_best_uci: string;
  second_best_san: string;
  pv: string[];
  // Present only when the request supplied fen_before + move_uci.
  classification: Classification;
  cpl: number;
  // Forced-mate distance from the side-to-move's POV; null when not a mate.
  mate_in: number | null;
}

/** One move of a forced mating line, with the position it leads to. */
export interface MateLineMove {
  uci: string;
  san: string;
  fen_after: string;
}

export interface MateLineResponse {
  fen: string;
  mate_in: number | null;
  moves: MateLineMove[];
  /** False when the search ran out of budget before reaching mate. */
  reaches_mate: boolean;
}

export interface ExplainResponse {
  text: string;
  cached: boolean;
}

export interface PuzzleDTO {
  id: string;
  fen: string;
  rating: number;
  themes: string[];
  category: string;
  first_move_uci: string;
  solution_length: number;
  game_url: string;
}

export interface PuzzleSolution {
  puzzle_id: string;
  moves: string[];
}

export interface PuzzleResultResponse {
  rating_before: number;
  rating_after: number;
  overall_before: number;
  overall_after: number;
}

export interface RatingDTO {
  category: string;
  rating: number;
  attempts: number;
}

export interface SettingsDTO {
  default_username: string;
  analysis_depth: number;
  stockfish_path: string;
  gemini_key_set: boolean;
  gemini_model: string;
  gemini_models: string[];
  puzzle_min_rating: number | null;
  puzzle_max_rating: number | null;

  // Appearance
  app_theme: string;
  board_theme: string;
  piece_set: string;
  show_coordinates: boolean;
  animation_ms: number;

  // Sound
  sound_enabled: boolean;
  sound_volume: number;

  // Analyzer behaviour
  best_move_arrow: boolean;
  auto_analyze: boolean;
  explore_depth: number;

  // Puzzles — empty array means every category is eligible.
  puzzle_categories: string[];
}

export interface SettingsUpdate {
  default_username?: string;
  analysis_depth?: number;
  stockfish_path?: string;
  gemini_api_key?: string;
  gemini_model?: string;
  puzzle_min_rating?: number;
  puzzle_max_rating?: number;

  app_theme?: string;
  board_theme?: string;
  piece_set?: string;
  show_coordinates?: boolean;
  animation_ms?: number;

  sound_enabled?: boolean;
  sound_volume?: number;

  best_move_arrow?: boolean;
  auto_analyze?: boolean;
  explore_depth?: number;

  puzzle_categories?: string[];
}

export interface ConnectionTest {
  ok: boolean;
  message: string;
}
