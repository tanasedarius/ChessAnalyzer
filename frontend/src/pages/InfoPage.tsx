import { Link } from 'react-router-dom';
import { CLASS_ORDER, CLASS_STYLES } from '../chess/classification';
import { BOARD_THEMES } from '../chess/boardTheme';
import { ClassificationIcon } from '../components/ClassificationIcon';

// Reference page for everything the app does. Kept as a real guide rather than
// marketing copy: each section says what the feature is, where to find it, and
// where the numbers come from.

/** What each classification actually means, in the classifier's own terms. */
const CLASS_MEANINGS: Record<string, string> = {
  Brilliant:
    'A sound sacrifice that is also the engine\'s top move — you gave up material and the position still favours you after the engine\'s own follow-up.',
  Great:
    'The only move that held the position, at a moment that mattered: every alternative was far worse and the game was still in the balance.',
  Best: 'The engine\'s first choice.',
  Excellent: 'Not the top move, but barely distinguishable from it.',
  Good: 'A reasonable move that gives up a little.',
  Book: 'A known opening move, played early while still in theory.',
  Inaccuracy: 'A slightly loose move that measurably worsened your position.',
  Mistake: 'A clear error that handed over a meaningful chunk of advantage.',
  Miss: 'A winning idea was on the board and this move let most of it slip.',
  Blunder: 'A serious error that changed the likely result of the game.',
};

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="card info-section">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

