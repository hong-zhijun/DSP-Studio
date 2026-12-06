import { create } from 'zustand';
import {
  BACKPACK_SLOT_LIMIT,
  STARTER_MATERIALS,
  calcInventoryUsedSlots,
  isBuildingMaterial,
  type ItemId,
} from '@/data/items';
import { INITIAL_UNLOCKED_TECHS, type TechId } from '@/data/techTree';
import type {
  EdgeRuntimeMetrics,
  EngineTelemetrySnapshot,
  GlobalTelemetryMetrics,
  NodeRuntimeMetrics,
} from '@/engine/protocol';
import type { DysonShellLayerConfig, StarDysonState, StarSystemId } from '@/types';

const MAX_WAVEFORM_POINTS = 48;

export interface PowerWavePoint {
  load: number;
  gen: number;
}

export interface RuntimeState {
  workerConnected: boolean;
  activeBoardId: string | null;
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
  applyOptimisticResearchQueue: (nextQueue: TechId[]) => void;
  applyOptimisticBackpackQuota: (itemId: ItemId, quota: number | null) => void;
  applyOptimisticDysonConfig: (
    layers: DysonShellLayerConfig[],
    luminosityMultiplier?: number,
    starSystem?: StarSystemId,
  ) => void;
  applyOptimisticNodeBotCount: (nodeId: string, botCount: number) => void;
  applyOptimisticNodeWarperCount: (nodeId: string, warperCount: number) => void;
  resetRuntime: (options?: { preserveWorkerConnected?: boolean }) => void;
  setEngineError: (message: string | null) => void;
}

function createInitialWaveform(): PowerWavePoint[] {
  return Array.from({ length: MAX_WAVEFORM_POINTS }, () => ({
    load: 0,
    gen: 1,
  }));
}

function createInitialDysonLayers(): DysonShellLayerConfig[] {
  return [
    {
      layerIndex: 1,
      enabled: true,
      orbitRadiusAu: 1.0,
      inclinationDeg: 12,
      targetStructurePoints: 2000,
      structurePoints: 0,
      cellPoints: 0,
    },
    {
      layerIndex: 2,
      enabled: false,
      orbitRadiusAu: 1.35,
      inclinationDeg: -28,
      targetStructurePoints: 4000,
      structurePoints: 0,
      cellPoints: 0,
    },
    {
      layerIndex: 3,
      enabled: false,
      orbitRadiusAu: 1.75,
      inclinationDeg: 45,
      targetStructurePoints: 6000,
      structurePoints: 0,
      cellPoints: 0,
    },
    {
      layerIndex: 4,
      enabled: false,
      orbitRadiusAu: 2.2,
      inclinationDeg: -60,
      targetStructurePoints: 10000,
      structurePoints: 0,
      cellPoints: 0,
    },
  ];
}

function createInitialDysonBySystem(): Record<StarSystemId, StarDysonState> {
  return {
    home: {
      starSystem: 'home',
      solarSails: 0,
      structurePoints: 0,
      cellSails: 0,
      layers: createInitialDysonLayers(),
      luminosityMultiplier: 1,
      absorbRatePerMin: 7.5,
      orbitPowerKw: 0,
    },
    volcanic: {
      starSystem: 'volcanic',
      solarSails: 0,
      structurePoints: 0,
      cellSails: 0,
      layers: createInitialDysonLayers(),
      luminosityMultiplier: 1.35,
      absorbRatePerMin: 7.5,
      orbitPowerKw: 0,
    },
    blue_giant: {
      starSystem: 'blue_giant',
      solarSails: 0,
      structurePoints: 0,
      cellSails: 0,
      layers: createInitialDysonLayers(),
      luminosityMultiplier: 2.4,
      absorbRatePerMin: 7.5,
      orbitPowerKw: 0,
    },
  };
}

function createInitialGlobal(): GlobalTelemetryMetrics {
  return {
    nodeCount: 0,
    edgeCount: 0,
    totalThroughput: 0,
    powerGenKw: 0,
    powerReqKw: 0,
    powerSatisfaction: 1,
    boardsPower: {},
    boardAlerts: {},
    dysonBySystem: createInitialDysonBySystem(),
    dysonSolarSails: 0,
    dysonStructurePoints: 0,
    dysonCellSails: 0,
    dysonLayers: createInitialDysonLayers(),
    dysonLuminosityMultiplier: 1,
    dysonAbsorbRatePerMin: 15,
    dysonOrbitPowerKw: 0,
    rayReceivedKw: 0,
    rayTransmissionEfficiency: 0.8,
    blueRatePerMin: 0,
    redRatePerMin: 0,
    yellowRatePerMin: 0,
    purpleRatePerMin: 0,
    greenRatePerMin: 0,
    whiteRatePerMin: 0,
    totalUniverseMatrixUploaded: 0,
    logisticsFlights: [],
    itemRates: {},
    boardItemRates: {},
    materials: { ...STARTER_MATERIALS },
    warehouse: { ...STARTER_MATERIALS },
    backpackQuotas: {},
    backpackUsedSlots: calcInventoryUsedSlots(STARTER_MATERIALS),
    backpackSlotLimit: BACKPACK_SLOT_LIMIT,
    maxBeltStack: 1,
    craftQueue: [],
    unlockedTechIds: [...INITIAL_UNLOCKED_TECHS],
    infiniteTechLevels: {},
    activeTechId: 'thermal_power',
    researchQueue: ['thermal_power'],
    techProgress: {},
    waveformSample: 0,
    waveformGenRatio: 1,
  };
}

