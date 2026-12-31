import { NavLink, Route, Routes } from 'react-router-dom';
import { GamesPage } from './pages/GamesPage';
import { AnalyzerPage } from './pages/AnalyzerPage';
import { PuzzlesPage } from './pages/PuzzlesPage';
import { SettingsPage } from './pages/SettingsPage';

export function App() {
  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">♞ Chess Analyzer</div>
        <nav className="nav">
          <NavLink to="/" end className={({ isActive }) => (isActive ? 'active' : '')}>
            Games
          </NavLink>
          <NavLink to="/puzzles" className={({ isActive }) => (isActive ? 'active' : '')}>
            Puzzles
          </NavLink>
          <NavLink to="/settings" className={({ isActive }) => (isActive ? 'active' : '')}>
            Settings
          </NavLink>
        </nav>
      </header>
      <main className="content">
        <Routes>
          <Route path="/" element={<GamesPage />} />
          <Route path="/game/:id" element={<AnalyzerPage />} />
          <Route path="/puzzles" element={<PuzzlesPage />} />
          <Route path="/settings" element={<SettingsPage />} />
        </Routes>
      </main>
    </div>
  );
}
