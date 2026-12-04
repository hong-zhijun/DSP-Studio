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
  SOLID_ORE_IDS,
  STARTER_MATERIALS,
  calcInventoryUsedSlots,
  calcSlotHeadroom,
  getStorageSlotsPerStack,
  isConstructionMaterial,
  isFluidItem,
  isThermalFuel,
  type ItemId,
  type MaterialPool,
} from '@/data/items';
import {
  RECIPES_BY_ID,
  getFacilityForBuilding,
  getHandCraftDurationSec,
  type RecipeId,
} from '@/data/recipes';
import {
  INITIAL_UNLOCKED_TECHS,
  TECH_BY_ID,
  buildEnqueuedResearchQueue,
  canResearchTech,
  getBackpackSlotLimit,
  getLogisticsBonusMultiplier,
  getMiningBonusMultiplier,
  getRequiredTechMatrices,
  getUnlockedRecipes,
  isReceiverPhotonUnlocked,
  normalizeResearchQueue,
  removeTechAndDependentsFromQueue,
  reorderResearchQueue as reorderTechQueue,
  type TechId,
} from '@/data/techTree';
import type { LogisticsSlotConfig } from '@/types';
import type {
  BoardPowerMetrics,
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
}

interface InternalSimNode extends EngineNodeDescriptor {
  parentBlueprintId?: string;
}

interface NodeSimState {
  recipeKey: string;
  inputs: Record<string, SlotBuffer>;
  outputs: Record<string, SlotBuffer>;
  storage: Partial<Record<ItemId, number>>;
  status: EngineNodeStatus;
  powerKw: number;
  smoothedOutputPerMin: number;
  activeItemId: ItemId | null;
  splitterToggle: number;
  energyKj: number;
  droneCount: number;
  vesselCount: number;
  logisticsLoadRatio: number;
  activeDrones: number;
  activeVessels: number;
  missingMatrices: ItemId[];
}

interface EdgeSimState {
  smoothedFlowPerMin: number;
  lastItemId: ItemId | null;
  blocked: boolean;
  active: boolean;
}

interface SmoothedRatePair {
  prod: number;
  cons: number;
}

const DYSON_SAIL_POWER_KW = 36;
const DYSON_STRUCTURE_POWER_KW = 96;
const DYSON_SAILS_PER_STRUCTURE = 20;
const DYSON_SHELL_ABSORB_PER_MIN = 60;
const DYSON_SAIL_HALF_LIFE_SEC = 3600;
const RAY_RECEIVER_MAX_OUT_KW = 15000;
const RAY_RECEIVER_EFFICIENCY = 0.8;
const RAY_RECEIVER_MAX_DRAW_KW = RAY_RECEIVER_MAX_OUT_KW / RAY_RECEIVER_EFFICIENCY;
const RAY_RECEIVER_PHOTON_DRAW_KW = 60_000;
const RAY_RECEIVER_PHOTON_RATE_PER_MIN = 6.0;
const RAY_RECEIVER_LENS_BURN_PER_MIN = 0.1;
const LANDING_POD_POWER_KW = 2000;
const THERMAL_PLANT_POWER_KW = 2160;
const MINI_FUSION_POWER_KW = 15000;
const MINI_FUSION_BURN_PER_MIN = 2.0;
const ARTIFICIAL_STAR_POWER_KW = 72_000;
const ARTIFICIAL_STAR_BURN_PER_MIN = 1.0;
const ACCUMULATOR_CAPACITY_KJ = 90_000;
const ACCUMULATOR_MAX_POWER_KW = 1500;
const ENERGY_EXCHANGER_POWER_KW = 45_000;
const EJECTOR_MAX_PER_MIN = 20;
const SILO_MAX_PER_MIN = 5;
const RESEARCH_RATE_PER_LAYER_PER_SEC = 1 / 3; // 20 matrices/min per layer
const MINER_BASE_RATE_PER_MIN = 180; // 6 veins × 30/min (vanilla DSP standard)
const MINER_MK2_BASE_RATE_PER_MIN = 360;
const WATER_PUMP_BASE_RATE_PER_MIN = 50;
const OIL_EXTRACTOR_DEFAULT_RATE_PER_MIN = 150;
const ORBITAL_COLLECTOR_H2_PER_MIN = 240;
const ORBITAL_COLLECTOR_D2_PER_MIN = 40;
const ORBITAL_COLLECTOR_POOL_CAP = 5000;
const FRACTIONATOR_MAX_H2_PER_MIN = 1800;
const PLS_SLOT_LIMIT = 3;
const ILS_SLOT_LIMIT = 5;
const PLS_SLOT_MAX_QUOTA = 5000;
const ILS_SLOT_MAX_QUOTA = 10000;
const MAX_STATION_DRONES = 50;
const MAX_STATION_VESSELS = 10;
const DRONE_RATE_PER_MIN = 24;
const VESSEL_RATE_PER_MIN = 180;
const PLS_STANDBY_KW = 500;
const PLS_MAX_KW = 4000;
const ILS_STANDBY_KW = 1000;
const ILS_MAX_KW = 10000;

const DEFAULT_BOARD_SOLAR_MULTIPLIER: Record<string, number> = {
  'board-mediterranean': 1.0,
  'board-desert': 1.3,
  'board-cryo': 0.85,
  'board-gas-giant': 0.6,
};

const MATRIX_RESEARCH_CHANNELS = [
  { handleId: 'in-0', itemId: 'em_matrix' as const },
  { handleId: 'in-1', itemId: 'energy_matrix' as const },
  { handleId: 'in-2', itemId: 'structure_matrix' as const },
  { handleId: 'in-3', itemId: 'information_matrix' as const },
  { handleId: 'in-4', itemId: 'gravity_matrix' as const },
  { handleId: 'in-5', itemId: 'universe_matrix' as const },
] as const;

function cloneStarterWarehouse(): Partial<Record<ItemId, number>> {
  const out: Partial<Record<ItemId, number>> = {};
  for (const key of BUILDING_MATERIAL_IDS) {
    out[key] = STARTER_MATERIALS[key] ?? 0;
  }
  return out;
}

