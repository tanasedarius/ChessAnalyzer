// Convenience hooks over the settings context, so boards and sounds read the
// user's preferences without each page re-deriving defaults.
//
// Every fallback here matches the backend's default for that key, so the app
// behaves exactly as before while settings are still loading or unset.
import { useCallback } from 'react';
import { playSound, type SoundName } from '../audio/sounds';
import type { CustomPieces } from 'react-chessboard/dist/chessboard/types';
import {
  ANIMATION_MS,
  DEFAULT_BOARD_THEME,
  squareStylesFor,
} from '../chess/boardTheme';
import { customPiecesFor } from '../chess/pieceSets';
import { useSettings } from '../context/SettingsContext';

/** Board appearance props shared by the analyzer and the puzzle trainer. */
export function useBoardPreferences(): {
  lightSquare: { backgroundColor: string };
  darkSquare: { backgroundColor: string };
  animationMs: number;
  showCoordinates: boolean;
  /** undefined = react-chessboard's built-in pieces. */
  customPieces: CustomPieces | undefined;
} {
  const { settings } = useSettings();
  const { light, dark } = squareStylesFor(
    settings?.board_theme ?? DEFAULT_BOARD_THEME,
  );
  return {
    lightSquare: light,
    darkSquare: dark,
    animationMs: settings?.animation_ms ?? ANIMATION_MS,
    showCoordinates: settings?.show_coordinates ?? true,
    customPieces: customPiecesFor(settings?.piece_set),
  };
}

/**
 * Returns a `play(name)` that honours the sound on/off and volume settings.
 *
 * Call it only from user-driven events; the audio context is created on first
 * use so nothing can sound before the user has interacted with the page.
 */
export function useSound(): (name: SoundName) => void {
  const { settings } = useSettings();
  const enabled = settings?.sound_enabled ?? true;
  const volume = (settings?.sound_volume ?? 40) / 100;

  return useCallback(
    (name: SoundName) => {
      if (!enabled) return;
      playSound(name, volume);
    },
    [enabled, volume],
  );
}
