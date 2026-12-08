import { create } from 'zustand';
import { canvasRenderBridge } from '@/canvas/CanvasLodContext';
import {
  BACKPACK_SLOT_LIMIT,
  BUILDING_BAG_SLOT_LIMIT,
  STARTER_BUILDINGS,
  STARTER_MATERIALS,
  calcBuildingBagUsedSlots,
  calcMaterialBackpackUsedSlots,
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
  flushPendingTelemetry: () => void;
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
    warehouse: { ...STARTER_MATERIALS, ...STARTER_BUILDINGS },
    backpackQuotas: {},
    backpackUsedSlots: calcMaterialBackpackUsedSlots(STARTER_MATERIALS),
    backpackSlotLimit: BACKPACK_SLOT_LIMIT,
    buildingBagUsedSlots: calcBuildingBagUsedSlots(STARTER_BUILDINGS),
    buildingBagSlotLimit: BUILDING_BAG_SLOT_LIMIT,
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

function arePortBuffersEqual(
  a: NodeRuntimeMetrics['inputBuffers'],
  b: NodeRuntimeMetrics['inputBuffers'],
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const pa = a[i];
    const pb = b[i];
    if (
      pa.handleId !== pb.handleId ||
      pa.itemId !== pb.itemId ||
      pa.amount !== pb.amount ||
      pa.capacity !== pb.capacity ||
      pa.sprayLevel !== pb.sprayLevel
    ) {
      return false;
    }
  }
  return true;
}

function areStorageSummariesEqual(
  a: NodeRuntimeMetrics['storageSummary'],
  b: NodeRuntimeMetrics['storageSummary'],
): boolean {
  if (a === b) return true;
  if (!a || !b) return !a && !b;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].itemId !== b[i].itemId || a[i].amount !== b[i].amount) {
      return false;
    }
  }
  return true;
}

function areRecordNumbersEqual(
  a: Partial<Record<ItemId, number>> | undefined,
  b: Partial<Record<ItemId, number>> | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return !a && !b;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i++) {
    const k = keysA[i] as ItemId;
    if (a[k] !== b[k]) return false;
  }
  return true;
}

function areNodeMetricsVisuallyEqual(
  prev: NodeRuntimeMetrics,
  next: NodeRuntimeMetrics,
): boolean {
  return (
    prev.status === next.status &&
    prev.bufferRatio === next.bufferRatio &&
    prev.loadRatio === next.loadRatio &&
    prev.throughputPerMin === next.throughputPerMin &&
    prev.powerKw === next.powerKw &&
    prev.standby === next.standby &&
    prev.sprayLevel === next.sprayLevel &&
    prev.proliferatorCharges === next.proliferatorCharges &&
    prev.proliferatorTier === next.proliferatorTier &&
    prev.piledLayers === next.piledLayers &&
    prev.monitorAlarm === next.monitorAlarm &&
    prev.veinRemaining === next.veinRemaining &&
    prev.veinInitial === next.veinInitial &&
    prev.veinEffectiveYield === next.veinEffectiveYield &&
    prev.activeItemId === next.activeItemId &&
    prev.storageUsedSlots === next.storageUsedSlots &&
    prev.storageSlotLimit === next.storageSlotLimit &&
    prev.storageAutoLimitSlots === next.storageAutoLimitSlots &&
    prev.accumulatorEnergyKj === next.accumulatorEnergyKj &&
    prev.accumulatorCapacityKj === next.accumulatorCapacityKj &&
    prev.botCount === next.botCount &&
    prev.droneCount === next.droneCount &&
    prev.vesselCount === next.vesselCount &&
    prev.warperCount === next.warperCount &&
    prev.warpStarved === next.warpStarved &&
    prev.activeDrones === next.activeDrones &&
    prev.activeVessels === next.activeVessels &&
    arePortBuffersEqual(prev.inputBuffers, next.inputBuffers) &&
    arePortBuffersEqual(prev.outputBuffers, next.outputBuffers) &&
    areStorageSummariesEqual(prev.storageSummary, next.storageSummary) &&
    areRecordNumbersEqual(prev.logisticsStorage, next.logisticsStorage) &&
    arraysShallowEqual(
      prev.missingResearchMatrices ?? [],
      next.missingResearchMatrices ?? [],
    )
  );
}

