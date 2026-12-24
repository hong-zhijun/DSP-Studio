import {
  addEdge,
  applyEdgeChanges,
  applyNodeChanges,
  type Connection,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
  type Viewport,
} from '@xyflow/react';
import { create } from 'zustand';
import {
  COMPACT_BELT_NODE_SIZE,
  DEFAULT_TUNNEL_SPAN,
  MIN_TUNNEL_SPAN,
  SPRAY_COATER_LENGTH,
  canPlaceSingleNodeAt,
  computeConvertedTunnelPlacement,
  findNearestFreeNodePosition,
  getNodeSpatialIndex,
  getRotationUnitVector,
  snapPointToBeltLane,
  snapPointToCanvasGrid,
  snapToCanvasGrid,
  validateNodesPlacement,
} from '@/canvas/layoutCollision';
import {
  joinBeltPathWaypoints,
  migrateLegacyCoatersInBlueprint,
  migrateLegacySprayCoaters,
  type SprayCoaterBeltSlot,
} from '@/canvas/sprayCoater';
import {
  computeBeltBuildCost,
  type BeltTier,
} from '@/data/belts';
import {
  BUILDINGS_BY_ID,
  getBuildingPlacementCost,
  isStorageBoxBuilding,
  type BuildingId,
  type MaterialCost,
} from '@/data/buildings';
import type { ItemId } from '@/data/items';
import {
  getNodePorts,
  isVeinCouplingBuildingPair,
  validateConnection,
} from '@/data/ports';
import { getDefaultRecipeForBuilding } from '@/data/recipes';
import {
  computeSorterBuildCost,
  countEdgeSorters,
  type SorterTier,
} from '@/data/sorters';
import {
  ICE_GIANT_BOARD_ID,
  STARTER_BOARD_ID,
  createExpansionPlanetGraph,
  createStarterPlanetWorkspace,
  ensureUnlockedPlanetBoards,
  getStarSystemForBoard,
  isFixedTerrainBuilding,
  normalizeTerrainBoardGraph,
} from '@/data/starterPlanet';
import type { TechId } from '@/data/techTree';
import type {
  EngineEdgeDescriptor,
  EngineGraphSnapshot,
  EngineNodeDescriptor,
  EngineStateSnapshot,
  GlobalTelemetryMetrics,
} from '@/engine/protocol';
import type {
  BoardGraphState,
  WorkspaceSavePayload,
} from '@/services/persistence';
import type {
  BeltWaypoint,
  BlueprintInternalEdge,
  BlueprintInternalNode,
  BlueprintModuleSpec,
  BlueprintPortMapping,
  CanvasBoard,
  EngineeringEdgeData,
  FactoryNodeData,
  NodeRotation,
  SaveSummary,
  StarSystemId,
} from '@/types';

