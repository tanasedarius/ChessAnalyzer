// Sound effects, synthesised at runtime with the Web Audio API.
//
// No audio FILES are shipped: every effect is a short envelope of oscillator
// tones generated in the browser. That keeps the repo asset-free and sidesteps
// audio licensing entirely — in particular, none of chess.com's audio is used.
//
// The AudioContext is created lazily on the first `playSound` call. Every call
// site is a user-driven event (a click, a drag, a key press), so the browser's
// autoplay policy is satisfied and nothing ever sounds before interaction.

export type SoundName =
  | 'move'
  | 'capture'
  | 'check'
  | 'castle'
  | 'promotion'
  | 'gameEnd'
  | 'puzzleCorrect'
  | 'puzzleWrong';

/** One scheduled oscillator within an effect. Times are seconds. */
interface Tone {
  freq: number;
  /** Glide target; omit for a steady pitch. */
  freqEnd?: number;
  type: OscillatorType;
  /** Offset from the start of the effect. */
  start: number;
  dur: number;
  /** Relative level within the effect, 0..1. */
  gain: number;
}

// Deliberately short and soft: these play on every move, so anything long or
// bright becomes grating fast.
const EFFECTS: Record<SoundName, Tone[]> = {
  // A soft, low thud — the one you hear most often.
  move: [{ freq: 210, freqEnd: 170, type: 'sine', start: 0, dur: 0.08, gain: 0.5 }],

  // Lower and blunter than a move, with a brief click on top for "impact".
  capture: [
    { freq: 150, freqEnd: 90, type: 'triangle', start: 0, dur: 0.12, gain: 0.7 },
    { freq: 420, freqEnd: 260, type: 'sine', start: 0, dur: 0.05, gain: 0.25 },
  ],

  // Two quick rising notes: attention, something happened.
  check: [
    { freq: 660, type: 'sine', start: 0, dur: 0.07, gain: 0.4 },
    { freq: 880, type: 'sine', start: 0.075, dur: 0.09, gain: 0.4 },
  ],

  // Two low thuds, like the king and rook landing in turn.
  castle: [
    { freq: 170, freqEnd: 140, type: 'sine', start: 0, dur: 0.08, gain: 0.55 },
    { freq: 150, freqEnd: 120, type: 'sine', start: 0.095, dur: 0.09, gain: 0.5 },
  ],

  // Rising major triad — a promotion is good news.
  promotion: [
    { freq: 523, type: 'triangle', start: 0, dur: 0.09, gain: 0.35 },
    { freq: 659, type: 'triangle', start: 0.08, dur: 0.09, gain: 0.35 },
    { freq: 784, type: 'triangle', start: 0.16, dur: 0.14, gain: 0.4 },
  ],

  // Descending cadence to signal the game is over.
  gameEnd: [
    { freq: 523, type: 'sine', start: 0, dur: 0.14, gain: 0.4 },
    { freq: 392, type: 'sine', start: 0.13, dur: 0.14, gain: 0.4 },
    { freq: 262, type: 'sine', start: 0.26, dur: 0.24, gain: 0.45 },
  ],

  // Bright rising pair for a solved puzzle.
  puzzleCorrect: [
    { freq: 659, type: 'sine', start: 0, dur: 0.09, gain: 0.4 },
    { freq: 988, type: 'sine', start: 0.085, dur: 0.16, gain: 0.45 },
  ],

  // Dull descending buzz for a wrong or illegal move.
  puzzleWrong: [
    { freq: 200, freqEnd: 110, type: 'sawtooth', start: 0, dur: 0.2, gain: 0.3 },
  ],
};

let context: AudioContext | null = null;

/** Lazily create (and un-suspend) the shared AudioContext. */
function getContext(): AudioContext | null {
  if (typeof window === 'undefined' || typeof AudioContext === 'undefined') {
    return null;
  }
  if (!context) {
    try {
      context = new AudioContext();
    } catch {
      return null; // audio unavailable; stay silent rather than throw
    }
  }
  // A context created before a gesture starts suspended; resume on first use.
  if (context.state === 'suspended') {
    void context.resume();
  }
  return context;
}

/**
 * Play an effect.
 *
 * @param name   which effect
 * @param volume master level, 0..1 (from the user's Sound volume setting)
 */
export function playSound(name: SoundName, volume: number): void {
  if (volume <= 0) return;
  const ctx = getContext();
  if (!ctx) return;

  const tones = EFFECTS[name];
  if (!tones) return;

  const master = ctx.createGain();
  // Scale down overall: raw oscillators are loud, and these fire constantly.
  master.gain.value = Math.min(1, Math.max(0, volume)) * 0.35;
  master.connect(ctx.destination);

  const now = ctx.currentTime;
  for (const tone of tones) {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = tone.type;

    const start = now + tone.start;
    const end = start + tone.dur;

    osc.frequency.setValueAtTime(tone.freq, start);
    if (tone.freqEnd !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, tone.freqEnd), end);
    }

    // Fast attack, exponential decay — a percussive shape with no click.
    env.gain.setValueAtTime(0.0001, start);
    env.gain.exponentialRampToValueAtTime(tone.gain, start + 0.005);
    env.gain.exponentialRampToValueAtTime(0.0001, end);

    osc.connect(env);
    env.connect(master);
    osc.start(start);
    osc.stop(end + 0.02);
  }
}

/**
 * Pick the effect for a move from its SAN.
 *
 * SAN already encodes everything we need (`x` capture, `O-O` castle, `=`
 * promotion, `+` check, `#` mate), which keeps this usable from both the
 * analyzer (SAN from the backend) and the puzzle trainer (SAN from chess.js)
 * without either having to pass engine or board objects around.
 */
export function soundForSan(san: string): SoundName {
  if (san.includes('#')) return 'gameEnd';
  if (san.startsWith('O-O')) return 'castle';
  if (san.includes('=')) return 'promotion';
  if (san.includes('+')) return 'check';
  if (san.includes('x')) return 'capture';
  return 'move';
}