function makeSlot(itemId: ItemId | null, capacity: number, amount = 0): SlotBuffer {
  return { itemId, amount, capacity };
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
        node.buildingId === 'water_pump'
          ? 'water'
          : node.buildingId === 'oil_extractor'
            ? 'crude_oil'
            : null;
      const cap = node.buildingId === 'miner_mk2' ? 100 : 50;
      const prevOut = prev?.outputs['out-0'];
      outputs['out-0'] = makeSlot(
        fixedItem ?? prevOut?.itemId ?? null,
        cap,
        prevOut ? Math.min(prevOut.amount, cap) : 0,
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
      const def = BUILDINGS_BY_ID[node.buildingId];
      const speedScale = Math.max(1, def?.speedMultiplier ?? 1);
      const recipe = node.recipeId ? RECIPES_BY_ID[node.recipeId] : undefined;
      if (recipe) {
        recipe.inputs.forEach((slot, idx) => {
          const cap = Math.max(12, Math.ceil(slot.amount * 8 * stack * speedScale));
          const prevSlot = prev?.inputs[`in-${idx}`];
          const carry =
            prevSlot && prevSlot.itemId === slot.itemId
              ? Math.min(prevSlot.amount, cap)
              : 0;
          inputs[`in-${idx}`] = makeSlot(slot.itemId, cap, carry);
        });
        recipe.outputs.forEach((slot, idx) => {
          const cap = Math.max(12, Math.ceil(slot.amount * 8 * stack * speedScale));
          const prevSlot = prev?.outputs[`out-${idx}`];
          const carry =
            prevSlot && prevSlot.itemId === slot.itemId
              ? Math.min(prevSlot.amount, cap)
              : 0;
          outputs[`out-${idx}`] = makeSlot(slot.itemId, cap, carry);
        });
      }
      break;
    }

    case 'fractionator': {
      const h2Cap = Math.max(40, 40 * stack);
      const d2Cap = Math.max(20, 20 * stack);
      const pIn = prev?.inputs['in-0'];
      const pOut0 = prev?.outputs['out-0'];
      const pOut1 = prev?.outputs['out-1'];
      inputs['in-0'] = makeSlot(
        'hydrogen',
        h2Cap,
        pIn?.itemId === 'hydrogen' ? Math.min(pIn.amount, h2Cap) : 0,
      );
      outputs['out-0'] = makeSlot(
        'hydrogen',
        h2Cap,
        pOut0?.itemId === 'hydrogen' ? Math.min(pOut0.amount, h2Cap) : 0,
      );
      outputs['out-1'] = makeSlot(
        'deuterium',
        d2Cap,
        pOut1?.itemId === 'deuterium' ? Math.min(pOut1.amount, d2Cap) : 0,
      );
      break;
    }

    case 'matrix_lab':
    case 'matrix_lab_mk2': {
      const def = BUILDINGS_BY_ID[node.buildingId];
      const speedScale = Math.max(1, def?.speedMultiplier ?? 1);
      if (node.labMode === 'research') {
        const cap = Math.ceil(20 * stack * speedScale);
        for (const ch of MATRIX_RESEARCH_CHANNELS) {
          const p = prev?.inputs[ch.handleId];
          inputs[ch.handleId] = makeSlot(
            ch.itemId,
            cap,
            p?.itemId === ch.itemId ? Math.min(p.amount, cap) : 0,
          );
        }
      } else {
        const recipe = node.recipeId
          ? RECIPES_BY_ID[node.recipeId]
          : RECIPES_BY_ID.matrix_blue;
        if (recipe && recipe.facility === 'matrix_lab') {
          recipe.inputs.forEach((slot, idx) => {
            const cap = Math.max(12, Math.ceil(slot.amount * 8 * stack * speedScale));
            const prevSlot = prev?.inputs[`in-${idx}`];
            const carry =
              prevSlot && prevSlot.itemId === slot.itemId
                ? Math.min(prevSlot.amount, cap)
                : 0;
            inputs[`in-${idx}`] = makeSlot(slot.itemId, cap, carry);
          });
          recipe.outputs.forEach((slot, idx) => {
            const cap = Math.max(12, Math.ceil(slot.amount * 8 * stack * speedScale));
            const prevSlot = prev?.outputs[`out-${idx}`];
            const carry =
              prevSlot && prevSlot.itemId === slot.itemId
                ? Math.min(prevSlot.amount, cap)
                : 0;
            outputs[`out-${idx}`] = makeSlot(slot.itemId, cap, carry);
          });
        }
      }
      break;
    }

    case 'splitter': {
      inputs['in-0'] = prev?.inputs['in-0'] ? { ...prev.inputs['in-0'], capacity: 32 } : makeSlot(null, 32);
      inputs['in-1'] = prev?.inputs['in-1'] ? { ...prev.inputs['in-1'], capacity: 32 } : makeSlot(null, 32);
      outputs['out-0'] = prev?.outputs['out-0'] ? { ...prev.outputs['out-0'], capacity: 32 } : makeSlot(null, 32);
      outputs['out-1'] = prev?.outputs['out-1'] ? { ...prev.outputs['out-1'], capacity: 32 } : makeSlot(null, 32);
      break;
    }

    case 'belt_junction': {
      inputs['in-0'] = prev?.inputs['in-0'] ? { ...prev.inputs['in-0'], capacity: 32 } : makeSlot(null, 32);
      inputs['in-1'] = prev?.inputs['in-1'] ? { ...prev.inputs['in-1'], capacity: 32 } : makeSlot(null, 32);
      inputs['in-2'] = prev?.inputs['in-2'] ? { ...prev.inputs['in-2'], capacity: 32 } : makeSlot(null, 32);
      outputs['out-0'] = prev?.outputs['out-0'] ? { ...prev.outputs['out-0'], capacity: 32 } : makeSlot(null, 32);
      break;
    }

    case 'underground_tunnel': {
      if (node.tunnelRole === 'exit') {
        inputs['ug-in'] = prev?.inputs['ug-in']
          ? { ...prev.inputs['ug-in'], capacity: 32 }
          : makeSlot(null, 32);
        outputs['out-0'] = prev?.outputs['out-0']
          ? { ...prev.outputs['out-0'], capacity: 32 }
          : makeSlot(null, 32);
      } else {
        inputs['in-0'] = prev?.inputs['in-0']
          ? { ...prev.inputs['in-0'], capacity: 32 }
          : makeSlot(null, 32);
        outputs['ug-out'] = prev?.outputs['ug-out']
          ? { ...prev.outputs['ug-out'], capacity: 32 }
          : makeSlot(null, 32);
      }
      break;
    }

    case 'thermal_power_plant': {
      const prevFuel = prev?.inputs['in-0'];
      inputs['in-0'] = prevFuel
        ? { ...prevFuel, capacity: 40 }
        : makeSlot(null, 40);
      break;
    }

    case 'mini_fusion_plant': {
      const prevRod = prev?.inputs['in-0'];
      inputs['in-0'] = makeSlot(
        'deuteron_fuel_rod',
        20,
        prevRod?.itemId === 'deuteron_fuel_rod' ? Math.min(prevRod.amount, 20) : 0,
      );
      break;
    }

    case 'artificial_star': {
      const prevRod = prev?.inputs['in-0'];
      inputs['in-0'] = makeSlot(
        'antimatter_fuel_rod',
        20,
        prevRod?.itemId === 'antimatter_fuel_rod' ? Math.min(prevRod.amount, 20) : 0,
      );
      break;
    }

    case 'ray_receiver': {
      const prevLens = prev?.inputs['in-0'];
      inputs['in-0'] = makeSlot(
        'graviton_lens',
        10,
        prevLens?.itemId === 'graviton_lens' ? Math.min(prevLens.amount, 10) : 0,
      );
      if (node.receiverMode === 'photon') {
        const prevPhoton = prev?.outputs['out-0'];
        outputs['out-0'] = makeSlot(
          'critical_photon',
          20,
          prevPhoton?.itemId === 'critical_photon'
            ? Math.min(prevPhoton.amount, 20)
            : 0,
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
      const pIn = prev?.inputs['in-0'];
      const pOut = prev?.outputs['out-0'];
      inputs['in-0'] = makeSlot(
        inItem,
        20,
        inItem && pIn?.itemId === inItem ? Math.min(pIn.amount, 20) : 0,
      );
      outputs['out-0'] = makeSlot(
        outItem,
        20,
        outItem && pOut?.itemId === outItem ? Math.min(pOut.amount, 20) : 0,
      );
      break;
    }

    case 'em_rail_ejector': {
      const prevSail = prev?.inputs['in-0'];
      inputs['in-0'] = makeSlot(
        'solar_sail',
        20,
        prevSail?.itemId === 'solar_sail' ? Math.min(prevSail.amount, 20) : 0,
      );
      break;
    }

    case 'vertical_launching_silo': {
      const prevRocket = prev?.inputs['in-0'];
      inputs['in-0'] = makeSlot(
        'small_carrier_rocket',
        20,
        prevRocket?.itemId === 'small_carrier_rocket'
          ? Math.min(prevRocket.amount, 20)
          : 0,
      );
      break;
    }

    default:
      break;
  }

  const maxVessels =
    node.buildingId === 'interstellar_logistics_station' ? MAX_STATION_VESSELS : 0;
  const isStation =
    node.buildingId === 'planetary_logistics_station' ||
    node.buildingId === 'interstellar_logistics_station';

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

  const accCapKj =
    node.buildingId === 'accumulator_node' ? ACCUMULATOR_CAPACITY_KJ * stack : 0;
  const initEnergyKj =
    node.buildingId === 'accumulator_node'
      ? Math.max(0, Math.min(accCapKj, prev?.energyKj ?? 0))
      : 0;

  return {
    recipeKey: key,
    inputs,
    outputs,
    storage: prev?.storage ? { ...prev.storage } : {},
    status: node.enabled ? 'IDLE' : 'HALT',
    powerKw: 0,
    smoothedOutputPerMin: prev?.smoothedOutputPerMin ?? 0,
    activeItemId: prev?.activeItemId ?? null,
    splitterToggle: prev?.splitterToggle ?? 0,
    energyKj: initEnergyKj,
    droneCount: initDroneCount,
    vesselCount: initVesselCount,
    logisticsLoadRatio: prev?.logisticsLoadRatio ?? 0,
    activeDrones: prev?.activeDrones ?? 0,
    activeVessels: prev?.activeVessels ?? 0,
    missingMatrices: [],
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
  private topLevelNodes = new Map<string, EngineNodeDescriptor>();
  private topLevelEdges = new Map<string, EngineEdgeDescriptor>();
  private simNodes = new Map<string, InternalSimNode>();
  private simEdges = new Map<string, EngineEdgeDescriptor>();

  private nodeStates = new Map<string, NodeSimState>();
  private edgeStates = new Map<string, EdgeSimState>();

  // Persistent game progression state
  private warehouse: Partial<Record<ItemId, number>> = cloneStarterWarehouse();
  private craftQueue: ManualCraftJob[] = [];
  private craftJobSeq = 1;
  private unlockedTechIds: TechId[] = [...INITIAL_UNLOCKED_TECHS];
  private researchQueue: TechId[] = ['thermal_power'];
  private activeTechId: TechId | null = 'thermal_power';
  private techProgress: Record<string, TechProgressEntry> = {};
  private solarSails = 0;
  private dysonStructurePoints = 0;
  private dysonCellSails = 0;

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

      this.warehouse = cloneStarterWarehouse();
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
            this.craftQueue.push({
              id: job.id,
              recipeId: job.recipeId,
              totalCount: total,
              completedCount: completed,
              progressSec: Math.max(0, Math.min(dur, Number(job.progressSec) || 0)),
              durationSec: dur,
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

      this.solarSails =
        typeof engineState.solarSails === 'number' &&
        Number.isFinite(engineState.solarSails)
          ? Math.max(0, engineState.solarSails)
          : 0;
      this.dysonStructurePoints =
        typeof engineState.dysonStructurePoints === 'number' &&
        Number.isFinite(engineState.dysonStructurePoints)
          ? Math.max(0, engineState.dysonStructurePoints)
          : 0;
      this.dysonCellSails =
        typeof engineState.dysonCellSails === 'number' &&
        Number.isFinite(engineState.dysonCellSails)
          ? Math.max(0, engineState.dysonCellSails)
          : 0;
    } else {
      this.tickCount = 0;
      this.simTimeSec = 0;
      this.warehouse = cloneStarterWarehouse();
      this.craftQueue = [];
      this.craftJobSeq = 1;
      this.unlockedTechIds = [...INITIAL_UNLOCKED_TECHS];
      this.researchQueue = ['thermal_power'];
      this.activeTechId = 'thermal_power';
      this.techProgress = {};
      this.solarSails = 0;
      this.dysonStructurePoints = 0;
      this.dysonCellSails = 0;
      if (speedOverride !== undefined) {
        this.speed = this.sanitizeSpeed(speedOverride);
      }
    }

    this.patchGraph(snapshot.activeBoardId, snapshot.nodes, snapshot.edges, snapshot.boards);

    // Restore serialized per-node buffers, accumulator charge & station vehicles if present
    if (engineState?.nodeStates) {
      for (const [nodeId, saved] of Object.entries(engineState.nodeStates)) {
        const node = this.simNodes.get(nodeId);
        const state = this.nodeStates.get(nodeId);
        if (!node || !state || !saved) continue;
        if (saved.inputs) {
          for (const [handleId, slot] of Object.entries(saved.inputs)) {
            const target = state.inputs[handleId];
            if (target && slot && Number.isFinite(slot.amount)) {
              target.itemId = slot.itemId ?? target.itemId;
              target.amount = Math.max(0, Math.min(target.capacity, slot.amount));
            }
          }
        }
        if (saved.outputs) {
          for (const [handleId, slot] of Object.entries(saved.outputs)) {
            const target = state.outputs[handleId];
            if (target && slot && Number.isFinite(slot.amount)) {
              target.itemId = slot.itemId ?? target.itemId;
              target.amount = Math.max(0, Math.min(target.capacity, slot.amount));
            }
          }
        }
        if (saved.storage) {
          state.storage = {};
          for (const [itemId, qty] of Object.entries(saved.storage)) {
            if (
              typeof qty === 'number' &&
              Number.isFinite(qty) &&
              qty > 0 &&
              ITEMS_BY_ID[itemId as ItemId]
            ) {
              state.storage[itemId as ItemId] = qty;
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
  ): void {
    this.activeBoardId = activeBoardId;
    if (boards) {
      this.boardMeta.clear();
      for (const b of boards) {
        this.boardMeta.set(b.id, b);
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
            recipeId: inner.data.recipeId,
            labMode: inner.data.labMode,
            splitterMode: inner.data.splitterMode,
            splitterFilterItem: inner.data.splitterFilterItem,
            storageSyncMaterials: inner.data.storageSyncMaterials,
            storageLimitRatio: inner.data.storageLimitRatio,
            storageOutFilter: inner.data.storageOutFilter,
            portOutFilters: inner.data.portOutFilters,
            logisticsSlots: inner.data.logisticsSlots,
            droneCount: inner.data.droneCount,
            vesselCount: inner.data.vesselCount,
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
          if (removedState.droneCount > 0) {
            this.refundItemToWarehouse('logistics_drone', removedState.droneCount);
          }
          if (removedState.vesselCount > 0) {
            this.refundItemToWarehouse('logistics_vessel', removedState.vesselCount);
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
      if (!this.edgeStates.has(id)) {
        this.edgeStates.set(id, {
          smoothedFlowPerMin: 0,
          lastItemId: null,
          blocked: false,
          active: false,
        });
      }
      const inList = this.incomingEdgesByTarget.get(edge.target) ?? [];
      inList.push(edge);
      this.incomingEdgesByTarget.set(edge.target, inList);

      const outList = this.outgoingEdgesBySource.get(edge.source) ?? [];
      outList.push(edge);
      this.outgoingEdgesBySource.set(edge.source, outList);
    }
    for (const id of this.edgeStates.keys()) {
      if (!activeEdgeIds.has(id)) {
        this.edgeStates.delete(id);
      }
    }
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
    return calcInventoryUsedSlots(this.warehouse);
  }

  getBackpackHeadroom(itemId: ItemId): number {
    return calcSlotHeadroom(this.warehouse, itemId, this.getBackpackSlotLimit());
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
    kind: 'drone' | 'vessel',
    rawDelta: number,
  ): number {
    if (!Number.isFinite(rawDelta) || rawDelta === 0) return 0;
    const node = this.simNodes.get(nodeId);
    const state = this.nodeStates.get(nodeId);
    if (!node || !state) return 0;

    const isPls = node.buildingId === 'planetary_logistics_station';
    const isIls = node.buildingId === 'interstellar_logistics_station';
    if (!isPls && !isIls) return 0;
    if (kind === 'vessel' && !isIls) return 0;

    const itemId: ItemId =
      kind === 'drone' ? 'logistics_drone' : 'logistics_vessel';
    const maxCap = kind === 'drone' ? MAX_STATION_DRONES : MAX_STATION_VESSELS;
    const current = kind === 'drone' ? state.droneCount : state.vesselCount;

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
      } else {
        state.vesselCount = current + added;
      }
      return added;
    }

    const wantRemove = Math.floor(-rawDelta);
    const headroom = Math.floor(this.getBackpackHeadroom(itemId));
    const removed = Math.min(wantRemove, current, headroom);
    if (removed <= 0) return 0;
    if (kind === 'drone') {
      state.droneCount = current - removed;
    } else {
      state.vesselCount = current - removed;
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
    const recipe = RECIPES_BY_ID[recipeId];
    if (!recipe || recipe.handCraftable !== true) return false;

    const unlocked = getUnlockedRecipes(this.unlockedTechIds);
    if (!unlocked.has(recipeId)) return false;

    const count = Math.min(100, Math.floor(rawCount));
    const slotLimit = this.getBackpackSlotLimit();

    // Verify all inputs are available in the Backpack
    for (const slot of recipe.inputs) {
      const need = slot.amount * count;
      if ((this.warehouse[slot.itemId] ?? 0) + 0.00001 < need) {
        return false;
      }
    }

    // Verify resulting output (including all pending craftQueue outputs) will fit in Backpack slots
    const simulated: Partial<Record<ItemId, number>> = { ...this.warehouse };
    for (const slot of recipe.inputs) {
      const left = Math.max(0, (simulated[slot.itemId] ?? 0) - slot.amount * count);
      simulated[slot.itemId] = left <= 0.00001 ? 0 : left;
    }
    for (const queued of this.craftQueue) {
      const qRecipe = RECIPES_BY_ID[queued.recipeId];
      if (!qRecipe) continue;
      const remaining = Math.max(0, queued.totalCount - queued.completedCount);
      if (remaining <= 0) continue;
      for (const outSlot of qRecipe.outputs) {
        simulated[outSlot.itemId] =
          (simulated[outSlot.itemId] ?? 0) + outSlot.amount * remaining;
      }
    }
    for (const outSlot of recipe.outputs) {
      const headroom = calcSlotHeadroom(simulated, outSlot.itemId, slotLimit);
      if (headroom + 0.00001 < outSlot.amount * count) {
        return false;
      }
      simulated[outSlot.itemId] =
        (simulated[outSlot.itemId] ?? 0) + outSlot.amount * count;
    }
    if (calcInventoryUsedSlots(simulated) > slotLimit) {
      return false;
    }

    // Reserve inputs immediately from Backpack
    for (const slot of recipe.inputs) {
      const left = Math.max(0, (this.warehouse[slot.itemId] ?? 0) - slot.amount * count);
      this.warehouse[slot.itemId] = left <= 0.00001 ? 0 : left;
    }

    const durationSec = getHandCraftDurationSec(recipe);
    const tail = this.craftQueue[this.craftQueue.length - 1];
    if (tail && tail.recipeId === recipeId) {
      tail.totalCount += count;
    } else {
      this.craftJobSeq += 1;
      this.craftQueue.push({
        id: `craft-${this.craftJobSeq}`,
        recipeId,
        totalCount: count,
        completedCount: 0,
        progressSec: 0,
        durationSec,
      });
    }
    return true;
  }

  cancelCraft(jobId: string): boolean {
    const idx = this.craftQueue.findIndex((j) => j.id === jobId);
    if (idx === -1) return false;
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
      node.buildingId === 'orbital_collector';
    if (!isTransferable) return 0;

    const stored = Math.floor(state.storage[itemId] ?? 0);
    if (stored <= 0) return 0;

    const headroom = Math.floor(this.getBackpackHeadroom(itemId));
    const moved = Math.min(stored, Math.floor(rawAmount), headroom);
    if (moved <= 0) return 0;

    const left = (state.storage[itemId] ?? 0) - moved;
    if (left <= 0.00001) {
      delete state.storage[itemId];
    } else {
      state.storage[itemId] = left;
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

        for (const outSlot of recipe.outputs) {
          this.warehouse[outSlot.itemId] =
            (this.warehouse[outSlot.itemId] ?? 0) + outSlot.amount;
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
    return this.craftQueue.map((j) => ({ ...j }));
  }

  getBackpackTotals(): Partial<Record<ItemId, number>> {
    const totals: Partial<Record<ItemId, number>> = {};
    for (const item of ITEMS_LIST) {
      const qty = Math.floor(this.warehouse[item.id] ?? 0);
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
    const miningBonus = getMiningBonusMultiplier(this.unlockedTechIds);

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
    // Stage 1: Dyson Swarm/Shell & Per-Planet Independent Power Grid
    // ---------------------------------------------------------
    if (this.solarSails > 0) {
      this.solarSails *= Math.exp((-dtSec * Math.LN2) / DYSON_SAIL_HALF_LIFE_SEC);
      if (this.solarSails < 0.0001) this.solarSails = 0;
    }

    const shellCapacity = this.dysonStructurePoints * DYSON_SAILS_PER_STRUCTURE;
    if (this.solarSails > 0 && this.dysonCellSails < shellCapacity) {
      const maxAbsorb = (DYSON_SHELL_ABSORB_PER_MIN / 60) * dtSec;
      const absorbed = Math.min(
        this.solarSails,
        shellCapacity - this.dysonCellSails,
        maxAbsorb,
      );
      this.solarSails = Math.max(0, this.solarSails - absorbed);
      this.dysonCellSails += absorbed;
    }

    this.dysonOrbitPowerKw =
      this.solarSails * DYSON_SAIL_POWER_KW +
      this.dysonStructurePoints * DYSON_STRUCTURE_POWER_KW +
      this.dysonCellSails * DYSON_SAIL_POWER_KW;

    interface BoardPowerAcc {
      genKw: number;
      reqKw: number;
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
          genKw: 0,
          reqKw: 0,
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
    const activeChargingExchangers: InternalSimNode[] = [];

    for (const node of this.simNodes.values()) {
      const bAcc = ensureBoardAcc(node.boardId);
      const state = this.nodeStates.get(node.id);
      if (!state) continue;
      if (!node.enabled) {
        state.powerKw = 0;
        state.status = 'HALT';
        state.smoothedOutputPerMin = 0;
        state.missingMatrices = [];
        continue;
      }

      const def = BUILDINGS_BY_ID[node.buildingId];
      if (!def) continue;

      switch (node.buildingId) {
        case 'landing_pod': {
          state.powerKw = LANDING_POD_POWER_KW;
          state.status = 'RUN';
          bAcc.genKw += LANDING_POD_POWER_KW;
          break;
        }
        case 'wind_turbine': {
          state.powerKw = def.powerKw;
          state.status = 'RUN';
          bAcc.genKw += def.powerKw;
          break;
        }
        case 'solar_panel': {
          const solarMult = this.getBoardSolarMultiplier(node.boardId);
          const gen = def.powerKw * node.stackCount * solarMult;
          state.powerKw = gen;
          state.status = 'RUN';
          bAcc.genKw += gen;
          break;
        }
        case 'thermal_power_plant': {
          const fuelBuf = state.inputs['in-0'];
          if (
            fuelBuf &&
            fuelBuf.itemId &&
            isThermalFuel(fuelBuf.itemId) &&
            fuelBuf.amount > 0.00001
          ) {
            const burnedItem = fuelBuf.itemId;
            const burnPerMin = ITEMS_BY_ID[burnedItem].fuelBurnRatePerMin ?? 10;
            const need = (burnPerMin / 60) * dtSec;
            const taken = Math.min(fuelBuf.amount, need);
            fuelBuf.amount -= taken;
            if (fuelBuf.amount <= 0.00001) {
              fuelBuf.amount = 0;
              fuelBuf.itemId = null;
            }
            recordCons(node.boardId, burnedItem, taken);
            const frac = need > 0 ? taken / need : 0;
            const gen = THERMAL_PLANT_POWER_KW * frac;
            state.powerKw = gen;
            state.status = 'RUN';
            state.activeItemId = burnedItem;
            state.smoothedOutputPerMin +=
              ((taken / dtSec) * 60 - state.smoothedOutputPerMin) * emaAlpha;
            bAcc.genKw += gen;
          } else {
            state.powerKw = 0;
            state.status = 'STARVED';
            state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
          }
          break;
        }
        case 'mini_fusion_plant': {
          const rodBuf = state.inputs['in-0'];
          if (
            rodBuf &&
            rodBuf.itemId === 'deuteron_fuel_rod' &&
            rodBuf.amount > 0.00001
          ) {
            const need = (MINI_FUSION_BURN_PER_MIN / 60) * dtSec;
            const taken = Math.min(rodBuf.amount, need);
            rodBuf.amount -= taken;
            if (rodBuf.amount <= 0.00001) rodBuf.amount = 0;
            recordCons(node.boardId, 'deuteron_fuel_rod', taken);
            const frac = need > 0 ? taken / need : 0;
            const gen = MINI_FUSION_POWER_KW * frac;
            state.powerKw = gen;
            state.status = 'RUN';
            state.activeItemId = 'deuteron_fuel_rod';
            state.smoothedOutputPerMin +=
              ((taken / dtSec) * 60 - state.smoothedOutputPerMin) * emaAlpha;
            bAcc.genKw += gen;
          } else {
            state.powerKw = 0;
            state.status = 'STARVED';
            state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
          }
          break;
        }
        case 'artificial_star': {
          const rodBuf = state.inputs['in-0'];
          if (
            rodBuf &&
            rodBuf.itemId === 'antimatter_fuel_rod' &&
            rodBuf.amount > 0.00001
          ) {
            const need = (ARTIFICIAL_STAR_BURN_PER_MIN / 60) * dtSec;
            const taken = Math.min(rodBuf.amount, need);
            rodBuf.amount -= taken;
            if (rodBuf.amount <= 0.00001) rodBuf.amount = 0;
            recordCons(node.boardId, 'antimatter_fuel_rod', taken);
            const frac = need > 0 ? taken / need : 0;
            const gen = ARTIFICIAL_STAR_POWER_KW * frac;
            state.powerKw = gen;
            state.status = 'RUN';
            state.activeItemId = 'antimatter_fuel_rod';
            state.smoothedOutputPerMin +=
              ((taken / dtSec) * 60 - state.smoothedOutputPerMin) * emaAlpha;
            bAcc.genKw += gen;
          } else {
            state.powerKw = 0;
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
          const inSlot = state.inputs['in-0'];
          const outSlot = state.outputs['out-0'];
          if (mode === 'discharge') {
            if (!outSlot || outSlot.capacity - outSlot.amount <= 0.001) {
              state.powerKw = 0;
              state.status = 'BLOCKED';
              state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
            } else if (!inSlot || inSlot.itemId !== 'accumulator_full' || inSlot.amount <= 0.00001) {
              state.powerKw = 0;
              state.status = 'STARVED';
              state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
            } else {
              const maxUnits = (ENERGY_EXCHANGER_POWER_KW / ACCUMULATOR_CAPACITY_KJ) * dtSec;
              const processed = Math.min(
                inSlot.amount,
                outSlot.capacity - outSlot.amount,
                maxUnits,
              );
              inSlot.amount = Math.max(0, inSlot.amount - processed);
              if (inSlot.amount <= 0.00001) inSlot.amount = 0;
              outSlot.itemId = 'accumulator';
              outSlot.amount = Math.min(outSlot.capacity, outSlot.amount + processed);
              recordCons(node.boardId, 'accumulator_full', processed);
              recordProd(node.boardId, 'accumulator', processed);
              const gen = (processed * ACCUMULATOR_CAPACITY_KJ) / dtSec;
              state.powerKw = gen;
              state.status = 'RUN';
              state.activeItemId = 'accumulator_full';
              state.smoothedOutputPerMin +=
                ((processed / dtSec) * 60 - state.smoothedOutputPerMin) * emaAlpha;
              bAcc.genKw += gen;
            }
          } else if (mode === 'charge') {
            if (!outSlot || outSlot.capacity - outSlot.amount <= 0.001) {
              state.powerKw = 0;
              state.status = 'BLOCKED';
              state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
            } else if (!inSlot || inSlot.itemId !== 'accumulator' || inSlot.amount <= 0.00001) {
              state.powerKw = 0;
              state.status = 'STARVED';
              state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
            } else {
              const maxPotential = Math.min(
                inSlot.amount,
                outSlot.capacity - outSlot.amount,
                (ENERGY_EXCHANGER_POWER_KW / ACCUMULATOR_CAPACITY_KJ) * dtSec,
              );
              const reqKw = (maxPotential * ACCUMULATOR_CAPACITY_KJ) / dtSec;
              state.powerKw = -reqKw;
              bAcc.reqKw += reqKw;
              activeChargingExchangers.push(node);
            }
          } else {
            state.powerKw = 0;
            state.status = 'IDLE';
            state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
          }
          break;
        }
        case 'planetary_logistics_station': {
          const load = Math.max(0, Math.min(1, state.logisticsLoadRatio));
          const req = PLS_STANDBY_KW + (PLS_MAX_KW - PLS_STANDBY_KW) * load;
          state.powerKw = -req;
          bAcc.reqKw += req;
          break;
        }
        case 'interstellar_logistics_station': {
          const load = Math.max(0, Math.min(1, state.logisticsLoadRatio));
          const req = ILS_STANDBY_KW + (ILS_MAX_KW - ILS_STANDBY_KW) * load;
          state.powerKw = -req;
          bAcc.reqKw += req;
          break;
        }
        default: {
          if (def.powerKw < 0) {
            const req = Math.abs(def.powerKw) * node.stackCount;
            state.powerKw = -req;
            bAcc.reqKw += req;
          } else {
            state.powerKw = 0;
          }
          break;
        }
      }
    }

    // Allocate Dyson Swarm/Shell power to enabled Ray Receivers (power + photon generation + graviton lens 2x boost)
    let rayReceivedKw = 0;
    if (enabledReceivers.length > 0) {
      const photonUnlocked = isReceiverPhotonUnlocked(this.unlockedTechIds);
      const hasDysonPower = this.dysonOrbitPowerKw > 0.1;
      interface ActiveReceiverEntry {
        node: InternalSimNode;
        state: NodeSimState;
        isPhoton: boolean;
        lensBoost: number;
      }
      const activeEntries: ActiveReceiverEntry[] = [];
      let totalMaxDraw = 0;

      for (const rec of enabledReceivers) {
        const state = this.nodeStates.get(rec.id);
        if (!state) continue;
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
          const lensBoost = hasLens ? 2 : 1;
          totalMaxDraw += RAY_RECEIVER_PHOTON_DRAW_KW * lensBoost;
          activeEntries.push({ node: rec, state, isPhoton: true, lensBoost });
        } else {
          const lensSlot = state.inputs['in-0'];
          const hasLens = Boolean(
            hasDysonPower &&
              lensSlot &&
              lensSlot.itemId === 'graviton_lens' &&
              lensSlot.amount > 1e-5,
          );
          const lensBoost = hasLens ? 2 : 1;
          totalMaxDraw += RAY_RECEIVER_MAX_DRAW_KW * lensBoost;
          activeEntries.push({ node: rec, state, isPhoton: false, lensBoost });
        }
      }

      const ratio =
        hasDysonPower && totalMaxDraw > 0
          ? Math.min(1, this.dysonOrbitPowerKw / totalMaxDraw)
          : 0;

      for (const entry of activeEntries) {
        const { node: rec, state, isPhoton, lensBoost } = entry;
        if (hasDysonPower && lensBoost === 2) {
          const lensSlot = state.inputs['in-0'];
          if (lensSlot && lensSlot.amount > 1e-5) {
            const lensTake = Math.min(
              lensSlot.amount,
              (RAY_RECEIVER_LENS_BURN_PER_MIN / 60) * dtSec,
            );
            lensSlot.amount = Math.max(0, lensSlot.amount - lensTake);
            if (lensSlot.amount <= 1e-5) lensSlot.amount = 0;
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
              ((RAY_RECEIVER_PHOTON_RATE_PER_MIN * lensBoost * ratio) / 60) * dtSec;
            const room = Math.max(0, outSlot.capacity - outSlot.amount);
            const produced = Math.min(rawProd, room);
            outSlot.itemId = 'critical_photon';
            outSlot.amount = Math.min(outSlot.capacity, outSlot.amount + produced);
            if (produced > 0) {
              recordProd(rec.boardId, 'critical_photon', produced);
            }
            state.status = produced > 0 ? 'RUN' : 'IDLE';
            state.smoothedOutputPerMin +=
              ((produced / dtSec) * 60 - state.smoothedOutputPerMin) * emaAlpha;
          }
        } else {
          const genKw = RAY_RECEIVER_MAX_OUT_KW * lensBoost * ratio;
          state.powerKw = genKw;
          state.status = hasDysonPower && genKw > 1 ? 'RUN' : 'IDLE';
          state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
          rayReceivedKw += genKw;
          ensureBoardAcc(rec.boardId).genKw += genKw;
        }
      }
    }
    this.rayReceivedKw = rayReceivedKw;

    // Resolve per-planet accumulator peak shaving / surplus absorption and final eta(b)
    this.boardsPower = {};
    this.boardEta.clear();

    for (const [boardId, bAcc] of boardAccum.entries()) {
      if (bAcc.accNodes.length > 0) {
        const surplus = bAcc.genKw - bAcc.reqKw;

        if (surplus > 0.001) {
          // Absorb surplus power into non-full accumulators
          let totalCapKw = 0;
          const capPerNode: Array<{ node: InternalSimNode; state: NodeSimState; capKw: number }> = [];
          for (const accNode of bAcc.accNodes) {
            const st = this.nodeStates.get(accNode.id);
            if (!st) continue;
            const maxCapKj = ACCUMULATOR_CAPACITY_KJ * Math.max(1, accNode.stackCount);
            const maxPowKw = ACCUMULATOR_MAX_POWER_KW * Math.max(1, accNode.stackCount);
            const roomKj = Math.max(0, maxCapKj - st.energyKj);
            const capKw = roomKj > 0.001 ? Math.min(maxPowKw, roomKj / dtSec) : 0;
            if (capKw > 0) {
              totalCapKw += capKw;
              capPerNode.push({ node: accNode, state: st, capKw });
            } else {
              st.powerKw = 0;
              st.status = 'IDLE';
            }
          }
          if (totalCapKw > 0) {
            const actualChargeKw = Math.min(surplus, totalCapKw);
            const share = actualChargeKw / totalCapKw;
            for (const entry of capPerNode) {
              const kw = entry.capKw * share;
              const maxCapKj = ACCUMULATOR_CAPACITY_KJ * Math.max(1, entry.node.stackCount);
              entry.state.energyKj = Math.min(maxCapKj, entry.state.energyKj + kw * dtSec);
              entry.state.powerKw = -kw;
              entry.state.status = 'SYNC';
            }
            bAcc.reqKw += actualChargeKw;
            bAcc.accNetKw = -actualChargeKw;
          }
        } else if (surplus < -0.001) {
          // Discharge stored energy to cover power deficit
          const deficit = -surplus;
          let totalAvailKw = 0;
          const availPerNode: Array<{ node: InternalSimNode; state: NodeSimState; availKw: number }> = [];
          for (const accNode of bAcc.accNodes) {
            const st = this.nodeStates.get(accNode.id);
            if (!st) continue;
            const maxPowKw = ACCUMULATOR_MAX_POWER_KW * Math.max(1, accNode.stackCount);
            const availKw = st.energyKj > 0.001 ? Math.min(maxPowKw, st.energyKj / dtSec) : 0;
            if (availKw > 0) {
              totalAvailKw += availKw;
              availPerNode.push({ node: accNode, state: st, availKw });
            } else {
              st.powerKw = 0;
              st.status = 'STARVED';
            }
          }
          if (totalAvailKw > 0) {
            const actualDischargeKw = Math.min(deficit, totalAvailKw);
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
          bAcc.accCapacityKj += ACCUMULATOR_CAPACITY_KJ * Math.max(1, accNode.stackCount);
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

    // Complete energy_exchanger charge mode scaled by board eta
    for (const excNode of activeChargingExchangers) {
      const state = this.nodeStates.get(excNode.id);
      if (!state) continue;
      const eta = this.boardEta.get(excNode.boardId) ?? 1;
      const inSlot = state.inputs['in-0'];
      const outSlot = state.outputs['out-0'];
      if (!inSlot || !outSlot) continue;
      const allocatedPowerKw = Math.min(
        ENERGY_EXCHANGER_POWER_KW,
        Math.abs(state.powerKw),
      );
      const maxUnits =
        (allocatedPowerKw / ACCUMULATOR_CAPACITY_KJ) * eta * dtSec;
      const processed = Math.min(
        inSlot.amount,
        outSlot.capacity - outSlot.amount,
        maxUnits,
      );
      inSlot.amount = Math.max(0, inSlot.amount - processed);
      if (inSlot.amount <= 0.00001) inSlot.amount = 0;
      outSlot.itemId = 'accumulator_full';
      outSlot.amount = Math.min(outSlot.capacity, outSlot.amount + processed);
      recordCons(excNode.boardId, 'accumulator', processed);
      recordProd(excNode.boardId, 'accumulator_full', processed);
      state.activeItemId = 'accumulator_full';
      state.status = eta < 0.99 ? 'LOW_PWR' : 'RUN';
      state.smoothedOutputPerMin +=
        ((processed / dtSec) * 60 - state.smoothedOutputPerMin) * emaAlpha;
    }

    // ---------------------------------------------------------
    // Stage 2: Splitter routing, Logistics Pub/Sub & Manual Craft Queue
    // ---------------------------------------------------------
    this.stepCraftQueue(dtSec);

    for (const node of this.simNodes.values()) {
      if (!node.enabled) continue;
      const state = this.nodeStates.get(node.id);
      if (!state) continue;

      if (node.buildingId === 'splitter') {
        this.stepSplitter(node, state, dtSec, emaAlpha);
      } else if (node.buildingId === 'belt_junction') {
        this.stepBeltJunction(state, dtSec, emaAlpha);
      } else if (node.buildingId === 'underground_tunnel') {
        this.stepUndergroundTunnel(node, state, dtSec, emaAlpha);
      }
    }

    this.stepLogisticsNetwork(dtSec, emaAlpha);

    // ---------------------------------------------------------
    // Stage 3: Belt transport pass (non-vein edges)
    // ---------------------------------------------------------
    for (const edge of this.simEdges.values()) {
      const eState = this.edgeStates.get(edge.id);
      if (!eState) continue;

      const src = this.simNodes.get(edge.source);
      const tgt = this.simNodes.get(edge.target);
      if (!src || !tgt || !src.enabled || !tgt.enabled) {
        eState.active = false;
        eState.blocked = false;
        eState.smoothedFlowPerMin += (0 - eState.smoothedFlowPerMin) * emaAlpha;
        continue;
      }

      // Vein -> Extractor coupling handled in Stage 4
      if (src.buildingId === 'ore_vein') {
        continue;
      }

      const srcState = this.nodeStates.get(src.id);
      const tgtState = this.nodeStates.get(tgt.id);
      if (!srcState || !tgtState) continue;

      const beltCapPerSec = BELT_SPECS[edge.beltTier]?.ratePerSec ?? 6;
      const maxMove = beltCapPerSec * dtSec;
      const srcHandle = edge.sourceHandle ?? 'out-0';
      const tgtHandle = edge.targetHandle ?? 'in-0';

      // Determine candidate item & available quantity at source
      let itemId: ItemId | null = null;
      let available = 0;
      let sourceUsesStorage = false;

      if (src.buildingId === 'storage_mk1') {
        sourceUsesStorage = true;
        const filterItem = src.storageOutFilter ?? null;
        if (filterItem) {
          const qty = srcState.storage[filterItem] ?? 0;
          if (qty > 0.00001) {
            itemId = filterItem;
            available = qty;
          }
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
        if (filterItem) {
          const qty = srcState.storage[filterItem] ?? 0;
          if (qty > 0.00001) {
            itemId = filterItem;
            available = qty;
          }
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
        if (filterItem) {
          const qty = srcState.storage[filterItem] ?? 0;
          if (qty > 0.00001) {
            itemId = filterItem;
            available = qty;
          }
        } else {
          // Auto-match only when target port requires a concrete itemId
          const concreteTargetItem = tgtState.inputs[tgtHandle]?.itemId ?? null;
          if (concreteTargetItem) {
            const qty = srcState.storage[concreteTargetItem] ?? 0;
            if (qty > 0.00001) {
              itemId = concreteTargetItem;
              available = qty;
            }
          }
        }
      } else if (src.buildingId === 'orbital_collector') {
        sourceUsesStorage = true;
        const fixedOutItem: ItemId | null =
          srcHandle === 'out-0'
            ? 'hydrogen'
            : srcHandle === 'out-1'
              ? 'deuterium'
              : null;
        if (fixedOutItem) {
          const qty = srcState.storage[fixedOutItem] ?? 0;
          if (qty > 0.00001) {
            itemId = fixedOutItem;
            available = qty;
          }
        }
      } else {
        const outSlot = srcState.outputs[srcHandle];
        if (outSlot && outSlot.itemId && outSlot.amount > 0.00001) {
          itemId = outSlot.itemId;
          available = outSlot.amount;
        }
      }

      if (!itemId || available <= 0.00001) {
        eState.active = false;
        eState.blocked = false;
        eState.smoothedFlowPerMin += (0 - eState.smoothedFlowPerMin) * emaAlpha;
        continue;
      }

      const headroom = this.getTargetHeadroom(tgt, tgtState, tgtHandle, itemId);
      if (headroom <= 0.00001) {
        eState.active = false;
        eState.blocked = true;
        eState.lastItemId = itemId;
        eState.smoothedFlowPerMin += (0 - eState.smoothedFlowPerMin) * emaAlpha;
        continue;
      }

      const moved = Math.min(available, headroom, maxMove);
      if (moved > 0) {
        if (sourceUsesStorage) {
          const nextQty = (srcState.storage[itemId] ?? 0) - moved;
          if (nextQty <= 0.00001) {
            delete srcState.storage[itemId];
          } else {
            srcState.storage[itemId] = nextQty;
          }
        } else {
          const outSlot = srcState.outputs[srcHandle];
          if (outSlot) {
            outSlot.amount = Math.max(0, outSlot.amount - moved);
            if (
              outSlot.amount <= 0.00001 &&
              (src.buildingId === 'splitter' ||
                src.buildingId === 'belt_junction' ||
                src.buildingId === 'underground_tunnel')
            ) {
              outSlot.amount = 0;
              outSlot.itemId = null;
            }
          }
        }

        this.depositToTarget(tgt, tgtState, tgtHandle, itemId, moved);

        const instPerMin = (moved / dtSec) * 60;
        eState.smoothedFlowPerMin +=
          (instPerMin - eState.smoothedFlowPerMin) * emaAlpha;
        eState.lastItemId = itemId;
        eState.active = true;
        eState.blocked = false;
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
          state.status = 'RUN';
          state.activeItemId = node.veinResource ?? 'iron_ore';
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
          if (!inSlot || inSlot.amount <= 0.00001) {
            state.status = 'STARVED';
            state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
          } else {
            const maxFire = (EJECTOR_MAX_PER_MIN / 60) * eta * dtSec;
            const fired = Math.min(inSlot.amount, maxFire);
            inSlot.amount -= fired;
            if (inSlot.amount <= 0.00001) inSlot.amount = 0;
            this.solarSails += fired;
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
          if (!inSlot || inSlot.amount <= 0.00001) {
            state.status = 'STARVED';
            state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
          } else {
            const maxFire = (SILO_MAX_PER_MIN / 60) * eta * dtSec;
            const fired = Math.min(inSlot.amount, maxFire);
            inSlot.amount -= fired;
            if (inSlot.amount <= 0.00001) inSlot.amount = 0;
            this.dysonStructurePoints += fired;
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
          const total = getStorageTotal(state.storage);
          state.status = total > 0 ? 'RUN' : 'IDLE';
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

  private stepLogisticsNetwork(dtSec: number, emaAlpha: number): void {
    interface StationEntry {
      node: InternalSimNode;
      state: NodeSimState;
      slots: LogisticsSlotConfig[];
      maxDroneCap: number;
      remDroneCap: number;
      maxVesselCap: number;
      remVesselCap: number;
      movedTotal: number;
    }

    const stations: StationEntry[] = [];
    const stationsById = new Map<string, StationEntry>();
    const stationsByBoard = new Map<string, StationEntry[]>();
    const orbitalCollectors: Array<{ node: InternalSimNode; state: NodeSimState }> = [];
    const logisticsBonus = getLogisticsBonusMultiplier(this.unlockedTechIds);

    for (const node of this.simNodes.values()) {
      if (!node.enabled) continue;
      const state = this.nodeStates.get(node.id);
      if (!state) continue;

      if (
        node.buildingId === 'planetary_logistics_station' ||
        node.buildingId === 'interstellar_logistics_station'
      ) {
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
        orbitalCollectors.push({ node, state });
      }
    }

    const tickFlights = new Map<string, LogisticsFlightTelemetry>();

    const recordFlight = (
      kind: 'drone' | 'vessel',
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
      supNodeId: string;
      supBoardId: string;
      supStorage: Partial<Record<ItemId, number>>;
      demStation: StationEntry;
      itemId: ItemId;
      demMaxQuota: number;
    }

    const droneRoutes: RouteCandidate[] = [];
    const vesselRoutes: RouteCandidate[] = [];

    // 1. Collect eligible Planetary (local) routes within each board (PLS & ILS)
    for (const [, boardStations] of stationsByBoard.entries()) {
      if (boardStations.length < 2) continue;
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
              supNodeId: sup.node.id,
              supBoardId: sup.node.boardId,
              supStorage: sup.state.storage,
              demStation: dem,
              itemId,
              demMaxQuota: demSlot.maxQuota,
            });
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
            supNodeId: sup.node.id,
            supBoardId: sup.node.boardId,
            supStorage: sup.state.storage,
            demStation: dem,
            itemId,
            demMaxQuota: demSlot.maxQuota,
          });
        }
      }
    }

    for (const orb of orbitalCollectors) {
      for (const itemId of ['hydrogen', 'deuterium'] as const) {
        if ((orb.state.storage[itemId] ?? 0) <= 0.00001) continue;
        for (const dem of ilsStations) {
          if (dem.node.boardId === orb.node.boardId) continue;
          const demSlot = dem.slots.find(
            (s) => s.itemId === itemId && s.remoteMode === 'demand',
          );
          if (!demSlot) continue;
          if ((dem.state.storage[itemId] ?? 0) >= demSlot.maxQuota - 0.00001) continue;
          if (dem.maxVesselCap <= 0.00001) continue;
          vesselRoutes.push({
            kind: 'vessel',
            supStation: null,
            supNodeId: orb.node.id,
            supBoardId: orb.node.boardId,
            supStorage: orb.state.storage,
            demStation: dem,
            itemId,
            demMaxQuota: demSlot.maxQuota,
          });
        }
      }
    }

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
          const avail = r.supStorage[r.itemId] ?? 0;
          if (avail <= 0.00001) continue;
          const currentDem = r.demStation.state.storage[r.itemId] ?? 0;
          const need = Math.max(0, r.demMaxQuota - currentDem);
          if (need <= 0.00001) continue;

          const supRem = r.supStation
            ? isVessel
              ? r.supStation.remVesselCap
              : r.supStation.remDroneCap
            : 0;
          const demRem = isVessel
            ? r.demStation.remVesselCap
            : r.demStation.remDroneCap;

          const supShare = r.supStation
            ? fairSplit
              ? Math.min(
                  supRem,
                  (isVessel ? r.supStation.maxVesselCap : r.supStation.maxDroneCap) /
                    Math.max(1, routeCountByStation.get(r.supStation.node.id) ?? 1),
                )
              : supRem
            : 0;
          const demShare = fairSplit
            ? Math.min(
                demRem,
                (isVessel ? r.demStation.maxVesselCap : r.demStation.maxDroneCap) /
                  Math.max(1, routeCountByStation.get(r.demStation.node.id) ?? 1),
              )
            : demRem;

          const budget = supShare + demShare;
          if (budget <= 0.00001) continue;

          const moved = Math.min(avail, need, budget);
          if (moved <= 0.00001) continue;

          const nextSup = avail - moved;
          if (nextSup <= 0.00001) {
            delete r.supStorage[r.itemId];
          } else {
            r.supStorage[r.itemId] = nextSup;
          }
          r.demStation.state.storage[r.itemId] = currentDem + moved;

          const fromSup = Math.min(supShare, moved);
          const fromDem = Math.min(demShare, moved - fromSup);
          if (r.supStation) {
            if (isVessel) {
              r.supStation.remVesselCap -= fromSup;
            } else {
              r.supStation.remDroneCap -= fromSup;
            }
            r.supStation.movedTotal += moved;
          }
          if (isVessel) {
            r.demStation.remVesselCap -= fromDem;
          } else {
            r.demStation.remDroneCap -= fromDem;
          }
          r.demStation.movedTotal += moved;

          recordFlight(
            r.kind,
            r.supNodeId,
            r.demStation.node.id,
            r.supBoardId,
            r.demStation.node.boardId,
            r.itemId,
            moved,
          );
        }
      };

      runPass(true);
      runPass(false);
    };

    executeFairRoutes(droneRoutes, false);
    executeFairRoutes(vesselRoutes, true);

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
    const filterItem = node.splitterFilterItem ?? null;

    let totalRouted = 0;
    let blockedInputs = 0;

    for (const inKey of ['in-0', 'in-1'] as const) {
      const inBuf = state.inputs[inKey];
      if (!inBuf || !inBuf.itemId || inBuf.amount <= 0.00001) continue;
      const item = inBuf.itemId;
      state.activeItemId = item;

      const canTo0 =
        (!out0.itemId || out0.itemId === item) && out0.capacity - out0.amount > 0.00001;
      const canTo1 =
        (!out1.itemId || out1.itemId === item) && out1.capacity - out1.amount > 0.00001;

      const moveTo = (slot: SlotBuffer, qty: number): number => {
        if (qty <= 0) return 0;
        const head = Math.max(0, slot.capacity - slot.amount);
        if (head <= 0.00001) return 0;
        if (slot.itemId && slot.itemId !== item) return 0;
        const actual = Math.min(qty, head);
        slot.itemId = item;
        slot.amount += actual;
        return actual;
      };

      let moved = 0;

      if (filterItem) {
        if (item === filterItem) {
          if (canTo0) moved = moveTo(out0, inBuf.amount);
        } else {
          if (canTo1) moved = moveTo(out1, inBuf.amount);
        }
      } else if (mode === 'top_priority') {
        if (canTo0 && (hasOut0Edge || !hasOut1Edge)) {
          moved += moveTo(out0, inBuf.amount);
        }
        const rem = inBuf.amount - moved;
        if (rem > 0.00001 && canTo1 && hasOut1Edge) {
          moved += moveTo(out1, rem);
        }
      } else if (mode === 'bottom_priority') {
        if (canTo1 && (hasOut1Edge || !hasOut0Edge)) {
          moved += moveTo(out1, inBuf.amount);
        }
        const rem = inBuf.amount - moved;
        if (rem > 0.00001 && canTo0 && hasOut0Edge) {
          moved += moveTo(out0, rem);
        }
      } else {
        const use0 = hasOut0Edge || (!hasOut0Edge && !hasOut1Edge);
        const use1 = hasOut1Edge || (!hasOut0Edge && !hasOut1Edge);
        if (use0 && use1) {
          const half = inBuf.amount / 2;
          const m0 = canTo0 ? moveTo(out0, half) : 0;
          const m1 = canTo1 ? moveTo(out1, half) : 0;
          moved = m0 + m1;
          const rem = inBuf.amount - moved;
          if (rem > 0.00001) {
            if (canTo0 && out0.capacity - out0.amount > 0.00001) {
              moved += moveTo(out0, rem);
            } else if (canTo1 && out1.capacity - out1.amount > 0.00001) {
              moved += moveTo(out1, rem);
            }
          }
        } else if (use0) {
          moved = canTo0 ? moveTo(out0, inBuf.amount) : 0;
        } else if (use1) {
          moved = canTo1 ? moveTo(out1, inBuf.amount) : 0;
        }
      }

      if (moved > 0) {
        inBuf.amount -= moved;
        if (inBuf.amount <= 0.00001) {
          inBuf.amount = 0;
          inBuf.itemId = null;
        }
        totalRouted += moved;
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
        const moved = Math.min(inBuf.amount, headroom);
        outSlot.itemId = item;
        outSlot.amount += moved;
        inBuf.amount -= moved;
        if (inBuf.amount <= 0.00001) {
          inBuf.amount = 0;
          inBuf.itemId = null;
        }
        totalRouted += moved;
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
        const moved = Math.min(inSlot.amount, headroom);
        outSlot.itemId = item;
        outSlot.amount += moved;
        inSlot.amount -= moved;
        if (inSlot.amount <= 0.00001) {
          inSlot.amount = 0;
          inSlot.itemId = null;
        }
        routed = moved;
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
        return SOLID_ORE_IDS.includes(res);
      }
      if (node.buildingId === 'water_pump') return res === 'water';
      if (node.buildingId === 'oil_extractor') return res === 'crude_oil';
      return false;
    });

    if (!veinEdge) {
      state.status = 'STARVED';
      state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
      return;
    }

    const vein = this.simNodes.get(veinEdge.source);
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

    const baseRatePerMin =
      node.buildingId === 'miner_mk2'
        ? MINER_MK2_BASE_RATE_PER_MIN
        : node.buildingId === 'miner_mk1'
          ? MINER_BASE_RATE_PER_MIN
          : node.buildingId === 'water_pump'
            ? WATER_PUMP_BASE_RATE_PER_MIN
            : (vein.veinYieldRate ?? OIL_EXTRACTOR_DEFAULT_RATE_PER_MIN);

    const effectiveRatePerMin = baseRatePerMin * miningBonus * eta;
    const headroom = outSlot.capacity - outSlot.amount;
    const veinEdgeState = this.edgeStates.get(veinEdge.id);

    if (headroom <= 0.001) {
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

    const produced = Math.min((effectiveRatePerMin / 60) * dtSec, headroom);
    outSlot.amount += produced;
    recordProd(node.boardId, resource, produced);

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
      return Boolean(src && src.buildingId === 'ore_vein' && src.veinResource === 'deuterium');
    });

    if (!veinEdge) {
      state.status = 'STARVED';
      state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
      return;
    }

    const h2Current = state.storage.hydrogen ?? 0;
    const d2Current = state.storage.deuterium ?? 0;
    const h2Room = Math.max(0, ORBITAL_COLLECTOR_POOL_CAP - h2Current);
    const d2Room = Math.max(0, ORBITAL_COLLECTOR_POOL_CAP - d2Current);

    const h2Prod = Math.min(
      (ORBITAL_COLLECTOR_H2_PER_MIN * miningBonus / 60) * dtSec,
      h2Room,
    );
    const d2Prod = Math.min(
      (ORBITAL_COLLECTOR_D2_PER_MIN * miningBonus / 60) * dtSec,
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

    const totalProd = h2Prod + d2Prod;
    const instPerMin = (totalProd / dtSec) * 60;
    state.smoothedOutputPerMin += (instPerMin - state.smoothedOutputPerMin) * emaAlpha;
    state.activeItemId = 'deuterium';
    state.status = totalProd > 0.00001 ? 'RUN' : 'BLOCKED';

    const veinEdgeState = this.edgeStates.get(veinEdge.id);
    if (veinEdgeState) {
      veinEdgeState.active = totalProd > 0.00001;
      veinEdgeState.blocked = totalProd <= 0.00001;
      veinEdgeState.lastItemId = 'deuterium';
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

    const convRate = Math.min(0.5, 0.01 * Math.max(1, node.stackCount));
    const maxFlow = Math.min(
      in0.amount,
      (FRACTIONATOR_MAX_H2_PER_MIN / 60) * Math.max(1, node.stackCount) * eta * dtSec,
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

    in0.amount = Math.max(0, in0.amount - totalConsumed);
    if (in0.amount <= 0.00001) in0.amount = 0;

    out0.itemId = 'hydrogen';
    out0.amount = Math.min(out0.capacity, out0.amount + h2Passed);
    if (deutProduced > 0) {
      out1.itemId = 'deuterium';
      out1.amount = Math.min(out1.capacity, out1.amount + deutProduced);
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

    // Backpressure check FIRST: if ANY output slot is full -> BLOCKED!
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
      maxCyclesByOutput = Math.min(maxCyclesByOutput, headroom / outSpec.amount);
    }

    // Input starvation check
    let maxCyclesByInput = Infinity;
    for (let i = 0; i < recipe.inputs.length; i++) {
      const inSpec = recipe.inputs[i];
      const inSlot = state.inputs[`in-${i}`];
      if (!inSlot || inSlot.itemId !== inSpec.itemId || inSlot.amount <= 0.00001) {
        state.status = 'STARVED';
        state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
        return {};
      }
      maxCyclesByInput = Math.min(maxCyclesByInput, inSlot.amount / inSpec.amount);
    }

    const maxCyclesByRate =
      ((node.stackCount * def.speedMultiplier * eta) / recipe.durationSec) * dtSec;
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
      inSlot.amount = Math.max(0, inSlot.amount - used);
      recordCons(node.boardId, inSpec.itemId, used);
    }

    const producedMap: Partial<Record<ItemId, number>> = {};
    let totalOutCount = 0;
    for (let i = 0; i < recipe.outputs.length; i++) {
      const outSpec = recipe.outputs[i];
      const outSlot = state.outputs[`out-${i}`];
      const delta = cycles * outSpec.amount;
      outSlot.itemId = outSpec.itemId;
      outSlot.amount = Math.min(outSlot.capacity, outSlot.amount + delta);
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
      state.status = 'IDLE';
      state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
      return;
    }

    const tech = TECH_BY_ID[techId];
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
      const targetCost = tech.cost[ch.itemId] ?? 0;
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
    for (const ch of remainingChannels) {
      const avail = state.inputs[ch.handleId]?.amount ?? 0;
      if (avail <= 1e-5) {
        missing.push(ch.itemId);
      }
    }

    if (missing.length > 0) {
      state.missingMatrices = missing;
      state.status = 'STARVED';
      state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
      return;
    }

    // 4. All required matrices present: clear missing flag, check power, consume proportionally
    state.missingMatrices = [];

    if (eta <= 0.001) {
      state.status = 'LOW_PWR';
      state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
      return;
    }

    let rMax = 0;
    for (const ch of remainingChannels) {
      if (ch.remaining > rMax) {
        rMax = ch.remaining;
      }
    }

    const speedMult = BUILDINGS_BY_ID[node.buildingId]?.speedMultiplier ?? 1;
    const maxRate =
      RESEARCH_RATE_PER_LAYER_PER_SEC * speedMult * node.stackCount * eta * dtSec;

    let maxUByStock = Infinity;
    for (const ch of remainingChannels) {
      const avail = state.inputs[ch.handleId]?.amount ?? 0;
      const weight = ch.remaining / rMax;
      maxUByStock = Math.min(maxUByStock, avail / weight);
    }

    const deltaU = Math.min(maxRate, rMax, maxUByStock);
    let totalConsumed = 0;

    if (deltaU > 0) {
      for (const ch of remainingChannels) {
        const slot = state.inputs[ch.handleId];
        if (!slot) continue;
        const weight = ch.remaining / rMax;
        const take = Math.min(slot.amount, ch.remaining, deltaU * weight);
        if (take <= 0) continue;

        slot.amount = Math.max(0, slot.amount - take);
        if (slot.amount <= 1e-5) slot.amount = 0;

        const done = progress[ch.itemId] ?? 0;
        progress[ch.itemId] = done + take;
        recordCons(node.boardId, ch.itemId, take);
        totalConsumed += take;
      }
    }

    const instPerMin = (totalConsumed / dtSec) * 60;
    state.smoothedOutputPerMin += (instPerMin - state.smoothedOutputPerMin) * emaAlpha;
    state.status = eta < 0.99 ? 'LOW_PWR' : 'RUN';

    // 5. Unlock settlement & seamless transition to next queued tech
    const costYellow = tech.cost.structure_matrix ?? 0;
    const costPurple = tech.cost.information_matrix ?? 0;
    const costGreen = tech.cost.gravity_matrix ?? 0;
    const costWhite = tech.cost.universe_matrix ?? 0;
    if (
      progress.em_matrix >= tech.cost.em_matrix - 1e-4 &&
      progress.energy_matrix >= tech.cost.energy_matrix - 1e-4 &&
      (progress.structure_matrix ?? 0) >= costYellow - 1e-4 &&
      (progress.information_matrix ?? 0) >= costPurple - 1e-4 &&
      (progress.gravity_matrix ?? 0) >= costGreen - 1e-4 &&
      (progress.universe_matrix ?? 0) >= costWhite - 1e-4
    ) {
      this.completeActiveTech(techId, progress);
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
      case 'interstellar_logistics_station':
        return getEffectiveLogisticsSlots(tgt).some((s) => s.itemId === itemId);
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
        if (tgt.storageSyncMaterials === true && isConstructionMaterial(itemId)) {
          return (
            this.getBackpackHeadroom(itemId) +
              this.getStorageHeadroom(tgt, tgtState, itemId, false) >
            0.001
          );
        }
        return this.getStorageHeadroom(tgt, tgtState, itemId, false) > 0.001;
      }
      case 'fluid_tank':
        return isFluidItem(itemId) && this.getStorageHeadroom(tgt, tgtState, itemId, false) > 0.001;
      case 'planetary_logistics_station':
      case 'interstellar_logistics_station':
        return this.getStationSlotHeadroom(tgt, tgtState, itemId) > 0.001;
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
        if (tgt.storageSyncMaterials === true && isConstructionMaterial(itemId)) {
          return (
            this.getBackpackHeadroom(itemId) +
            this.getStorageHeadroom(tgt, tgtState, itemId, false)
          );
        }
        return this.getStorageHeadroom(tgt, tgtState, itemId, false);
      }
      case 'fluid_tank':
        if (!isFluidItem(itemId)) return 0;
        return this.getStorageHeadroom(tgt, tgtState, itemId, false);
      case 'planetary_logistics_station':
      case 'interstellar_logistics_station':
        return this.getStationSlotHeadroom(tgt, tgtState, itemId);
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
        (tgt.buildingId === 'storage_mk1' || tgt.buildingId === 'storage_mk2') &&
        tgt.storageSyncMaterials === true &&
        isConstructionMaterial(itemId)
      ) {
        const bpHeadroom = this.getBackpackHeadroom(itemId);
        const toBackpack = Math.min(amount, bpHeadroom);
        if (toBackpack > 0) {
          this.warehouse[itemId] = (this.warehouse[itemId] ?? 0) + toBackpack;
        }
        const remainder = amount - toBackpack;
        if (remainder > 0.00001) {
          tgtState.storage[itemId] = (tgtState.storage[itemId] ?? 0) + remainder;
        }
        return;
      }
      tgtState.storage[itemId] = (tgtState.storage[itemId] ?? 0) + amount;
      return;
    }
    const slot = tgtState.inputs[tgtHandle];
    if (slot) {
      slot.itemId = itemId;
      slot.amount = Math.min(slot.capacity, slot.amount + amount);
    }
  }

  private computeBufferRatio(node: InternalSimNode, state: NodeSimState): number {
    if (
      node.buildingId === 'storage_mk1' ||
      node.buildingId === 'storage_mk2' ||
      node.buildingId === 'fluid_tank'
    ) {
      const totalSlots = this.getStorageTotalSlots(node);
      const usedSlots = calcInventoryUsedSlots(state.storage);
      return Math.min(1, usedSlots / Math.max(1, totalSlots));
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
      const stored = (state.storage.hydrogen ?? 0) + (state.storage.deuterium ?? 0);
      return Math.min(1, stored / (ORBITAL_COLLECTOR_POOL_CAP * 2));
    }
    if (node.buildingId === 'accumulator_node') {
      const cap = ACCUMULATOR_CAPACITY_KJ * Math.max(1, node.stackCount);
      return Math.min(1, Math.max(0, state.energyKj / Math.max(1, cap)));
    }
    if (node.buildingId === 'ore_vein') return 1;
    if (
      node.buildingId === 'landing_pod' ||
      node.buildingId === 'wind_turbine' ||
      node.buildingId === 'solar_panel'
    ) {
      return node.enabled ? 1 : 0;
    }
    if (node.buildingId === 'ray_receiver') {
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
      return Math.min(
        1,
        Math.max(0, state.powerKw / (RAY_RECEIVER_MAX_OUT_KW * (hasLens ? 2 : 1))),
      );
    }
    if (
      (node.buildingId === 'matrix_lab' || node.buildingId === 'matrix_lab_mk2') &&
      node.labMode === 'research'
    ) {
      const activeTech = this.activeTechId ? TECH_BY_ID[this.activeTechId] : undefined;
      const required = activeTech ? getRequiredTechMatrices(activeTech) : [];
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
    return Object.entries(map).map(([handleId, s]) => ({
      handleId,
      itemId: s.itemId,
      amount: Number(s.amount.toFixed(1)),
      capacity: s.capacity,
    }));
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
          return {
            handleId: p.handleId,
            itemId: slot?.itemId ?? p.itemId ?? null,
            amount: Number((slot?.amount ?? 0).toFixed(1)),
            capacity: slot?.capacity ?? 16,
          };
        });

        const countedOutputNodes = new Set<string>();
        const outputBuffers: PortBufferSnapshot[] = node.blueprint.outputPorts.map((p) => {
          const st = this.nodeStates.get(`${node.id}::${p.internalNodeId}`);
          const slot = st?.outputs[p.internalHandleId];
          if (st && !countedOutputNodes.has(p.internalNodeId)) {
            countedOutputNodes.add(p.internalNodeId);
            aggThroughput += st.smoothedOutputPerMin;
          }
          return {
            handleId: p.handleId,
            itemId: slot?.itemId ?? p.itemId ?? null,
            amount: Number((slot?.amount ?? 0).toFixed(1)),
            capacity: slot?.capacity ?? 16,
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
        node.buildingId === 'orbital_collector';

      const storageSummary = hasStorage
        ? (Object.entries(state.storage)
            .filter(([, amt]) => typeof amt === 'number' && amt > 0.05)
            .map(([itemId, amount]) => ({
              itemId: itemId as ItemId,
              amount: Number((amount ?? 0).toFixed(1)),
            })) as Array<{ itemId: ItemId; amount: number }>)
        : undefined;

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
      const logisticsStorage: Partial<Record<ItemId, number>> | undefined =
        isStation || node.buildingId === 'orbital_collector'
          ? Object.fromEntries(
              Object.entries(state.storage)
                .filter(([, amt]) => typeof amt === 'number' && amt > 0.05)
                .map(([id, amt]) => [id, Number((amt ?? 0).toFixed(1))]),
            )
          : undefined;

      const isAcc = node.buildingId === 'accumulator_node';
      const accCapKj = isAcc
        ? ACCUMULATOR_CAPACITY_KJ * Math.max(1, simNode.stackCount)
        : undefined;

      nodeMetrics[node.id] = {
        nodeId: node.id,
        status: this.speed === 0 && node.enabled ? 'IDLE' : state.status,
        bufferRatio: Number(bufferRatio.toFixed(3)),
        loadRatio: node.enabled ? boardEta : 0,
        throughputPerMin: Number(state.smoothedOutputPerMin.toFixed(1)),
        powerKw: Number(state.powerKw.toFixed(1)),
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
        ...(isStation
          ? {
              droneCount: state.droneCount,
              vesselCount: state.vesselCount,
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
      const flowPerMin = eState?.smoothedFlowPerMin ?? 0;
      const utilization = Math.min(1, flowPerMin / Math.max(1, beltSpec.ratePerMin));
      const itemId = eState?.lastItemId ?? null;
      const itemTone = itemId ? ITEMS_BY_ID[itemId]?.tone ?? beltSpec.tone : beltSpec.tone;
      const active = Boolean(this.speed > 0 && eState?.active && flowPerMin > 0.05);

      edgeMetrics[edge.id] = {
        edgeId: edge.id,
        utilization: Number(utilization.toFixed(3)),
        flowRatePerMin: Number(flowPerMin.toFixed(1)),
        capacityPerMin: beltSpec.ratePerMin,
        flowSpeed: active
          ? Number((0.28 * edge.beltTier + utilization * 0.45).toFixed(3))
          : 0,
        active,
        blocked: Boolean(eState?.blocked),
        itemId,
        itemTone,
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
        dysonSolarSails: Math.floor(this.solarSails),
        dysonStructurePoints: Math.floor(this.dysonStructurePoints),
        dysonCellSails: Math.floor(this.dysonCellSails),
        dysonOrbitPowerKw: Number(this.dysonOrbitPowerKw.toFixed(1)),
        rayReceivedKw: Number(this.rayReceivedKw.toFixed(1)),
        blueRatePerMin: Number(this.smoothedBlueRate.toFixed(1)),
        redRatePerMin: Number(this.smoothedRedRate.toFixed(1)),
        yellowRatePerMin: Number(this.smoothedYellowRate.toFixed(1)),
        purpleRatePerMin: Number(this.smoothedPurpleRate.toFixed(1)),
        greenRatePerMin: Number(this.smoothedGreenRate.toFixed(1)),
        whiteRatePerMin: Number(this.smoothedWhiteRate.toFixed(1)),
        logisticsFlights,
        itemRates: this.toItemRatesRecord(this.smoothedGlobalItemRates),
        boardItemRates: this.toItemRatesRecord(
          this.smoothedBoardItemRates.get(this.activeBoardId),
        ),
        materials: roundedMaterials,
        warehouse: backpackTotals,
        backpackUsedSlots,
        backpackSlotLimit: this.getBackpackSlotLimit(),
        craftQueue: craftQueueCopy,
        unlockedTechIds: [...this.unlockedTechIds],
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
      const inputs: Record<string, { itemId: ItemId | null; amount: number }> = {};
      for (const [h, s] of Object.entries(st.inputs)) {
        if (s.amount > 0.001) {
          inputs[h] = { itemId: s.itemId, amount: Number(s.amount.toFixed(3)) };
        }
      }
      const outputs: Record<string, { itemId: ItemId | null; amount: number }> = {};
      for (const [h, s] of Object.entries(st.outputs)) {
        if (s.amount > 0.001) {
          outputs[h] = { itemId: s.itemId, amount: Number(s.amount.toFixed(3)) };
        }
      }
      const storage: Record<string, number> = {};
      for (const [itemId, amt] of Object.entries(st.storage)) {
        if (typeof amt === 'number' && amt > 0.001) {
          storage[itemId] = Number(amt.toFixed(3));
        }
      }
      const hasEnergy =
        node?.buildingId === 'accumulator_node' && st.energyKj > 0.001;
      const hasVehicles =
        (node?.buildingId === 'planetary_logistics_station' ||
          node?.buildingId === 'interstellar_logistics_station') &&
        (st.droneCount > 0 || st.vesselCount > 0);

      if (
        Object.keys(inputs).length > 0 ||
        Object.keys(outputs).length > 0 ||
        Object.keys(storage).length > 0 ||
        hasEnergy ||
        hasVehicles
      ) {
        serializedNodes[id] = {
          inputs,
          outputs,
          ...(Object.keys(storage).length > 0 ? { storage } : {}),
          ...(hasEnergy ? { energyKj: Number(st.energyKj.toFixed(2)) } : {}),
          ...(hasVehicles
            ? {
                droneCount: st.droneCount,
                ...(node?.buildingId === 'interstellar_logistics_station'
                  ? { vesselCount: st.vesselCount }
                  : {}),
              }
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

    return {
      tickCount: this.tickCount,
      simTimeSec: Number(this.simTimeSec.toFixed(4)),
      savedAtMs: nowMs,
      speed: this.speed,
      materials: directMaterials,
      warehouse: directWarehouse,
      craftQueue: this.craftQueue.map((j) => ({
        ...j,
        progressSec: Number(j.progressSec.toFixed(3)),
      })),
      unlockedTechIds: [...this.unlockedTechIds],
      activeTechId: this.activeTechId,
      researchQueue: [...this.researchQueue],
      techProgress: progressCopy,
      solarSails: Number(this.solarSails.toFixed(3)),
      dysonStructurePoints: Number(this.dysonStructurePoints.toFixed(3)),
      dysonCellSails: Number(this.dysonCellSails.toFixed(3)),
      nodeStates: serializedNodes,
    };
  }

  private sanitizeSpeed(speed: number): number {
    if (!Number.isFinite(speed) || speed < 0) return 0;
    return Math.min(16, speed);
  }
}