let idCounter = 100;
function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter}`;
}

export function canAffordMaterialCost(
  pool: Partial<Record<ItemId, number>>,
  cost: MaterialCost,
  multiplier = 1,
): { ok: boolean; missing: Partial<Record<ItemId, number>> } {
  const missing: Partial<Record<ItemId, number>> = {};
  let ok = true;
  for (const [rawKey, rawVal] of Object.entries(cost)) {
    const key = rawKey as ItemId;
    const need = (rawVal ?? 0) * multiplier;
    if (need > 0 && Math.floor(pool[key] ?? 0) < need) {
      ok = false;
      missing[key] = need - Math.floor(pool[key] ?? 0);
    }
  }
  return { ok, missing };
}

export function negateMaterialCost(
  cost: MaterialCost,
  multiplier = 1,
): Partial<Record<ItemId, number>> {
  const deltas: Partial<Record<ItemId, number>> = {};
  for (const [rawKey, rawVal] of Object.entries(cost)) {
    const amt = (rawVal ?? 0) * multiplier;
    if (amt > 0) deltas[rawKey as ItemId] = -amt;
  }
  return deltas;
}

export function scaleMaterialCost(
  cost: MaterialCost,
  multiplier = 1,
): Partial<Record<ItemId, number>> {
  const deltas: Partial<Record<ItemId, number>> = {};
  for (const [rawKey, rawVal] of Object.entries(cost)) {
    const amt = (rawVal ?? 0) * multiplier;
    if (amt > 0) deltas[rawKey as ItemId] = amt;
  }
  return deltas;
}

export function mergeMaterialCosts(
  ...costs: Array<MaterialCost | undefined>
): MaterialCost {
  const out: MaterialCost = {};
  for (const cost of costs) {
    if (!cost) continue;
    for (const [rawKey, rawVal] of Object.entries(cost)) {
      if (typeof rawVal === 'number' && rawVal > 0) {
        const key = rawKey as ItemId;
        out[key] = (out[key] ?? 0) + rawVal;
      }
    }
  }
  return out;
}

export function computeNodeTotalBuildCost(data: FactoryNodeData): MaterialCost {
  if (data.buildingId === 'blueprint_module' && data.blueprint) {
    return data.blueprint.buildCost;
  }
  // Paired underground tunnels bill full pair housing cost on the entry node only
  if (data.buildingId === 'underground_tunnel' && data.tunnelRole === 'exit') {
    return {};
  }
  const def = BUILDINGS_BY_ID[data.buildingId];
  if (!def) return {};
  return getBuildingPlacementCost(
    data.buildingId,
    Math.max(1, data.stackCount || 1),
  );
}

export function computeGraphTotalBuildCost(
  graph: Pick<BoardGraphState, 'nodes' | 'edges'>,
): MaterialCost {
  return mergeMaterialCosts(
    ...graph.nodes
      .filter((n) => BUILDINGS_BY_ID[n.data.buildingId]?.destructible !== false)
      .map((n) => computeNodeTotalBuildCost(n.data)),
    ...graph.edges.map((e) =>
      mergeMaterialCosts(e.data?.paidCost, e.data?.sorterPaidCost),
    ),
  );
}

function splitEdgeSorterPaidCost(
  totalSorterPaid: MaterialCost | undefined,
  sorterTier: SorterTier | undefined,
  srcNeedsSorter: boolean,
  tgtNeedsSorter: boolean,
): { srcSorterPaid: MaterialCost; tgtSorterPaid: MaterialCost } {
  if (!totalSorterPaid || Object.keys(totalSorterPaid).length === 0) {
    return { srcSorterPaid: {}, tgtSorterPaid: {} };
  }
  if (srcNeedsSorter && !tgtNeedsSorter) {
    return { srcSorterPaid: { ...totalSorterPaid }, tgtSorterPaid: {} };
  }
  if (!srcNeedsSorter && tgtNeedsSorter) {
    return { srcSorterPaid: {}, tgtSorterPaid: { ...totalSorterPaid } };
  }
  if (!srcNeedsSorter && !tgtNeedsSorter) {
    return { srcSorterPaid: {}, tgtSorterPaid: {} };
  }
  const srcSorterPaid: MaterialCost = {};
  const tgtSorterPaid: MaterialCost = {};
  const idealSrc = computeSorterBuildCost(sorterTier ?? 1, 1);
  for (const [k, rawTot] of Object.entries(totalSorterPaid)) {
    const tot = typeof rawTot === 'number' ? rawTot : 0;
    if (tot <= 0) continue;
    const key = k as ItemId;
    const takeSrc = Math.min(tot, idealSrc[key] ?? Math.floor(tot / 2));
    const takeTgt = tot - takeSrc;
    if (takeSrc > 0) srcSorterPaid[key] = takeSrc;
    if (takeTgt > 0) tgtSorterPaid[key] = takeTgt;
  }
  return { srcSorterPaid, tgtSorterPaid };
}

/** Whether two belts meeting at a removed inline node can become one belt (same belt & sorter tier). */
function canMergePassThroughEdges(
  up: Edge<EngineeringEdgeData>,
  down: Edge<EngineeringEdgeData>,
): boolean {
  return (
    (up.data?.beltTier ?? 1) === (down.data?.beltTier ?? 1) &&
    !up.data?.isUnderground &&
    !down.data?.isUnderground &&
    ((up.data?.sorterCount ?? 0) === 0 ||
      (down.data?.sorterCount ?? 0) === 0 ||
      (up.data?.sorterTier ?? up.data?.beltTier ?? 1) ===
        (down.data?.sorterTier ?? down.data?.beltTier ?? 1))
  );
}

/** Joins the belts on both sides of a removed inline node, conserving billed length and paid materials. */
function mergePassThroughEdges(
  up: Edge<EngineeringEdgeData>,
  down: Edge<EngineeringEdgeData>,
): Edge<EngineeringEdgeData> {
  const mergedSorterTier =
    (up.data?.sorterCount ?? 0) > 0
      ? up.data?.sorterTier
      : (down.data?.sorterCount ?? 0) > 0
        ? down.data?.sorterTier
        : (up.data?.sorterTier ?? down.data?.sorterTier);
  const mergedSorterPaid = mergeMaterialCosts(
    up.data?.sorterPaidCost,
    down.data?.sorterPaidCost,
  );
  return {
    id: nextId('edge'),
    source: up.source,
    sourceHandle: up.sourceHandle ?? 'out-0',
    target: down.target,
    targetHandle: down.targetHandle ?? 'in-0',
    type: 'engineering',
    data: {
      beltTier: up.data?.beltTier ?? 1,
      ...(mergedSorterTier !== undefined
        ? { sorterTier: mergedSorterTier }
        : {}),
      ...(up.data?.sorterCount !== undefined ||
      down.data?.sorterCount !== undefined
        ? {
            sorterCount:
              (up.data?.sorterCount ?? 0) + (down.data?.sorterCount ?? 0),
          }
        : {}),
      ...(Object.keys(mergedSorterPaid).length > 0 ||
      up.data?.sorterPaidCost !== undefined ||
      down.data?.sorterPaidCost !== undefined
        ? { sorterPaidCost: mergedSorterPaid }
        : {}),
      itemId: up.data?.itemId ?? down.data?.itemId,
      isVeinCoupling: false,
      billedSegments:
        (up.data?.billedSegments ?? 0) + (down.data?.billedSegments ?? 0),
      paidCost: mergeMaterialCosts(up.data?.paidCost, down.data?.paidCost),
    },
  };
}

/** Splits one surface belt in two around a new inline node, conserving billed length and paid materials. */
function splitEdgeAtInlineNode(params: {
  edge: Edge<EngineeringEdgeData>;
  nodes: readonly Node<FactoryNodeData>[];
  inlineNodeId: string;
  splitRatio: number;
  fallbackItemId?: ItemId;
  upWaypoints?: BeltWaypoint[];
  downWaypoints?: BeltWaypoint[];
}): [Edge<EngineeringEdgeData>, Edge<EngineeringEdgeData>] {
  const { edge: targetEdge, nodes, inlineNodeId } = params;
  const tier = targetEdge.data?.beltTier ?? 1;
  const totalSeg = Math.max(0, targetEdge.data?.billedSegments ?? 1);
  const ratio = Math.max(0.1, Math.min(0.9, params.splitRatio));
  const upSeg = Math.max(0, Math.round(totalSeg * ratio));
  const downSeg = Math.max(0, totalSeg - upSeg);

  const totalPaid = targetEdge.data?.paidCost ?? {};
  const upPaid: MaterialCost = {};
  const downPaid: MaterialCost = {};
  const idealUp = upSeg > 0 ? computeBeltBuildCost(tier, upSeg) : {};
  for (const [k, rawTot] of Object.entries(totalPaid)) {
    const tot = typeof rawTot === 'number' ? rawTot : 0;
    if (tot <= 0) continue;
    const key = k as ItemId;
    const takeUp = Math.min(tot, idealUp[key] ?? 0);
    const takeDown = tot - takeUp;
    if (takeUp > 0) upPaid[key] = takeUp;
    if (takeDown > 0) downPaid[key] = takeDown;
  }

  const mainSrcNode = nodes.find((n) => n.id === targetEdge.source);
  const mainTgtNode = nodes.find((n) => n.id === targetEdge.target);
  const mainEndpoints = countEdgeSorters({
    sourceBuildingId: mainSrcNode?.data.buildingId,
    targetBuildingId: mainTgtNode?.data.buildingId,
    sourceHandle: targetEdge.sourceHandle,
    targetHandle: targetEdge.targetHandle,
    sourceBlueprint: mainSrcNode?.data.blueprint,
    targetBlueprint: mainTgtNode?.data.blueprint,
  });
  const mainSorterTier = targetEdge.data?.sorterTier;
  const { srcSorterPaid: upSorterPaid, tgtSorterPaid: downSorterPaid } =
    splitEdgeSorterPaidCost(
      targetEdge.data?.sorterPaidCost,
      mainSorterTier ?? tier,
      mainEndpoints.srcNeedsSorter,
      mainEndpoints.tgtNeedsSorter,
    );

  const edgeUp: Edge<EngineeringEdgeData> = {
    id: nextId('edge'),
    source: targetEdge.source,
    sourceHandle: targetEdge.sourceHandle ?? 'out-0',
    target: inlineNodeId,
    targetHandle: 'in-0',
    type: 'engineering',
    data: {
      beltTier: tier,
      ...(mainSorterTier !== undefined ? { sorterTier: mainSorterTier } : {}),
      sorterCount: mainEndpoints.srcNeedsSorter ? 1 : 0,
      ...(Object.keys(upSorterPaid).length > 0
        ? { sorterPaidCost: upSorterPaid }
        : targetEdge.data?.sorterPaidCost !== undefined
          ? { sorterPaidCost: {} }
          : {}),
      itemId: targetEdge.data?.itemId,
      isVeinCoupling: false,
      billedSegments: upSeg,
      paidCost: upPaid,
      ...(params.upWaypoints?.length ? { waypoints: params.upWaypoints } : {}),
    },
  };

  const edgeDown: Edge<EngineeringEdgeData> = {
    id: nextId('edge'),
    source: inlineNodeId,
    sourceHandle: 'out-0',
    target: targetEdge.target,
    targetHandle: targetEdge.targetHandle ?? 'in-0',
    type: 'engineering',
    data: {
      beltTier: tier,
      ...(mainSorterTier !== undefined ? { sorterTier: mainSorterTier } : {}),
      sorterCount: mainEndpoints.tgtNeedsSorter ? 1 : 0,
      ...(Object.keys(downSorterPaid).length > 0
        ? { sorterPaidCost: downSorterPaid }
        : targetEdge.data?.sorterPaidCost !== undefined
          ? { sorterPaidCost: {} }
          : {}),
      itemId: targetEdge.data?.itemId ?? params.fallbackItemId,
      isVeinCoupling: false,
      billedSegments: downSeg,
      paidCost: downPaid,
      ...(params.downWaypoints?.length ? { waypoints: params.downWaypoints } : {}),
    },
  };
  return [edgeUp, edgeDown];
}

/**
 * Removing a spray coater leaves its belt running: for each coater about to be deleted, rejoin the cargo
 * belts on either side. Belts that cannot be joined stay as they are and are deleted with the node.
 */
function rejoinBeltsAroundCoaters(
  graph: BoardGraphState,
  idsToDelete: ReadonlySet<string>,
): Edge<EngineeringEdgeData>[] {
  let edges = graph.edges;
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  for (const id of idsToDelete) {
    if (nodeById.get(id)?.data.buildingId !== 'spray_coater') continue;
    const up = edges.find((e) => e.target === id && (e.targetHandle ?? 'in-0') === 'in-0');
    const down = edges.find((e) => e.source === id);
    if (!up || !down || up.source === down.target || !canMergePassThroughEdges(up, down)) {
      continue;
    }
    const waypoints = joinBeltPathWaypoints(nodeById, up, down);
    const merged = mergePassThroughEdges(up, down);
    edges = [
      ...edges.filter((e) => e.id !== up.id && e.id !== down.id),
      waypoints.length > 0
        ? { ...merged, data: { ...merged.data!, waypoints } }
        : merged,
    ];
  }
  return edges;
}

export function computeSaveSummary(
  boards: CanvasBoard[],
  graphs: Record<string, BoardGraphState>,
  global: GlobalTelemetryMetrics,
): SaveSummary {
  let nodeCount = 0;
  for (const g of Object.values(graphs)) {
    nodeCount += g.nodes.length;
  }
  const boardPowerEntries = Object.values(global.boardsPower ?? {});
  const totalPowerGenKw =
    boardPowerEntries.length > 0
      ? boardPowerEntries.reduce((sum, bp) => sum + (bp?.powerGenKw ?? 0), 0)
      : global.powerGenKw;
  const totalPowerReqKw =
    boardPowerEntries.length > 0
      ? boardPowerEntries.reduce((sum, bp) => sum + (bp?.powerReqKw ?? 0), 0)
      : global.powerReqKw;
  const dysonSystems = global.dysonBySystem
    ? Object.values(global.dysonBySystem)
    : [];
  const totalSolarSails =
    dysonSystems.length > 0
      ? dysonSystems.reduce((sum, s) => sum + (s?.solarSails ?? 0), 0)
      : global.dysonSolarSails;
  const totalDysonPowerKw =
    dysonSystems.length > 0
      ? dysonSystems.reduce((sum, s) => sum + (s?.orbitPowerKw ?? 0), 0)
      : global.dysonOrbitPowerKw;
  const totalStructurePoints =
    dysonSystems.length > 0
      ? dysonSystems.reduce((sum, s) => sum + (s?.structurePoints ?? 0), 0)
      : (global.dysonStructurePoints ?? 0);
  const totalCellSails =
    dysonSystems.length > 0
      ? dysonSystems.reduce((sum, s) => sum + (s?.cellSails ?? 0), 0)
      : (global.dysonCellSails ?? 0);
  const homeBoard =
    boards.find((b) => b.id === STARTER_BOARD_ID || b.planetSlot === 1) ??
    boards[0];
  const homePlanetName = homeBoard?.name?.trim() || undefined;
  return {
    ...(homePlanetName ? { homePlanetName } : {}),
    powerGenMW: Number((totalPowerGenKw / 1000).toFixed(2)),
    powerReqMW: Number((totalPowerReqKw / 1000).toFixed(2)),
    solarSails: Math.floor(totalSolarSails),
    dysonPowerMW: Number((totalDysonPowerKw / 1000).toFixed(2)),
    dysonStructurePoints: Math.floor(totalStructurePoints),
    dysonCellSails: Math.floor(totalCellSails),
    blueRate: Number(global.blueRatePerMin.toFixed(1)),
    redRate: Number(global.redRatePerMin.toFixed(1)),
    yellowRate: Number((global.yellowRatePerMin ?? 0).toFixed(1)),
    purpleRate: Number((global.purpleRatePerMin ?? 0).toFixed(1)),
    greenRate: Number((global.greenRatePerMin ?? 0).toFixed(1)),
    whiteRate: Number((global.whiteRatePerMin ?? 0).toFixed(1)),
    totalUniverseMatrixUploaded: Math.floor(global.totalUniverseMatrixUploaded ?? 0),
    techUnlocked: global.unlockedTechIds.length,
    nodeCount,
    boardCount: boards.length,
  };
}

const MAX_HISTORY_STEPS = 30;

export interface LayoutNodeSnapshot {
  id: string;
  position: { x: number; y: number };
  rotation?: NodeRotation;
}

export interface GraphHistorySnapshot {
  nodes: LayoutNodeSnapshot[];
}

export interface BoardHistoryStack {
  past: GraphHistorySnapshot[];
  future: GraphHistorySnapshot[];
}

function extractLayoutSnapshot(
  graph: Pick<BoardGraphState, 'nodes'>,
): GraphHistorySnapshot {
  return {
    nodes: graph.nodes.map((n) => ({
      id: n.id,
      position: { x: n.position.x, y: n.position.y },
      rotation: n.data.rotation,
    })),
  };
}

function cloneLayoutSnapshot(
  snapshot: GraphHistorySnapshot,
): GraphHistorySnapshot {
  return {
    nodes: snapshot.nodes.map((n) => ({
      id: n.id,
      position: { x: n.position.x, y: n.position.y },
      rotation: n.rotation,
    })),
  };
}

function withPushedLayoutSnapshot(
  historyByBoard: Record<string, BoardHistoryStack>,
  boardId: string,
  snapshot: GraphHistorySnapshot,
): Record<string, BoardHistoryStack> {
  const existing = historyByBoard[boardId] ?? { past: [], future: [] };
  const nextPast = [...existing.past, cloneLayoutSnapshot(snapshot)];
  if (nextPast.length > MAX_HISTORY_STEPS) {
    nextPast.splice(0, nextPast.length - MAX_HISTORY_STEPS);
  }
  return {
    ...historyByBoard,
    [boardId]: {
      past: nextPast,
      future: [],
    },
  };
}

function doesLayoutSnapshotMutateNodes(
  nodes: readonly Node<FactoryNodeData>[],
  snapshot: GraphHistorySnapshot,
): boolean {
  const lookup = new Map<string, LayoutNodeSnapshot>();
  for (const entry of snapshot.nodes) {
    lookup.set(entry.id, entry);
  }
  for (const n of nodes) {
    const entry = lookup.get(n.id);
    if (!entry) continue;
    const fixed = isFixedTerrainBuilding(n.data.buildingId);
    const posChanged =
      !fixed &&
      (n.position.x !== entry.position.x || n.position.y !== entry.position.y);
    const rotChanged = n.data.rotation !== entry.rotation;
    if (posChanged || rotChanged) {
      return true;
    }
  }
  return false;
}

function applyLayoutSnapshotToNodes(
  nodes: Node<FactoryNodeData>[],
  snapshot: GraphHistorySnapshot,
): Node<FactoryNodeData>[] {
  const lookup = new Map<string, LayoutNodeSnapshot>();
  for (const entry of snapshot.nodes) {
    lookup.set(entry.id, entry);
  }
  return nodes.map((n) => {
    const entry = lookup.get(n.id);
    if (!entry) return n;
    const fixed = isFixedTerrainBuilding(n.data.buildingId);
    const nextPosition = fixed
      ? n.position
      : { x: entry.position.x, y: entry.position.y };
    const nextData =
      n.data.rotation === entry.rotation
        ? n.data
        : { ...n.data, rotation: entry.rotation };
    return {
      ...n,
      position: nextPosition,
      data: nextData,
      ...(fixed ? { draggable: false } : {}),
    };
  });
}

export interface ConnectAttemptResult {
  ok: boolean;
  reason?: string;
}

export interface ConnectBeltOptions {
  beltTier?: BeltTier;
  sorterTier?: SorterTier;
  sorterCount?: number;
  sorterPaidCost?: MaterialCost;
  billedSegments?: number;
  paidCost?: MaterialCost;
  isVeinCoupling?: boolean;
  isUnderground?: boolean;
  waypoints?: BeltWaypoint[];
}

export interface MergeOntoEdgeParams {
  sourceNodeId: string;
  sourceHandle: string;
  targetEdgeId: string;
  dropPoint: { x: number; y: number };
  splitRatio: number;
  junctionRotation: NodeRotation;
  sideHandleId: 'in-1' | 'in-2';
  sideBeltTier: BeltTier;
  sideBilledSegments: number;
  sidePaidCost: MaterialCost;
  sideSorterTier?: SorterTier;
  sideSorterCount?: number;
  sideSorterPaidCost?: MaterialCost;
  sideItemId?: ItemId;
}

export interface GraphState {
  boards: CanvasBoard[];
  activeBoardId: string;
  graphs: Record<string, BoardGraphState>;
  savedBlueprints: BlueprintModuleSpec[];
  historyByBoard: Record<string, BoardHistoryStack>;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  createdAt: number;
  lastSavedAt: number | null;
  revision: number;
  skipSimPatchRevision: number;
  selectionRevision: number;

  // Board actions
  setActiveBoard: (boardId: string) => void;
  addBoard: (name?: string) => CanvasBoard;
  removeBoard: (boardId: string) => void;
  renameBoard: (boardId: string, name: string) => boolean;
  renameHomePlanet: (name: string) => boolean;
  syncUnlockedPlanets: (unlockedTechIds: readonly TechId[]) => string[];
  mergeSavedBlueprints: (blueprints: readonly BlueprintModuleSpec[]) => number;

  // Pure layout-only Undo / Redo history actions (position + rotation only)
  captureLayoutSnapshot: (boardId?: string) => GraphHistorySnapshot | null;
  pushLayoutSnapshot: (snapshot: GraphHistorySnapshot, boardId?: string) => void;
  pushHistorySnapshot: (boardId?: string) => void;
  restoreLayoutSnapshot: (snapshot: GraphHistorySnapshot, boardId?: string) => void;
  peekUndoSnapshot: () => GraphHistorySnapshot | null;
  peekRedoSnapshot: () => GraphHistorySnapshot | null;
  commitUndo: () => boolean;
  commitRedo: () => boolean;

  // React Flow topology actions
  onNodesChange: (changes: NodeChange<Node<FactoryNodeData>>[]) => void;
  onEdgesChange: (changes: EdgeChange<Edge<EngineeringEdgeData>>[]) => void;
  onConnect: (
    connection: Connection,
    options?: ConnectBeltOptions,
  ) => ConnectAttemptResult;
  setActiveViewport: (viewport: Viewport) => void;

  // Selection actions
  setSelectedNodeId: (nodeId: string | null) => void;
  selectNodeIds: (nodeIds: readonly string[]) => void;
  toggleNodeSelection: (nodeId: string) => void;
  setSelectedEdgeId: (edgeId: string | null) => void;
  translateNodesToPositions: (
    positionsById: ReadonlyMap<string, { x: number; y: number }>,
    dragging: boolean,
  ) => void;

  // Node & Edge CRUD
  addBuildingNode: (
    buildingId: BuildingId,
    position?: { x: number; y: number },
  ) => Node<FactoryNodeData>;
  addBeltTerminalNode: (
    position: { x: number; y: number },
    rotation?: NodeRotation,
  ) => Node<FactoryNodeData>;
  addUndergroundTunnelPair: (
    position: { x: number; y: number } | undefined,
    beltTier: BeltTier,
    billedSegments: number,
    undergroundPaidCost: MaterialCost,
    options?: {
      exitPosition?: { x: number; y: number };
      rotation?: NodeRotation;
    },
  ) => {
    entry: Node<FactoryNodeData>;
    exit: Node<FactoryNodeData>;
    edge: Edge<EngineeringEdgeData>;
  };
  convertEdgeToUndergroundTunnel: (
    edgeId: string,
  ) => { ok: true; tunnelCode: string } | { ok: false; reason: string };
  /** Mounts a spray coater onto an existing belt, splitting it in place */
  insertSprayCoaterOnEdge: (slot: SprayCoaterBeltSlot) => Node<FactoryNodeData> | null;
  mergeBranchOntoEdge: (
    params: MergeOntoEdgeParams,
  ) => { ok: true; junctionId: string } | { ok: false; reason: string };
  addBlueprintNode: (
    blueprint: BlueprintModuleSpec,
    position?: { x: number; y: number },
  ) => Node<FactoryNodeData>;
  duplicateNode: (
    nodeId: string,
    positionOverride?: { x: number; y: number },
  ) => Node<FactoryNodeData> | null;
  pasteNodesAndEdges: (
    nodes: readonly Node<FactoryNodeData>[],
    edges: readonly Edge<EngineeringEdgeData>[],
    offset: { x: number; y: number },
  ) => { nodes: Node<FactoryNodeData>[]; edges: Edge<EngineeringEdgeData>[] };
  deleteNode: (nodeId: string) => MaterialCost | null;
  deleteNodesBatch: (nodeIds: readonly string[]) => MaterialCost;
  deleteEdge: (edgeId: string) => MaterialCost | null;
  deleteEdgesBatch: (edgeIds: readonly string[]) => MaterialCost;
  updateNodeData: (
    nodeId: string,
    patch: Partial<FactoryNodeData>,
    options?: { skipHistory?: boolean },
  ) => void;
  upgradeNodeBuilding: (
    nodeId: string,
    targetBuildingId: BuildingId,
    dataPatch?: Partial<FactoryNodeData>,
  ) => boolean;
  batchUpgradeNodeBuildings: (
    updates: ReadonlyArray<{
      nodeId: string;
      targetBuildingId: BuildingId;
      dataPatch?: Partial<FactoryNodeData>;
    }>,
  ) => number;
  updateEdgeBeltTier: (
    edgeId: string,
    beltTier: BeltTier,
    nextPaidCost?: MaterialCost,
  ) => void;
  updateEdgeWaypoints: (
    edgeId: string,
    waypoints: BeltWaypoint[] | undefined,
  ) => void;
  batchUpdateEdgeBeltTiers: (
    updates: ReadonlyArray<{
      edgeId: string;
      beltTier: BeltTier;
      nextPaidCost?: MaterialCost;
    }>,
  ) => number;
  updateEdgeSorterTier: (
    edgeId: string,
    sorterTier: SorterTier,
    sorterCount?: number,
    nextSorterPaidCost?: MaterialCost,
  ) => void;
  batchUpdateEdgeSorterTiers: (
    updates: ReadonlyArray<{
      edgeId: string;
      sorterTier: SorterTier;
      sorterCount?: number;
      nextSorterPaidCost?: MaterialCost;
    }>,
  ) => number;
  batchRotateNodes: (
    nodeIds: readonly string[],
    stepClockwise?: boolean,
  ) => number;
  alignActiveBoardToGrid: () => {
    movedNodes: number;
    resolvedOverlaps: number;
    snappedEdges: number;
  };

  // Blueprint packing & unpacking
  packNodesToBlueprint: (
    nodeIds: string[],
    name: string,
    code: string,
  ) => { ok: true; node: Node<FactoryNodeData> } | { ok: false; error: string };
  unpackBlueprintNode: (nodeId: string) => boolean;
  deleteSavedBlueprint: (templateId: string) => void;

  clearActiveBoard: () => MaterialCost;
  resetStarterPlanet: () => void;

  // Persistence & engine sync helpers
  markSaved: (timestamp: number) => void;
  toEngineSnapshot: () => EngineGraphSnapshot;
  toSavePayload: (engineState?: EngineStateSnapshot) => WorkspaceSavePayload;
  hydrateFromSave: (
    payload: WorkspaceSavePayload,
    meta?: { createdAt?: number; updatedAt?: number },
  ) => void;
}

function getCanvasNodeType(buildingId: BuildingId): string {
  switch (buildingId) {
    case 'belt_junction':
      return 'beltJunction';
    case 'underground_tunnel':
      return 'tunnelPortal';
    case 'spray_coater':
      return 'sprayCoater';
    case 'storage_mini':
      return 'storageMini';
    default:
      return 'factoryNode';
  }
}

function normalizeBoardNodeTypes(rawGraph: BoardGraphState): BoardGraphState {
  const graph = migrateLegacySprayCoaters(rawGraph);
  let changed = graph !== rawGraph;
  const nextNodes = graph.nodes.map((raw) => {
    let n = raw;
    if (raw.data.blueprint) {
      const blueprint = migrateLegacyCoatersInBlueprint(raw.data.blueprint);
      if (blueprint !== raw.data.blueprint) {
        changed = true;
        n = { ...raw, data: { ...raw.data, blueprint } };
      }
    }
    const desiredType = getCanvasNodeType(n.data.buildingId);
    const isFixed = isFixedTerrainBuilding(n.data.buildingId);
    const needsLock = isFixed && (n.draggable !== false || n.deletable !== false);
    if (n.type !== desiredType || needsLock) {
      changed = true;
      return {
        ...n,
        type: desiredType,
        ...(isFixed ? { draggable: false, deletable: false } : {}),
      };
    }
    return n;
  });
  return changed ? { ...graph, nodes: nextNodes } : graph;
}

const rawInitial = createStarterPlanetWorkspace();
const initial = {
  ...rawInitial,
  graphs: Object.fromEntries(
    Object.entries(rawInitial.graphs).map(([k, g]) => [
      k,
      normalizeBoardNodeTypes(g),
    ]),
  ),
};

function findFreeBuildSlot(
  existingNodes: readonly Node<FactoryNodeData>[],
  startX = 400,
  startY = 140,
): { x: number; y: number } {
  const stepX = 280;
  const stepY = 165;
  const padX = 265;
  const padY = 145;

  for (let row = 0; row < 12; row++) {
    for (let col = 0; col < 4; col++) {
      const candidate = {
        x: startX + col * stepX,
        y: startY + row * stepY,
      };
      const overlaps = existingNodes.some(
        (n) =>
          Math.abs(n.position.x - candidate.x) < padX &&
          Math.abs(n.position.y - candidate.y) < padY,
      );
      if (!overlaps) {
        return candidate;
      }
    }
  }

  return {
    x: startX + (existingNodes.length % 4) * stepX,
    y: startY + Math.floor(existingNodes.length / 4) * stepY,
  };
}

export const useGraphStore = create<GraphState>((set, get) => ({
  boards: initial.boards,
  activeBoardId: initial.activeBoardId,
  graphs: initial.graphs,
  savedBlueprints: [],
  historyByBoard: {},
  selectedNodeId: null,
  selectedEdgeId: null,
  createdAt: Date.now(),
  lastSavedAt: null,
  revision: 1,
  skipSimPatchRevision: 0,
  selectionRevision: 1,

  setActiveBoard: (boardId) => {
    const state = get();
    const targetGraph = state.graphs[boardId];
    if (!targetGraph) return;
    const normalized = normalizeBoardNodeTypes(normalizeTerrainBoardGraph(targetGraph));
    set((s) => ({
      activeBoardId: boardId,
      selectedNodeId: null,
      selectedEdgeId: null,
      graphs:
        normalized === targetGraph
          ? s.graphs
          : {
              ...s.graphs,
              [boardId]: normalized,
            },
    }));
  },

  addBoard: (name) => {
    const state = get();
    const index = state.boards.length + 1;
    const code = String(index).padStart(2, '0');
    const board: CanvasBoard = {
      id: nextId('board'),
      code,
      name: name ?? `扩展行星 #${code}`,
      createdAt: Date.now(),
    };
    const expansionGraph = createExpansionPlanetGraph(board.id, index);
    set((s) => ({
      boards: [...s.boards, board],
      activeBoardId: board.id,
      graphs: {
        ...s.graphs,
        [board.id]: expansionGraph,
      },
      selectedNodeId: null,
      selectedEdgeId: null,
      revision: s.revision + 1,
    }));
    return board;
  },

  removeBoard: (boardId) => {
    const state = get();
    if (state.boards.length <= 1) return;
    const remaining = state.boards.filter((b) => b.id !== boardId);
    const nextGraphs = { ...state.graphs };
    delete nextGraphs[boardId];
    const nextHistory = { ...state.historyByBoard };
    delete nextHistory[boardId];
    const nextActive =
      state.activeBoardId === boardId ? remaining[0].id : state.activeBoardId;
    set({
      boards: remaining,
      activeBoardId: nextActive,
      graphs: nextGraphs,
      historyByBoard: nextHistory,
      selectedNodeId: null,
      selectedEdgeId: null,
      revision: state.revision + 1,
    });
  },

  renameBoard: (boardId, rawName) => {
    const trimmed = rawName.trim();
    if (!trimmed) return false;
    const state = get();
    const target = state.boards.find((b) => b.id === boardId);
    if (!target) return false;
    if (target.name === trimmed) return true;
    set((s) => {
      const nextRev = s.revision + 1;
      return {
        boards: s.boards.map((b) =>
          b.id === boardId ? { ...b, name: trimmed } : b,
        ),
        revision: nextRev,
        skipSimPatchRevision: nextRev,
      };
    });
    return true;
  },

  renameHomePlanet: (rawName) => {
    const state = get();
    const homeBoard =
      state.boards.find(
        (b) => b.id === STARTER_BOARD_ID || b.planetSlot === 1,
      ) ?? state.boards[0];
    if (!homeBoard) return false;
    return state.renameBoard(homeBoard.id, rawName);
  },

  syncUnlockedPlanets: (unlockedTechIds) => {
    const state = get();
    const res = ensureUnlockedPlanetBoards(
      state.boards,
      state.graphs,
      unlockedTechIds,
    );
    const boardsChanged =
      res.addedBoardIds.length > 0 ||
      res.boards.length !== state.boards.length ||
      res.boards.some((b, idx) => b !== state.boards[idx]);
    const graphsChanged =
      Object.keys(res.graphs).length !== Object.keys(state.graphs).length ||
      Object.entries(res.graphs).some(([k, v]) => state.graphs[k] !== v);

    if (boardsChanged || graphsChanged) {
      set((s) => ({
        boards: res.boards,
        graphs: res.graphs,
        revision: s.revision + 1,
      }));
    }
    return res.addedBoardIds;
  },

  mergeSavedBlueprints: (blueprints) => {
    if (!blueprints || blueprints.length === 0) return 0;
    const state = get();
    const existingIds = new Set(state.savedBlueprints.map((b) => b.templateId));
    const additions: BlueprintModuleSpec[] = [];
    for (const bp of blueprints) {
      if (!bp || !bp.templateId || existingIds.has(bp.templateId)) continue;
      existingIds.add(bp.templateId);
      additions.push(migrateLegacyCoatersInBlueprint(structuredClone(bp)));
    }
    if (additions.length === 0) return 0;
    set((s) => ({
      savedBlueprints: [...s.savedBlueprints, ...additions],
      revision: s.revision + 1,
    }));
    return additions.length;
  },

  captureLayoutSnapshot: (boardIdArg) => {
    const state = get();
    const boardId = boardIdArg ?? state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) return null;
    return extractLayoutSnapshot(current);
  },

  pushLayoutSnapshot: (snapshot, boardIdArg) => {
    const state = get();
    const boardId = boardIdArg ?? state.activeBoardId;
    if (!state.graphs[boardId]) return;
    set((s) => ({
      historyByBoard: withPushedLayoutSnapshot(s.historyByBoard, boardId, snapshot),
    }));
  },

  pushHistorySnapshot: (boardIdArg) => {
    const state = get();
    const snap = state.captureLayoutSnapshot(boardIdArg);
    if (!snap) return;
    state.pushLayoutSnapshot(snap, boardIdArg);
  },

  restoreLayoutSnapshot: (snapshot, boardIdArg) => {
    const state = get();
    const boardId = boardIdArg ?? state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) return;
    const restoredNodes = applyLayoutSnapshotToNodes(current.nodes, snapshot);
    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: restoredNodes,
        },
      },
    }));
  },

  peekUndoSnapshot: () => {
    const state = get();
    const stack = state.historyByBoard[state.activeBoardId];
    if (!stack || stack.past.length === 0) return null;
    return stack.past[stack.past.length - 1];
  },

  peekRedoSnapshot: () => {
    const state = get();
    const stack = state.historyByBoard[state.activeBoardId];
    if (!stack || stack.future.length === 0) return null;
    return stack.future[stack.future.length - 1];
  },

  commitUndo: () => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    const stack = state.historyByBoard[boardId];
    if (!current || !stack || stack.past.length === 0) return false;

    const nextPast = [...stack.past];
    let target: GraphHistorySnapshot | null = null;
    while (nextPast.length > 0) {
      const candidate = nextPast.pop()!;
      if (doesLayoutSnapshotMutateNodes(current.nodes, candidate)) {
        target = candidate;
        break;
      }
    }

    if (!target) {
      set((s) => ({
        historyByBoard: {
          ...s.historyByBoard,
          [boardId]: {
            past: [],
            future: stack.future,
          },
        },
      }));
      return false;
    }

    const nextFuture = [...stack.future, extractLayoutSnapshot(current)];
    if (nextFuture.length > MAX_HISTORY_STEPS) {
      nextFuture.splice(0, nextFuture.length - MAX_HISTORY_STEPS);
    }

    const restoredNodes = applyLayoutSnapshotToNodes(current.nodes, target);

    set((s) => {
      const nextRev = s.revision + 1;
      return {
        graphs: {
          ...s.graphs,
          [boardId]: {
            ...current,
            nodes: restoredNodes,
          },
        },
        historyByBoard: {
          ...s.historyByBoard,
          [boardId]: {
            past: nextPast,
            future: nextFuture,
          },
        },
        revision: nextRev,
        skipSimPatchRevision: nextRev,
      };
    });
    return true;
  },

  commitRedo: () => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    const stack = state.historyByBoard[boardId];
    if (!current || !stack || stack.future.length === 0) return false;

    const nextFuture = [...stack.future];
    let target: GraphHistorySnapshot | null = null;
    while (nextFuture.length > 0) {
      const candidate = nextFuture.pop()!;
      if (doesLayoutSnapshotMutateNodes(current.nodes, candidate)) {
        target = candidate;
        break;
      }
    }

    if (!target) {
      set((s) => ({
        historyByBoard: {
          ...s.historyByBoard,
          [boardId]: {
            past: stack.past,
            future: [],
          },
        },
      }));
      return false;
    }

    const nextPast = [...stack.past, extractLayoutSnapshot(current)];
    if (nextPast.length > MAX_HISTORY_STEPS) {
      nextPast.splice(0, nextPast.length - MAX_HISTORY_STEPS);
    }

    const restoredNodes = applyLayoutSnapshotToNodes(current.nodes, target);

    set((s) => {
      const nextRev = s.revision + 1;
      return {
        graphs: {
          ...s.graphs,
          [boardId]: {
            ...current,
            nodes: restoredNodes,
          },
        },
        historyByBoard: {
          ...s.historyByBoard,
          [boardId]: {
            past: nextPast,
            future: nextFuture,
          },
        },
        revision: nextRev,
        skipSimPatchRevision: nextRev,
      };
    });
    return true;
  },

  onNodesChange: (changes) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current || changes.length === 0) return;

    const nodeById = getNodeSpatialIndex(current.nodes).nodeById;

    // Protect fixed terrain nodes (ore_vein, landing_pod, magma_fissure) in O(K)
    const safeChanges = changes.filter((c) => {
      if (c.type === 'remove') {
        const target = nodeById.get(c.id);
        if (!target) return true;
        return BUILDINGS_BY_ID[target.data.buildingId]?.destructible !== false;
      }
      if (c.type === 'position') {
        const target = nodeById.get(c.id);
        if (target && isFixedTerrainBuilding(target.data.buildingId)) {
          return false;
        }
      }
      return true;
    });

    if (safeChanges.length === 0) return;

    const hasSelectChange = safeChanges.some((c) => c.type === 'select');
    const hasRemoveChange = safeChanges.some((c) => c.type === 'remove');
    const hasAddChange = safeChanges.some((c) => c.type === 'add');
    const hasStructuralOrPositionEnd = safeChanges.some(
      (c) =>
        c.type === 'remove' ||
        c.type === 'add' ||
        (c.type === 'position' && !c.dragging),
    );

    let nextNodes = applyNodeChanges(safeChanges, current.nodes);
    if (hasAddChange) {
      nextNodes = nextNodes.map((n) =>
        isFixedTerrainBuilding(n.data.buildingId) &&
        (n.draggable !== false || n.deletable !== false)
          ? { ...n, draggable: false, deletable: false }
          : n,
      );
    }

    const hasStructural = hasRemoveChange || hasAddChange;
    if (!hasSelectChange && !hasRemoveChange) {
      set((s) => {
        const nextRev = hasStructuralOrPositionEnd ? s.revision + 1 : s.revision;
        return {
          graphs: {
            ...s.graphs,
            [boardId]: {
              ...current,
              nodes: nextNodes,
            },
          },
          revision: nextRev,
          skipSimPatchRevision:
            hasStructuralOrPositionEnd && !hasStructural
              ? nextRev
              : s.skipSimPatchRevision,
        };
      });
      return;
    }

    const selectedNodes = hasSelectChange
      ? nextNodes.filter((n) => n.selected)
      : [];
    const nextNodeMap = hasRemoveChange
      ? getNodeSpatialIndex(nextNodes).nodeById
      : null;

    set((s) => {
      const nextRev = hasStructuralOrPositionEnd ? s.revision + 1 : s.revision;
      return {
        graphs: {
          ...s.graphs,
          [boardId]: {
            ...current,
            nodes: nextNodes,
          },
        },
        selectedNodeId: hasSelectChange
          ? (selectedNodes.length === 1
              ? selectedNodes[0].id
              : (selectedNodes[0]?.id ?? null))
          : s.selectedNodeId && (!nextNodeMap || nextNodeMap.has(s.selectedNodeId))
            ? s.selectedNodeId
            : null,
        selectedEdgeId:
          hasSelectChange && selectedNodes.length > 0 ? null : s.selectedEdgeId,
        revision: nextRev,
        skipSimPatchRevision:
          hasStructuralOrPositionEnd && !hasStructural
            ? nextRev
            : s.skipSimPatchRevision,
        selectionRevision: hasSelectChange
          ? s.selectionRevision + 1
          : s.selectionRevision,
      };
    });
  },

  onEdgesChange: (changes) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current || changes.length === 0) return;

    const nextEdges = applyEdgeChanges(changes, current.edges);
    const structural = changes.some(
      (c) => c.type === 'remove' || c.type === 'add',
    );
    const hasSelect = changes.some((c) => c.type === 'select');
    const selectedEdge = hasSelect ? nextEdges.find((e) => e.selected) : undefined;

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          edges: nextEdges,
        },
      },
      selectedEdgeId: hasSelect
        ? (selectedEdge?.id ?? null)
        : s.selectedEdgeId && nextEdges.some((e) => e.id === s.selectedEdgeId)
          ? s.selectedEdgeId
          : null,
      selectedNodeId: hasSelect && selectedEdge ? null : s.selectedNodeId,
      revision: structural ? s.revision + 1 : s.revision,
      selectionRevision: hasSelect ? s.selectionRevision + 1 : s.selectionRevision,
    }));
  },

  onConnect: (connection, options) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current || !connection.source || !connection.target) {
      return { ok: false, reason: '无效的连接。' };
    }

    const validation = validateConnection(
      {
        source: connection.source,
        sourceHandle: connection.sourceHandle,
        target: connection.target,
        targetHandle: connection.targetHandle,
      },
      current.nodes,
      current.edges,
    );

    if (!validation.valid) {
      return { ok: false, reason: validation.reason };
    }

    const sourceNode = current.nodes.find((n) => n.id === connection.source);
    const targetNode = current.nodes.find((n) => n.id === connection.target);
    const srcPorts = sourceNode ? getNodePorts(sourceNode.data).outputs : [];
    const tgtPorts = targetNode ? getNodePorts(targetNode.data).inputs : [];
    const matchedSrcPort = srcPorts.find(
      (p) => p.id === (connection.sourceHandle ?? srcPorts[0]?.id),
    );
    const srcHandle = connection.sourceHandle ?? srcPorts[0]?.id ?? 'out-0';
    const tgtHandle = connection.targetHandle ?? tgtPorts[0]?.id ?? 'in-0';
    const matchedTgtPort = tgtPorts.find((p) => p.id === tgtHandle);

    // Smart auto-bind: when an unfiltered storage_mk1 connects any output handle directly
    // to a concrete single-item downstream port, lock portOutFilters[srcHandle] (and legacy storageOutFilter for out-0).
    const mk1HandleHasFilter =
      sourceNode?.data.buildingId === 'storage_mk1'
        ? (sourceNode.data.portOutFilters?.[srcHandle] ??
          (srcHandle === 'out-0' ? sourceNode.data.storageOutFilter : null))
        : null;
    const autoBindStorageItem =
      sourceNode?.data.buildingId === 'storage_mk1' &&
      !mk1HandleHasFilter &&
      matchedTgtPort?.kind === 'item' &&
      matchedTgtPort.itemId
        ? matchedTgtPort.itemId
        : null;

    // V2/V3 Smart auto-bind: when an unfiltered PLS, ILS, fluid_tank, or storage_mk2 output handle
    // connects directly to a concrete single-item downstream port, lock portOutFilters[srcHandle].
    const isMultiPortFilterSource =
      sourceNode?.data.buildingId === 'planetary_logistics_station' ||
      sourceNode?.data.buildingId === 'interstellar_logistics_station' ||
      sourceNode?.data.buildingId === 'fluid_tank' ||
      sourceNode?.data.buildingId === 'storage_mk2';
    const autoBindPortFilterItem =
      isMultiPortFilterSource &&
      !sourceNode.data.portOutFilters?.[srcHandle] &&
      matchedTgtPort?.kind === 'item' &&
      matchedTgtPort.itemId
        ? matchedTgtPort.itemId
        : null;

    const isVeinCoupling =
      options?.isVeinCoupling ??
      isVeinCouplingBuildingPair(
        sourceNode?.data.buildingId,
        targetNode?.data.buildingId,
      );
    const isUnderground =
      options?.isUnderground ??
      (srcHandle === 'ug-out' && tgtHandle === 'ug-in');

    const newEdge: Edge<EngineeringEdgeData> = {
      ...connection,
      id: nextId('edge'),
      source: connection.source,
      sourceHandle: srcHandle,
      target: connection.target,
      targetHandle: tgtHandle,
      type: 'engineering',
      data: {
        beltTier: options?.beltTier ?? 1,
        ...(!isVeinCoupling && options?.sorterTier !== undefined
          ? { sorterTier: options.sorterTier }
          : {}),
        ...(!isVeinCoupling && options?.sorterCount !== undefined
          ? { sorterCount: options.sorterCount }
          : {}),
        ...(!isVeinCoupling && options?.sorterPaidCost !== undefined
          ? { sorterPaidCost: options.sorterPaidCost }
          : {}),
        itemId:
          matchedSrcPort?.itemId ??
          autoBindStorageItem ??
          autoBindPortFilterItem ??
          undefined,
        isVeinCoupling,
        ...(isUnderground ? { isUnderground: true } : {}),
        ...(!isVeinCoupling &&
        !isUnderground &&
        options?.waypoints &&
        options.waypoints.length > 0
          ? {
              waypoints: options.waypoints.map((wp) =>
                snapPointToBeltLane(wp),
              ),
            }
          : {}),
        billedSegments: isVeinCoupling ? 0 : (options?.billedSegments ?? 1),
        paidCost: isVeinCoupling ? {} : (options?.paidCost ?? {}),
      },
    };

    const nextNodes = autoBindStorageItem
      ? current.nodes.map((n) =>
          n.id === sourceNode!.id
            ? {
                ...n,
                data: {
                  ...n.data,
                  ...(srcHandle === 'out-0'
                    ? { storageOutFilter: autoBindStorageItem }
                    : {}),
                  portOutFilters: {
                    ...(n.data.portOutFilters ?? {}),
                    [srcHandle]: autoBindStorageItem,
                  },
                },
              }
            : n,
        )
      : autoBindPortFilterItem
        ? current.nodes.map((n) =>
            n.id === sourceNode!.id
              ? {
                  ...n,
                  data: {
                    ...n.data,
                    portOutFilters: {
                      ...(n.data.portOutFilters ?? {}),
                      [srcHandle]: autoBindPortFilterItem,
                    },
                  },
                }
              : n,
          )
        : current.nodes;

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: nextNodes,
          edges: addEdge(newEdge, current.edges),
        },
      },
      revision: s.revision + 1,
    }));

    return { ok: true };
  },

  setActiveViewport: (viewport) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) return;
    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          viewport,
        },
      },
    }));
  },

  setSelectedNodeId: (selectedNodeId) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) {
      if (state.selectedNodeId === selectedNodeId && state.selectedEdgeId === null) {
        return;
      }
      set((s) => ({
        selectedNodeId,
        selectedEdgeId: null,
        selectionRevision: s.selectionRevision + 1,
      }));
      return;
    }

    let nodesChanged = false;
    const nextNodes = current.nodes.map((n) => {
      const want = n.id === selectedNodeId;
      if (Boolean(n.selected) === want) return n;
      nodesChanged = true;
      return { ...n, selected: want };
    });

    let edgesChanged = false;
    const nextEdges = current.edges.map((e) => {
      if (!e.selected) return e;
      edgesChanged = true;
      return { ...e, selected: false };
    });

    if (
      !nodesChanged &&
      !edgesChanged &&
      state.selectedNodeId === selectedNodeId &&
      state.selectedEdgeId === null
    ) {
      return;
    }

    set((s) => ({
      selectedNodeId,
      selectedEdgeId: null,
      selectionRevision: s.selectionRevision + 1,
      graphs:
        nodesChanged || edgesChanged
          ? {
              ...s.graphs,
              [boardId]: {
                ...current,
                nodes: nodesChanged ? nextNodes : current.nodes,
                edges: edgesChanged ? nextEdges : current.edges,
              },
            }
          : s.graphs,
    }));
  },

  selectNodeIds: (nodeIds) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) return;
    const idSet = new Set(nodeIds);
    let nodesChanged = false;
    let firstSelected: string | null = null;
    const nextNodes = current.nodes.map((n) => {
      const want = idSet.has(n.id);
      if (want && firstSelected === null) firstSelected = n.id;
      if (Boolean(n.selected) === want) return n;
      nodesChanged = true;
      return { ...n, selected: want };
    });

    let edgesChanged = false;
    const nextEdges = current.edges.map((e) => {
      if (!e.selected) return e;
      edgesChanged = true;
      return { ...e, selected: false };
    });

    if (
      !nodesChanged &&
      !edgesChanged &&
      state.selectedNodeId === firstSelected &&
      state.selectedEdgeId === null
    ) {
      return;
    }

    set((s) => ({
      selectedNodeId: firstSelected,
      selectedEdgeId: null,
      selectionRevision: s.selectionRevision + 1,
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: nodesChanged ? nextNodes : current.nodes,
          edges: edgesChanged ? nextEdges : current.edges,
        },
      },
    }));
  },

  toggleNodeSelection: (nodeId) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) return;
    let lastSelectedId: string | null = null;
    const nextNodes = current.nodes.map((n) => {
      const nextSel = n.id === nodeId ? !n.selected : Boolean(n.selected);
      if (nextSel) lastSelectedId = n.id;
      return Boolean(n.selected) === nextSel ? n : { ...n, selected: nextSel };
    });

    let edgesChanged = false;
    const nextEdges = current.edges.map((e) => {
      if (!e.selected) return e;
      edgesChanged = true;
      return { ...e, selected: false };
    });

    set((s) => ({
      selectedNodeId: lastSelectedId,
      selectedEdgeId: null,
      selectionRevision: s.selectionRevision + 1,
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: nextNodes,
          edges: edgesChanged ? nextEdges : current.edges,
        },
      },
    }));
  },

  setSelectedEdgeId: (selectedEdgeId) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) {
      if (state.selectedEdgeId === selectedEdgeId && state.selectedNodeId === null) {
        return;
      }
      set((s) => ({
        selectedEdgeId,
        selectedNodeId: null,
        selectionRevision: s.selectionRevision + 1,
      }));
      return;
    }

    let nodesChanged = false;
    const nextNodes = current.nodes.map((n) => {
      if (!n.selected) return n;
      nodesChanged = true;
      return { ...n, selected: false };
    });

    let edgesChanged = false;
    const nextEdges = current.edges.map((e) => {
      const want = e.id === selectedEdgeId;
      if (Boolean(e.selected) === want) return e;
      edgesChanged = true;
      return { ...e, selected: want };
    });

    if (
      !nodesChanged &&
      !edgesChanged &&
      state.selectedEdgeId === selectedEdgeId &&
      state.selectedNodeId === null
    ) {
      return;
    }

    set((s) => ({
      selectedEdgeId,
      selectedNodeId: null,
      selectionRevision: s.selectionRevision + 1,
      graphs:
        nodesChanged || edgesChanged
          ? {
              ...s.graphs,
              [boardId]: {
                ...current,
                nodes: nodesChanged ? nextNodes : current.nodes,
                edges: edgesChanged ? nextEdges : current.edges,
              },
            }
          : s.graphs,
    }));
  },

  translateNodesToPositions: (positionsById, dragging) => {
    if (positionsById.size === 0) return;
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) return;

    let anyChanged = false;
    const nextNodes = current.nodes.map((n) => {
      const targetPos = positionsById.get(n.id);
      if (!targetPos || isFixedTerrainBuilding(n.data.buildingId)) {
        return n;
      }
      if (
        n.position.x === targetPos.x &&
        n.position.y === targetPos.y &&
        Boolean(n.dragging) === dragging
      ) {
        return n;
      }
      anyChanged = true;
      return {
        ...n,
        position: targetPos,
        dragging,
      };
    });

    if (!anyChanged && dragging) return;

    set((s) => {
      const nextRev = !dragging ? s.revision + 1 : s.revision;
      return {
        graphs: {
          ...s.graphs,
          [boardId]: {
            ...current,
            nodes: anyChanged ? nextNodes : current.nodes,
          },
        },
        revision: nextRev,
        skipSimPatchRevision: !dragging ? nextRev : s.skipSimPatchRevision,
      };
    });
  },

  addBuildingNode: (buildingId, position) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId] ?? { nodes: [], edges: [] };
    const def = BUILDINGS_BY_ID[buildingId];
    const seq = String(
      current.nodes.filter((n) => n.data.buildingId === buildingId).length + 1,
    ).padStart(2, '0');

    const defaultRecipe = getDefaultRecipeForBuilding(buildingId);
    const previewData: FactoryNodeData = {
      buildingId,
      label: `${def.name} #${seq}`,
      enabled: true,
      stackCount: 1,
      ...(defaultRecipe ? { recipeId: defaultRecipe } : {}),
    };

    const pos = position
      ? snapPointToCanvasGrid(position)
      : (findNearestFreeNodePosition({
          existingNodes: current.nodes,
          data: previewData,
          preferredPos: { x: 400, y: 140 },
        }) ?? snapPointToCanvasGrid(findFreeBuildSlot(current.nodes, 400, 140)));

    const activeBoardMeta = state.boards.find((b) => b.id === boardId);
    const isIceGiantBoard =
      activeBoardMeta?.planetKind === 'ice_giant' || boardId === ICE_GIANT_BOARD_ID;

    const newNode: Node<FactoryNodeData> = {
      id: nextId('node'),
      type: getCanvasNodeType(buildingId),
      position: pos,
      selected: true,
      data: {
        buildingId,
        label: `${def.name} #${seq}`,
        enabled: true,
        stackCount: 1,
        ...(defaultRecipe ? { recipeId: defaultRecipe } : {}),
        ...(buildingId === 'spray_coater' ? { coaterInline: true } : {}),
        ...(buildingId === 'orbital_collector' && isIceGiantBoard
          ? { veinResource: 'fire_ice' as const }
          : {}),
        ...(buildingId === 'miner_mk2'
          ? { minerOverclockRatio: 1, minerDirectSupply: true }
          : {}),
        ...(buildingId === 'traffic_monitor'
          ? { monitorTargetRate: 60, monitorCondition: 'below' as const }
          : {}),
        ...(buildingId === 'matrix_lab' || buildingId === 'matrix_lab_mk2'
          ? { labMode: 'craft' as const }
          : {}),
        ...(buildingId === 'splitter'
          ? {
              splitterMode: 'even' as const,
              splitterInputPriority: 'balanced' as const,
              splitterFilterItem: null,
            }
          : {}),
        ...(buildingId === 'storage_mini'
          ? {
              boxLogisticsMode: 'demand' as const,
              boxLogisticsItem: null,
              storageLimitRatio: 1,
              botCount: 0,
            }
          : {}),
        ...(buildingId === 'storage_mk1'
          ? {
              portOutFilters: {},
              storageLimitRatio: 1,
              storageOutFilter: null,
              botCount: 0,
            }
          : {}),
        ...(buildingId === 'storage_mk2'
          ? { portOutFilters: {}, storageLimitRatio: 1, botCount: 0 }
          : {}),
        ...(buildingId === 'fluid_tank'
          ? { portOutFilters: {}, storageLimitRatio: 1 }
          : {}),
        ...(buildingId === 'planetary_logistics_station'
          ? {
              logisticsSlots: Array.from({ length: 3 }, () => ({
                itemId: null,
                localMode: 'storage' as const,
                maxQuota: 5000,
              })),
              portOutFilters: {},
              droneCount: 0,
              minLoadPercent: 10 as const,
            }
          : {}),
        ...(buildingId === 'interstellar_logistics_station'
          ? {
              logisticsSlots: Array.from({ length: 5 }, () => ({
                itemId: null,
                localMode: 'storage' as const,
                remoteMode: 'storage' as const,
                maxQuota: 10000,
              })),
              portOutFilters: {},
              droneCount: 0,
              vesselCount: 0,
              warperCount: 0,
              minLoadPercent: 10 as const,
              collectFromOrbital: true,
            }
          : {}),
        ...(buildingId === 'energy_exchanger'
          ? { exchangerMode: 'standby' as const }
          : {}),
      },
    };

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: [
            ...current.nodes.map((n) => ({ ...n, selected: false })),
            newNode,
          ],
          edges: current.edges.map((e) => ({ ...e, selected: false })),
        },
      },
      selectedNodeId: newNode.id,
      selectedEdgeId: null,
      revision: s.revision + 1,
    }));

    return newNode;
  },

  addBeltTerminalNode: (position, rotation = 0) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId] ?? { nodes: [], edges: [] };
    const snappedPos = snapPointToCanvasGrid(position);

    const terminalNode: Node<FactoryNodeData> = {
      id: nextId('jnc'),
      type: 'beltJunction',
      position: snappedPos,
      selected: false,
      data: {
        buildingId: 'belt_junction',
        label: '传送带端头',
        enabled: true,
        stackCount: 1,
        rotation,
      },
    };

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: [...current.nodes, terminalNode],
        },
      },
      revision: s.revision + 1,
    }));

    return terminalNode;
  },

  addUndergroundTunnelPair: (
    position,
    beltTier,
    billedSegments,
    undergroundPaidCost,
    options,
  ) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId] ?? { nodes: [], edges: [] };

    const existingEntries = current.nodes.filter(
      (n) =>
        n.data.buildingId === 'underground_tunnel' &&
        n.data.tunnelRole !== 'exit',
    ).length;
    const seqNum = String(existingEntries + 1).padStart(2, '0');
    const tunnelCode = `T${seqNum}`;

    const rotation: NodeRotation = options?.rotation ?? 0;
    const dir = getRotationUnitVector(rotation);
    const entryPos = snapPointToCanvasGrid(
      position ?? findFreeBuildSlot(current.nodes, 400, 180),
    );
    const exitPos = snapPointToCanvasGrid(
      options?.exitPosition ?? {
        x: entryPos.x + dir.x * DEFAULT_TUNNEL_SPAN,
        y: entryPos.y + dir.y * DEFAULT_TUNNEL_SPAN,
      },
    );

    const entryId = nextId('tun-in');
    const exitId = nextId('tun-out');

    const entry: Node<FactoryNodeData> = {
      id: entryId,
      type: 'tunnelPortal',
      position: entryPos,
      selected: true,
      data: {
        buildingId: 'underground_tunnel',
        label: `隧道 ${tunnelCode} 入地`,
        enabled: true,
        stackCount: 1,
        rotation,
        tunnelRole: 'entry',
        tunnelPairId: exitId,
        tunnelCode,
      },
    };

    const exit: Node<FactoryNodeData> = {
      id: exitId,
      type: 'tunnelPortal',
      position: exitPos,
      selected: false,
      data: {
        buildingId: 'underground_tunnel',
        label: `隧道 ${tunnelCode} 出地`,
        enabled: true,
        stackCount: 1,
        rotation,
        tunnelRole: 'exit',
        tunnelPairId: entryId,
        tunnelCode,
      },
    };

    const edge: Edge<EngineeringEdgeData> = {
      id: nextId('edge-ug'),
      source: entryId,
      sourceHandle: 'ug-out',
      target: exitId,
      targetHandle: 'ug-in',
      type: 'engineering',
      data: {
        beltTier,
        isUnderground: true,
        isVeinCoupling: false,
        label: `地下 ${tunnelCode}`,
        billedSegments,
        paidCost: undergroundPaidCost,
      },
    };

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: [
            ...current.nodes.map((n) => ({ ...n, selected: false })),
            entry,
            exit,
          ],
          edges: [
            ...current.edges.map((e) => ({ ...e, selected: false })),
            edge,
          ],
        },
      },
      selectedNodeId: entryId,
      selectedEdgeId: null,
      revision: s.revision + 1,
    }));

    return { entry, exit, edge };
  },

  convertEdgeToUndergroundTunnel: (edgeId) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) return { ok: false, reason: '画布不存在。' };

    const edge = current.edges.find((e) => e.id === edgeId);
    if (!edge) return { ok: false, reason: '目标传送带不存在。' };
    if (edge.data?.isUnderground) {
      return { ok: false, reason: '该连线已经是地下隧道通道。' };
    }
    if (edge.data?.isVeinCoupling) {
      return { ok: false, reason: '矿脉耦合连接不支持转换为地下隧道。' };
    }

    const srcNode = current.nodes.find((n) => n.id === edge.source);
    const tgtNode = current.nodes.find((n) => n.id === edge.target);
    if (!srcNode || !tgtNode) {
      return { ok: false, reason: '传送带端点节点缺失。' };
    }

    const placement = computeConvertedTunnelPlacement({
      srcNode,
      tgtNode,
      existingNodes: current.nodes,
      existingEdges: current.edges,
    });
    if (!placement.ok) {
      return { ok: false, reason: placement.reason };
    }

    const existingEntries = current.nodes.filter(
      (n) =>
        n.data.buildingId === 'underground_tunnel' &&
        n.data.tunnelRole !== 'exit',
    ).length;
    const seqNum = String(existingEntries + 1).padStart(2, '0');
    const tunnelCode = `T${seqNum}`;

    const entryId = nextId('tun-in');
    const exitId = nextId('tun-out');
    const beltTier = edge.data?.beltTier ?? 1;

    const entry: Node<FactoryNodeData> = {
      id: entryId,
      type: 'tunnelPortal',
      position: placement.entryPos,
      selected: false,
      data: {
        buildingId: 'underground_tunnel',
        label: `隧道 ${tunnelCode} 入地`,
        enabled: true,
        stackCount: 1,
        rotation: placement.rotation,
        tunnelRole: 'entry',
        tunnelPairId: exitId,
        tunnelCode,
      },
    };

    const exit: Node<FactoryNodeData> = {
      id: exitId,
      type: 'tunnelPortal',
      position: placement.exitPos,
      selected: false,
      data: {
        buildingId: 'underground_tunnel',
        label: `隧道 ${tunnelCode} 出地`,
        enabled: true,
        stackCount: 1,
        rotation: placement.rotation,
        tunnelRole: 'exit',
        tunnelPairId: entryId,
        tunnelCode,
      },
    };

    // Preserve exact original belt billedSegments & paidCost on the underground span,
    // and split endpoint sorters cleanly between edgeIn (source port) and edgeOut (target port).
    const endpoints = countEdgeSorters({
      sourceBuildingId: srcNode.data.buildingId,
      targetBuildingId: tgtNode.data.buildingId,
      sourceHandle: edge.sourceHandle,
      targetHandle: edge.targetHandle,
      sourceBlueprint: srcNode.data.blueprint,
      targetBlueprint: tgtNode.data.blueprint,
    });
    const origSorterTier = edge.data?.sorterTier;
    const { srcSorterPaid, tgtSorterPaid } = splitEdgeSorterPaidCost(
      edge.data?.sorterPaidCost,
      origSorterTier ?? beltTier,
      endpoints.srcNeedsSorter,
      endpoints.tgtNeedsSorter,
    );

    const edgeIn: Edge<EngineeringEdgeData> = {
      id: nextId('edge'),
      source: edge.source,
      sourceHandle: edge.sourceHandle ?? 'out-0',
      target: entryId,
      targetHandle: 'in-0',
      type: 'engineering',
      data: {
        beltTier,
        ...(origSorterTier !== undefined ? { sorterTier: origSorterTier } : {}),
        sorterCount: endpoints.srcNeedsSorter ? 1 : 0,
        ...(Object.keys(srcSorterPaid).length > 0
          ? { sorterPaidCost: srcSorterPaid }
          : edge.data?.sorterPaidCost !== undefined
            ? { sorterPaidCost: {} }
            : {}),
        itemId: edge.data?.itemId,
        isVeinCoupling: false,
        billedSegments: 0,
        paidCost: {},
      },
    };

    const edgeUg: Edge<EngineeringEdgeData> = {
      id: nextId('edge-ug'),
      source: entryId,
      sourceHandle: 'ug-out',
      target: exitId,
      targetHandle: 'ug-in',
      type: 'engineering',
      selected: true,
      data: {
        beltTier,
        sorterCount: 0,
        itemId: edge.data?.itemId,
        isUnderground: true,
        isVeinCoupling: false,
        label: `地下 ${tunnelCode}`,
        billedSegments: edge.data?.billedSegments ?? 1,
        paidCost: edge.data?.paidCost ?? {},
      },
    };

    const edgeOut: Edge<EngineeringEdgeData> = {
      id: nextId('edge'),
      source: exitId,
      sourceHandle: 'out-0',
      target: edge.target,
      targetHandle: edge.targetHandle ?? 'in-0',
      type: 'engineering',
      data: {
        beltTier,
        ...(origSorterTier !== undefined ? { sorterTier: origSorterTier } : {}),
        sorterCount: endpoints.tgtNeedsSorter ? 1 : 0,
        ...(Object.keys(tgtSorterPaid).length > 0
          ? { sorterPaidCost: tgtSorterPaid }
          : edge.data?.sorterPaidCost !== undefined
            ? { sorterPaidCost: {} }
            : {}),
        itemId: edge.data?.itemId,
        isVeinCoupling: false,
        billedSegments: 0,
        paidCost: {},
      },
    };

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: [
            ...current.nodes.map((n) => ({ ...n, selected: false })),
            entry,
            exit,
          ],
          edges: [
            ...current.edges
              .filter((e) => e.id !== edgeId)
              .map((e) => ({ ...e, selected: false })),
            edgeIn,
            edgeUg,
            edgeOut,
          ],
        },
      },
      selectedNodeId: null,
      selectedEdgeId: edgeUg.id,
      revision: s.revision + 1,
    }));

    return { ok: true, tunnelCode };
  },

  mergeBranchOntoEdge: (params) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) return { ok: false, reason: '画布不存在。' };

    const targetEdge = current.edges.find((e) => e.id === params.targetEdgeId);
    if (!targetEdge) return { ok: false, reason: '目标传送带不存在。' };
    if (targetEdge.data?.isVeinCoupling) {
      return { ok: false, reason: '无法向矿脉采集耦合线并带。' };
    }
    if (targetEdge.data?.isUnderground) {
      return { ok: false, reason: '无法直接并入地下隧道虚线段，请在地上段并带。' };
    }
    if (
      targetEdge.source === params.sourceNodeId ||
      targetEdge.target === params.sourceNodeId
    ) {
      return { ok: false, reason: '不能将节点并入自身相连的传送带。' };
    }

    const junctionId = nextId('jnc');
    const junctionNode: Node<FactoryNodeData> = {
      id: junctionId,
      type: 'beltJunction',
      position: snapPointToCanvasGrid({
        x: params.dropPoint.x - 10,
        y: params.dropPoint.y - 10,
      }),
      selected: false,
      data: {
        buildingId: 'belt_junction',
        label: '顺路并带接头',
        enabled: true,
        stackCount: 1,
        rotation: params.junctionRotation,
      },
    };

    const [edgeUp, edgeDown] = splitEdgeAtInlineNode({
      edge: targetEdge,
      nodes: current.nodes,
      inlineNodeId: junctionId,
      splitRatio: params.splitRatio,
      fallbackItemId: params.sideItemId,
    });

    const edgeSide: Edge<EngineeringEdgeData> = {
      id: nextId('edge'),
      source: params.sourceNodeId,
      sourceHandle: params.sourceHandle,
      target: junctionId,
      targetHandle: params.sideHandleId,
      type: 'engineering',
      data: {
        beltTier: params.sideBeltTier,
        ...(params.sideSorterTier !== undefined
          ? { sorterTier: params.sideSorterTier }
          : {}),
        ...(params.sideSorterCount !== undefined
          ? { sorterCount: params.sideSorterCount }
          : {}),
        ...(params.sideSorterPaidCost !== undefined
          ? { sorterPaidCost: params.sideSorterPaidCost }
          : {}),
        itemId: params.sideItemId ?? targetEdge.data?.itemId,
        isVeinCoupling: false,
        billedSegments: params.sideBilledSegments,
        paidCost: params.sidePaidCost,
      },
    };

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: [...current.nodes, junctionNode],
          edges: [
            ...current.edges.filter((e) => e.id !== params.targetEdgeId),
            edgeUp,
            edgeDown,
            edgeSide,
          ],
        },
      },
      revision: s.revision + 1,
    }));

    return { ok: true, junctionId };
  },

  insertSprayCoaterOnEdge: (slot) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    const targetEdge = current?.edges.find((e) => e.id === slot.edgeId);
    if (!current || !targetEdge) return null;

    const seq = String(
      current.nodes.filter((n) => n.data.buildingId === 'spray_coater').length + 1,
    ).padStart(2, '0');
    const coater: Node<FactoryNodeData> = {
      id: nextId('node'),
      type: getCanvasNodeType('spray_coater'),
      position: slot.position,
      selected: true,
      data: {
        buildingId: 'spray_coater',
        label: `${BUILDINGS_BY_ID.spray_coater.name} #${seq}`,
        enabled: true,
        stackCount: 1,
        rotation: slot.rotation,
        coaterInline: true,
      },
    };
    const [edgeUp, edgeDown] = splitEdgeAtInlineNode({
      edge: targetEdge,
      nodes: current.nodes,
      inlineNodeId: coater.id,
      splitRatio: slot.splitRatio,
      upWaypoints: slot.upWaypoints,
      downWaypoints: slot.downWaypoints,
    });

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: [...current.nodes.map((n) => ({ ...n, selected: false })), coater],
          edges: [
            ...current.edges
              .filter((e) => e.id !== targetEdge.id)
              .map((e) => ({ ...e, selected: false })),
            edgeUp,
            edgeDown,
          ],
        },
      },
      selectedNodeId: coater.id,
      selectedEdgeId: null,
      revision: s.revision + 1,
    }));

    return coater;
  },

  addBlueprintNode: (blueprint, position) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId] ?? { nodes: [], edges: [] };
    const previewData: FactoryNodeData = {
      buildingId: 'blueprint_module',
      label: blueprint.name,
      enabled: true,
      stackCount: 1,
      blueprint: structuredClone(blueprint),
    };
    const pos = position
      ? snapPointToCanvasGrid(position)
      : (findNearestFreeNodePosition({
          existingNodes: current.nodes,
          data: previewData,
          preferredPos: { x: 420, y: 200 },
        }) ?? snapPointToCanvasGrid(findFreeBuildSlot(current.nodes, 420, 200)));

    const newNode: Node<FactoryNodeData> = {
      id: nextId('bp'),
      type: 'factoryNode',
      position: pos,
      selected: true,
      data: previewData,
    };

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: [
            ...current.nodes.map((n) => ({ ...n, selected: false })),
            newNode,
          ],
          edges: current.edges.map((e) => ({ ...e, selected: false })),
        },
      },
      selectedNodeId: newNode.id,
      selectedEdgeId: null,
      revision: s.revision + 1,
    }));

    return newNode;
  },

  duplicateNode: (nodeId, positionOverride) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) return null;
    const original = current.nodes.find((n) => n.id === nodeId);
    if (!original) return null;
    if (
      original.data.buildingId === 'ore_vein' ||
      original.data.buildingId === 'landing_pod'
    ) {
      return null;
    }

    const clonedData = structuredClone(original.data);
    if (isStorageBoxBuilding(clonedData.buildingId)) {
      clonedData.botCount = 0;
    }
    if (
      clonedData.buildingId === 'planetary_logistics_station' ||
      clonedData.buildingId === 'interstellar_logistics_station'
    ) {
      clonedData.droneCount = 0;
      if (clonedData.buildingId === 'interstellar_logistics_station') {
        clonedData.vesselCount = 0;
        clonedData.warperCount = 0;
      }
    }

    const nextPos = positionOverride
      ? snapPointToCanvasGrid(positionOverride)
      : findNearestFreeNodePosition({
          existingNodes: current.nodes,
          data: clonedData,
          preferredPos: original.position,
        });
    if (!nextPos) return null;

    const clone: Node<FactoryNodeData> = {
      ...original,
      id: nextId('node'),
      position: nextPos,
      selected: true,
      data: {
        ...clonedData,
        label: `${original.data.label} (副本)`,
      },
    };

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: [
            ...current.nodes.map((n) => ({ ...n, selected: false })),
            clone,
          ],
          edges: current.edges.map((e) => ({ ...e, selected: false })),
        },
      },
      selectedNodeId: clone.id,
      selectedEdgeId: null,
      revision: s.revision + 1,
    }));

    return clone;
  },

  pasteNodesAndEdges: (srcNodes, srcEdges, offset) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId] ?? { nodes: [], edges: [] };
    if (srcNodes.length === 0) return { nodes: [], edges: [] };

    const idMap = new Map<string, string>();
    for (const n of srcNodes) {
      const prefix =
        n.data.buildingId === 'blueprint_module'
          ? 'bp'
          : n.data.buildingId === 'belt_junction'
            ? 'jnc'
            : n.data.buildingId === 'underground_tunnel'
              ? n.data.tunnelRole === 'exit'
                ? 'tun-out'
                : 'tun-in'
              : 'node';
      idMap.set(n.id, nextId(prefix));
    }

    let tunnelSeq = current.nodes.filter(
      (n) =>
        n.data.buildingId === 'underground_tunnel' &&
        n.data.tunnelRole !== 'exit',
    ).length;
    const tunnelCodeMap = new Map<string, string>();
    for (const n of srcNodes) {
      if (
        n.data.buildingId === 'underground_tunnel' &&
        n.data.tunnelRole !== 'exit'
      ) {
        tunnelSeq += 1;
        const code = `T${String(tunnelSeq).padStart(2, '0')}`;
        tunnelCodeMap.set(n.id, code);
        if (n.data.tunnelPairId) {
          tunnelCodeMap.set(n.data.tunnelPairId, code);
        }
      }
    }

    const pastedNodes: Node<FactoryNodeData>[] = srcNodes.map((n) => {
      const freshId = idMap.get(n.id)!;
      const data = structuredClone(n.data);
      if (isStorageBoxBuilding(data.buildingId)) {
        data.botCount = 0;
      }
      if (
        data.buildingId === 'planetary_logistics_station' ||
        data.buildingId === 'interstellar_logistics_station'
      ) {
        data.droneCount = 0;
        if (data.buildingId === 'interstellar_logistics_station') {
          data.vesselCount = 0;
          data.warperCount = 0;
        }
      }
      if (data.buildingId === 'underground_tunnel') {
        if (data.tunnelPairId && idMap.has(data.tunnelPairId)) {
          data.tunnelPairId = idMap.get(data.tunnelPairId);
        }
        const nextCode = tunnelCodeMap.get(n.id);
        if (nextCode) {
          data.tunnelCode = nextCode;
          data.label =
            data.tunnelRole === 'exit'
              ? `隧道 ${nextCode} 出地`
              : `隧道 ${nextCode} 入地`;
        }
      }
      return {
        ...n,
        id: freshId,
        type: getCanvasNodeType(data.buildingId),
        position: snapPointToCanvasGrid({
          x: n.position.x + offset.x,
          y: n.position.y + offset.y,
        }),
        selected: true,
        data,
      };
    });

    const pastedEdges: Edge<EngineeringEdgeData>[] = [];
    for (const e of srcEdges) {
      const newSrc = idMap.get(e.source);
      const newTgt = idMap.get(e.target);
      if (!newSrc || !newTgt) continue;
      const edgeData = e.data ? structuredClone(e.data) : { beltTier: 1 as BeltTier };
      if (edgeData.isUnderground) {
        const nextCode = tunnelCodeMap.get(e.source);
        if (nextCode) {
          edgeData.label = `地下 ${nextCode}`;
        }
      }
      if (edgeData.waypoints && edgeData.waypoints.length > 0) {
        edgeData.waypoints = edgeData.waypoints.map((wp) =>
          snapPointToBeltLane({ x: wp.x + offset.x, y: wp.y + offset.y }),
        );
      }
      pastedEdges.push({
        ...e,
        id: nextId(edgeData.isUnderground ? 'edge-ug' : 'edge'),
        source: newSrc,
        target: newTgt,
        selected: false,
        data: edgeData,
      });
    }

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: [
            ...current.nodes.map((n) => ({ ...n, selected: false })),
            ...pastedNodes,
          ],
          edges: [
            ...current.edges.map((e) => ({ ...e, selected: false })),
            ...pastedEdges,
          ],
        },
      },
      selectedNodeId: pastedNodes.length === 1 ? pastedNodes[0].id : pastedNodes[0]?.id ?? null,
      selectedEdgeId: null,
      revision: s.revision + 1,
    }));

    return { nodes: pastedNodes, edges: pastedEdges };
  },

  deleteNode: (nodeId) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) return null;
    const target = current.nodes.find((n) => n.id === nodeId);
    if (!target) return null;
    if (BUILDINGS_BY_ID[target.data.buildingId]?.destructible === false) {
      return null;
    }

    // Cascade delete paired underground tunnel end if applicable
    const idsToDelete = new Set<string>([nodeId]);
    if (
      target.data.buildingId === 'underground_tunnel' &&
      target.data.tunnelPairId
    ) {
      idsToDelete.add(target.data.tunnelPairId);
    }

    const removedNodes = current.nodes.filter((n) => idsToDelete.has(n.id));
    const currentEdges = rejoinBeltsAroundCoaters(current, idsToDelete);
    const removedEdges = currentEdges.filter(
      (e) => idsToDelete.has(e.source) || idsToDelete.has(e.target),
    );

    const refund = mergeMaterialCosts(
      ...removedNodes.map((n) => computeNodeTotalBuildCost(n.data)),
      ...removedEdges.map((e) =>
        mergeMaterialCosts(e.data?.paidCost, e.data?.sorterPaidCost),
      ),
    );

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: current.nodes.filter((n) => !idsToDelete.has(n.id)),
          edges: currentEdges.filter(
            (e) => !idsToDelete.has(e.source) && !idsToDelete.has(e.target),
          ),
        },
      },
      selectedNodeId:
        s.selectedNodeId && idsToDelete.has(s.selectedNodeId)
          ? null
          : s.selectedNodeId,
      selectedEdgeId:
        s.selectedEdgeId &&
        !currentEdges.some((e) => e.id === s.selectedEdgeId && !removedEdges.includes(e))
          ? null
          : s.selectedEdgeId,
      revision: s.revision + 1,
    }));

    return refund;
  },

  deleteNodesBatch: (nodeIds) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current || nodeIds.length === 0) return {};

    const idsToDelete = new Set<string>();
    for (const nid of nodeIds) {
      const target = current.nodes.find((n) => n.id === nid);
      if (!target) continue;
      if (BUILDINGS_BY_ID[target.data.buildingId]?.destructible === false) {
        continue;
      }
      idsToDelete.add(nid);
      if (
        target.data.buildingId === 'underground_tunnel' &&
        target.data.tunnelPairId
      ) {
        idsToDelete.add(target.data.tunnelPairId);
      }
    }

    if (idsToDelete.size === 0) return {};

    const removedNodes = current.nodes.filter((n) => idsToDelete.has(n.id));
    const currentEdges = rejoinBeltsAroundCoaters(current, idsToDelete);
    const removedEdges = currentEdges.filter(
      (e) => idsToDelete.has(e.source) || idsToDelete.has(e.target),
    );
    const refund = mergeMaterialCosts(
      ...removedNodes.map((n) => computeNodeTotalBuildCost(n.data)),
      ...removedEdges.map((e) =>
        mergeMaterialCosts(e.data?.paidCost, e.data?.sorterPaidCost),
      ),
    );

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: current.nodes.filter((n) => !idsToDelete.has(n.id)),
          edges: currentEdges.filter(
            (e) => !idsToDelete.has(e.source) && !idsToDelete.has(e.target),
          ),
        },
      },
      selectedNodeId:
        s.selectedNodeId && idsToDelete.has(s.selectedNodeId)
          ? null
          : s.selectedNodeId,
      selectedEdgeId:
        s.selectedEdgeId &&
        !currentEdges.some((e) => e.id === s.selectedEdgeId && !removedEdges.includes(e))
          ? null
          : s.selectedEdgeId,
      revision: s.revision + 1,
    }));

    return refund;
  },

  deleteEdge: (edgeId) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) return null;

    const targetEdge = current.edges.find((e) => e.id === edgeId);
    if (!targetEdge) return null;

    const refund: MaterialCost = mergeMaterialCosts(
      targetEdge.data?.paidCost,
      targetEdge.data?.sorterPaidCost,
    );

    let nextNodes = current.nodes;
    let nextEdges = current.edges.filter((e) => e.id !== edgeId);
    const dissolvedNodeIds = new Set<string>();
    const dissolvedEdgeIds = new Set<string>([edgeId]);

    // Auto-dissolve a belt_junction if removing a side branch leaves only 1 straight pass-through
    // with matching belt tier, or remove orphan junctions with zero remaining connections.
    const touchedIds = [targetEdge.source, targetEdge.target];
    for (const candidateId of touchedIds) {
      const jnc = nextNodes.find(
        (n) => n.id === candidateId && n.data.buildingId === 'belt_junction',
      );
      if (!jnc) continue;
      const inEdges = nextEdges.filter((e) => e.target === jnc.id);
      const outEdges = nextEdges.filter((e) => e.source === jnc.id);
      if (inEdges.length === 0 && outEdges.length === 0) {
        dissolvedNodeIds.add(jnc.id);
        nextNodes = nextNodes.filter((n) => n.id !== jnc.id);
      } else if (
        inEdges.length === 1 &&
        outEdges.length === 1 &&
        canMergePassThroughEdges(inEdges[0], outEdges[0])
      ) {
        const up = inEdges[0];
        const down = outEdges[0];
        const mergedEdge = mergePassThroughEdges(up, down);
        dissolvedNodeIds.add(jnc.id);
        dissolvedEdgeIds.add(up.id);
        dissolvedEdgeIds.add(down.id);
        nextNodes = nextNodes.filter((n) => n.id !== jnc.id);
        nextEdges = [
          ...nextEdges.filter((e) => e.id !== up.id && e.id !== down.id),
          mergedEdge,
        ];
      }
    }

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: nextNodes,
          edges: nextEdges,
        },
      },
      selectedNodeId:
        s.selectedNodeId && dissolvedNodeIds.has(s.selectedNodeId)
          ? null
          : s.selectedNodeId,
      selectedEdgeId:
        s.selectedEdgeId && dissolvedEdgeIds.has(s.selectedEdgeId)
          ? null
          : s.selectedEdgeId,
      revision: s.revision + 1,
    }));

    return refund;
  },

  deleteEdgesBatch: (edgeIds) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current || edgeIds.length === 0) return {};

    const removeSet = new Set(edgeIds);
    const targetEdges = current.edges.filter((e) => removeSet.has(e.id));
    if (targetEdges.length === 0) return {};

    // If any underground edge is included, cascade delete its paired tunnel nodes too
    const ugNodeIds = new Set<string>();
    for (const e of targetEdges) {
      if (e.data?.isUnderground) {
        ugNodeIds.add(e.source);
        ugNodeIds.add(e.target);
      }
    }

    const removedNodes = current.nodes.filter((n) => ugNodeIds.has(n.id));
    const allRemovedEdges = current.edges.filter(
      (e) =>
        removeSet.has(e.id) ||
        ugNodeIds.has(e.source) ||
        ugNodeIds.has(e.target),
    );
    const allRemovedEdgeIds = new Set(allRemovedEdges.map((e) => e.id));

    const refund = mergeMaterialCosts(
      ...removedNodes.map((n) => computeNodeTotalBuildCost(n.data)),
      ...allRemovedEdges.map((e) =>
        mergeMaterialCosts(e.data?.paidCost, e.data?.sorterPaidCost),
      ),
    );

    let nextNodes = current.nodes.filter((n) => !ugNodeIds.has(n.id));
    let nextEdges = current.edges.filter((e) => !allRemovedEdgeIds.has(e.id));

    const touchedIds = new Set<string>();
    for (const e of allRemovedEdges) {
      touchedIds.add(e.source);
      touchedIds.add(e.target);
    }

    for (const candidateId of touchedIds) {
      const jnc = nextNodes.find(
        (n) => n.id === candidateId && n.data.buildingId === 'belt_junction',
      );
      if (!jnc) continue;
      const inEdges = nextEdges.filter((e) => e.target === jnc.id);
      const outEdges = nextEdges.filter((e) => e.source === jnc.id);
      if (inEdges.length === 0 && outEdges.length === 0) {
        ugNodeIds.add(jnc.id);
        nextNodes = nextNodes.filter((n) => n.id !== jnc.id);
      } else if (
        inEdges.length === 1 &&
        outEdges.length === 1 &&
        canMergePassThroughEdges(inEdges[0], outEdges[0])
      ) {
        const up = inEdges[0];
        const down = outEdges[0];
        const mergedEdge = mergePassThroughEdges(up, down);
        ugNodeIds.add(jnc.id);
        allRemovedEdgeIds.add(up.id);
        allRemovedEdgeIds.add(down.id);
        nextNodes = nextNodes.filter((n) => n.id !== jnc.id);
        nextEdges = [
          ...nextEdges.filter((e) => e.id !== up.id && e.id !== down.id),
          mergedEdge,
        ];
      }
    }

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: nextNodes,
          edges: nextEdges,
        },
      },
      selectedNodeId:
        s.selectedNodeId && ugNodeIds.has(s.selectedNodeId)
          ? null
          : s.selectedNodeId,
      selectedEdgeId:
        s.selectedEdgeId && allRemovedEdgeIds.has(s.selectedEdgeId)
          ? null
          : s.selectedEdgeId,
      revision: s.revision + 1,
    }));

    return refund;
  },

  updateNodeData: (nodeId, patch, _options) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) return;

    const target = current.nodes.find((n) => n.id === nodeId);
    if (!target) return;

    const nextData: FactoryNodeData = { ...target.data, ...patch };
    const nextPorts = getNodePorts(nextData);
    const validInIds = new Set(nextPorts.inputs.map((p) => p.id));
    const validOutIds = new Set(nextPorts.outputs.map((p) => p.id));
    const outPortItemById = new Map(
      nextPorts.outputs.map((p) => [p.id, p.itemId]),
    );

    // Prune edges attached to ports that disappeared after a recipe/mode switch
    const portLayoutChanged =
      patch.recipeId !== undefined ||
      patch.labMode !== undefined ||
      patch.receiverMode !== undefined ||
      patch.exchangerMode !== undefined;
    const outputItemMayChange =
      portLayoutChanged ||
      patch.storageOutFilter !== undefined ||
      patch.portOutFilters !== undefined ||
      patch.splitterFilterItem !== undefined;

    const filteredEdges = portLayoutChanged
      ? current.edges.filter((e) => {
          if (e.target === nodeId && !validInIds.has(e.targetHandle ?? 'in-0')) {
            return false;
          }
          if (e.source === nodeId && !validOutIds.has(e.sourceHandle ?? 'out-0')) {
            return false;
          }
          return true;
        })
      : current.edges;

    const nextEdges = outputItemMayChange
      ? filteredEdges.map((e) => {
          if (e.source !== nodeId) return e;
          const handle = e.sourceHandle ?? 'out-0';
          const nextItemId = outPortItemById.get(handle);
          if ((e.data?.itemId ?? undefined) === nextItemId) return e;
          return {
            ...e,
            data: {
              ...(e.data ?? { beltTier: 1 as BeltTier }),
              itemId: nextItemId,
            },
          };
        })
      : filteredEdges;

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: current.nodes.map((n) =>
            n.id === nodeId ? { ...n, data: nextData } : n,
          ),
          edges: nextEdges,
        },
      },
      selectedEdgeId:
        s.selectedEdgeId && !nextEdges.some((e) => e.id === s.selectedEdgeId)
          ? null
          : s.selectedEdgeId,
      revision: s.revision + 1,
    }));
  },

  upgradeNodeBuilding: (nodeId, targetBuildingId, dataPatch) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) return false;

    const target = current.nodes.find((n) => n.id === nodeId);
    if (!target) return false;

    const oldId = target.data.buildingId;
    const oldDef = BUILDINGS_BY_ID[oldId];
    const nextDef = BUILDINGS_BY_ID[targetBuildingId];
    if (!oldDef || !nextDef) return false;

    let nextLabel = target.data.label;
    if (nextLabel === oldDef.name) {
      nextLabel = nextDef.name;
    } else if (
      nextLabel.startsWith(`${oldDef.name} #`) &&
      /^\d+$/.test(nextLabel.slice(oldDef.name.length + 2))
    ) {
      nextLabel = `${nextDef.name}${nextLabel.slice(oldDef.name.length)}`;
    }

    const nextData: FactoryNodeData = {
      ...target.data,
      ...dataPatch,
      buildingId: targetBuildingId,
      label: dataPatch?.label ?? nextLabel,
    };

    const nextPorts = getNodePorts(nextData);
    const validInIds = new Set(nextPorts.inputs.map((p) => p.id));
    const validOutIds = new Set(nextPorts.outputs.map((p) => p.id));
    const nextEdges = current.edges.filter((e) => {
      if (e.target === nodeId && !validInIds.has(e.targetHandle ?? 'in-0')) {
        return false;
      }
      if (e.source === nodeId && !validOutIds.has(e.sourceHandle ?? 'out-0')) {
        return false;
      }
      return true;
    });

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: current.nodes.map((n) =>
            n.id === nodeId ? { ...n, data: nextData } : n,
          ),
          edges: nextEdges,
        },
      },
      revision: s.revision + 1,
    }));
    return true;
  },

  batchUpgradeNodeBuildings: (updates) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current || updates.length === 0) return 0;

    const updateMap = new Map(updates.map((u) => [u.nodeId, u]));
    const prunedPortsByNode = new Map<
      string,
      { validInIds: Set<string>; validOutIds: Set<string> }
    >();
    let upgradedCount = 0;

    const nextNodes = current.nodes.map((n) => {
      const req = updateMap.get(n.id);
      if (!req) return n;
      const oldDef = BUILDINGS_BY_ID[n.data.buildingId];
      const nextDef = BUILDINGS_BY_ID[req.targetBuildingId];
      if (!oldDef || !nextDef) return n;

      let nextLabel = n.data.label;
      if (nextLabel === oldDef.name) {
        nextLabel = nextDef.name;
      } else if (
        nextLabel.startsWith(`${oldDef.name} #`) &&
        /^\d+$/.test(nextLabel.slice(oldDef.name.length + 2))
      ) {
        nextLabel = `${nextDef.name}${nextLabel.slice(oldDef.name.length)}`;
      }

      const nextData: FactoryNodeData = {
        ...n.data,
        ...req.dataPatch,
        buildingId: req.targetBuildingId,
        label: req.dataPatch?.label ?? nextLabel,
      };
      const nextPorts = getNodePorts(nextData);
      prunedPortsByNode.set(n.id, {
        validInIds: new Set(nextPorts.inputs.map((p) => p.id)),
        validOutIds: new Set(nextPorts.outputs.map((p) => p.id)),
      });
      upgradedCount += 1;
      return { ...n, data: nextData };
    });

    if (upgradedCount === 0) return 0;

    const nextEdges = current.edges.filter((e) => {
      const tgtRule = prunedPortsByNode.get(e.target);
      if (tgtRule && !tgtRule.validInIds.has(e.targetHandle ?? 'in-0')) {
        return false;
      }
      const srcRule = prunedPortsByNode.get(e.source);
      if (srcRule && !srcRule.validOutIds.has(e.sourceHandle ?? 'out-0')) {
        return false;
      }
      return true;
    });

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: nextNodes,
          edges: nextEdges,
        },
      },
      selectedEdgeId:
        s.selectedEdgeId && !nextEdges.some((e) => e.id === s.selectedEdgeId)
          ? null
          : s.selectedEdgeId,
      revision: s.revision + 1,
    }));

    return upgradedCount;
  },

  updateEdgeBeltTier: (edgeId, beltTier, nextPaidCost) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) return;

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          edges: current.edges.map((e) =>
            e.id === edgeId
              ? {
                  ...e,
                  data: {
                    ...(e.data ?? { beltTier }),
                    beltTier,
                    ...(nextPaidCost !== undefined ? { paidCost: nextPaidCost } : {}),
                  },
                }
              : e,
          ),
        },
      },
      revision: s.revision + 1,
    }));
  },

  updateEdgeWaypoints: (edgeId, waypoints) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) return;

    const normalized =
      waypoints && waypoints.length > 0
        ? waypoints.map((wp) => snapPointToBeltLane(wp))
        : undefined;

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          edges: current.edges.map((e) => {
            if (e.id !== edgeId) return e;
            const prevData = e.data ?? { beltTier: 1 as BeltTier };
            const nextData: EngineeringEdgeData = { ...prevData };
            if (normalized) {
              nextData.waypoints = normalized;
            } else {
              delete nextData.waypoints;
            }
            return { ...e, data: nextData };
          }),
        },
      },
      revision: s.revision + 1,
    }));
  },

  batchUpdateEdgeBeltTiers: (updates) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current || updates.length === 0) return 0;

    const updateMap = new Map(updates.map((u) => [u.edgeId, u]));
    let updatedCount = 0;

    const nextEdges = current.edges.map((e) => {
      const req = updateMap.get(e.id);
      if (!req) return e;
      updatedCount += 1;
      return {
        ...e,
        data: {
          ...(e.data ?? { beltTier: req.beltTier }),
          beltTier: req.beltTier,
          ...(req.nextPaidCost !== undefined
            ? { paidCost: req.nextPaidCost }
            : {}),
        },
      };
    });

    if (updatedCount === 0) return 0;

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          edges: nextEdges,
        },
      },
      revision: s.revision + 1,
    }));

    return updatedCount;
  },

  updateEdgeSorterTier: (edgeId, sorterTier, sorterCount, nextSorterPaidCost) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) return;

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          edges: current.edges.map((e) =>
            e.id === edgeId
              ? {
                  ...e,
                  data: {
                    ...(e.data ?? { beltTier: 1 }),
                    sorterTier,
                    ...(sorterCount !== undefined ? { sorterCount } : {}),
                    ...(nextSorterPaidCost !== undefined
                      ? { sorterPaidCost: nextSorterPaidCost }
                      : {}),
                  },
                }
              : e,
          ),
        },
      },
      revision: s.revision + 1,
    }));
  },

  batchUpdateEdgeSorterTiers: (updates) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current || updates.length === 0) return 0;

    const updateMap = new Map(updates.map((u) => [u.edgeId, u]));
    let updatedCount = 0;

    const nextEdges = current.edges.map((e) => {
      const req = updateMap.get(e.id);
      if (!req) return e;
      updatedCount += 1;
      return {
        ...e,
        data: {
          ...(e.data ?? { beltTier: 1 }),
          sorterTier: req.sorterTier,
          ...(req.sorterCount !== undefined
            ? { sorterCount: req.sorterCount }
            : {}),
          ...(req.nextSorterPaidCost !== undefined
            ? { sorterPaidCost: req.nextSorterPaidCost }
            : {}),
        },
      };
    });

    if (updatedCount === 0) return 0;

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          edges: nextEdges,
        },
      },
      revision: s.revision + 1,
    }));

    return updatedCount;
  },

  batchRotateNodes: (nodeIds, stepClockwise = true) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current || nodeIds.length === 0) return 0;

    const targetSet = new Set(nodeIds);
    const nodeById = new Map(current.nodes.map((n) => [n.id, n]));

    // Expand tunnel selections to full pairs and compute cohesive 90deg rotated pair geometry
    const handledTunnelPairs = new Set<string>();
    const tunnelOverrides = new Map<
      string,
      { position: { x: number; y: number }; rotation: NodeRotation }
    >();

    for (const n of current.nodes) {
      if (!targetSet.has(n.id)) continue;
      if (n.data.buildingId !== 'underground_tunnel') continue;
      const partnerId = n.data.tunnelPairId;
      const partner = partnerId ? nodeById.get(partnerId) : undefined;
      if (!partner) continue;

      const entry = n.data.tunnelRole === 'exit' ? partner : n;
      const exit = n.data.tunnelRole === 'exit' ? n : partner;
      const pairKey = `${entry.id}|${exit.id}`;
      if (handledTunnelPairs.has(pairKey)) continue;
      handledTunnelPairs.add(pairKey);

      const prevRot = (entry.data.rotation ?? 0) as NodeRotation;
      const nextRot = ((prevRot + (stepClockwise ? 90 : 270)) %
        360) as NodeRotation;
      const span = Math.max(
        MIN_TUNNEL_SPAN,
        snapToCanvasGrid(
          Math.hypot(
            exit.position.x - entry.position.x,
            exit.position.y - entry.position.y,
          ),
        ),
      );
      const nextDir = getRotationUnitVector(nextRot);
      const nextEntryPos = snapPointToCanvasGrid(entry.position);
      const nextExitPos = snapPointToCanvasGrid({
        x: nextEntryPos.x + nextDir.x * span,
        y: nextEntryPos.y + nextDir.y * span,
      });

      const posOverrides = new Map<string, { x: number; y: number }>([
        [entry.id, nextEntryPos],
        [exit.id, nextExitPos],
      ]);
      const validation = validateNodesPlacement({
        allNodes: current.nodes,
        allEdges: current.edges,
        activeNodeIds: new Set([entry.id, exit.id]),
        positionOverrides: posOverrides,
      });
      if (!validation.ok) {
        continue;
      }

      tunnelOverrides.set(entry.id, {
        position: nextEntryPos,
        rotation: nextRot,
      });
      tunnelOverrides.set(exit.id, {
        position: nextExitPos,
        rotation: nextRot,
      });
    }

    let rotatedCount = 0;

    const nextNodes = current.nodes.map((n) => {
      const tunOverride = tunnelOverrides.get(n.id);
      if (tunOverride) {
        rotatedCount += 1;
        return {
          ...n,
          position: tunOverride.position,
          data: {
            ...n.data,
            rotation: tunOverride.rotation,
          },
        };
      }
      if (!targetSet.has(n.id)) return n;
      if (n.data.buildingId === 'underground_tunnel') {
        // Tunnel rotation was rejected due to collision/crossing
        return n;
      }
      const prevRot = (n.data.rotation ?? 0) as NodeRotation;
      const nextRot = ((prevRot + (stepClockwise ? 90 : 270)) %
        360) as NodeRotation;
      rotatedCount += 1;
      // Spray coaters are 3x1: pivot around the center cell so the body stays on the same spot
      const swing = SPRAY_COATER_LENGTH / 2 - COMPACT_BELT_NODE_SIZE / 2;
      const toVertical = prevRot === 0 || prevRot === 180 ? 1 : -1;
      return {
        ...n,
        ...(n.data.buildingId === 'spray_coater'
          ? {
              position: {
                x: n.position.x + swing * toVertical,
                y: n.position.y - swing * toVertical,
              },
            }
          : {}),
        data: {
          ...n.data,
          rotation: nextRot,
        },
      };
    });

    if (rotatedCount === 0) return 0;

    set((s) => {
      const nextRev = s.revision + 1;
      return {
        graphs: {
          ...s.graphs,
          [boardId]: {
            ...current,
            nodes: nextNodes,
          },
        },
        revision: nextRev,
        skipSimPatchRevision: nextRev,
      };
    });

    return rotatedCount;
  },

  alignActiveBoardToGrid: () => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) {
      return { movedNodes: 0, resolvedOverlaps: 0, snappedEdges: 0 };
    }

    const nodeById = new Map(current.nodes.map((n) => [n.id, n]));
    const placedNodes: Node<FactoryNodeData>[] = [];
    const nextById = new Map<string, Node<FactoryNodeData>>();

    let movedNodes = 0;
    let resolvedOverlaps = 0;

    // 1. Anchor fixed terrain nodes in place first, snapping any legacy <=10px grid remainder
    //    so ore vein outputs always sit on exact 20n+10 belt lanes.
    for (const n of current.nodes) {
      if (isFixedTerrainBuilding(n.data.buildingId)) {
        const snapped = snapPointToCanvasGrid(n.position);
        const nextTerrain =
          snapped.x !== n.position.x || snapped.y !== n.position.y
            ? { ...n, position: snapped }
            : n;
        if (nextTerrain !== n) {
          movedNodes += 1;
        }
        placedNodes.push(nextTerrain);
        nextById.set(n.id, nextTerrain);
      }
    }

    // 2. Align paired underground tunnels coaxially onto 20px grid
    const handledTunnelIds = new Set<string>();
    for (const n of current.nodes) {
      if (n.data.buildingId !== 'underground_tunnel' || handledTunnelIds.has(n.id)) {
        continue;
      }
      const partner = n.data.tunnelPairId
        ? nodeById.get(n.data.tunnelPairId)
        : undefined;

      if (partner && partner.data.buildingId === 'underground_tunnel') {
        const entry = n.data.tunnelRole === 'exit' ? partner : n;
        const exit = n.data.tunnelRole === 'exit' ? n : partner;
        handledTunnelIds.add(entry.id);
        handledTunnelIds.add(exit.id);

        const rot = (entry.data.rotation ?? 0) as NodeRotation;
        const dir = getRotationUnitVector(rot);
        const snappedEntry = snapPointToCanvasGrid(entry.position);
        const rawSpan =
          dir.x !== 0
            ? (exit.position.x - entry.position.x) * dir.x
            : (exit.position.y - entry.position.y) * dir.y;
        const span = Math.max(MIN_TUNNEL_SPAN, snapToCanvasGrid(rawSpan));
        const snappedExit = snapPointToCanvasGrid({
          x: snappedEntry.x + dir.x * span,
          y: snappedEntry.y + dir.y * span,
        });

        const nextEntry: Node<FactoryNodeData> = {
          ...entry,
          type: 'tunnelPortal',
          position: snappedEntry,
          data: { ...entry.data, rotation: rot },
        };
        const nextExit: Node<FactoryNodeData> = {
          ...exit,
          type: 'tunnelPortal',
          position: snappedExit,
          data: { ...exit.data, rotation: rot },
        };

        if (
          snappedEntry.x !== entry.position.x ||
          snappedEntry.y !== entry.position.y ||
          entry.type !== 'tunnelPortal'
        ) {
          movedNodes += 1;
        }
        if (
          snappedExit.x !== exit.position.x ||
          snappedExit.y !== exit.position.y ||
          exit.type !== 'tunnelPortal' ||
          exit.data.rotation !== rot
        ) {
          movedNodes += 1;
        }

        placedNodes.push(nextEntry, nextExit);
        nextById.set(entry.id, nextEntry);
        nextById.set(exit.id, nextExit);
      } else {
        handledTunnelIds.add(n.id);
        const snapped = snapPointToCanvasGrid(n.position);
        const nextNode: Node<FactoryNodeData> = {
          ...n,
          type: 'tunnelPortal',
          position: snapped,
        };
        if (
          snapped.x !== n.position.x ||
          snapped.y !== n.position.y ||
          n.type !== 'tunnelPortal'
        ) {
          movedNodes += 1;
        }
        placedNodes.push(nextNode);
        nextById.set(n.id, nextNode);
      }
    }

    // 3. Snap all remaining movable buildings & belt junctions to 20px grid,
    //    separating any overlapping legacy nodes to the nearest clean grid slot.
    for (const n of current.nodes) {
      if (nextById.has(n.id)) continue;

      const snapped = snapPointToCanvasGrid(n.position);
      let finalPos = snapped;

      if (n.data.buildingId !== 'belt_junction') {
        const check = canPlaceSingleNodeAt(placedNodes, n.data, snapped);
        if (!check.ok) {
          const freePos = findNearestFreeNodePosition({
            existingNodes: placedNodes,
            data: n.data,
            preferredPos: snapped,
          });
          if (freePos) {
            finalPos = freePos;
            resolvedOverlaps += 1;
          }
        }
      }

      const desiredType = getCanvasNodeType(n.data.buildingId);
      const nextNode: Node<FactoryNodeData> = {
        ...n,
        type: desiredType,
        position: finalPos,
      };
      if (finalPos.x !== n.position.x || finalPos.y !== n.position.y) {
        movedNodes += 1;
      }
      placedNodes.push(nextNode);
      nextById.set(n.id, nextNode);
    }

    const nextNodes = current.nodes.map((n) => nextById.get(n.id) ?? n);

    // 4. Snap custom belt waypoints to 20n+10 belt lanes
    let snappedEdges = 0;
    const nextEdges = current.edges.map((e) => {
      const wps = e.data?.waypoints;
      if (!wps || wps.length === 0) return e;
      const snappedWps = wps.map((wp) => snapPointToBeltLane(wp));
      const changed = snappedWps.some(
        (wp, idx) => wp.x !== wps[idx].x || wp.y !== wps[idx].y,
      );
      if (!changed) return e;
      snappedEdges += 1;
      return {
        ...e,
        data: {
          ...e.data!,
          waypoints: snappedWps,
        },
      };
    });

    if (movedNodes === 0 && snappedEdges === 0) {
      return { movedNodes: 0, resolvedOverlaps: 0, snappedEdges: 0 };
    }

    set((s) => {
      const nextRev = s.revision + 1;
      return {
        graphs: {
          ...s.graphs,
          [boardId]: {
            ...current,
            nodes: nextNodes,
            edges: nextEdges,
          },
        },
        revision: nextRev,
        skipSimPatchRevision: nextRev,
      };
    });

    return { movedNodes, resolvedOverlaps, snappedEdges };
  },

  packNodesToBlueprint: (nodeIds, name, code) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) return { ok: false, error: '当前画布不存在。' };

    const selectedSet = new Set(nodeIds);
    const selectedNodes = current.nodes.filter((n) => selectedSet.has(n.id));
    if (selectedNodes.length < 2) {
      return { ok: false, error: '请至少框选 2 个加工或物流节点后再封装子模块。' };
    }

    for (const n of selectedNodes) {
      if (
        n.data.buildingId === 'ore_vein' ||
        n.data.buildingId === 'landing_pod' ||
        n.data.buildingId === 'blueprint_module' ||
        n.data.buildingId === 'orbital_collector'
      ) {
        return {
          ok: false,
          error: `无法封装 [${BUILDINGS_BY_ID[n.data.buildingId].code}] ${n.data.label}：仅支持封装常规加工、物流或发电节点。`,
        };
      }
      if (n.data.buildingId === 'underground_tunnel') {
        if (!n.data.tunnelPairId || !selectedSet.has(n.data.tunnelPairId)) {
          return {
            ok: false,
            error: `无法封装孤立的地下隧道 [${n.data.tunnelCode ?? n.data.label}]：请将成对的入地口与出地口一并框选。`,
          };
        }
      }
    }

    // Compute bounding box centroid for placement and relative internal coordinates
    const minX = Math.min(...selectedNodes.map((n) => n.position.x));
    const minY = Math.min(...selectedNodes.map((n) => n.position.y));
    const avgX =
      selectedNodes.reduce((acc, n) => acc + n.position.x, 0) /
      selectedNodes.length;
    const avgY =
      selectedNodes.reduce((acc, n) => acc + n.position.y, 0) /
      selectedNodes.length;

    const internalNodes: BlueprintInternalNode[] = selectedNodes.map((n) => {
      const clonedData = structuredClone(n.data);
      if (
        clonedData.buildingId === 'planetary_logistics_station' ||
        clonedData.buildingId === 'interstellar_logistics_station'
      ) {
        clonedData.droneCount = 0;
        if (clonedData.buildingId === 'interstellar_logistics_station') {
          clonedData.vesselCount = 0;
        }
      }
      return {
        id: n.id,
        position: {
          x: Math.round(n.position.x - minX),
          y: Math.round(n.position.y - minY),
        },
        data: clonedData,
      };
    });

    const internalEdges: BlueprintInternalEdge[] = [];
    const incomingBoundaryEdges: Edge<EngineeringEdgeData>[] = [];
    const outgoingBoundaryEdges: Edge<EngineeringEdgeData>[] = [];
    const unaffectedEdges: Edge<EngineeringEdgeData>[] = [];

    for (const edge of current.edges) {
      const srcIn = selectedSet.has(edge.source);
      const tgtIn = selectedSet.has(edge.target);
      if (srcIn && tgtIn) {
        const beltTier: BeltTier = edge.data?.beltTier ?? 1;
        const billedSegments =
          edge.data?.billedSegments === 0
            ? 0
            : Math.max(1, edge.data?.billedSegments ?? 1);
        const paidCost =
          billedSegments > 0
            ? edge.data?.paidCost && Object.keys(edge.data.paidCost).length > 0
              ? structuredClone(edge.data.paidCost)
              : computeBeltBuildCost(beltTier, billedSegments)
            : {};
        internalEdges.push({
          id: edge.id,
          source: edge.source,
          sourceHandle: edge.sourceHandle ?? 'out-0',
          target: edge.target,
          targetHandle: edge.targetHandle ?? 'in-0',
          beltTier,
          ...(edge.data?.sorterTier !== undefined
            ? { sorterTier: edge.data.sorterTier }
            : {}),
          ...(edge.data?.sorterCount !== undefined
            ? { sorterCount: edge.data.sorterCount }
            : {}),
          ...(edge.data?.sorterPaidCost
            ? { sorterPaidCost: structuredClone(edge.data.sorterPaidCost) }
            : {}),
          ...(edge.data?.isUnderground ? { isUnderground: true } : {}),
          ...(edge.data?.waypoints && edge.data.waypoints.length > 0
            ? {
                waypoints: edge.data.waypoints.map((wp) => ({
                  x: Math.round(wp.x - minX),
                  y: Math.round(wp.y - minY),
                })),
              }
            : {}),
          billedSegments,
          paidCost,
        });
      } else if (!srcIn && tgtIn) {
        incomingBoundaryEdges.push(edge);
      } else if (srcIn && !tgtIn) {
        outgoingBoundaryEdges.push(edge);
      } else {
        unaffectedEdges.push(edge);
      }
    }

    // Collect exposed external input & output ports (both boundary-connected and open ports on internal nodes)
    const internalTargetOccupied = new Set(
      internalEdges.map((e) => `${e.target}::${e.targetHandle ?? 'in-0'}`),
    );
    const internalSourceOccupied = new Set(
      internalEdges.map((e) => `${e.source}::${e.sourceHandle ?? 'out-0'}`),
    );

    const inputPorts: BlueprintPortMapping[] = [];
    const outputPorts: BlueprintPortMapping[] = [];
    const inputLookup = new Map<string, string>();
    const outputLookup = new Map<string, string>();

    for (const n of selectedNodes) {
      const ports = getNodePorts(n.data);
      const isSpareReagentPort = (portId: string): boolean => {
        if (n.data.buildingId !== 'spray_coater' || portId === 'in-0') return false;
        const isFed = (id: string) =>
          current.edges.some((e) => e.target === n.id && e.targetHandle === id);
        return !isFed(portId) && (portId === 'in-2' || isFed('in-2'));
      };
      for (const p of ports.inputs) {
        const key = `${n.id}::${p.id}`;
        if (!internalTargetOccupied.has(key) && !isSpareReagentPort(p.id)) {
          const handleId = `in-${inputPorts.length}`;
          inputPorts.push({
            handleId,
            label: `${p.label}`,
            internalNodeId: n.id,
            internalHandleId: p.id,
            itemId: p.itemId,
            kind: p.kind,
          });
          inputLookup.set(key, handleId);
        }
      }
      for (const p of ports.outputs) {
        const key = `${n.id}::${p.id}`;
        if (!internalSourceOccupied.has(key)) {
          const handleId = `out-${outputPorts.length}`;
          outputPorts.push({
            handleId,
            label: `${p.label}`,
            internalNodeId: n.id,
            internalHandleId: p.id,
            itemId: p.itemId,
            kind: p.kind,
          });
          outputLookup.set(key, handleId);
        }
      }
    }

    // Sum total build cost (buildings + internal belts) & base power
    let buildCost: MaterialCost = {};
    let totalBasePowerKw = 0;
    for (const n of internalNodes) {
      const def = BUILDINGS_BY_ID[n.data.buildingId];
      totalBasePowerKw += def.powerKw * Math.max(1, n.data.stackCount || 1);
      buildCost = mergeMaterialCosts(buildCost, computeNodeTotalBuildCost(n.data));
    }
    for (const ie of internalEdges) {
      if (ie.paidCost) {
        buildCost = mergeMaterialCosts(buildCost, ie.paidCost);
      }
      if (ie.sorterPaidCost) {
        buildCost = mergeMaterialCosts(buildCost, ie.sorterPaidCost);
      }
    }

    const templateId = nextId('bptpl');
    const cleanCode = (code.trim().toUpperCase() || 'MOD').slice(0, 4);
    const cleanName = name.trim() || `子模块 #${state.savedBlueprints.length + 1}`;

    const spec: BlueprintModuleSpec = {
      templateId,
      name: cleanName,
      code: cleanCode,
      internalNodes,
      internalEdges,
      inputPorts,
      outputPorts,
      buildCost,
      totalBasePowerKw,
    };

    const bpNodeId = nextId('bp');
    const bpNode: Node<FactoryNodeData> = {
      id: bpNodeId,
      type: 'factoryNode',
      position: { x: Math.round(avgX), y: Math.round(avgY) },
      selected: true,
      data: {
        buildingId: 'blueprint_module',
        label: cleanName,
        enabled: true,
        stackCount: 1,
        blueprint: spec,
      },
    };

    const rewiredIncoming: Edge<EngineeringEdgeData>[] = [];
    for (const edge of incomingBoundaryEdges) {
      const key = `${edge.target}::${edge.targetHandle ?? 'in-0'}`;
      const mappedHandle = inputLookup.get(key);
      if (mappedHandle) {
        rewiredIncoming.push({
          ...edge,
          target: bpNodeId,
          targetHandle: mappedHandle,
        });
      }
    }

    const rewiredOutgoing: Edge<EngineeringEdgeData>[] = [];
    for (const edge of outgoingBoundaryEdges) {
      const key = `${edge.source}::${edge.sourceHandle ?? 'out-0'}`;
      const mappedHandle = outputLookup.get(key);
      if (mappedHandle) {
        rewiredOutgoing.push({
          ...edge,
          source: bpNodeId,
          sourceHandle: mappedHandle,
        });
      }
    }

    const remainingNodes = current.nodes
      .filter((n) => !selectedSet.has(n.id))
      .map((n) => ({ ...n, selected: false }));

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: [...remainingNodes, bpNode],
          edges: [...unaffectedEdges, ...rewiredIncoming, ...rewiredOutgoing],
        },
      },
      savedBlueprints: [...s.savedBlueprints, structuredClone(spec)],
      selectedNodeId: bpNode.id,
      selectedEdgeId: null,
      revision: s.revision + 1,
    }));

    return { ok: true, node: bpNode };
  },

  unpackBlueprintNode: (nodeId) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) return false;

    const bpNode = current.nodes.find((n) => n.id === nodeId);
    if (!bpNode || bpNode.data.buildingId !== 'blueprint_module' || !bpNode.data.blueprint) {
      return false;
    }

    const bp = bpNode.data.blueprint;
    const idMap = new Map<string, string>();
    for (const inner of bp.internalNodes) {
      const prefix =
        inner.data.buildingId === 'belt_junction'
          ? 'jnc'
          : inner.data.buildingId === 'underground_tunnel'
            ? inner.data.tunnelRole === 'exit'
              ? 'tun-out'
              : 'tun-in'
            : 'node';
      idMap.set(inner.id, nextId(prefix));
    }

    let tunnelSeq = current.nodes.filter(
      (n) =>
        n.data.buildingId === 'underground_tunnel' &&
        n.data.tunnelRole !== 'exit',
    ).length;
    const tunnelCodeMap = new Map<string, string>();
    for (const inner of bp.internalNodes) {
      if (
        inner.data.buildingId === 'underground_tunnel' &&
        inner.data.tunnelRole !== 'exit'
      ) {
        tunnelSeq += 1;
        const code = `T${String(tunnelSeq).padStart(2, '0')}`;
        tunnelCodeMap.set(inner.id, code);
        if (inner.data.tunnelPairId) {
          tunnelCodeMap.set(inner.data.tunnelPairId, code);
        }
      }
    }

    const restoredNodes: Node<FactoryNodeData>[] = bp.internalNodes.map((inner) => {
      const freshId = idMap.get(inner.id)!;
      const data = structuredClone(inner.data);
      if (isStorageBoxBuilding(data.buildingId)) {
        data.botCount = 0;
      }
      if (
        data.buildingId === 'planetary_logistics_station' ||
        data.buildingId === 'interstellar_logistics_station'
      ) {
        data.droneCount = 0;
        if (data.buildingId === 'interstellar_logistics_station') {
          data.vesselCount = 0;
          data.warperCount = 0;
        }
      }
      if (data.buildingId === 'underground_tunnel') {
        if (data.tunnelPairId && idMap.has(data.tunnelPairId)) {
          data.tunnelPairId = idMap.get(data.tunnelPairId);
        }
        const nextCode = tunnelCodeMap.get(inner.id);
        if (nextCode) {
          data.tunnelCode = nextCode;
          data.label =
            data.tunnelRole === 'exit'
              ? `隧道 ${nextCode} 出地`
              : `隧道 ${nextCode} 入地`;
        }
      }
      return {
        id: freshId,
        type: getCanvasNodeType(data.buildingId),
        position: snapPointToCanvasGrid({
          x: bpNode.position.x + inner.position.x,
          y: bpNode.position.y + inner.position.y,
        }),
        selected: true,
        data,
      };
    });

    const restoredInternalEdges: Edge<EngineeringEdgeData>[] = [];
    for (const ie of bp.internalEdges) {
      const src = idMap.get(ie.source);
      const tgt = idMap.get(ie.target);
      if (src && tgt) {
        const beltTier: BeltTier = ie.beltTier ?? 1;
        const hasBillingInfo =
          ie.billedSegments !== undefined || ie.paidCost !== undefined;
        const billedSegments = hasBillingInfo
          ? ie.billedSegments === 0
            ? 0
            : Math.max(1, ie.billedSegments ?? 1)
          : 0;
        const paidCost =
          billedSegments > 0
            ? ie.paidCost && Object.keys(ie.paidCost).length > 0
              ? structuredClone(ie.paidCost)
              : computeBeltBuildCost(beltTier, billedSegments)
            : {};
        const ugCode = ie.isUnderground ? tunnelCodeMap.get(ie.source) : undefined;
        restoredInternalEdges.push({
          id: nextId(ie.isUnderground ? 'edge-ug' : 'edge'),
          source: src,
          sourceHandle: ie.sourceHandle ?? 'out-0',
          target: tgt,
          targetHandle: ie.targetHandle ?? 'in-0',
          type: 'engineering',
          data: {
            beltTier,
            ...(ie.sorterTier !== undefined ? { sorterTier: ie.sorterTier } : {}),
            ...(ie.sorterCount !== undefined ? { sorterCount: ie.sorterCount } : {}),
            ...(ie.sorterPaidCost
              ? { sorterPaidCost: structuredClone(ie.sorterPaidCost) }
              : {}),
            isVeinCoupling: false,
            ...(ie.isUnderground
              ? {
                  isUnderground: true,
                  ...(ugCode ? { label: `地下 ${ugCode}` } : {}),
                }
              : {}),
            ...(ie.waypoints && ie.waypoints.length > 0
              ? {
                  waypoints: ie.waypoints.map((wp) =>
                    snapPointToBeltLane({
                      x: bpNode.position.x + wp.x,
                      y: bpNode.position.y + wp.y,
                    }),
                  ),
                }
              : {}),
            billedSegments,
            paidCost,
          },
        });
      }
    }

    const rewiredExternalEdges: Edge<EngineeringEdgeData>[] = [];
    for (const edge of current.edges) {
      if (edge.target === nodeId) {
        const port = bp.inputPorts.find(
          (p) => p.handleId === (edge.targetHandle ?? 'in-0'),
        );
        const mappedNode = port ? idMap.get(port.internalNodeId) : undefined;
        if (port && mappedNode) {
          rewiredExternalEdges.push({
            ...edge,
            target: mappedNode,
            targetHandle: port.internalHandleId,
          });
        }
      } else if (edge.source === nodeId) {
        const port = bp.outputPorts.find(
          (p) => p.handleId === (edge.sourceHandle ?? 'out-0'),
        );
        const mappedNode = port ? idMap.get(port.internalNodeId) : undefined;
        if (port && mappedNode) {
          rewiredExternalEdges.push({
            ...edge,
            source: mappedNode,
            sourceHandle: port.internalHandleId,
          });
        }
      } else {
        rewiredExternalEdges.push(edge);
      }
    }

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: [
            ...current.nodes
              .filter((n) => n.id !== nodeId)
              .map((n) => ({ ...n, selected: false })),
            ...restoredNodes,
          ],
          edges: [...rewiredExternalEdges, ...restoredInternalEdges],
        },
      },
      selectedNodeId: restoredNodes[0]?.id ?? null,
      selectedEdgeId: null,
      revision: s.revision + 1,
    }));

    return true;
  },

  deleteSavedBlueprint: (templateId) => {
    set((s) => ({
      savedBlueprints: s.savedBlueprints.filter((b) => b.templateId !== templateId),
      revision: s.revision + 1,
    }));
  },

  clearActiveBoard: () => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) return {};

    // Keep indestructible terrain veins & landing pod, refund all destructible buildings & belts
    const keptNodes = current.nodes.filter(
      (n) => BUILDINGS_BY_ID[n.data.buildingId]?.destructible === false,
    );
    const refund = mergeMaterialCosts(
      ...current.nodes
        .filter((n) => BUILDINGS_BY_ID[n.data.buildingId]?.destructible !== false)
        .map((n) => computeNodeTotalBuildCost(n.data)),
      ...current.edges.map((e) =>
        mergeMaterialCosts(e.data?.paidCost, e.data?.sorterPaidCost),
      ),
    );

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: keptNodes,
          edges: [],
        },
      },
      selectedNodeId: null,
      selectedEdgeId: null,
      revision: s.revision + 1,
    }));

    return refund;
  },

  resetStarterPlanet: () => {
    const fresh = createStarterPlanetWorkspace();
    set((s) => ({
      boards: fresh.boards,
      activeBoardId: fresh.activeBoardId,
      graphs: fresh.graphs,
      savedBlueprints: [],
      historyByBoard: {},
      selectedNodeId: null,
      selectedEdgeId: null,
      revision: s.revision + 1,
    }));
  },

  markSaved: (lastSavedAt) => set({ lastSavedAt }),

  toEngineSnapshot: () => {
    const state = get();
    const nodes: EngineNodeDescriptor[] = [];
    const edges: EngineEdgeDescriptor[] = [];

    for (const [boardId, graph] of Object.entries(state.graphs)) {
      for (const n of graph.nodes) {
        nodes.push({
          id: n.id,
          boardId,
          buildingId: n.data.buildingId,
          enabled: n.data.enabled,
          stackCount: Math.max(1, n.data.stackCount || 1),
          veinResource: n.data.veinResource,
          veinPorts: n.data.veinPorts,
          veinYieldRate: n.data.veinYieldRate,
          veinReserve: n.data.veinReserve,
          geothermalStrength: n.data.geothermalStrength,
          minerOverclockRatio: n.data.minerOverclockRatio,
          minerDirectSupply: n.data.minerDirectSupply,
          recipeId: n.data.recipeId,
          proliferatorMode: n.data.proliferatorMode,
          labMode: n.data.labMode,
          splitterMode: n.data.splitterMode,
          splitterInputPriority: n.data.splitterInputPriority,
          splitterFilterItem: n.data.splitterFilterItem,
          monitorTargetRate: n.data.monitorTargetRate,
          monitorCondition: n.data.monitorCondition,
          storageSyncMaterials: n.data.storageSyncMaterials,
          storageRecycleOverflow: n.data.storageRecycleOverflow,
          boxLogisticsMode: n.data.boxLogisticsMode,
          boxLogisticsItem: n.data.boxLogisticsItem,
          storageLimitRatio: n.data.storageLimitRatio,
          storageOutFilter: n.data.storageOutFilter,
          portOutFilters: n.data.portOutFilters,
          logisticsSlots: n.data.logisticsSlots,
          minLoadPercent: n.data.minLoadPercent,
          collectFromOrbital: n.data.collectFromOrbital,
          botCount: n.data.botCount,
          droneCount: n.data.droneCount,
          vesselCount: n.data.vesselCount,
          warperCount: n.data.warperCount,
          exchangerMode: n.data.exchangerMode,
          receiverMode: n.data.receiverMode,
          tunnelRole: n.data.tunnelRole,
          blueprint: n.data.blueprint,
        });
      }
      for (const e of graph.edges) {
        edges.push({
          id: e.id,
          boardId,
          source: e.source,
          sourceHandle: e.sourceHandle ?? 'out-0',
          target: e.target,
          targetHandle: e.targetHandle ?? 'in-0',
          beltTier: e.data?.beltTier ?? 1,
          sorterTier: e.data?.sorterTier,
          billedSegments: e.data?.billedSegments,
          isUnderground: e.data?.isUnderground,
          isVeinCoupling: e.data?.isVeinCoupling,
        });
      }
    }

    const boardStarSystems: Record<string, StarSystemId> = {};
    const boards = state.boards.map((b) => {
      const starSystem = b.starSystem ?? getStarSystemForBoard(b.id);
      boardStarSystems[b.id] = starSystem;
      return {
        id: b.id,
        planetKind: b.planetKind,
        solarMultiplier: b.solarMultiplier,
        starSystem,
      };
    });

    return {
      activeBoardId: state.activeBoardId,
      boards,
      boardStarSystems,
      nodes,
      edges,
    };
  },

  toSavePayload: (engineState) => {
    const state = get();
    return {
      boards: state.boards,
      activeBoardId: state.activeBoardId,
      graphs: state.graphs,
      savedBlueprints: state.savedBlueprints,
      engineState,
    };
  },

  hydrateFromSave: (payload, meta) => {
    const normalizedGraphs: Record<string, BoardGraphState> = {};
    for (const [bId, graph] of Object.entries(payload.graphs)) {
      normalizedGraphs[bId] = normalizeBoardNodeTypes(
        normalizeTerrainBoardGraph(graph),
      );
    }

    const firstBoardId = payload.boards[0]?.id ?? '';
    const activeBoardId = normalizedGraphs[payload.activeBoardId]
      ? payload.activeBoardId
      : firstBoardId;

    set((s) => ({
      boards: payload.boards,
      activeBoardId,
      graphs: normalizedGraphs,
      savedBlueprints: (payload.savedBlueprints ?? []).map(
        migrateLegacyCoatersInBlueprint,
      ),
      historyByBoard: {},
      selectedNodeId: null,
      selectedEdgeId: null,
      createdAt: meta?.createdAt ?? s.createdAt,
      lastSavedAt: meta?.updatedAt ?? Date.now(),
      revision: s.revision + 1,
    }));
  },
}));
