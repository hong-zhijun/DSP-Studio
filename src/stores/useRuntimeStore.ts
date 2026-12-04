import { create } from 'zustand';
import {
  BACKPACK_SLOT_LIMIT,
  STARTER_MATERIALS,
  calcInventoryUsedSlots,
  isBuildingMaterial,
  type ItemId,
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
    deltas: Partial<Record<ItemId, number>>,
  ) => void;
  applyOptimisticWarehouseDelta: (
    deltas: Partial<Record<ItemId, number>>,
  ) => void;
  setEngineError: (message: string | null) => void;
}

const INITIAL_GLOBAL: GlobalTelemetryMetrics = {
  nodeCount: 0,
  edgeCount: 0,
  totalThroughput: 0,
  powerGenKw: 0,
  powerReqKw: 0,
  powerSatisfaction: 1,
  boardsPower: {},
  dysonSolarSails: 0,
  dysonStructurePoints: 0,
  dysonCellSails: 0,
  dysonOrbitPowerKw: 0,
  rayReceivedKw: 0,
  blueRatePerMin: 0,
  redRatePerMin: 0,
  yellowRatePerMin: 0,
  purpleRatePerMin: 0,
  greenRatePerMin: 0,
  whiteRatePerMin: 0,
  logisticsFlights: [],
  itemRates: {},
  boardItemRates: {},
  materials: { ...STARTER_MATERIALS },
  warehouse: { ...STARTER_MATERIALS },
  backpackUsedSlots: calcInventoryUsedSlots(STARTER_MATERIALS),
  backpackSlotLimit: BACKPACK_SLOT_LIMIT,
  craftQueue: [],
  unlockedTechIds: [...INITIAL_UNLOCKED_TECHS],
  activeTechId: 'thermal_power',
  researchQueue: ['thermal_power'],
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
      const nextWarehouse = { ...state.global.warehouse };
      for (const [rawId, d] of Object.entries(deltas)) {
        const itemId = rawId as ItemId;
        if (typeof d === 'number' && Number.isFinite(d)) {
          const nextVal = Math.max(0, (nextWarehouse[itemId] ?? 0) + d);
          nextWarehouse[itemId] = nextVal;
          if (isBuildingMaterial(itemId)) {
            nextMaterials[itemId] = Math.max(0, (nextMaterials[itemId] ?? 0) + d);
          }
        }
      }
      return {
        global: {
          ...state.global,
          materials: nextMaterials,
          warehouse: nextWarehouse,
          backpackUsedSlots: calcInventoryUsedSlots(nextWarehouse),
        },
      };
    }),

  applyOptimisticWarehouseDelta: (deltas) =>
    set((state) => {
      const nextMaterials = { ...state.global.materials };
      const nextWarehouse = { ...state.global.warehouse };
      for (const [rawId, d] of Object.entries(deltas)) {
        const itemId = rawId as ItemId;
        if (typeof d === 'number' && Number.isFinite(d)) {
          const nextVal = Math.max(0, (nextWarehouse[itemId] ?? 0) + d);
          nextWarehouse[itemId] = nextVal;
          if (isBuildingMaterial(itemId)) {
            nextMaterials[itemId] = Math.max(0, (nextMaterials[itemId] ?? 0) + d);
          }
        }
      }
      return {
        global: {
          ...state.global,
          materials: nextMaterials,
          warehouse: nextWarehouse,
          backpackUsedSlots: calcInventoryUsedSlots(nextWarehouse),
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
