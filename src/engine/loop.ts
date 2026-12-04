/**
 * Pure TypeScript Fixed-Timestep Industrial Simulation Engine.
 * STRICT RULE: Zero imports from React, @xyflow/react, window, or document.
 */

import { BELT_SPECS } from '@/data/belts';
import { BUILDINGS_BY_ID } from '@/data/buildings';
import {
  BACKPACK_SLOT_LIMIT,
  BUILDING_MATERIAL_IDS,
  ITEMS_BY_ID,
  ITEMS_LIST,
  SOLID_ORE_IDS,
  STARTER_MATERIALS,
  STORAGE_SLOTS_PER_STACK,
  calcInventoryUsedSlots,
  calcSlotHeadroom,
  isThermalFuel,
  type ItemId,
  type MaterialPool,
} from '@/data/items';
import {
  RECIPES_BY_ID,
  getHandCraftDurationSec,
  type RecipeId,
} from '@/data/recipes';
import {
  INITIAL_UNLOCKED_TECHS,
  TECH_BY_ID,
  canResearchTech,
  getMiningBonusMultiplier,
  getUnlockedRecipes,
  type TechId,
} from '@/data/techTree';
import type {
  EdgeRuntimeMetrics,
  EngineEdgeDescriptor,
  EngineGraphSnapshot,
  EngineNodeDescriptor,
  EngineNodeStatus,
  EngineStateSnapshot,
  EngineTelemetrySnapshot,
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
}

interface EdgeSimState {
  smoothedFlowPerMin: number;
  lastItemId: ItemId | null;
  blocked: boolean;
  active: boolean;
}

const DYSON_SAIL_POWER_KW = 36;
const DYSON_SAIL_HALF_LIFE_SEC = 3600;
const RAY_RECEIVER_MAX_OUT_KW = 15000;
const RAY_RECEIVER_EFFICIENCY = 0.8;
const RAY_RECEIVER_MAX_DRAW_KW = RAY_RECEIVER_MAX_OUT_KW / RAY_RECEIVER_EFFICIENCY;
const LANDING_POD_POWER_KW = 2000;
const THERMAL_PLANT_POWER_KW = 2160;
const EJECTOR_MAX_PER_MIN = 20;
const RESEARCH_RATE_PER_LAYER_PER_SEC = 1 / 3; // 20 matrices/min per layer (1:1 with Blue Matrix craft layer)
const MINER_BASE_RATE_PER_MIN = 180; // 6 veins × 30/min (vanilla DSP standard)
const WATER_PUMP_BASE_RATE_PER_MIN = 50; // vanilla DSP
const OIL_EXTRACTOR_DEFAULT_RATE_PER_MIN = 150; // 2.5/s default seep

function cloneStarterWarehouse(): Partial<Record<ItemId, number>> {
  return { ...STARTER_MATERIALS };
}

function makeSlot(itemId: ItemId | null, capacity: number, amount = 0): SlotBuffer {
  return { itemId, amount, capacity };
}

function computeRecipeKey(node: InternalSimNode): string {
  return `${node.buildingId}|${node.recipeId ?? ''}|${node.labMode ?? ''}|${node.veinResource ?? ''}|${node.tunnelRole ?? ''}|${node.stackCount}`;
}

