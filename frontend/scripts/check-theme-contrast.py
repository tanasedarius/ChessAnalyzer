#!/usr/bin/env python3
"""Audit every app theme in styles.css for text/background contrast.

Run from the frontend directory:  python3 scripts/check-theme-contrast.py

Parses the `:root` and `[data-theme='...']` variable blocks, resolves each
theme over the :root defaults (themes override only what they change), and
reports WCAG 2.1 contrast ratios for the pairs that decide readability.

Exits non-zero if any pair falls under its threshold, so a new theme cannot be
added with unreadable text.
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

CSS = Path(__file__).resolve().parent.parent / "src" / "styles.css"

# (foreground var, background var, minimum ratio, what it is)
# 4.5 = WCAG AA for body text; 3.0 = AA for large/bold text and UI glyphs.
PAIRS = [
    ("--text", "--bg", 4.5, "primary text on the page"),
    ("--text", "--panel", 4.5, "primary text on a card"),
    ("--text", "--panel-2", 4.5, "primary text on a raised row"),
    ("--text", "--panel-3", 4.5, "primary text on an input"),
    ("--text-soft", "--panel", 4.5, "secondary text on a card"),
    ("--muted", "--panel", 4.5, "muted text on a card"),
    ("--muted", "--bg", 4.5, "muted text on the page"),
    ("--accent-ink", "--accent", 4.5, "button label on the accent"),
    ("--danger-text", "--danger-bg", 4.5, "error text"),
    ("--ok-text", "--ok-bg", 4.5, "success text"),
    ("--warn-text", "--warn-bg", 4.5, "warning text"),
    ("--link", "--panel", 4.5, "link on a card"),
    ("--link", "--bg", 4.5, "link on the page"),
    ("--tag-text", "--tag-bg", 4.5, "variation chip"),
    ("--mate-text", "--mate-bg", 4.5, "mate chip"),
    ("--mate-ink", "--mate-accent", 4.5, "mate button label"),
    ("--border-strong", "--panel", 1.6, "input border against a card"),
    ("--border", "--bg", 1.15, "card border against the page"),
    # The eval bar's two fills must stay clearly apart from each other.
    ("--eval-white", "--eval-black", 4.5, "eval bar white vs black fill"),
    # The graph needs three distinguishable tones: white fill / field / black
    # fill. These are areas, not text, so a smaller step is still readable.
    ("--graph-white", "--graph-field", 1.5, "graph White fill vs field"),
    ("--graph-black", "--graph-field", 1.5, "graph Black fill vs field"),
    ("--graph-line", "--graph-field", 1.25, "graph curve vs field"),
]

# Classification badges are JS constants (chess/classification.ts), drawn as a
# filled circle with a glyph. Same in every theme, so checked once.
CLASS_COLORS = {
    "Brilliant": ("#26c6bd", "#06302d"),
    "Great": ("#6aa9e0", "#07243b"),
    "Best": ("#95bb4a", "#16240a"),
    "Excellent": ("#a8cc5c", "#1a2a0b"),
    "Good": ("#b4bda6", "#22271b"),
    "Book": ("#c7a87d", "#2e2213"),
    "Inaccuracy": ("#ffd53d", "#3d2f04"),
    "Mistake": ("#ff9d3d", "#3d2104"),
    "Miss": ("#ff7f63", "#3d1105"),
    "Blunder": ("#fa5350", "#3d0b0a"),
}


def parse_hex(value: str) -> tuple[int, int, int] | None:
    value = value.strip()
    m = re.fullmatch(r"#([0-9a-fA-F]{6})", value)
    if m:
        h = m.group(1)
        return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
    m = re.fullmatch(r"#([0-9a-fA-F]{3})", value)
    if m:
        h = m.group(1)
        return tuple(int(c * 2, 16) for c in h)  # type: ignore[return-value]
    return None


def relative_luminance(rgb: tuple[int, int, int]) -> float:
    def channel(c: int) -> float:
        s = c / 255
        return s / 12.92 if s <= 0.04045 else ((s + 0.055) / 1.055) ** 2.4

    r, g, b = (channel(c) for c in rgb)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast(fg: str, bg: str) -> float | None:
    a, b = parse_hex(fg), parse_hex(bg)
    if a is None or b is None:
        return None
    la, lb = relative_luminance(a), relative_luminance(b)
    hi, lo = max(la, lb), min(la, lb)
    return (hi + 0.05) / (lo + 0.05)


def parse_blocks(css: str) -> dict[str, dict[str, str]]:
    """Return {theme name: {var: value}} for :root and each [data-theme]."""
    blocks: dict[str, dict[str, str]] = {}
    pattern = re.compile(
        r"(?:^|\})\s*(:root|\[data-theme='([a-z+-]+)'\])\s*\{([^}]*)\}",
        re.MULTILINE,
    )
    for m in pattern.finditer(css):
        name = "dark" if m.group(1) == ":root" else m.group(2)
        body = m.group(3)
        variables = {
            vm.group(1): vm.group(2).strip()
            for vm in re.finditer(r"(--[a-z0-9-]+)\s*:\s*([^;]+);", body)
        }
        if name in blocks:
            blocks[name].update(variables)
        else:
            blocks[name] = variables
    return blocks


def main() -> int:
    css = CSS.read_text()
    blocks = parse_blocks(css)
    if "dark" not in blocks:
        print("could not find the :root block", file=sys.stderr)
        return 2
    base = blocks["dark"]

    failures = 0
    for theme in sorted(blocks):
        resolved = {**base, **blocks[theme]}
        worst: list[str] = []
        for fg, bg, minimum, what in PAIRS:
            if fg not in resolved or bg not in resolved:
                print(f"  {theme}: missing {fg} or {bg}")
                failures += 1
                continue
            ratio = contrast(resolved[fg], resolved[bg])
            if ratio is None:
                continue  # non-hex (e.g. rgba) — skipped on purpose
            if ratio < minimum:
                worst.append(
                    f"    FAIL {ratio:5.2f} (need {minimum}) — {what}"
                    f"  [{fg} {resolved[fg]} on {bg} {resolved[bg]}]"
                )
                failures += 1
        body = contrast(resolved["--text"], resolved["--panel"]) or 0
        muted = contrast(resolved["--muted"], resolved["--panel"]) or 0
        print(
            f"{theme:16s} text/card {body:5.2f}  muted/card {muted:5.2f}"
            f"  {'OK' if not worst else 'PROBLEMS'}"
        )
        for line in worst:
            print(line)

    print("\nclassification badges (same in every theme):")
    for name, (fill, glyph) in CLASS_COLORS.items():
        ratio = contrast(glyph, fill) or 0
        flag = "OK" if ratio >= 4.5 else "FAIL"
        print(f"  {name:11s} glyph on fill {ratio:5.2f}  {flag}")
        if ratio < 4.5:
            failures += 1

    print(f"\n{'FAILURES: ' + str(failures) if failures else 'all pairs pass'}")
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
