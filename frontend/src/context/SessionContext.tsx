// Session-scoped UI state that must survive tab switches.
//
// Games/Analyzer are plain <Route> elements, so navigating to Puzzles or
// Settings unmounts them and loses their state. Holding that state in a
// provider mounted ABOVE the router means switching tabs and coming back
// restores what you were looking at.
//
// Scope is deliberately in-memory only: it survives navigation within the
// running app, not a browser refresh (a refresh re-fetches from the backend,
// which already caches games and analysis in SQLite).
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { ArchiveInfo, GameDetail, GameSummary } from '../api/types';

/** What the Games page was showing. */
export interface GamesBrowseState {
  username: string;
  archives: ArchiveInfo[];
  selectedArchive: string;
  games: GameSummary[];
}

/** Where the user was within a given game's analysis. */
export interface AnalyzerViewState {
  ply: number;
  flipped: boolean;
}

/**
 * Display preferences for the analyzer, set from its own gear panel.
 *
 * App-wide rather than per-game: these are how you like to READ a game, not
 * where you were in one. Session-scoped, so they survive navigating away and
 * back. (Explore depth is deliberately NOT here — it is a real engine setting
 * that the backend resolves, so it lives in the settings table and persists
 * across restarts.)
 */
export interface AnalyzerPrefs {
  bestArrow: boolean;
  secondBestArrow: boolean;
  moveTypeIcon: boolean;
  /** Vertical eval bar beside the board, on both the analyzer and puzzles. */
  evalBar: boolean;
  /** Delay between moves during whole-game auto-play, in ms. */
  autoPlayMs: number;
  /**
   * True once `bestArrow` has been seeded from the Settings screen's default.
   * Seeding happens once per session, not once per analyzer mount, so leaving
   * the page and coming back does not overwrite a gear-panel choice.
   */
  seededFromSettings: boolean;
}

export const DEFAULT_ANALYZER_PREFS: AnalyzerPrefs = {
  bestArrow: true,
  secondBestArrow: false,
  moveTypeIcon: true,
  evalBar: true,
  autoPlayMs: 900,
  seededFromSettings: false,
};

const EMPTY_BROWSE: GamesBrowseState = {
  username: '',
  archives: [],
  selectedArchive: '',
  games: [],
};

interface SessionContextValue {
  browse: GamesBrowseState;
  patchBrowse: (patch: Partial<GamesBrowseState>) => void;

  /** Route of the game currently open in the analyzer, e.g. "/game/abc".
   *
   * The Games tab points here instead of always at "/", so leaving for
   * Settings/Puzzles and tapping Games again returns to the open analysis
   * rather than dumping the user back on the list. Cleared by the analyzer's
   * "Back to games" link, which is the explicit way to the list. */
  lastGameRoute: string | null;
  setLastGameRoute: (route: string | null) => void;

  /** Last fetched GameDetail per game id, so reopening renders instantly. */
  getGame: (id: string) => GameDetail | undefined;
  putGame: (game: GameDetail) => void;

  /** Board position/orientation per game id. */
  getView: (id: string) => AnalyzerViewState | undefined;
  putView: (id: string, view: AnalyzerViewState) => void;

  analyzerPrefs: AnalyzerPrefs;
  patchAnalyzerPrefs: (patch: Partial<AnalyzerPrefs>) => void;
}

const SessionContext = createContext<SessionContextValue | undefined>(undefined);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [browse, setBrowse] = useState<GamesBrowseState>(EMPTY_BROWSE);
  // State, not a ref: the nav has to re-render when this changes.
  const [lastGameRoute, setLastGameRoute] = useState<string | null>(null);
  const [analyzerPrefs, setAnalyzerPrefs] = useState<AnalyzerPrefs>(
    DEFAULT_ANALYZER_PREFS,
  );

  // Refs, not state: these are caches read during render by whichever page is
  // mounted. Storing them in state would re-render every consumer on each
  // analysis poll for no visual benefit.
  const gamesRef = useRef<Map<string, GameDetail>>(new Map());
  const viewRef = useRef<Map<string, AnalyzerViewState>>(new Map());

  const patchBrowse = useCallback((patch: Partial<GamesBrowseState>) => {
    setBrowse((prev) => ({ ...prev, ...patch }));
  }, []);

  const getGame = useCallback((id: string) => gamesRef.current.get(id), []);
  const putGame = useCallback((game: GameDetail) => {
    gamesRef.current.set(game.id, game);
  }, []);

  const patchAnalyzerPrefs = useCallback((patch: Partial<AnalyzerPrefs>) => {
    setAnalyzerPrefs((prev) => ({ ...prev, ...patch }));
  }, []);

  const getView = useCallback((id: string) => viewRef.current.get(id), []);
  const putView = useCallback((id: string, view: AnalyzerViewState) => {
    viewRef.current.set(id, view);
  }, []);

  const value = useMemo(
    () => ({
      browse,
      patchBrowse,
      lastGameRoute,
      setLastGameRoute,
      getGame,
      putGame,
      getView,
      putView,
      analyzerPrefs,
      patchAnalyzerPrefs,
    }),
    [
      browse,
      patchBrowse,
      lastGameRoute,
      getGame,
      putGame,
      getView,
      putView,
      analyzerPrefs,
      patchAnalyzerPrefs,
    ],
  );

  return (
    <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
  );
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used within SessionProvider');
  return ctx;
}