function buildInitialNodeState(
  node: InternalSimNode,
  prev?: NodeSimState,
): NodeSimState {
  const key = computeRecipeKey(node);
  const stack = Math.max(1, node.stackCount);

  if (prev && prev.recipeKey === key) {
    return prev;
  }

  const inputs: Record<string, SlotBuffer> = {};
  const outputs: Record<string, SlotBuffer> = {};

  switch (node.buildingId) {
    case 'miner_mk1':
    case 'water_pump':
    case 'oil_extractor': {
      const fixedItem: ItemId | null =
        node.buildingId === 'water_pump'
          ? 'water'
          : node.buildingId === 'oil_extractor'
            ? 'crude_oil'
            : null;
      outputs['out-0'] = makeSlot(fixedItem, 50);
      break;
    }

    case 'arc_smelter':
    case 'assembler_mk1':
    case 'assembler_mk2':
    case 'oil_refinery':
    case 'chemical_plant': {
      const recipe = node.recipeId ? RECIPES_BY_ID[node.recipeId] : undefined;
      if (recipe) {
        recipe.inputs.forEach((slot, idx) => {
          const cap = Math.max(12, slot.amount * 8 * stack);
          const prevSlot = prev?.inputs[`in-${idx}`];
          const carry =
            prevSlot && prevSlot.itemId === slot.itemId
              ? Math.min(prevSlot.amount, cap)
              : 0;
          inputs[`in-${idx}`] = makeSlot(slot.itemId, cap, carry);
        });
        recipe.outputs.forEach((slot, idx) => {
          const cap = Math.max(12, slot.amount * 8 * stack);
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

    case 'matrix_lab': {
      if (node.labMode === 'research') {
        const cap = 20 * stack;
        const p0 = prev?.inputs['in-0'];
        const p1 = prev?.inputs['in-1'];
        inputs['in-0'] = makeSlot(
          'em_matrix',
          cap,
          p0?.itemId === 'em_matrix' ? Math.min(p0.amount, cap) : 0,
        );
        inputs['in-1'] = makeSlot(
          'energy_matrix',
          cap,
          p1?.itemId === 'energy_matrix' ? Math.min(p1.amount, cap) : 0,
        );
      } else {
        const recipe = node.recipeId
          ? RECIPES_BY_ID[node.recipeId]
          : RECIPES_BY_ID.matrix_blue;
        recipe.inputs.forEach((slot, idx) => {
          const cap = Math.max(12, slot.amount * 8 * stack);
          const prevSlot = prev?.inputs[`in-${idx}`];
          const carry =
            prevSlot && prevSlot.itemId === slot.itemId
              ? Math.min(prevSlot.amount, cap)
              : 0;
          inputs[`in-${idx}`] = makeSlot(slot.itemId, cap, carry);
        });
        recipe.outputs.forEach((slot, idx) => {
          const cap = Math.max(12, slot.amount * 8 * stack);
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

    case 'em_rail_ejector': {
      const prevSail = prev?.inputs['in-0'];
      inputs['in-0'] = makeSlot(
        'solar_sail',
        20,
        prevSail?.itemId === 'solar_sail' ? Math.min(prevSail.amount, 20) : 0,
      );
      break;
    }

    default:
      break;
  }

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
  private activeTechId: TechId | null = 'thermal_power';
  private techProgress: Record<string, TechProgressEntry> = {};
  private solarSails = 0;

  // Live aggregated metrics
  private powerGenKw = 0;
  private powerReqKw = 0;
  private powerSatisfaction = 1;
  private dysonOrbitPowerKw = 0;
  private rayReceivedKw = 0;
  private smoothedBlueRate = 0;
  private smoothedRedRate = 0;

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
    this.pendingTechUnlocks = [];

    if (engineState) {
      this.tickCount = Math.max(0, Math.floor(engineState.tickCount || 0));
      this.simTimeSec = Math.max(0, engineState.simTimeSec || 0);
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
            const completed = Math.max(0, Math.min(total - 1, Math.floor(job.completedCount || 0)));
            const dur = Math.max(
              0.2,
              Number(job.durationSec) || getHandCraftDurationSec(RECIPES_BY_ID[job.recipeId]),
            );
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

      this.activeTechId =
        engineState.activeTechId && TECH_BY_ID[engineState.activeTechId]
          ? engineState.activeTechId
          : null;

      this.techProgress = {};
      if (engineState.techProgress && typeof engineState.techProgress === 'object') {
        for (const [tid, entry] of Object.entries(engineState.techProgress)) {
          if (entry && typeof entry === 'object') {
            this.techProgress[tid] = {
              em_matrix: Math.max(0, Number(entry.em_matrix) || 0),
              energy_matrix: Math.max(0, Number(entry.energy_matrix) || 0),
            };
          }
        }
      }

      this.solarSails =
        typeof engineState.solarSails === 'number' &&
        Number.isFinite(engineState.solarSails)
          ? Math.max(0, engineState.solarSails)
          : 0;
    } else {
      this.tickCount = 0;
      this.simTimeSec = 0;
      this.warehouse = cloneStarterWarehouse();
      this.craftQueue = [];
      this.unlockedTechIds = [...INITIAL_UNLOCKED_TECHS];
      this.activeTechId = 'thermal_power';
      this.techProgress = {};
      this.solarSails = 0;
      if (speedOverride !== undefined) {
        this.speed = this.sanitizeSpeed(speedOverride);
      }
    }

    this.patchGraph(snapshot.activeBoardId, snapshot.nodes, snapshot.edges);

    // Restore serialized per-node buffers if present
    if (engineState?.nodeStates) {
      for (const [nodeId, saved] of Object.entries(engineState.nodeStates)) {
        const state = this.nodeStates.get(nodeId);
        if (!state || !saved) continue;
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
            if (typeof qty === 'number' && qty > 0 && ITEMS_BY_ID[itemId as ItemId]) {
              state.storage[itemId as ItemId] = qty;
            }
          }
        }
      }
    }

    // Offline production is disabled: closing the tab halts production and
    // reopening resumes from the exact saved state without settling elapsed time.
    void nowMs;
    return null;
  }

  patchGraph(
    activeBoardId: string,
    nodes: EngineNodeDescriptor[],
    edges: EngineEdgeDescriptor[],
  ): void {
    this.activeBoardId = activeBoardId;
    this.topLevelNodes.clear();
    this.topLevelEdges.clear();
    this.simNodes.clear();
    this.simEdges.clear();
    this.incomingEdgesByTarget.clear();
    this.outgoingEdgesBySource.clear();

    const blueprintMap = new Map<string, EngineNodeDescriptor>();

    for (const node of nodes) {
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
            stackCount: Math.max(1, inner.data.stackCount || 1),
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
      this.nodeStates.set(id, buildInitialNodeState(node, prev));
    }
    for (const id of this.nodeStates.keys()) {
      if (!activeSimIds.has(id)) {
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
      this.activeTechId = null;
      return;
    }
    if (canResearchTech(techId, this.unlockedTechIds)) {
      this.activeTechId = techId;
    }
  }

  private getStorageTotalSlots(node: InternalSimNode): number {
    return STORAGE_SLOTS_PER_STACK * Math.max(1, node.stackCount);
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
    const limit = ignoreLock
      ? this.getStorageTotalSlots(node)
      : this.getStorageAutoLimitSlots(node);
    return calcSlotHeadroom(state.storage, itemId, limit);
  }

  getBackpackUsedSlots(): number {
    return calcInventoryUsedSlots(this.warehouse);
  }

  getBackpackHeadroom(itemId: ItemId): number {
    return calcSlotHeadroom(this.warehouse, itemId, BACKPACK_SLOT_LIMIT);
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
    const recipe = RECIPES_BY_ID[recipeId];
    if (!recipe || recipe.handCraftable !== true) return false;

    const unlocked = getUnlockedRecipes(this.unlockedTechIds);
    if (!unlocked.has(recipeId)) return false;

    const count = Math.max(1, Math.min(100, Math.floor(rawCount || 1)));

    // Verify all inputs are available in the Backpack
    for (const slot of recipe.inputs) {
      const need = slot.amount * count;
      if ((this.warehouse[slot.itemId] ?? 0) + 0.00001 < need) {
        return false;
      }
    }

    // Verify resulting output will fit in Backpack slots after inputs are deducted
    const simulated: Partial<Record<ItemId, number>> = { ...this.warehouse };
    for (const slot of recipe.inputs) {
      const left = Math.max(0, (simulated[slot.itemId] ?? 0) - slot.amount * count);
      simulated[slot.itemId] = left <= 0.00001 ? 0 : left;
    }
    for (const outSlot of recipe.outputs) {
      const headroom = calcSlotHeadroom(simulated, outSlot.itemId, BACKPACK_SLOT_LIMIT);
      if (headroom + 0.00001 < outSlot.amount * count) {
        return false;
      }
      simulated[outSlot.itemId] =
        (simulated[outSlot.itemId] ?? 0) + outSlot.amount * count;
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
    if (!node || !state || node.buildingId !== 'storage_mk1') return 0;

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
    if (!node || !state || node.buildingId !== 'storage_mk1') return 0;

    const inBackpack = Math.floor(this.warehouse[itemId] ?? 0);
    if (inBackpack <= 0) return 0;

    const headroom = Math.floor(
      this.getStorageHeadroom(node, state, itemId, true),
    );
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
    this.tickCount += 1;
    this.simTimeSec += dtSec;

    const emaAlpha = Math.min(1, dtSec * 3.2);
    const unlockedRecipes = getUnlockedRecipes(this.unlockedTechIds);
    const miningBonus = getMiningBonusMultiplier(this.unlockedTechIds);

    // ---------------------------------------------------------
    // Stage 1: Dyson Swarm natural decay & Power Grid balance
    // ---------------------------------------------------------
    if (this.solarSails > 0) {
      this.solarSails *= Math.exp((-dtSec * Math.LN2) / DYSON_SAIL_HALF_LIFE_SEC);
      if (this.solarSails < 0.0001) this.solarSails = 0;
    }
    this.dysonOrbitPowerKw = this.solarSails * DYSON_SAIL_POWER_KW;

    let totalPowerGenKw = 0;
    let totalPowerReqKw = 0;
    const enabledReceivers: InternalSimNode[] = [];

    for (const node of this.simNodes.values()) {
      const state = this.nodeStates.get(node.id);
      if (!state) continue;
      if (!node.enabled) {
        state.powerKw = 0;
        state.status = 'HALT';
        state.smoothedOutputPerMin = 0;
        continue;
      }

      const def = BUILDINGS_BY_ID[node.buildingId];
      if (!def) continue;

      switch (node.buildingId) {
        case 'landing_pod': {
          state.powerKw = LANDING_POD_POWER_KW;
          state.status = 'RUN';
          totalPowerGenKw += LANDING_POD_POWER_KW;
          break;
        }
        case 'wind_turbine': {
          state.powerKw = def.powerKw;
          state.status = 'RUN';
          totalPowerGenKw += def.powerKw;
          break;
        }
        case 'solar_panel': {
          const gen = def.powerKw * node.stackCount;
          state.powerKw = gen;
          state.status = 'RUN';
          totalPowerGenKw += gen;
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
            const burnPerMin = ITEMS_BY_ID[fuelBuf.itemId].fuelBurnRatePerMin ?? 10;
            const need = (burnPerMin / 60) * dtSec;
            const taken = Math.min(fuelBuf.amount, need);
            fuelBuf.amount -= taken;
            if (fuelBuf.amount <= 0.00001) {
              fuelBuf.amount = 0;
              fuelBuf.itemId = null;
            }
            const frac = need > 0 ? taken / need : 0;
            const gen = THERMAL_PLANT_POWER_KW * frac;
            state.powerKw = gen;
            state.status = 'RUN';
            state.activeItemId = fuelBuf.itemId;
            state.smoothedOutputPerMin +=
              ((taken / dtSec) * 60 - state.smoothedOutputPerMin) * emaAlpha;
            totalPowerGenKw += gen;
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
        default: {
          if (def.powerKw < 0) {
            const req = Math.abs(def.powerKw) * node.stackCount;
            state.powerKw = -req;
            totalPowerReqKw += req;
          } else {
            state.powerKw = 0;
          }
          break;
        }
      }
    }

    // Allocate Dyson Swarm power to enabled Ray Receivers
    let rayReceivedKw = 0;
    if (enabledReceivers.length > 0) {
      const totalMaxDraw = enabledReceivers.length * RAY_RECEIVER_MAX_DRAW_KW;
      const ratio =
        totalMaxDraw > 0 ? Math.min(1, this.dysonOrbitPowerKw / totalMaxDraw) : 0;
      const perReceiverKw = RAY_RECEIVER_MAX_OUT_KW * ratio;
      for (const rec of enabledReceivers) {
        const state = this.nodeStates.get(rec.id);
        if (!state) continue;
        state.powerKw = perReceiverKw;
        state.status = perReceiverKw > 1 ? 'RUN' : 'IDLE';
        rayReceivedKw += perReceiverKw;
      }
      totalPowerGenKw += rayReceivedKw;
    }

    this.rayReceivedKw = rayReceivedKw;
    this.powerGenKw = totalPowerGenKw;
    this.powerReqKw = totalPowerReqKw;
    this.powerSatisfaction =
      totalPowerReqKw <= 0.001
        ? 1
        : Math.min(1, totalPowerGenKw / totalPowerReqKw);

    const eta = this.powerSatisfaction;

    // ---------------------------------------------------------
    // Stage 2: Splitter routing & Manual Craft Queue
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

      if (src.buildingId === 'storage_mk1') {
        const filterItem = src.storageOutFilter ?? null;
        if (filterItem) {
          // Strict explicit output filter: never fall back to any other stored item
          const qty = srcState.storage[filterItem] ?? 0;
          if (qty > 0.00001) {
            itemId = filterItem;
            available = qty;
          }
        } else {
          // Unfiltered fallback: pick first stored item accepted by target
          for (const [storedId, qty] of Object.entries(srcState.storage)) {
            if (typeof qty === 'number' && qty > 0.00001) {
              const candidate = storedId as ItemId;
              if (this.canTargetAcceptItem(tgt, tgtState, tgtHandle, candidate)) {
                itemId = candidate;
                available = qty;
                break;
              }
            }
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
        // Deduct from source
        if (src.buildingId === 'storage_mk1') {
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

        // Deposit into target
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
    // Stage 4: Extraction, Crafting, Research & Rail Ejection
    // ---------------------------------------------------------
    let blueProducedTick = 0;
    let redProducedTick = 0;

    for (const node of this.simNodes.values()) {
      if (!node.enabled) continue;
      const state = this.nodeStates.get(node.id);
      if (!state) continue;

      switch (node.buildingId) {
        case 'ore_vein': {
          state.status = 'RUN';
          state.activeItemId = node.veinResource ?? 'iron_ore';
          break;
        }

        case 'miner_mk1':
        case 'water_pump':
        case 'oil_extractor': {
          this.stepExtractor(node, state, dtSec, eta, miningBonus, emaAlpha);
          break;
        }

        case 'arc_smelter':
        case 'assembler_mk1':
        case 'assembler_mk2':
        case 'oil_refinery':
        case 'chemical_plant': {
          this.stepProcessor(node, state, dtSec, eta, unlockedRecipes, emaAlpha);
          break;
        }

        case 'matrix_lab': {
          if (node.labMode === 'research') {
            this.stepResearchLab(node, state, dtSec, eta, emaAlpha);
          } else {
            const produced = this.stepProcessor(
              node,
              state,
              dtSec,
              eta,
              unlockedRecipes,
              emaAlpha,
            );
            if (produced.em_matrix) blueProducedTick += produced.em_matrix;
            if (produced.energy_matrix) redProducedTick += produced.energy_matrix;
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
            state.activeItemId = 'solar_sail';
            state.status = eta < 0.99 ? 'LOW_PWR' : 'FIRING';
            state.smoothedOutputPerMin +=
              ((fired / dtSec) * 60 - state.smoothedOutputPerMin) * emaAlpha;
          }
          break;
        }

        case 'storage_mk1': {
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
    this.smoothedBlueRate += (instBlueRate - this.smoothedBlueRate) * emaAlpha;
    this.smoothedRedRate += (instRedRate - this.smoothedRedRate) * emaAlpha;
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
        if (rem > 0.00001 && canTo1) {
          moved += moveTo(out1, rem);
        }
      } else if (mode === 'bottom_priority') {
        if (canTo1 && (hasOut1Edge || !hasOut0Edge)) {
          moved += moveTo(out1, inBuf.amount);
        }
        const rem = inBuf.amount - moved;
        if (rem > 0.00001 && canTo0) {
          moved += moveTo(out0, rem);
        }
      } else {
        // 'even': balanced split across connected outputs, overflowing if one side is full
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

  /**
   * Vanilla DSP T-merge semantics: straight main belt (`in-0`) takes priority
   * into `out-0`, while side-merged branches (`in-1`, `in-2`) fill remaining headroom.
   */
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
  ): void {
    const incoming = this.incomingEdgesByTarget.get(node.id) ?? [];
    const veinEdge = incoming.find((e) => {
      const src = this.simNodes.get(e.source);
      if (!src || src.buildingId !== 'ore_vein') return false;
      const res = src.veinResource;
      if (!res) return false;
      if (node.buildingId === 'miner_mk1') return SOLID_ORE_IDS.includes(res);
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
    outSlot.itemId = resource;
    state.activeItemId = resource;

    const baseRatePerMin =
      node.buildingId === 'miner_mk1'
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

  private stepProcessor(
    node: InternalSimNode,
    state: NodeSimState,
    dtSec: number,
    eta: number,
    unlockedRecipes: Set<string>,
    emaAlpha: number,
  ): Partial<Record<ItemId, number>> {
    const def = BUILDINGS_BY_ID[node.buildingId];
    const recipe = node.recipeId ? RECIPES_BY_ID[node.recipeId] : undefined;
    if (!def || !recipe || !unlockedRecipes.has(recipe.id)) {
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
      inSlot.amount = Math.max(0, inSlot.amount - cycles * inSpec.amount);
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
      totalOutCount += delta;
    }

    const instPerMin = (totalOutCount / dtSec) * 60;
    state.smoothedOutputPerMin += (instPerMin - state.smoothedOutputPerMin) * emaAlpha;
    state.status = eta < 0.99 ? 'LOW_PWR' : 'RUN';
    return producedMap;
  }

  private stepResearchLab(
    node: InternalSimNode,
    state: NodeSimState,
    dtSec: number,
    eta: number,
    emaAlpha: number,
  ): void {
    const techId = this.activeTechId;
    if (!techId || !canResearchTech(techId, this.unlockedTechIds)) {
      state.status = 'IDLE';
      state.smoothedOutputPerMin += (0 - state.smoothedOutputPerMin) * emaAlpha;
      return;
    }

    const tech = TECH_BY_ID[techId];
    const progress =
      this.techProgress[techId] ??
      (this.techProgress[techId] = { em_matrix: 0, energy_matrix: 0 });

    const remBlue = Math.max(0, tech.cost.em_matrix - progress.em_matrix);
    const remRed = Math.max(0, tech.cost.energy_matrix - progress.energy_matrix);

    const maxRate = RESEARCH_RATE_PER_LAYER_PER_SEC * node.stackCount * eta * dtSec;
    const blueSlot = state.inputs['in-0'];
    const redSlot = state.inputs['in-1'];

    let consumed = 0;
    if (remBlue > 0) {
      let take = 0;
      if (blueSlot && blueSlot.amount > 0.00001) {
        take = Math.min(remBlue, blueSlot.amount, maxRate);
        blueSlot.amount -= take;
        if (blueSlot.amount <= 0.00001) blueSlot.amount = 0;
      } else {
        take = this.pullMatrixFromStorages(node.boardId, 'em_matrix', Math.min(remBlue, maxRate));
      }
      if (take > 0) {
        progress.em_matrix += take;
        consumed += take;
      }
    }

    if (remRed > 0) {
      let take = 0;
      if (redSlot && redSlot.amount > 0.00001) {
        take = Math.min(remRed, redSlot.amount, maxRate);
        redSlot.amount -= take;
        if (redSlot.amount <= 0.00001) redSlot.amount = 0;
      } else {
        take = this.pullMatrixFromStorages(node.boardId, 'energy_matrix', Math.min(remRed, maxRate));
      }
      if (take > 0) {
        progress.energy_matrix += take;
        consumed += take;
      }
    }

    const instPerMin = (consumed / dtSec) * 60;
    state.smoothedOutputPerMin += (instPerMin - state.smoothedOutputPerMin) * emaAlpha;

    if (consumed > 0) {
      state.status = eta < 0.99 ? 'LOW_PWR' : 'RUN';
    } else {
      state.status = 'STARVED';
    }

    if (
      progress.em_matrix >= tech.cost.em_matrix - 1e-4 &&
      progress.energy_matrix >= tech.cost.energy_matrix - 1e-4
    ) {
      progress.em_matrix = tech.cost.em_matrix;
      progress.energy_matrix = tech.cost.energy_matrix;
      if (!this.unlockedTechIds.includes(techId)) {
        this.unlockedTechIds.push(techId);
        this.pendingTechUnlocks.push({ techId, techName: tech.name });
      }
      this.activeTechId = null;
    }
  }

  private pullMatrixFromStorages(
    boardId: string,
    itemId: 'em_matrix' | 'energy_matrix',
    maxTake: number,
  ): number {
    let remaining = maxTake;
    let totalTaken = 0;
    for (const candidate of this.simNodes.values()) {
      if (remaining <= 0.00001) break;
      if (candidate.boardId !== boardId || candidate.buildingId !== 'storage_mk1' || !candidate.enabled) {
        continue;
      }
      const st = this.nodeStates.get(candidate.id);
      const avail = st?.storage[itemId] ?? 0;
      if (st && avail > 0.00001) {
        const take = Math.min(avail, remaining);
        const left = avail - take;
        if (left <= 0.00001) {
          delete st.storage[itemId];
        } else {
          st.storage[itemId] = left;
        }
        remaining -= take;
        totalTaken += take;
      }
    }
    if (remaining > 0.00001) {
      const inWarehouse = this.warehouse[itemId] ?? 0;
      if (inWarehouse > 0.00001) {
        const take = Math.min(inWarehouse, remaining);
        const left = inWarehouse - take;
        this.warehouse[itemId] = left <= 0.00001 ? 0 : left;
        remaining -= take;
        totalTaken += take;
      }
    }
    return totalTaken;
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
      case 'storage_mk1': {
        return this.getStorageHeadroom(tgt, tgtState, itemId, false) > 0.001;
      }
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
      case 'em_rail_ejector': {
        if (itemId !== 'solar_sail') return false;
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
      case 'storage_mk1': {
        return this.getStorageHeadroom(tgt, tgtState, itemId, false);
      }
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
      case 'em_rail_ejector': {
        if (itemId !== 'solar_sail') return 0;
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
    if (tgt.buildingId === 'storage_mk1') {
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
    if (node.buildingId === 'storage_mk1') {
      const totalSlots = this.getStorageTotalSlots(node);
      const usedSlots = calcInventoryUsedSlots(state.storage);
      return Math.min(1, usedSlots / Math.max(1, totalSlots));
    }
    if (node.buildingId === 'ore_vein') return 1;
    if (node.buildingId === 'landing_pod' || node.buildingId === 'wind_turbine' || node.buildingId === 'solar_panel') {
      return node.enabled ? 1 : 0;
    }
    if (node.buildingId === 'ray_receiver') {
      return Math.min(1, Math.max(0, state.powerKw / RAY_RECEIVER_MAX_OUT_KW));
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

      if (node.buildingId === 'blueprint_module' && node.blueprint) {
        // Aggregate virtual internal nodes back onto the composite blueprint node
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

        const outputBuffers: PortBufferSnapshot[] = node.blueprint.outputPorts.map((p) => {
          const st = this.nodeStates.get(`${node.id}::${p.internalNodeId}`);
          const slot = st?.outputs[p.internalHandleId];
          if (st) aggThroughput += st.smoothedOutputPerMin;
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
          loadRatio: node.enabled ? this.powerSatisfaction : 0,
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
      const storageSummary =
        node.buildingId === 'storage_mk1'
          ? (Object.entries(state.storage)
              .filter(([, amt]) => typeof amt === 'number' && amt > 0.05)
              .map(([itemId, amount]) => ({
                itemId: itemId as ItemId,
                amount: Number((amount ?? 0).toFixed(1)),
              })) as Array<{ itemId: ItemId; amount: number }>)
          : undefined;

      const storageUsedSlots =
        node.buildingId === 'storage_mk1'
          ? calcInventoryUsedSlots(state.storage)
          : undefined;
      const storageSlotLimit =
        node.buildingId === 'storage_mk1'
          ? this.getStorageTotalSlots(simNode)
          : undefined;
      const storageAutoLimitSlots =
        node.buildingId === 'storage_mk1'
          ? this.getStorageAutoLimitSlots(simNode)
          : undefined;

      nodeMetrics[node.id] = {
        nodeId: node.id,
        status: this.speed === 0 && node.enabled ? 'IDLE' : state.status,
        bufferRatio: Number(bufferRatio.toFixed(3)),
        loadRatio: node.enabled ? this.powerSatisfaction : 0,
        throughputPerMin: Number(state.smoothedOutputPerMin.toFixed(1)),
        powerKw: Number(state.powerKw.toFixed(1)),
        activeItemId: state.activeItemId,
        inputBuffers: this.toPortBufferList(state.inputs),
        outputBuffers: this.toPortBufferList(state.outputs),
        storageSummary,
        storageUsedSlots,
        storageSlotLimit,
        storageAutoLimitSlots,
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
      };
    }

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
        dysonSolarSails: Math.floor(this.solarSails),
        dysonOrbitPowerKw: Number(this.dysonOrbitPowerKw.toFixed(1)),
        rayReceivedKw: Number(this.rayReceivedKw.toFixed(1)),
        blueRatePerMin: Number(this.smoothedBlueRate.toFixed(1)),
        redRatePerMin: Number(this.smoothedRedRate.toFixed(1)),
        materials: roundedMaterials,
        warehouse: backpackTotals,
        backpackUsedSlots,
        backpackSlotLimit: BACKPACK_SLOT_LIMIT,
        craftQueue: craftQueueCopy,
        unlockedTechIds: [...this.unlockedTechIds],
        activeTechId: this.activeTechId,
        techProgress: progressCopy,
        waveformSample: Number(waveformSample.toFixed(3)),
        waveformGenRatio: Number(waveformGenRatio.toFixed(3)),
      },
    };
  }

  exportStateSnapshot(nowMs: number = Date.now()): EngineStateSnapshot {
    const serializedNodes: Record<string, SerializedNodeState> = {};
    for (const [id, st] of this.nodeStates.entries()) {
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
      if (
        Object.keys(inputs).length > 0 ||
        Object.keys(outputs).length > 0 ||
        Object.keys(storage).length > 0
      ) {
        serializedNodes[id] = {
          inputs,
          outputs,
          ...(Object.keys(storage).length > 0 ? { storage } : {}),
        };
      }
    }

    const progressCopy: Record<string, TechProgressEntry> = {};
    for (const [k, v] of Object.entries(this.techProgress)) {
      progressCopy[k] = {
        em_matrix: Number(v.em_matrix.toFixed(3)),
        energy_matrix: Number(v.energy_matrix.toFixed(3)),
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
      techProgress: progressCopy,
      solarSails: Number(this.solarSails.toFixed(3)),
      nodeStates: serializedNodes,
    };
  }

  private sanitizeSpeed(speed: number): number {
    if (!Number.isFinite(speed) || speed < 0) return 0;
    return Math.min(16, speed);
  }
}
