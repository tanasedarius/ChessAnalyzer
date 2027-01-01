import { useCallback, useEffect, useState } from 'react';

/** One row of the help table. */
interface Shortcut {
  keys: string[];
  what: string;
}

const ANALYZER: Shortcut[] = [
  { keys: ['←'], what: 'Previous move' },
  { keys: ['→'], what: 'Next move' },
  { keys: ['↑'], what: 'Jump to the starting position' },
  { keys: ['↓'], what: 'Jump to the final position' },
  { keys: ['F'], what: 'Flip the board' },
  { keys: ['Space'], what: 'Start / pause auto-play' },
];

const PUZZLES: Shortcut[] = [
  { keys: ['←'], what: 'Step back through the moves played' },
  { keys: ['→'], what: 'Step forward again' },
  { keys: ['↑'], what: 'Back to the puzzle start' },
  { keys: ['↓'], what: 'Back to the latest position' },
];

const EVERYWHERE: Shortcut[] = [
  { keys: ['?'], what: 'Open or close this help' },
  { keys: ['Esc'], what: 'Close this help' },
];

function Rows({ title, shortcuts }: { title: string; shortcuts: Shortcut[] }) {
  return (
    <div className="shortcut-group">
      <strong>{title}</strong>
      <dl className="shortcut-list">
        {shortcuts.map((s) => (
          <div className="shortcut-row" key={`${title}-${s.what}`}>
            <dt>
              {s.keys.map((k) => (
                <kbd key={k}>{k}</kbd>
              ))}
            </dt>
            <dd>{s.what}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * Keyboard shortcut help: a "?" button in the top bar, also opened by pressing
 * "?" anywhere outside a text field.
 *
 * Owns its own open state — nothing else needs to know about it.
 */
export function ShortcutHelp() {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) return;
      if (e.key === '?') {
        e.preventDefault();
        setOpen((v) => !v);
      } else if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <>
      <button
        className="btn secondary shortcut-trigger"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        title="Keyboard shortcuts (?)"
        aria-label="Keyboard shortcuts"
      >
        ?
      </button>

      {open && (
        // Clicking the backdrop dismisses; the dialog stops the click so a
        // click inside does not close it.
        <div className="modal-backdrop" onClick={close}>
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-label="Keyboard shortcuts"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <strong>Keyboard shortcuts</strong>
              <button
                className="btn secondary btn-compact"
                onClick={close}
                aria-label="Close"
              >
                ✕
              </button>
            </div>
            <Rows title="Analyzer" shortcuts={ANALYZER} />
            <Rows title="Puzzles" shortcuts={PUZZLES} />
            <Rows title="Everywhere" shortcuts={EVERYWHERE} />
            <p className="hint" style={{ marginBottom: 0 }}>
              Shortcuts are ignored while you are typing in a field.
            </p>
          </div>
        </div>
      )}
    </>
  );
}
