import type { ResolvedTheme } from '@/types';

export interface CanvasPalette {
  bgBase: string;
  bgPanel: string;
  bgHeader: string;
  bgCell: string;
  borderSubtle: string;
  borderStrong: string;
  fgPrimary: string;
  fgSecondary: string;
  fgMuted: string;
  wireDefault: string;
  teal: string;
  tealSoft: string;
  blue: string;
  blueSoft: string;
  orange: string;
  orangeSoft: string;
  red: string;
  redSoft: string;
  purple: string;
  purpleSoft: string;
  gridMinor: string;
  gridMajor: string;
  // Double-rail LOD conveyor belt tokens
  beltBed: string;
  beltRailMk1: string;
  beltArrowMk1: string;
  beltRailMk2: string;
  beltArrowMk2: string;
  beltRailMk3: string;
  beltArrowMk3: string;
  beltTrayBg: string;
  beltTrayBorder: string;
  tunnelDash: string;
  // Matrix Lab 6-spectrum palette tokens
  matrixBlue: string;
  matrixRed: string;
  matrixYellow: string;
  matrixPurple: string;
  matrixGreen: string;
  matrixWhite: string;
}

export const DARK_CANVAS_PALETTE: CanvasPalette = {
  bgBase: '#0b0e11',
  bgPanel: '#11161c',
  bgHeader: '#161d26',
  bgCell: '#19222d',
  borderSubtle: '#243040',
  borderStrong: '#364960',
  fgPrimary: '#e2e8f0',
  fgSecondary: '#94a3b8',
  fgMuted: '#64748b',
  wireDefault: '#2d3e52',
  teal: '#2dd4bf',
  tealSoft: 'rgba(45, 212, 191, 0.45)',
  blue: '#38bdf8',
  blueSoft: 'rgba(56, 189, 248, 0.35)',
  orange: '#fb923c',
  orangeSoft: 'rgba(251, 146, 60, 0.45)',
  red: '#f87171',
  redSoft: 'rgba(248, 113, 113, 0.45)',
  purple: '#a78bfa',
  purpleSoft: 'rgba(167, 139, 250, 0.45)',
  gridMinor: 'rgba(56, 189, 248, 0.05)',
  gridMajor: 'rgba(56, 189, 248, 0.11)',
  beltBed: '#141e2a',
  beltRailMk1: '#9a5b1e',
  beltArrowMk1: '#fbbf24',
  beltRailMk2: '#0f766e',
  beltArrowMk2: '#5eead4',
  beltRailMk3: '#0369a1',
  beltArrowMk3: '#7dd3fc',
  beltTrayBg: '#11161c',
  beltTrayBorder: '#364960',
  tunnelDash: 'rgba(56, 189, 248, 0.55)',
  matrixBlue: '#38bdf8',
  matrixRed: '#f87171',
  matrixYellow: '#facc15',
  matrixPurple: '#c084fc',
  matrixGreen: '#34d399',
  matrixWhite: '#f1f5f9',
};

export const LIGHT_CANVAS_PALETTE: CanvasPalette = {
  bgBase: '#eef2f6',
  bgPanel: '#ffffff',
  bgHeader: '#f8fafc',
  bgCell: '#f1f5f9',
  borderSubtle: '#cbd5e1',
  borderStrong: '#94a3b8',
  fgPrimary: '#0f172a',
  fgSecondary: '#475569',
  fgMuted: '#64748b',
  wireDefault: '#94a3b8',
  teal: '#0d9488',
  tealSoft: 'rgba(13, 148, 136, 0.45)',
  blue: '#0284c7',
  blueSoft: 'rgba(2, 132, 199, 0.35)',
  orange: '#ea580c',
  orangeSoft: 'rgba(234, 88, 12, 0.45)',
  red: '#dc2626',
  redSoft: 'rgba(220, 38, 38, 0.45)',
  purple: '#7c3aed',
  purpleSoft: 'rgba(124, 58, 237, 0.45)',
  gridMinor: 'rgba(100, 116, 139, 0.16)',
  gridMajor: 'rgba(100, 116, 139, 0.28)',
  beltBed: '#cbd5e1',
  beltRailMk1: '#b45309',
  beltArrowMk1: '#d97706',
  beltRailMk2: '#0d9488',
  beltArrowMk2: '#0f766e',
  beltRailMk3: '#0284c7',
  beltArrowMk3: '#0369a1',
  beltTrayBg: '#ffffff',
  beltTrayBorder: '#94a3b8',
  tunnelDash: 'rgba(2, 132, 199, 0.52)',
  matrixBlue: '#0284c7',
  matrixRed: '#dc2626',
  matrixYellow: '#d97706',
  matrixPurple: '#7c3aed',
  matrixGreen: '#059669',
  matrixWhite: '#334155',
};

export function getCanvasPalette(theme: ResolvedTheme): CanvasPalette {
  return theme === 'dark' ? DARK_CANVAS_PALETTE : LIGHT_CANVAS_PALETTE;
}
