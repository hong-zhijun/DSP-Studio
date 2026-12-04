import { create } from 'zustand';
import {
  BUILDING_MATERIAL_IDS,
  STARTER_MATERIALS,
  type BuildingMaterialId,
} from '@/data/items';
import { INITIAL_UNLOCKED_TECHS } from '@/data/techTree';
import type {
  EdgeRuntimeMetrics,
  EngineTelemetrySnapshot,
  GlobalTelemetryMetrics,
  NodeRuntimeMetrics,
} from '@/engine/protocol';

const MAX_WAVEFORM_POINTS = 48;

export interface PowerWavePoint {
  load: number;
  gen: number;
}

export interface RuntimeState {
  workerConnected: boolean;
  tickCount: number;
  simTimeSec: number;
  tickRateHz: number;
  lastTickDurationMs: number;
  speed: number;
  nodesById: Record<string, NodeRuntimeMetrics>;
  edgesById: Record<string, EdgeRuntimeMetrics>;
  global: GlobalTelemetryMetrics;
  waveformHistory: PowerWavePoint[];
  lastError: string | null;

  setWorkerConnected: (connected: boolean) => void;
  applyTelemetry: (snapshot: EngineTelemetrySnapshot) => void;
  applyOptimisticMaterialDelta: (
    deltas: Partial<Record<BuildingMaterialId, number>>,
  ) => void;
  setEngineError: (message: string | null) => void;
}

const INITIAL_GLOBAL: GlobalTelemetryMetrics = {
  nodeCount: 0,
  edgeCount: 0,
  totalThroughput: 0,
  powerGenKw: 2000,
  powerReqKw: 0,
  powerSatisfaction: 1,
  dysonSolarSails: 0,
  dysonOrbitPowerKw: 0,
  rayReceivedKw: 0,
  blueRatePerMin: 0,
  redRatePerMin: 0,
  materials: { ...STARTER_MATERIALS },
  unlockedTechIds: [...INITIAL_UNLOCKED_TECHS],
  activeTechId: 'thermal_power',
  techProgress: {},
  waveformSample: 0,
  waveformGenRatio: 1,
};

export const useRuntimeStore = create<RuntimeState>((set) => ({
  workerConnected: false,
  tickCount: 0,
  simTimeSec: 0,
  tickRateHz: 60,
  lastTickDurationMs: 0,
  speed: 1,
  nodesById: {},
  edgesById: {},
  global: INITIAL_GLOBAL,
  waveformHistory: Array.from({ length: MAX_WAVEFORM_POINTS }, () => ({
    load: 0,
    gen: 1,
  })),
  lastError: null,

  setWorkerConnected: (workerConnected) => set({ workerConnected }),

  applyTelemetry: (snapshot) =>
    set((state) => {
      const point: PowerWavePoint = {
        load: snapshot.global.waveformSample,
        gen: snapshot.global.waveformGenRatio,
      };
      const nextWave =
        state.waveformHistory.length >= MAX_WAVEFORM_POINTS
          ? [...state.waveformHistory.slice(1), point]
          : [...state.waveformHistory, point];

      return {
        tickCount: snapshot.tickCount,
        simTimeSec: snapshot.simTimeSec,
        tickRateHz: snapshot.tickRateHz,
        lastTickDurationMs: snapshot.lastTickDurationMs,
        speed: snapshot.speed,
        nodesById: snapshot.nodes,
        edgesById: snapshot.edges,
        global: snapshot.global,
        waveformHistory: nextWave,
      };
    }),

  applyOptimisticMaterialDelta: (deltas) =>
    set((state) => {
      const nextMaterials = { ...state.global.materials };
      for (const key of BUILDING_MATERIAL_IDS) {
        const d = deltas[key];
        if (typeof d === 'number' && Number.isFinite(d)) {
          nextMaterials[key] = Math.max(0, nextMaterials[key] + d);
        }
      }
      return {
        global: {
          ...state.global,
          materials: nextMaterials,
        },
      };
    }),

  setEngineError: (lastError) => set({ lastError }),
}));

/**
 * Fine-grained node runtime subscription by nodeId.
 * Guarantees changing another node's metrics will NOT re-render this node.
 */
export function useNodeRuntime(nodeId: string): NodeRuntimeMetrics | undefined {
  return useRuntimeStore((state) => state.nodesById[nodeId]);
}

/**
 * Fine-grained edge runtime subscription by edgeId.
 */
export function useEdgeRuntime(edgeId: string): EdgeRuntimeMetrics | undefined {
  return useRuntimeStore((state) => state.edgesById[edgeId]);
}
