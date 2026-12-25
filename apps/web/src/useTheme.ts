import { useEffect, useState } from 'react';

export type ThemeMode = 'day' | 'night';

const STORAGE_KEY = 'krikbuzz-theme';

function resolveInitialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'day' || saved === 'night') return saved;
  } catch {
    // Ignore storage access errors in restricted contexts.
  }
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'night';
  }
  return 'day';
}

export function useTheme() {
  const [theme, setTheme] = useState<ThemeMode>(resolveInitialTheme);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // Ignore storage access errors.
    }
  }, [theme]);

  function toggleTheme() {
    setTheme(prev => (prev === 'day' ? 'night' : 'day'));
  }

  return { theme, toggleTheme };
}
