/**
 * Pure TypeScript Worker <-> Main Thread communication protocol.
 * STRICT RULE: Zero imports from React, @xyflow/react, or DOM globals.
 */

import type { BeltTier } from '@/data/belts';
import type { BuildingId } from '@/data/buildings';
import type { BuildingMaterialId, ItemId, MaterialPool } from '@/data/items';
import type { RecipeId } from '@/data/recipes';
import type { SorterTier } from '@/data/sorters';
import type { TechId } from '@/data/techTree';
import type {
  BlueprintModuleSpec,
  BoxLogisticsMode,
  DysonShellLayerConfig,
  ExchangerMode,
  LabMode,
  LogisticsMinLoadPercent,
  LogisticsSlotConfig,
  MonitorCondition,
  PlanetKind,
  ProliferatorMode,
  ProliferatorTier,
  ReceiverMode,
  SemanticTone,
  SplitterInputPriority,
  SplitterMode,
  StarDysonState,
  StarSystemId,
  TunnelRole,
} from '@/types';

export type { StarDysonState };

export type EngineNodeStatus =
  | 'RUN'
  | 'IDLE'
  | 'STARVED'
  | 'BLOCKED'
  | 'LOW_PWR'
  | 'FIRING'
  | 'SYNC'
  | 'HALT';

export interface EngineBoardDescriptor {
  id: string;
  planetKind?: PlanetKind;
  solarMultiplier?: number;
  starSystem?: StarSystemId;
}

export interface EngineNodeDescriptor {
  id: string;
  boardId: string;
  buildingId: BuildingId;
  enabled: boolean;
  stackCount: number;
  veinResource?: ItemId;
  veinPorts?: number;
  veinYieldRate?: number;
  veinReserve?: number;
  geothermalStrength?: number;
  minerOverclockRatio?: number;
  minerDirectSupply?: boolean;
  recipeId?: RecipeId;
  proliferatorMode?: ProliferatorMode;
  labMode?: LabMode;
  splitterMode?: SplitterMode;
  splitterInputPriority?: SplitterInputPriority;
  splitterFilterItem?: ItemId | null;
  monitorTargetRate?: number;
  monitorCondition?: MonitorCondition;
  storageSyncMaterials?: boolean;
  storageRecycleOverflow?: boolean;
  boxLogisticsMode?: BoxLogisticsMode;
  boxLogisticsItem?: ItemId | null;
  storageLimitRatio?: number;
  storageOutFilter?: ItemId | null;
  portOutFilters?: Record<string, ItemId | null>;
  logisticsSlots?: LogisticsSlotConfig[];
  minLoadPercent?: LogisticsMinLoadPercent;
  collectFromOrbital?: boolean;
  botCount?: number;
  droneCount?: number;
  vesselCount?: number;
  warperCount?: number;
  exchangerMode?: ExchangerMode;
  receiverMode?: ReceiverMode;
  tunnelRole?: TunnelRole;
  blueprint?: BlueprintModuleSpec;
}

export interface EngineEdgeDescriptor {
  id: string;
  boardId: string;
  source: string;
  sourceHandle?: string | null;
  target: string;
  targetHandle?: string | null;
  beltTier: BeltTier;
  sorterTier?: SorterTier;
  billedSegments?: number;
  isUnderground?: boolean;
  isVeinCoupling?: boolean;
}

export interface EngineGraphSnapshot {
  activeBoardId: string;
  boards?: EngineBoardDescriptor[];
  boardStarSystems?: Partial<Record<string, StarSystemId>>;
  nodes: EngineNodeDescriptor[];
  edges: EngineEdgeDescriptor[];
}

export interface PortBufferSnapshot {
  handleId: string;
  itemId: ItemId | null;
  amount: number;
  capacity: number;
  sprayLevel?: ProliferatorTier;
}