function arraysShallowEqual<T>(a: readonly T[], b: readonly T[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export const useRuntimeStore = create<RuntimeState>((set) => ({
  workerConnected: false,
  activeBoardId: null,
  tickCount: 0,
  simTimeSec: 0,
  tickRateHz: 60,
  lastTickDurationMs: 0,
  speed: 1,
  nodesById: {},
  edgesById: {},
  global: createInitialGlobal(),
  waveformHistory: createInitialWaveform(),
  lastError: null,

  setWorkerConnected: (workerConnected) => set({ workerConnected }),

  applyTelemetry: (snapshot) =>
    set((state) => {
      const point: PowerWavePoint = {
        load: snapshot.global.waveformSample,
        gen: snapshot.global.waveformGenRatio,
      };
      const boardSwitched =
        state.activeBoardId !== null &&
        state.activeBoardId !== snapshot.activeBoardId;
      const baseWave = boardSwitched
        ? createInitialWaveform()
        : state.waveformHistory;
      const nextWave =
        baseWave.length >= MAX_WAVEFORM_POINTS
          ? [...baseWave.slice(1), point]
          : [...baseWave, point];

      const stableUnlockedTechIds = arraysShallowEqual(
        state.global.unlockedTechIds,
        snapshot.global.unlockedTechIds,
      )
        ? state.global.unlockedTechIds
        : snapshot.global.unlockedTechIds;

      const stableResearchQueue = arraysShallowEqual(
        state.global.researchQueue,
        snapshot.global.researchQueue,
      )
        ? state.global.researchQueue
        : snapshot.global.researchQueue;

      const nextGlobal =
        stableUnlockedTechIds === snapshot.global.unlockedTechIds &&
        stableResearchQueue === snapshot.global.researchQueue
          ? snapshot.global
          : {
              ...snapshot.global,
              unlockedTechIds: stableUnlockedTechIds,
              researchQueue: stableResearchQueue,
            };

      return {
        activeBoardId: snapshot.activeBoardId,
        tickCount: snapshot.tickCount,
        simTimeSec: snapshot.simTimeSec,
        tickRateHz: snapshot.tickRateHz,
        lastTickDurationMs: snapshot.lastTickDurationMs,
        speed: snapshot.speed,
        nodesById: snapshot.nodes,
        edgesById: snapshot.edges,
        global: nextGlobal,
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

  applyOptimisticResearchQueue: (nextQueue) =>
    set((state) => {
      const copied = [...nextQueue];
      return {
        global: {
          ...state.global,
          researchQueue: copied,
          activeTechId: copied[0] ?? null,
        },
      };
    }),

  applyOptimisticBackpackQuota: (itemId, quota) =>
    set((state) => {
      const nextQuotas = { ...state.global.backpackQuotas };
      if (quota === null || !Number.isFinite(quota)) {
        delete nextQuotas[itemId];
      } else {
        nextQuotas[itemId] = Math.max(0, Math.floor(quota));
      }
      return {
        global: {
          ...state.global,
          backpackQuotas: nextQuotas,
        },
      };
    }),

  applyOptimisticDysonConfig: (layers, luminosityMultiplier, starSystem) =>
    set((state) => {
      const clonedLayers = layers.map((l) => ({ ...l }));
      const clampedLum =
        typeof luminosityMultiplier === 'number' &&
        Number.isFinite(luminosityMultiplier)
          ? Math.max(1, Math.min(2.4, luminosityMultiplier))
          : undefined;
      const targetSys: StarSystemId =
        starSystem ??
        (state.activeBoardId === 'planet-5'
          ? 'volcanic'
          : state.activeBoardId === 'planet-6'
            ? 'blue_giant'
            : 'home');
      const existingSys =
        state.global.dysonBySystem?.[targetSys] ??
        createInitialDysonBySystem()[targetSys];
      const nextBySystem: Record<StarSystemId, StarDysonState> = {
        ...(state.global.dysonBySystem ?? createInitialDysonBySystem()),
        [targetSys]: {
          ...existingSys,
          layers: clonedLayers,
          ...(clampedLum !== undefined
            ? { luminosityMultiplier: clampedLum }
            : {}),
        },
      };
      const isActiveSys =
        !starSystem ||
        (state.activeBoardId === 'planet-5'
          ? starSystem === 'volcanic'
          : state.activeBoardId === 'planet-6'
            ? starSystem === 'blue_giant'
            : starSystem === 'home');
      return {
        global: {
          ...state.global,
          dysonBySystem: nextBySystem,
          ...(isActiveSys
            ? {
                dysonLayers: clonedLayers,
                ...(clampedLum !== undefined
                  ? { dysonLuminosityMultiplier: clampedLum }
                  : {}),
              }
            : {}),
        },
      };
    }),

  applyOptimisticNodeBotCount: (nodeId, botCount) =>
    set((state) => {
      const existing = state.nodesById[nodeId];
      if (!existing) return state;
      return {
        nodesById: {
          ...state.nodesById,
          [nodeId]: {
            ...existing,
            botCount: Math.max(0, Math.min(10, Math.floor(botCount))),
          },
        },
      };
    }),

  applyOptimisticNodeWarperCount: (nodeId, warperCount) =>
    set((state) => {
      const existing = state.nodesById[nodeId];
      if (!existing) return state;
      return {
        nodesById: {
          ...state.nodesById,
          [nodeId]: {
            ...existing,
            warperCount: Math.max(0, Math.min(200, Math.floor(warperCount))),
          },
        },
      };
    }),

  resetRuntime: (options) =>
    set((state) => ({
      workerConnected:
        options?.preserveWorkerConnected === false ? false : state.workerConnected,
      activeBoardId: null,
      tickCount: 0,
      simTimeSec: 0,
      lastTickDurationMs: 0,
      nodesById: {},
      edgesById: {},
      global: createInitialGlobal(),
      waveformHistory: createInitialWaveform(),
      lastError: null,
    })),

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