function areEdgeMetricsEqual(
  prev: EdgeRuntimeMetrics,
  next: EdgeRuntimeMetrics,
): boolean {
  return (
    prev.utilization === next.utilization &&
    prev.flowRatePerMin === next.flowRatePerMin &&
    prev.capacityPerMin === next.capacityPerMin &&
    prev.flowSpeed === next.flowSpeed &&
    prev.active === next.active &&
    prev.blocked === next.blocked &&
    prev.blockedReason === next.blockedReason &&
    prev.expectedItemId === next.expectedItemId &&
    prev.itemId === next.itemId &&
    prev.itemTone === next.itemTone &&
    prev.stackLayers === next.stackLayers &&
    prev.sprayLevel === next.sprayLevel &&
    prev.sorterTier === next.sorterTier &&
    prev.sorterCount === next.sorterCount &&
    prev.sorterCapPerMin === next.sorterCapPerMin &&
    prev.sorterBottlenecked === next.sorterBottlenecked &&
    prev.fillProgress === next.fillProgress &&
    prev.inFlightAmount === next.inFlightAmount
  );
}

function stabilizeNodesById(
  prevMap: Record<string, NodeRuntimeMetrics>,
  nextMap: Record<string, NodeRuntimeMetrics>,
): Record<string, NodeRuntimeMetrics> {
  const nextKeys = Object.keys(nextMap);
  const prevKeys = Object.keys(prevMap);
  let anyChanged = nextKeys.length !== prevKeys.length;
  const stabilized: Record<string, NodeRuntimeMetrics> = {};

  for (let i = 0; i < nextKeys.length; i++) {
    const id = nextKeys[i];
    const nextVal = nextMap[id];
    const prevVal = prevMap[id];
    if (prevVal && areNodeMetricsVisuallyEqual(prevVal, nextVal)) {
      stabilized[id] = prevVal;
    } else {
      stabilized[id] = nextVal;
      anyChanged = true;
    }
  }

  return anyChanged ? stabilized : prevMap;
}

function stabilizeEdgesById(
  prevMap: Record<string, EdgeRuntimeMetrics>,
  nextMap: Record<string, EdgeRuntimeMetrics>,
): Record<string, EdgeRuntimeMetrics> {
  const nextKeys = Object.keys(nextMap);
  const prevKeys = Object.keys(prevMap);
  let anyChanged = nextKeys.length !== prevKeys.length;
  const stabilized: Record<string, EdgeRuntimeMetrics> = {};

  for (let i = 0; i < nextKeys.length; i++) {
    const id = nextKeys[i];
    const nextVal = nextMap[id];
    const prevVal = prevMap[id];
    if (prevVal && areEdgeMetricsEqual(prevVal, nextVal)) {
      stabilized[id] = prevVal;
    } else {
      stabilized[id] = nextVal;
      anyChanged = true;
    }
  }

  return anyChanged ? stabilized : prevMap;
}

let pendingInteractionTelemetry: EngineTelemetrySnapshot | null = null;
let lastInteractionTelemetryFlushMs = 0;

function commitTelemetryToState(
  state: RuntimeState,
  snapshot: EngineTelemetrySnapshot,
): Partial<RuntimeState> {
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
    nodesById: stabilizeNodesById(state.nodesById, snapshot.nodes),
    edgesById: stabilizeEdgesById(state.edgesById, snapshot.edges),
    global: nextGlobal,
    waveformHistory: nextWave,
  };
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

  applyTelemetry: (snapshot) => {
    // Coalesce 20Hz worker snapshots while user is actively panning/zooming/dragging so React never steals frame budget from 60Hz input
    if (canvasRenderBridge.interacting) {
      const now =
        typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (now - lastInteractionTelemetryFlushMs < 360) {
        pendingInteractionTelemetry = snapshot;
        return;
      }
      lastInteractionTelemetryFlushMs = now;
    }
    pendingInteractionTelemetry = null;
    set((state) => commitTelemetryToState(state, snapshot));
  },

  flushPendingTelemetry: () => {
    const pending = pendingInteractionTelemetry;
    if (!pending) return;
    pendingInteractionTelemetry = null;
    set((state) => commitTelemetryToState(state, pending));
  },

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
          backpackUsedSlots: calcMaterialBackpackUsedSlots(nextWarehouse),
          buildingBagUsedSlots: calcBuildingBagUsedSlots(nextWarehouse),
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
          backpackUsedSlots: calcMaterialBackpackUsedSlots(nextWarehouse),
          buildingBagUsedSlots: calcBuildingBagUsedSlots(nextWarehouse),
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

  resetRuntime: (options) => {
    pendingInteractionTelemetry = null;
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
    }));
  },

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
