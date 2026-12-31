// Global settings context: loads app settings once and exposes a refresh.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { api } from '../api/client';
import type { SettingsDTO } from '../api/types';

interface SettingsContextValue {
  settings: SettingsDTO | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

const SettingsContext = createContext<SettingsContextValue | undefined>(undefined);

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<SettingsDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setSettings(await api.getSettings());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load settings');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Apply the app theme to <html> so the CSS variable sets in styles.css take
  // over. Doing it here means a theme change propagates the moment settings
  // reload, with no page refresh. "dark" is the :root default, so it needs no
  // attribute.
  useEffect(() => {
    const theme = settings?.app_theme ?? 'dark';
    const root = document.documentElement;
    if (theme && theme !== 'dark') {
      root.dataset.theme = theme;
    } else {
      delete root.dataset.theme;
    }
  }, [settings?.app_theme]);

  const value = useMemo(
    () => ({ settings, loading, error, refresh }),
    [settings, loading, error, refresh],
  );

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings(): SettingsContextValue {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error('useSettings must be used within SettingsProvider');
  return ctx;
}
