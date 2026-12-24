/**
 * Pure TypeScript Fixed-Timestep Industrial Simulation Engine (V2).
 * STRICT RULE: Zero imports from React, @xyflow/react, window, or document.
 */

import { BELT_SPECS } from '@/data/belts';
import { BUILDINGS_BY_ID } from '@/data/buildings';
import {
  BUILDING_MATERIAL_IDS,
  ITEMS_BY_ID,
  ITEMS_LIST,
  PROLIFERATOR_SPECS,
  SOLID_ORE_IDS,
  STARTER_BUILDINGS,
  STARTER_MATERIALS,
  calcBuildingBagUsedSlots,
  calcInventoryUsedSlots,
  calcMaterialBackpackUsedSlots,
  calcPartitionedSlotHeadroom,
  calcSlotHeadroom,
  getItemStackSize,
  getProliferatorTierForItem,
  getStorageSlotsPerStack,
  isFluidItem,
  isMinableSolidVein,
  isPumpableFluidVein,
  isThermalFuel,
  sprayPointsToTier,
  tierToSprayPoints,
  type ItemId,
  type MaterialPool,
  type ProliferatorTier,
} from '@/data/items';
import {
  RECIPES_BY_ID,
  getFacilityForBuilding,
  getHandCraftDurationSec,
  planRecursiveHandCraft,
  type RecipeId,
} from '@/data/recipes';
import {
  doesBuildingPortRequireSorter,
  getEffectivePortSorterRatePerMin,
  type SorterTier,
} from '@/data/sorters';
import {
  INITIAL_UNLOCKED_TECHS,
  RESEARCH_BASE_RATE_PER_MIN,
  TECH_BY_ID,
  buildEnqueuedResearchQueue,
  canResearchTech,
  getBackpackSlotLimit,
  getBuildingBagSlotLimit,
  getEffectiveMiningMultiplier,
  getInfiniteTechLevel,
  getLogisticsBonusMultiplier,
  getLogisticsCarrierMultiplier,
  getMaxBeltStack,
  getRayTransmissionEfficiency,
  getRequiredTechMatrices,
  getResearchSpeedMultiplier,
  getTechCostForLevel,
  getUnlockedPlanetSlots,
  getUnlockedRecipes,
  getVeinConsumptionRatio,
  isReceiverPhotonUnlocked,
  normalizeResearchQueue,
  removeTechAndDependentsFromQueue,
  reorderResearchQueue as reorderTechQueue,
  type TechId,
} from '@/data/techTree';
import type {
  DysonShellLayerConfig,
  LogisticsSlotConfig,
  StarDysonState,
  StarSystemId,
} from '@/types';
import type {
  BoardAlertSummary,
  BoardPowerMetrics,
  EdgeBlockedReason,
  EdgeRuntimeMetrics,
  EngineBoardDescriptor,
  EngineEdgeDescriptor,
  EngineGraphSnapshot,
  EngineNodeDescriptor,
  EngineNodeStatus,
  EngineStateSnapshot,
  EngineTelemetrySnapshot,
  ItemRateEntry,
  LogisticsFlightTelemetry,
  ManualCraftJob,
  NodeRuntimeMetrics,
  PortBufferSnapshot,
  SerializedEdgeState,
  SerializedNodeState,
  TechProgressEntry,
  TechUnlockedNotice,
} from './protocol';

export interface EngineLoopOptions {
  tickRateHz?: number;
  maxSubStepsPerFrame?: number;
  maxOfflineSteps?: number;
}

export interface OfflineSettlementResult {
  ticksSimulated: number;
  simulatedSeconds: number;
  clamped: boolean;
}

interface SlotBuffer {
  itemId: ItemId | null;
  amount: number;
  capacity: number;
  sprayPoints: number;
}

interface InternalSimNode extends EngineNodeDescriptor {
  parentBlueprintId?: string;
}

interface NodeSimState {
  recipeKey: string;
  inputs: Record<string, SlotBuffer>;
  outputs: Record<string, SlotBuffer>;
  storage: Partial<Record<ItemId, number>>;
  storageSprayPoints: Partial<Record<ItemId, number>>;
  status: EngineNodeStatus;
  powerKw: number;
  loadRatio: number;
  standby: boolean;
  activeSprayTier: ProliferatorTier;
  proliferatorCharges: number;
  proliferatorTier: ProliferatorTier;
  piledLayers: 1 | 2 | 4;
  smoothedOutputPerMin: number;
  activeItemId: ItemId | null;
  splitterToggle: number;
  energyKj: number;
  botCount: number;
  droneCount: number;
  vesselCount: number;
  warperCount: number;
  warpStarved: boolean;
  warpTripCredit: number;
  logisticsLoadRatio: number;
  activeDrones: number;
  activeVessels: number;
  missingMatrices: ItemId[];
  monitorAlarm: boolean;
  boxBotMovedTick: number;
  veinRemaining?: number;
  veinInitial?: number;
  veinExtracted?: number;
}

interface EdgeSimState {
  smoothedFlowPerMin: number;
  lastItemId: ItemId | null;
  blocked: boolean;
  blockedReason?: EdgeBlockedReason;
  expectedItemId?: ItemId | null;
  active: boolean;
  stackLayers: 1 | 2 | 4;
  sprayLevel: ProliferatorTier;
  inFlightItemId: ItemId | null;
  inFlightAmount: number;
  inFlightSprayPoints: number;
  leadProgress: number;
  sorterTier: SorterTier;
  sorterCount: number;
  sorterCapPerMin: number | null;
  sorterBottlenecked: boolean;
}

interface SmoothedRatePair {
  prod: number;
  cons: number;
}

const DYSON_SAIL_POWER_KW = 36;
const DYSON_STRUCTURE_POWER_KW = 96;
const DYSON_STRUCTURE_PER_ROCKET = 10;
const DYSON_SAILS_PER_STRUCTURE = 20;
const DYSON_ABSORB_BASE_PER_MIN = 7.5;
const DYSON_ABSORB_PER_STRUCTURE_PER_MIN = 0.075;
const DYSON_SAIL_HALF_LIFE_SEC = 7200;
const RAY_RECEIVER_MAX_OUT_KW = 15000;
const RAY_RECEIVER_PHOTON_DRAW_KW = 60_000;
const RAY_RECEIVER_PHOTON_RATE_PER_MIN = 3.0;
const RAY_RECEIVER_LENS_BURN_PER_MIN = 0.05;
const LANDING_POD_POWER_KW = 2000;
const GEOTHERMAL_BASE_POWER_KW = 4800;
const THERMAL_PLANT_POWER_KW = 2160;
const MINI_FUSION_POWER_KW = 15000;
const MINI_FUSION_BURN_PER_MIN = 1.0;
const ARTIFICIAL_STAR_POWER_KW = 72_000;
const ARTIFICIAL_STAR_BURN_PER_MIN = 0.5;
const ACCUMULATOR_CAPACITY_KJ = 90_000;
const ACCUMULATOR_MAX_POWER_KW = 1500;
const ENERGY_EXCHANGER_POWER_KW = 45_000;
const EJECTOR_MAX_PER_MIN = 10;
const SILO_MAX_PER_MIN = 2.5;
export { RESEARCH_BASE_RATE_PER_MIN };
const RESEARCH_RATE_PER_LAYER_PER_SEC = RESEARCH_BASE_RATE_PER_MIN / 60; // 4 total matrices/min per layer
const MINER_BASE_RATE_PER_MIN = 90; // 6 veins × 15/min (0.5x CAD pacing)
const MINER_MK2_BASE_RATE_PER_MIN = 180;
const MINER_MK2_DIRECT_POOL_CAP = 500;
const WATER_PUMP_BASE_RATE_PER_MIN = 25;
const OIL_EXTRACTOR_DEFAULT_RATE_PER_MIN = 75;
const ORBITAL_COLLECTOR_H2_PER_MIN = 120;
const ORBITAL_COLLECTOR_D2_PER_MIN = 20;
const ORBITAL_ICE_FIRE_ICE_PER_MIN = 120;
const ORBITAL_ICE_H2_PER_MIN = 60;
const ORBITAL_COLLECTOR_POOL_CAP = 5000;
const FRACTIONATOR_MAX_H2_PER_MIN = 900;
const DEFAULT_SOLID_VEIN_RESERVE = 1_200_000;
const OIL_HALF_LIFE_EXTRACTED = 80_000;
const OIL_MIN_YIELD_PER_MIN = 6;
const PLS_SLOT_LIMIT = 3;
const ILS_SLOT_LIMIT = 5;
const PLS_SLOT_MAX_QUOTA = 5000;
const ILS_SLOT_MAX_QUOTA = 10000;
const MAX_STORAGE_BOTS = 10;
const BOT_DELIVERY_RATE_PER_MIN = 30;
const STORAGE_BOT_STANDBY_KW = 30;
const STORAGE_BOT_ACTIVE_KW = 90;
const MAX_STATION_DRONES = 50;
const MAX_STATION_VESSELS = 10;
const MAX_STATION_WARPERS = 200;
const WARPER_AUTO_FILL_CAP = 50;
const WARPER_COST_PER_TRIP = 2;
const BASE_DRONE_BATCH_SIZE = 25;
const BASE_VESSEL_BATCH_SIZE = 200;
const DRONE_RATE_PER_MIN = 12;
const VESSEL_RATE_PER_MIN = 90;
const PLS_STANDBY_KW = 500;
const PLS_MAX_KW = 4000;
const ILS_STANDBY_KW = 1000;
const ILS_MAX_KW = 10000;
const STANDBY_POWER_RATIO = 0.05;

export const STAR_SYSTEM_IDS: readonly StarSystemId[] = [
  'home',
  'volcanic',
  'blue_giant',
];

export const STAR_SYSTEM_BASE_LUMINOSITY: Record<StarSystemId, number> = {
  home: 1.0,
  volcanic: 1.35,
  blue_giant: 2.4,
};

const DEFAULT_BOARD_SOLAR_MULTIPLIER: Record<string, number> = {
  'board-mediterranean': 1.0,
  'board-desert': 1.3,
  'board-cryo': 0.85,
  'board-gas-giant': 0.6,
  'planet-5': 1.45,
  'planet-6': 1.8,
  'planet-7': 0.55,
};

export function createDefaultStarDysonState(
  starSystem: StarSystemId,
  overrides?: Partial<StarDysonState>,
): StarDysonState {
  const layers = normalizeDysonLayers(
    overrides?.layers,
    overrides?.structurePoints ?? 0,
    overrides?.cellSails ?? 0,
  );
  const structurePoints = layers.reduce((s, l) => s + l.structurePoints, 0);
  const cellSails = layers.reduce((s, l) => s + l.cellPoints, 0);
  const solarSails =
    typeof overrides?.solarSails === 'number' && Number.isFinite(overrides.solarSails)
      ? Math.max(0, overrides.solarSails)
      : 0;
  const baseLum = STAR_SYSTEM_BASE_LUMINOSITY[starSystem];
  const rawLum = overrides?.luminosityMultiplier;
  const luminosityMultiplier =
    typeof rawLum === 'number' && Number.isFinite(rawLum)
      ? Math.max(1.0, Math.min(2.4, rawLum))
      : baseLum;
  const absorbRatePerMin =
    DYSON_ABSORB_BASE_PER_MIN +
    DYSON_ABSORB_PER_STRUCTURE_PER_MIN * structurePoints;
  const orbitPowerKw =
    (solarSails * DYSON_SAIL_POWER_KW +
      structurePoints * DYSON_STRUCTURE_POWER_KW +
      cellSails * DYSON_SAIL_POWER_KW) *
    luminosityMultiplier;
  return {
    starSystem,
    solarSails,
    structurePoints,
    cellSails,
    layers,
    luminosityMultiplier,
    absorbRatePerMin,
    orbitPowerKw,
  };
}

export function createDefaultDysonBySystem(): Record<StarSystemId, StarDysonState> {
  return {
    home: createDefaultStarDysonState('home'),
    volcanic: createDefaultStarDysonState('volcanic'),
    blue_giant: createDefaultStarDysonState('blue_giant'),
  };
}

