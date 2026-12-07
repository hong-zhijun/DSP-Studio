import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { BeltTier } from '@/data/belts';
import type { SorterTier } from '@/data/sorters';
import type { ResolvedTheme, SimulationSpeed, ThemeMode } from '@/types';

function resolveSystemTheme(): ResolvedTheme {
  if (typeof window === 'undefined' || !window.matchMedia) {
    return 'dark';
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

export function resolveThemeMode(mode: ThemeMode): ResolvedTheme {
  return mode === 'system' ? resolveSystemTheme() : mode;
}

export type FlightOverlayMode = 'all' | 'selected' | 'off';

export interface PreferencesState {
  theme: ThemeMode;
  resolvedTheme: ResolvedTheme;
  leftSidebarOpen: boolean;
  rightSidebarOpen: boolean;
  showGrid: boolean;
  simulationSpeed: SimulationSpeed;
  activeBeltTier: BeltTier;
  activeSorterTier: SorterTier;
  flightOverlayMode: FlightOverlayMode;
  hasCompletedOnboarding: boolean;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  syncSystemTheme: () => void;
  toggleLeftSidebar: () => void;
  toggleRightSidebar: () => void;
  setLeftSidebarOpen: (open: boolean) => void;
  setRightSidebarOpen: (open: boolean) => void;
  setShowGrid: (show: boolean) => void;
  setSimulationSpeed: (speed: SimulationSpeed) => void;
  setActiveBeltTier: (tier: BeltTier) => void;
  setActiveSorterTier: (tier: SorterTier) => void;
  setFlightOverlayMode: (mode: FlightOverlayMode) => void;
  cycleFlightOverlayMode: () => void;
  setHasCompletedOnboarding: (completed: boolean) => void;
}

const FLIGHT_OVERLAY_ORDER: readonly FlightOverlayMode[] = [
  'all',
  'selected',
  'off',
];

export const usePreferencesStore = create<PreferencesState>()(
  persist(
    (set, get) => ({
      theme: 'dark',
      resolvedTheme: 'dark',
      leftSidebarOpen: true,
      rightSidebarOpen: true,
      showGrid: true,
      simulationSpeed: 1,
      activeBeltTier: 1,
      activeSorterTier: 1,
      flightOverlayMode: 'all',
      hasCompletedOnboarding: false,

      setTheme: (theme) =>
        set({
          theme,
          resolvedTheme: resolveThemeMode(theme),
        }),

      toggleTheme: () => {
        const next: ResolvedTheme =
          get().resolvedTheme === 'dark' ? 'light' : 'dark';
        set({ theme: next, resolvedTheme: next });
      },

      syncSystemTheme: () => {
        const mode = get().theme;
        if (mode === 'system') {
          set({ resolvedTheme: resolveSystemTheme() });
        }
      },

      toggleLeftSidebar: () =>
        set((state) => ({ leftSidebarOpen: !state.leftSidebarOpen })),

      toggleRightSidebar: () =>
        set((state) => ({ rightSidebarOpen: !state.rightSidebarOpen })),

      setLeftSidebarOpen: (leftSidebarOpen) => set({ leftSidebarOpen }),

      setRightSidebarOpen: (rightSidebarOpen) => set({ rightSidebarOpen }),

      setShowGrid: (showGrid) => set({ showGrid }),

      setSimulationSpeed: (simulationSpeed) => set({ simulationSpeed }),

      setActiveBeltTier: (activeBeltTier) => set({ activeBeltTier }),

      setActiveSorterTier: (activeSorterTier) => set({ activeSorterTier }),

      setFlightOverlayMode: (flightOverlayMode) => set({ flightOverlayMode }),

      cycleFlightOverlayMode: () => {
        const cur = get().flightOverlayMode;
        const idx = FLIGHT_OVERLAY_ORDER.indexOf(cur);
        const next = FLIGHT_OVERLAY_ORDER[(idx + 1) % FLIGHT_OVERLAY_ORDER.length];
        set({ flightOverlayMode: next });
      },

      setHasCompletedOnboarding: (hasCompletedOnboarding) =>
        set({ hasCompletedOnboarding }),
    }),
    {
      name: 'dsp-studio:preferences',
      partialize: (state) => ({
        theme: state.theme,
        leftSidebarOpen: state.leftSidebarOpen,
        rightSidebarOpen: state.rightSidebarOpen,
        showGrid: state.showGrid,
        simulationSpeed: state.simulationSpeed,
        activeBeltTier: state.activeBeltTier,
        activeSorterTier: state.activeSorterTier,
        flightOverlayMode: state.flightOverlayMode,
        hasCompletedOnboarding: state.hasCompletedOnboarding,
      }),
      onRehydrateStorage: () => (state) => {
        if (state) {
          state.resolvedTheme = resolveThemeMode(state.theme);
          state.simulationSpeed = 1;
          if (
            state.activeSorterTier !== 1 &&
            state.activeSorterTier !== 2 &&
            state.activeSorterTier !== 3 &&
            state.activeSorterTier !== 4
          ) {
            state.activeSorterTier = 1;
          }
          if (
            state.flightOverlayMode !== 'all' &&
            state.flightOverlayMode !== 'selected' &&
            state.flightOverlayMode !== 'off'
          ) {
            state.flightOverlayMode = 'all';
          }
        }
      },
    },
  ),
);