export function InfoPage() {
  return (
    <div className="info-page">
      <h2>What this app does</h2>
      <p className="muted info-lead">
        A local, single-user chess workbench: it pulls your chess.com games,
        analyses them with Stockfish on your own machine, explains moves with a
        free AI if you add a key, and trains you on Lichess puzzles. Nothing is
        uploaded anywhere and nothing is hosted — it all runs on this computer.
      </p>

      <Section title="Game import (chess.com)">
        <p>
          On <Link to="/">Games</Link>, enter a chess.com username and import a
          month. The app uses chess.com's public, read-only API — no password,
          no account linking. The month dropdown pages back through your
          archives.
        </p>
        <p>
          Imported games are cached locally, so reopening one is instant and
          works offline. The list shows result, opponent, colour, opening, time
          control, date, and your accuracy once a game has been analysed.
        </p>
      </Section>

      <Section title="Analysis">
        <p>
          Open a game and press <strong>Analyze with Stockfish</strong> (or turn
          on auto-analyze in <Link to="/settings">Settings</Link>). Every
          position is searched once at your chosen depth; the result is cached,
          so you only ever pay for it once per game.
        </p>
        <ul>
          <li>
            <strong>Eval bar</strong> — the vertical bar beside the board. White
            fills from White's end, Black from Black's; the ends are marked
            <strong> W</strong> and <strong>B</strong> and follow the board when
            you flip it.
          </li>
          <li>
            <strong>Eval graph</strong> — the whole game at a glance under the
            board. The area above the dashed equality line is filled light where
            White is better and dark below where Black is. Dots mark the moves
            worth looking at. Click anywhere to jump to that move.
          </li>
          <li>
            <strong>Best-move arrow</strong> — when the move you are looking at
            was not the engine's choice, a teal arrow shows what it preferred.
            Toggle it in the toolbar; set the default in Settings.
          </li>
          <li>
            <strong>Opening detection</strong> — name and ECO code, in the
            header and the summary.
          </li>
          <li>
            <strong>Turning point</strong> — the single move with the largest
            swing in evaluation, with a link to jump straight to it.
          </li>
          <li>
            <strong>Keyboard</strong> — ←/→ step through moves, ↑/↓ jump to the
            start or end.
          </li>
        </ul>
      </Section>

      <Section title="Move classification">
        <p>
          Each move gets one of these labels. They use chess.com's wording, but
          the underlying rule is this app's own approximation — see the note at
          the bottom.
        </p>
        <div className="info-legend">
          {CLASS_ORDER.map((c) => (
            <div key={c} className="info-legend-row">
              <ClassificationIcon classification={c} size={20} />
              <strong style={{ color: CLASS_STYLES[c].color }}>{c}</strong>
              <span className="muted">{CLASS_MEANINGS[c]}</span>
            </div>
          ))}
        </div>
        <p className="muted info-note">
          The coloured dots on the eval graph use these same colours, so a teal
          or blue dot is a standout move and a yellow/orange/red one is an error.
          Book moves are not dotted — they would cover most of the opening.
        </p>
      </Section>

      <Section title="Accuracy">
        <p>
          Each player gets an accuracy percentage per game. It is built from how
          much win probability each move gave away, then combined with a
          volatility-weighted mean and a harmonic mean — the same shape Lichess
          uses. The harmonic term is what makes a single blunder visibly dent
          the score instead of being averaged away.
        </p>
        <p className="muted">
          <strong>ACPL</strong> next to it is average centipawn loss: the plain
          mean of how much each move gave up, in hundredths of a pawn.
        </p>
      </Section>

      <Section title="Explore mode">
        <p>
          On the analyzer board, just <strong>drag a piece</strong>. You fork
          into a variation from the position on screen and can keep playing any
          legal line. Each move you play is evaluated live and gets its own
          move-type badge, and the eval bar stays live throughout.
        </p>
        <p>
          Your variation never touches the saved analysis of the real game.
          Press <strong>Return to game</strong>, or click any move in the move
          list, to go back to the mainline.
        </p>
      </Section>

      <Section title="Mate playback">
        <p>
          When the engine finds a forced mate from the position you are looking
          at, an <strong>M4</strong>-style badge appears next to the eval and a
          purple <strong>♛ Show mate</strong> button appears in the toolbar.
        </p>
        <p>
          Pressing it plays the forced line out on the board, one move at a time.
          You can step through it with ⏮ ◀ ▶ ⏭, click any move in the line to
          jump there, and <strong>Return to game</strong> puts you back. Like
          explore mode, it is only a view — the saved analysis is untouched.
        </p>
        <p className="muted">
          It works for both sides: if the side to move is the one getting mated,
          the button says "against" and plays out the line anyway.
        </p>
      </Section>

      <Section title="AI explanations (optional)">
        <p>
          With a free Google Gemini key, an{' '}
          <strong>Explain this move</strong> button appears on the analyzer. The
          AI only <em>explains</em> — it is handed the engine's numbers (eval
          before and after, centipawn loss, best move and line) and asked to put
          them in plain English. It never does its own calculation.
        </p>
        <ol>
          <li>
            Get a free key at{' '}
            <a
              href="https://aistudio.google.com/apikey"
              target="_blank"
              rel="noreferrer"
            >
              Google AI Studio
            </a>
            .
          </li>
          <li>
            Paste it into <Link to="/settings">Settings → Gemini</Link> and press
            Save.
          </li>
          <li>Use Test connection to confirm it works.</li>
        </ol>
        <p className="muted">
          The key is stored only in the local database on this machine. Every
          explanation is cached, so revisiting a move costs nothing. Without a
          key the whole app still works — only this one button is disabled.
        </p>
      </Section>

      <Section title="Puzzles">
        <p>
          <Link to="/puzzles">Puzzles</Link> serves tactics from the Lichess
          puzzle database (CC0), bundled with the app — no download needed.
        </p>
        <ul>
          <li>
            <strong>Categories</strong> — Opening, Middlegame, Endgame, Mate,
            Fork, Pin, Skewer, Discovered Attack. Pick one with the tabs, or use
            All. Settings can narrow which categories All draws from.
          </li>
          <li>
            <strong>How a puzzle runs</strong> — the opponent's move animates in
            first, then you play the solution. Correct moves advance the line and
            the reply slides in automatically.
          </li>
          <li>
            <strong>Wrong moves</strong> — the move is taken back and you stay on
            the puzzle to try again; the solution is not revealed. The first
            wrong move does count the puzzle as failed for rating, which is how
            chess.com behaves.
          </li>
          <li>
            <strong>Review</strong> — once finished, step back through the whole
            solution with ⏮ ◀ ▶ ⏭ or by clicking a move.
          </li>
          <li>
            <strong>Continue from here</strong> — after a puzzle is done, keep
            playing from the final position to test "what if" lines, with live
            engine evaluation. This never affects your rating.
          </li>
          <li>
            <strong>Your rating</strong> — a local rating per category plus an
            overall one, updated after each puzzle, used to serve puzzles near
            your level. Expect big swings over the first few puzzles while it
            works out roughly where you are.
          </li>
        </ul>
      </Section>

      <Section title="Settings &amp; customization">
        <ul>
          <li>
            <strong>Appearance</strong> — app theme (Dark, Midnight, Slate) and{' '}
            {Object.keys(BOARD_THEMES).length} board themes (
            {Object.values(BOARD_THEMES)
              .map((t) => t.label)
              .join(', ')}
            ), coordinates on/off, and animation speed. A live board preview sits
            next to the controls.
          </li>
          <li>
            <strong>Sound</strong> — move, capture, check, castle, promotion,
            game end, and puzzle feedback, with a volume slider and a test
            button. The tones are generated in the browser; no audio files ship
            with the app.
          </li>
          <li>
            <strong>Pieces</strong> — one built-in set. A piece-set picker would
            mean bundling third-party artwork, so it is deliberately left out.
          </li>
          <li>
            <strong>Analysis</strong> — depth, Stockfish path (with a test
            button), explore depth, auto-analyze on open, and the best-move arrow
            default.
          </li>
          <li>
            <strong>Puzzles</strong> — rating window and category filter.
          </li>
        </ul>
        <p className="muted">
          Everything is saved in the local database, so it survives a restart.
        </p>
      </Section>

      <Section title="How the numbers are estimated">
        <p>
          <strong>
            The classifications, accuracy and puzzle rating here are
            approximations, not official ratings.
          </strong>
        </p>
        <ul>
          <li>
            chess.com's real classification formula is closed and unpublished.
            This app reproduces its <em>labels</em>, but decides them from things
            any engine gives you: centipawn loss, whether the move was the top
            choice, the win-probability swing, the gap to the second-best move,
            and a sacrifice check that walks the engine's own line. Thresholds
            live in one commented file and can be tuned.
          </li>
          <li>
            Accuracy follows the published Lichess-style formula, so it is on a
            comparable scale to Lichess but will not match a chess.com report
            move for move.
          </li>
          <li>
            Your puzzle rating is computed locally with a simplified
            Glicko-style update. It is not a Lichess or chess.com rating and is
            not comparable to one.
          </li>
          <li>
            Everything depends on search depth. A deeper analysis can and will
            change labels, especially the rare ones like Brilliant, which
            requires the engine to agree the sacrifice is best.
          </li>
        </ul>
      </Section>
    </div>
  );
}
