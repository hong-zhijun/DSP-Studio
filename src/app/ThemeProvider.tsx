import { useEffect, type ReactNode } from 'react';
import { usePreferencesStore } from '@/stores';

export function ThemeProvider({ children }: { children: ReactNode }) {
  const resolvedTheme = usePreferencesStore((s) => s.resolvedTheme);
  const syncSystemTheme = usePreferencesStore((s) => s.syncSystemTheme);

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', resolvedTheme);
    root.classList.toggle('dark', resolvedTheme === 'dark');
    root.style.colorScheme = resolvedTheme;
  }, [resolvedTheme]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => syncSystemTheme();
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [syncSystemTheme]);

  return <>{children}</>;
}
