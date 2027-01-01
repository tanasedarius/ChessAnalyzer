import { Link, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { GamesPage } from './pages/GamesPage';
import { AnalyzerPage } from './pages/AnalyzerPage';
import { PuzzlesPage } from './pages/PuzzlesPage';
import { SettingsPage } from './pages/SettingsPage';
import { InfoPage } from './pages/InfoPage';
import { ShortcutHelp } from './components/ShortcutHelp';
import { useSession } from './context/SessionContext';

export function App() {
  const { lastGameRoute } = useSession();
  const { pathname } = useLocation();

  // The Games tab behaves like a section, not a fixed link: while a game is
  // open it returns to that analysis, so a detour through Settings/Puzzles does
  // not throw away an in-progress analysis. The analyzer's "Back to games" link
  // clears it when the user actually wants the list.
  const gamesTarget = lastGameRoute ?? '/';
  const gamesActive = pathname === '/' || pathname.startsWith('/game/');

  return (
    <div className="app">
      <header className="topbar">
        {/* Home: back to the games list. Deliberately does NOT clear the
            session cache, so the imported list, username and any in-progress
            analysis are all still there. */}
        <Link to="/" className="brand" aria-label="Chess Analyzer — go to games">
          ♞ Chess Analyzer
        </Link>
        <nav className="nav">
          <NavLink to={gamesTarget} className={gamesActive ? 'active' : ''}>
            Games
          </NavLink>
          <NavLink to="/puzzles" className={({ isActive }) => (isActive ? 'active' : '')}>
            Puzzles
          </NavLink>
          <NavLink to="/settings" className={({ isActive }) => (isActive ? 'active' : '')}>
            Settings
          </NavLink>
          <NavLink to="/info" className={({ isActive }) => (isActive ? 'active' : '')}>
            Info
          </NavLink>
          <ShortcutHelp />
        </nav>
      </header>
      <main className="content">
        <Routes>
          <Route path="/" element={<GamesPage />} />
          <Route path="/game/:id" element={<AnalyzerPage />} />
          <Route path="/puzzles" element={<PuzzlesPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/info" element={<InfoPage />} />
        </Routes>
      </main>
    </div>
  );
}