export function createDefaultDysonLayers(
  initialStructurePoints = 0,
  initialCellPoints = 0,
): DysonShellLayerConfig[] {
  return [
    {
      layerIndex: 1,
      enabled: true,
      orbitRadiusAu: 1.0,
      inclinationDeg: 12,
      targetStructurePoints: 2000,
      structurePoints: Math.max(0, initialStructurePoints),
      cellPoints: Math.max(0, initialCellPoints),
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

export function normalizeDysonLayers(
  rawLayers: readonly Partial<DysonShellLayerConfig>[] | undefined,
  fallbackStructure = 0,
  fallbackCells = 0,
): DysonShellLayerConfig[] {
  const defaults = createDefaultDysonLayers(fallbackStructure, fallbackCells);
  if (!Array.isArray(rawLayers) || rawLayers.length === 0) {
    return defaults;
  }
  const byIdx = new Map<number, Partial<DysonShellLayerConfig>>();
  for (const l of rawLayers) {
    if (l && typeof l === 'object' && typeof l.layerIndex === 'number') {
      byIdx.set(l.layerIndex, l);
    }
  }
  const normalized: DysonShellLayerConfig[] = defaults.map((def) => {
    const raw = byIdx.get(def.layerIndex);
    if (!raw) {
      return { ...def, structurePoints: 0, cellPoints: 0 };
    }
    const radius = Number(raw.orbitRadiusAu);
    const inc = Number(raw.inclinationDeg);
    const target = Number(raw.targetStructurePoints);
    const struct = Number(raw.structurePoints);
    const cells = Number(raw.cellPoints);
    return {
      layerIndex: def.layerIndex,
      enabled: typeof raw.enabled === 'boolean' ? raw.enabled : def.enabled,
      orbitRadiusAu: Number.isFinite(radius)
        ? Math.max(0.5, Math.min(2.4, radius))
        : def.orbitRadiusAu,
      inclinationDeg: Number.isFinite(inc)
        ? Math.max(-75, Math.min(75, inc))
        : def.inclinationDeg,
      targetStructurePoints: Number.isFinite(target)
        ? Math.max(100, Math.min(1_000_000, Math.round(target)))
        : def.targetStructurePoints,
      structurePoints: Number.isFinite(struct) ? Math.max(0, struct) : 0,
      cellPoints: Number.isFinite(cells) ? Math.max(0, cells) : 0,
    };
  });
  if (!normalized.some((l) => l.enabled)) {
    normalized[0].enabled = true;
  }
  return normalized;
}

const MATRIX_RESEARCH_CHANNELS = [
  { handleId: 'in-0', itemId: 'em_matrix' as const },
  { handleId: 'in-1', itemId: 'energy_matrix' as const },
  { handleId: 'in-2', itemId: 'structure_matrix' as const },
  { handleId: 'in-3', itemId: 'information_matrix' as const },
  { handleId: 'in-4', itemId: 'gravity_matrix' as const },
  { handleId: 'in-5', itemId: 'universe_matrix' as const },
] as const;

const MATRIX_ITEM_TO_SLOT_KEY: Partial<Record<ItemId, string>> = {
  em_matrix: 'in-0',
  energy_matrix: 'in-1',
  structure_matrix: 'in-2',
  information_matrix: 'in-3',
  gravity_matrix: 'in-4',
  universe_matrix: 'in-5',
};

function isResearchModeLab(node: InternalSimNode): boolean {
  return (
    (node.buildingId === 'matrix_lab' || node.buildingId === 'matrix_lab_mk2') &&
    node.labMode === 'research'
  );
}

function getResearchMatrixSlot(
  state: NodeSimState,
  itemId: ItemId,
): SlotBuffer | undefined {
  const slotKey = MATRIX_ITEM_TO_SLOT_KEY[itemId];
  return slotKey ? state.inputs[slotKey] : undefined;
}

function cloneStarterWarehouse(): Partial<Record<ItemId, number>> {
  const out: Partial<Record<ItemId, number>> = {};
  for (const key of BUILDING_MATERIAL_IDS) {
    out[key] = STARTER_MATERIALS[key] ?? 0;
  }
  for (const [rawId, qty] of Object.entries(STARTER_BUILDINGS)) {
    if (typeof qty === 'number' && qty > 0) {
      out[rawId as ItemId] = qty;
    }
  }
  return out;
}

function makeSlot(
  itemId: ItemId | null,
  capacity: number,
  amount = 0,
  sprayPoints = 0,
): SlotBuffer {
  const safeAmt = Math.max(0, amount);
  return {
    itemId,
    amount: safeAmt,
    capacity,
    sprayPoints: safeAmt > 1e-6 ? Math.max(0, sprayPoints) : 0,
  };
}

function getSlotAvgSprayPoints(slot: SlotBuffer | undefined): number {
  if (!slot || slot.amount <= 1e-6) return 0;
  return Math.max(0, (slot.sprayPoints || 0) / slot.amount);
}

function getSlotSprayTier(slot: SlotBuffer | undefined): ProliferatorTier {
  return sprayPointsToTier(getSlotAvgSprayPoints(slot));
}

function addToSlot(
  slot: SlotBuffer,
  itemId: ItemId,
  amount: number,
  avgSprayPoints = 0,
): number {
  if (amount <= 0) return 0;
  const headroom = Math.max(0, slot.capacity - slot.amount);
  const actual = Math.min(amount, headroom);
  if (actual <= 0) return 0;
  slot.itemId = itemId;
  slot.amount += actual;
  slot.sprayPoints = Math.max(
    0,
    (slot.sprayPoints || 0) + actual * Math.max(0, avgSprayPoints),
  );
  return actual;
}

function takeFromSlot(
  slot: SlotBuffer,
  amount: number,
  clearItemWhenEmpty = false,
): { taken: number; avgSprayPoints: number } {
  if (amount <= 0 || slot.amount <= 1e-6) {
    return { taken: 0, avgSprayPoints: 0 };
  }
  const avg = getSlotAvgSprayPoints(slot);
  const taken = Math.min(slot.amount, amount);
  slot.amount = Math.max(0, slot.amount - taken);
  slot.sprayPoints = Math.max(0, (slot.sprayPoints || 0) - taken * avg);
  if (slot.amount <= 1e-5) {
    slot.amount = 0;
    slot.sprayPoints = 0;
    if (clearItemWhenEmpty) {
      slot.itemId = null;
    }
  }
  return { taken, avgSprayPoints: avg };
}

function carrySlotBuffer(
  prevSlot: SlotBuffer | undefined,
  expectedItemId: ItemId | null,
  capacity: number,
): SlotBuffer {
  if (!prevSlot) return makeSlot(expectedItemId, capacity, 0, 0);
  if (expectedItemId && prevSlot.itemId !== expectedItemId) {
    return makeSlot(expectedItemId, capacity, 0, 0);
  }
  const avg = getSlotAvgSprayPoints(prevSlot);
  const carried = Math.min(prevSlot.amount, capacity);
  return makeSlot(
    expectedItemId ?? prevSlot.itemId,
    capacity,
    carried,
    carried * avg,
  );
}

function getStorageAvgSprayPoints(state: NodeSimState, itemId: ItemId): number {
  const amt = state.storage[itemId] ?? 0;
  if (amt <= 1e-6) return 0;
  return Math.max(0, (state.storageSprayPoints[itemId] ?? 0) / amt);
}

function addToStorage(
  state: NodeSimState,
  itemId: ItemId,
  amount: number,
  avgSprayPoints = 0,
): void {
  if (amount <= 0) return;
  state.storage[itemId] = (state.storage[itemId] ?? 0) + amount;
  if (avgSprayPoints > 1e-6) {
    state.storageSprayPoints[itemId] =
      (state.storageSprayPoints[itemId] ?? 0) + amount * avgSprayPoints;
  }
}

function takeFromStorage(
  state: NodeSimState,
  itemId: ItemId,
  amount: number,
): { taken: number; avgSprayPoints: number } {
  const avail = state.storage[itemId] ?? 0;
  if (amount <= 0 || avail <= 1e-6) {
    return { taken: 0, avgSprayPoints: 0 };
  }
  const avg = getStorageAvgSprayPoints(state, itemId);
  const taken = Math.min(avail, amount);
  const left = avail - taken;
  if (left <= 1e-5) {
    delete state.storage[itemId];
    delete state.storageSprayPoints[itemId];
  } else {
    state.storage[itemId] = left;
    const leftPoints = Math.max(0, (state.storageSprayPoints[itemId] ?? 0) - taken * avg);
    if (leftPoints <= 1e-5) {
      delete state.storageSprayPoints[itemId];
    } else {
      state.storageSprayPoints[itemId] = leftPoints;
    }
  }
  return { taken, avgSprayPoints: avg };
}

function clampInt(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, Math.floor(val)));
}

function sanitizeNonNegFinite(val: unknown): number {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function sanitizeStackCount(raw: unknown): number {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
}

function computeRecipeKey(node: InternalSimNode): string {
  return `${node.buildingId}|${node.recipeId ?? ''}|${node.labMode ?? ''}|${node.veinResource ?? ''}|${node.tunnelRole ?? ''}|${node.exchangerMode ?? ''}|${node.receiverMode ?? 'power'}|${node.stackCount}`;
}

function getEffectiveLogisticsSlots(node: InternalSimNode): LogisticsSlotConfig[] {
  const isIls = node.buildingId === 'interstellar_logistics_station';
  const maxSlots = isIls ? ILS_SLOT_LIMIT : PLS_SLOT_LIMIT;
  const maxCap = isIls ? ILS_SLOT_MAX_QUOTA : PLS_SLOT_MAX_QUOTA;
  const raw = Array.isArray(node.logisticsSlots) ? node.logisticsSlots : [];
  const out: LogisticsSlotConfig[] = [];
  const seenItems = new Set<ItemId>();
  for (let i = 0; i < Math.min(raw.length, maxSlots); i++) {
    const s = raw[i];
    if (!s || !s.itemId || !ITEMS_BY_ID[s.itemId]) continue;
    if (seenItems.has(s.itemId)) continue;
    seenItems.add(s.itemId);
    const parsedQuota =
      s.maxQuota === undefined || s.maxQuota === null ? NaN : Number(s.maxQuota);
    const maxQuota = Number.isFinite(parsedQuota)
      ? Math.max(0, Math.min(maxCap, parsedQuota))
      : maxCap;
    out.push({
      itemId: s.itemId,
      localMode: s.localMode ?? 'storage',
      remoteMode: isIls ? (s.remoteMode ?? 'storage') : undefined,
      maxQuota,
    });
  }
  return out;
}

function buildInitialNodeState(
  node: InternalSimNode,
  prev?: NodeSimState,
): NodeSimState {
  const key = computeRecipeKey(node);
  const stack = Math.max(1, node.stackCount);

  if (prev && prev.recipeKey === key) {
    if (
      (node.buildingId !== 'matrix_lab' && node.buildingId !== 'matrix_lab_mk2') ||
      node.labMode !== 'research' ||
      !node.enabled
    ) {
      prev.missingMatrices = [];
    }
    return prev;
  }

  const inputs: Record<string, SlotBuffer> = {};
  const outputs: Record<string, SlotBuffer> = {};

  switch (node.buildingId) {
    case 'miner_mk1':
    case 'miner_mk2':
    case 'water_pump':
    case 'oil_extractor': {
      const fixedItem: ItemId | null =
        node.buildingId === 'oil_extractor' ? 'crude_oil' : null;
      const cap = node.buildingId === 'miner_mk2' ? 100 : 50;
      outputs['out-0'] = carrySlotBuffer(prev?.outputs['out-0'], fixedItem, cap);
      break;
    }

    case 'arc_smelter':
    case 'plane_smelter':
    case 'assembler_mk1':
    case 'assembler_mk2':
    case 'assembler_mk3':
    case 'oil_refinery':
    case 'chemical_plant':
    case 'chemical_plant_mk2':
    case 'particle_collider': {
      const def = BUILDINGS_BY_ID[node.buildingId];
      const speedScale = Math.max(1, def?.speedMultiplier ?? 1);
      const recipe = node.recipeId ? RECIPES_BY_ID[node.recipeId] : undefined;
      if (recipe) {
        recipe.inputs.forEach((slot, idx) => {
          const cap = Math.max(12, Math.ceil(slot.amount * 8 * stack * speedScale));
          inputs[`in-${idx}`] = carrySlotBuffer(prev?.inputs[`in-${idx}`], slot.itemId, cap);
        });
        recipe.outputs.forEach((slot, idx) => {
          const cap = Math.max(12, Math.ceil(slot.amount * 8 * stack * speedScale));
          outputs[`out-${idx}`] = carrySlotBuffer(prev?.outputs[`out-${idx}`], slot.itemId, cap);
        });
      }
      break;
    }

    case 'fractionator': {
      const h2Cap = Math.max(40, 40 * stack);
      const d2Cap = Math.max(20, 20 * stack);
      inputs['in-0'] = carrySlotBuffer(prev?.inputs['in-0'], 'hydrogen', h2Cap);
      outputs['out-0'] = carrySlotBuffer(prev?.outputs['out-0'], 'hydrogen', h2Cap);
      outputs['out-1'] = carrySlotBuffer(prev?.outputs['out-1'], 'deuterium', d2Cap);
      break;
    }

    case 'matrix_lab':
    case 'matrix_lab_mk2': {
      const def = BUILDINGS_BY_ID[node.buildingId];
      const speedScale = Math.max(1, def?.speedMultiplier ?? 1);
      if (node.labMode === 'research') {
        const cap = Math.ceil(20 * stack * speedScale);
        for (const ch of MATRIX_RESEARCH_CHANNELS) {
          inputs[ch.handleId] = carrySlotBuffer(prev?.inputs[ch.handleId], ch.itemId, cap);
        }
      } else {
        const recipe = node.recipeId
          ? RECIPES_BY_ID[node.recipeId]
          : RECIPES_BY_ID.matrix_blue;
        if (recipe && recipe.facility === 'matrix_lab') {
          recipe.inputs.forEach((slot, idx) => {
            const cap = Math.max(12, Math.ceil(slot.amount * 8 * stack * speedScale));
            inputs[`in-${idx}`] = carrySlotBuffer(prev?.inputs[`in-${idx}`], slot.itemId, cap);
          });
          recipe.outputs.forEach((slot, idx) => {
            const cap = Math.max(12, Math.ceil(slot.amount * 8 * stack * speedScale));
            outputs[`out-${idx}`] = carrySlotBuffer(prev?.outputs[`out-${idx}`], slot.itemId, cap);
          });
        }
      }
      break;
    }

    case 'splitter': {
      inputs['in-0'] = carrySlotBuffer(prev?.inputs['in-0'], null, 32);
      inputs['in-1'] = carrySlotBuffer(prev?.inputs['in-1'], null, 32);
      outputs['out-0'] = carrySlotBuffer(prev?.outputs['out-0'], null, 32);
      outputs['out-1'] = carrySlotBuffer(prev?.outputs['out-1'], null, 32);
      break;
    }

    case 'spray_coater': {
      inputs['in-0'] = carrySlotBuffer(prev?.inputs['in-0'], null, 64);
      inputs['in-1'] = carrySlotBuffer(prev?.inputs['in-1'], null, 20);
      inputs['in-2'] = carrySlotBuffer(prev?.inputs['in-2'], null, 20);
      outputs['out-0'] = carrySlotBuffer(prev?.outputs['out-0'], null, 64);
      break;
    }

    case 'automatic_piler': {
      inputs['in-0'] = carrySlotBuffer(prev?.inputs['in-0'], null, 64);
      inputs['in-1'] = carrySlotBuffer(prev?.inputs['in-1'], null, 64);
      outputs['out-0'] = carrySlotBuffer(prev?.outputs['out-0'], null, 64);
      break;
    }

    case 'traffic_monitor': {
      inputs['in-0'] = carrySlotBuffer(prev?.inputs['in-0'], null, 64);
      outputs['out-0'] = carrySlotBuffer(prev?.outputs['out-0'], null, 64);
      break;
    }

    case 'belt_junction': {
      inputs['in-0'] = carrySlotBuffer(prev?.inputs['in-0'], null, 32);
      inputs['in-1'] = carrySlotBuffer(prev?.inputs['in-1'], null, 32);
      inputs['in-2'] = carrySlotBuffer(prev?.inputs['in-2'], null, 32);
      outputs['out-0'] = carrySlotBuffer(prev?.outputs['out-0'], null, 32);
      break;
    }

    case 'underground_tunnel': {
      if (node.tunnelRole === 'exit') {
        inputs['ug-in'] = carrySlotBuffer(prev?.inputs['ug-in'], null, 32);
        outputs['out-0'] = carrySlotBuffer(prev?.outputs['out-0'], null, 32);
      } else {
        inputs['in-0'] = carrySlotBuffer(prev?.inputs['in-0'], null, 32);
        outputs['ug-out'] = carrySlotBuffer(prev?.outputs['ug-out'], null, 32);
      }
      break;
    }

    case 'thermal_power_plant': {
      inputs['in-0'] = carrySlotBuffer(prev?.inputs['in-0'], null, 40 * stack);
      break;
    }

    case 'mini_fusion_plant': {
      inputs['in-0'] = carrySlotBuffer(
        prev?.inputs['in-0'],
        'deuteron_fuel_rod',
        20 * stack,
      );
      break;
    }

    case 'artificial_star': {
      inputs['in-0'] = carrySlotBuffer(
        prev?.inputs['in-0'],
        'antimatter_fuel_rod',
        20 * stack,
      );
      break;
    }

    case 'ray_receiver': {
      inputs['in-0'] = carrySlotBuffer(
        prev?.inputs['in-0'],
        'graviton_lens',
        10 * stack,
      );
      if (node.receiverMode === 'photon') {
        outputs['out-0'] = carrySlotBuffer(
          prev?.outputs['out-0'],
          'critical_photon',
          20 * stack,
        );
      }
      break;
    }

    case 'energy_exchanger': {
      const mode = node.exchangerMode ?? 'standby';
      const inItem: ItemId | null =
        mode === 'charge'
          ? 'accumulator'
          : mode === 'discharge'
            ? 'accumulator_full'
            : null;
      const outItem: ItemId | null =
        mode === 'charge'
          ? 'accumulator_full'
          : mode === 'discharge'
            ? 'accumulator'
            : null;
      inputs['in-0'] = carrySlotBuffer(prev?.inputs['in-0'], inItem, 20 * stack);
      outputs['out-0'] = carrySlotBuffer(prev?.outputs['out-0'], outItem, 20 * stack);
      break;
    }

    case 'em_rail_ejector': {
      inputs['in-0'] = carrySlotBuffer(
        prev?.inputs['in-0'],
        'solar_sail',
        20 * stack,
      );
      break;
    }

    case 'vertical_launching_silo': {
      inputs['in-0'] = carrySlotBuffer(
        prev?.inputs['in-0'],
        'small_carrier_rocket',
        20 * stack,
      );
      break;
    }

    default:
      break;
  }

  const maxVessels =
    node.buildingId === 'interstellar_logistics_station' ? MAX_STATION_VESSELS : 0;
  const maxWarpers =
    node.buildingId === 'interstellar_logistics_station' ? MAX_STATION_WARPERS : 0;
  const isStation =
    node.buildingId === 'planetary_logistics_station' ||
    node.buildingId === 'interstellar_logistics_station';
  const isStorageBox =
    node.buildingId === 'storage_mk1' || node.buildingId === 'storage_mk2';

  const initBotCount = isStorageBox
    ? prev
      ? clampInt(prev.botCount, 0, MAX_STORAGE_BOTS)
      : clampInt(node.botCount ?? 0, 0, MAX_STORAGE_BOTS)
    : 0;
  const initDroneCount = isStation
    ? prev
      ? clampInt(prev.droneCount, 0, MAX_STATION_DRONES)
      : clampInt(node.droneCount ?? 0, 0, MAX_STATION_DRONES)
    : 0;
  const initVesselCount = isStation
    ? prev
      ? clampInt(prev.vesselCount, 0, maxVessels)
      : clampInt(node.vesselCount ?? 0, 0, maxVessels)
    : 0;
  const initWarperCount =
    node.buildingId === 'interstellar_logistics_station'
      ? prev
        ? clampInt(prev.warperCount, 0, maxWarpers)
        : clampInt(node.warperCount ?? 0, 0, maxWarpers)
      : 0;

  const accCapKj =
    node.buildingId === 'accumulator_node' ? ACCUMULATOR_CAPACITY_KJ * stack : 0;
  const initEnergyKj =
    node.buildingId === 'accumulator_node'
      ? Math.max(0, Math.min(accCapKj, prev?.energyKj ?? 0))
      : 0;

  const isSolidVein =
    node.buildingId === 'ore_vein' &&
    node.veinResource !== undefined &&
    isMinableSolidVein(node.veinResource);
  const isOilVein =
    node.buildingId === 'ore_vein' && node.veinResource === 'crude_oil';
  const veinInitial = isSolidVein
    ? typeof node.veinReserve === 'number' &&
      Number.isFinite(node.veinReserve) &&
      node.veinReserve >= 0
      ? node.veinReserve
      : DEFAULT_SOLID_VEIN_RESERVE
    : undefined;
  const veinRemaining = isSolidVein
    ? prev?.veinRemaining !== undefined
      ? Math.max(0, prev.veinRemaining)
      : veinInitial
    : undefined;
  const veinExtracted = isOilVein
    ? Math.max(0, prev?.veinExtracted ?? 0)
    : undefined;

  return {
    recipeKey: key,
    inputs,
    outputs,
    storage: prev?.storage ? { ...prev.storage } : {},
    storageSprayPoints: prev?.storageSprayPoints ? { ...prev.storageSprayPoints } : {},
    status: node.enabled ? 'IDLE' : 'HALT',
    powerKw: 0,
    loadRatio: prev?.loadRatio ?? 0,
    standby: false,
    activeSprayTier: prev?.activeSprayTier ?? 0,
    proliferatorCharges: prev?.proliferatorCharges ?? 0,
    proliferatorTier: prev?.proliferatorTier ?? 0,
    piledLayers: prev?.piledLayers ?? 1,
    smoothedOutputPerMin: prev?.smoothedOutputPerMin ?? 0,
    activeItemId: prev?.activeItemId ?? null,
    splitterToggle: prev?.splitterToggle ?? 0,
    energyKj: initEnergyKj,
    botCount: initBotCount,
    droneCount: initDroneCount,
    vesselCount: initVesselCount,
    warperCount: initWarperCount,
    warpStarved: prev?.warpStarved ?? false,
    warpTripCredit: prev?.warpTripCredit ?? 0,
    logisticsLoadRatio: prev?.logisticsLoadRatio ?? 0,
    activeDrones: prev?.activeDrones ?? 0,
    activeVessels: prev?.activeVessels ?? 0,
    missingMatrices: [],
    monitorAlarm: prev?.monitorAlarm ?? false,
    boxBotMovedTick: 0,
    ...(veinInitial !== undefined ? { veinInitial } : {}),
    ...(veinRemaining !== undefined ? { veinRemaining } : {}),
    ...(veinExtracted !== undefined ? { veinExtracted } : {}),
  };
}

function getStorageTotal(storage: Partial<Record<ItemId, number>>): number {
  let sum = 0;
  for (const val of Object.values(storage)) {
    if (typeof val === 'number' && val > 0) sum += val;
  }
  return sum;
}

const STATUS_SEVERITY: Record<EngineNodeStatus, number> = {
  BLOCKED: 6,
  STARVED: 5,
  LOW_PWR: 4,
  HALT: 3,
  IDLE: 2,
  SYNC: 1,
  FIRING: 1,
  RUN: 0,
};

export class FixedTimestepEngine {
  readonly tickRateHz: number;
  readonly fixedStepSec: number;
  private readonly maxSubStepsPerFrame: number;
  private readonly maxOfflineSteps: number;

  private accumulatorSec = 0;
  private tickCount = 0;
  private simTimeSec = 0;
  private speed = 1;
  private lastTickDurationMs = 0;

  private activeBoardId = '';
  private boardMeta = new Map<string, EngineBoardDescriptor>();
  private boardStarSystems = new Map<string, StarSystemId>();
  private topLevelNodes = new Map<string, EngineNodeDescriptor>();
  private topLevelEdges = new Map<string, EngineEdgeDescriptor>();
  private simNodes = new Map<string, InternalSimNode>();
  private simEdges = new Map<string, EngineEdgeDescriptor>();

  private nodeStates = new Map<string, NodeSimState>();
  private edgeStates = new Map<string, EdgeSimState>();

  // Persistent game progression state
  private warehouse: Partial<Record<ItemId, number>> = cloneStarterWarehouse();
  private backpackQuotas: Partial<Record<ItemId, number>> = {};
  private craftQueue: ManualCraftJob[] = [];
  private craftJobSeq = 1;
  private unlockedTechIds: TechId[] = [...INITIAL_UNLOCKED_TECHS];
  private infiniteTechLevels: Partial<Record<TechId, number>> = {};
  private totalUniverseMatrixUploaded = 0;
  private researchQueue: TechId[] = ['thermal_power'];
  private activeTechId: TechId | null = 'thermal_power';
  private techProgress: Record<string, TechProgressEntry> = {};
  private dysonBySystem: Record<StarSystemId, StarDysonState> =
    createDefaultDysonBySystem();
  private solarSails = 0;
  private dysonStructurePoints = 0;
  private dysonCellSails = 0;
  private dysonLayers: DysonShellLayerConfig[] = createDefaultDysonLayers();
  private dysonLuminosityMultiplier = 1.0;
  private dysonAbsorbRatePerMin = DYSON_ABSORB_BASE_PER_MIN;

  // Live aggregated metrics
  private powerGenKw = 0;
  private powerReqKw = 0;
  private powerSatisfaction = 1;
  private boardsPower: Record<string, BoardPowerMetrics> = {};
  private boardEta = new Map<string, number>();
  private dysonOrbitPowerKw = 0;
  private rayReceivedKw = 0;
  private smoothedBlueRate = 0;
  private smoothedRedRate = 0;
  private smoothedYellowRate = 0;
  private smoothedPurpleRate = 0;
  private smoothedGreenRate = 0;
  private smoothedWhiteRate = 0;

  // Live logistics flights (EMA-smoothed)
  private activeFlights = new Map<string, LogisticsFlightTelemetry>();

  // Live per-item production & consumption rates (global & per-board)
  private smoothedGlobalItemRates = new Map<ItemId, SmoothedRatePair>();
  private smoothedBoardItemRates = new Map<string, Map<ItemId, SmoothedRatePair>>();

  // Queued notifications to drain by worker/caller
  private pendingTechUnlocks: TechUnlockedNotice[] = [];

  // Index caches rebuilt on patchGraph
  private incomingEdgesByTarget = new Map<string, EngineEdgeDescriptor[]>();
  private outgoingEdgesBySource = new Map<string, EngineEdgeDescriptor[]>();

  constructor(options: EngineLoopOptions = {}) {
    this.tickRateHz = options.tickRateHz ?? 60;
    this.fixedStepSec = 1 / this.tickRateHz;
    this.maxSubStepsPerFrame = options.maxSubStepsPerFrame ?? 12;
    this.maxOfflineSteps = options.maxOfflineSteps ?? 3600;
  }

  initFromSnapshot(
    snapshot: EngineGraphSnapshot,
    engineState?: EngineStateSnapshot,
    speedOverride?: number,
    nowMs?: number,
  ): OfflineSettlementResult | null {
    this.nodeStates.clear();
    this.edgeStates.clear();
    this.activeFlights.clear();
    this.smoothedGlobalItemRates.clear();
    this.smoothedBoardItemRates.clear();
    this.pendingTechUnlocks = [];

    if (engineState) {
      this.tickCount = Number.isFinite(engineState.tickCount)
        ? Math.max(0, Math.floor(engineState.tickCount))
        : 0;
      this.simTimeSec = Number.isFinite(engineState.simTimeSec)
        ? Math.max(0, engineState.simTimeSec)
        : 0;
      this.speed =
        speedOverride !== undefined
          ? this.sanitizeSpeed(speedOverride)
          : this.sanitizeSpeed(engineState.speed ?? 1);

      this.warehouse = {};
      for (const key of BUILDING_MATERIAL_IDS) {
        this.warehouse[key] = STARTER_MATERIALS[key] ?? 0;
      }
      if (engineState.materials) {
        for (const key of BUILDING_MATERIAL_IDS) {
          const val = engineState.materials[key];
          if (typeof val === 'number' && Number.isFinite(val)) {
            this.warehouse[key] = Math.max(0, val);
          } else {
            this.warehouse[key] = 0;
          }
        }
      }
      if (engineState.warehouse && typeof engineState.warehouse === 'object') {
        for (const [rawId, val] of Object.entries(engineState.warehouse)) {
          const itemId = rawId as ItemId;
          if (
            ITEMS_BY_ID[itemId] &&
            typeof val === 'number' &&
            Number.isFinite(val) &&
            val >= 0
          ) {
            this.warehouse[itemId] = val;
          }
        }
      }

      this.craftQueue = [];
      let maxCraftSeq = 1;
      if (Array.isArray(engineState.craftQueue)) {
        for (const job of engineState.craftQueue) {
          if (
            job &&
            typeof job.id === 'string' &&
            RECIPES_BY_ID[job.recipeId]?.handCraftable === true &&
            Number.isFinite(job.totalCount) &&
            job.totalCount > 0
          ) {
            const total = Math.max(1, Math.floor(job.totalCount));
            const completed = Math.max(
              0,
              Math.min(total - 1, Math.floor(job.completedCount || 0)),
            );
            const dur = Math.max(
              0.2,
              Number(job.durationSec) ||
                getHandCraftDurationSec(RECIPES_BY_ID[job.recipeId]),
            );
            const seqMatch = job.id.match(/(\d+)$/);
            if (seqMatch) {
              const parsedSeq = Number(seqMatch[1]);
              if (Number.isFinite(parsedSeq) && parsedSeq > maxCraftSeq) {
                maxCraftSeq = parsedSeq;
              }
            }
            const cleanItemMap = (
              raw: Partial<Record<ItemId, number>> | undefined,
            ): Partial<Record<ItemId, number>> | undefined => {
              if (!raw || typeof raw !== 'object') return undefined;
              const out: Partial<Record<ItemId, number>> = {};
              let hasAny = false;
              for (const [k, v] of Object.entries(raw)) {
                if (
                  ITEMS_BY_ID[k as ItemId] &&
                  typeof v === 'number' &&
                  Number.isFinite(v) &&
                  v > 0
                ) {
                  out[k as ItemId] = Math.floor(v);
                  hasAny = true;
                }
              }
              return hasAny ? out : undefined;
            };
            const reservedInputs = cleanItemMap(job.reservedInputs);
            const reservedOutputs = cleanItemMap(job.reservedOutputs);
            this.craftQueue.push({
              id: job.id,
              recipeId: job.recipeId,
              totalCount: total,
              completedCount: completed,
              progressSec: Math.max(0, Math.min(dur, Number(job.progressSec) || 0)),
              durationSec: dur,
              ...(typeof job.batchId === 'string' && job.batchId.length > 0
                ? { batchId: job.batchId }
                : {}),
              ...(job.isPrerequisite === true ? { isPrerequisite: true } : {}),
              ...(reservedInputs ? { reservedInputs } : {}),
              ...(reservedOutputs ? { reservedOutputs } : {}),
            });
          }
        }
      }
      this.craftJobSeq = Math.max(1, maxCraftSeq);

      if (
        Array.isArray(engineState.unlockedTechIds) &&
        engineState.unlockedTechIds.length > 0
      ) {
        const valid = engineState.unlockedTechIds.filter((id) => Boolean(TECH_BY_ID[id]));
        this.unlockedTechIds = valid.includes('basic_industry')
          ? valid
          : ['basic_industry', ...valid];
      } else {
        this.unlockedTechIds = [...INITIAL_UNLOCKED_TECHS];
      }

      if (Array.isArray(engineState.researchQueue)) {
        this.researchQueue = normalizeResearchQueue(
          engineState.researchQueue,
          this.unlockedTechIds,
        );
      } else if (
        engineState.activeTechId &&
        TECH_BY_ID[engineState.activeTechId]
      ) {
        this.researchQueue = normalizeResearchQueue(
          [engineState.activeTechId],
          this.unlockedTechIds,
        );
      } else {
        this.researchQueue = [];
      }
      this.activeTechId = this.researchQueue[0] ?? null;

      this.techProgress = {};
      if (engineState.techProgress && typeof engineState.techProgress === 'object') {
        for (const [tid, entry] of Object.entries(engineState.techProgress)) {
          if (entry && typeof entry === 'object') {
            this.techProgress[tid] = {
              em_matrix: sanitizeNonNegFinite(entry.em_matrix),
              energy_matrix: sanitizeNonNegFinite(entry.energy_matrix),
              ...(typeof entry.structure_matrix === 'number' &&
              Number.isFinite(entry.structure_matrix)
                ? { structure_matrix: Math.max(0, entry.structure_matrix) }
                : {}),
              ...(typeof entry.information_matrix === 'number' &&
              Number.isFinite(entry.information_matrix)
                ? { information_matrix: Math.max(0, entry.information_matrix) }
                : {}),
              ...(typeof entry.gravity_matrix === 'number' &&
              Number.isFinite(entry.gravity_matrix)
                ? { gravity_matrix: Math.max(0, entry.gravity_matrix) }
                : {}),
              ...(typeof entry.universe_matrix === 'number' &&
              Number.isFinite(entry.universe_matrix)
                ? { universe_matrix: Math.max(0, entry.universe_matrix) }
                : {}),
            };
          }
        }
      }

      this.dysonBySystem = createDefaultDysonBySystem();
      const maxAllowedHomeLum = getUnlockedPlanetSlots(this.unlockedTechIds).has(6)
        ? 2.4
        : 1.0;

      if (engineState.dysonBySystem && typeof engineState.dysonBySystem === 'object') {
        for (const sysId of STAR_SYSTEM_IDS) {
          const rawSys = engineState.dysonBySystem[sysId];
          if (rawSys && typeof rawSys === 'object') {
            const restored = createDefaultStarDysonState(sysId, rawSys);
            const maxAllowedSysLum =
              sysId === 'home'
                ? maxAllowedHomeLum
                : Math.max(STAR_SYSTEM_BASE_LUMINOSITY[sysId], maxAllowedHomeLum);
            restored.luminosityMultiplier = Math.max(
              1.0,
              Math.min(maxAllowedSysLum, restored.luminosityMultiplier),
            );
            restored.orbitPowerKw =
              (restored.solarSails * DYSON_SAIL_POWER_KW +
                restored.structurePoints * DYSON_STRUCTURE_POWER_KW +
                restored.cellSails * DYSON_SAIL_POWER_KW) *
              restored.luminosityMultiplier;
            this.dysonBySystem[sysId] = restored;
          }
        }
      } else {
        const legacySails =
          typeof engineState.solarSails === 'number' &&
          Number.isFinite(engineState.solarSails)
            ? Math.max(0, engineState.solarSails)
            : 0;
        const legacyStructure =
          typeof engineState.dysonStructurePoints === 'number' &&
          Number.isFinite(engineState.dysonStructurePoints)
            ? Math.max(0, engineState.dysonStructurePoints)
            : 0;
        const legacyCells =
          typeof engineState.dysonCellSails === 'number' &&
          Number.isFinite(engineState.dysonCellSails)
            ? Math.max(0, engineState.dysonCellSails)
            : 0;
        const rawLum = Number(engineState.dysonLuminosityMultiplier);
        const homeLum = Number.isFinite(rawLum)
          ? Math.max(1.0, Math.min(maxAllowedHomeLum, rawLum))
          : 1.0;
        this.dysonBySystem.home = createDefaultStarDysonState('home', {
          solarSails: legacySails,
          structurePoints: legacyStructure,
          cellSails: legacyCells,
          layers: engineState.dysonLayers,
          luminosityMultiplier: homeLum,
        });
      }

      this.infiniteTechLevels = {};
      if (
        engineState.infiniteTechLevels &&
        typeof engineState.infiniteTechLevels === 'object'
      ) {
        for (const [tid, lv] of Object.entries(engineState.infiniteTechLevels)) {
          const techId = tid as TechId;
          if (
            TECH_BY_ID[techId]?.isInfinite &&
            typeof lv === 'number' &&
            Number.isFinite(lv) &&
            lv > 0
          ) {
            this.infiniteTechLevels[techId] = Math.floor(lv);
          }
        }
      }
      this.totalUniverseMatrixUploaded =
        typeof engineState.totalUniverseMatrixUploaded === 'number' &&
        Number.isFinite(engineState.totalUniverseMatrixUploaded)
          ? Math.max(0, engineState.totalUniverseMatrixUploaded)
          : 0;

      this.backpackQuotas = {};
      if (
        engineState.backpackQuotas &&
        typeof engineState.backpackQuotas === 'object'
      ) {
        for (const [rawId, q] of Object.entries(engineState.backpackQuotas)) {
          const itemId = rawId as ItemId;
          if (
            ITEMS_BY_ID[itemId] &&
            typeof q === 'number' &&
            Number.isFinite(q) &&
            q >= 0
          ) {
            this.backpackQuotas[itemId] = Math.floor(q);
          }
        }
      }
    } else {
      this.tickCount = 0;
      this.simTimeSec = 0;
      this.warehouse = cloneStarterWarehouse();
      this.backpackQuotas = {};
      this.craftQueue = [];
      this.craftJobSeq = 1;
      this.unlockedTechIds = [...INITIAL_UNLOCKED_TECHS];
      this.infiniteTechLevels = {};
      this.totalUniverseMatrixUploaded = 0;
      this.researchQueue = ['thermal_power'];
      this.activeTechId = 'thermal_power';
      this.techProgress = {};
      this.dysonBySystem = createDefaultDysonBySystem();
      this.syncLegacyDysonFields();
      if (speedOverride !== undefined) {
        this.speed = this.sanitizeSpeed(speedOverride);
      }
    }

    this.patchGraph(
      snapshot.activeBoardId,
      snapshot.nodes,
      snapshot.edges,
      snapshot.boards,
      false,
      snapshot.boardStarSystems,
    );

    // Restore serialized per-node buffers, spray points, accumulator charge & station vehicles/warpers if present
    if (engineState?.nodeStates) {
      for (const [nodeId, saved] of Object.entries(engineState.nodeStates)) {
        const node = this.simNodes.get(nodeId);
        const state = this.nodeStates.get(nodeId);
        if (!node || !state || !saved) continue;
        if (saved.inputs) {
          if (isResearchModeLab(node)) {
            for (const [handleId, slot] of Object.entries(saved.inputs)) {
              if (!slot || !Number.isFinite(slot.amount) || slot.amount <= 0) {
                continue;
              }
              const routedKey =
                slot.itemId && MATRIX_ITEM_TO_SLOT_KEY[slot.itemId]
                  ? MATRIX_ITEM_TO_SLOT_KEY[slot.itemId]!
                  : handleId;
              const target = state.inputs[routedKey];
              if (!target || !target.itemId) continue;
              if (slot.itemId && slot.itemId !== target.itemId) continue;
              const rawPts = Number(slot.sprayPoints);
              const avgSpray =
                Number.isFinite(rawPts) && rawPts > 0 && slot.amount > 1e-6
                  ? Math.min(4, rawPts / slot.amount)
                  : 0;
              addToSlot(target, target.itemId, slot.amount, avgSpray);
            }
          } else {
            for (const [handleId, slot] of Object.entries(saved.inputs)) {
              const target = state.inputs[handleId];
              if (target && slot && Number.isFinite(slot.amount)) {
                target.itemId = slot.itemId ?? target.itemId;
                target.amount = Math.max(0, Math.min(target.capacity, slot.amount));
                const rawPts = Number(slot.sprayPoints);
                target.sprayPoints =
                  Number.isFinite(rawPts) && rawPts > 0 && target.amount > 1e-6
                    ? Math.min(rawPts, target.amount * 4)
                    : 0;
              }
            }
          }
        }
        if (saved.outputs) {
          for (const [handleId, slot] of Object.entries(saved.outputs)) {
            const target = state.outputs[handleId];
            if (target && slot && Number.isFinite(slot.amount)) {
              target.itemId = slot.itemId ?? target.itemId;
              target.amount = Math.max(0, Math.min(target.capacity, slot.amount));
              const rawPts = Number(slot.sprayPoints);
              target.sprayPoints =
                Number.isFinite(rawPts) && rawPts > 0 && target.amount > 1e-6
                  ? Math.min(rawPts, target.amount * 4)
                  : 0;
            }
          }
        }
        if (saved.storage) {
          state.storage = {};
          state.storageSprayPoints = {};
          for (const [itemId, qty] of Object.entries(saved.storage)) {
            if (
              typeof qty === 'number' &&
              Number.isFinite(qty) &&
              qty > 0 &&
              ITEMS_BY_ID[itemId as ItemId]
            ) {
              state.storage[itemId as ItemId] = qty;
              const rawPts = Number(saved.storageSprayPoints?.[itemId]);
              if (Number.isFinite(rawPts) && rawPts > 0) {
                state.storageSprayPoints[itemId as ItemId] = Math.min(
                  rawPts,
                  qty * 4,
                );
              }
            }
          }
        }
        if (
          node.buildingId === 'accumulator_node' &&
          typeof saved.energyKj === 'number' &&
          Number.isFinite(saved.energyKj)
        ) {
          const cap = ACCUMULATOR_CAPACITY_KJ * Math.max(1, node.stackCount);
          state.energyKj = Math.max(0, Math.min(cap, saved.energyKj));
        }
        if (
          (node.buildingId === 'storage_mk1' ||
            node.buildingId === 'storage_mk2') &&
          typeof saved.botCount === 'number' &&
          Number.isFinite(saved.botCount)
        ) {
          state.botCount = clampInt(saved.botCount, 0, MAX_STORAGE_BOTS);
        }
        if (
          (node.buildingId === 'planetary_logistics_station' ||
            node.buildingId === 'interstellar_logistics_station') &&
          typeof saved.droneCount === 'number' &&
          Number.isFinite(saved.droneCount)
        ) {
          state.droneCount = clampInt(saved.droneCount, 0, MAX_STATION_DRONES);
        }
        if (
          node.buildingId === 'interstellar_logistics_station' &&
          typeof saved.vesselCount === 'number' &&
          Number.isFinite(saved.vesselCount)
        ) {
          state.vesselCount = clampInt(saved.vesselCount, 0, MAX_STATION_VESSELS);
        }
        if (
          node.buildingId === 'interstellar_logistics_station' &&
          typeof saved.warperCount === 'number' &&
          Number.isFinite(saved.warperCount)
        ) {
          state.warperCount = clampInt(saved.warperCount, 0, MAX_STATION_WARPERS);
        }
        if (node.buildingId === 'spray_coater') {
          if (
            typeof saved.proliferatorCharges === 'number' &&
            Number.isFinite(saved.proliferatorCharges) &&
            saved.proliferatorCharges > 0
          ) {
            state.proliferatorCharges = saved.proliferatorCharges;
          }
          if (
            saved.proliferatorTier === 1 ||
            saved.proliferatorTier === 2 ||
            saved.proliferatorTier === 3
          ) {
            state.proliferatorTier = saved.proliferatorTier;
          }
        }
        if (node.buildingId === 'ore_vein') {
          if (
            typeof saved.veinRemaining === 'number' &&
            Number.isFinite(saved.veinRemaining)
          ) {
            state.veinRemaining = Math.max(0, saved.veinRemaining);
          }
          if (
            typeof saved.veinExtracted === 'number' &&
            Number.isFinite(saved.veinExtracted)
          ) {
            state.veinExtracted = Math.max(0, saved.veinExtracted);
          }
        }
      }
    }

    if (engineState?.edgeStates) {
      for (const [edgeId, savedEdge] of Object.entries(engineState.edgeStates)) {
        const eState = this.edgeStates.get(edgeId);
        if (!eState || !savedEdge) continue;
        if (
          savedEdge.inFlightItemId &&
          ITEMS_BY_ID[savedEdge.inFlightItemId] &&
          typeof savedEdge.inFlightAmount === 'number' &&
          Number.isFinite(savedEdge.inFlightAmount) &&
          savedEdge.inFlightAmount > 1e-5
        ) {
          eState.inFlightItemId = savedEdge.inFlightItemId;
          eState.lastItemId = savedEdge.inFlightItemId;
          eState.inFlightAmount = Math.max(0, savedEdge.inFlightAmount);
          const rawPts = Number(savedEdge.inFlightSprayPoints);
          eState.inFlightSprayPoints =
            Number.isFinite(rawPts) && rawPts > 0
              ? Math.min(rawPts, eState.inFlightAmount * 4)
              : 0;
          eState.sprayLevel = sprayPointsToTier(
            eState.inFlightSprayPoints / eState.inFlightAmount,
          );
        }
        if (
          typeof savedEdge.leadProgress === 'number' &&
          Number.isFinite(savedEdge.leadProgress)
        ) {
          eState.leadProgress = Math.max(0, Math.min(1, savedEdge.leadProgress));
        }
      }
    }

    // Offline production is disabled: closing the tab halts production and
    // reopening resumes from the exact saved state without settling elapsed time.
    void nowMs;
    return null;
  }

  private refundItemToWarehouse(
    itemId: ItemId | null | undefined,
    rawQty: number,
  ): number {
    if (!itemId || !ITEMS_BY_ID[itemId] || !Number.isFinite(rawQty)) return 0;
    const whole = Math.floor(rawQty);
    if (whole <= 0) return 0;
    const headroom = Math.floor(this.getBackpackHeadroom(itemId));
    const accepted = Math.min(whole, headroom);
    if (accepted <= 0) return 0;
    this.warehouse[itemId] = (this.warehouse[itemId] ?? 0) + accepted;
    return accepted;
  }

  patchGraph(
    activeBoardId: string,
    nodes: EngineNodeDescriptor[],
    edges: EngineEdgeDescriptor[],
    boards?: EngineBoardDescriptor[],
    refundRemovedNodes = false,
    boardStarSystems?: Partial<Record<string, StarSystemId>>,
  ): void {
    this.activeBoardId = activeBoardId;
    if (boards) {
      this.boardMeta.clear();
      for (const b of boards) {
        this.boardMeta.set(b.id, b);
      }
    }
    if (boardStarSystems) {
      this.boardStarSystems.clear();
      for (const [bId, sys] of Object.entries(boardStarSystems)) {
        if (sys === 'home' || sys === 'volcanic' || sys === 'blue_giant') {
          this.boardStarSystems.set(bId, sys);
        }
      }
    }
    this.topLevelNodes.clear();
    this.topLevelEdges.clear();
    this.simNodes.clear();
    this.simEdges.clear();
    this.incomingEdgesByTarget.clear();
    this.outgoingEdgesBySource.clear();

    const blueprintMap = new Map<string, EngineNodeDescriptor>();

    for (const rawNode of nodes) {
      const node: EngineNodeDescriptor = {
        ...rawNode,
        stackCount: sanitizeStackCount(rawNode.stackCount),
      };
      this.topLevelNodes.set(node.id, node);
      if (node.buildingId === 'blueprint_module' && node.blueprint) {
        blueprintMap.set(node.id, node);
        for (const inner of node.blueprint.internalNodes) {
          const simId = `${node.id}::${inner.id}`;
          const simNode: InternalSimNode = {
            id: simId,
            boardId: node.boardId,
            buildingId: inner.data.buildingId,
            enabled: node.enabled && inner.data.enabled,
            stackCount: sanitizeStackCount(inner.data.stackCount),
            veinResource: inner.data.veinResource,
            veinPorts: inner.data.veinPorts,
            veinYieldRate: inner.data.veinYieldRate,
            veinReserve: inner.data.veinReserve,
            geothermalStrength: inner.data.geothermalStrength,
            minerOverclockRatio: inner.data.minerOverclockRatio,
            minerDirectSupply: inner.data.minerDirectSupply,
            recipeId: inner.data.recipeId,
            proliferatorMode: inner.data.proliferatorMode,
            labMode: inner.data.labMode,
            splitterMode: inner.data.splitterMode,
            splitterInputPriority: inner.data.splitterInputPriority,
            splitterFilterItem: inner.data.splitterFilterItem,
            monitorTargetRate: inner.data.monitorTargetRate,
            monitorCondition: inner.data.monitorCondition,
            storageSyncMaterials: inner.data.storageSyncMaterials,
            storageRecycleOverflow: inner.data.storageRecycleOverflow,
            boxLogisticsMode: inner.data.boxLogisticsMode,
            boxLogisticsItem: inner.data.boxLogisticsItem,
            storageLimitRatio: inner.data.storageLimitRatio,
            storageOutFilter: inner.data.storageOutFilter,
            portOutFilters: inner.data.portOutFilters,
            logisticsSlots: inner.data.logisticsSlots,
            minLoadPercent: inner.data.minLoadPercent,
            collectFromOrbital: inner.data.collectFromOrbital,
            botCount: inner.data.botCount,
            droneCount: inner.data.droneCount,
            vesselCount: inner.data.vesselCount,
            warperCount: inner.data.warperCount,
            exchangerMode: inner.data.exchangerMode,
            receiverMode: inner.data.receiverMode,
            tunnelRole: inner.data.tunnelRole,
            parentBlueprintId: node.id,
          };
          this.simNodes.set(simId, simNode);
        }
        for (const innerEdge of node.blueprint.internalEdges) {
          const edgeId = `${node.id}::${innerEdge.id}`;
          this.simEdges.set(edgeId, {
            id: edgeId,
            boardId: node.boardId,
            source: `${node.id}::${innerEdge.source}`,
            sourceHandle: innerEdge.sourceHandle ?? 'out-0',
            target: `${node.id}::${innerEdge.target}`,
            targetHandle: innerEdge.targetHandle ?? 'in-0',
            beltTier: innerEdge.beltTier ?? 1,
            sorterTier: innerEdge.sorterTier,
            billedSegments: innerEdge.billedSegments,
            isUnderground: innerEdge.isUnderground,
          });
        }
      } else {
        this.simNodes.set(node.id, { ...node });
      }
    }

    for (const edge of edges) {
      this.topLevelEdges.set(edge.id, edge);
      let resolvedSource = edge.source;
      let resolvedSourceHandle = edge.sourceHandle ?? 'out-0';
      let resolvedTarget = edge.target;
      let resolvedTargetHandle = edge.targetHandle ?? 'in-0';

      const srcBp = blueprintMap.get(edge.source);
      if (srcBp?.blueprint) {
        const mapped = srcBp.blueprint.outputPorts.find(
          (p) => p.handleId === resolvedSourceHandle,
        );
        if (mapped) {
          resolvedSource = `${srcBp.id}::${mapped.internalNodeId}`;
          resolvedSourceHandle = mapped.internalHandleId;
        }
      }

      const tgtBp = blueprintMap.get(edge.target);
      if (tgtBp?.blueprint) {
        const mapped = tgtBp.blueprint.inputPorts.find(
          (p) => p.handleId === resolvedTargetHandle,
        );
        if (mapped) {
          resolvedTarget = `${tgtBp.id}::${mapped.internalNodeId}`;
          resolvedTargetHandle = mapped.internalHandleId;
        }
      }

      this.simEdges.set(edge.id, {
        ...edge,
        source: resolvedSource,
        sourceHandle: resolvedSourceHandle,
        target: resolvedTarget,
        targetHandle: resolvedTargetHandle,
      });
    }

    // Reconcile nodeStates while preserving buffers for surviving nodes
    const activeSimIds = new Set<string>(this.simNodes.keys());
    for (const [id, node] of this.simNodes.entries()) {
      const prev = this.nodeStates.get(id);
      const nextState = buildInitialNodeState(node, prev);
      if (refundRemovedNodes && prev && nextState !== prev) {
        const leftover = new Map<ItemId, number>();
        const collectUninherited = (
          prevSlots: Record<string, SlotBuffer>,
          nextSlots: Record<string, SlotBuffer>,
        ) => {
          for (const [handleId, prevSlot] of Object.entries(prevSlots)) {
            if (
              !prevSlot.itemId ||
              !Number.isFinite(prevSlot.amount) ||
              prevSlot.amount <= 0
            ) {
              continue;
            }
            const nextSlot = nextSlots[handleId];
            const carried =
              nextSlot && nextSlot.itemId === prevSlot.itemId
                ? Math.min(prevSlot.amount, Math.max(0, nextSlot.amount))
                : 0;
            const lost = prevSlot.amount - carried;
            if (lost > 0) {
              leftover.set(prevSlot.itemId, (leftover.get(prevSlot.itemId) ?? 0) + lost);
            }
          }
        };
        collectUninherited(prev.inputs, nextState.inputs);
        collectUninherited(prev.outputs, nextState.outputs);
        for (const [itemId, qty] of leftover.entries()) {
          this.refundItemToWarehouse(itemId, qty);
        }
      }
      this.nodeStates.set(id, nextState);
    }
    for (const [id, removedState] of Array.from(this.nodeStates.entries())) {
      if (!activeSimIds.has(id)) {
        if (refundRemovedNodes) {
          if (removedState.botCount > 0) {
            this.refundItemToWarehouse('logistics_bot', removedState.botCount);
          }
          if (removedState.droneCount > 0) {
            this.refundItemToWarehouse('logistics_drone', removedState.droneCount);
          }
          if (removedState.vesselCount > 0) {
            this.refundItemToWarehouse('logistics_vessel', removedState.vesselCount);
          }
          if (removedState.warperCount > 0) {
            this.refundItemToWarehouse('space_warper', removedState.warperCount);
          }
          const itemsToRefund = new Map<ItemId, number>();
          for (const [rawItemId, qty] of Object.entries(removedState.storage)) {
            const itemId = rawItemId as ItemId;
            if (
              ITEMS_BY_ID[itemId] &&
              typeof qty === 'number' &&
              Number.isFinite(qty) &&
              qty > 0
            ) {
              itemsToRefund.set(itemId, (itemsToRefund.get(itemId) ?? 0) + qty);
            }
          }
          for (const slot of Object.values(removedState.inputs)) {
            if (slot.itemId && Number.isFinite(slot.amount) && slot.amount > 0) {
              itemsToRefund.set(
                slot.itemId,
                (itemsToRefund.get(slot.itemId) ?? 0) + slot.amount,
              );
            }
          }
          for (const slot of Object.values(removedState.outputs)) {
            if (slot.itemId && Number.isFinite(slot.amount) && slot.amount > 0) {
              itemsToRefund.set(
                slot.itemId,
                (itemsToRefund.get(slot.itemId) ?? 0) + slot.amount,
              );
            }
          }
          for (const [itemId, qty] of itemsToRefund.entries()) {
            this.refundItemToWarehouse(itemId, qty);
          }
        }
        this.nodeStates.delete(id);
      }
    }

    // Reconcile edgeStates and adjacency maps
    const activeEdgeIds = new Set<string>(this.simEdges.keys());
    for (const [id, edge] of this.simEdges.entries()) {
      const nextSorterTier: SorterTier = edge.sorterTier ?? edge.beltTier ?? 1;
      const existingEdgeState = this.edgeStates.get(id);
      if (!existingEdgeState) {
        this.edgeStates.set(id, {
          smoothedFlowPerMin: 0,
          lastItemId: null,
          blocked: false,
          active: false,
          stackLayers: 1,
          sprayLevel: 0,
          inFlightItemId: null,
          inFlightAmount: 0,
          inFlightSprayPoints: 0,
          leadProgress: 0,
          sorterTier: nextSorterTier,
          sorterCount: 0,
          sorterCapPerMin: null,
          sorterBottlenecked: false,
        });
      } else {
        existingEdgeState.sorterTier = nextSorterTier;
      }
      const inList = this.incomingEdgesByTarget.get(edge.target) ?? [];
      inList.push(edge);
      this.incomingEdgesByTarget.set(edge.target, inList);

      const outList = this.outgoingEdgesBySource.get(edge.source) ?? [];
      outList.push(edge);
      this.outgoingEdgesBySource.set(edge.source, outList);
    }
    for (const [id, removedEdge] of Array.from(this.edgeStates.entries())) {
      if (!activeEdgeIds.has(id)) {
        if (
          refundRemovedNodes &&
          removedEdge.inFlightItemId &&
          removedEdge.inFlightAmount > 0
        ) {
          this.refundItemToWarehouse(
            removedEdge.inFlightItemId,
            removedEdge.inFlightAmount,
          );
        }
        this.edgeStates.delete(id);
      }
    }

    this.syncLegacyDysonFields();
  }

  setSpeed(speed: number): void {
    this.speed = this.sanitizeSpeed(speed);
    if (this.speed === 0) {
      this.accumulatorSec = 0;
    }
  }

  setActiveTech(techId: TechId | null): void {
    if (techId === null) {
      this.clearResearchQueue();
      return;
    }
    this.enqueueTech(techId, 'prepend');
  }

  private clearResearchMissingMatrices(): void {
    for (const state of this.nodeStates.values()) {
      if (state.missingMatrices.length > 0) {
        state.missingMatrices = [];
      }
    }
  }

  enqueueTech(
    techId: TechId,
    mode: 'append' | 'prepend' = 'append',
  ): { nextQueue: TechId[]; addedTechIds: TechId[]; truncated: boolean } {
    const prevActive = this.activeTechId;
    const result = buildEnqueuedResearchQueue(
      techId,
      this.researchQueue,
      this.unlockedTechIds,
      mode,
    );
    this.researchQueue = result.nextQueue;
    this.activeTechId = this.researchQueue[0] ?? null;
    if (this.activeTechId !== prevActive) {
      this.clearResearchMissingMatrices();
    }
    return result;
  }

  removeTechFromQueue(
    techId: TechId,
  ): { nextQueue: TechId[]; removedTechIds: TechId[] } {
    const prevActive = this.activeTechId;
    const result = removeTechAndDependentsFromQueue(
      techId,
      this.researchQueue,
      this.unlockedTechIds,
    );
    this.researchQueue = result.nextQueue;
    this.activeTechId = this.researchQueue[0] ?? null;
    if (this.activeTechId !== prevActive) {
      this.clearResearchMissingMatrices();
    }
    return result;
  }

  reorderResearchQueue(
    techId: TechId,
    direction: 'up' | 'down' | 'top',
  ): { nextQueue: TechId[]; moved: boolean } {
    const prevActive = this.activeTechId;
    const result = reorderTechQueue(
      techId,
      this.researchQueue,
      this.unlockedTechIds,
      direction,
    );
    if (result.moved) {
      this.researchQueue = result.nextQueue;
      this.activeTechId = this.researchQueue[0] ?? null;
      if (this.activeTechId !== prevActive) {
        this.clearResearchMissingMatrices();
      }
    }
    return result;
  }

  clearResearchQueue(): void {
    this.researchQueue = [];
    this.activeTechId = null;
    this.clearResearchMissingMatrices();
  }

  getResearchQueue(): TechId[] {
    return [...this.researchQueue];
  }

  getActiveTechId(): TechId | null {
    return this.activeTechId;
  }

  private getBoardStarSystem(boardId: string): StarSystemId {
    const explicit = this.boardStarSystems.get(boardId);
    if (explicit) return explicit;
    const meta = this.boardMeta.get(boardId);
    if (meta?.starSystem) return meta.starSystem;
    if (boardId === 'planet-5') return 'volcanic';
    if (boardId === 'planet-6') return 'blue_giant';
    return 'home';
  }

  private getBoardSolarMultiplier(boardId: string): number {
    const meta = this.boardMeta.get(boardId);
    if (meta && typeof meta.solarMultiplier === 'number' && Number.isFinite(meta.solarMultiplier)) {
      return Math.max(0, meta.solarMultiplier);
    }
    return DEFAULT_BOARD_SOLAR_MULTIPLIER[boardId] ?? 1.0;
  }

  private getStorageTotalSlots(node: InternalSimNode): number {
    return getStorageSlotsPerStack(node.buildingId) * Math.max(1, node.stackCount);
  }

  private getStorageAutoLimitSlots(node: InternalSimNode): number {
    const total = this.getStorageTotalSlots(node);
    const ratio =
      typeof node.storageLimitRatio === 'number' &&
      Number.isFinite(node.storageLimitRatio)
        ? Math.max(0.05, Math.min(1, node.storageLimitRatio))
        : 1;
    return Math.max(1, Math.round(total * ratio));
  }

  private getStorageHeadroom(
    node: InternalSimNode,
    state: NodeSimState,
    itemId: ItemId,
    ignoreLock = false,
  ): number {
    if (node.buildingId === 'fluid_tank' && !isFluidItem(itemId)) {
      return 0;
    }
    const limit = ignoreLock
      ? this.getStorageTotalSlots(node)
      : this.getStorageAutoLimitSlots(node);
    return calcSlotHeadroom(state.storage, itemId, limit);
  }

  private getStationSlotHeadroom(
    node: InternalSimNode,
    state: NodeSimState,
    itemId: ItemId,
  ): number {
    const slots = getEffectiveLogisticsSlots(node);
    const match = slots.find((s) => s.itemId === itemId);
    if (!match) return 0;
    const current = state.storage[itemId] ?? 0;
    return Math.max(0, match.maxQuota - current);
  }

  getBackpackSlotLimit(): number {
    return getBackpackSlotLimit(this.unlockedTechIds);
  }

  getBackpackUsedSlots(): number {
    return calcMaterialBackpackUsedSlots(this.warehouse);
  }

  getBuildingBagSlotLimit(): number {
    return getBuildingBagSlotLimit(this.unlockedTechIds);
  }

  getBuildingBagUsedSlots(): number {
    return calcBuildingBagUsedSlots(this.warehouse);
  }

  getBackpackHeadroom(itemId: ItemId): number {
    return calcPartitionedSlotHeadroom(
      this.warehouse,
      itemId,
      this.getBackpackSlotLimit(),
      this.getBuildingBagSlotLimit(),
    );
  }

  private getAutoSyncBackpackHeadroom(itemId: ItemId): number {
    const slotHeadroom = this.getBackpackHeadroom(itemId);
    const quota = this.backpackQuotas[itemId];
    if (typeof quota === 'number' && Number.isFinite(quota)) {
      const current = Math.max(0, this.warehouse[itemId] ?? 0);
      return Math.min(slotHeadroom, Math.max(0, quota - current));
    }
    return slotHeadroom;
  }

  setBackpackQuota(itemId: ItemId, quota: number | null): void {
    if (!ITEMS_BY_ID[itemId]) return;
    if (quota === null || !Number.isFinite(quota) || quota < 0) {
      delete this.backpackQuotas[itemId];
    } else {
      this.backpackQuotas[itemId] = Math.floor(quota);
    }
  }

  getBackpackQuotas(): Partial<Record<ItemId, number>> {
    return { ...this.backpackQuotas };
  }

  private getActiveStarSystem(): StarSystemId {
    return this.getBoardStarSystem(this.activeBoardId);
  }

  private syncLegacyDysonFields(): void {
    const activeSys = this.dysonBySystem[this.getActiveStarSystem()] ?? this.dysonBySystem.home;
    this.solarSails = activeSys.solarSails;
    this.dysonStructurePoints = activeSys.structurePoints;
    this.dysonCellSails = activeSys.cellSails;
    this.dysonLayers = activeSys.layers;
    this.dysonLuminosityMultiplier = activeSys.luminosityMultiplier;
    this.dysonAbsorbRatePerMin = activeSys.absorbRatePerMin;
    this.dysonOrbitPowerKw = activeSys.orbitPowerKw;
  }

  private isOrbitalGiantBoard(boardId: string): boolean {
    const kind = this.boardMeta.get(boardId)?.planetKind;
    return (
      kind === 'gas_giant' ||
      kind === 'ice_giant' ||
      boardId === 'board-gas-giant' ||
      boardId === 'planet-7'
    );
  }

  updateDysonConfig(
    layers: readonly DysonShellLayerConfig[],
    luminosityMultiplier?: number,
    starSystem?: StarSystemId,
  ): void {
    const targetSys = starSystem ?? this.getActiveStarSystem();
    const sysState = this.dysonBySystem[targetSys];
    if (!sysState) return;
    const prevByIdx = new Map(sysState.layers.map((l) => [l.layerIndex, l]));
    const nextLayers = normalizeDysonLayers(layers).map((next) => {
      const prev = prevByIdx.get(next.layerIndex);
      return {
        ...next,
        // Keep authoritative built structure & cell points intact when user updates orbital parameters
        structurePoints: prev ? prev.structurePoints : next.structurePoints,
        cellPoints: prev ? prev.cellPoints : next.cellPoints,
      };
    });
    if (!nextLayers.some((l) => l.enabled)) {
      nextLayers[0].enabled = true;
    }
    sysState.layers = nextLayers;
    if (
      typeof luminosityMultiplier === 'number' &&
      Number.isFinite(luminosityMultiplier)
    ) {
      const hasBlueGiant = getUnlockedPlanetSlots(this.unlockedTechIds).has(6);
      const maxAllowed = hasBlueGiant
        ? 2.4
        : Math.max(1.0, STAR_SYSTEM_BASE_LUMINOSITY[targetSys]);
      sysState.luminosityMultiplier = Math.max(
        1.0,
        Math.min(maxAllowed, luminosityMultiplier),
      );
    }
    sysState.structurePoints = sysState.layers.reduce(
      (s, l) => s + l.structurePoints,
      0,
    );
    sysState.cellSails = sysState.layers.reduce((s, l) => s + l.cellPoints, 0);
    sysState.orbitPowerKw =
      (sysState.solarSails * DYSON_SAIL_POWER_KW +
        sysState.structurePoints * DYSON_STRUCTURE_POWER_KW +
        sysState.cellSails * DYSON_SAIL_POWER_KW) *
      sysState.luminosityMultiplier;
    this.syncLegacyDysonFields();
  }

  getDysonBySystem(): Record<StarSystemId, StarDysonState> {
    const out = {} as Record<StarSystemId, StarDysonState>;
    for (const sysId of STAR_SYSTEM_IDS) {
      const s = this.dysonBySystem[sysId];
      out[sysId] = {
        ...s,
        layers: s.layers.map((l) => ({ ...l })),
      };
    }
    return out;
  }

  getDysonLayers(starSystem?: StarSystemId): DysonShellLayerConfig[] {
    const sys = this.dysonBySystem[starSystem ?? this.getActiveStarSystem()];
    return (sys?.layers ?? this.dysonLayers).map((l) => ({ ...l }));
  }

  getDysonLuminosityMultiplier(starSystem?: StarSystemId): number {
    const sys = this.dysonBySystem[starSystem ?? this.getActiveStarSystem()];
    return sys?.luminosityMultiplier ?? this.dysonLuminosityMultiplier;
  }

  getInfiniteTechLevels(): Partial<Record<TechId, number>> {
    return { ...this.infiniteTechLevels };
  }

  getTotalUniverseMatrixUploaded(): number {
    return this.totalUniverseMatrixUploaded;
  }

  adjustMaterials(deltas: Partial<Record<ItemId, number>>): void {
    for (const [rawId, delta] of Object.entries(deltas)) {
      const itemId = rawId as ItemId;
      if (
        ITEMS_BY_ID[itemId] &&
        typeof delta === 'number' &&
        Number.isFinite(delta)
      ) {
        const next = Math.max(0, (this.warehouse[itemId] ?? 0) + delta);
        this.warehouse[itemId] = next <= 0.00001 ? 0 : next;
      }
    }
  }

  discardBackpackItem(itemId: ItemId, rawAmount: number): number {
    if (!ITEMS_BY_ID[itemId] || !Number.isFinite(rawAmount) || rawAmount <= 0) {
      return 0;
    }
    const available = Math.floor(this.warehouse[itemId] ?? 0);
    if (available <= 0) return 0;
    const removed = Math.min(available, Math.floor(rawAmount));
    if (removed <= 0) return 0;
    const left = (this.warehouse[itemId] ?? 0) - removed;
    this.warehouse[itemId] = left <= 0.00001 ? 0 : left;
    return removed;
  }

  setLogisticsVehicles(
    nodeId: string,
    kind: 'drone' | 'vessel' | 'warper' | 'bot',
    rawDelta: number,
  ): number {
    if (!Number.isFinite(rawDelta) || rawDelta === 0) return 0;
    const node = this.simNodes.get(nodeId);
    const state = this.nodeStates.get(nodeId);
    if (!node || !state) return 0;

    if (kind === 'bot') {
      const isStorageBox =
        node.buildingId === 'storage_mk1' || node.buildingId === 'storage_mk2';
      if (!isStorageBox) return 0;
      const current = state.botCount;
      if (rawDelta > 0) {
        const want = Math.floor(rawDelta);
        const space = Math.max(0, MAX_STORAGE_BOTS - current);
        const inBackpack = Math.floor(this.warehouse.logistics_bot ?? 0);
        const added = Math.min(want, space, inBackpack);
        if (added <= 0) return 0;
        const left = (this.warehouse.logistics_bot ?? 0) - added;
        this.warehouse.logistics_bot = left <= 0.00001 ? 0 : left;
        state.botCount = current + added;
        return added;
      }
      const wantRemove = Math.floor(-rawDelta);
      const headroom = Math.floor(this.getBackpackHeadroom('logistics_bot'));
      const removed = Math.min(wantRemove, current, headroom);
      if (removed <= 0) return 0;
      state.botCount = current - removed;
      this.warehouse.logistics_bot = (this.warehouse.logistics_bot ?? 0) + removed;
      return -removed;
    }

    const isPls = node.buildingId === 'planetary_logistics_station';
    const isIls = node.buildingId === 'interstellar_logistics_station';
    if (!isPls && !isIls) return 0;
    if ((kind === 'vessel' || kind === 'warper') && !isIls) return 0;

    const itemId: ItemId =
      kind === 'drone'
        ? 'logistics_drone'
        : kind === 'vessel'
          ? 'logistics_vessel'
          : 'space_warper';
    const maxCap =
      kind === 'drone'
        ? MAX_STATION_DRONES
        : kind === 'vessel'
          ? MAX_STATION_VESSELS
          : MAX_STATION_WARPERS;
    const current =
      kind === 'drone'
        ? state.droneCount
        : kind === 'vessel'
          ? state.vesselCount
          : state.warperCount;

    if (rawDelta > 0) {
      const want = Math.floor(rawDelta);
      const space = Math.max(0, maxCap - current);
      const inBackpack = Math.floor(this.warehouse[itemId] ?? 0);
      const added = Math.min(want, space, inBackpack);
      if (added <= 0) return 0;
      const left = (this.warehouse[itemId] ?? 0) - added;
      this.warehouse[itemId] = left <= 0.00001 ? 0 : left;
      if (kind === 'drone') {
        state.droneCount = current + added;
      } else if (kind === 'vessel') {
        state.vesselCount = current + added;
      } else {
        state.warperCount = current + added;
      }
      return added;
    }

    const wantRemove = Math.floor(-rawDelta);
    const headroom = Math.floor(this.getBackpackHeadroom(itemId));
    const removed = Math.min(wantRemove, current, headroom);
    if (removed <= 0) return 0;
    if (kind === 'drone') {
      state.droneCount = current - removed;
    } else if (kind === 'vessel') {
      state.vesselCount = current - removed;
    } else {
      state.warperCount = current - removed;
    }
    this.warehouse[itemId] = (this.warehouse[itemId] ?? 0) + removed;
    return -removed;
  }

  handMine(itemId: ItemId, amount: number): boolean {
    if (!SOLID_ORE_IDS.includes(itemId)) return false;
    if (!Number.isFinite(amount) || amount <= 0) return false;
    const clamped = Math.min(50, Math.floor(amount));
    const headroom = Math.floor(this.getBackpackHeadroom(itemId));
    const gain = Math.min(clamped, headroom);
    if (gain <= 0) return false;
    this.warehouse[itemId] = (this.warehouse[itemId] ?? 0) + gain;
    return true;
  }

  enqueueCraft(recipeId: RecipeId, rawCount: number): boolean {
    if (!Number.isFinite(rawCount) || Math.floor(rawCount) <= 0) return false;
    const unlocked = getUnlockedRecipes(this.unlockedTechIds);
    const plan = planRecursiveHandCraft(recipeId, rawCount, this.warehouse, unlocked);
    if (!plan.ok || plan.steps.length === 0) return false;

    const slotLimit = this.getBackpackSlotLimit();
    const buildingSlotLimit = this.getBuildingBagSlotLimit();

    // Verify resulting net output (including remaining net outputs of pending craftQueue) fits in partitioned Backpack / Building Bag slots
    const simulated: Partial<Record<ItemId, number>> = { ...this.warehouse };
    for (const [rawId, need] of Object.entries(plan.leafInputs)) {
      if (typeof need !== 'number' || need <= 0) continue;
      const itemId = rawId as ItemId;
      const left = Math.max(0, (simulated[itemId] ?? 0) - need);
      simulated[itemId] = left <= 0.00001 ? 0 : left;
    }
    for (const queued of this.craftQueue) {
      const qRecipe = RECIPES_BY_ID[queued.recipeId];
      if (!qRecipe) continue;
      const remaining = Math.max(0, queued.totalCount - queued.completedCount);
      if (remaining <= 0) continue;
      for (const outSlot of qRecipe.outputs) {
        const reserved = queued.reservedOutputs?.[outSlot.itemId] ?? 0;
        const net = Math.max(0, outSlot.amount * remaining - reserved);
        if (net > 0) {
          simulated[outSlot.itemId] = (simulated[outSlot.itemId] ?? 0) + net;
        }
      }
    }
    for (const [rawId, netAmt] of Object.entries(plan.netOutputs)) {
      if (typeof netAmt !== 'number' || netAmt <= 0) continue;
      const itemId = rawId as ItemId;
      const headroom = calcPartitionedSlotHeadroom(
        simulated,
        itemId,
        slotLimit,
        buildingSlotLimit,
      );
      if (headroom + 0.00001 < netAmt) {
        return false;
      }
      simulated[itemId] = (simulated[itemId] ?? 0) + netAmt;
    }
    if (
      calcMaterialBackpackUsedSlots(simulated) > slotLimit ||
      calcBuildingBagUsedSlots(simulated) > buildingSlotLimit
    ) {
      return false;
    }

    // Reserve leaf inputs immediately from Backpack
    for (const [rawId, need] of Object.entries(plan.leafInputs)) {
      if (typeof need !== 'number' || need <= 0) continue;
      const itemId = rawId as ItemId;
      const left = Math.max(0, (this.warehouse[itemId] ?? 0) - need);
      this.warehouse[itemId] = left <= 0.00001 ? 0 : left;
    }

    // Single-step direct craft: preserve legacy merge with identical non-batch tail
    if (plan.steps.length === 1) {
      const step = plan.steps[0];
      const recipe = RECIPES_BY_ID[step.recipeId];
      const durationSec = getHandCraftDurationSec(recipe);
      const tail = this.craftQueue[this.craftQueue.length - 1];
      if (tail && !tail.batchId && tail.recipeId === step.recipeId) {
        tail.totalCount += step.count;
      } else {
        this.craftJobSeq += 1;
        this.craftQueue.push({
          id: `craft-${this.craftJobSeq}`,
          recipeId: step.recipeId,
          totalCount: step.count,
          completedCount: 0,
          progressSec: 0,
          durationSec,
        });
      }
      return true;
    }

    // Multi-step recursive craft batch in topological order
    this.craftJobSeq += 1;
    const batchId = `batch-${this.craftJobSeq}`;
    for (let i = 0; i < plan.steps.length; i++) {
      const step = plan.steps[i];
      const stepRecipe = RECIPES_BY_ID[step.recipeId];
      const durationSec = getHandCraftDurationSec(stepRecipe);
      const hasResIn = Object.keys(step.stockInputs).length > 0;
      const hasResOut = Object.keys(step.reservedOutputs).length > 0;
      this.craftJobSeq += 1;
      this.craftQueue.push({
        id: `craft-${this.craftJobSeq}`,
        recipeId: step.recipeId,
        totalCount: step.count,
        completedCount: 0,
        progressSec: 0,
        durationSec,
        batchId,
        ...(i < plan.steps.length - 1 ? { isPrerequisite: true } : {}),
        ...(hasResIn ? { reservedInputs: { ...step.stockInputs } } : {}),
        ...(hasResOut ? { reservedOutputs: { ...step.reservedOutputs } } : {}),
      });
    }
    return true;
  }

  cancelCraft(jobId: string): boolean {
    const idx = this.craftQueue.findIndex((j) => j.id === jobId);
    if (idx === -1) return false;
    const target = this.craftQueue[idx];

    if (target.batchId) {
      const batchId = target.batchId;
      const remainingQueue: ManualCraftJob[] = [];
      for (const job of this.craftQueue) {
        if (job.batchId === batchId) {
          if (job.reservedInputs) {
            for (const [rawId, qty] of Object.entries(job.reservedInputs)) {
              if (typeof qty === 'number' && qty > 0) {
                const itemId = rawId as ItemId;
                this.warehouse[itemId] = (this.warehouse[itemId] ?? 0) + qty;
              }
            }
          }
        } else {
          remainingQueue.push(job);
        }
      }
      this.craftQueue = remainingQueue;
      return true;
    }

    const [removed] = this.craftQueue.splice(idx, 1);
    const recipe = RECIPES_BY_ID[removed.recipeId];
    const remaining = Math.max(0, removed.totalCount - removed.completedCount);
    if (recipe && remaining > 0) {
      for (const slot of recipe.inputs) {
        this.warehouse[slot.itemId] =
          (this.warehouse[slot.itemId] ?? 0) + slot.amount * remaining;
      }
    }
    return true;
  }

  transferStorageToBackpack(
    nodeId: string,
    itemId: ItemId,
    rawAmount: number,
  ): number {
    if (!Number.isFinite(rawAmount) || rawAmount <= 0) return 0;
    const node = this.simNodes.get(nodeId);
    const state = this.nodeStates.get(nodeId);
    if (!node || !state) return 0;
    const isTransferable =
      node.buildingId === 'storage_mk1' ||
      node.buildingId === 'storage_mk2' ||
      node.buildingId === 'fluid_tank' ||
      node.buildingId === 'planetary_logistics_station' ||
      node.buildingId === 'interstellar_logistics_station' ||
      node.buildingId === 'orbital_collector' ||
      node.buildingId === 'miner_mk2';
    if (!isTransferable) return 0;

    const rawStored = state.storage[itemId] ?? 0;
    const stored = Math.floor(rawStored);
    if (stored <= 0) return 0;

    const headroom = Math.floor(this.getBackpackHeadroom(itemId));
    const moved = Math.min(stored, Math.floor(rawAmount), headroom);
    if (moved <= 0) return 0;

    takeFromStorage(state, itemId, moved);
    // When withdrawing all available whole units, also purge any sub-unit (< 1)
    // fractional dust so the emptied item never lingers as a ghost icon or occupied slot.
    if (moved === stored) {
      const leftover = state.storage[itemId] ?? 0;
      if (leftover > 0 && leftover < 1) {
        delete state.storage[itemId];
        delete state.storageSprayPoints[itemId];
      }
    }
    this.warehouse[itemId] = (this.warehouse[itemId] ?? 0) + moved;
    return moved;
  }

  transferBackpackToStorage(
    nodeId: string,
    itemId: ItemId,
    rawAmount: number,
  ): number {
    if (!Number.isFinite(rawAmount) || rawAmount <= 0) return 0;
    const node = this.simNodes.get(nodeId);
    const state = this.nodeStates.get(nodeId);
    if (!node || !state) return 0;

    const inBackpack = Math.floor(this.warehouse[itemId] ?? 0);
    if (inBackpack <= 0) return 0;

    let headroom = 0;
    if (
      node.buildingId === 'storage_mk1' ||
      node.buildingId === 'storage_mk2' ||
      node.buildingId === 'fluid_tank'
    ) {
      headroom = Math.floor(this.getStorageHeadroom(node, state, itemId, true));
    } else if (
      node.buildingId === 'planetary_logistics_station' ||
      node.buildingId === 'interstellar_logistics_station'
    ) {
      headroom = Math.floor(this.getStationSlotHeadroom(node, state, itemId));
    } else {
      return 0;
    }

    const moved = Math.min(inBackpack, Math.floor(rawAmount), headroom);
    if (moved <= 0) return 0;

    const left = (this.warehouse[itemId] ?? 0) - moved;
    this.warehouse[itemId] = left <= 0.00001 ? 0 : left;
    state.storage[itemId] = (state.storage[itemId] ?? 0) + moved;
    return moved;
  }

  extractEdgeToBackpack(edgeId: string): {
    itemId: ItemId | null;
    moved: number;
    cleared: boolean;
  } {
    const edge = this.simEdges.get(edgeId);
    const eState = this.edgeStates.get(edgeId);
    if (!edge || !eState || edge.isVeinCoupling) {
      return { itemId: null, moved: 0, cleared: false };
    }

    const itemId = eState.inFlightItemId;
    const rawAmt = eState.inFlightAmount;
    if (!itemId || !ITEMS_BY_ID[itemId] || !Number.isFinite(rawAmt) || rawAmt <= 1e-5) {
      eState.inFlightItemId = null;
      eState.inFlightAmount = 0;
      eState.inFlightSprayPoints = 0;
      eState.leadProgress = 0;
      eState.sprayLevel = 0;
      return { itemId: null, moved: 0, cleared: false };
    }

    const whole = Math.floor(rawAmt);
    const headroom = Math.floor(this.getBackpackHeadroom(itemId));
    if (whole > 0 && headroom <= 0) {
      return { itemId, moved: 0, cleared: false };
    }

    const moved = Math.min(whole, headroom);
    if (moved > 0) {
      this.warehouse[itemId] = (this.warehouse[itemId] ?? 0) + moved;
    }

    if (moved >= whole) {
      eState.inFlightItemId = null;
      eState.inFlightAmount = 0;
      eState.inFlightSprayPoints = 0;
      eState.leadProgress = 0;
      eState.lastItemId = null;
      eState.sprayLevel = 0;
      eState.active = false;
      eState.blocked = false;
      eState.blockedReason = undefined;
      eState.expectedItemId = undefined;
      eState.smoothedFlowPerMin = 0;
      return { itemId, moved, cleared: true };
    }

    const remain = Math.max(0, rawAmt - moved);
    const ratio = rawAmt > 1e-6 ? remain / rawAmt : 0;
    eState.inFlightAmount = remain;
    eState.inFlightSprayPoints = Math.max(0, eState.inFlightSprayPoints * ratio);
    eState.sprayLevel =
      remain > 1e-5 ? sprayPointsToTier(eState.inFlightSprayPoints / remain) : 0;
    return { itemId, moved, cleared: false };
  }

  private stepCraftQueue(dtSec: number): void {
    let remainingDt = dtSec;
    while (this.craftQueue.length > 0 && remainingDt > 0) {
      const head = this.craftQueue[0];
      const recipe = RECIPES_BY_ID[head.recipeId];
      if (!recipe) {
        this.craftQueue.shift();
        continue;
      }

      const needSec = Math.max(0.001, head.durationSec - head.progressSec);
      if (remainingDt >= needSec) {
        remainingDt -= needSec;
        head.completedCount += 1;
        head.progressSec = 0;

        // Consume this cycle's inputs from head's reservedInputs escrow if tracked
        if (head.reservedInputs) {
          for (const inSlot of recipe.inputs) {
            const avail = head.reservedInputs[inSlot.itemId] ?? 0;
            const left = Math.max(0, avail - inSlot.amount);
            if (left <= 0) {
              delete head.reservedInputs[inSlot.itemId];
            } else {
              head.reservedInputs[inSlot.itemId] = left;
            }
          }
        }

        for (const outSlot of recipe.outputs) {
          let toWarehouse = outSlot.amount;
          const earmarked = head.reservedOutputs?.[outSlot.itemId] ?? 0;
          if (earmarked > 0 && head.reservedOutputs && head.batchId) {
            const toTransfer = Math.min(outSlot.amount, earmarked);
            const leftEar = earmarked - toTransfer;
            if (leftEar <= 0) {
              delete head.reservedOutputs[outSlot.itemId];
            } else {
              head.reservedOutputs[outSlot.itemId] = leftEar;
            }
            toWarehouse -= toTransfer;

            // Route earmarked intermediate directly into downstream batch job's reservedInputs
            let remTransfer = toTransfer;
            for (let j = 1; j < this.craftQueue.length && remTransfer > 0; j++) {
              const down = this.craftQueue[j];
              if (down.batchId !== head.batchId) continue;
              const downRecipe = RECIPES_BY_ID[down.recipeId];
              const downIn = downRecipe?.inputs.find((s) => s.itemId === outSlot.itemId);
              if (!downIn) continue;
              const downRemCycles = Math.max(0, down.totalCount - down.completedCount);
              const downTotalNeed = downIn.amount * downRemCycles;
              const downAlready = down.reservedInputs?.[outSlot.itemId] ?? 0;
              const downRoom = Math.max(0, downTotalNeed - downAlready);
              if (downRoom <= 0) continue;
              const give = Math.min(remTransfer, downRoom);
              if (!down.reservedInputs) down.reservedInputs = {};
              down.reservedInputs[outSlot.itemId] = downAlready + give;
              remTransfer -= give;
            }
            if (remTransfer > 0) {
              // Fallback: deposit any unallocated remainder to warehouse so nothing is ever lost
              toWarehouse += remTransfer;
            }
          }

          if (toWarehouse > 0) {
            this.warehouse[outSlot.itemId] =
              (this.warehouse[outSlot.itemId] ?? 0) + toWarehouse;
          }
        }

        if (head.completedCount >= head.totalCount) {
          this.craftQueue.shift();
        }
      } else {
        head.progressSec += remainingDt;
        remainingDt = 0;
      }
    }
  }

  getCraftQueue(): ManualCraftJob[] {
    return this.craftQueue.map((j) => ({
      ...j,
      ...(j.reservedInputs ? { reservedInputs: { ...j.reservedInputs } } : {}),
      ...(j.reservedOutputs ? { reservedOutputs: { ...j.reservedOutputs } } : {}),
    }));
  }

  getBackpackTotals(): Partial<Record<ItemId, number>> {
    const totals: Partial<Record<ItemId, number>> = {};
    for (const item of ITEMS_LIST) {
      const qty = Math.floor((this.warehouse[item.id] ?? 0) + 1e-6);
      if (qty > 0) {
        totals[item.id] = qty;
      }
    }
    return totals;
  }

  drainTechUnlockNotices(): TechUnlockedNotice[] {
    if (this.pendingTechUnlocks.length === 0) return [];
    const copy = this.pendingTechUnlocks;
    this.pendingTechUnlocks = [];
    return copy;
  }

  getSpeed(): number {
    return this.speed;
  }

  getTickCount(): number {
    return this.tickCount;
  }

  getSimTimeSec(): number {
    return this.simTimeSec;
  }

  getMaterials(): MaterialPool {
    const out = {} as MaterialPool;
    for (const key of BUILDING_MATERIAL_IDS) {
      out[key] = this.warehouse[key] ?? 0;
    }
    return out;
  }

  getUnlockedTechIds(): TechId[] {
    return [...this.unlockedTechIds];
  }

  getSolarSails(): number {
    return this.solarSails;
  }

  getDysonStructurePoints(): number {
    return this.dysonStructurePoints;
  }

  getDysonCellSails(): number {
    return this.dysonCellSails;
  }

  advanceRealTime(
    deltaMs: number,
    nowMs: () => number = () => Date.now(),
  ): number {
    if (this.speed <= 0 || !Number.isFinite(deltaMs) || deltaMs <= 0) {
      return 0;
    }

    const start = nowMs();
    const clampedDeltaSec = Math.min(deltaMs, 250) / 1000;
    this.accumulatorSec += clampedDeltaSec * this.speed;

    let steps = 0;
    while (
      this.accumulatorSec >= this.fixedStepSec &&
      steps < this.maxSubStepsPerFrame
    ) {
      this.stepOnce(this.fixedStepSec);
      this.accumulatorSec -= this.fixedStepSec;
      steps++;
    }

    if (
      steps === this.maxSubStepsPerFrame &&
      this.accumulatorSec > this.fixedStepSec
    ) {
      this.accumulatorSec = 0;
    }

    if (steps > 0) {
      const elapsed = Math.max(0, nowMs() - start);
      this.lastTickDurationMs =
        this.lastTickDurationMs === 0
          ? elapsed
          : this.lastTickDurationMs * 0.8 + elapsed * 0.2;
    }

    return steps;
  }

  settleOfflineDelta(
    elapsedMs: number,
    maxStepsOverride?: number,
  ): OfflineSettlementResult {
    if (this.speed <= 0 || !Number.isFinite(elapsedMs) || elapsedMs <= 0) {
      return { ticksSimulated: 0, simulatedSeconds: 0, clamped: false };
    }

    const maxSteps = maxStepsOverride ?? this.maxOfflineSteps;
    const desiredTicks = Math.floor(
      ((elapsedMs / 1000) * this.speed) / this.fixedStepSec,
    );
    const ticksToRun = Math.min(desiredTicks, maxSteps);

    for (let i = 0; i < ticksToRun; i++) {
      this.stepOnce(this.fixedStepSec);
    }

    return {
      ticksSimulated: ticksToRun,
      simulatedSeconds: ticksToRun * this.fixedStepSec,
      clamped: desiredTicks > maxSteps,
    };
  }

  /**
   * Single deterministic factory simulation tick.
   */
  stepOnce(dtSec: number): void {
    if (!Number.isFinite(dtSec) || dtSec <= 0) return;
    this.tickCount += 1;
    this.simTimeSec += dtSec;

    const emaAlpha = Math.min(1, dtSec * 3.2);
    const unlockedRecipes = getUnlockedRecipes(this.unlockedTechIds);
    const miningBonus = getEffectiveMiningMultiplier(
      this.unlockedTechIds,
      this.infiniteTechLevels,
    );
    const maxBeltStack = getMaxBeltStack(this.unlockedTechIds);
    const rayTransmissionEff = getRayTransmissionEfficiency(
      this.infiniteTechLevels,
    );

    // Tick production & consumption accumulators
    const tickGlobalProd = new Map<ItemId, number>();
    const tickGlobalCons = new Map<ItemId, number>();
    const tickBoardProd = new Map<string, Map<ItemId, number>>();
    const tickBoardCons = new Map<string, Map<ItemId, number>>();

    const recordProd = (boardId: string, itemId: ItemId, amount: number): void => {
      if (amount <= 0) return;
      tickGlobalProd.set(itemId, (tickGlobalProd.get(itemId) ?? 0) + amount);
      let bMap = tickBoardProd.get(boardId);
      if (!bMap) {
        bMap = new Map<ItemId, number>();
        tickBoardProd.set(boardId, bMap);
      }
      bMap.set(itemId, (bMap.get(itemId) ?? 0) + amount);
    };

    const recordCons = (boardId: string, itemId: ItemId, amount: number): void => {
      if (amount <= 0) return;
      tickGlobalCons.set(itemId, (tickGlobalCons.get(itemId) ?? 0) + amount);
      let bMap = tickBoardCons.get(boardId);
      if (!bMap) {
        bMap = new Map<ItemId, number>();
        tickBoardCons.set(boardId, bMap);
      }
      bMap.set(itemId, (bMap.get(itemId) ?? 0) + amount);
    };

    // ---------------------------------------------------------
    // Stage 1: Per-Star-System Dyson Swarm/Shell & 4-Tier Per-Planet Power Grid
    // ---------------------------------------------------------
    for (const sysId of STAR_SYSTEM_IDS) {
      const sysDyson = this.dysonBySystem[sysId];
      if (sysDyson.solarSails > 0) {
        sysDyson.solarSails *= Math.exp(
          (-dtSec * Math.LN2) / DYSON_SAIL_HALF_LIFE_SEC,
        );
        if (sysDyson.solarSails < 0.0001) sysDyson.solarSails = 0;
      }

      const totalStructPoints = sysDyson.layers.reduce(
        (sum, l) => sum + l.structurePoints,
        0,
      );
      const totalCellPoints = sysDyson.layers.reduce(
        (sum, l) => sum + l.cellPoints,
        0,
      );
      sysDyson.structurePoints = totalStructPoints;
      sysDyson.cellSails = totalCellPoints;

      const shellCapacity = totalStructPoints * DYSON_SAILS_PER_STRUCTURE;
      const absorbCapPerMin =
        DYSON_ABSORB_BASE_PER_MIN +
        DYSON_ABSORB_PER_STRUCTURE_PER_MIN * totalStructPoints;
      sysDyson.absorbRatePerMin = absorbCapPerMin;

      if (sysDyson.solarSails > 0 && totalCellPoints < shellCapacity) {
        const maxAbsorb = (absorbCapPerMin / 60) * dtSec;
        const absorbed = Math.min(
          sysDyson.solarSails,
          shellCapacity - totalCellPoints,
          maxAbsorb,
        );
        if (absorbed > 0) {
          sysDyson.solarSails = Math.max(0, sysDyson.solarSails - absorbed);
          const eligibleEnabled = sysDyson.layers.filter(
            (l) =>
              l.enabled &&
              l.structurePoints > 0 &&
              l.structurePoints * DYSON_SAILS_PER_STRUCTURE - l.cellPoints > 1e-5,
          );
          const eligible =
            eligibleEnabled.length > 0
              ? eligibleEnabled
              : sysDyson.layers.filter(
                  (l) =>
                    l.structurePoints > 0 &&
                    l.structurePoints * DYSON_SAILS_PER_STRUCTURE - l.cellPoints > 1e-5,
                );
          let remainingAbsorb = absorbed;
          const totalWeight = eligible.reduce((s, l) => s + l.structurePoints, 0);
          if (totalWeight > 0) {
            for (const layer of eligible) {
              const room = Math.max(
                0,
                layer.structurePoints * DYSON_SAILS_PER_STRUCTURE - layer.cellPoints,
              );
              const share = Math.min(
                room,
                remainingAbsorb,
                absorbed * (layer.structurePoints / totalWeight),
              );
              layer.cellPoints += share;
              remainingAbsorb = Math.max(0, remainingAbsorb - share);
            }
            if (remainingAbsorb > 1e-6) {
              for (const layer of eligible) {
                const room = Math.max(
                  0,
                  layer.structurePoints * DYSON_SAILS_PER_STRUCTURE - layer.cellPoints,
                );
                const extra = Math.min(room, remainingAbsorb);
                layer.cellPoints += extra;
                remainingAbsorb = Math.max(0, remainingAbsorb - extra);
                if (remainingAbsorb <= 1e-6) break;
              }
            }
          }
          sysDyson.cellSails = sysDyson.layers.reduce(
            (sum, l) => sum + l.cellPoints,
            0,
          );
        }
      }

      sysDyson.orbitPowerKw =
        (sysDyson.solarSails * DYSON_SAIL_POWER_KW +
          sysDyson.structurePoints * DYSON_STRUCTURE_POWER_KW +
          sysDyson.cellSails * DYSON_SAIL_POWER_KW) *
        sysDyson.luminosityMultiplier;
    }
    this.syncLegacyDysonFields();

    interface DischargeExchangerCandidate {
      node: InternalSimNode;
      state: NodeSimState;
      inSlot: SlotBuffer;
      outSlot: SlotBuffer;
      sprayTier: ProliferatorTier;
      maxUnits: number;
      capKw: number;
    }

    interface FuelPlantCandidate {
      node: InternalSimNode;
      state: NodeSimState;
      buf: SlotBuffer;
      fuelItem: ItemId;
      clearWhenEmpty: boolean;
      sprayTier: ProliferatorTier;
      maxBurnUnits: number;
      availFrac: number;
      capKw: number;
    }

    interface BoardPowerAcc {
      cleanGenKw: number;
      genKw: number;
      reqKw: number;
      dischargeExchangers: DischargeExchangerCandidate[];
      totalExcDisCapKw: number;
      fuelPlants: FuelPlantCandidate[];
      totalFuelCapKw: number;
      accNodes: InternalSimNode[];
      accStoredKj: number;
      accCapacityKj: number;
      accNetKw: number;
    }

    const boardAccum = new Map<string, BoardPowerAcc>();
    const ensureBoardAcc = (boardId: string): BoardPowerAcc => {
      let entry = boardAccum.get(boardId);
      if (!entry) {
        entry = {
          cleanGenKw: 0,
          genKw: 0,
          reqKw: 0,
          dischargeExchangers: [],
          totalExcDisCapKw: 0,
          fuelPlants: [],
          totalFuelCapKw: 0,
          accNodes: [],
          accStoredKj: 0,
          accCapacityKj: 0,
          accNetKw: 0,
        };
        boardAccum.set(boardId, entry);
      }
      return entry;
    };

    if (this.activeBoardId) {
      ensureBoardAcc(this.activeBoardId);
    }
    for (const boardId of this.boardMeta.keys()) {
      ensureBoardAcc(boardId);
    }

    const enabledReceivers: InternalSimNode[] = [];
    const activeChargingExchangers: Array<{
      node: InternalSimNode;
      maxRatedKw: number;
    }> = [];

    for (const node of this.simNodes.values()) {
      const bAcc = ensureBoardAcc(node.boardId);
      const state = this.nodeStates.get(node.id);
      if (!state) continue;
      state.boxBotMovedTick = 0;

      if (!node.enabled) {
        state.powerKw = 0;
        state.loadRatio = 0;
        state.status = 'HALT';
        state.monitorAlarm = false;
        state.smoothedOutputPerMin = 0;
        state.missingMatrices = [];
        continue;
      }

      const def = BUILDINGS_BY_ID[node.buildingId];
      if (!def) continue;

      switch (node.buildingId) {
        case 'landing_pod': {
          state.powerKw = LANDING_POD_POWER_KW;
          state.loadRatio = 1;
          state.status = 'RUN';
          bAcc.cleanGenKw += LANDING_POD_POWER_KW;
          break;
        }
        case 'wind_turbine': {
          state.powerKw = def.powerKw;
          state.loadRatio = 1;
          state.status = 'RUN';
          bAcc.cleanGenKw += def.powerKw;
          break;
        }
        case 'solar_panel': {
          const solarMult = this.getBoardSolarMultiplier(node.boardId);
          const gen = def.powerKw * node.stackCount * solarMult;
          state.powerKw = gen;
          state.loadRatio = 1;
          state.status = 'RUN';
          bAcc.cleanGenKw += gen;
          break;
        }
        case 'magma_fissure': {
          state.powerKw = 0;
          state.loadRatio = 1;
          state.status = 'RUN';
          break;
        }
        case 'geothermal_power_plant': {
          const stack = Math.max(1, node.stackCount);
          const incoming = this.incomingEdgesByTarget.get(node.id) ?? [];
          const fissureEdge = incoming.find((e) => {
            const src = this.simNodes.get(e.source);
            return Boolean(src && src.buildingId === 'magma_fissure' && src.enabled);
          });
          if (fissureEdge) {
            const fissure = this.simNodes.get(fissureEdge.source);
            const strength = Math.max(0.1, fissure?.geothermalStrength ?? 1.0);
            const gen = GEOTHERMAL_BASE_POWER_KW * strength * stack;
            state.powerKw = gen;
            state.loadRatio = 1;
            state.standby = false;
            state.status = 'RUN';
            bAcc.cleanGenKw += gen;
            const eState = this.edgeStates.get(fissureEdge.id);
            if (eState) {
              eState.active = true;
              eState.blocked = false;
              eState.sorterCount = 0;
              eState.sorterCapPerMin = null;
              eState.sorterBottlenecked = false;
            }
          } else {
            state.powerKw = 0;
            state.loadRatio = 0;
            state.standby = false;
            state.status = 'STARVED';
          }
          break;
        }
        case 'thermal_power_plant': {
          const fuelBuf = state.inputs['in-0'];
          const stack = Math.max(1, node.stackCount);
          if (
            fuelBuf &&
            fuelBuf.itemId &&
            isThermalFuel(fuelBuf.itemId) &&
            fuelBuf.amount > 0.00001
          ) {
            const burnedItem = fuelBuf.itemId;
            const sprayTier = getSlotSprayTier(fuelBuf);
            const extraBonus =
              sprayTier !== 0 ? PROLIFERATOR_SPECS[sprayTier].extraBonus : 0;
            const maxGenKw = THERMAL_PLANT_POWER_KW * (1 + extraBonus) * stack;
            const baseBurnPerMin =
              (ITEMS_BY_ID[burnedItem].fuelBurnRatePerMin ?? 5) * stack;
            const maxBurnUnits = (baseBurnPerMin / 60) * dtSec;
            const availFrac =
              maxBurnUnits > 0 ? Math.min(1, fuelBuf.amount / maxBurnUnits) : 0;
            const capKw = maxGenKw * availFrac;
            bAcc.fuelPlants.push({
              node,
              state,
              buf: fuelBuf,
              fuelItem: burnedItem,
              clearWhenEmpty: true,
              sprayTier,
              maxBurnUnits,
              availFrac,
              capKw,
            });
            bAcc.totalFuelCapKw += capKw;
          } else {
            state.powerKw = 0;
            state.loadRatio = 0;
            state.standby = false;
            state.activeSprayTier = 0;
            state.status = 'STARVED';
            state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
          }
          break;
        }
        case 'mini_fusion_plant': {
          const rodBuf = state.inputs['in-0'];
          const stack = Math.max(1, node.stackCount);
          if (
            rodBuf &&
            rodBuf.itemId === 'deuteron_fuel_rod' &&
            rodBuf.amount > 0.00001
          ) {
            const sprayTier = getSlotSprayTier(rodBuf);
            const extraBonus =
              sprayTier !== 0 ? PROLIFERATOR_SPECS[sprayTier].extraBonus : 0;
            const maxGenKw = MINI_FUSION_POWER_KW * (1 + extraBonus) * stack;
            const maxBurnUnits = ((MINI_FUSION_BURN_PER_MIN * stack) / 60) * dtSec;
            const availFrac =
              maxBurnUnits > 0 ? Math.min(1, rodBuf.amount / maxBurnUnits) : 0;
            const capKw = maxGenKw * availFrac;
            bAcc.fuelPlants.push({
              node,
              state,
              buf: rodBuf,
              fuelItem: 'deuteron_fuel_rod',
              clearWhenEmpty: false,
              sprayTier,
              maxBurnUnits,
              availFrac,
              capKw,
            });
            bAcc.totalFuelCapKw += capKw;
          } else {
            state.powerKw = 0;
            state.loadRatio = 0;
            state.standby = false;
            state.activeSprayTier = 0;
            state.status = 'STARVED';
            state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
          }
          break;
        }
        case 'artificial_star': {
          const rodBuf = state.inputs['in-0'];
          const stack = Math.max(1, node.stackCount);
          if (
            rodBuf &&
            rodBuf.itemId === 'antimatter_fuel_rod' &&
            rodBuf.amount > 0.00001
          ) {
            const sprayTier = getSlotSprayTier(rodBuf);
            const speedBonus =
              sprayTier !== 0 ? PROLIFERATOR_SPECS[sprayTier].speedBonus : 0;
            const maxGenKw = ARTIFICIAL_STAR_POWER_KW * (1 + speedBonus) * stack;
            const maxBurnUnits =
              ((ARTIFICIAL_STAR_BURN_PER_MIN * (1 + speedBonus) * stack) / 60) *
              dtSec;
            const availFrac =
              maxBurnUnits > 0 ? Math.min(1, rodBuf.amount / maxBurnUnits) : 0;
            const capKw = maxGenKw * availFrac;
            bAcc.fuelPlants.push({
              node,
              state,
              buf: rodBuf,
              fuelItem: 'antimatter_fuel_rod',
              clearWhenEmpty: false,
              sprayTier,
              maxBurnUnits,
              availFrac,
              capKw,
            });
            bAcc.totalFuelCapKw += capKw;
          } else {
            state.powerKw = 0;
            state.loadRatio = 0;
            state.standby = false;
            state.activeSprayTier = 0;
            state.status = 'STARVED';
            state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
          }
          break;
        }
        case 'ray_receiver': {
          enabledReceivers.push(node);
          break;
        }
        case 'accumulator_node': {
          bAcc.accNodes.push(node);
          break;
        }
        case 'energy_exchanger': {
          const mode = node.exchangerMode ?? 'standby';
          const stack = Math.max(1, node.stackCount);
          const inSlot = state.inputs['in-0'];
          const outSlot = state.outputs['out-0'];
          state.standby = false;
          if (mode === 'discharge') {
            if (!outSlot || outSlot.capacity - outSlot.amount <= 0.001) {
              state.powerKw = 0;
              state.loadRatio = 0;
              state.activeSprayTier = 0;
              state.status = 'BLOCKED';
              state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
            } else if (!inSlot || inSlot.itemId !== 'accumulator_full' || inSlot.amount <= 0.00001) {
              state.powerKw = 0;
              state.loadRatio = 0;
              state.activeSprayTier = 0;
              state.status = 'STARVED';
              state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
            } else {
              const sprayTier = getSlotSprayTier(inSlot);
              const speedBonus =
                sprayTier !== 0 ? PROLIFERATOR_SPECS[sprayTier].speedBonus : 0;
              const ratedPowerKw =
                ENERGY_EXCHANGER_POWER_KW * (1 + speedBonus) * stack;
              const maxUnits = Math.min(
                inSlot.amount,
                outSlot.capacity - outSlot.amount,
                (ratedPowerKw / ACCUMULATOR_CAPACITY_KJ) * dtSec,
              );
              const capKw = (maxUnits * ACCUMULATOR_CAPACITY_KJ) / dtSec;
              bAcc.dischargeExchangers.push({
                node,
                state,
                inSlot,
                outSlot,
                sprayTier,
                maxUnits,
                capKw,
              });
              bAcc.totalExcDisCapKw += capKw;
            }
          } else if (mode === 'charge') {
            if (!outSlot || outSlot.capacity - outSlot.amount <= 0.001) {
              state.powerKw = 0;
              state.loadRatio = 0;
              state.activeSprayTier = 0;
              state.status = 'BLOCKED';
              state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
            } else if (!inSlot || inSlot.itemId !== 'accumulator' || inSlot.amount <= 0.00001) {
              state.powerKw = 0;
              state.loadRatio = 0;
              state.activeSprayTier = 0;
              state.status = 'STARVED';
              state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
            } else {
              const sprayTier = getSlotSprayTier(inSlot);
              const speedBonus =
                sprayTier !== 0 ? PROLIFERATOR_SPECS[sprayTier].speedBonus : 0;
              const maxRatedKw =
                ENERGY_EXCHANGER_POWER_KW * (1 + speedBonus) * stack;
              const maxPotential = Math.min(
                inSlot.amount,
                outSlot.capacity - outSlot.amount,
                (maxRatedKw / ACCUMULATOR_CAPACITY_KJ) * dtSec,
              );
              const reqKw = (maxPotential * ACCUMULATOR_CAPACITY_KJ) / dtSec;
              state.powerKw = -reqKw;
              state.activeSprayTier = sprayTier;
              bAcc.reqKw += reqKw;
              activeChargingExchangers.push({ node, maxRatedKw });
            }
          } else {
            state.powerKw = 0;
            state.loadRatio = 0;
            state.activeSprayTier = 0;
            state.status = 'IDLE';
            state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
          }
          break;
        }
        case 'storage_mk1':
        case 'storage_mk2': {
          const hasBotFeature =
            node.storageSyncMaterials === true ||
            node.storageRecycleOverflow === true ||
            (node.boxLogisticsMode !== undefined &&
              node.boxLogisticsMode !== 'none' &&
              Boolean(node.boxLogisticsItem));
          if (hasBotFeature && state.botCount > 0) {
            let hasWork = false;
            if (node.storageSyncMaterials === true) {
              for (const [rawId, rawAmt] of Object.entries(state.storage)) {
                if (typeof rawAmt !== 'number' || rawAmt <= 1e-5) continue;
                if (this.getAutoSyncBackpackHeadroom(rawId as ItemId) > 1e-5) {
                  hasWork = true;
                  break;
                }
              }
            }
            if (!hasWork && node.storageRecycleOverflow === true) {
              for (const [rawId, rawQuota] of Object.entries(this.backpackQuotas)) {
                const itemId = rawId as ItemId;
                if (typeof rawQuota !== 'number' || !Number.isFinite(rawQuota)) continue;
                if (
                  (this.warehouse[itemId] ?? 0) > rawQuota + 1e-5 &&
                  this.canStorageRecycleItem(node, state, itemId) &&
                  this.getStorageHeadroom(node, state, itemId, false) > 1e-5
                ) {
                  hasWork = true;
                  break;
                }
              }
            }
            if (
              !hasWork &&
              node.boxLogisticsMode &&
              node.boxLogisticsMode !== 'none' &&
              node.boxLogisticsItem
            ) {
              if (
                node.boxLogisticsMode === 'supply' &&
                (state.storage[node.boxLogisticsItem] ?? 0) > 1e-5
              ) {
                hasWork = true;
              } else if (
                node.boxLogisticsMode === 'demand' &&
                this.getStorageHeadroom(node, state, node.boxLogisticsItem, false) > 1e-5
              ) {
                hasWork = true;
              }
            }
            const req = hasWork ? STORAGE_BOT_ACTIVE_KW : STORAGE_BOT_STANDBY_KW;
            state.powerKw = -req;
            state.standby = !hasWork;
            bAcc.reqKw += req;
          } else {
            state.powerKw = 0;
            state.standby = false;
          }
          break;
        }
        case 'planetary_logistics_station': {
          const load = Math.max(0, Math.min(1, state.logisticsLoadRatio));
          const req = PLS_STANDBY_KW + (PLS_MAX_KW - PLS_STANDBY_KW) * load;
          state.powerKw = -req;
          state.standby = load <= 0.001;
          bAcc.reqKw += req;
          break;
        }
        case 'interstellar_logistics_station': {
          const load = Math.max(0, Math.min(1, state.logisticsLoadRatio));
          const req = ILS_STANDBY_KW + (ILS_MAX_KW - ILS_STANDBY_KW) * load;
          state.powerKw = -req;
          state.standby = load <= 0.001;
          bAcc.reqKw += req;
          break;
        }
        default: {
          if (def.powerKw < 0) {
            const readiness = this.assessConsumerWorkReadiness(
              node,
              state,
              unlockedRecipes,
            );
            const baseReq = Math.abs(def.powerKw) * Math.max(1, node.stackCount);
            const overclockPowerMult =
              node.buildingId === 'miner_mk2'
                ? Math.pow(
                    Math.max(1, Math.min(3, node.minerOverclockRatio ?? 1)),
                    2,
                  )
                : 1;
            const req = readiness.active
              ? baseReq * overclockPowerMult * readiness.prolifPowerMult
              : baseReq * STANDBY_POWER_RATIO;
            state.powerKw = -req;
            state.standby = !readiness.active;
            bAcc.reqKw += req;
          } else {
            state.powerKw = 0;
            state.standby = false;
          }
          break;
        }
      }
    }

    // Allocate per-star-system Dyson Swarm/Shell power to enabled Ray Receivers
    // (power mode adds to Tier-1 cleanGenKw; graviton lens Mk.III boost calibrated to vanilla 4.0x)
    let rayReceivedKw = 0;
    if (enabledReceivers.length > 0) {
      const photonUnlocked = isReceiverPhotonUnlocked(this.unlockedTechIds);
      const receiverMaxDrawKw =
        RAY_RECEIVER_MAX_OUT_KW / Math.max(0.1, rayTransmissionEff);

      const receiversBySystem = new Map<StarSystemId, InternalSimNode[]>();
      for (const rec of enabledReceivers) {
        const sysId = this.getBoardStarSystem(rec.boardId);
        const list = receiversBySystem.get(sysId) ?? [];
        list.push(rec);
        receiversBySystem.set(sysId, list);
      }

      for (const [sysId, sysReceivers] of receiversBySystem.entries()) {
        const sysOrbitPowerKw = this.dysonBySystem[sysId]?.orbitPowerKw ?? 0;
        const hasDysonPower = sysOrbitPowerKw > 0.1;

        interface ActiveReceiverEntry {
          node: InternalSimNode;
          state: NodeSimState;
          stack: number;
          isPhoton: boolean;
          hasLens: boolean;
          lensBoost: number;
        }
        const activeEntries: ActiveReceiverEntry[] = [];
        let totalMaxDraw = 0;

        for (const rec of sysReceivers) {
          const state = this.nodeStates.get(rec.id);
          if (!state) continue;
          const stack = Math.max(1, rec.stackCount);
          const isPhoton = rec.receiverMode === 'photon' && photonUnlocked;

          if (isPhoton) {
            const outSlot = state.outputs['out-0'];
            if (!outSlot || outSlot.capacity - outSlot.amount <= 0.001) {
              state.powerKw = 0;
              state.status = 'BLOCKED';
              state.activeItemId = 'critical_photon';
              state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
              continue;
            }
            const lensSlot = state.inputs['in-0'];
            const hasLens = Boolean(
              hasDysonPower &&
                lensSlot &&
                lensSlot.itemId === 'graviton_lens' &&
                lensSlot.amount > 1e-5,
            );
            const lensSprayTier = hasLens ? getSlotSprayTier(lensSlot) : 0;
            state.activeSprayTier = lensSprayTier;
            const lensBoost = hasLens
              ? lensSprayTier !== 0
                ? 2 * (1 + PROLIFERATOR_SPECS[lensSprayTier].speedBonus)
                : 2
              : 1;
            totalMaxDraw += RAY_RECEIVER_PHOTON_DRAW_KW * lensBoost * stack;
            activeEntries.push({
              node: rec,
              state,
              stack,
              isPhoton: true,
              hasLens,
              lensBoost,
            });
          } else {
            const lensSlot = state.inputs['in-0'];
            const hasLens = Boolean(
              hasDysonPower &&
                lensSlot &&
                lensSlot.itemId === 'graviton_lens' &&
                lensSlot.amount > 1e-5,
            );
            const lensSprayTier = hasLens ? getSlotSprayTier(lensSlot) : 0;
            state.activeSprayTier = lensSprayTier;
            const lensBoost = hasLens
              ? lensSprayTier !== 0
                ? 2 * (1 + PROLIFERATOR_SPECS[lensSprayTier].speedBonus)
                : 2
              : 1;
            totalMaxDraw += receiverMaxDrawKw * lensBoost * stack;
            activeEntries.push({
              node: rec,
              state,
              stack,
              isPhoton: false,
              hasLens,
              lensBoost,
            });
          }
        }

        const ratio =
          hasDysonPower && totalMaxDraw > 0
            ? Math.min(1, sysOrbitPowerKw / totalMaxDraw)
            : 0;

        for (const entry of activeEntries) {
          const { node: rec, state, stack, isPhoton, hasLens, lensBoost } = entry;
          if (hasDysonPower && hasLens) {
            const lensSlot = state.inputs['in-0'];
            if (lensSlot && lensSlot.amount > 1e-5) {
              const { taken: lensTake } = takeFromSlot(
                lensSlot,
                ((RAY_RECEIVER_LENS_BURN_PER_MIN * stack) / 60) * dtSec,
                false,
              );
              recordCons(rec.boardId, 'graviton_lens', lensTake);
            }
          }

          if (isPhoton) {
            state.powerKw = 0;
            state.activeItemId = 'critical_photon';
            const outSlot = state.outputs['out-0'];
            if (!hasDysonPower || !outSlot) {
              state.status = 'IDLE';
              state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
            } else {
              const rawProd =
                ((RAY_RECEIVER_PHOTON_RATE_PER_MIN * lensBoost * stack * ratio) /
                  60) *
                dtSec;
              const produced = addToSlot(outSlot, 'critical_photon', rawProd, 0);
              if (produced > 0) {
                recordProd(rec.boardId, 'critical_photon', produced);
              }
              state.status = produced > 0 ? 'RUN' : 'IDLE';
              state.smoothedOutputPerMin +=
                ((produced / dtSec) * 60 - state.smoothedOutputPerMin) * emaAlpha;
            }
          } else {
            const genKw = RAY_RECEIVER_MAX_OUT_KW * lensBoost * stack * ratio;
            state.powerKw = genKw;
            state.status = hasDysonPower && genKw > 1 ? 'RUN' : 'IDLE';
            state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
            rayReceivedKw += genKw;
            ensureBoardAcc(rec.boardId).cleanGenKw += genKw;
          }
        }
      }
    }
    this.rayReceivedKw = rayReceivedKw;

    // Resolve 4-tier per-planet power settlement:
    // Tier 1: cleanGenKw -> Tier 2: energy_exchanger discharge -> Tier 3: throttled fuel plants -> Tier 4: accumulator_node
    this.boardsPower = {};
    this.boardEta.clear();

    for (const [boardId, bAcc] of boardAccum.entries()) {
      // Tier 2: Discharging energy exchangers cover deficit D1 before fuel plants burn
      const d1 = Math.max(0, bAcc.reqKw - bAcc.cleanGenKw);
      const uExc =
        bAcc.totalExcDisCapKw > 0.001
          ? Math.min(1, d1 / bAcc.totalExcDisCapKw)
          : 0;
      const actualExcDisKw = bAcc.totalExcDisCapKw * uExc;

      for (const entry of bAcc.dischargeExchangers) {
        const processed = entry.maxUnits * uExc;
        if (processed > 1e-12) {
          const { taken, avgSprayPoints } = takeFromSlot(
            entry.inSlot,
            processed,
            false,
          );
          addToSlot(entry.outSlot, 'accumulator', taken, avgSprayPoints);
          recordCons(boardId, 'accumulator_full', taken);
          recordProd(boardId, 'accumulator', taken);
          entry.state.smoothedOutputPerMin +=
            ((taken / dtSec) * 60 - entry.state.smoothedOutputPerMin) * emaAlpha;
        } else {
          entry.state.smoothedOutputPerMin +=
            (0 - entry.state.smoothedOutputPerMin) * emaAlpha;
        }
        entry.state.powerKw = entry.capKw;
        entry.state.loadRatio = uExc;
        entry.state.activeSprayTier = entry.sprayTier;
        entry.state.activeItemId = 'accumulator_full';
        entry.state.status = uExc > 1e-5 ? 'RUN' : 'IDLE';
      }

      // Compute non-full accumulator_node charge headroom for Tier 3 & Tier 4
      let accChargeRoomKw = 0;
      const accChargeCandidates: Array<{
        node: InternalSimNode;
        state: NodeSimState;
        capKw: number;
      }> = [];
      for (const accNode of bAcc.accNodes) {
        const st = this.nodeStates.get(accNode.id);
        if (!st) continue;
        const maxCapKj = ACCUMULATOR_CAPACITY_KJ * Math.max(1, accNode.stackCount);
        const maxPowKw = ACCUMULATOR_MAX_POWER_KW * Math.max(1, accNode.stackCount);
        const roomKj = Math.max(0, maxCapKj - st.energyKj);
        const capKw = roomKj > 0.001 ? Math.min(maxPowKw, roomKj / dtSec) : 0;
        if (capKw > 0) {
          accChargeRoomKw += capKw;
          accChargeCandidates.push({ node: accNode, state: st, capKw });
        }
      }

      // Tier 3: Fuel power plants throttle proportionally to remaining deficit D2 (strictly 0 burn when D2 === 0)
      const cleanSurplus = Math.max(0, bAcc.cleanGenKw - bAcc.reqKw);
      const accChargeNeedFromFuel = Math.max(0, accChargeRoomKw - cleanSurplus);
      const d2 = Math.max(0, d1 - actualExcDisKw) + accChargeNeedFromFuel;
      const uFuel =
        bAcc.totalFuelCapKw > 0.001
          ? Math.min(1, d2 / bAcc.totalFuelCapKw)
          : 0;

      for (const entry of bAcc.fuelPlants) {
        const burnUnits = entry.maxBurnUnits * entry.availFrac * uFuel;
        if (burnUnits > 1e-12) {
          const { taken } = takeFromSlot(
            entry.buf,
            burnUnits,
            entry.clearWhenEmpty,
          );
          recordCons(boardId, entry.fuelItem, taken);
          entry.state.smoothedOutputPerMin +=
            ((taken / dtSec) * 60 - entry.state.smoothedOutputPerMin) * emaAlpha;
        } else {
          entry.state.smoothedOutputPerMin +=
            (0 - entry.state.smoothedOutputPerMin) * emaAlpha;
        }
        entry.state.powerKw = entry.capKw;
        entry.state.loadRatio = uFuel;
        entry.state.standby = false;
        entry.state.activeSprayTier = entry.sprayTier;
        entry.state.activeItemId = entry.fuelItem;
        entry.state.status = 'RUN';
      }

      // Total available generation capacity on this board before accumulator peak shaving
      bAcc.genKw = bAcc.cleanGenKw + bAcc.totalExcDisCapKw + bAcc.totalFuelCapKw;

      // Tier 4: Accumulator_node peak shaving (discharge on deficit, charge on real non-idle surplus)
      if (bAcc.accNodes.length > 0) {
        const gridDeficit = bAcc.reqKw - bAcc.genKw;
        const chargeSurplus =
          bAcc.cleanGenKw + actualExcDisKw + bAcc.totalFuelCapKw - bAcc.reqKw;

        if (gridDeficit > 0.001) {
          // Discharge stored energy to cover power deficit
          let totalAvailKw = 0;
          const availPerNode: Array<{
            node: InternalSimNode;
            state: NodeSimState;
            availKw: number;
          }> = [];
          for (const accNode of bAcc.accNodes) {
            const st = this.nodeStates.get(accNode.id);
            if (!st) continue;
            const maxPowKw =
              ACCUMULATOR_MAX_POWER_KW * Math.max(1, accNode.stackCount);
            const availKw =
              st.energyKj > 0.001 ? Math.min(maxPowKw, st.energyKj / dtSec) : 0;
            if (availKw > 0) {
              totalAvailKw += availKw;
              availPerNode.push({ node: accNode, state: st, availKw });
            } else {
              st.powerKw = 0;
              st.status = 'STARVED';
            }
          }
          if (totalAvailKw > 0) {
            const actualDischargeKw = Math.min(gridDeficit, totalAvailKw);
            const share = actualDischargeKw / totalAvailKw;
            for (const entry of availPerNode) {
              const kw = entry.availKw * share;
              entry.state.energyKj = Math.max(0, entry.state.energyKj - kw * dtSec);
              entry.state.powerKw = kw;
              entry.state.status = 'RUN';
            }
            bAcc.genKw += actualDischargeKw;
            bAcc.accNetKw = actualDischargeKw;
          }
        } else if (chargeSurplus > 0.001 && accChargeRoomKw > 0) {
          // Absorb clean/fuel surplus into non-full accumulators
          const actualChargeKw = Math.min(chargeSurplus, accChargeRoomKw);
          const share = actualChargeKw / accChargeRoomKw;
          const chargingSet = new Set<string>();
          for (const entry of accChargeCandidates) {
            const kw = entry.capKw * share;
            const maxCapKj =
              ACCUMULATOR_CAPACITY_KJ * Math.max(1, entry.node.stackCount);
            entry.state.energyKj = Math.min(
              maxCapKj,
              entry.state.energyKj + kw * dtSec,
            );
            entry.state.powerKw = -kw;
            entry.state.status = 'SYNC';
            chargingSet.add(entry.node.id);
          }
          for (const accNode of bAcc.accNodes) {
            if (!chargingSet.has(accNode.id)) {
              const st = this.nodeStates.get(accNode.id);
              if (st) {
                st.powerKw = 0;
                st.status = 'IDLE';
              }
            }
          }
          bAcc.reqKw += actualChargeKw;
          bAcc.accNetKw = -actualChargeKw;
        } else {
          for (const accNode of bAcc.accNodes) {
            const st = this.nodeStates.get(accNode.id);
            if (st) {
              st.powerKw = 0;
              st.status = 'IDLE';
            }
          }
        }

        // Sum final stored & total capacity on this board
        for (const accNode of bAcc.accNodes) {
          const st = this.nodeStates.get(accNode.id);
          if (!st) continue;
          bAcc.accStoredKj += st.energyKj;
          bAcc.accCapacityKj +=
            ACCUMULATOR_CAPACITY_KJ * Math.max(1, accNode.stackCount);
        }
      }

      const eta =
        bAcc.reqKw <= 0.001 ? 1 : Math.min(1, Math.max(0, bAcc.genKw / bAcc.reqKw));
      this.boardEta.set(boardId, eta);
      this.boardsPower[boardId] = {
        boardId,
        powerGenKw: Number(bAcc.genKw.toFixed(1)),
        powerReqKw: Number(bAcc.reqKw.toFixed(1)),
        powerSatisfaction: Number(eta.toFixed(3)),
        accumulatorStoredKj: Number(bAcc.accStoredKj.toFixed(1)),
        accumulatorCapacityKj: Number(bAcc.accCapacityKj.toFixed(1)),
        accumulatorNetKw: Number(bAcc.accNetKw.toFixed(1)),
      };
    }

    // Active board power drives top-level headline power metrics
    const activePower = this.boardsPower[this.activeBoardId];
    if (activePower) {
      this.powerGenKw = activePower.powerGenKw;
      this.powerReqKw = activePower.powerReqKw;
      this.powerSatisfaction = activePower.powerSatisfaction;
    } else {
      this.powerGenKw = 0;
      this.powerReqKw = 0;
      this.powerSatisfaction = 1;
    }

    // Complete energy_exchanger charge mode scaled by board eta (preserving accumulator sprayPoints!)
    for (const { node: excNode, maxRatedKw } of activeChargingExchangers) {
      const state = this.nodeStates.get(excNode.id);
      if (!state) continue;
      const eta = this.boardEta.get(excNode.boardId) ?? 1;
      const inSlot = state.inputs['in-0'];
      const outSlot = state.outputs['out-0'];
      if (!inSlot || !outSlot) continue;
      const allocatedPowerKw = Math.min(maxRatedKw, Math.abs(state.powerKw));
      const maxUnits =
        (allocatedPowerKw / ACCUMULATOR_CAPACITY_KJ) * eta * dtSec;
      const processed = Math.min(
        inSlot.amount,
        outSlot.capacity - outSlot.amount,
        maxUnits,
      );
      const { taken, avgSprayPoints } = takeFromSlot(inSlot, processed, false);
      addToSlot(outSlot, 'accumulator_full', taken, avgSprayPoints);
      recordCons(excNode.boardId, 'accumulator', taken);
      recordProd(excNode.boardId, 'accumulator_full', taken);
      state.activeItemId = 'accumulator_full';
      state.loadRatio = eta;
      state.status = eta < 0.99 ? 'LOW_PWR' : 'RUN';
      state.smoothedOutputPerMin +=
        ((taken / dtSec) * 60 - state.smoothedOutputPerMin) * emaAlpha;
    }

    // ---------------------------------------------------------
    // Stage 2: Splitter, Spray Coater, Automatic Piler, Traffic Monitor, Logistics & Craft Queue
    // ---------------------------------------------------------
    this.stepCraftQueue(dtSec);

    for (const node of this.simNodes.values()) {
      if (!node.enabled) continue;
      const state = this.nodeStates.get(node.id);
      if (!state) continue;
      const eta = this.boardEta.get(node.boardId) ?? 1;

      if (node.buildingId === 'splitter') {
        this.stepSplitter(node, state, dtSec, emaAlpha);
      } else if (node.buildingId === 'belt_junction') {
        this.stepBeltJunction(state, dtSec, emaAlpha);
      } else if (node.buildingId === 'underground_tunnel') {
        this.stepUndergroundTunnel(node, state, dtSec, emaAlpha);
      } else if (node.buildingId === 'spray_coater') {
        this.stepSprayCoater(node, state, dtSec, eta, emaAlpha, recordCons);
      } else if (node.buildingId === 'automatic_piler') {
        this.stepAutomaticPiler(node, state, dtSec, eta, maxBeltStack, emaAlpha);
      } else if (node.buildingId === 'traffic_monitor') {
        this.stepTrafficMonitor(node, state, dtSec, emaAlpha);
      }
    }

    this.stepLogisticsNetwork(dtSec, emaAlpha, recordCons);

    // ---------------------------------------------------------
    // Stage 3: Belt transport pass (Sorter rate limit + Belt transit delay + stackLayers + sprayPoints)
    // ---------------------------------------------------------
    for (const edge of this.simEdges.values()) {
      const eState = this.edgeStates.get(edge.id);
      if (!eState) continue;

      const src = this.simNodes.get(edge.source);
      const tgt = this.simNodes.get(edge.target);
      if (!src || !tgt || !src.enabled || !tgt.enabled) {
        eState.active = false;
        eState.blocked = false;
        eState.blockedReason = undefined;
        eState.expectedItemId = undefined;
        eState.sorterBottlenecked = false;
        eState.stackLayers = 1;
        eState.sprayLevel = 0;
        eState.smoothedFlowPerMin += (0 - eState.smoothedFlowPerMin) * emaAlpha;
        continue;
      }

      // Vein / Magma Fissure coupling handled in Stage 1 / Stage 4
      if (src.buildingId === 'ore_vein' || src.buildingId === 'magma_fissure') {
        eState.sorterCount = 0;
        eState.sorterCapPerMin = null;
        eState.sorterBottlenecked = false;
        continue;
      }

      const srcState = this.nodeStates.get(src.id);
      const tgtState = this.nodeStates.get(tgt.id);
      if (!srcState || !tgtState) continue;

      const effectiveSorterTier: SorterTier =
        edge.sorterTier ?? edge.beltTier ?? 1;
      const stackLayers = this.resolveEdgeStackLayers(
        edge,
        maxBeltStack,
        new Set<string>(),
      );
      eState.stackLayers = stackLayers;
      eState.sorterTier = effectiveSorterTier;

      const srcHandle = edge.sourceHandle ?? 'out-0';
      const tgtHandle = edge.targetHandle ?? 'in-0';

      const srcNeedsSorter =
        !edge.isUnderground && doesBuildingPortRequireSorter(src.buildingId, 'out');
      const tgtNeedsSorter =
        !edge.isUnderground && doesBuildingPortRequireSorter(tgt.buildingId, 'in');
      const sorterCount = (srcNeedsSorter ? 1 : 0) + (tgtNeedsSorter ? 1 : 0);
      eState.sorterCount = sorterCount;

      const srcSorterCapPerMin = srcNeedsSorter
        ? getEffectivePortSorterRatePerMin(
            effectiveSorterTier,
            src.buildingId,
            'out',
            srcHandle,
            src.labMode,
            stackLayers,
          )
        : Number.POSITIVE_INFINITY;
      const tgtSorterCapPerMin = tgtNeedsSorter
        ? getEffectivePortSorterRatePerMin(
            effectiveSorterTier,
            tgt.buildingId,
            'in',
            tgtHandle,
            tgt.labMode,
            stackLayers,
          )
        : Number.POSITIVE_INFINITY;

      const minSorterCapPerMin = Math.min(srcSorterCapPerMin, tgtSorterCapPerMin);
      eState.sorterCapPerMin = Number.isFinite(minSorterCapPerMin)
        ? Number(minSorterCapPerMin.toFixed(1))
        : null;

      const beltCapPerSec = (BELT_SPECS[edge.beltTier]?.ratePerSec ?? 6) * stackLayers;
      const beltCapPerMin = beltCapPerSec * 60;
      const srcMaxMove =
        Math.min(beltCapPerSec, srcSorterCapPerMin / 60) * dtSec;
      const tgtMaxMove =
        Math.min(beltCapPerSec, tgtSorterCapPerMin / 60) * dtSec;

      // Determine candidate item & available quantity at source
      let itemId: ItemId | null = null;
      let available = 0;
      let sourceUsesStorage = false;
      const lockedBeltItem =
        eState.inFlightAmount > 1e-5 ? eState.inFlightItemId : null;

      if (src.buildingId === 'storage_mk1') {
        sourceUsesStorage = true;
        const filterItem =
          src.portOutFilters?.[srcHandle] !== undefined
            ? src.portOutFilters[srcHandle]
            : srcHandle === 'out-0'
              ? (src.storageOutFilter ?? null)
              : null;
        if (lockedBeltItem) {
          if (!filterItem || filterItem === lockedBeltItem) {
            const qty = srcState.storage[lockedBeltItem] ?? 0;
            if (qty > 0.00001) {
              itemId = lockedBeltItem;
              available = qty;
            }
          }
        } else if (filterItem) {
          const qty = srcState.storage[filterItem] ?? 0;
          if (qty > 0.00001) {
            itemId = filterItem;
            available = qty;
          }
        } else if (isResearchModeLab(tgt)) {
          const picked = this.pickResearchMatrixFromStorage(
            srcState,
            tgt,
            tgtState,
            tgtHandle,
          );
          itemId = picked.itemId;
          available = picked.available;
        } else {
          let blockedCandidate: ItemId | null = null;
          let blockedQty = 0;
          for (const [storedId, qty] of Object.entries(srcState.storage)) {
            if (typeof qty === 'number' && qty > 0.00001) {
              const candidate = storedId as ItemId;
              if (this.canTargetAcceptItem(tgt, tgtState, tgtHandle, candidate)) {
                itemId = candidate;
                available = qty;
                break;
              }
              if (
                !blockedCandidate &&
                this.isTargetPortCompatibleWithItem(tgt, tgtState, tgtHandle, candidate)
              ) {
                blockedCandidate = candidate;
                blockedQty = qty;
              }
            }
          }
          if (!itemId && blockedCandidate) {
            itemId = blockedCandidate;
            available = blockedQty;
          }
        }
      } else if (src.buildingId === 'storage_mk2' || src.buildingId === 'fluid_tank') {
        sourceUsesStorage = true;
        const filterItem = src.portOutFilters?.[srcHandle] ?? null;
        if (lockedBeltItem) {
          if (!filterItem || filterItem === lockedBeltItem) {
            const qty = srcState.storage[lockedBeltItem] ?? 0;
            if (qty > 0.00001) {
              itemId = lockedBeltItem;
              available = qty;
            }
          }
        } else if (filterItem) {
          const qty = srcState.storage[filterItem] ?? 0;
          if (qty > 0.00001) {
            itemId = filterItem;
            available = qty;
          }
        } else if (isResearchModeLab(tgt)) {
          const picked = this.pickResearchMatrixFromStorage(
            srcState,
            tgt,
            tgtState,
            tgtHandle,
          );
          itemId = picked.itemId;
          available = picked.available;
        } else {
          let blockedCandidate: ItemId | null = null;
          let blockedQty = 0;
          for (const [storedId, qty] of Object.entries(srcState.storage)) {
            if (typeof qty === 'number' && qty > 0.00001) {
              const candidate = storedId as ItemId;
              if (this.canTargetAcceptItem(tgt, tgtState, tgtHandle, candidate)) {
                itemId = candidate;
                available = qty;
                break;
              }
              if (
                !blockedCandidate &&
                this.isTargetPortCompatibleWithItem(tgt, tgtState, tgtHandle, candidate)
              ) {
                blockedCandidate = candidate;
                blockedQty = qty;
              }
            }
          }
          if (!itemId && blockedCandidate) {
            itemId = blockedCandidate;
            available = blockedQty;
          }
        }
      } else if (
        src.buildingId === 'planetary_logistics_station' ||
        src.buildingId === 'interstellar_logistics_station'
      ) {
        sourceUsesStorage = true;
        const filterItem = src.portOutFilters?.[srcHandle] ?? null;
        if (!filterItem && !lockedBeltItem && isResearchModeLab(tgt)) {
          const picked = this.pickResearchMatrixFromStorage(
            srcState,
            tgt,
            tgtState,
            tgtHandle,
          );
          itemId = picked.itemId;
          available = picked.available;
        } else {
          const desiredItem =
            filterItem ??
            lockedBeltItem ??
            tgtState.inputs[tgtHandle]?.itemId ??
            null;
          if (desiredItem && (!lockedBeltItem || desiredItem === lockedBeltItem)) {
            const qty = srcState.storage[desiredItem] ?? 0;
            if (qty > 0.00001) {
              itemId = desiredItem;
              available = qty;
            }
          }
        }
      } else if (src.buildingId === 'orbital_collector') {
        sourceUsesStorage = true;
        const isIceGiantOrbital = this.isIceGiantOrbitalCollector(src);
        const fixedOutItem: ItemId | null = isIceGiantOrbital
          ? srcHandle === 'out-0'
            ? 'fire_ice'
            : srcHandle === 'out-1'
              ? 'hydrogen'
              : null
          : srcHandle === 'out-0'
            ? 'hydrogen'
            : srcHandle === 'out-1'
              ? 'deuterium'
              : null;
        if (fixedOutItem && (!lockedBeltItem || fixedOutItem === lockedBeltItem)) {
          const qty = srcState.storage[fixedOutItem] ?? 0;
          if (qty > 0.00001) {
            itemId = fixedOutItem;
            available = qty;
          }
        }
      } else {
        const outSlot = srcState.outputs[srcHandle];
        // For miner_mk2, seamlessly top up out-0 from its local direct-supply storage pool so belts never starve
        if (src.buildingId === 'miner_mk2' && outSlot && outSlot.itemId) {
          const room = Math.max(0, outSlot.capacity - outSlot.amount);
          const pooled = srcState.storage[outSlot.itemId] ?? 0;
          if (room > 1e-5 && pooled > 1e-5) {
            const { taken, avgSprayPoints } = takeFromStorage(
              srcState,
              outSlot.itemId,
              Math.min(room, pooled),
            );
            addToSlot(outSlot, outSlot.itemId, taken, avgSprayPoints);
          }
        }
        if (
          outSlot &&
          outSlot.itemId &&
          outSlot.amount > 0.00001 &&
          (!lockedBeltItem || outSlot.itemId === lockedBeltItem)
        ) {
          itemId = outSlot.itemId;
          available = outSlot.amount;
        }
      }

      const takeFromSource = (
        takeItem: ItemId,
        qty: number,
      ): { taken: number; avgSprayPoints: number } => {
        if (sourceUsesStorage) {
          return takeFromStorage(srcState, takeItem, qty);
        }
        const outSlot = srcState.outputs[srcHandle];
        if (!outSlot) return { taken: 0, avgSprayPoints: 0 };
        const clearEmpty =
          src.buildingId === 'splitter' ||
          src.buildingId === 'belt_junction' ||
          src.buildingId === 'underground_tunnel' ||
          src.buildingId === 'spray_coater' ||
          src.buildingId === 'automatic_piler' ||
          src.buildingId === 'traffic_monitor';
        return takeFromSlot(outSlot, qty, clearEmpty);
      };

      const billedSegs =
        edge.billedSegments !== undefined &&
        edge.billedSegments > 0 &&
        !edge.isVeinCoupling
          ? Math.max(1, Math.floor(edge.billedSegments))
          : 0;

      if (billedSegs >= 1) {
        const secPerSeg =
          edge.beltTier === 3 ? 0.2 : edge.beltTier === 2 ? 0.5 : 1.0;
        const transitSec = billedSegs * secPerSeg;
        const beltHoldCap = Math.max(2, billedSegs * 3 * stackLayers);

        let pulled = 0;
        let delivered = 0;
        let targetBlocked = false;
        let targetBlockedReason: EdgeBlockedReason | undefined;
        let targetExpectedItemId: ItemId | null = null;

        // 1. Pull cargo from source onto belt tail (governed by source sorter & belt capacity)
        if (
          itemId &&
          available > 0.00001 &&
          (lockedBeltItem !== null ||
            this.isTargetPortCompatibleWithItem(tgt, tgtState, tgtHandle, itemId))
        ) {
          const beltRoom = Math.max(0, beltHoldCap - eState.inFlightAmount);
          const wantPull = Math.min(available, beltRoom, srcMaxMove);
          if (wantPull > 0.000001) {
            const res = takeFromSource(itemId, wantPull);
            if (res.taken > 0) {
              pulled = res.taken;
              eState.inFlightItemId = itemId;
              eState.inFlightAmount += pulled;
              eState.inFlightSprayPoints += pulled * res.avgSprayPoints;
              eState.lastItemId = itemId;
              eState.sprayLevel = sprayPointsToTier(
                eState.inFlightSprayPoints / Math.max(1e-6, eState.inFlightAmount),
              );
            }
          }
        }

        // 2. Advance leading cargo front toward target port
        if (eState.inFlightAmount > 0.00001 && eState.inFlightItemId) {
          eState.leadProgress =
            transitSec <= 1e-4
              ? 1
              : Math.min(1, eState.leadProgress + dtSec / transitSec);
        }

        // 3. Once leading front reaches target (leadProgress >= 1), deliver governed by target sorter & belt cap
        if (
          eState.inFlightAmount > 0.00001 &&
          eState.inFlightItemId &&
          eState.leadProgress >= 1 - 1e-6
        ) {
          const cargoItem = eState.inFlightItemId;
          const headroom = this.getTargetHeadroom(
            tgt,
            tgtState,
            tgtHandle,
            cargoItem,
          );
          if (headroom <= 0.00001) {
            targetBlocked = true;
            if (!this.isTargetPortCompatibleWithItem(tgt, tgtState, tgtHandle, cargoItem)) {
              targetBlockedReason = 'mismatch';
              targetExpectedItemId = this.resolveExpectedTargetItemId(tgt, tgtState, tgtHandle);
            } else {
              targetBlockedReason = 'full';
              targetExpectedItemId = null;
            }
          } else {
            const wantDeliver = Math.min(
              eState.inFlightAmount,
              headroom,
              tgtMaxMove,
            );
            if (wantDeliver > 0.000001) {
              const avgSpray =
                eState.inFlightAmount > 1e-6
                  ? Math.max(0, eState.inFlightSprayPoints / eState.inFlightAmount)
                  : 0;
              this.depositToTarget(
                tgt,
                tgtState,
                tgtHandle,
                cargoItem,
                wantDeliver,
                avgSpray,
              );
              delivered = wantDeliver;
              eState.inFlightAmount = Math.max(
                0,
                eState.inFlightAmount - wantDeliver,
              );
              eState.inFlightSprayPoints = Math.max(
                0,
                eState.inFlightSprayPoints - wantDeliver * avgSpray,
              );
              eState.lastItemId = cargoItem;
              eState.sprayLevel = sprayPointsToTier(avgSpray);
              if (eState.inFlightAmount <= 0.00001) {
                eState.inFlightAmount = 0;
                eState.inFlightSprayPoints = 0;
              }
            }
          }
        }

        // 4. Update belt state & bottleneck flags
        if (
          pulled <= 0.000001 &&
          delivered <= 0.000001 &&
          eState.inFlightAmount <= 0.00001
        ) {
          if (itemId && available > 0.00001) {
            // Incompatible item waiting at source
            eState.active = false;
            eState.blocked = true;
            eState.blockedReason = 'mismatch';
            eState.expectedItemId = this.resolveExpectedTargetItemId(tgt, tgtState, tgtHandle);
            eState.lastItemId = itemId;
          } else {
            eState.leadProgress =
              transitSec <= 1e-4
                ? 0
                : Math.max(0, eState.leadProgress - dtSec / transitSec);
            if (eState.leadProgress <= 1e-5) {
              eState.leadProgress = 0;
              eState.inFlightItemId = null;
            }
            eState.active = false;
            eState.blocked = false;
            eState.blockedReason = undefined;
            eState.expectedItemId = undefined;
          }
          eState.smoothedFlowPerMin += (0 - eState.smoothedFlowPerMin) * emaAlpha;
        } else if (targetBlocked && pulled <= 0.000001) {
          eState.active = false;
          eState.blocked = true;
          eState.blockedReason = targetBlockedReason ?? 'full';
          eState.expectedItemId = targetBlockedReason === 'mismatch' ? targetExpectedItemId : undefined;
          eState.smoothedFlowPerMin += (0 - eState.smoothedFlowPerMin) * emaAlpha;
        } else {
          const flowMoved = delivered > 0.000001 ? delivered : pulled;
          const instPerMin = (flowMoved / dtSec) * 60;
          eState.smoothedFlowPerMin +=
            (instPerMin - eState.smoothedFlowPerMin) * emaAlpha;
          eState.active =
            flowMoved > 0.000001 ||
            (eState.inFlightAmount > 0.00001 && eState.leadProgress < 1 - 1e-6);
          eState.blocked = false;
          eState.blockedReason = undefined;
          eState.expectedItemId = undefined;
        }

        eState.sorterBottlenecked =
          Number.isFinite(minSorterCapPerMin) &&
          minSorterCapPerMin < beltCapPerMin - 0.1 &&
          !eState.blocked &&
          eState.smoothedFlowPerMin >= minSorterCapPerMin * 0.92;
        continue;
      }

      // Direct / 0-segment transfer path (still strictly enforces Sorter & Belt rate caps)
      if (!itemId || available <= 0.00001) {
        eState.active = false;
        eState.blocked = false;
        eState.blockedReason = undefined;
        eState.expectedItemId = undefined;
        eState.leadProgress = 0;
        eState.sorterBottlenecked = false;
        eState.smoothedFlowPerMin += (0 - eState.smoothedFlowPerMin) * emaAlpha;
        continue;
      }

      const headroom = this.getTargetHeadroom(tgt, tgtState, tgtHandle, itemId);
      if (headroom <= 0.00001) {
        eState.active = false;
        eState.blocked = true;
        if (!this.isTargetPortCompatibleWithItem(tgt, tgtState, tgtHandle, itemId)) {
          eState.blockedReason = 'mismatch';
          eState.expectedItemId = this.resolveExpectedTargetItemId(tgt, tgtState, tgtHandle);
        } else {
          eState.blockedReason = 'full';
          eState.expectedItemId = undefined;
        }
        eState.leadProgress = 1;
        eState.sorterBottlenecked = false;
        eState.lastItemId = itemId;
        eState.smoothedFlowPerMin += (0 - eState.smoothedFlowPerMin) * emaAlpha;
        continue;
      }

      const maxMove = Math.min(srcMaxMove, tgtMaxMove);
      const moved = Math.min(available, headroom, maxMove);
      if (moved > 0) {
        const res = takeFromSource(itemId, moved);
        const actualMoved = res.taken;
        const movedAvgSprayPoints = res.avgSprayPoints;

        this.depositToTarget(
          tgt,
          tgtState,
          tgtHandle,
          itemId,
          actualMoved,
          movedAvgSprayPoints,
        );

        const instPerMin = (actualMoved / dtSec) * 60;
        eState.smoothedFlowPerMin +=
          (instPerMin - eState.smoothedFlowPerMin) * emaAlpha;
        eState.lastItemId = itemId;
        eState.sprayLevel = sprayPointsToTier(movedAvgSprayPoints);
        eState.active = true;
        eState.blocked = false;
        eState.blockedReason = undefined;
        eState.expectedItemId = undefined;
        eState.leadProgress = 1;
        eState.sorterBottlenecked =
          Number.isFinite(minSorterCapPerMin) &&
          minSorterCapPerMin < beltCapPerMin - 0.1 &&
          eState.smoothedFlowPerMin >= minSorterCapPerMin * 0.92;
      }
    }

    // ---------------------------------------------------------
    // Stage 4: Extraction, Crafting, Fractionation, Research & Launches
    // ---------------------------------------------------------
    let blueProducedTick = 0;
    let redProducedTick = 0;
    let yellowProducedTick = 0;
    let purpleProducedTick = 0;
    let greenProducedTick = 0;
    let whiteProducedTick = 0;

    for (const node of this.simNodes.values()) {
      if (!node.enabled) continue;
      const state = this.nodeStates.get(node.id);
      if (!state) continue;
      const eta = this.boardEta.get(node.boardId) ?? 1;

      switch (node.buildingId) {
        case 'ore_vein': {
          const res = node.veinResource ?? 'iron_ore';
          state.activeItemId = res;
          if (
            !this.isOrbitalGiantBoard(node.boardId) &&
            isMinableSolidVein(res) &&
            state.veinRemaining !== undefined &&
            state.veinRemaining <= 1e-4
          ) {
            state.veinRemaining = 0;
            state.status = 'HALT';
          } else {
            state.status = 'RUN';
          }
          break;
        }

        case 'miner_mk1':
        case 'miner_mk2':
        case 'water_pump':
        case 'oil_extractor': {
          this.stepExtractor(
            node,
            state,
            dtSec,
            eta,
            miningBonus,
            emaAlpha,
            recordProd,
          );
          break;
        }

        case 'orbital_collector': {
          this.stepOrbitalCollector(
            node,
            state,
            dtSec,
            miningBonus,
            emaAlpha,
            recordProd,
          );
          break;
        }

        case 'arc_smelter':
        case 'plane_smelter':
        case 'assembler_mk1':
        case 'assembler_mk2':
        case 'assembler_mk3':
        case 'oil_refinery':
        case 'chemical_plant':
        case 'chemical_plant_mk2':
        case 'particle_collider': {
          this.stepProcessor(
            node,
            state,
            dtSec,
            eta,
            unlockedRecipes,
            emaAlpha,
            recordProd,
            recordCons,
          );
          break;
        }

        case 'fractionator': {
          this.stepFractionator(
            node,
            state,
            dtSec,
            eta,
            emaAlpha,
            recordProd,
            recordCons,
          );
          break;
        }

        case 'matrix_lab':
        case 'matrix_lab_mk2': {
          if (node.labMode === 'research') {
            this.stepResearchLab(node, state, dtSec, eta, emaAlpha, recordCons);
          } else {
            state.missingMatrices = [];
            const produced = this.stepProcessor(
              node,
              state,
              dtSec,
              eta,
              unlockedRecipes,
              emaAlpha,
              recordProd,
              recordCons,
            );
            if (produced.em_matrix) blueProducedTick += produced.em_matrix;
            if (produced.energy_matrix) redProducedTick += produced.energy_matrix;
            if (produced.structure_matrix) yellowProducedTick += produced.structure_matrix;
            if (produced.information_matrix) purpleProducedTick += produced.information_matrix;
            if (produced.gravity_matrix) greenProducedTick += produced.gravity_matrix;
            if (produced.universe_matrix) whiteProducedTick += produced.universe_matrix;
          }
          break;
        }

        case 'em_rail_ejector': {
          const inSlot = state.inputs['in-0'];
          const stack = Math.max(1, node.stackCount);
          if (!inSlot || inSlot.amount <= 0.00001) {
            state.status = 'STARVED';
            state.activeSprayTier = 0;
            state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
          } else {
            const sprayTier = getSlotSprayTier(inSlot);
            state.activeSprayTier = sprayTier;
            const speedBonus =
              sprayTier !== 0 ? PROLIFERATOR_SPECS[sprayTier].speedBonus : 0;
            const maxFire =
              ((EJECTOR_MAX_PER_MIN * stack * (1 + speedBonus)) / 60) * eta * dtSec;
            const { taken: fired } = takeFromSlot(inSlot, maxFire, false);
            const sysDyson = this.dysonBySystem[this.getBoardStarSystem(node.boardId)];
            if (sysDyson) {
              sysDyson.solarSails += fired;
            }
            this.syncLegacyDysonFields();
            recordCons(node.boardId, 'solar_sail', fired);
            state.activeItemId = 'solar_sail';
            state.status = eta < 0.99 ? 'LOW_PWR' : 'FIRING';
            state.smoothedOutputPerMin +=
              ((fired / dtSec) * 60 - state.smoothedOutputPerMin) * emaAlpha;
          }
          break;
        }

        case 'vertical_launching_silo': {
          const inSlot = state.inputs['in-0'];
          const stack = Math.max(1, node.stackCount);
          if (!inSlot || inSlot.amount <= 0.00001) {
            state.status = 'STARVED';
            state.activeSprayTier = 0;
            state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
          } else {
            const sprayTier = getSlotSprayTier(inSlot);
            state.activeSprayTier = sprayTier;
            const speedBonus =
              sprayTier !== 0 ? PROLIFERATOR_SPECS[sprayTier].speedBonus : 0;
            const maxFire =
              ((SILO_MAX_PER_MIN * stack * (1 + speedBonus)) / 60) * eta * dtSec;
            const { taken: fired } = takeFromSlot(inSlot, maxFire, false);
            const addedStructure = fired * DYSON_STRUCTURE_PER_ROCKET;
            if (addedStructure > 0) {
              const sysDyson = this.dysonBySystem[this.getBoardStarSystem(node.boardId)];
              if (sysDyson) {
                const targetLayer =
                  sysDyson.layers.find(
                    (l) => l.enabled && l.structurePoints < l.targetStructurePoints,
                  ) ??
                  [...sysDyson.layers].reverse().find((l) => l.enabled) ??
                  sysDyson.layers[0];
                if (targetLayer) {
                  targetLayer.structurePoints += addedStructure;
                }
                sysDyson.structurePoints = sysDyson.layers.reduce(
                  (sum, l) => sum + l.structurePoints,
                  0,
                );
              }
              this.syncLegacyDysonFields();
            }
            recordCons(node.boardId, 'small_carrier_rocket', fired);
            state.activeItemId = 'small_carrier_rocket';
            state.status = eta < 0.99 ? 'LOW_PWR' : 'FIRING';
            state.smoothedOutputPerMin +=
              ((fired / dtSec) * 60 - state.smoothedOutputPerMin) * emaAlpha;
          }
          break;
        }

        case 'storage_mk1':
        case 'storage_mk2':
        case 'fluid_tank': {
          let deliveredTick = state.boxBotMovedTick;
          if (node.buildingId !== 'fluid_tank' && state.botCount > 0) {
            let remainingBudget = Math.max(
              0,
              state.botCount * BOT_DELIVERY_RATE_PER_MIN * eta * (dtSec / 60) -
                state.boxBotMovedTick,
            );
            if (node.storageSyncMaterials === true && remainingBudget > 1e-5) {
              for (const [rawId, rawAmt] of Object.entries(state.storage)) {
                if (remainingBudget <= 1e-5) break;
                const itemId = rawId as ItemId;
                if (typeof rawAmt !== 'number' || rawAmt <= 1e-5) {
                  continue;
                }
                const bpHeadroom = this.getAutoSyncBackpackHeadroom(itemId);
                if (bpHeadroom <= 1e-9) continue;
                const toSync = Math.min(rawAmt, bpHeadroom, remainingBudget);
                if (toSync <= 1e-9) continue;
                const prevAmt = state.storage[itemId] ?? 0;
                const prevPts = state.storageSprayPoints[itemId] ?? 0;
                const nextAmt = Math.max(0, prevAmt - toSync);
                if (nextAmt <= 1e-5) {
                  delete state.storage[itemId];
                  delete state.storageSprayPoints[itemId];
                } else {
                  state.storage[itemId] = nextAmt;
                  if (prevAmt > 1e-5 && prevPts > 0) {
                    state.storageSprayPoints[itemId] = prevPts * (nextAmt / prevAmt);
                  }
                }
                let nextWh = (this.warehouse[itemId] ?? 0) + toSync;
                const quota = this.backpackQuotas[itemId];
                if (
                  typeof quota === 'number' &&
                  Math.abs(nextWh - quota) <= 1e-5
                ) {
                  nextWh = quota;
                }
                this.warehouse[itemId] = nextWh;
                remainingBudget -= toSync;
                deliveredTick += toSync;
              }
            }
            if (node.storageRecycleOverflow === true && remainingBudget > 1e-5) {
              for (const [rawId, rawQuota] of Object.entries(this.backpackQuotas)) {
                if (remainingBudget <= 1e-5) break;
                const itemId = rawId as ItemId;
                if (typeof rawQuota !== 'number' || !Number.isFinite(rawQuota)) {
                  continue;
                }
                const whQty = this.warehouse[itemId] ?? 0;
                const excess = whQty - rawQuota;
                if (excess <= 1e-5) continue;
                if (!this.canStorageRecycleItem(node, state, itemId)) continue;
                const storageRoom = this.getStorageHeadroom(node, state, itemId, false);
                if (storageRoom <= 1e-9) continue;
                const toRecycle = Math.min(excess, storageRoom, remainingBudget);
                if (toRecycle <= 1e-9) continue;
                let nextWh = Math.max(0, whQty - toRecycle);
                if (Math.abs(nextWh - rawQuota) <= 1e-5) {
                  nextWh = rawQuota;
                }
                this.warehouse[itemId] = nextWh <= 1e-5 ? 0 : nextWh;
                addToStorage(state, itemId, toRecycle, 0);
                remainingBudget -= toRecycle;
                deliveredTick += toRecycle;
              }
            }
          }
          const total = getStorageTotal(state.storage);
          if (deliveredTick > 1e-5) {
            state.status = eta < 0.99 ? 'LOW_PWR' : 'SYNC';
            state.smoothedOutputPerMin +=
              ((deliveredTick / dtSec) * 60 - state.smoothedOutputPerMin) *
              emaAlpha;
          } else {
            state.smoothedOutputPerMin +=
              (0 - state.smoothedOutputPerMin) * emaAlpha;
            const hasBotTask =
              node.buildingId !== 'fluid_tank' &&
              state.botCount > 0 &&
              (node.storageSyncMaterials === true ||
                node.storageRecycleOverflow === true ||
                (node.boxLogisticsMode !== undefined &&
                  node.boxLogisticsMode !== 'none'));
            if (hasBotTask && eta < 0.05 && total > 0) {
              state.status = 'LOW_PWR';
            } else {
              state.status = total > 0 ? 'RUN' : 'IDLE';
            }
          }
          break;
        }

        default:
          break;
      }
    }

    const instBlueRate = (blueProducedTick / dtSec) * 60;
    const instRedRate = (redProducedTick / dtSec) * 60;
    const instYellowRate = (yellowProducedTick / dtSec) * 60;
    const instPurpleRate = (purpleProducedTick / dtSec) * 60;
    const instGreenRate = (greenProducedTick / dtSec) * 60;
    const instWhiteRate = (whiteProducedTick / dtSec) * 60;
    this.smoothedBlueRate += (instBlueRate - this.smoothedBlueRate) * emaAlpha;
    this.smoothedRedRate += (instRedRate - this.smoothedRedRate) * emaAlpha;
    this.smoothedYellowRate += (instYellowRate - this.smoothedYellowRate) * emaAlpha;
    this.smoothedPurpleRate += (instPurpleRate - this.smoothedPurpleRate) * emaAlpha;
    this.smoothedGreenRate += (instGreenRate - this.smoothedGreenRate) * emaAlpha;
    this.smoothedWhiteRate += (instWhiteRate - this.smoothedWhiteRate) * emaAlpha;

    // Update smoothed per-item rates (global and per-board)
    this.updateSmoothedRateMap(
      this.smoothedGlobalItemRates,
      tickGlobalProd,
      tickGlobalCons,
      dtSec,
      emaAlpha,
    );

    const activeBoards = new Set<string>([
      ...this.smoothedBoardItemRates.keys(),
      ...tickBoardProd.keys(),
      ...tickBoardCons.keys(),
    ]);
    for (const boardId of activeBoards) {
      let bRates = this.smoothedBoardItemRates.get(boardId);
      if (!bRates) {
        bRates = new Map<ItemId, SmoothedRatePair>();
        this.smoothedBoardItemRates.set(boardId, bRates);
      }
      this.updateSmoothedRateMap(
        bRates,
        tickBoardProd.get(boardId) ?? new Map(),
        tickBoardCons.get(boardId) ?? new Map(),
        dtSec,
        emaAlpha,
      );
      if (bRates.size === 0) {
        this.smoothedBoardItemRates.delete(boardId);
      }
    }
  }

  private updateSmoothedRateMap(
    target: Map<ItemId, SmoothedRatePair>,
    tickProd: Map<ItemId, number>,
    tickCons: Map<ItemId, number>,
    dtSec: number,
    emaAlpha: number,
  ): void {
    const seen = new Set<ItemId>([
      ...target.keys(),
      ...tickProd.keys(),
      ...tickCons.keys(),
    ]);
    for (const itemId of seen) {
      const pair = target.get(itemId) ?? { prod: 0, cons: 0 };
      const instProd = ((tickProd.get(itemId) ?? 0) / dtSec) * 60;
      const instCons = ((tickCons.get(itemId) ?? 0) / dtSec) * 60;
      pair.prod += (instProd - pair.prod) * emaAlpha;
      pair.cons += (instCons - pair.cons) * emaAlpha;
      if (pair.prod < 0.005 && pair.cons < 0.005) {
        target.delete(itemId);
      } else {
        target.set(itemId, pair);
      }
    }
  }

  private assessConsumerWorkReadiness(
    node: InternalSimNode,
    state: NodeSimState,
    unlockedRecipes: Set<string>,
  ): { active: boolean; prolifPowerMult: number } {
    const getProlifMult = (tier: ProliferatorTier): number =>
      tier !== 0 ? PROLIFERATOR_SPECS[tier].powerMultiplier : 1;

    switch (node.buildingId) {
      case 'miner_mk1':
      case 'miner_mk2':
      case 'water_pump':
      case 'oil_extractor': {
        const incoming = this.incomingEdgesByTarget.get(node.id) ?? [];
        const matchedVeinEdge = incoming.find((e) => {
          const src = this.simNodes.get(e.source);
          if (!src || src.buildingId !== 'ore_vein') return false;
          const res = src.veinResource;
          if (!res) return false;
          if (node.buildingId === 'miner_mk1' || node.buildingId === 'miner_mk2') {
            if (!isMinableSolidVein(res)) return false;
            const veinSt = this.nodeStates.get(src.id);
            if (veinSt?.veinRemaining !== undefined && veinSt.veinRemaining <= 1e-4) {
              return false;
            }
            return true;
          }
          if (node.buildingId === 'water_pump') return isPumpableFluidVein(res);
          if (node.buildingId === 'oil_extractor') return res === 'crude_oil';
          return false;
        });
        const outSlot = state.outputs['out-0'];
        let hasRoom = Boolean(outSlot && outSlot.capacity - outSlot.amount > 0.001);
        if (!hasRoom && node.buildingId === 'miner_mk2' && node.minerDirectSupply !== false && matchedVeinEdge) {
          const veinNode = this.simNodes.get(matchedVeinEdge.source);
          const res = veinNode?.veinResource;
          if (res && (state.storage[res] ?? 0) < MINER_MK2_DIRECT_POOL_CAP - 0.001) {
            hasRoom = true;
          }
        }
        return { active: Boolean(matchedVeinEdge) && hasRoom, prolifPowerMult: 1 };
      }

      case 'arc_smelter':
      case 'plane_smelter':
      case 'assembler_mk1':
      case 'assembler_mk2':
      case 'assembler_mk3':
      case 'oil_refinery':
      case 'chemical_plant':
      case 'chemical_plant_mk2':
      case 'particle_collider':
      case 'matrix_lab':
      case 'matrix_lab_mk2': {
        if (
          (node.buildingId === 'matrix_lab' || node.buildingId === 'matrix_lab_mk2') &&
          node.labMode === 'research'
        ) {
          const techId = this.activeTechId;
          if (!techId || !canResearchTech(techId, this.unlockedTechIds)) {
            return { active: false, prolifPowerMult: 1 };
          }
          const tech = TECH_BY_ID[techId];
          const effectiveCost = getTechCostForLevel(techId, this.infiniteTechLevels);
          const progress = this.techProgress[techId];
          let minSpray: ProliferatorTier = 3;
          let hasRemaining = false;
          for (const ch of MATRIX_RESEARCH_CHANNELS) {
            const targetCost = effectiveCost[ch.itemId] ?? 0;
            const done = progress?.[ch.itemId] ?? 0;
            if (targetCost - done > 1e-4) {
              hasRemaining = true;
              const slot = state.inputs[ch.handleId];
              if (!slot || slot.amount <= 1e-5) {
                return { active: false, prolifPowerMult: 1 };
              }
              const tier = getSlotSprayTier(slot);
              if (tier < minSpray) minSpray = tier;
            }
          }
          if (!hasRemaining || !tech) {
            return { active: false, prolifPowerMult: 1 };
          }
          return { active: true, prolifPowerMult: getProlifMult(minSpray) };
        }

        const isMatrixCraft =
          node.buildingId === 'matrix_lab' || node.buildingId === 'matrix_lab_mk2';
        const recipe = node.recipeId
          ? RECIPES_BY_ID[node.recipeId]
          : isMatrixCraft
            ? RECIPES_BY_ID.matrix_blue
            : undefined;
        if (
          !recipe ||
          getFacilityForBuilding(node.buildingId) !== recipe.facility ||
          !unlockedRecipes.has(recipe.id)
        ) {
          return { active: false, prolifPowerMult: 1 };
        }
        for (let i = 0; i < recipe.outputs.length; i++) {
          const outSlot = state.outputs[`out-${i}`];
          if (!outSlot || outSlot.capacity - outSlot.amount <= 0.001) {
            return { active: false, prolifPowerMult: 1 };
          }
        }
        let minSpray: ProliferatorTier = 3;
        for (let i = 0; i < recipe.inputs.length; i++) {
          const inSpec = recipe.inputs[i];
          const inSlot = state.inputs[`in-${i}`];
          if (!inSlot || inSlot.itemId !== inSpec.itemId || inSlot.amount <= 0.00001) {
            return { active: false, prolifPowerMult: 1 };
          }
          const tier = getSlotSprayTier(inSlot);
          if (tier < minSpray) minSpray = tier;
        }
        if (recipe.inputs.length === 0) minSpray = 0;
        return { active: true, prolifPowerMult: getProlifMult(minSpray) };
      }

      case 'fractionator': {
        const in0 = state.inputs['in-0'];
        const out0 = state.outputs['out-0'];
        if (
          !in0 ||
          in0.amount <= 0.00001 ||
          !out0 ||
          out0.capacity - out0.amount <= 0.001
        ) {
          return { active: false, prolifPowerMult: 1 };
        }
        return { active: true, prolifPowerMult: getProlifMult(getSlotSprayTier(in0)) };
      }

      case 'em_rail_ejector':
      case 'vertical_launching_silo': {
        const in0 = state.inputs['in-0'];
        if (!in0 || in0.amount <= 0.00001) {
          return { active: false, prolifPowerMult: 1 };
        }
        return { active: true, prolifPowerMult: getProlifMult(getSlotSprayTier(in0)) };
      }

      case 'spray_coater': {
        const in0 = state.inputs['in-0'];
        const out0 = state.outputs['out-0'];
        const hasCargo = Boolean(in0 && in0.itemId && in0.amount > 1e-5);
        const hasRoom = Boolean(
          out0 &&
            (!out0.itemId || out0.itemId === in0?.itemId) &&
            out0.capacity - out0.amount > 1e-5,
        );
        const hasSpray =
          state.proliferatorCharges > 1e-5 ||
          [state.inputs['in-1'], state.inputs['in-2']].some(
            (slot) =>
              slot && slot.amount > 1e-5 && getProliferatorTierForItem(slot.itemId),
          );
        return { active: hasCargo && hasRoom && hasSpray, prolifPowerMult: 1 };
      }

      case 'automatic_piler': {
        const in0 = state.inputs['in-0'];
        const in1 = state.inputs['in-1'];
        const out0 = state.outputs['out-0'];
        const hasCargo = Boolean(
          (in0 && in0.itemId && in0.amount > 1e-5) ||
            (in1 && in1.itemId && in1.amount > 1e-5),
        );
        const hasRoom = Boolean(out0 && out0.capacity - out0.amount > 1e-5);
        return { active: hasCargo && hasRoom, prolifPowerMult: 1 };
      }

      default:
        return { active: true, prolifPowerMult: 1 };
    }
  }

  private resolveEdgeStackLayers(
    edge: EngineEdgeDescriptor,
    maxBeltStack: 1 | 2 | 4,
    visited: Set<string>,
  ): 1 | 2 | 4 {
    if (maxBeltStack <= 1) return 1;
    const src = this.simNodes.get(edge.source);
    if (!src || !src.enabled) return 1;

    if (src.buildingId === 'automatic_piler') {
      const eta = this.boardEta.get(src.boardId) ?? 1;
      return eta > 0.001 ? maxBeltStack : 1;
    }

    if (
      src.buildingId === 'planetary_logistics_station' ||
      src.buildingId === 'interstellar_logistics_station' ||
      src.buildingId === 'orbital_collector' ||
      src.buildingId === 'miner_mk2' ||
      src.stackCount >= 4 ||
      (!edge.isUnderground &&
        edge.sorterTier === 4 &&
        doesBuildingPortRequireSorter(src.buildingId, 'out'))
    ) {
      return maxBeltStack;
    }

    if (
      src.buildingId === 'splitter' ||
      src.buildingId === 'belt_junction' ||
      src.buildingId === 'underground_tunnel' ||
      src.buildingId === 'spray_coater' ||
      src.buildingId === 'traffic_monitor'
    ) {
      if (visited.has(src.id)) return 1;
      visited.add(src.id);
      const incoming = this.incomingEdgesByTarget.get(src.id) ?? [];
      let best: 1 | 2 | 4 = 1;
      for (const inEdge of incoming) {
        if (src.buildingId === 'spray_coater' &&
          (inEdge.targetHandle === 'in-1' || inEdge.targetHandle === 'in-2')) {
          continue;
        }
        const layer = this.resolveEdgeStackLayers(inEdge, maxBeltStack, visited);
        if (layer > best) best = layer;
      }
      return best;
    }

    return 1;
  }

  private canStorageRecycleItem(
    node: InternalSimNode,
    state: NodeSimState,
    itemId: ItemId,
  ): boolean {
    if (isFluidItem(itemId)) return false;
    if ((state.storage[itemId] ?? 0) > 1e-5) return true;
    if (node.storageOutFilter === itemId) return true;
    if (node.portOutFilters) {
      for (const f of Object.values(node.portOutFilters)) {
        if (f === itemId) return true;
      }
    }
    if (
      node.boxLogisticsMode &&
      node.boxLogisticsMode !== 'none' &&
      node.boxLogisticsItem === itemId
    ) {
      return true;
    }
    return false;
  }

  private isIceGiantOrbitalCollector(node: InternalSimNode): boolean {
    if (node.veinResource === 'fire_ice') return true;
    const incoming = this.incomingEdgesByTarget.get(node.id) ?? [];
    for (const e of incoming) {
      const src = this.simNodes.get(e.source);
      if (src?.buildingId === 'ore_vein' && src.veinResource === 'fire_ice') {
        return true;
      }
    }
    return this.boardMeta.get(node.boardId)?.planetKind === 'ice_giant' ||
      node.boardId === 'planet-7';
  }

  private stepLogisticsNetwork(
    dtSec: number,
    emaAlpha: number,
    recordCons: (boardId: string, itemId: ItemId, amount: number) => void,
  ): void {
    interface StationEntry {
      node: InternalSimNode;
      state: NodeSimState;
      slots: LogisticsSlotConfig[];
      starSystem: StarSystemId;
      maxDroneCap: number;
      remDroneCap: number;
      maxVesselCap: number;
      remVesselCap: number;
      movedTotal: number;
    }

    const stations: StationEntry[] = [];
    const stationsById = new Map<string, StationEntry>();
    const stationsByBoard = new Map<string, StationEntry[]>();
    const orbitalCollectors: Array<{
      node: InternalSimNode;
      state: NodeSimState;
      starSystem: StarSystemId;
    }> = [];
    const directSupplyMinersByBoard = new Map<
      string,
      Array<{ node: InternalSimNode; state: NodeSimState; starSystem: StarSystemId }>
    >();
    interface BoxLogisticsEntry {
      node: InternalSimNode;
      state: NodeSimState;
      mode: 'supply' | 'demand';
      itemId: ItemId;
      maxBotCap: number;
      remBotCap: number;
    }
    const boxLogisticsByBoard = new Map<string, BoxLogisticsEntry[]>();

    const carrierMult = getLogisticsCarrierMultiplier(this.infiniteTechLevels);
    const logisticsBonus =
      getLogisticsBonusMultiplier(this.unlockedTechIds) * carrierMult;
    const droneBatchSize = BASE_DRONE_BATCH_SIZE * carrierMult;
    const vesselBatchSize = BASE_VESSEL_BATCH_SIZE * carrierMult;

    for (const node of this.simNodes.values()) {
      if (!node.enabled) continue;
      const state = this.nodeStates.get(node.id);
      if (!state) continue;

      if (
        node.buildingId === 'planetary_logistics_station' ||
        node.buildingId === 'interstellar_logistics_station'
      ) {
        state.warpStarved = false;
        // Auto-refill ILS warper hangar from internal space_warper storage up to WARPER_AUTO_FILL_CAP (50)
        if (
          node.buildingId === 'interstellar_logistics_station' &&
          state.warperCount < WARPER_AUTO_FILL_CAP
        ) {
          const storedWarpers = Math.floor(state.storage.space_warper ?? 0);
          if (storedWarpers > 0) {
            const need = WARPER_AUTO_FILL_CAP - state.warperCount;
            const take = Math.min(storedWarpers, need);
            if (take > 0) {
              takeFromStorage(state, 'space_warper', take);
              state.warperCount += take;
            }
          }
        }

        const eta = this.boardEta.get(node.boardId) ?? 1;
        const maxDroneCap =
          state.droneCount * ((DRONE_RATE_PER_MIN * logisticsBonus) / 60) * dtSec * eta;
        const maxVesselCap =
          node.buildingId === 'interstellar_logistics_station'
            ? state.vesselCount * ((VESSEL_RATE_PER_MIN * logisticsBonus) / 60) * dtSec * eta
            : 0;
        const entry: StationEntry = {
          node,
          state,
          slots: getEffectiveLogisticsSlots(node),
          starSystem: this.getBoardStarSystem(node.boardId),
          maxDroneCap,
          remDroneCap: maxDroneCap,
          maxVesselCap,
          remVesselCap: maxVesselCap,
          movedTotal: 0,
        };
        stations.push(entry);
        stationsById.set(node.id, entry);
        const list = stationsByBoard.get(node.boardId) ?? [];
        list.push(entry);
        stationsByBoard.set(node.boardId, list);
      } else if (node.buildingId === 'orbital_collector') {
        orbitalCollectors.push({
          node,
          state,
          starSystem: this.getBoardStarSystem(node.boardId),
        });
      } else if (
        node.buildingId === 'miner_mk2' &&
        node.minerDirectSupply !== false &&
        getStorageTotal(state.storage) > 1e-5
      ) {
        const list = directSupplyMinersByBoard.get(node.boardId) ?? [];
        list.push({
          node,
          state,
          starSystem: this.getBoardStarSystem(node.boardId),
        });
        directSupplyMinersByBoard.set(node.boardId, list);
      } else if (
        (node.buildingId === 'storage_mk1' || node.buildingId === 'storage_mk2') &&
        (node.boxLogisticsMode === 'supply' || node.boxLogisticsMode === 'demand') &&
        node.boxLogisticsItem &&
        ITEMS_BY_ID[node.boxLogisticsItem]
      ) {
        const eta = this.boardEta.get(node.boardId) ?? 1;
        const maxBotCap =
          state.botCount * (BOT_DELIVERY_RATE_PER_MIN / 60) * dtSec * eta;
        const list = boxLogisticsByBoard.get(node.boardId) ?? [];
        list.push({
          node,
          state,
          mode: node.boxLogisticsMode,
          itemId: node.boxLogisticsItem,
          maxBotCap,
          remBotCap: maxBotCap,
        });
        boxLogisticsByBoard.set(node.boardId, list);
      }
    }

    const tickFlights = new Map<string, LogisticsFlightTelemetry>();

    const recordFlight = (
      kind: 'drone' | 'vessel' | 'bot',
      sourceNodeId: string,
      targetNodeId: string,
      sourceBoardId: string,
      targetBoardId: string,
      itemId: ItemId,
      moved: number,
    ): void => {
      if (moved <= 0.00001) return;
      const key = `${kind}|${sourceNodeId}|${targetNodeId}|${itemId}`;
      const ratePerMin = (moved / dtSec) * 60;
      const existing = tickFlights.get(key);
      if (existing) {
        existing.ratePerMin += ratePerMin;
      } else {
        tickFlights.set(key, {
          kind,
          sourceNodeId,
          targetNodeId,
          boardId: sourceBoardId,
          sourceBoardId,
          targetBoardId,
          itemId,
          ratePerMin,
        });
      }
    };

    interface RouteCandidate {
      kind: 'drone' | 'vessel';
      supStation: StationEntry | null;
      supState: NodeSimState;
      supNodeId: string;
      supBoardId: string;
      supStarSystem: StarSystemId;
      demStation: StationEntry;
      itemId: ItemId;
      demMaxQuota: number;
    }

    const droneRoutes: RouteCandidate[] = [];
    const vesselRoutes: RouteCandidate[] = [];

    // 1. Collect eligible Planetary (local) routes within each board (PLS & ILS)
    for (const [boardId, boardStations] of stationsByBoard.entries()) {
      if (boardStations.length >= 2) {
        for (const sup of boardStations) {
          for (const supSlot of sup.slots) {
            if (!supSlot.itemId || supSlot.localMode !== 'supply') continue;
            const itemId = supSlot.itemId;
            if ((sup.state.storage[itemId] ?? 0) <= 0.00001) continue;
            for (const dem of boardStations) {
              if (dem.node.id === sup.node.id) continue;
              const demSlot = dem.slots.find(
                (s) => s.itemId === itemId && s.localMode === 'demand',
              );
              if (!demSlot) continue;
              if ((dem.state.storage[itemId] ?? 0) >= demSlot.maxQuota - 0.00001) continue;
              if (sup.maxDroneCap + dem.maxDroneCap <= 0.00001) continue;
              droneRoutes.push({
                kind: 'drone',
                supStation: sup,
                supState: sup.state,
                supNodeId: sup.node.id,
                supBoardId: sup.node.boardId,
                supStarSystem: sup.starSystem,
                demStation: dem,
                itemId,
                demMaxQuota: demSlot.maxQuota,
              });
            }
          }
        }
      }

      // 1b. miner_mk2 local drone direct supply -> same-board PLS/ILS local demand
      const boardMiners = directSupplyMinersByBoard.get(boardId);
      if (boardMiners && boardMiners.length > 0) {
        for (const miner of boardMiners) {
          for (const [rawItemId, qty] of Object.entries(miner.state.storage)) {
            if (typeof qty !== 'number' || qty <= 0.00001) continue;
            const itemId = rawItemId as ItemId;
            for (const dem of boardStations) {
              const demSlot = dem.slots.find(
                (s) => s.itemId === itemId && s.localMode === 'demand',
              );
              if (!demSlot) continue;
              if ((dem.state.storage[itemId] ?? 0) >= demSlot.maxQuota - 0.00001) continue;
              if (dem.maxDroneCap <= 0.00001) continue;
              droneRoutes.push({
                kind: 'drone',
                supStation: null,
                supState: miner.state,
                supNodeId: miner.node.id,
                supBoardId: boardId,
                supStarSystem: miner.starSystem,
                demStation: dem,
                itemId,
                demMaxQuota: demSlot.maxQuota,
              });
            }
          }
        }
      }
    }

    // 2. Collect eligible Interstellar (remote) routes across boards (ILS <-> ILS & orbital_collector -> ILS)
    const ilsStations = stations.filter(
      (s) => s.node.buildingId === 'interstellar_logistics_station',
    );

    for (const sup of ilsStations) {
      for (const supSlot of sup.slots) {
        if (!supSlot.itemId || supSlot.remoteMode !== 'supply') continue;
        const itemId = supSlot.itemId;
        if ((sup.state.storage[itemId] ?? 0) <= 0.00001) continue;
        for (const dem of ilsStations) {
          if (dem.node.boardId === sup.node.boardId) continue;
          const demSlot = dem.slots.find(
            (s) => s.itemId === itemId && s.remoteMode === 'demand',
          );
          if (!demSlot) continue;
          if ((dem.state.storage[itemId] ?? 0) >= demSlot.maxQuota - 0.00001) continue;
          if (sup.maxVesselCap + dem.maxVesselCap <= 0.00001) continue;
          vesselRoutes.push({
            kind: 'vessel',
            supStation: sup,
            supState: sup.state,
            supNodeId: sup.node.id,
            supBoardId: sup.node.boardId,
            supStarSystem: sup.starSystem,
            demStation: dem,
            itemId,
            demMaxQuota: demSlot.maxQuota,
          });
        }
      }
    }

    for (const orb of orbitalCollectors) {
      for (const itemId of ['hydrogen', 'deuterium', 'fire_ice'] as const) {
        if ((orb.state.storage[itemId] ?? 0) <= 0.00001) continue;
        for (const dem of ilsStations) {
          if (dem.node.boardId === orb.node.boardId) continue;
          if (dem.node.collectFromOrbital === false) continue;
          const demSlot = dem.slots.find(
            (s) => s.itemId === itemId && s.remoteMode === 'demand',
          );
          if (!demSlot) continue;
          if ((dem.state.storage[itemId] ?? 0) >= demSlot.maxQuota - 0.00001) continue;
          if (dem.maxVesselCap <= 0.00001) continue;
          vesselRoutes.push({
            kind: 'vessel',
            supStation: null,
            supState: orb.state,
            supNodeId: orb.node.id,
            supBoardId: orb.node.boardId,
            supStarSystem: orb.starSystem,
            demStation: dem,
            itemId,
            demMaxQuota: demSlot.maxQuota,
          });
        }
      }
    }

    const ensureWarpCapability = (station: StationEntry | null, desiredBudget: number): number => {
      if (!station || desiredBudget <= 1e-5) return 0;
      if (station.state.warpTripCredit <= 1e-5) {
        if (station.state.warperCount >= WARPER_COST_PER_TRIP) {
          station.state.warperCount -= WARPER_COST_PER_TRIP;
          station.state.warpTripCredit += vesselBatchSize;
          recordCons(station.node.boardId, 'space_warper', WARPER_COST_PER_TRIP);
        } else {
          station.state.warpStarved = true;
          return 0;
        }
      }
      return Math.min(desiredBudget, station.state.warpTripCredit);
    };

    // Fair 2-pass execution: Pass 1 splits each station's capacity evenly across active routes
    // so high-volume slots never starve low-volume slots; Pass 2 redistributes leftover capacity.
    const executeFairRoutes = (routes: RouteCandidate[], isVessel: boolean): void => {
      if (routes.length === 0) return;

      const routeCountByStation = new Map<string, number>();
      for (const r of routes) {
        if (r.supStation) {
          routeCountByStation.set(
            r.supStation.node.id,
            (routeCountByStation.get(r.supStation.node.id) ?? 0) + 1,
          );
        }
        routeCountByStation.set(
          r.demStation.node.id,
          (routeCountByStation.get(r.demStation.node.id) ?? 0) + 1,
        );
      }

      const runPass = (fairSplit: boolean): void => {
        for (const r of routes) {
          const avail = r.supState.storage[r.itemId] ?? 0;
          if (avail <= 0.00001) continue;
          const currentDem = r.demStation.state.storage[r.itemId] ?? 0;
          const need = Math.max(0, r.demMaxQuota - currentDem);
          if (need <= 0.00001) continue;

          // Enforce PLS/ILS minLoadPercent threshold when either station sets > 10%
          const supMinPct = r.supStation?.node.minLoadPercent ?? 10;
          const demMinPct = r.demStation.node.minLoadPercent ?? 10;
          const maxMinPct = Math.max(supMinPct, demMinPct);
          if (maxMinPct > 10) {
            const singleLoad = isVessel ? vesselBatchSize : droneBatchSize;
            const batchThreshold = singleLoad * (maxMinPct / 100);
            if (avail < batchThreshold - 1e-5 || need < batchThreshold - 1e-5) {
              continue;
            }
          }

          const supRem = r.supStation
            ? isVessel
              ? r.supStation.remVesselCap
              : r.supStation.remDroneCap
            : 0;
          const demRem = isVessel
            ? r.demStation.remVesselCap
            : r.demStation.remDroneCap;

          let supShare = r.supStation
            ? fairSplit
              ? Math.min(
                  supRem,
                  (isVessel ? r.supStation.maxVesselCap : r.supStation.maxDroneCap) /
                    Math.max(1, routeCountByStation.get(r.supStation.node.id) ?? 1),
                )
              : supRem
            : 0;
          let demShare = fairSplit
            ? Math.min(
                demRem,
                (isVessel ? r.demStation.maxVesselCap : r.demStation.maxDroneCap) /
                  Math.max(1, routeCountByStation.get(r.demStation.node.id) ?? 1),
              )
            : demRem;

          const requiresWarp =
            isVessel && r.supStarSystem !== r.demStation.starSystem;

          if (requiresWarp) {
            // Only stations with active warp trip credit or >= 2 warpers can dispatch cross-star-system vessels
            const supCanWarp =
              r.supStation !== null &&
              supShare > 1e-5 &&
              (r.supStation.state.warpTripCredit > 1e-5 ||
                r.supStation.state.warperCount >= WARPER_COST_PER_TRIP);
            const demCanWarp =
              demShare > 1e-5 &&
              (r.demStation.state.warpTripCredit > 1e-5 ||
                r.demStation.state.warperCount >= WARPER_COST_PER_TRIP);

            if (!supCanWarp && !demCanWarp) {
              if (r.supStation && supShare > 1e-5) {
                r.supStation.state.warpStarved = true;
              }
              if (demShare > 1e-5) {
                r.demStation.state.warpStarved = true;
              }
              continue;
            }

            // Deduct warpers only on station(s) actually dispatching this tick
            const maxNeeded = Math.min(avail, need);
            if (supCanWarp && r.supStation) {
              supShare = ensureWarpCapability(r.supStation, Math.min(supShare, maxNeeded));
            } else {
              supShare = 0;
            }
            const remainingNeed = Math.max(0, maxNeeded - supShare);
            if (remainingNeed > 1e-5 && demCanWarp) {
              demShare = ensureWarpCapability(r.demStation, Math.min(demShare, remainingNeed));
            } else {
              demShare = 0;
            }
          }

          const budget = supShare + demShare;
          if (budget <= 0.00001) continue;

          const moved = Math.min(avail, need, budget);
          if (moved <= 0.00001) continue;

          const { taken, avgSprayPoints } = takeFromStorage(r.supState, r.itemId, moved);
          if (taken <= 0.00001) continue;
          addToStorage(r.demStation.state, r.itemId, taken, avgSprayPoints);

          const fromSup = Math.min(supShare, taken);
          const fromDem = Math.min(demShare, taken - fromSup);
          if (r.supStation) {
            if (isVessel) {
              r.supStation.remVesselCap -= fromSup;
              if (requiresWarp && fromSup > 0) {
                r.supStation.state.warpTripCredit = Math.max(
                  0,
                  r.supStation.state.warpTripCredit - fromSup,
                );
              }
            } else {
              r.supStation.remDroneCap -= fromSup;
            }
            r.supStation.movedTotal += taken;
          }
          if (isVessel) {
            r.demStation.remVesselCap -= fromDem;
            if (requiresWarp && fromDem > 0) {
              r.demStation.state.warpTripCredit = Math.max(
                0,
                r.demStation.state.warpTripCredit - fromDem,
              );
            }
          } else {
            r.demStation.remDroneCap -= fromDem;
          }
          r.demStation.movedTotal += taken;

          recordFlight(
            r.kind,
            r.supNodeId,
            r.demStation.node.id,
            r.supBoardId,
            r.demStation.node.boardId,
            r.itemId,
            taken,
          );
        }
      };

      runPass(true);
      runPass(false);
    };

    executeFairRoutes(droneRoutes, false);
    executeFairRoutes(vesselRoutes, true);

    // 3. Same-planet Box-to-Box Logistics Bot delivery (storage_mk1 / storage_mk2)
    for (const [boardId, entries] of boxLogisticsByBoard.entries()) {
      const suppliers = entries.filter((e) => e.mode === 'supply');
      const demanders = entries.filter((e) => e.mode === 'demand');
      if (suppliers.length === 0 || demanders.length === 0) continue;

      interface BoxRoute {
        sup: BoxLogisticsEntry;
        dem: BoxLogisticsEntry;
        itemId: ItemId;
      }
      const boxRoutes: BoxRoute[] = [];
      for (const sup of suppliers) {
        if ((sup.state.storage[sup.itemId] ?? 0) <= 1e-5) continue;
        for (const dem of demanders) {
          if (dem.node.id === sup.node.id || dem.itemId !== sup.itemId) continue;
          if (sup.maxBotCap + dem.maxBotCap <= 1e-5) continue;
          if (this.getStorageHeadroom(dem.node, dem.state, sup.itemId, false) <= 1e-5) {
            continue;
          }
          boxRoutes.push({ sup, dem, itemId: sup.itemId });
        }
      }
      if (boxRoutes.length === 0) continue;

      const routeCountByBox = new Map<string, number>();
      for (const br of boxRoutes) {
        routeCountByBox.set(
          br.sup.node.id,
          (routeCountByBox.get(br.sup.node.id) ?? 0) + 1,
        );
        routeCountByBox.set(
          br.dem.node.id,
          (routeCountByBox.get(br.dem.node.id) ?? 0) + 1,
        );
      }

      for (const fairSplit of [true, false]) {
        for (const br of boxRoutes) {
          const avail = br.sup.state.storage[br.itemId] ?? 0;
          if (avail <= 1e-5) continue;
          const headroom = this.getStorageHeadroom(
            br.dem.node,
            br.dem.state,
            br.itemId,
            false,
          );
          if (headroom <= 1e-5) continue;

          const supShare = fairSplit
            ? Math.min(
                br.sup.remBotCap,
                br.sup.maxBotCap /
                  Math.max(1, routeCountByBox.get(br.sup.node.id) ?? 1),
              )
            : br.sup.remBotCap;
          const demShare = fairSplit
            ? Math.min(
                br.dem.remBotCap,
                br.dem.maxBotCap /
                  Math.max(1, routeCountByBox.get(br.dem.node.id) ?? 1),
              )
            : br.dem.remBotCap;
          const budget = supShare + demShare;
          if (budget <= 1e-5) continue;

          const moved = Math.min(avail, headroom, budget);
          if (moved <= 1e-5) continue;

          const { taken, avgSprayPoints } = takeFromStorage(
            br.sup.state,
            br.itemId,
            moved,
          );
          if (taken <= 1e-5) continue;
          addToStorage(br.dem.state, br.itemId, taken, avgSprayPoints);

          const fromSup = Math.min(supShare, taken);
          const fromDem = Math.min(demShare, taken - fromSup);
          br.sup.remBotCap = Math.max(0, br.sup.remBotCap - fromSup);
          br.dem.remBotCap = Math.max(0, br.dem.remBotCap - fromDem);
          br.sup.state.boxBotMovedTick += taken;
          br.dem.state.boxBotMovedTick += taken;

          recordFlight(
            'bot',
            br.sup.node.id,
            br.dem.node.id,
            boardId,
            boardId,
            br.itemId,
            taken,
          );
        }
      }
    }

    // Smooth flight list for canvas overlays
    const allFlightKeys = new Set<string>([
      ...this.activeFlights.keys(),
      ...tickFlights.keys(),
    ]);
    for (const key of allFlightKeys) {
      const inst = tickFlights.get(key);
      const prev = this.activeFlights.get(key);
      if (inst) {
        const nextRate = prev
          ? prev.ratePerMin + (inst.ratePerMin - prev.ratePerMin) * emaAlpha
          : inst.ratePerMin;
        this.activeFlights.set(key, { ...inst, ratePerMin: nextRate });
      } else if (prev) {
        const decayed = prev.ratePerMin + (0 - prev.ratePerMin) * emaAlpha;
        if (decayed < 0.05) {
          this.activeFlights.delete(key);
        } else {
          prev.ratePerMin = decayed;
        }
      }
    }

    // Update each station's dynamic power load ratio, throughput, and status
    for (const st of stations) {
      const usedDrone = st.maxDroneCap - st.remDroneCap;
      const usedVessel = st.maxVesselCap - st.remVesselCap;
      const totalCap = st.maxDroneCap + st.maxVesselCap;
      const totalUsed = usedDrone + usedVessel;
      const instLoad = totalCap > 0.00001 ? Math.min(1, totalUsed / totalCap) : 0;
      st.state.logisticsLoadRatio += (instLoad - st.state.logisticsLoadRatio) * emaAlpha;

      const droneUtil =
        st.maxDroneCap > 0.00001 ? usedDrone / st.maxDroneCap : 0;
      const vesselUtil =
        st.maxVesselCap > 0.00001 ? usedVessel / st.maxVesselCap : 0;
      st.state.activeDrones = Math.ceil(droneUtil * st.state.droneCount);
      st.state.activeVessels = Math.ceil(vesselUtil * st.state.vesselCount);

      const instRate = (st.movedTotal / dtSec) * 60;
      st.state.smoothedOutputPerMin +=
        (instRate - st.state.smoothedOutputPerMin) * emaAlpha;

      const eta = this.boardEta.get(st.node.boardId) ?? 1;
      if (eta < 0.99) {
        st.state.status = 'LOW_PWR';
      } else if (st.state.smoothedOutputPerMin > 0.1) {
        st.state.status = 'SYNC';
      } else if (getStorageTotal(st.state.storage) > 0.01) {
        st.state.status = 'RUN';
      } else {
        st.state.status = 'IDLE';
      }
    }
  }

  private stepSplitter(
    node: InternalSimNode,
    state: NodeSimState,
    dtSec: number,
    emaAlpha: number,
  ): void {
    const out0 = state.outputs['out-0'];
    const out1 = state.outputs['out-1'];
    if (!out0 || !out1) return;

    const outgoing = this.outgoingEdgesBySource.get(node.id) ?? [];
    const hasOut0Edge = outgoing.some((e) => (e.sourceHandle ?? 'out-0') === 'out-0');
    const hasOut1Edge = outgoing.some((e) => (e.sourceHandle ?? 'out-0') === 'out-1');
    const mode = node.splitterMode ?? 'even';
    const inputPriority = node.splitterInputPriority ?? 'balanced';
    const filterItem = node.splitterFilterItem ?? null;

    let totalRouted = 0;
    let blockedInputs = 0;

    const routeFromBuffer = (
      inBuf: SlotBuffer,
      maxQty: number,
    ): { moved: number; blocked: boolean } => {
      if (!inBuf.itemId || inBuf.amount <= 0.00001 || maxQty <= 0.00001) {
        return { moved: 0, blocked: false };
      }
      const item = inBuf.itemId;
      const avgSpray = getSlotAvgSprayPoints(inBuf);
      const qtyBudget = Math.min(inBuf.amount, maxQty);
      state.activeItemId = item;

      const canTo0 =
        (!out0.itemId || out0.itemId === item) && out0.capacity - out0.amount > 0.00001;
      const canTo1 =
        (!out1.itemId || out1.itemId === item) && out1.capacity - out1.amount > 0.00001;

      const moveTo = (slot: SlotBuffer, qty: number): number => {
        if (qty <= 0) return 0;
        if (slot.itemId && slot.itemId !== item) return 0;
        return addToSlot(slot, item, qty, avgSpray);
      };

      let moved = 0;

      if (filterItem) {
        if (item === filterItem) {
          if (canTo0) moved = moveTo(out0, qtyBudget);
        } else {
          if (canTo1) moved = moveTo(out1, qtyBudget);
        }
      } else if (mode === 'top_priority') {
        if (canTo0 && (hasOut0Edge || !hasOut1Edge)) {
          moved += moveTo(out0, qtyBudget);
        }
        const rem = qtyBudget - moved;
        if (rem > 0.00001 && canTo1 && hasOut1Edge) {
          moved += moveTo(out1, rem);
        }
      } else if (mode === 'bottom_priority') {
        if (canTo1 && (hasOut1Edge || !hasOut0Edge)) {
          moved += moveTo(out1, qtyBudget);
        }
        const rem = qtyBudget - moved;
        if (rem > 0.00001 && canTo0 && hasOut0Edge) {
          moved += moveTo(out0, rem);
        }
      } else {
        const use0 = hasOut0Edge || (!hasOut0Edge && !hasOut1Edge);
        const use1 = hasOut1Edge || (!hasOut0Edge && !hasOut1Edge);
        if (use0 && use1) {
          const half = qtyBudget / 2;
          const m0 = canTo0 ? moveTo(out0, half) : 0;
          const m1 = canTo1 ? moveTo(out1, half) : 0;
          moved = m0 + m1;
          const rem = qtyBudget - moved;
          if (rem > 0.00001) {
            if (canTo0 && out0.capacity - out0.amount > 0.00001) {
              moved += moveTo(out0, rem);
            } else if (canTo1 && out1.capacity - out1.amount > 0.00001) {
              moved += moveTo(out1, rem);
            }
          }
        } else if (use0) {
          moved = canTo0 ? moveTo(out0, qtyBudget) : 0;
        } else if (use1) {
          moved = canTo1 ? moveTo(out1, qtyBudget) : 0;
        }
      }

      if (moved > 0) {
        takeFromSlot(inBuf, moved, true);
        return { moved, blocked: false };
      }
      return { moved: 0, blocked: true };
    };

    const in0 = state.inputs['in-0'];
    const in1 = state.inputs['in-1'];

    if (inputPriority === 'top_priority') {
      if (in0 && in0.itemId && in0.amount > 0.00001) {
        const r = routeFromBuffer(in0, in0.amount);
        totalRouted += r.moved;
        if (r.blocked) blockedInputs += 1;
      }
      if (in1 && in1.itemId && in1.amount > 0.00001) {
        const r = routeFromBuffer(in1, in1.amount);
        totalRouted += r.moved;
        if (r.blocked) blockedInputs += 1;
      }
    } else if (inputPriority === 'bottom_priority') {
      if (in1 && in1.itemId && in1.amount > 0.00001) {
        const r = routeFromBuffer(in1, in1.amount);
        totalRouted += r.moved;
        if (r.blocked) blockedInputs += 1;
      }
      if (in0 && in0.itemId && in0.amount > 0.00001) {
        const r = routeFromBuffer(in0, in0.amount);
        totalRouted += r.moved;
        if (r.blocked) blockedInputs += 1;
      }
    } else {
      // Balanced: when both inputs carry items, split available output headroom 50/50 first, then drain remainder
      const has0 = Boolean(in0 && in0.itemId && in0.amount > 0.00001);
      const has1 = Boolean(in1 && in1.itemId && in1.amount > 0.00001);
      if (has0 && has1 && in0 && in1) {
        const room0 =
          hasOut0Edge || !hasOut1Edge ? Math.max(0, out0.capacity - out0.amount) : 0;
        const room1 =
          hasOut1Edge || !hasOut0Edge ? Math.max(0, out1.capacity - out1.amount) : 0;
        const totalRoom = room0 + room1;
        const halfRoom = totalRoom / 2;
        const firstBuf = state.splitterToggle % 2 === 0 ? in0 : in1;
        const secondBuf = firstBuf === in0 ? in1 : in0;
        state.splitterToggle = (state.splitterToggle + 1) % 2;

        const r1 = routeFromBuffer(firstBuf, Math.min(firstBuf.amount, halfRoom));
        const r2 = routeFromBuffer(secondBuf, Math.min(secondBuf.amount, halfRoom));
        totalRouted += r1.moved + r2.moved;
        // Redistribute leftover headroom
        if (firstBuf.amount > 0.00001) {
          const rem1 = routeFromBuffer(firstBuf, firstBuf.amount);
          totalRouted += rem1.moved;
        }
        if (secondBuf.amount > 0.00001) {
          const rem2 = routeFromBuffer(secondBuf, secondBuf.amount);
          totalRouted += rem2.moved;
        }
        if (totalRouted <= 0.00001) blockedInputs = 2;
      } else {
        for (const buf of [in0, in1]) {
          if (buf && buf.itemId && buf.amount > 0.00001) {
            const r = routeFromBuffer(buf, buf.amount);
            totalRouted += r.moved;
            if (r.blocked) blockedInputs += 1;
          }
        }
      }
    }

    const instRate = (totalRouted / dtSec) * 60;
    state.smoothedOutputPerMin += (instRate - state.smoothedOutputPerMin) * emaAlpha;
    if (blockedInputs > 0 && totalRouted <= 0.00001) {
      state.status = 'BLOCKED';
    } else if (state.smoothedOutputPerMin > 0.2) {
      state.status = 'SYNC';
    } else {
      state.status = 'IDLE';
    }
  }

  private stepSprayCoater(
    node: InternalSimNode,
    state: NodeSimState,
    dtSec: number,
    eta: number,
    emaAlpha: number,
    recordCons: (boardId: string, itemId: ItemId, amount: number) => void,
  ): void {
    const in0 = state.inputs['in-0'];
    const out0 = state.outputs['out-0'];
    if (!in0 || !out0) return;

    // 1. Load proliferator bottles from either side port into the internal spray charge pool
    for (const reagent of [state.inputs['in-1'], state.inputs['in-2']]) {
      if (!reagent?.itemId || reagent.amount <= 1e-5) continue;
      const bottleTier = getProliferatorTierForItem(reagent.itemId);
      if (bottleTier) {
        const spec = PROLIFERATOR_SPECS[bottleTier];
        const canLoad =
          state.proliferatorCharges <= 1e-5 ||
          (state.proliferatorTier === bottleTier &&
            state.proliferatorCharges < spec.baseCharges * 1.5);
        if (canLoad) {
          const bottleItem = reagent.itemId;
          const { taken, avgSprayPoints } = takeFromSlot(
            reagent,
            Math.min(reagent.amount, 1),
            true,
          );
          if (taken > 0) {
            const bottleSprayTier = sprayPointsToTier(avgSprayPoints);
            const selfBonus =
              bottleSprayTier !== 0 ? PROLIFERATOR_SPECS[bottleSprayTier].extraBonus : 0;
            const gained = taken * spec.baseCharges * (1 + selfBonus);
            state.proliferatorTier = bottleTier;
            state.proliferatorCharges += gained;
            recordCons(node.boardId, bottleItem, taken);
          }
        }
      }
    }

    // 2. Pass main cargo from in-0 -> out-0, spraying whenever powered & charges available (never blocks when empty!)
    let moved = 0;
    let sprayedAny = false;
    let blocked = false;
    if (in0.itemId && in0.amount > 1e-5) {
      const item = in0.itemId;
      state.activeItemId = item;
      const compatible = !out0.itemId || out0.itemId === item;
      const headroom = compatible ? Math.max(0, out0.capacity - out0.amount) : 0;
      if (headroom > 1e-5) {
        const { taken, avgSprayPoints } = takeFromSlot(in0, headroom, true);
        moved = taken;
        let outAvgSpray = avgSprayPoints;

        if (
          eta > 0.001 &&
          state.proliferatorTier > 0 &&
          state.proliferatorCharges > 1e-5
        ) {
          const targetPts = tierToSprayPoints(state.proliferatorTier);
          if (avgSprayPoints < targetPts - 1e-4) {
            const maxSprayable = Math.min(taken, state.proliferatorCharges * eta);
            if (maxSprayable > 1e-5) {
              state.proliferatorCharges = Math.max(
                0,
                state.proliferatorCharges - maxSprayable,
              );
              if (state.proliferatorCharges <= 1e-5) {
                state.proliferatorCharges = 0;
                state.proliferatorTier = 0;
              }
              const unsprayed = taken - maxSprayable;
              outAvgSpray =
                (maxSprayable * targetPts + unsprayed * avgSprayPoints) / taken;
              sprayedAny = true;
            }
          }
        }

        addToSlot(out0, item, taken, outAvgSpray);
        state.activeSprayTier = sprayPointsToTier(outAvgSpray);
      } else {
        blocked = true;
      }
    } else {
      state.activeSprayTier = state.proliferatorTier;
    }

    const instRate = (moved / dtSec) * 60;
    state.smoothedOutputPerMin += (instRate - state.smoothedOutputPerMin) * emaAlpha;
    if (blocked) {
      state.status = 'BLOCKED';
    } else if (sprayedAny) {
      state.status = eta < 0.99 ? 'LOW_PWR' : 'RUN';
    } else if (state.smoothedOutputPerMin > 0.2) {
      state.status = 'SYNC';
    } else {
      state.status = 'IDLE';
    }
  }

  private stepAutomaticPiler(
    _node: InternalSimNode,
    state: NodeSimState,
    dtSec: number,
    eta: number,
    maxBeltStack: 1 | 2 | 4,
    emaAlpha: number,
  ): void {
    const outSlot = state.outputs['out-0'];
    if (!outSlot) return;

    state.piledLayers = eta > 0.001 ? maxBeltStack : 1;

    let totalRouted = 0;
    let blockedInputs = 0;

    for (const inKey of ['in-0', 'in-1'] as const) {
      const inBuf = state.inputs[inKey];
      if (!inBuf || !inBuf.itemId || inBuf.amount <= 0.00001) continue;
      const item = inBuf.itemId;
      state.activeItemId = item;

      const compatible = !outSlot.itemId || outSlot.itemId === item;
      const headroom = compatible ? Math.max(0, outSlot.capacity - outSlot.amount) : 0;
      if (headroom > 0.00001) {
        const { taken, avgSprayPoints } = takeFromSlot(inBuf, headroom, true);
        addToSlot(outSlot, item, taken, avgSprayPoints);
        totalRouted += taken;
      } else {
        blockedInputs += 1;
      }
    }

    const instRate = (totalRouted / dtSec) * 60;
    state.smoothedOutputPerMin += (instRate - state.smoothedOutputPerMin) * emaAlpha;
    if (blockedInputs > 0 && totalRouted <= 0.00001) {
      state.status = 'BLOCKED';
    } else if (state.smoothedOutputPerMin > 0.2) {
      state.status = eta < 0.99 ? 'LOW_PWR' : 'SYNC';
    } else {
      state.status = 'IDLE';
    }
  }

  private stepBeltJunction(
    state: NodeSimState,
    dtSec: number,
    emaAlpha: number,
  ): void {
    const outSlot = state.outputs['out-0'];
    if (!outSlot) return;

    let totalRouted = 0;
    let blockedInputs = 0;

    for (const inKey of ['in-0', 'in-1', 'in-2'] as const) {
      const inBuf = state.inputs[inKey];
      if (!inBuf || !inBuf.itemId || inBuf.amount <= 0.00001) continue;
      const item = inBuf.itemId;
      state.activeItemId = item;

      const compatible = !outSlot.itemId || outSlot.itemId === item;
      const headroom = compatible ? Math.max(0, outSlot.capacity - outSlot.amount) : 0;
      if (headroom > 0.00001) {
        const { taken, avgSprayPoints } = takeFromSlot(inBuf, headroom, true);
        addToSlot(outSlot, item, taken, avgSprayPoints);
        totalRouted += taken;
      } else {
        blockedInputs += 1;
      }
    }

    const instRate = (totalRouted / dtSec) * 60;
    state.smoothedOutputPerMin += (instRate - state.smoothedOutputPerMin) * emaAlpha;
    if (blockedInputs > 0 && totalRouted <= 0.00001) {
      state.status = 'BLOCKED';
    } else if (state.smoothedOutputPerMin > 0.2) {
      state.status = 'SYNC';
    } else {
      state.status = 'IDLE';
    }
  }

  private stepUndergroundTunnel(
    node: InternalSimNode,
    state: NodeSimState,
    dtSec: number,
    emaAlpha: number,
  ): void {
    const inSlot =
      node.tunnelRole === 'exit' ? state.inputs['ug-in'] : state.inputs['in-0'];
    const outSlot =
      node.tunnelRole === 'exit' ? state.outputs['out-0'] : state.outputs['ug-out'];
    if (!inSlot || !outSlot) return;

    let routed = 0;
    let blocked = false;
    if (inSlot.itemId && inSlot.amount > 0.00001) {
      const item = inSlot.itemId;
      state.activeItemId = item;
      const compatible = !outSlot.itemId || outSlot.itemId === item;
      const headroom = compatible ? Math.max(0, outSlot.capacity - outSlot.amount) : 0;
      if (headroom > 0.00001) {
        const { taken, avgSprayPoints } = takeFromSlot(inSlot, headroom, true);
        addToSlot(outSlot, item, taken, avgSprayPoints);
        routed = taken;
      } else {
        blocked = true;
      }
    }

    const instRate = (routed / dtSec) * 60;
    state.smoothedOutputPerMin += (instRate - state.smoothedOutputPerMin) * emaAlpha;
    if (blocked) {
      state.status = 'BLOCKED';
    } else if (state.smoothedOutputPerMin > 0.2) {
      state.status = 'SYNC';
    } else {
      state.status = 'IDLE';
    }
  }

  private stepTrafficMonitor(
    node: InternalSimNode,
    state: NodeSimState,
    dtSec: number,
    emaAlpha: number,
  ): void {
    const inSlot = state.inputs['in-0'];
    const outSlot = state.outputs['out-0'];
    if (!inSlot || !outSlot) return;

    let moved = 0;
    let blocked = false;
    if (inSlot.itemId && inSlot.amount > 0.00001) {
      const item = inSlot.itemId;
      state.activeItemId = item;
      const compatible = !outSlot.itemId || outSlot.itemId === item;
      const headroom = compatible ? Math.max(0, outSlot.capacity - outSlot.amount) : 0;
      if (headroom > 0.00001) {
        const { taken, avgSprayPoints } = takeFromSlot(inSlot, headroom, true);
        addToSlot(outSlot, item, taken, avgSprayPoints);
        moved = taken;
        state.activeSprayTier = sprayPointsToTier(avgSprayPoints);
      } else {
        blocked = true;
      }
    }

    const exitFull = outSlot.capacity - outSlot.amount <= 0.001;
    const isBlocked = blocked || exitFull;

    const instRate = (moved / dtSec) * 60;
    state.smoothedOutputPerMin += (instRate - state.smoothedOutputPerMin) * emaAlpha;

    const targetRate = Math.max(0, node.monitorTargetRate ?? 60);
    const cond = node.monitorCondition ?? 'below';
    if (cond === 'above') {
      state.monitorAlarm = state.smoothedOutputPerMin > targetRate + 0.1;
    } else if (cond === 'blocked') {
      state.monitorAlarm = isBlocked;
    } else {
      state.monitorAlarm = state.smoothedOutputPerMin < targetRate - 0.1;
    }

    if (isBlocked) {
      state.status = 'BLOCKED';
    } else if (state.smoothedOutputPerMin > 0.2) {
      state.status = 'SYNC';
    } else {
      state.status = 'IDLE';
    }
  }

  private stepExtractor(
    node: InternalSimNode,
    state: NodeSimState,
    dtSec: number,
    eta: number,
    miningBonus: number,
    emaAlpha: number,
    recordProd: (boardId: string, itemId: ItemId, amount: number) => void,
  ): void {
    const incoming = this.incomingEdgesByTarget.get(node.id) ?? [];
    const veinEdge = incoming.find((e) => {
      const src = this.simNodes.get(e.source);
      if (!src || src.buildingId !== 'ore_vein') return false;
      const res = src.veinResource;
      if (!res) return false;
      if (node.buildingId === 'miner_mk1' || node.buildingId === 'miner_mk2') {
        return isMinableSolidVein(res);
      }
      if (node.buildingId === 'water_pump') return isPumpableFluidVein(res);
      if (node.buildingId === 'oil_extractor') return res === 'crude_oil';
      return false;
    });

    if (!veinEdge) {
      state.status = 'STARVED';
      state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
      return;
    }

    const vein = this.simNodes.get(veinEdge.source);
    const veinState = vein ? this.nodeStates.get(vein.id) : undefined;
    const resource = vein?.veinResource;
    if (!vein || !resource) {
      state.status = 'STARVED';
      return;
    }

    const outSlot = state.outputs['out-0'];
    if (!outSlot) return;
    if (outSlot.itemId && outSlot.itemId !== resource) {
      outSlot.amount = 0;
    }
    outSlot.itemId = resource;
    state.activeItemId = resource;

    const veinEdgeState = this.edgeStates.get(veinEdge.id);
    const isSolidMiner =
      node.buildingId === 'miner_mk1' || node.buildingId === 'miner_mk2';
    const consumptionRatio = isSolidMiner
      ? getVeinConsumptionRatio(this.infiniteTechLevels)
      : 1;

    // Check finite solid vein depletion
    let remainingReserve = Number.POSITIVE_INFINITY;
    if (isSolidMiner && veinState) {
      remainingReserve =
        veinState.veinRemaining ?? (vein.veinReserve ?? DEFAULT_SOLID_VEIN_RESERVE);
      if (remainingReserve <= 1e-4) {
        veinState.veinRemaining = 0;
        veinState.status = 'HALT';
        state.status = 'STARVED';
        state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
        if (veinEdgeState) {
          veinEdgeState.active = false;
          veinEdgeState.blocked = false;
          veinEdgeState.lastItemId = resource;
          veinEdgeState.smoothedFlowPerMin +=
            (0 - veinEdgeState.smoothedFlowPerMin) * emaAlpha;
        }
        return;
      }
    }

    let baseRatePerMin: number;
    if (node.buildingId === 'miner_mk2') {
      const overclock = Math.max(1, Math.min(3, node.minerOverclockRatio ?? 1));
      baseRatePerMin = MINER_MK2_BASE_RATE_PER_MIN * overclock;
    } else if (node.buildingId === 'miner_mk1') {
      baseRatePerMin = MINER_BASE_RATE_PER_MIN;
    } else if (node.buildingId === 'water_pump') {
      baseRatePerMin = WATER_PUMP_BASE_RATE_PER_MIN;
    } else {
      const extracted = veinState?.veinExtracted ?? 0;
      const initialYield = vein.veinYieldRate ?? OIL_EXTRACTOR_DEFAULT_RATE_PER_MIN;
      baseRatePerMin = Math.max(
        OIL_MIN_YIELD_PER_MIN,
        initialYield * Math.pow(0.5, extracted / OIL_HALF_LIFE_EXTRACTED),
      );
    }

    const effectiveRatePerMin = baseRatePerMin * miningBonus * eta;
    const out0Room = Math.max(0, outSlot.capacity - outSlot.amount);
    const directSupplyEnabled =
      node.buildingId === 'miner_mk2' && node.minerDirectSupply !== false;
    const poolRoom = directSupplyEnabled
      ? Math.max(0, MINER_MK2_DIRECT_POOL_CAP - (state.storage[resource] ?? 0))
      : 0;
    const totalRoom = out0Room + poolRoom;

    if (totalRoom <= 0.001) {
      state.status = 'BLOCKED';
      state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
      if (veinEdgeState) {
        veinEdgeState.active = false;
        veinEdgeState.blocked = true;
        veinEdgeState.lastItemId = resource;
        veinEdgeState.smoothedFlowPerMin +=
          (0 - veinEdgeState.smoothedFlowPerMin) * emaAlpha;
      }
      return;
    }

    const maxByReserve =
      isSolidMiner && Number.isFinite(remainingReserve)
        ? consumptionRatio > 1e-9
          ? remainingReserve / consumptionRatio
          : Number.POSITIVE_INFINITY
        : Number.POSITIVE_INFINITY;
    const produced = Math.min(
      (effectiveRatePerMin / 60) * dtSec,
      totalRoom,
      maxByReserve,
    );

    const toOut0 = Math.min(produced, out0Room);
    const toPool = Math.max(0, produced - toOut0);
    if (toOut0 > 0) {
      outSlot.amount += toOut0;
    }
    if (toPool > 0 && directSupplyEnabled) {
      addToStorage(state, resource, toPool, 0);
    }
    recordProd(node.boardId, resource, produced);

    if (isSolidMiner && veinState && produced > 0) {
      const nextRemaining = Math.max(
        0,
        remainingReserve - produced * consumptionRatio,
      );
      veinState.veinRemaining = nextRemaining <= 1e-4 ? 0 : nextRemaining;
      if (veinState.veinRemaining === 0) {
        veinState.status = 'HALT';
      }
    } else if (node.buildingId === 'oil_extractor' && veinState && produced > 0) {
      veinState.veinExtracted = (veinState.veinExtracted ?? 0) + produced;
    }

    const instPerMin = (produced / dtSec) * 60;
    state.smoothedOutputPerMin += (instPerMin - state.smoothedOutputPerMin) * emaAlpha;
    state.status = eta < 0.99 ? 'LOW_PWR' : 'RUN';

    if (veinEdgeState) {
      veinEdgeState.active = produced > 0;
      veinEdgeState.blocked = false;
      veinEdgeState.lastItemId = resource;
      veinEdgeState.smoothedFlowPerMin +=
        (instPerMin - veinEdgeState.smoothedFlowPerMin) * emaAlpha;
    }
  }

  private stepOrbitalCollector(
    node: InternalSimNode,
    state: NodeSimState,
    dtSec: number,
    miningBonus: number,
    emaAlpha: number,
    recordProd: (boardId: string, itemId: ItemId, amount: number) => void,
  ): void {
    const incoming = this.incomingEdgesByTarget.get(node.id) ?? [];
    const veinEdge = incoming.find((e) => {
      const src = this.simNodes.get(e.source);
      return Boolean(
        src &&
          src.buildingId === 'ore_vein' &&
          (src.veinResource === 'deuterium' || src.veinResource === 'fire_ice'),
      );
    });

    if (!veinEdge) {
      state.status = 'STARVED';
      state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
      return;
    }

    const vein = this.simNodes.get(veinEdge.source);
    const isIceGiant = vein?.veinResource === 'fire_ice';

    let totalProd = 0;
    if (isIceGiant) {
      const iceCurrent = state.storage.fire_ice ?? 0;
      const h2Current = state.storage.hydrogen ?? 0;
      const iceRoom = Math.max(0, ORBITAL_COLLECTOR_POOL_CAP - iceCurrent);
      const h2Room = Math.max(0, ORBITAL_COLLECTOR_POOL_CAP - h2Current);

      const iceProd = Math.min(
        ((ORBITAL_ICE_FIRE_ICE_PER_MIN * miningBonus) / 60) * dtSec,
        iceRoom,
      );
      const h2Prod = Math.min(
        ((ORBITAL_ICE_H2_PER_MIN * miningBonus) / 60) * dtSec,
        h2Room,
      );
      if (iceProd > 0) {
        state.storage.fire_ice = iceCurrent + iceProd;
        recordProd(node.boardId, 'fire_ice', iceProd);
      }
      if (h2Prod > 0) {
        state.storage.hydrogen = h2Current + h2Prod;
        recordProd(node.boardId, 'hydrogen', h2Prod);
      }
      totalProd = iceProd + h2Prod;
      state.activeItemId = 'fire_ice';
    } else {
      const h2Current = state.storage.hydrogen ?? 0;
      const d2Current = state.storage.deuterium ?? 0;
      const h2Room = Math.max(0, ORBITAL_COLLECTOR_POOL_CAP - h2Current);
      const d2Room = Math.max(0, ORBITAL_COLLECTOR_POOL_CAP - d2Current);

      const h2Prod = Math.min(
        ((ORBITAL_COLLECTOR_H2_PER_MIN * miningBonus) / 60) * dtSec,
        h2Room,
      );
      const d2Prod = Math.min(
        ((ORBITAL_COLLECTOR_D2_PER_MIN * miningBonus) / 60) * dtSec,
        d2Room,
      );

      if (h2Prod > 0) {
        state.storage.hydrogen = h2Current + h2Prod;
        recordProd(node.boardId, 'hydrogen', h2Prod);
      }
      if (d2Prod > 0) {
        state.storage.deuterium = d2Current + d2Prod;
        recordProd(node.boardId, 'deuterium', d2Prod);
      }
      totalProd = h2Prod + d2Prod;
      state.activeItemId = 'deuterium';
    }

    const instPerMin = (totalProd / dtSec) * 60;
    state.smoothedOutputPerMin += (instPerMin - state.smoothedOutputPerMin) * emaAlpha;
    state.status = totalProd > 0.00001 ? 'RUN' : 'BLOCKED';

    const veinEdgeState = this.edgeStates.get(veinEdge.id);
    if (veinEdgeState) {
      veinEdgeState.active = totalProd > 0.00001;
      veinEdgeState.blocked = totalProd <= 0.00001;
      veinEdgeState.lastItemId = isIceGiant ? 'fire_ice' : 'deuterium';
      veinEdgeState.smoothedFlowPerMin +=
        (instPerMin - veinEdgeState.smoothedFlowPerMin) * emaAlpha;
    }
  }

  private stepFractionator(
    node: InternalSimNode,
    state: NodeSimState,
    dtSec: number,
    eta: number,
    emaAlpha: number,
    recordProd: (boardId: string, itemId: ItemId, amount: number) => void,
    recordCons: (boardId: string, itemId: ItemId, amount: number) => void,
  ): void {
    const in0 = state.inputs['in-0'];
    const out0 = state.outputs['out-0'];
    const out1 = state.outputs['out-1'];
    if (!in0 || !out0 || !out1) return;

    state.activeItemId = 'deuterium';

    if (in0.amount <= 0.00001) {
      state.status = 'STARVED';
      state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
      return;
    }

    const out0Room = Math.max(0, out0.capacity - out0.amount);
    const out1Room = Math.max(0, out1.capacity - out1.amount);
    if (out0Room <= 0.001) {
      state.status = 'BLOCKED';
      state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
      return;
    }

    const sprayTier = getSlotSprayTier(in0);
    state.activeSprayTier = sprayTier;
    const speedBonus = sprayTier !== 0 ? PROLIFERATOR_SPECS[sprayTier].speedBonus : 0;

    const convRate = Math.min(0.5, 0.01 * Math.max(1, node.stackCount));
    const maxFlow = Math.min(
      in0.amount,
      ((FRACTIONATOR_MAX_H2_PER_MIN * (1 + speedBonus)) / 60) *
        Math.max(1, node.stackCount) *
        eta *
        dtSec,
    );

    if (maxFlow <= 0.00001) {
      state.status = eta <= 0.001 ? 'LOW_PWR' : 'IDLE';
      state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
      return;
    }

    let deutProduced = 0;
    let h2Passed = 0;
    let totalConsumed = 0;

    if (out1Room > 0.001) {
      const flowCapByOut0 = out0Room / Math.max(0.01, 1 - convRate);
      const effectiveFlow = Math.min(maxFlow, flowCapByOut0);
      deutProduced = Math.min(effectiveFlow * convRate, out1Room);
      h2Passed = Math.min(effectiveFlow - deutProduced, out0Room);
      totalConsumed = deutProduced + h2Passed;
    } else {
      // out-1 full: bypass without conversion so the hydrogen loop never deadlocks
      h2Passed = Math.min(maxFlow, out0Room);
      totalConsumed = h2Passed;
    }

    const { avgSprayPoints } = takeFromSlot(in0, totalConsumed, false);
    addToSlot(out0, 'hydrogen', h2Passed, avgSprayPoints);
    if (deutProduced > 0) {
      addToSlot(out1, 'deuterium', deutProduced, 0);
      recordCons(node.boardId, 'hydrogen', deutProduced);
      recordProd(node.boardId, 'deuterium', deutProduced);
    }

    const instDeutPerMin = (deutProduced / dtSec) * 60;
    state.smoothedOutputPerMin +=
      (instDeutPerMin - state.smoothedOutputPerMin) * emaAlpha;
    state.status = eta < 0.99 ? 'LOW_PWR' : 'RUN';
  }

  private stepProcessor(
    node: InternalSimNode,
    state: NodeSimState,
    dtSec: number,
    eta: number,
    unlockedRecipes: Set<string>,
    emaAlpha: number,
    recordProd: (boardId: string, itemId: ItemId, amount: number) => void,
    recordCons: (boardId: string, itemId: ItemId, amount: number) => void,
  ): Partial<Record<ItemId, number>> {
    const def = BUILDINGS_BY_ID[node.buildingId];
    const isMatrixLabCraft =
      (node.buildingId === 'matrix_lab' || node.buildingId === 'matrix_lab_mk2') &&
      node.labMode !== 'research';
    const recipe = node.recipeId
      ? RECIPES_BY_ID[node.recipeId]
      : isMatrixLabCraft
        ? RECIPES_BY_ID.matrix_blue
        : undefined;
    if (
      !def ||
      !recipe ||
      getFacilityForBuilding(node.buildingId) !== recipe.facility ||
      !unlockedRecipes.has(recipe.id)
    ) {
      state.status = 'IDLE';
      state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
      return {};
    }

    state.activeItemId = recipe.outputs[0]?.itemId ?? null;

    // Input starvation & spray tier inspection
    let maxCyclesByInput = Infinity;
    let minSprayTier: ProliferatorTier = recipe.inputs.length > 0 ? 3 : 0;
    for (let i = 0; i < recipe.inputs.length; i++) {
      const inSpec = recipe.inputs[i];
      const inSlot = state.inputs[`in-${i}`];
      if (!inSlot || inSlot.itemId !== inSpec.itemId || inSlot.amount <= 0.00001) {
        state.activeSprayTier = 0;
        // Preserve BLOCKED precedence if any output slot is already full
        for (let j = 0; j < recipe.outputs.length; j++) {
          const outSlot = state.outputs[`out-${j}`];
          if (outSlot && outSlot.capacity - outSlot.amount <= 0.001) {
            state.status = 'BLOCKED';
            state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
            return {};
          }
        }
        state.status = 'STARVED';
        state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
        return {};
      }
      maxCyclesByInput = Math.min(maxCyclesByInput, inSlot.amount / inSpec.amount);
      const tier = getSlotSprayTier(inSlot);
      if (tier < minSprayTier) minSprayTier = tier;
    }

    const activeSprayTier = minSprayTier;
    state.activeSprayTier = activeSprayTier;
    const effectiveMode =
      recipe.speedupOnly || node.proliferatorMode === 'speedup'
        ? 'speedup'
        : 'extra';
    const prolifSpec = activeSprayTier !== 0 ? PROLIFERATOR_SPECS[activeSprayTier] : null;
    const speedBonusMult =
      prolifSpec && effectiveMode === 'speedup' ? 1 + prolifSpec.speedBonus : 1;
    const extraOutputMult =
      prolifSpec && effectiveMode === 'extra' ? 1 + prolifSpec.extraBonus : 1;

    // Backpressure check: if ANY output slot is full -> BLOCKED!
    let maxCyclesByOutput = Infinity;
    for (let i = 0; i < recipe.outputs.length; i++) {
      const outSpec = recipe.outputs[i];
      const outSlot = state.outputs[`out-${i}`];
      if (!outSlot) return {};
      const headroom = outSlot.capacity - outSlot.amount;
      if (headroom <= 0.001) {
        state.status = 'BLOCKED';
        state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
        return {};
      }
      maxCyclesByOutput = Math.min(
        maxCyclesByOutput,
        headroom / (outSpec.amount * extraOutputMult),
      );
    }

    const maxCyclesByRate =
      ((node.stackCount * def.speedMultiplier * speedBonusMult * eta) /
        recipe.durationSec) *
      dtSec;
    const cycles = Math.min(maxCyclesByRate, maxCyclesByInput, maxCyclesByOutput);

    if (cycles <= 0) {
      state.status = eta <= 0.001 ? 'LOW_PWR' : 'IDLE';
      state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
      return {};
    }

    for (let i = 0; i < recipe.inputs.length; i++) {
      const inSpec = recipe.inputs[i];
      const inSlot = state.inputs[`in-${i}`];
      const used = cycles * inSpec.amount;
      takeFromSlot(inSlot, used, false);
      recordCons(node.boardId, inSpec.itemId, used);
    }

    const producedMap: Partial<Record<ItemId, number>> = {};
    let totalOutCount = 0;
    for (let i = 0; i < recipe.outputs.length; i++) {
      const outSpec = recipe.outputs[i];
      const outSlot = state.outputs[`out-${i}`];
      const delta = cycles * outSpec.amount * extraOutputMult;
      addToSlot(outSlot, outSpec.itemId, delta, 0);
      producedMap[outSpec.itemId] = (producedMap[outSpec.itemId] ?? 0) + delta;
      recordProd(node.boardId, outSpec.itemId, delta);
      totalOutCount += delta;
    }

    const instPerMin = (totalOutCount / dtSec) * 60;
    state.smoothedOutputPerMin += (instPerMin - state.smoothedOutputPerMin) * emaAlpha;
    state.status = eta < 0.99 ? 'LOW_PWR' : 'RUN';
    return producedMap;
  }

  private completeActiveTech(techId: TechId, progress: TechProgressEntry): void {
    const tech = TECH_BY_ID[techId];
    if (!tech) return;

    if (tech.isInfinite) {
      const nextLevel =
        getInfiniteTechLevel(this.infiniteTechLevels, techId) + 1;
      this.infiniteTechLevels[techId] = nextLevel;

      progress.em_matrix = 0;
      progress.energy_matrix = 0;
      progress.structure_matrix = 0;
      progress.information_matrix = 0;
      progress.gravity_matrix = 0;
      progress.universe_matrix = 0;

      const idx = this.researchQueue.indexOf(techId);
      const remainingQueue =
        idx >= 0
          ? [
              ...this.researchQueue.slice(0, idx),
              ...this.researchQueue.slice(idx + 1),
            ]
          : [...this.researchQueue];
      this.researchQueue = normalizeResearchQueue(
        remainingQueue,
        this.unlockedTechIds,
      );
      this.activeTechId = this.researchQueue[0] ?? null;
      this.clearResearchMissingMatrices();

      this.pendingTechUnlocks.push({
        techId,
        techName: `${tech.name} Lv.${nextLevel}`,
        infiniteLevel: nextLevel,
        nextTechId: this.activeTechId,
        nextTechName: this.activeTechId
          ? (TECH_BY_ID[this.activeTechId]?.name ?? null)
          : null,
      });
      return;
    }

    const costYellow = tech.cost.structure_matrix ?? 0;
    const costPurple = tech.cost.information_matrix ?? 0;
    const costGreen = tech.cost.gravity_matrix ?? 0;
    const costWhite = tech.cost.universe_matrix ?? 0;

    progress.em_matrix = tech.cost.em_matrix;
    progress.energy_matrix = tech.cost.energy_matrix;
    if (costYellow > 0) progress.structure_matrix = costYellow;
    if (costPurple > 0) progress.information_matrix = costPurple;
    if (costGreen > 0) progress.gravity_matrix = costGreen;
    if (costWhite > 0) progress.universe_matrix = costWhite;

    const newlyUnlocked = !this.unlockedTechIds.includes(techId);
    if (newlyUnlocked) {
      this.unlockedTechIds.push(techId);
    }

    this.researchQueue = normalizeResearchQueue(
      this.researchQueue.filter((id) => id !== techId),
      this.unlockedTechIds,
    );
    this.activeTechId = this.researchQueue[0] ?? null;
    this.clearResearchMissingMatrices();

    if (newlyUnlocked) {
      this.pendingTechUnlocks.push({
        techId,
        techName: tech.name,
        nextTechId: this.activeTechId,
        nextTechName: this.activeTechId
          ? (TECH_BY_ID[this.activeTechId]?.name ?? null)
          : null,
      });
    }
  }

  private stepResearchLab(
    node: InternalSimNode,
    state: NodeSimState,
    dtSec: number,
    eta: number,
    emaAlpha: number,
    recordCons: (boardId: string, itemId: ItemId, amount: number) => void,
  ): void {
    // 1. Keep activeTechId strictly bound to queue head
    if (
      !this.activeTechId ||
      this.activeTechId !== (this.researchQueue[0] ?? null) ||
      !canResearchTech(this.activeTechId, this.unlockedTechIds)
    ) {
      this.researchQueue = normalizeResearchQueue(
        this.researchQueue,
        this.unlockedTechIds,
      );
      this.activeTechId = this.researchQueue[0] ?? null;
    }

    const techId = this.activeTechId;
    if (!techId || !canResearchTech(techId, this.unlockedTechIds)) {
      state.missingMatrices = [];
      state.activeSprayTier = 0;
      state.status = 'IDLE';
      state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
      return;
    }

    const effectiveCost = getTechCostForLevel(techId, this.infiniteTechLevels);
    const progress =
      this.techProgress[techId] ??
      (this.techProgress[techId] = {
        em_matrix: 0,
        energy_matrix: 0,
        structure_matrix: 0,
        information_matrix: 0,
        gravity_matrix: 0,
        universe_matrix: 0,
      });

    // 2. Collect remaining demand set S
    const remainingChannels: Array<{
      handleId: (typeof MATRIX_RESEARCH_CHANNELS)[number]['handleId'];
      itemId: (typeof MATRIX_RESEARCH_CHANNELS)[number]['itemId'];
      remaining: number;
    }> = [];

    for (const ch of MATRIX_RESEARCH_CHANNELS) {
      const targetCost = effectiveCost[ch.itemId] ?? 0;
      const done = progress[ch.itemId] ?? 0;
      const remaining = Math.max(0, targetCost - done);
      if (remaining > 1e-4) {
        remainingChannels.push({
          handleId: ch.handleId,
          itemId: ch.itemId,
          remaining,
        });
      }
    }

    if (remainingChannels.length === 0) {
      state.missingMatrices = [];
      this.completeActiveTech(techId, progress);
      state.status = this.activeTechId ? 'RUN' : 'IDLE';
      return;
    }

    // 3. Strict synchronized starvation check BEFORE power eta check
    //    (Zero consumption across ALL channels if any required matrix is missing)
    const missing: ItemId[] = [];
    let minSprayTier: ProliferatorTier = 3;
    for (const ch of remainingChannels) {
      const slot = state.inputs[ch.handleId];
      const avail = slot?.amount ?? 0;
      if (avail <= 1e-5) {
        missing.push(ch.itemId);
      } else {
        const tier = getSlotSprayTier(slot);
        if (tier < minSprayTier) minSprayTier = tier;
      }
    }

    if (missing.length > 0) {
      state.missingMatrices = missing;
      state.activeSprayTier = 0;
      state.status = 'STARVED';
      state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
      return;
    }

    // 4. All required matrices present: clear missing flag, check power, consume proportionally
    state.missingMatrices = [];
    state.activeSprayTier = minSprayTier;

    if (eta <= 0.001) {
      state.status = 'LOW_PWR';
      state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
      return;
    }

    const prolifSpec = minSprayTier !== 0 ? PROLIFERATOR_SPECS[minSprayTier] : null;
    const isSpeedup = node.proliferatorMode === 'speedup';
    const prolifSpeedMult = prolifSpec && isSpeedup ? 1 + prolifSpec.speedBonus : 1;
    const extraYieldMult = prolifSpec && !isSpeedup ? 1 + prolifSpec.extraBonus : 1;

    let rTotal = 0;
    for (const ch of remainingChannels) {
      rTotal += ch.remaining;
    }

    const speedMult = BUILDINGS_BY_ID[node.buildingId]?.speedMultiplier ?? 1;
    const infResearchMult = getResearchSpeedMultiplier(this.infiniteTechLevels);
    // maxConsRate is max TOTAL matrix consumption shared proportionally across all required channels;
    // total progress gained is totalCons * extraYieldMult
    const maxConsRate =
      RESEARCH_RATE_PER_LAYER_PER_SEC *
      speedMult *
      infResearchMult *
      prolifSpeedMult *
      node.stackCount *
      eta *
      dtSec;
    const maxProgressRate = maxConsRate * extraYieldMult;

    let maxProgressByStock = Infinity;
    for (const ch of remainingChannels) {
      const avail = state.inputs[ch.handleId]?.amount ?? 0;
      const weight = ch.remaining / rTotal;
      maxProgressByStock = Math.min(
        maxProgressByStock,
        (avail * extraYieldMult) / weight,
      );
    }

    const deltaProgress = Math.min(maxProgressRate, rTotal, maxProgressByStock);
    let totalConsumed = 0;

    if (deltaProgress > 0) {
      for (const ch of remainingChannels) {
        const slot = state.inputs[ch.handleId];
        if (!slot) continue;
        const weight = ch.remaining / rTotal;
        const desiredProgress = Math.min(ch.remaining, deltaProgress * weight);
        const take = Math.min(slot.amount, desiredProgress / extraYieldMult);
        if (take <= 0) continue;

        takeFromSlot(slot, take, false);
        const gain = Math.min(ch.remaining, take * extraYieldMult);
        const done = progress[ch.itemId] ?? 0;
        progress[ch.itemId] = done + gain;
        recordCons(node.boardId, ch.itemId, take);
        if (ch.itemId === 'universe_matrix') {
          this.totalUniverseMatrixUploaded += gain;
        }
        totalConsumed += take;
      }
    }

    const instPerMin = (totalConsumed / dtSec) * 60;
    state.smoothedOutputPerMin += (instPerMin - state.smoothedOutputPerMin) * emaAlpha;
    state.status = eta < 0.99 ? 'LOW_PWR' : 'RUN';

    // 5. Unlock settlement & seamless transition to next queued tech
    const costYellow = effectiveCost.structure_matrix ?? 0;
    const costPurple = effectiveCost.information_matrix ?? 0;
    const costGreen = effectiveCost.gravity_matrix ?? 0;
    const costWhite = effectiveCost.universe_matrix ?? 0;
    if (
      progress.em_matrix >= effectiveCost.em_matrix - 1e-4 &&
      progress.energy_matrix >= effectiveCost.energy_matrix - 1e-4 &&
      (progress.structure_matrix ?? 0) >= costYellow - 1e-4 &&
      (progress.information_matrix ?? 0) >= costPurple - 1e-4 &&
      (progress.gravity_matrix ?? 0) >= costGreen - 1e-4 &&
      (progress.universe_matrix ?? 0) >= costWhite - 1e-4
    ) {
      this.completeActiveTech(techId, progress);
    }
  }

  private pickResearchMatrixFromStorage(
    srcState: NodeSimState,
    tgt: InternalSimNode,
    tgtState: NodeSimState,
    tgtHandle: string,
  ): { itemId: ItemId | null; available: number } {
    const activeTechId = this.activeTechId;
    if (activeTechId && canResearchTech(activeTechId, this.unlockedTechIds)) {
      const effectiveCost = getTechCostForLevel(
        activeTechId,
        this.infiniteTechLevels,
      );
      const progress = this.techProgress[activeTechId];
      for (const ch of MATRIX_RESEARCH_CHANNELS) {
        const remaining =
          (effectiveCost[ch.itemId] ?? 0) - (progress?.[ch.itemId] ?? 0);
        if (remaining <= 1e-4) continue;
        const qty = srcState.storage[ch.itemId] ?? 0;
        if (
          qty > 0.00001 &&
          this.canTargetAcceptItem(tgt, tgtState, tgtHandle, ch.itemId)
        ) {
          return { itemId: ch.itemId, available: qty };
        }
      }
    }

    let blockedCandidate: ItemId | null = null;
    let blockedQty = 0;
    for (const ch of MATRIX_RESEARCH_CHANNELS) {
      const qty = srcState.storage[ch.itemId] ?? 0;
      if (qty > 0.00001) {
        if (this.canTargetAcceptItem(tgt, tgtState, tgtHandle, ch.itemId)) {
          return { itemId: ch.itemId, available: qty };
        }
        if (
          !blockedCandidate &&
          this.isTargetPortCompatibleWithItem(tgt, tgtState, tgtHandle, ch.itemId)
        ) {
          blockedCandidate = ch.itemId;
          blockedQty = qty;
        }
      }
    }

    if (blockedCandidate) {
      return { itemId: blockedCandidate, available: blockedQty };
    }
    return { itemId: null, available: 0 };
  }

  private resolveExpectedTargetItemId(
    tgt: InternalSimNode,
    tgtState: NodeSimState,
    tgtHandle: string,
  ): ItemId | null {
    switch (tgt.buildingId) {
      case 'matrix_lab':
      case 'matrix_lab_mk2':
        if (tgt.labMode === 'research') return null;
        return tgtState.inputs[tgtHandle]?.itemId ?? null;
      case 'mini_fusion_plant':
        return 'deuteron_fuel_rod';
      case 'artificial_star':
        return 'antimatter_fuel_rod';
      case 'ray_receiver':
        return 'graviton_lens';
      case 'energy_exchanger': {
        const mode = tgt.exchangerMode ?? 'standby';
        if (mode === 'charge') return 'accumulator';
        if (mode === 'discharge') return 'accumulator_full';
        return null;
      }
      case 'em_rail_ejector':
        return 'solar_sail';
      case 'vertical_launching_silo':
        return 'small_carrier_rocket';
      case 'landing_pod':
      case 'storage_mk1':
      case 'storage_mk2':
      case 'fluid_tank':
      case 'planetary_logistics_station':
      case 'interstellar_logistics_station':
      case 'thermal_power_plant':
        return null;
      default:
        return tgtState.inputs[tgtHandle]?.itemId ?? null;
    }
  }

  private isTargetPortCompatibleWithItem(
    tgt: InternalSimNode,
    tgtState: NodeSimState,
    tgtHandle: string,
    itemId: ItemId,
  ): boolean {
    switch (tgt.buildingId) {
      case 'landing_pod':
      case 'storage_mk1':
      case 'storage_mk2':
        return true;
      case 'fluid_tank':
        return isFluidItem(itemId);
      case 'planetary_logistics_station':
        return getEffectiveLogisticsSlots(tgt).some((s) => s.itemId === itemId);
      case 'interstellar_logistics_station':
        return (
          itemId === 'space_warper' ||
          getEffectiveLogisticsSlots(tgt).some((s) => s.itemId === itemId)
        );
      case 'matrix_lab':
      case 'matrix_lab_mk2': {
        if (tgt.labMode === 'research') {
          return Boolean(
            tgtState.inputs[tgtHandle] && getResearchMatrixSlot(tgtState, itemId),
          );
        }
        const slot = tgtState.inputs[tgtHandle];
        return Boolean(slot && slot.itemId === itemId);
      }
      case 'spray_coater': {
        if (tgtHandle !== 'in-0' && !getProliferatorTierForItem(itemId)) {
          return false;
        }
        const slot = tgtState.inputs[tgtHandle];
        if (!slot) return false;
        return !slot.itemId || slot.itemId === itemId;
      }
      case 'automatic_piler':
      case 'traffic_monitor':
      case 'splitter':
      case 'belt_junction':
      case 'underground_tunnel': {
        const slot = tgtState.inputs[tgtHandle];
        if (!slot) return false;
        return !slot.itemId || slot.itemId === itemId;
      }
      case 'thermal_power_plant': {
        if (!isThermalFuel(itemId)) return false;
        const slot = tgtState.inputs['in-0'];
        if (!slot) return false;
        return !slot.itemId || slot.itemId === itemId;
      }
      case 'mini_fusion_plant':
        return itemId === 'deuteron_fuel_rod' && Boolean(tgtState.inputs['in-0']);
      case 'artificial_star':
        return itemId === 'antimatter_fuel_rod' && Boolean(tgtState.inputs['in-0']);
      case 'ray_receiver':
        return itemId === 'graviton_lens' && Boolean(tgtState.inputs['in-0']);
      case 'energy_exchanger': {
        const mode = tgt.exchangerMode ?? 'standby';
        if (mode === 'charge') {
          return itemId === 'accumulator' && Boolean(tgtState.inputs['in-0']);
        }
        if (mode === 'discharge') {
          return itemId === 'accumulator_full' && Boolean(tgtState.inputs['in-0']);
        }
        return false;
      }
      case 'em_rail_ejector':
        return itemId === 'solar_sail' && Boolean(tgtState.inputs['in-0']);
      case 'vertical_launching_silo':
        return itemId === 'small_carrier_rocket' && Boolean(tgtState.inputs['in-0']);
      default: {
        const slot = tgtState.inputs[tgtHandle];
        return Boolean(slot && slot.itemId === itemId);
      }
    }
  }

  private canTargetAcceptItem(
    tgt: InternalSimNode,
    tgtState: NodeSimState,
    tgtHandle: string,
    itemId: ItemId,
  ): boolean {
    switch (tgt.buildingId) {
      case 'landing_pod':
        return this.getBackpackHeadroom(itemId) > 0.001;
      case 'storage_mk1':
      case 'storage_mk2': {
        return this.getStorageHeadroom(tgt, tgtState, itemId, false) > 0.001;
      }
      case 'fluid_tank':
        return isFluidItem(itemId) && this.getStorageHeadroom(tgt, tgtState, itemId, false) > 0.001;
      case 'planetary_logistics_station':
        return this.getStationSlotHeadroom(tgt, tgtState, itemId) > 0.001;
      case 'interstellar_logistics_station': {
        const slotRoom = this.getStationSlotHeadroom(tgt, tgtState, itemId);
        if (slotRoom > 0.001) return true;
        if (itemId === 'space_warper') {
          return WARPER_AUTO_FILL_CAP - tgtState.warperCount > 0.001;
        }
        return false;
      }
      case 'matrix_lab':
      case 'matrix_lab_mk2': {
        if (tgt.labMode === 'research') {
          if (!tgtState.inputs[tgtHandle]) return false;
          const slot = getResearchMatrixSlot(tgtState, itemId);
          return Boolean(slot && slot.amount < slot.capacity - 0.001);
        }
        const slot = tgtState.inputs[tgtHandle];
        if (!slot) return false;
        return slot.itemId === itemId && slot.amount < slot.capacity - 0.001;
      }
      case 'spray_coater': {
        if (tgtHandle !== 'in-0' && !getProliferatorTierForItem(itemId)) {
          return false;
        }
        const slot = tgtState.inputs[tgtHandle];
        if (!slot) return false;
        return (!slot.itemId || slot.itemId === itemId) && slot.amount < slot.capacity - 0.001;
      }
      case 'automatic_piler':
      case 'traffic_monitor':
      case 'splitter':
      case 'belt_junction':
      case 'underground_tunnel': {
        const slot = tgtState.inputs[tgtHandle];
        if (!slot) return false;
        return (!slot.itemId || slot.itemId === itemId) && slot.amount < slot.capacity - 0.001;
      }
      case 'thermal_power_plant': {
        if (!isThermalFuel(itemId)) return false;
        const slot = tgtState.inputs['in-0'];
        if (!slot) return false;
        return (!slot.itemId || slot.itemId === itemId) && slot.amount < slot.capacity - 0.001;
      }
      case 'mini_fusion_plant': {
        if (itemId !== 'deuteron_fuel_rod') return false;
        const slot = tgtState.inputs['in-0'];
        return Boolean(slot && slot.amount < slot.capacity - 0.001);
      }
      case 'artificial_star': {
        if (itemId !== 'antimatter_fuel_rod') return false;
        const slot = tgtState.inputs['in-0'];
        return Boolean(slot && slot.amount < slot.capacity - 0.001);
      }
      case 'ray_receiver': {
        if (itemId !== 'graviton_lens') return false;
        const slot = tgtState.inputs['in-0'];
        return Boolean(slot && slot.amount < slot.capacity - 0.001);
      }
      case 'energy_exchanger': {
        const mode = tgt.exchangerMode ?? 'standby';
        if (mode === 'charge' && itemId !== 'accumulator') return false;
        if (mode === 'discharge' && itemId !== 'accumulator_full') return false;
        if (mode === 'standby') return false;
        const slot = tgtState.inputs['in-0'];
        return Boolean(slot && slot.amount < slot.capacity - 0.001);
      }
      case 'em_rail_ejector': {
        if (itemId !== 'solar_sail') return false;
        const slot = tgtState.inputs['in-0'];
        return Boolean(slot && slot.amount < slot.capacity - 0.001);
      }
      case 'vertical_launching_silo': {
        if (itemId !== 'small_carrier_rocket') return false;
        const slot = tgtState.inputs['in-0'];
        return Boolean(slot && slot.amount < slot.capacity - 0.001);
      }
      default: {
        const slot = tgtState.inputs[tgtHandle];
        if (!slot) return false;
        return slot.itemId === itemId && slot.amount < slot.capacity - 0.001;
      }
    }
  }

  private getTargetHeadroom(
    tgt: InternalSimNode,
    tgtState: NodeSimState,
    tgtHandle: string,
    itemId: ItemId,
  ): number {
    switch (tgt.buildingId) {
      case 'landing_pod':
        return this.getBackpackHeadroom(itemId);
      case 'storage_mk1':
      case 'storage_mk2': {
        return this.getStorageHeadroom(tgt, tgtState, itemId, false);
      }
      case 'fluid_tank':
        if (!isFluidItem(itemId)) return 0;
        return this.getStorageHeadroom(tgt, tgtState, itemId, false);
      case 'planetary_logistics_station':
        return this.getStationSlotHeadroom(tgt, tgtState, itemId);
      case 'interstellar_logistics_station': {
        const slotRoom = this.getStationSlotHeadroom(tgt, tgtState, itemId);
        if (itemId === 'space_warper') {
          return slotRoom + Math.max(0, WARPER_AUTO_FILL_CAP - tgtState.warperCount);
        }
        return slotRoom;
      }
      case 'matrix_lab':
      case 'matrix_lab_mk2': {
        if (tgt.labMode === 'research') {
          if (!tgtState.inputs[tgtHandle]) return 0;
          const slot = getResearchMatrixSlot(tgtState, itemId);
          return slot ? Math.max(0, slot.capacity - slot.amount) : 0;
        }
        const slot = tgtState.inputs[tgtHandle];
        if (!slot || slot.itemId !== itemId) return 0;
        return Math.max(0, slot.capacity - slot.amount);
      }
      case 'spray_coater': {
        if (tgtHandle !== 'in-0' && !getProliferatorTierForItem(itemId)) return 0;
        const slot = tgtState.inputs[tgtHandle];
        if (!slot) return 0;
        if (slot.itemId && slot.itemId !== itemId) return 0;
        return Math.max(0, slot.capacity - slot.amount);
      }
      case 'automatic_piler':
      case 'traffic_monitor':
      case 'splitter':
      case 'belt_junction':
      case 'underground_tunnel': {
        const slot = tgtState.inputs[tgtHandle];
        if (!slot) return 0;
        if (slot.itemId && slot.itemId !== itemId) return 0;
        return Math.max(0, slot.capacity - slot.amount);
      }
      case 'thermal_power_plant': {
        if (!isThermalFuel(itemId)) return 0;
        const slot = tgtState.inputs['in-0'];
        if (!slot) return 0;
        if (slot.itemId && slot.itemId !== itemId) return 0;
        return Math.max(0, slot.capacity - slot.amount);
      }
      case 'mini_fusion_plant': {
        if (itemId !== 'deuteron_fuel_rod') return 0;
        const slot = tgtState.inputs['in-0'];
        return slot ? Math.max(0, slot.capacity - slot.amount) : 0;
      }
      case 'artificial_star': {
        if (itemId !== 'antimatter_fuel_rod') return 0;
        const slot = tgtState.inputs['in-0'];
        return slot ? Math.max(0, slot.capacity - slot.amount) : 0;
      }
      case 'ray_receiver': {
        if (itemId !== 'graviton_lens') return 0;
        const slot = tgtState.inputs['in-0'];
        return slot ? Math.max(0, slot.capacity - slot.amount) : 0;
      }
      case 'energy_exchanger': {
        const mode = tgt.exchangerMode ?? 'standby';
        if (mode === 'charge' && itemId !== 'accumulator') return 0;
        if (mode === 'discharge' && itemId !== 'accumulator_full') return 0;
        if (mode === 'standby') return 0;
        const slot = tgtState.inputs['in-0'];
        return slot ? Math.max(0, slot.capacity - slot.amount) : 0;
      }
      case 'em_rail_ejector': {
        if (itemId !== 'solar_sail') return 0;
        const slot = tgtState.inputs['in-0'];
        return slot ? Math.max(0, slot.capacity - slot.amount) : 0;
      }
      case 'vertical_launching_silo': {
        if (itemId !== 'small_carrier_rocket') return 0;
        const slot = tgtState.inputs['in-0'];
        return slot ? Math.max(0, slot.capacity - slot.amount) : 0;
      }
      default: {
        const slot = tgtState.inputs[tgtHandle];
        if (!slot || slot.itemId !== itemId) return 0;
        return Math.max(0, slot.capacity - slot.amount);
      }
    }
  }

  private depositToTarget(
    tgt: InternalSimNode,
    tgtState: NodeSimState,
    tgtHandle: string,
    itemId: ItemId,
    amount: number,
    avgSprayPoints = 0,
  ): void {
    if (tgt.buildingId === 'landing_pod') {
      this.warehouse[itemId] = (this.warehouse[itemId] ?? 0) + amount;
      return;
    }
    if (
      tgt.buildingId === 'storage_mk1' ||
      tgt.buildingId === 'storage_mk2' ||
      tgt.buildingId === 'fluid_tank' ||
      tgt.buildingId === 'planetary_logistics_station' ||
      tgt.buildingId === 'interstellar_logistics_station'
    ) {
      if (
        tgt.buildingId === 'interstellar_logistics_station' &&
        itemId === 'space_warper'
      ) {
        const slotRoom = this.getStationSlotHeadroom(tgt, tgtState, itemId);
        const toSlot = Math.min(amount, slotRoom);
        if (toSlot > 0.00001) {
          addToStorage(tgtState, itemId, toSlot, avgSprayPoints);
        }
        const rem = amount - toSlot;
        if (rem > 0.00001 && tgtState.warperCount < WARPER_AUTO_FILL_CAP) {
          tgtState.warperCount = Math.min(
            WARPER_AUTO_FILL_CAP,
            tgtState.warperCount + rem,
          );
        }
        return;
      }
      addToStorage(tgtState, itemId, amount, avgSprayPoints);
      return;
    }
    if (isResearchModeLab(tgt)) {
      const slot = getResearchMatrixSlot(tgtState, itemId);
      if (slot) {
        addToSlot(slot, itemId, amount, avgSprayPoints);
      }
      return;
    }
    const slot = tgtState.inputs[tgtHandle];
    if (slot) {
      addToSlot(slot, itemId, amount, avgSprayPoints);
    }
  }

  private computeBufferRatio(node: InternalSimNode, state: NodeSimState): number {
    if (
      node.buildingId === 'storage_mk1' ||
      node.buildingId === 'storage_mk2' ||
      node.buildingId === 'fluid_tank'
    ) {
      const totalSlots = this.getStorageTotalSlots(node);
      let fractionalSlots = 0;
      for (const [id, qty] of Object.entries(state.storage)) {
        if (typeof qty === 'number' && qty > 0.0001) {
          fractionalSlots += qty / getItemStackSize(id as ItemId);
        }
      }
      return Math.min(1, fractionalSlots / Math.max(1, totalSlots));
    }
    if (
      node.buildingId === 'planetary_logistics_station' ||
      node.buildingId === 'interstellar_logistics_station'
    ) {
      const slots = getEffectiveLogisticsSlots(node);
      if (slots.length === 0) return 0;
      let totalCap = 0;
      let totalStored = 0;
      for (const s of slots) {
        if (!s.itemId) continue;
        totalCap += s.maxQuota;
        totalStored += state.storage[s.itemId] ?? 0;
      }
      return totalCap > 0 ? Math.min(1, totalStored / totalCap) : 0;
    }
    if (node.buildingId === 'orbital_collector') {
      const stored =
        (state.storage.hydrogen ?? 0) +
        (state.storage.deuterium ?? 0) +
        (state.storage.fire_ice ?? 0);
      return Math.min(1, stored / (ORBITAL_COLLECTOR_POOL_CAP * 2));
    }
    if (node.buildingId === 'accumulator_node') {
      const cap = ACCUMULATOR_CAPACITY_KJ * Math.max(1, node.stackCount);
      return Math.min(1, Math.max(0, state.energyKj / Math.max(1, cap)));
    }
    if (node.buildingId === 'ore_vein') {
      if (
        !this.isOrbitalGiantBoard(node.boardId) &&
        node.veinResource &&
        isMinableSolidVein(node.veinResource) &&
        state.veinInitial !== undefined &&
        state.veinInitial > 0
      ) {
        return Math.min(
          1,
          Math.max(0, (state.veinRemaining ?? state.veinInitial) / state.veinInitial),
        );
      }
      if (node.veinResource === 'crude_oil') {
        const baseYield = node.veinYieldRate ?? OIL_EXTRACTOR_DEFAULT_RATE_PER_MIN;
        const extracted = state.veinExtracted ?? 0;
        const effYield = Math.max(
          OIL_MIN_YIELD_PER_MIN,
          baseYield * Math.pow(0.5, extracted / OIL_HALF_LIFE_EXTRACTED),
        );
        return Math.min(1, Math.max(0, effYield / Math.max(1, baseYield)));
      }
      return 1;
    }
    if (node.buildingId === 'magma_fissure') return 1;
    if (node.buildingId === 'geothermal_power_plant') {
      return node.enabled && state.status === 'RUN' ? 1 : 0;
    }
    if (
      node.buildingId === 'landing_pod' ||
      node.buildingId === 'wind_turbine' ||
      node.buildingId === 'solar_panel'
    ) {
      return node.enabled ? 1 : 0;
    }
    if (node.buildingId === 'ray_receiver') {
      const stack = Math.max(1, node.stackCount);
      if (node.receiverMode === 'photon') {
        const outSlot = state.outputs['out-0'];
        return outSlot
          ? Math.min(1, Math.max(0, outSlot.amount / Math.max(1, outSlot.capacity)))
          : 0;
      }
      const lensSlot = state.inputs['in-0'];
      const hasLens = Boolean(
        lensSlot && lensSlot.itemId === 'graviton_lens' && lensSlot.amount > 1e-5,
      );
      const lensSprayTier = hasLens ? getSlotSprayTier(lensSlot) : 0;
      const lensBoost = hasLens
        ? lensSprayTier !== 0
          ? 2 * (1 + PROLIFERATOR_SPECS[lensSprayTier].speedBonus)
          : 2
        : 1;
      return Math.min(
        1,
        Math.max(0, state.powerKw / (RAY_RECEIVER_MAX_OUT_KW * lensBoost * stack)),
      );
    }
    if (node.buildingId === 'spray_coater') {
      const tier = state.proliferatorTier;
      if (tier === 0 || state.proliferatorCharges <= 1e-5) return 0;
      const cap = PROLIFERATOR_SPECS[tier].baseCharges * 1.5;
      return Math.min(1, state.proliferatorCharges / Math.max(1, cap));
    }
    if (
      (node.buildingId === 'matrix_lab' || node.buildingId === 'matrix_lab_mk2') &&
      node.labMode === 'research'
    ) {
      const activeTech = this.activeTechId ? TECH_BY_ID[this.activeTechId] : undefined;
      const required = activeTech
        ? getRequiredTechMatrices(activeTech, this.infiniteTechLevels)
        : [];
      if (required.length > 0) {
        let sum = 0;
        for (const spec of required) {
          const slot = state.inputs[spec.handleId];
          if (slot) {
            sum += slot.amount / Math.max(1, slot.capacity);
          }
        }
        return Math.min(1, sum / required.length);
      }
    }
    const outSlots = Object.values(state.outputs);
    if (outSlots.length > 0) {
      let maxRatio = 0;
      for (const s of outSlots) {
        maxRatio = Math.max(maxRatio, s.amount / Math.max(1, s.capacity));
      }
      return Math.min(1, maxRatio);
    }
    const inSlots = Object.values(state.inputs);
    if (inSlots.length > 0) {
      let avg = 0;
      for (const s of inSlots) {
        avg += s.amount / Math.max(1, s.capacity);
      }
      return Math.min(1, avg / inSlots.length);
    }
    return 0;
  }

  private toPortBufferList(map: Record<string, SlotBuffer>): PortBufferSnapshot[] {
    return Object.entries(map).map(([handleId, s]) => {
      const sprayLevel = getSlotSprayTier(s);
      return {
        handleId,
        itemId: s.itemId,
        amount: Number(s.amount.toFixed(1)),
        capacity: s.capacity,
        ...(sprayLevel > 0 ? { sprayLevel } : {}),
      };
    });
  }

  private toItemRatesRecord(
    map: Map<ItemId, SmoothedRatePair> | undefined,
  ): Partial<Record<ItemId, ItemRateEntry>> {
    const out: Partial<Record<ItemId, ItemRateEntry>> = {};
    if (!map) return out;
    for (const [itemId, pair] of map.entries()) {
      const prodPerMin = Number(pair.prod.toFixed(1));
      const consPerMin = Number(pair.cons.toFixed(1));
      if (prodPerMin > 0 || consPerMin > 0) {
        out[itemId] = { prodPerMin, consPerMin };
      }
    }
    return out;
  }

  getTelemetrySnapshot(): EngineTelemetrySnapshot {
    const nodeMetrics: Record<string, NodeRuntimeMetrics> = {};
    const edgeMetrics: Record<string, EdgeRuntimeMetrics> = {};

    let totalThroughput = 0;
    let activeBoardNodeCount = 0;
    let activeBoardEdgeCount = 0;

    for (const node of this.topLevelNodes.values()) {
      if (node.boardId === this.activeBoardId) {
        activeBoardNodeCount += 1;
      }
      const boardEta = this.boardEta.get(node.boardId) ?? 1;

      if (node.buildingId === 'blueprint_module' && node.blueprint) {
        let aggPowerKw = 0;
        let aggThroughput = 0;
        let worstStatus: EngineNodeStatus = node.enabled ? 'RUN' : 'HALT';
        let worstSeverity = -1;
        let bufSum = 0;
        let count = 0;

        for (const inner of node.blueprint.internalNodes) {
          const simId = `${node.id}::${inner.id}`;
          const simNode = this.simNodes.get(simId);
          const simState = this.nodeStates.get(simId);
          if (!simNode || !simState) continue;
          aggPowerKw += simState.powerKw;
          bufSum += this.computeBufferRatio(simNode, simState);
          count += 1;
          const sev = STATUS_SEVERITY[simState.status] ?? 0;
          if (sev > worstSeverity) {
            worstSeverity = sev;
            worstStatus = simState.status;
          }
        }

        const inputBuffers: PortBufferSnapshot[] = node.blueprint.inputPorts.map((p) => {
          const st = this.nodeStates.get(`${node.id}::${p.internalNodeId}`);
          const slot = st?.inputs[p.internalHandleId];
          const sprayLevel = slot ? getSlotSprayTier(slot) : 0;
          return {
            handleId: p.handleId,
            itemId: slot?.itemId ?? p.itemId ?? null,
            amount: Number((slot?.amount ?? 0).toFixed(1)),
            capacity: slot?.capacity ?? 16,
            ...(sprayLevel > 0 ? { sprayLevel } : {}),
          };
        });

        const countedOutputNodes = new Set<string>();
        const outputBuffers: PortBufferSnapshot[] = node.blueprint.outputPorts.map((p) => {
          const st = this.nodeStates.get(`${node.id}::${p.internalNodeId}`);
          const slot = st?.outputs[p.internalHandleId];
          const sprayLevel = slot ? getSlotSprayTier(slot) : 0;
          if (st && !countedOutputNodes.has(p.internalNodeId)) {
            countedOutputNodes.add(p.internalNodeId);
            aggThroughput += st.smoothedOutputPerMin;
          }
          return {
            handleId: p.handleId,
            itemId: slot?.itemId ?? p.itemId ?? null,
            amount: Number((slot?.amount ?? 0).toFixed(1)),
            capacity: slot?.capacity ?? 16,
            ...(sprayLevel > 0 ? { sprayLevel } : {}),
          };
        });

        nodeMetrics[node.id] = {
          nodeId: node.id,
          status: node.enabled ? worstStatus : 'HALT',
          bufferRatio: count > 0 ? Number((bufSum / count).toFixed(3)) : 0,
          loadRatio: node.enabled ? boardEta : 0,
          throughputPerMin: Number(aggThroughput.toFixed(1)),
          powerKw: Number(aggPowerKw.toFixed(1)),
          inputBuffers,
          outputBuffers,
          activeTick: this.tickCount,
        };

        if (node.boardId === this.activeBoardId && node.enabled) {
          totalThroughput += aggThroughput;
        }
        continue;
      }

      const simNode = this.simNodes.get(node.id);
      const state = this.nodeStates.get(node.id);
      if (!simNode || !state) continue;

      const bufferRatio = this.computeBufferRatio(simNode, state);
      const hasStorage =
        node.buildingId === 'storage_mk1' ||
        node.buildingId === 'storage_mk2' ||
        node.buildingId === 'fluid_tank' ||
        node.buildingId === 'planetary_logistics_station' ||
        node.buildingId === 'interstellar_logistics_station' ||
        node.buildingId === 'orbital_collector' ||
        (node.buildingId === 'miner_mk2' && getStorageTotal(state.storage) > 0.05);

      let storageSummary: Array<{ itemId: ItemId; amount: number }> | undefined;
      if (hasStorage) {
        storageSummary = [];
        for (const itemId in state.storage) {
          const amt = state.storage[itemId as ItemId];
          if (typeof amt === 'number' && amt > 0.05) {
            storageSummary.push({
              itemId: itemId as ItemId,
              amount: Number(amt.toFixed(1)),
            });
          }
        }
        if (storageSummary.length > 1) {
          storageSummary.sort((a, b) => b.amount - a.amount);
        }
      }

      const isSlotStorage =
        node.buildingId === 'storage_mk1' ||
        node.buildingId === 'storage_mk2' ||
        node.buildingId === 'fluid_tank';
      const storageUsedSlots = isSlotStorage
        ? calcInventoryUsedSlots(state.storage)
        : undefined;
      const storageSlotLimit = isSlotStorage
        ? this.getStorageTotalSlots(simNode)
        : undefined;
      const storageAutoLimitSlots = isSlotStorage
        ? this.getStorageAutoLimitSlots(simNode)
        : undefined;

      const isStation =
        node.buildingId === 'planetary_logistics_station' ||
        node.buildingId === 'interstellar_logistics_station';
      let logisticsStorage: Partial<Record<ItemId, number>> | undefined;
      if (
        isStation ||
        node.buildingId === 'orbital_collector' ||
        (node.buildingId === 'miner_mk2' && getStorageTotal(state.storage) > 0.05)
      ) {
        logisticsStorage = {};
        for (const itemId in state.storage) {
          const amt = state.storage[itemId as ItemId];
          if (typeof amt === 'number' && amt > 0.05) {
            logisticsStorage[itemId as ItemId] = Number(amt.toFixed(1));
          }
        }
      }

      const isAcc = node.buildingId === 'accumulator_node';
      const accCapKj = isAcc
        ? ACCUMULATOR_CAPACITY_KJ * Math.max(1, simNode.stackCount)
        : undefined;

      const usesGeneratorLoadRatio =
        node.buildingId === 'thermal_power_plant' ||
        node.buildingId === 'mini_fusion_plant' ||
        node.buildingId === 'artificial_star' ||
        node.buildingId === 'geothermal_power_plant' ||
        (node.buildingId === 'energy_exchanger' &&
          (node.exchangerMode === 'discharge' || node.exchangerMode === 'standby'));

      const effectiveLoadRatio = !node.enabled
        ? 0
        : usesGeneratorLoadRatio
          ? Number(state.loadRatio.toFixed(3))
          : boardEta;

      const isFiniteSolidVein =
        node.buildingId === 'ore_vein' &&
        !this.isOrbitalGiantBoard(node.boardId) &&
        node.veinResource !== undefined &&
        isMinableSolidVein(node.veinResource);
      const isOilVein =
        node.buildingId === 'ore_vein' && node.veinResource === 'crude_oil';
      const veinEffectiveYield = isOilVein
        ? Number(
            Math.max(
              OIL_MIN_YIELD_PER_MIN,
              (node.veinYieldRate ?? OIL_EXTRACTOR_DEFAULT_RATE_PER_MIN) *
                Math.pow(0.5, (state.veinExtracted ?? 0) / OIL_HALF_LIFE_EXTRACTED),
            ).toFixed(2),
          )
        : undefined;

      nodeMetrics[node.id] = {
        nodeId: node.id,
        status: this.speed === 0 && node.enabled ? 'IDLE' : state.status,
        bufferRatio: Number(bufferRatio.toFixed(3)),
        loadRatio: effectiveLoadRatio,
        throughputPerMin: Number(state.smoothedOutputPerMin.toFixed(1)),
        powerKw: Number(state.powerKw.toFixed(1)),
        ...(state.standby ? { standby: true } : {}),
        ...(state.activeSprayTier > 0 ? { sprayLevel: state.activeSprayTier } : {}),
        ...(node.buildingId === 'spray_coater'
          ? {
              proliferatorCharges: Number(state.proliferatorCharges.toFixed(1)),
              proliferatorTier: state.proliferatorTier,
            }
          : {}),
        ...(node.buildingId === 'automatic_piler'
          ? { piledLayers: state.piledLayers }
          : {}),
        ...(node.buildingId === 'traffic_monitor'
          ? { monitorAlarm: state.monitorAlarm }
          : {}),
        ...(isFiniteSolidVein
          ? {
              veinRemaining: Math.round(state.veinRemaining ?? state.veinInitial ?? DEFAULT_SOLID_VEIN_RESERVE),
              veinInitial: Math.round(state.veinInitial ?? node.veinReserve ?? DEFAULT_SOLID_VEIN_RESERVE),
            }
          : {}),
        ...(veinEffectiveYield !== undefined ? { veinEffectiveYield } : {}),
        activeItemId: state.activeItemId,
        inputBuffers: this.toPortBufferList(state.inputs),
        outputBuffers: this.toPortBufferList(state.outputs),
        storageSummary,
        storageUsedSlots,
        storageSlotLimit,
        storageAutoLimitSlots,
        ...(isAcc
          ? {
              accumulatorEnergyKj: Number(state.energyKj.toFixed(1)),
              accumulatorCapacityKj: accCapKj,
            }
          : {}),
        ...(node.buildingId === 'storage_mk1' || node.buildingId === 'storage_mk2'
          ? { botCount: state.botCount }
          : {}),
        ...(isStation
          ? {
              droneCount: state.droneCount,
              vesselCount: state.vesselCount,
              ...(node.buildingId === 'interstellar_logistics_station'
                ? {
                    warperCount: Math.floor(state.warperCount),
                    ...(state.warpStarved ? { warpStarved: true } : {}),
                  }
                : {}),
              activeDrones: state.activeDrones,
              activeVessels: state.activeVessels,
            }
          : {}),
        ...(logisticsStorage ? { logisticsStorage } : {}),
        ...(state.missingMatrices.length > 0
          ? { missingResearchMatrices: [...state.missingMatrices] }
          : {}),
        activeTick: this.tickCount,
      };

      if (node.boardId === this.activeBoardId && node.enabled) {
        totalThroughput += state.smoothedOutputPerMin;
      }
    }

    for (const edge of this.topLevelEdges.values()) {
      if (edge.boardId === this.activeBoardId) {
        activeBoardEdgeCount += 1;
      }
      const eState = this.edgeStates.get(edge.id);
      const beltSpec = BELT_SPECS[edge.beltTier] ?? BELT_SPECS[1];
      const stackLayers = eState?.stackLayers ?? 1;
      const capacityPerMin = beltSpec.ratePerMin * stackLayers;
      const flowPerMin = eState?.smoothedFlowPerMin ?? 0;
      const utilization = Math.min(1, flowPerMin / Math.max(1, capacityPerMin));
      const itemId =
        (eState && eState.inFlightAmount > 1e-5 ? eState.inFlightItemId : null) ??
        eState?.lastItemId ??
        null;
      const itemTone = itemId ? ITEMS_BY_ID[itemId]?.tone ?? beltSpec.tone : beltSpec.tone;
      const active = Boolean(
        this.speed > 0 &&
          eState?.active &&
          (flowPerMin > 0.05 ||
            (eState.inFlightAmount > 0.01 && eState.leadProgress < 1)),
      );
      const sprayLevel = eState?.sprayLevel ?? 0;
      const sorterTier = eState?.sorterTier ?? edge.sorterTier ?? edge.beltTier ?? 1;
      const sorterCount = eState?.sorterCount ?? 0;
      const sorterCapPerMin = eState?.sorterCapPerMin ?? null;
      const sorterBottlenecked = Boolean(eState?.sorterBottlenecked);
      const hasTransitModel =
        (edge.billedSegments ?? 0) > 0 && !edge.isVeinCoupling;
      const fillProgress = hasTransitModel
        ? Number(Math.max(0, Math.min(1, eState?.leadProgress ?? 0)).toFixed(3))
        : active || Boolean(eState?.blocked)
          ? 1
          : 0;
      const inFlightAmount =
        eState && eState.inFlightAmount > 0.05
          ? Number(eState.inFlightAmount.toFixed(1))
          : eState && eState.inFlightAmount > 1e-5
            ? Number(eState.inFlightAmount.toFixed(2))
            : undefined;

      edgeMetrics[edge.id] = {
        edgeId: edge.id,
        utilization: Number(utilization.toFixed(3)),
        flowRatePerMin: Number(flowPerMin.toFixed(1)),
        capacityPerMin,
        flowSpeed: active
          ? Number((0.28 * edge.beltTier + utilization * 0.45).toFixed(3))
          : 0,
        active,
        blocked: Boolean(eState?.blocked),
        ...(eState?.blocked && eState.blockedReason
          ? { blockedReason: eState.blockedReason }
          : {}),
        ...(eState?.blocked &&
        eState.blockedReason === 'mismatch' &&
        eState.expectedItemId
          ? { expectedItemId: eState.expectedItemId }
          : {}),
        itemId,
        itemTone,
        stackLayers,
        ...(sprayLevel > 0 ? { sprayLevel } : {}),
        sorterTier,
        sorterCount,
        sorterCapPerMin,
        ...(sorterBottlenecked ? { sorterBottlenecked: true } : {}),
        fillProgress,
        ...(inFlightAmount !== undefined ? { inFlightAmount } : {}),
      };
    }

    const maxScaleKw = Math.max(this.powerGenKw, this.powerReqKw, 2000);
    const waveformSample = Math.min(1, this.powerReqKw / maxScaleKw);
    const waveformGenRatio = Math.min(1, this.powerGenKw / maxScaleKw);

    const roundedMaterials = {} as MaterialPool;
    for (const key of BUILDING_MATERIAL_IDS) {
      roundedMaterials[key] = Math.floor(this.warehouse[key] ?? 0);
    }

    const backpackTotals = this.getBackpackTotals();
    const backpackUsedSlots = this.getBackpackUsedSlots();
    const buildingBagUsedSlots = this.getBuildingBagUsedSlots();
    const craftQueueCopy = this.craftQueue.map((j) => ({
      ...j,
      progressSec: Number(j.progressSec.toFixed(2)),
    }));

    const progressCopy: Record<string, TechProgressEntry> = {};
    for (const [k, v] of Object.entries(this.techProgress)) {
      progressCopy[k] = {
        em_matrix: Number(v.em_matrix.toFixed(1)),
        energy_matrix: Number(v.energy_matrix.toFixed(1)),
        ...(typeof v.structure_matrix === 'number'
          ? { structure_matrix: Number(v.structure_matrix.toFixed(1)) }
          : {}),
        ...(typeof v.information_matrix === 'number'
          ? { information_matrix: Number(v.information_matrix.toFixed(1)) }
          : {}),
        ...(typeof v.gravity_matrix === 'number'
          ? { gravity_matrix: Number(v.gravity_matrix.toFixed(1)) }
          : {}),
        ...(typeof v.universe_matrix === 'number'
          ? { universe_matrix: Number(v.universe_matrix.toFixed(1)) }
          : {}),
      };
    }

    const logisticsFlights: LogisticsFlightTelemetry[] = Array.from(
      this.activeFlights.values(),
    ).map((f) => ({
      ...f,
      ratePerMin: Number(f.ratePerMin.toFixed(1)),
    }));

    // Build per-board anomaly alerts (lowPower, monitorAlarmCount, depletedVeinCount)
    const boardAlerts: Record<string, BoardAlertSummary> = {};
    const ensureAlert = (bId: string): BoardAlertSummary => {
      if (!boardAlerts[bId]) {
        const bp = this.boardsPower[bId];
        boardAlerts[bId] = {
          lowPower: Boolean(bp && bp.powerReqKw > 0.1 && bp.powerSatisfaction < 0.99),
          monitorAlarmCount: 0,
          depletedVeinCount: 0,
        };
      }
      return boardAlerts[bId];
    };
    if (this.activeBoardId) ensureAlert(this.activeBoardId);
    for (const bId of this.boardMeta.keys()) ensureAlert(bId);
    for (const bId of Object.keys(this.boardsPower)) ensureAlert(bId);
    for (const simNode of this.simNodes.values()) {
      const alert = ensureAlert(simNode.boardId);
      const st = this.nodeStates.get(simNode.id);
      if (!st) continue;
      if (simNode.buildingId === 'traffic_monitor' && simNode.enabled && st.monitorAlarm) {
        alert.monitorAlarmCount += 1;
      } else if (
        simNode.buildingId === 'ore_vein' &&
        !this.isOrbitalGiantBoard(simNode.boardId) &&
        simNode.veinResource &&
        isMinableSolidVein(simNode.veinResource) &&
        st.veinRemaining !== undefined &&
        st.veinRemaining <= 1e-4
      ) {
        alert.depletedVeinCount += 1;
      }
    }

    const dysonBySystemSnapshot = {} as Record<StarSystemId, StarDysonState>;
    for (const sysId of STAR_SYSTEM_IDS) {
      const sys = this.dysonBySystem[sysId];
      dysonBySystemSnapshot[sysId] = {
        starSystem: sysId,
        solarSails: Math.floor(sys.solarSails),
        structurePoints: Math.floor(sys.structurePoints),
        cellSails: Math.floor(sys.cellSails),
        layers: sys.layers.map((l) => ({
          ...l,
          structurePoints: Number(l.structurePoints.toFixed(1)),
          cellPoints: Number(l.cellPoints.toFixed(1)),
        })),
        luminosityMultiplier: sys.luminosityMultiplier,
        absorbRatePerMin: Number(sys.absorbRatePerMin.toFixed(1)),
        orbitPowerKw: Number(sys.orbitPowerKw.toFixed(1)),
      };
    }

    this.syncLegacyDysonFields();

    return {
      tickCount: this.tickCount,
      simTimeSec: Number(this.simTimeSec.toFixed(2)),
      tickRateHz: this.speed > 0 ? this.tickRateHz : 0,
      lastTickDurationMs: Number(this.lastTickDurationMs.toFixed(2)),
      speed: this.speed,
      activeBoardId: this.activeBoardId,
      nodes: nodeMetrics,
      edges: edgeMetrics,
      global: {
        nodeCount: activeBoardNodeCount,
        edgeCount: activeBoardEdgeCount,
        totalThroughput: Number(totalThroughput.toFixed(1)),
        powerGenKw: Number(this.powerGenKw.toFixed(1)),
        powerReqKw: Number(this.powerReqKw.toFixed(1)),
        powerSatisfaction: Number(this.powerSatisfaction.toFixed(3)),
        boardsPower: { ...this.boardsPower },
        boardAlerts,
        dysonBySystem: dysonBySystemSnapshot,
        dysonSolarSails: Math.floor(this.solarSails),
        dysonStructurePoints: Math.floor(this.dysonStructurePoints),
        dysonCellSails: Math.floor(this.dysonCellSails),
        dysonLayers: this.dysonLayers.map((l) => ({
          ...l,
          structurePoints: Number(l.structurePoints.toFixed(1)),
          cellPoints: Number(l.cellPoints.toFixed(1)),
        })),
        dysonLuminosityMultiplier: this.dysonLuminosityMultiplier,
        dysonAbsorbRatePerMin: Number(this.dysonAbsorbRatePerMin.toFixed(1)),
        dysonOrbitPowerKw: Number(this.dysonOrbitPowerKw.toFixed(1)),
        rayReceivedKw: Number(this.rayReceivedKw.toFixed(1)),
        rayTransmissionEfficiency: Number(
          getRayTransmissionEfficiency(this.infiniteTechLevels).toFixed(4),
        ),
        blueRatePerMin: Number(this.smoothedBlueRate.toFixed(1)),
        redRatePerMin: Number(this.smoothedRedRate.toFixed(1)),
        yellowRatePerMin: Number(this.smoothedYellowRate.toFixed(1)),
        purpleRatePerMin: Number(this.smoothedPurpleRate.toFixed(1)),
        greenRatePerMin: Number(this.smoothedGreenRate.toFixed(1)),
        whiteRatePerMin: Number(this.smoothedWhiteRate.toFixed(1)),
        totalUniverseMatrixUploaded: Math.floor(
          this.totalUniverseMatrixUploaded + 1e-3,
        ),
        logisticsFlights,
        itemRates: this.toItemRatesRecord(this.smoothedGlobalItemRates),
        boardItemRates: this.toItemRatesRecord(
          this.smoothedBoardItemRates.get(this.activeBoardId),
        ),
        materials: roundedMaterials,
        warehouse: backpackTotals,
        backpackQuotas: { ...this.backpackQuotas },
        backpackUsedSlots,
        backpackSlotLimit: this.getBackpackSlotLimit(),
        buildingBagUsedSlots,
        buildingBagSlotLimit: this.getBuildingBagSlotLimit(),
        maxBeltStack: getMaxBeltStack(this.unlockedTechIds),
        craftQueue: craftQueueCopy,
        unlockedTechIds: [...this.unlockedTechIds],
        infiniteTechLevels: { ...this.infiniteTechLevels },
        activeTechId: this.activeTechId,
        researchQueue: [...this.researchQueue],
        techProgress: progressCopy,
        waveformSample: Number(waveformSample.toFixed(3)),
        waveformGenRatio: Number(waveformGenRatio.toFixed(3)),
      },
    };
  }

  exportStateSnapshot(nowMs: number = Date.now()): EngineStateSnapshot {
    const serializedNodes: Record<string, SerializedNodeState> = {};
    for (const [id, st] of this.nodeStates.entries()) {
      const node = this.simNodes.get(id);
      const inputs: Record<
        string,
        { itemId: ItemId | null; amount: number; sprayPoints?: number }
      > = {};
      for (const [h, s] of Object.entries(st.inputs)) {
        if (s.amount > 0.001) {
          inputs[h] = {
            itemId: s.itemId,
            amount: Number(s.amount.toFixed(3)),
            ...(s.sprayPoints > 0.001
              ? { sprayPoints: Number(s.sprayPoints.toFixed(3)) }
              : {}),
          };
        }
      }
      const outputs: Record<
        string,
        { itemId: ItemId | null; amount: number; sprayPoints?: number }
      > = {};
      for (const [h, s] of Object.entries(st.outputs)) {
        if (s.amount > 0.001) {
          outputs[h] = {
            itemId: s.itemId,
            amount: Number(s.amount.toFixed(3)),
            ...(s.sprayPoints > 0.001
              ? { sprayPoints: Number(s.sprayPoints.toFixed(3)) }
              : {}),
          };
        }
      }
      const storage: Record<string, number> = {};
      const storageSprayPoints: Record<string, number> = {};
      for (const [itemId, amt] of Object.entries(st.storage)) {
        if (typeof amt === 'number' && amt > 0.001) {
          storage[itemId] = Number(amt.toFixed(3));
          const pts = st.storageSprayPoints[itemId as ItemId];
          if (typeof pts === 'number' && pts > 0.001) {
            storageSprayPoints[itemId] = Number(pts.toFixed(3));
          }
        }
      }
      const hasEnergy =
        node?.buildingId === 'accumulator_node' && st.energyKj > 0.001;
      const hasBots =
        (node?.buildingId === 'storage_mk1' ||
          node?.buildingId === 'storage_mk2') &&
        st.botCount > 0;
      const hasVehicles =
        (node?.buildingId === 'planetary_logistics_station' ||
          node?.buildingId === 'interstellar_logistics_station') &&
        (st.droneCount > 0 || st.vesselCount > 0 || st.warperCount > 0);
      const hasSprayPool =
        node?.buildingId === 'spray_coater' &&
        st.proliferatorCharges > 0.001 &&
        st.proliferatorTier > 0;
      const hasVeinDepletion =
        node?.buildingId === 'ore_vein' &&
        st.veinRemaining !== undefined &&
        st.veinInitial !== undefined &&
        st.veinRemaining < st.veinInitial - 1e-4;
      const hasOilExtracted =
        node?.buildingId === 'ore_vein' &&
        st.veinExtracted !== undefined &&
        st.veinExtracted > 0.001;

      if (
        Object.keys(inputs).length > 0 ||
        Object.keys(outputs).length > 0 ||
        Object.keys(storage).length > 0 ||
        hasEnergy ||
        hasBots ||
        hasVehicles ||
        hasSprayPool ||
        hasVeinDepletion ||
        hasOilExtracted
      ) {
        serializedNodes[id] = {
          inputs,
          outputs,
          ...(Object.keys(storage).length > 0 ? { storage } : {}),
          ...(Object.keys(storageSprayPoints).length > 0
            ? { storageSprayPoints }
            : {}),
          ...(hasEnergy ? { energyKj: Number(st.energyKj.toFixed(2)) } : {}),
          ...(hasBots ? { botCount: st.botCount } : {}),
          ...(hasVehicles
            ? {
                droneCount: st.droneCount,
                ...(node?.buildingId === 'interstellar_logistics_station'
                  ? {
                      vesselCount: st.vesselCount,
                      warperCount: Math.floor(st.warperCount),
                    }
                  : {}),
              }
            : {}),
          ...(hasSprayPool
            ? {
                proliferatorCharges: Number(st.proliferatorCharges.toFixed(3)),
                proliferatorTier: st.proliferatorTier,
              }
            : {}),
          ...(hasVeinDepletion
            ? { veinRemaining: Number((st.veinRemaining ?? 0).toFixed(3)) }
            : {}),
          ...(hasOilExtracted
            ? { veinExtracted: Number((st.veinExtracted ?? 0).toFixed(3)) }
            : {}),
        };
      }
    }

    const progressCopy: Record<string, TechProgressEntry> = {};
    for (const [k, v] of Object.entries(this.techProgress)) {
      progressCopy[k] = {
        em_matrix: Number(v.em_matrix.toFixed(3)),
        energy_matrix: Number(v.energy_matrix.toFixed(3)),
        ...(typeof v.structure_matrix === 'number' && v.structure_matrix > 0
          ? { structure_matrix: Number(v.structure_matrix.toFixed(3)) }
          : {}),
        ...(typeof v.information_matrix === 'number' && v.information_matrix > 0
          ? { information_matrix: Number(v.information_matrix.toFixed(3)) }
          : {}),
        ...(typeof v.gravity_matrix === 'number' && v.gravity_matrix > 0
          ? { gravity_matrix: Number(v.gravity_matrix.toFixed(3)) }
          : {}),
        ...(typeof v.universe_matrix === 'number' && v.universe_matrix > 0
          ? { universe_matrix: Number(v.universe_matrix.toFixed(3)) }
          : {}),
      };
    }

    const directMaterials = {} as MaterialPool;
    for (const key of BUILDING_MATERIAL_IDS) {
      directMaterials[key] = Number((this.warehouse[key] ?? 0).toFixed(3));
    }

    const directWarehouse: Partial<Record<ItemId, number>> = {};
    for (const [k, v] of Object.entries(this.warehouse)) {
      if (typeof v === 'number' && v > 0.001) {
        directWarehouse[k as ItemId] = Number(v.toFixed(3));
      }
    }

    const serializedEdges: Record<string, SerializedEdgeState> = {};
    for (const [id, est] of this.edgeStates.entries()) {
      if (
        (est.inFlightItemId && est.inFlightAmount > 0.001) ||
        est.leadProgress > 0.001
      ) {
        serializedEdges[id] = {
          inFlightItemId: est.inFlightAmount > 0.001 ? est.inFlightItemId : null,
          inFlightAmount: Number(est.inFlightAmount.toFixed(3)),
          ...(est.inFlightSprayPoints > 0.001
            ? { inFlightSprayPoints: Number(est.inFlightSprayPoints.toFixed(3)) }
            : {}),
          leadProgress: Number(est.leadProgress.toFixed(4)),
        };
      }
    }

    const serializedDysonBySystem: Partial<Record<StarSystemId, Partial<StarDysonState>>> = {};
    for (const sysId of STAR_SYSTEM_IDS) {
      const sys = this.dysonBySystem[sysId];
      serializedDysonBySystem[sysId] = {
        starSystem: sysId,
        solarSails: Number(sys.solarSails.toFixed(3)),
        structurePoints: Number(sys.structurePoints.toFixed(3)),
        cellSails: Number(sys.cellSails.toFixed(3)),
        layers: sys.layers.map((l) => ({
          ...l,
          structurePoints: Number(l.structurePoints.toFixed(3)),
          cellPoints: Number(l.cellPoints.toFixed(3)),
        })),
        luminosityMultiplier: sys.luminosityMultiplier,
      };
    }

    this.syncLegacyDysonFields();

    return {
      tickCount: this.tickCount,
      simTimeSec: Number(this.simTimeSec.toFixed(4)),
      savedAtMs: nowMs,
      speed: this.speed,
      materials: directMaterials,
      warehouse: directWarehouse,
      ...(Object.keys(this.backpackQuotas).length > 0
        ? { backpackQuotas: { ...this.backpackQuotas } }
        : {}),
      craftQueue: this.craftQueue.map((j) => ({
        ...j,
        progressSec: Number(j.progressSec.toFixed(3)),
        ...(j.reservedInputs ? { reservedInputs: { ...j.reservedInputs } } : {}),
        ...(j.reservedOutputs ? { reservedOutputs: { ...j.reservedOutputs } } : {}),
      })),
      unlockedTechIds: [...this.unlockedTechIds],
      ...(Object.keys(this.infiniteTechLevels).length > 0
        ? { infiniteTechLevels: { ...this.infiniteTechLevels } }
        : {}),
      ...(this.totalUniverseMatrixUploaded > 0
        ? {
            totalUniverseMatrixUploaded: Number(
              this.totalUniverseMatrixUploaded.toFixed(3),
            ),
          }
        : {}),
      activeTechId: this.activeTechId,
      researchQueue: [...this.researchQueue],
      techProgress: progressCopy,
      solarSails: Number(this.solarSails.toFixed(3)),
      dysonStructurePoints: Number(this.dysonStructurePoints.toFixed(3)),
      dysonCellSails: Number(this.dysonCellSails.toFixed(3)),
      dysonLayers: this.dysonLayers.map((l) => ({
        ...l,
        structurePoints: Number(l.structurePoints.toFixed(3)),
        cellPoints: Number(l.cellPoints.toFixed(3)),
      })),
      dysonLuminosityMultiplier: this.dysonLuminosityMultiplier,
      dysonBySystem: serializedDysonBySystem,
      nodeStates: serializedNodes,
      ...(Object.keys(serializedEdges).length > 0
        ? { edgeStates: serializedEdges }
        : {}),
    };
  }

  private sanitizeSpeed(speed: number): number {
    if (!Number.isFinite(speed) || speed < 0) return 0;
    return Math.min(16, speed);
  }
}