export interface NodeRuntimeMetrics {
  nodeId: string;
  status: EngineNodeStatus;
  bufferRatio: number;
  loadRatio: number;
  throughputPerMin: number;
  powerKw: number;
  standby?: boolean;
  sprayLevel?: ProliferatorTier;
  proliferatorCharges?: number;
  proliferatorTier?: ProliferatorTier;
  piledLayers?: 1 | 2 | 4;
  activeItemId?: ItemId | null;
  inputBuffers: PortBufferSnapshot[];
  outputBuffers: PortBufferSnapshot[];
  storageSummary?: Array<{ itemId: ItemId; amount: number }>;
  storageUsedSlots?: number;
  storageSlotLimit?: number;
  storageAutoLimitSlots?: number;
  accumulatorEnergyKj?: number;
  accumulatorCapacityKj?: number;
  botCount?: number;
  droneCount?: number;
  vesselCount?: number;
  warperCount?: number;
  warpStarved?: boolean;
  activeDrones?: number;
  activeVessels?: number;
  logisticsStorage?: Partial<Record<ItemId, number>>;
  missingResearchMatrices?: ItemId[];
  monitorAlarm?: boolean;
  veinRemaining?: number;
  veinInitial?: number;
  veinEffectiveYield?: number;
  activeTick: number;
}

export type EdgeBlockedReason = 'full' | 'mismatch';

export interface EdgeRuntimeMetrics {
  edgeId: string;
  utilization: number;
  flowRatePerMin: number;
  capacityPerMin: number;
  flowSpeed: number;
  active: boolean;
  blocked: boolean;
  blockedReason?: EdgeBlockedReason;
  expectedItemId?: ItemId | null;
  itemId: ItemId | null;
  itemTone: SemanticTone;
  stackLayers?: 1 | 2 | 4;
  sprayLevel?: ProliferatorTier;
  sorterTier?: SorterTier;
  sorterCount?: number;
  sorterCapPerMin?: number | null;
  sorterBottlenecked?: boolean;
  fillProgress?: number;
  inFlightAmount?: number;
}

export interface BoardPowerMetrics {
  boardId: string;
  powerGenKw: number;
  powerReqKw: number;
  powerSatisfaction: number;
  accumulatorStoredKj: number;
  accumulatorCapacityKj: number;
  accumulatorNetKw: number;
}

export interface BoardAlertSummary {
  lowPower: boolean;
  monitorAlarmCount: number;
  depletedVeinCount: number;
}

export interface LogisticsFlightTelemetry {
  kind: 'drone' | 'vessel' | 'bot';
  sourceNodeId: string;
  targetNodeId: string;
  boardId: string;
  sourceBoardId: string;
  targetBoardId: string;
  itemId: ItemId;
  ratePerMin: number;
}

export interface ItemRateEntry {
  prodPerMin: number;
  consPerMin: number;
}

export interface TechProgressEntry {
  em_matrix: number;
  energy_matrix: number;
  structure_matrix?: number;
  information_matrix?: number;
  gravity_matrix?: number;
  universe_matrix?: number;
}

export interface ManualCraftJob {
  id: string;
  recipeId: RecipeId;
  totalCount: number;
  completedCount: number;
  progressSec: number;
  durationSec: number;
  batchId?: string;
  isPrerequisite?: boolean;
  reservedInputs?: Partial<Record<ItemId, number>>;
  reservedOutputs?: Partial<Record<ItemId, number>>;
}

