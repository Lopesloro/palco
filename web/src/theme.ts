import { useEffect } from 'react';
import { useStore } from './store';

/** Applies the light or dark theme from the settings; "system" follows macOS live. */
export function useTheme() {
  const theme = useStore((s) => s.config?.settings.theme ?? 'system');
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: light)');
    const apply = () => { document.documentElement.dataset.theme = theme === 'system' ? (mq.matches ? 'light' : 'dark') : theme; };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);
}

const NOTE_COLORS: Record<string, string> = {
  yellow: '#ffd84d', blue: '#8cc4ff', green: '#86e0a3', pink: '#ff9fd0', purple: '#c5afff', orange: '#ffb675', gray: '#cfd4dd',
};
export const NOTE_COLOR_NAMES: Record<string, string> = { yellow: 'Amarela', blue: 'Azul', green: 'Verde', pink: 'Rosa', purple: 'Roxa', orange: 'Laranja', gray: 'Cinza' };
export const noteColor = (c: string) => NOTE_COLORS[c] ?? c;

export const SWATCHES = ['#3784f4', '#00b8d9', '#12b76a', '#a3c62e', '#f5b301', '#ff7a45', '#f04668', '#ff4bb2', '#9b6bff', '#8a94a6'];