export interface GlobalTelemetryMetrics {
  nodeCount: number;
  edgeCount: number;
  totalThroughput: number;
  powerGenKw: number;
  powerReqKw: number;
  powerSatisfaction: number;
  boardsPower: Record<string, BoardPowerMetrics>;
  boardAlerts: Record<string, BoardAlertSummary>;
  dysonBySystem: Record<StarSystemId, StarDysonState>;
  dysonSolarSails: number;
  dysonStructurePoints: number;
  dysonCellSails: number;
  dysonLayers: DysonShellLayerConfig[];
  dysonLuminosityMultiplier: number;
  dysonAbsorbRatePerMin: number;
  dysonOrbitPowerKw: number;
  rayReceivedKw: number;
  rayTransmissionEfficiency: number;
  blueRatePerMin: number;
  redRatePerMin: number;
  yellowRatePerMin: number;
  purpleRatePerMin: number;
  greenRatePerMin: number;
  whiteRatePerMin: number;
  totalUniverseMatrixUploaded: number;
  logisticsFlights: LogisticsFlightTelemetry[];
  itemRates: Partial<Record<ItemId, ItemRateEntry>>;
  boardItemRates: Partial<Record<ItemId, ItemRateEntry>>;
  materials: MaterialPool;
  warehouse: Partial<Record<ItemId, number>>;
  backpackQuotas: Partial<Record<ItemId, number>>;
  backpackUsedSlots: number;
  backpackSlotLimit: number;
  buildingBagUsedSlots: number;
  buildingBagSlotLimit: number;
  maxBeltStack: 1 | 2 | 4;
  craftQueue: ManualCraftJob[];
  unlockedTechIds: TechId[];
  infiniteTechLevels: Partial<Record<TechId, number>>;
  activeTechId: TechId | null;
  researchQueue: TechId[];
  techProgress: Record<string, TechProgressEntry>;
  waveformSample: number;
  waveformGenRatio: number;
}

export interface EngineTelemetrySnapshot {
  tickCount: number;
  simTimeSec: number;
  tickRateHz: number;
  lastTickDurationMs: number;
  speed: number;
  activeBoardId: string;
  nodes: Record<string, NodeRuntimeMetrics>;
  edges: Record<string, EdgeRuntimeMetrics>;
  global: GlobalTelemetryMetrics;
}

export interface SerializedNodeState {
  inputs: Record<
    string,
    { itemId: ItemId | null; amount: number; sprayPoints?: number }
  >;
  outputs: Record<
    string,
    { itemId: ItemId | null; amount: number; sprayPoints?: number }
  >;
  storage?: Record<string, number>;
  storageSprayPoints?: Record<string, number>;
  energyKj?: number;
  botCount?: number;
  droneCount?: number;
  vesselCount?: number;
  warperCount?: number;
  proliferatorCharges?: number;
  proliferatorTier?: ProliferatorTier;
  veinRemaining?: number;
  veinExtracted?: number;
}

export interface SerializedEdgeState {
  inFlightItemId: ItemId | null;
  inFlightAmount: number;
  inFlightSprayPoints?: number;
  leadProgress: number;
}

export interface EngineStateSnapshot {
  tickCount: number;
  simTimeSec: number;
  savedAtMs: number;
  speed: number;
  materials: Partial<Record<BuildingMaterialId, number>>;
  warehouse?: Partial<Record<ItemId, number>>;
  backpackQuotas?: Partial<Record<ItemId, number>>;
  craftQueue?: ManualCraftJob[];
  unlockedTechIds: TechId[];
  infiniteTechLevels?: Partial<Record<TechId, number>>;
  totalUniverseMatrixUploaded?: number;
  activeTechId: TechId | null;
  researchQueue?: TechId[];
  techProgress: Record<string, TechProgressEntry>;
  solarSails: number;
  dysonStructurePoints?: number;
  dysonCellSails?: number;
  dysonLayers?: DysonShellLayerConfig[];
  dysonLuminosityMultiplier?: number;
  dysonBySystem?: Partial<Record<StarSystemId, Partial<StarDysonState>>>;
  nodeStates: Record<string, SerializedNodeState>;
  edgeStates?: Record<string, SerializedEdgeState>;
}

export interface TechUnlockedNotice {
  techId: TechId;
  techName: string;
  infiniteLevel?: number;
  nextTechId?: TechId | null;
  nextTechName?: string | null;
}

/**
 * Main Thread -> Worker commands (Discriminated Union)
 */
export type EngineCommand =
  | {
      type: 'INIT_SNAPSHOT';
      snapshot: EngineGraphSnapshot;
      engineState?: EngineStateSnapshot;
      speed?: number;
      nowMs?: number;
      epoch?: number;
    }
  | {
      type: 'PATCH_GRAPH';
      activeBoardId: string;
      boards?: EngineBoardDescriptor[];
      boardStarSystems?: Partial<Record<string, StarSystemId>>;
      nodes: EngineNodeDescriptor[];
      edges: EngineEdgeDescriptor[];
      epoch?: number;
      refundRemovedNodes?: boolean;
    }
  | {
      type: 'SET_SPEED';
      speed: number;
    }
  | {
      type: 'SET_ACTIVE_TECH';
      techId: TechId | null;
    }
  | {
      type: 'ENQUEUE_TECH';
      techId: TechId;
      mode?: 'append' | 'prepend';
    }
  | {
      type: 'REMOVE_TECH_FROM_QUEUE';
      techId: TechId;
    }
  | {
      type: 'REORDER_RESEARCH_QUEUE';
      techId: TechId;
      direction: 'up' | 'down' | 'top';
    }
  | {
      type: 'CLEAR_RESEARCH_QUEUE';
    }
  | {
      type: 'ADJUST_MATERIALS';
      deltas: Partial<Record<ItemId, number>>;
    }
  | {
      type: 'HAND_MINE';
      itemId: ItemId;
      amount: number;
    }
  | {
      type: 'ENQUEUE_CRAFT';
      recipeId: RecipeId;
      count: number;
    }
  | {
      type: 'CANCEL_CRAFT';
      jobId: string;
    }
  | {
      type: 'TRANSFER_STORAGE_TO_BACKPACK';
      nodeId: string;
      itemId: ItemId;
      amount: number;
    }
  | {
      type: 'TRANSFER_BACKPACK_TO_STORAGE';
      nodeId: string;
      itemId: ItemId;
      amount: number;
    }
  | {
      type: 'EXTRACT_EDGE_TO_BACKPACK';
      edgeId: string;
    }
  | {
      type: 'DISCARD_BACKPACK_ITEM';
      itemId: ItemId;
      amount: number;
    }
  | {
      type: 'SET_LOGISTICS_VEHICLES';
      nodeId: string;
      kind: 'drone' | 'vessel' | 'warper' | 'bot';
      delta: number;
    }
  | {
      type: 'SET_BACKPACK_QUOTA';
      itemId: ItemId;
      quota: number | null;
    }
  | {
      type: 'UPDATE_DYSON_CONFIG';
      layers: DysonShellLayerConfig[];
      luminosityMultiplier?: number;
      starSystem?: StarSystemId;
    }
  | {
      type: 'STEP_OFFLINE';
      elapsedMs: number;
    }
  | {
      type: 'REQUEST_SAVE_PAYLOAD';
      requestId: string;
    }
  | {
      type: 'PING';
      sentAtMs: number;
    };

/**
 * Worker -> Main Thread events (Discriminated Union)
 */
export type EngineEvent =
  | {
      type: 'WORKER_READY';
      tickRateHz: number;
      timestampMs: number;
    }
  | {
      type: 'TICK_TELEMETRY';
      telemetry: EngineTelemetrySnapshot;
      epoch?: number;
    }
  | {
      type: 'TECH_UNLOCKED';
      notice: TechUnlockedNotice;
      epoch?: number;
    }
  | {
      type: 'SAVE_PAYLOAD_READY';
      requestId: string;
      payload: EngineStateSnapshot;
      epoch?: number;
    }
  | {
      type: 'PONG';
      sentAtMs: number;
      workerNowMs: number;
    }
  | {
      type: 'ENGINE_ERROR';
      code: string;
      message: string;
      recoverable: boolean;
    };
