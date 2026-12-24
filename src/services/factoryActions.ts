import type { Connection, Edge, Node } from '@xyflow/react';
import {
  beltLaneCenterToCompactNodePos,
  buildBeltEdgeGeometry,
  computeUndergroundLegGeometry,
  inferTerminalRotationFromPoints,
  resolveNodeHandlePositionFromGraph,
  validateSurfaceBeltRoute,
} from '@/canvas/beltGeometry';
import {
  CANVAS_GRID_SIZE,
  COMPACT_BELT_NODE_SIZE,
  DEFAULT_TUNNEL_SPAN,
  SPRAY_COATER_LENGTH,
  canPlaceSingleNodeAt,
  canPlaceTunnelPairAt,
  findNearestFreeGroupOffset,
  findNearestFreeNodePosition,
  getNodeSpatialIndex,
  getRotationUnitVector,
  snapPointToBeltLane,
  snapPointToCanvasGrid,
} from '@/canvas/layoutCollision';
import {
  findSprayCoaterBeltSlot,
  migrateLegacyCoatersInBlueprint,
  type SprayCoaterBeltSlot,
} from '@/canvas/sprayCoater';
import { toast } from '@/components/ui';
import {
  BELT_SPECS,
  computeBeltBuildCost,
  computeBeltSegmentsFromLength,
  computeBeltTransitionDelta,
  type BeltTier,
} from '@/data/belts';
import {
  BUILDINGS_BY_ID,
  computeBuildingTransitionDelta,
  getBuildingPlacementCost,
  getBuildingUpgradeChain,
  type BuildingId,
  type MaterialCost,
} from '@/data/buildings';
import {
  BACKPACK_SLOT_LIMIT,
  BUILDING_BAG_SLOT_LIMIT,
  ITEMS_BY_ID,
  SOLID_ORE_IDS,
  STORAGE_SLOTS_PER_STACK,
  calcPartitionedSlotHeadroom,
  getStorageSlotsPerStack,
  isBuildingItem,
  isResearchMatrix,
  type ItemId,
} from '@/data/items';
import {
  getNodePorts,
  isVeinCouplingBuildingPair,
  validateConnection,
} from '@/data/ports';
import { RECIPES_BY_ID, planRecursiveHandCraft, type RecipeId } from '@/data/recipes';
import {
  SORTER_SPECS,
  computeSorterBuildCost,
  computeSorterTransitionDelta,
  countEdgeSorters,
  type SorterTier,
} from '@/data/sorters';
import {
  BLUE_GIANT_BOARD_ID,
  GAS_GIANT_BOARD_ID,
  ICE_GIANT_BOARD_ID,
} from '@/data/starterPlanet';
import {
  MAX_RESEARCH_QUEUE,
  TECH_BY_ID,
  TECH_TREE_LIST,
  buildEnqueuedResearchQueue,
  canResearchTech,
  getMaxBeltTier,
  getMaxSorterTier,
  getMaxStackCount,
  getRequiredTechForBuilding,
  getRequiredTechForRecipe,
  getUnlockedBuildings,
  getUnlockedRecipes,
  isReceiverPhotonUnlocked,
  removeTechAndDependentsFromQueue,
  reorderResearchQueue,
  type TechId,
} from '@/data/techTree';
import { ApiError } from '@/services/api/authApi';
import {
  createSaveSlot,
  fetchNeighborSave,
  fetchSaveSlot,
  fetchSaveSlots,
  overwriteSaveSlot,
  uploadMySave,
  type SaveSlotMeta,
} from '@/services/api/savesApi';
import { engineClient } from '@/services/engineClient';
import {
  clearWorkspaceFromIndexedDB,
  createSaveEnvelope,
  downloadSaveEnvelopeJson,
  getLocalDirtyGeneration,
  markCloudSyncConfirmed,
  migrateAndValidateEnvelope,
  saveWorkspaceToIndexedDB,
  withCloudSyncLock,
  type WorkspaceSavePayload,
} from '@/services/persistence';
import {
  canAffordMaterialCost,
  computeGraphTotalBuildCost,
  computeNodeTotalBuildCost,
  computeSaveSummary,
  mergeMaterialCosts,
  negateMaterialCost,
  registerBeforeLogoutHandler,
  useAuthStore,
  useGraphStore,
  usePreferencesStore,
  useRuntimeStore,
} from '@/stores';
import type {
  BeltWaypoint,
  BlueprintInternalEdge,
  BlueprintInternalNode,
  BlueprintModuleSpec,
  BlueprintPortMapping,
  DysonShellLayerConfig,
  EngineeringEdgeData,
  FactoryNodeData,
  NodeRotation,
  ProliferatorMode,
  SplitterInputPriority,
  StarSystemId,
} from '@/types';

const COPIED_BLUEPRINTS_STORAGE_KEY = 'dsp-studio:copied-blueprints';

interface GraphClipboard {
  nodes: Node<FactoryNodeData>[];
  edges: Edge<EngineeringEdgeData>[];
  pasteCount: number;
}

let graphClipboard: GraphClipboard | null = null;

function isActiveBoardGasGiant(): boolean {
  const state = useGraphStore.getState();
  const board = state.boards.find((b) => b.id === state.activeBoardId);
  return (
    board?.planetKind === 'gas_giant' ||
    board?.planetKind === 'ice_giant' ||
    state.activeBoardId === GAS_GIANT_BOARD_ID ||
    state.activeBoardId === ICE_GIANT_BOARD_ID
  );
}

function checkPlanetPlacementRule(buildingId: BuildingId): boolean {
  if (isActiveBoardGasGiant()) {
    if (buildingId !== 'orbital_collector') {
      toast.warning('气态/冰巨星无固态陆地，仅可部署 [ORB] 轨道采集器');
      return false;
    }
    return true;
  }

  if (buildingId === 'orbital_collector') {
    toast.warning('轨道采集器仅可部署于气态巨星或冰巨星', {
      description: '请先切换至 [04] 环带气态巨星或 [07] 环带冰巨星画布后再部署 [ORB] 轨道采集器。',
    });
    return false;
  }
  return true;
}

function formatMaterialSummary(
  cost: Partial<Record<ItemId, number>>,
): string {
  return Object.entries(cost)
    .filter(([, amt]) => typeof amt === 'number' && amt > 0)
    .map(([id, amt]) => `${ITEMS_BY_ID[id as ItemId]?.name ?? id}×${amt}`)
    .join('、');
}

export function applyMaterialDelta(
  deltas: Partial<Record<ItemId, number>>,
): void {
  if (Object.keys(deltas).length === 0) return;
  useRuntimeStore.getState().applyOptimisticMaterialDelta(deltas);
  engineClient.send({ type: 'ADJUST_MATERIALS', deltas });
}

export function tryPlaceUndergroundTunnelPair(
  position?: { x: number; y: number },
  rotation: NodeRotation = 0,
): boolean {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('当前处于只读观摩模式', {
      description: '请先返回自己的母星再建造地下隧道。',
    });
    return false;
  }

  if (!checkPlanetPlacementRule('underground_tunnel')) {
    return false;
  }

  const runtimeGlobal = useRuntimeStore.getState().global;
  const unlocked = getUnlockedBuildings(runtimeGlobal.unlockedTechIds);
  if (!unlocked.has('underground_tunnel')) {
    toast.warning('地下隧道尚未解锁');
    return false;
  }

  const graphState = useGraphStore.getState();
  const activeGraph = graphState.graphs[graphState.activeBoardId] ?? {
    nodes: [],
    edges: [],
  };
  const dir = getRotationUnitVector(rotation);

  let entryPos: { x: number; y: number };
  let exitPos: { x: number; y: number };

  if (position) {
    entryPos = snapPointToCanvasGrid(position);
    exitPos = snapPointToCanvasGrid({
      x: entryPos.x + dir.x * DEFAULT_TUNNEL_SPAN,
      y: entryPos.y + dir.y * DEFAULT_TUNNEL_SPAN,
    });
    const check = canPlaceTunnelPairAt({
      existingNodes: activeGraph.nodes,
      existingEdges: activeGraph.edges,
      entryPos,
      exitPos,
      rotation,
    });
    if (!check.ok) {
      toast.warning('禁止放置地下隧道', { description: check.reason });
      return false;
    }
    entryPos = check.entryPos;
    exitPos = check.exitPos;
  } else {
    let found: { entryPos: { x: number; y: number }; exitPos: { x: number; y: number } } | null = null;
    for (let row = 0; row < 20 && !found; row++) {
      for (let col = 0; col < 6 && !found; col++) {
        const candEntry = snapPointToCanvasGrid({
          x: 400 + col * 280,
          y: 180 + row * 60,
        });
        const candExit = snapPointToCanvasGrid({
          x: candEntry.x + dir.x * DEFAULT_TUNNEL_SPAN,
          y: candEntry.y + dir.y * DEFAULT_TUNNEL_SPAN,
        });
        const check = canPlaceTunnelPairAt({
          existingNodes: activeGraph.nodes,
          existingEdges: activeGraph.edges,
          entryPos: candEntry,
          exitPos: candExit,
          rotation,
        });
        if (check.ok) {
          found = { entryPos: check.entryPos, exitPos: check.exitPos };
        }
      }
    }
    if (!found) {
      toast.warning('禁止放置地下隧道', {
        description: '当前区域无可用空位，请拖到空白网格区域再放置。',
      });
      return false;
    }
    entryPos = found.entryPos;
    exitPos = found.exitPos;
  }

  const maxTier = getMaxBeltTier(runtimeGlobal.unlockedTechIds);
  const preferredTier = usePreferencesStore.getState().activeBeltTier;
  const beltTier = Math.min(preferredTier, maxTier) as BeltTier;

  const housingCost = getBuildingPlacementCost('underground_tunnel', 1);
  const spanPx = Math.hypot(exitPos.x - entryPos.x, exitPos.y - entryPos.y);
  const defaultSpanSegments = computeBeltSegmentsFromLength(spanPx);
  const beltCost = computeBeltBuildCost(beltTier, defaultSpanSegments);
  const totalCost = mergeMaterialCosts(housingCost, beltCost);

  const afford = canAffordMaterialCost(runtimeGlobal.warehouse, totalCost, 1);
  if (!afford.ok) {
    toast.warning('建筑栏成品不足，无法部署地下隧道', {
      description: `缺少：${formatMaterialSummary(afford.missing)}（可在制造台生产或手动合成）`,
    });
    return false;
  }

  applyMaterialDelta(negateMaterialCost(totalCost, 1));
  const { entry } = useGraphStore
    .getState()
    .addUndergroundTunnelPair(
      entryPos,
      beltTier,
      defaultSpanSegments,
      beltCost,
      { exitPosition: exitPos, rotation },
    );
  toast.success('已成对部署地下隧道', {
    description: `${entry.data.tunnelCode ?? 'TUN'} · ${BELT_SPECS[beltTier].name}（单拖端点伸缩长度 / 框选双口整体平移）`,
  });
  return true;
}

export function tryPlaceBuilding(
  buildingId: BuildingId,
  position?: { x: number; y: number },
): boolean {
  if (buildingId === 'underground_tunnel') {
    return tryPlaceUndergroundTunnelPair(position);
  }

  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('当前处于只读观摩模式', {
      description: '请先返回自己的母星再建造新设施。',
    });
    return false;
  }

  if (!checkPlanetPlacementRule(buildingId)) {
    return false;
  }

  const runtimeGlobal = useRuntimeStore.getState().global;
  const unlocked = getUnlockedBuildings(runtimeGlobal.unlockedTechIds);
  if (!unlocked.has(buildingId)) {
    const reqTech = getRequiredTechForBuilding(buildingId);
    toast.warning('建筑尚未解锁', {
      description: reqTech ? `请先研究科技：${reqTech.name}` : '请先解锁前置科技。',
    });
    return false;
  }

  const def = BUILDINGS_BY_ID[buildingId];
  const graphState = useGraphStore.getState();
  const activeGraph = graphState.graphs[graphState.activeBoardId] ?? {
    nodes: [],
    edges: [],
  };
  const previewData: FactoryNodeData = {
    buildingId,
    label: def.name,
    enabled: true,
    stackCount: 1,
  };

  let targetPos: { x: number; y: number };
  let beltSlot: SprayCoaterBeltSlot | null = null;
  if (buildingId === 'spray_coater' && position) {
    const drop = findSprayCoaterBeltSlot({
      nodes: activeGraph.nodes,
      edges: activeGraph.edges,
      center: {
        x: position.x + SPRAY_COATER_LENGTH / 2,
        y: position.y + COMPACT_BELT_NODE_SIZE / 2,
      },
    });
    if (drop && !drop.ok) {
      toast.warning('喷涂机装不到这里', { description: drop.reason });
      return false;
    }
    beltSlot = drop;
  }
  if (beltSlot) {
    targetPos = beltSlot.position;
  } else if (position) {
    const check = canPlaceSingleNodeAt(activeGraph.nodes, previewData, position);
    if (!check.ok) {
      toast.warning('禁止放置设施', { description: check.reason });
      return false;
    }
    targetPos = check.snapped;
  } else {
    const free = findNearestFreeNodePosition({
      existingNodes: activeGraph.nodes,
      data: previewData,
      preferredPos: { x: 400, y: 140 },
    });
    if (!free) {
      toast.warning('禁止放置设施', {
        description: '当前画布附近无可用空位，请将建筑拖拽至空白区域。',
      });
      return false;
    }
    targetPos = free;
  }

  const placementCost = getBuildingPlacementCost(buildingId, 1);
  const afford = canAffordMaterialCost(runtimeGlobal.warehouse, placementCost, 1);
  if (!afford.ok) {
    toast.warning('建筑成品库存不足', {
      description: `缺少：${formatMaterialSummary(afford.missing)}（可在左侧建筑栏快捷手搓，或在制造台量产后用小飞机自动补货）`,
    });
    return false;
  }

  if (beltSlot) {
    const coater = graphState.insertSprayCoaterOnEdge(beltSlot);
    if (!coater) return false;
    applyMaterialDelta(negateMaterialCost(placementCost, 1));
    toast.success('喷涂机已接入传送带', {
      description: '把增产剂接到它侧面的任一端口即可开始喷涂',
    });
    return true;
  }

  applyMaterialDelta(negateMaterialCost(placementCost, 1));
  const node = useGraphStore.getState().addBuildingNode(buildingId, targetPos);
  toast.success('已部署设施', {
    description: `[${def.code}] ${node.data.label}`,
  });
  return true;
}

export function tryConnectBelt(
  connection: Connection,
  options?: { waypoints?: BeltWaypoint[] },
): boolean {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式禁止修改传送带');
    return false;
  }

  const graphState = useGraphStore.getState();
  const activeGraph = graphState.graphs[graphState.activeBoardId];
  if (!activeGraph || !connection.source || !connection.target) {
    return false;
  }

  const validation = validateConnection(
    {
      source: connection.source,
      sourceHandle: connection.sourceHandle,
      target: connection.target,
      targetHandle: connection.targetHandle,
    },
    activeGraph.nodes,
    activeGraph.edges,
  );
  if (!validation.valid) {
    toast.warning('传送带连接被拒绝', { description: validation.reason });
    return false;
  }

  const srcNode = activeGraph.nodes.find((n) => n.id === connection.source);
  const tgtNode = activeGraph.nodes.find((n) => n.id === connection.target);
  const isVein = isVeinCouplingBuildingPair(
    srcNode?.data.buildingId,
    tgtNode?.data.buildingId,
  );

  if (isVein) {
    const res = graphState.onConnect(connection, {
      beltTier: 1,
      isVeinCoupling: true,
      billedSegments: 0,
      paidCost: {},
    });
    if (!res.ok && res.reason) {
      toast.warning('矿脉连接失败', { description: res.reason });
      return false;
    }
    return true;
  }

  const isUnderground =
    connection.sourceHandle === 'ug-out' && connection.targetHandle === 'ug-in';

  const snappedWaypoints =
    !isUnderground && options?.waypoints && options.waypoints.length > 0
      ? options.waypoints.map((wp) => snapPointToBeltLane(wp))
      : undefined;

  let routedLengthPx: number | null = null;
  if (!isUnderground && srcNode && tgtNode) {
    const startHandle = resolveNodeHandlePositionFromGraph(
      srcNode,
      'source',
      connection.sourceHandle,
    );
    const endHandle = resolveNodeHandlePositionFromGraph(
      tgtNode,
      'target',
      connection.targetHandle,
    );
    const geom = buildBeltEdgeGeometry(startHandle, endHandle, snappedWaypoints);
    routedLengthPx = geom.totalLen;

    const routeCheck = validateSurfaceBeltRoute({
      points: geom.points,
      nodes: activeGraph.nodes,
      edges: activeGraph.edges,
      sourceNodeId: srcNode.id,
      targetNodeId: tgtNode.id,
    });
    if (!routeCheck.ok) {
      toast.warning('禁止铺设传送带', {
        description:
          routeCheck.reason ??
          '传送带不能压过建筑卡片或与其他传送带交叉叠放，请手动绕行或使用地下隧道。',
      });
      return false;
    }
  }

  const runtimeGlobal = useRuntimeStore.getState().global;
  const maxUnlockedTier = getMaxBeltTier(runtimeGlobal.unlockedTechIds);
  const preferredTier = usePreferencesStore.getState().activeBeltTier;
  const beltTier = Math.min(preferredTier, maxUnlockedTier) as BeltTier;

  const maxUnlockedSorterTier = getMaxSorterTier(runtimeGlobal.unlockedTechIds);
  const preferredSorterTier = usePreferencesStore.getState().activeSorterTier;
  const sorterTier = Math.min(
    preferredSorterTier,
    maxUnlockedSorterTier,
  ) as SorterTier;

  const sorterEndpoints = countEdgeSorters({
    sourceBuildingId: srcNode?.data.buildingId,
    targetBuildingId: tgtNode?.data.buildingId,
    sourceHandle: connection.sourceHandle,
    targetHandle: connection.targetHandle,
    isUnderground,
    sourceBlueprint: srcNode?.data.blueprint,
    targetBlueprint: tgtNode?.data.blueprint,
  });
  const sorterCount = sorterEndpoints.count;
  const sorterCost = computeSorterBuildCost(sorterTier, sorterCount);

  const distPx =
    routedLengthPx ??
    (srcNode && tgtNode
      ? Math.abs(tgtNode.position.x - srcNode.position.x) +
        Math.abs(tgtNode.position.y - srcNode.position.y)
      : 160);
  const segments = computeBeltSegmentsFromLength(distPx);
  const beltCost = computeBeltBuildCost(beltTier, segments);
  const totalCost = mergeMaterialCosts(beltCost, sorterCost);

  const afford = canAffordMaterialCost(runtimeGlobal.warehouse, totalCost, 1);
  if (!afford.ok) {
    const sorterSuffix =
      sorterCount > 0
        ? ` + ${SORTER_SPECS[sorterTier].shortLabel}×${sorterCount}`
        : '';
    toast.warning(
      `背包材料不足，无法铺设 ${BELT_SPECS[beltTier].name} (${segments} 组${sorterSuffix})`,
      {
        description: `缺少：${formatMaterialSummary(afford.missing)}`,
      },
    );
    return false;
  }

  const res = graphState.onConnect(connection, {
    beltTier,
    sorterTier,
    sorterCount,
    sorterPaidCost: sorterCost,
    billedSegments: segments,
    paidCost: beltCost,
    isVeinCoupling: false,
    waypoints: snappedWaypoints,
  });
  if (!res.ok) {
    if (res.reason) toast.warning('传送带连接被拒绝', { description: res.reason });
    return false;
  }

  applyMaterialDelta(negateMaterialCost(totalCost, 1));
  return true;
}

export function tryUpdateEdgeWaypoints(
  edgeId: string,
  waypoints: BeltWaypoint[] | undefined,
): boolean {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式禁止修改传送带走线');
    return false;
  }

  const graphState = useGraphStore.getState();
  const activeGraph = graphState.graphs[graphState.activeBoardId];
  const edge = activeGraph?.edges.find((e) => e.id === edgeId);
  if (!activeGraph || !edge) return false;
  if (edge.data?.isUnderground || edge.data?.isVeinCoupling) {
    return false;
  }

  const srcNode = activeGraph.nodes.find((n) => n.id === edge.source);
  const tgtNode = activeGraph.nodes.find((n) => n.id === edge.target);
  if (!srcNode || !tgtNode) return false;

  const snapped =
    waypoints && waypoints.length > 0
      ? waypoints.map((wp) => snapPointToBeltLane(wp))
      : undefined;

  const startHandle = resolveNodeHandlePositionFromGraph(
    srcNode,
    'source',
    edge.sourceHandle,
  );
  const endHandle = resolveNodeHandlePositionFromGraph(
    tgtNode,
    'target',
    edge.targetHandle,
  );
  const geom = buildBeltEdgeGeometry(startHandle, endHandle, snapped);
  const routeCheck = validateSurfaceBeltRoute({
    points: geom.points,
    nodes: activeGraph.nodes,
    edges: activeGraph.edges,
    sourceNodeId: srcNode.id,
    targetNodeId: tgtNode.id,
    ignoreEdgeId: edgeId,
  });
  if (!routeCheck.ok) {
    toast.warning('禁止放置拐点', {
      description: routeCheck.reason,
    });
    return false;
  }

  graphState.updateEdgeWaypoints(edgeId, snapped);
  return true;
}

/**
 * Finishes a manually laid conveyor belt halfway in open space (without connecting to a building input),
 * placing a compact 20x20 belt terminal node so the player can resume extending it later.
 */
export function tryFinishBeltHalfway(params: {
  sourceNodeId: string;
  sourceHandle: string;
  waypoints: readonly BeltWaypoint[];
  endLanePos: { x: number; y: number };
}): { ok: true; terminalNodeId: string } | { ok: false } {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式禁止铺设传送带');
    return { ok: false };
  }

  const graphState = useGraphStore.getState();
  const activeGraph = graphState.graphs[graphState.activeBoardId];
  if (!activeGraph) return { ok: false };

  const srcNode = activeGraph.nodes.find((n) => n.id === params.sourceNodeId);
  if (!srcNode) return { ok: false };
  if (srcNode.data.buildingId === 'ore_vein') {
    toast.warning('天然矿脉需先接入采矿机，不能直接拉出半截传送带');
    return { ok: false };
  }

  const srcOccupied = activeGraph.edges.some(
    (e) =>
      e.source === params.sourceNodeId &&
      (e.sourceHandle ?? 'out-0') === params.sourceHandle,
  );
  if (srcOccupied) {
    toast.warning('单口单带：该输出口已连接传送带');
    return { ok: false };
  }

  const endCenter = snapPointToBeltLane(params.endLanePos);
  const terminalPos = beltLaneCenterToCompactNodePos(endCenter);

  const previewTerminalData: FactoryNodeData = {
    buildingId: 'belt_junction',
    label: '传送带端头',
    enabled: true,
    stackCount: 1,
    rotation: 0,
  };
  const spotCheck = canPlaceSingleNodeAt(
    activeGraph.nodes,
    previewTerminalData,
    terminalPos,
  );
  if (!spotCheck.ok) {
    toast.warning('禁止在此截断传送带', { description: spotCheck.reason });
    return { ok: false };
  }

  const snappedAll = params.waypoints.map((wp) => snapPointToBeltLane(wp));
  const edgeWaypoints =
    snappedAll.length > 0 &&
    snappedAll[snappedAll.length - 1].x === endCenter.x &&
    snappedAll[snappedAll.length - 1].y === endCenter.y
      ? snappedAll.slice(0, -1)
      : snappedAll;

  const startHandle = resolveNodeHandlePositionFromGraph(
    srcNode,
    'source',
    params.sourceHandle,
  );
  const roughPts = [
    { x: startHandle.x, y: startHandle.y },
    ...edgeWaypoints,
    endCenter,
  ];
  const terminalRotation = inferTerminalRotationFromPoints(
    roughPts,
    startHandle.position,
  );

  const virtualTerminalNode: Node<FactoryNodeData> = {
    id: '__virtual_terminal__',
    type: 'beltJunction',
    position: spotCheck.snapped,
    data: {
      ...previewTerminalData,
      rotation: terminalRotation,
    },
  };
  const endHandle = resolveNodeHandlePositionFromGraph(
    virtualTerminalNode,
    'target',
    'in-0',
  );
  const geom = buildBeltEdgeGeometry(
    startHandle,
    endHandle,
    edgeWaypoints.length > 0 ? edgeWaypoints : undefined,
  );

  if (geom.totalLen < 12) {
    toast.warning('传送带长度过短，请再拉远至少 1 格');
    return { ok: false };
  }

  const routeCheck = validateSurfaceBeltRoute({
    points: geom.points,
    nodes: activeGraph.nodes,
    edges: activeGraph.edges,
    sourceNodeId: srcNode.id,
  });
  if (!routeCheck.ok) {
    toast.warning('禁止铺设传送带', { description: routeCheck.reason });
    return { ok: false };
  }

  const runtimeGlobal = useRuntimeStore.getState().global;
  const maxUnlockedTier = getMaxBeltTier(runtimeGlobal.unlockedTechIds);
  const preferredTier = usePreferencesStore.getState().activeBeltTier;
  const beltTier = Math.min(preferredTier, maxUnlockedTier) as BeltTier;

  const maxUnlockedSorterTier = getMaxSorterTier(runtimeGlobal.unlockedTechIds);
  const preferredSorterTier = usePreferencesStore.getState().activeSorterTier;
  const sorterTier = Math.min(
    preferredSorterTier,
    maxUnlockedSorterTier,
  ) as SorterTier;

  const sorterEndpoints = countEdgeSorters({
    sourceBuildingId: srcNode.data.buildingId,
    targetBuildingId: 'belt_junction',
    sourceHandle: params.sourceHandle,
    targetHandle: 'in-0',
    isUnderground: false,
    sourceBlueprint: srcNode.data.blueprint,
  });
  const sorterCount = sorterEndpoints.count;
  const sorterCost = computeSorterBuildCost(sorterTier, sorterCount);

  const segments = computeBeltSegmentsFromLength(geom.totalLen);
  const beltCost = computeBeltBuildCost(beltTier, segments);
  const totalCost = mergeMaterialCosts(beltCost, sorterCost);

  const afford = canAffordMaterialCost(runtimeGlobal.warehouse, totalCost, 1);
  if (!afford.ok) {
    toast.warning(
      `背包材料不足，无法铺设 ${BELT_SPECS[beltTier].name} (${segments} 组)`,
      { description: `缺少：${formatMaterialSummary(afford.missing)}` },
    );
    return { ok: false };
  }

  const terminalNode = graphState.addBeltTerminalNode(
    spotCheck.snapped,
    terminalRotation,
  );
  const res = useGraphStore.getState().onConnect(
    {
      source: srcNode.id,
      sourceHandle: params.sourceHandle,
      target: terminalNode.id,
      targetHandle: 'in-0',
    },
    {
      beltTier,
      sorterTier,
      sorterCount,
      sorterPaidCost: sorterCost,
      billedSegments: segments,
      paidCost: beltCost,
      isVeinCoupling: false,
      waypoints: edgeWaypoints.length > 0 ? edgeWaypoints : undefined,
    },
  );
  if (!res.ok) {
    useGraphStore.getState().deleteNode(terminalNode.id);
    if (res.reason) toast.warning('传送带连接被拒绝', { description: res.reason });
    return { ok: false };
  }

  applyMaterialDelta(negateMaterialCost(totalCost, 1));
  toast.success('已截断并保留半截传送带', {
    description: '点击末端小方块的出口可随时继续往后铺设',
  });
  return { ok: true, terminalNodeId: terminalNode.id };
}

/**
 * Commits an underground tunnel leg while manually laying a conveyor belt (toggled with R):
 * atomically lays the ground prefix belt + compact entry/exit tunnel portals + underground span,
 * then returns the exit portal ID so the user can seamlessly continue laying on the ground.
 */
export function tryCommitUndergroundBeltLeg(params: {
  sourceNodeId: string;
  sourceHandle: string;
  committedWaypoints: readonly BeltWaypoint[];
  cursorLanePos: { x: number; y: number };
}): { ok: true; exitNodeId: string; tunnelCode: string } | { ok: false } {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式禁止铺设地下通道');
    return { ok: false };
  }

  if (!checkPlanetPlacementRule('underground_tunnel')) {
    return { ok: false };
  }

  const runtimeGlobal = useRuntimeStore.getState().global;
  const unlocked = getUnlockedBuildings(runtimeGlobal.unlockedTechIds);
  if (!unlocked.has('underground_tunnel')) {
    const reqTech = getRequiredTechForBuilding('underground_tunnel');
    toast.warning('地下隧道尚未解锁', {
      description: reqTech ? `请先研究科技：${reqTech.name}` : undefined,
    });
    return { ok: false };
  }

  const graphState = useGraphStore.getState();
  const activeGraph = graphState.graphs[graphState.activeBoardId];
  if (!activeGraph) return { ok: false };

  const srcNode = activeGraph.nodes.find((n) => n.id === params.sourceNodeId);
  if (!srcNode) return { ok: false };
  if (srcNode.data.buildingId === 'ore_vein') {
    toast.warning('天然矿脉需先接入采矿机，不能直接下地');
    return { ok: false };
  }

  const srcOccupied = activeGraph.edges.some(
    (e) =>
      e.source === params.sourceNodeId &&
      (e.sourceHandle ?? 'out-0') === params.sourceHandle,
  );
  if (srcOccupied) {
    toast.warning('单口单带：该输出口已连接传送带');
    return { ok: false };
  }

  const startHandle = resolveNodeHandlePositionFromGraph(
    srcNode,
    'source',
    params.sourceHandle,
  );
  const leg = computeUndergroundLegGeometry({
    startHandle,
    committedWaypoints: params.committedWaypoints,
    cursorLanePos: snapPointToBeltLane(params.cursorLanePos),
  });

  // 1. Validate tunnel portals don't overlap buildings & underground span doesn't cross other tunnels
  const tunCheck = canPlaceTunnelPairAt({
    existingNodes: activeGraph.nodes,
    existingEdges: activeGraph.edges,
    entryPos: leg.entryPos,
    exitPos: leg.exitPos,
    rotation: leg.rotation,
  });
  if (!tunCheck.ok) {
    toast.warning('禁止下地跨线', { description: tunCheck.reason });
    return { ok: false };
  }

  // 2. Validate ground prefix belt (source -> entry in-0) doesn't hit buildings or surface belts
  const virtualEntryNode: Node<FactoryNodeData> = {
    id: '__virtual_tun_in__',
    type: 'tunnelPortal',
    position: tunCheck.entryPos,
    data: {
      buildingId: 'underground_tunnel',
      label: '入地口',
      enabled: true,
      stackCount: 1,
      rotation: leg.rotation,
      tunnelRole: 'entry',
    },
  };
  const entryInHandle = resolveNodeHandlePositionFromGraph(
    virtualEntryNode,
    'target',
    'in-0',
  );
  const prefixGeom = buildBeltEdgeGeometry(
    startHandle,
    entryInHandle,
    leg.prefixWaypoints.length > 0 ? leg.prefixWaypoints : undefined,
  );
  const prefixRouteCheck = validateSurfaceBeltRoute({
    points: prefixGeom.points,
    nodes: activeGraph.nodes,
    edges: activeGraph.edges,
    sourceNodeId: srcNode.id,
  });
  if (!prefixRouteCheck.ok) {
    toast.warning('前置地上段路径冲突', { description: prefixRouteCheck.reason });
    return { ok: false };
  }

  // 3. Calculate combined cost upfront (prefix belt + source sorter + tunnel housing + underground belt)
  const maxUnlockedTier = getMaxBeltTier(runtimeGlobal.unlockedTechIds);
  const preferredTier = usePreferencesStore.getState().activeBeltTier;
  const beltTier = Math.min(preferredTier, maxUnlockedTier) as BeltTier;

  const maxUnlockedSorterTier = getMaxSorterTier(runtimeGlobal.unlockedTechIds);
  const preferredSorterTier = usePreferencesStore.getState().activeSorterTier;
  const sorterTier = Math.min(
    preferredSorterTier,
    maxUnlockedSorterTier,
  ) as SorterTier;

  const sorterEndpoints = countEdgeSorters({
    sourceBuildingId: srcNode.data.buildingId,
    targetBuildingId: 'underground_tunnel',
    sourceHandle: params.sourceHandle,
    targetHandle: 'in-0',
    isUnderground: false,
    sourceBlueprint: srcNode.data.blueprint,
  });
  const sorterCount = sorterEndpoints.count;
  const sorterCost = computeSorterBuildCost(sorterTier, sorterCount);

  const prefixSegments =
    prefixGeom.totalLen >= 20
      ? computeBeltSegmentsFromLength(prefixGeom.totalLen)
      : 0;
  const prefixBeltCost =
    prefixSegments > 0 ? computeBeltBuildCost(beltTier, prefixSegments) : {};

  const ugSegments = computeBeltSegmentsFromLength(leg.spanPx);
  const ugBeltCost = computeBeltBuildCost(beltTier, ugSegments);
  const housingCost = getBuildingPlacementCost('underground_tunnel', 1);

  const totalCost = mergeMaterialCosts(
    prefixBeltCost,
    sorterCost,
    housingCost,
    ugBeltCost,
  );
  const afford = canAffordMaterialCost(runtimeGlobal.warehouse, totalCost, 1);
  if (!afford.ok) {
    toast.warning('背包材料不足，无法铺设地下跨线段', {
      description: `缺少：${formatMaterialSummary(afford.missing)}`,
    });
    return { ok: false };
  }

  // 4. Commit tunnel pair + ground prefix atomically
  const { entry, exit } = graphState.addUndergroundTunnelPair(
    tunCheck.entryPos,
    beltTier,
    ugSegments,
    ugBeltCost,
    { exitPosition: tunCheck.exitPos, rotation: leg.rotation },
  );

  const connectRes = useGraphStore.getState().onConnect(
    {
      source: srcNode.id,
      sourceHandle: params.sourceHandle,
      target: entry.id,
      targetHandle: 'in-0',
    },
    {
      beltTier,
      sorterTier,
      sorterCount,
      sorterPaidCost: sorterCost,
      billedSegments: prefixSegments,
      paidCost: prefixBeltCost,
      isVeinCoupling: false,
      waypoints:
        leg.prefixWaypoints.length > 0 ? leg.prefixWaypoints : undefined,
    },
  );
  if (!connectRes.ok) {
    useGraphStore.getState().deleteNode(entry.id);
    if (connectRes.reason) {
      toast.warning('前置传送带连接失败', { description: connectRes.reason });
    }
    return { ok: false };
  }

  applyMaterialDelta(negateMaterialCost(totalCost, 1));
  const code = entry.data.tunnelCode ?? 'TUN';
  toast.success(`已铺设地下跨线 ${code}`, {
    description: '已自动回到地上模式，可继续往后铺设或按 Esc 停在此处',
  });
  return { ok: true, exitNodeId: exit.id, tunnelCode: code };
}

export function tryMergeBeltOntoEdge(params: {
  sourceNodeId: string;
  sourceHandle?: string | null;
  targetEdgeId: string;
  dropPoint: { x: number; y: number };
  splitRatio: number;
  junctionRotation: NodeRotation;
  sideHandleId: 'in-1' | 'in-2';
}): boolean {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式禁止修改传送带');
    return false;
  }

  const graphState = useGraphStore.getState();
  const activeGraph = graphState.graphs[graphState.activeBoardId];
  if (!activeGraph) return false;

  const srcNode = activeGraph.nodes.find((n) => n.id === params.sourceNodeId);
  const targetEdge = activeGraph.edges.find((e) => e.id === params.targetEdgeId);
  if (!srcNode || !targetEdge) return false;

  if (srcNode.data.buildingId === 'ore_vein') {
    toast.warning('天然矿脉需先接入采矿机，不能直接并入传送带');
    return false;
  }

  const srcPorts = getNodePorts(srcNode.data).outputs;
  const srcHandle = params.sourceHandle ?? srcPorts[0]?.id ?? 'out-0';
  const srcPort = srcPorts.find((p) => p.id === srcHandle);
  if (!srcPort || srcPort.kind === 'underground') {
    toast.warning('该输出端口不支持直接顺路并带');
    return false;
  }

  const srcOccupied = activeGraph.edges.some(
    (e) =>
      e.source === params.sourceNodeId &&
      (e.sourceHandle ?? 'out-0') === srcHandle,
  );
  if (srcOccupied) {
    toast.warning('单口单带：该输出口已连接传送带');
    return false;
  }

  // Check item compatibility against the main belt's carried or downstream required item
  const runtimeState = useRuntimeStore.getState();
  const edgeRuntimeItem = runtimeState.edgesById[targetEdge.id]?.itemId;
  const tgtNode = activeGraph.nodes.find((n) => n.id === targetEdge.target);
  const tgtPort = tgtNode
    ? getNodePorts(tgtNode.data).inputs.find(
        (p) => p.id === (targetEdge.targetHandle ?? 'in-0'),
      )
    : undefined;
  const mainExpectedItem =
    tgtPort?.kind === 'item' && tgtPort.itemId
      ? tgtPort.itemId
      : (edgeRuntimeItem ?? targetEdge.data?.itemId ?? null);

  if (srcPort.itemId && tgtPort?.kind === 'matrix' && !isResearchMatrix(srcPort.itemId)) {
    toast.warning('物料不匹配，无法并入科研矩阵主干带', {
      description: `矩阵研究站科研上传口仅接收六色科研矩阵，不支持 ${ITEMS_BY_ID[srcPort.itemId].name}。`,
    });
    return false;
  }

  if (srcPort.itemId && mainExpectedItem && srcPort.itemId !== mainExpectedItem) {
    toast.warning('物料不匹配，无法并入该主干带', {
      description: `主干传送带传输 ${ITEMS_BY_ID[mainExpectedItem].name}，而该端口产出 ${ITEMS_BY_ID[srcPort.itemId].name}。`,
    });
    return false;
  }

  const runtimeGlobal = runtimeState.global;
  const maxUnlockedTier = getMaxBeltTier(runtimeGlobal.unlockedTechIds);
  const preferredTier = usePreferencesStore.getState().activeBeltTier;
  const sideBeltTier = Math.min(preferredTier, maxUnlockedTier) as BeltTier;

  const maxUnlockedSorterTier = getMaxSorterTier(runtimeGlobal.unlockedTechIds);
  const preferredSorterTier = usePreferencesStore.getState().activeSorterTier;
  const sideSorterTier = Math.min(
    preferredSorterTier,
    maxUnlockedSorterTier,
  ) as SorterTier;
  const sideEndpoints = countEdgeSorters({
    sourceBuildingId: srcNode.data.buildingId,
    targetBuildingId: 'belt_junction',
    sourceHandle: srcHandle,
    targetHandle: params.sideHandleId,
    sourceBlueprint: srcNode.data.blueprint,
  });
  const sideSorterCount = sideEndpoints.count;
  const sideSorterCost = computeSorterBuildCost(sideSorterTier, sideSorterCount);

  const distPx =
    Math.abs(params.dropPoint.x - srcNode.position.x) +
    Math.abs(params.dropPoint.y - srcNode.position.y);
  const sideSegments = computeBeltSegmentsFromLength(distPx);
  const sideCost = computeBeltBuildCost(sideBeltTier, sideSegments);
  const totalSideCost = mergeMaterialCosts(sideCost, sideSorterCost);

  const afford = canAffordMaterialCost(runtimeGlobal.warehouse, totalSideCost, 1);
  if (!afford.ok) {
    toast.warning(
      `背包材料不足，无法铺设并带支线 (${BELT_SPECS[sideBeltTier].name} · ${sideSegments} 组)`,
      { description: `缺少：${formatMaterialSummary(afford.missing)}` },
    );
    return false;
  }

  const res = graphState.mergeBranchOntoEdge({
    sourceNodeId: params.sourceNodeId,
    sourceHandle: srcHandle,
    targetEdgeId: params.targetEdgeId,
    dropPoint: params.dropPoint,
    splitRatio: params.splitRatio,
    junctionRotation: params.junctionRotation,
    sideHandleId: params.sideHandleId,
    sideBeltTier,
    sideBilledSegments: sideSegments,
    sidePaidCost: sideCost,
    sideSorterTier,
    sideSorterCount,
    sideSorterPaidCost: sideSorterCost,
    sideItemId: srcPort.itemId,
  });

  if (!res.ok) {
    toast.warning('顺路并带失败', { description: res.reason });
    return false;
  }

  applyMaterialDelta(negateMaterialCost(totalSideCost, 1));
  toast.success('已顺路并入主干传送带', {
    description: `${BELT_SPECS[sideBeltTier].name} 支线 (${sideSegments} 组) 已 T 型汇流（直行优先 · 零接头造价）`,
  });
  return true;
}

function getBilledSegmentsForEdge(edge: Edge<EngineeringEdgeData>): number {
  return edge.data?.billedSegments === 0
    ? 0
    : Math.max(1, edge.data?.billedSegments ?? 1);
}

function findLinkedTunnelChain(
  edge: Edge<EngineeringEdgeData>,
  nodes: readonly Node<FactoryNodeData>[],
  edges: readonly Edge<EngineeringEdgeData>[],
): {
  edgeUg: Edge<EngineeringEdgeData>;
  zeroBilledStubs: Edge<EngineeringEdgeData>[];
} | null {
  const srcNode = nodes.find((n) => n.id === edge.source);
  const tgtNode = nodes.find((n) => n.id === edge.target);

  let entryId: string | null = null;
  let exitId: string | null = null;

  if (
    edge.data?.isUnderground &&
    srcNode?.data.buildingId === 'underground_tunnel' &&
    tgtNode?.data.buildingId === 'underground_tunnel'
  ) {
    entryId = srcNode.id;
    exitId = tgtNode.id;
  } else if (
    edge.data?.billedSegments === 0 &&
    tgtNode?.data.buildingId === 'underground_tunnel' &&
    tgtNode.data.tunnelRole !== 'exit' &&
    tgtNode.data.tunnelPairId
  ) {
    entryId = tgtNode.id;
    exitId = tgtNode.data.tunnelPairId;
  } else if (
    edge.data?.billedSegments === 0 &&
    srcNode?.data.buildingId === 'underground_tunnel' &&
    srcNode.data.tunnelRole === 'exit' &&
    srcNode.data.tunnelPairId
  ) {
    entryId = srcNode.data.tunnelPairId;
    exitId = srcNode.id;
  }

  if (!entryId || !exitId) return null;

  const edgeUg = edges.find(
    (e) =>
      e.data?.isUnderground &&
      e.source === entryId &&
      e.target === exitId,
  );
  if (!edgeUg) return null;

  const zeroBilledStubs: Edge<EngineeringEdgeData>[] = [];
  const edgeIn = edges.find(
    (e) =>
      !e.data?.isUnderground &&
      e.target === entryId &&
      (e.targetHandle ?? 'in-0') === 'in-0' &&
      e.data?.billedSegments === 0,
  );
  if (edgeIn) zeroBilledStubs.push(edgeIn);

  const edgeOut = edges.find(
    (e) =>
      !e.data?.isUnderground &&
      e.source === exitId &&
      (e.sourceHandle ?? 'out-0') === 'out-0' &&
      e.data?.billedSegments === 0,
  );
  if (edgeOut) zeroBilledStubs.push(edgeOut);

  return { edgeUg, zeroBilledStubs };
}

export function tryUpgradeEdgeBeltTier(
  edgeId: string,
  targetTier: BeltTier,
): boolean {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式禁止修改传送带');
    return false;
  }

  const graphState = useGraphStore.getState();
  const activeGraph = graphState.graphs[graphState.activeBoardId];
  const edge = activeGraph?.edges.find((e) => e.id === edgeId);
  if (!edge || !activeGraph) return false;
  if (edge.data?.isVeinCoupling) {
    toast.info('矿脉耦合连接不受传送带等级限制');
    return false;
  }

  const runtimeGlobal = useRuntimeStore.getState().global;
  const maxUnlockedTier = getMaxBeltTier(runtimeGlobal.unlockedTechIds);
  if (targetTier > maxUnlockedTier) {
    const reqTech = TECH_BY_ID[BELT_SPECS[targetTier].requiredTechId];
    toast.warning('传送带等级尚未解锁', {
      description: `请先研究科技：${reqTech.name}`,
    });
    return false;
  }

  // If this edge is part of an underground tunnel pair chain, sync edgeIn / edgeUg / edgeOut
  // atomically and bill ONLY edgeUg's billedSegments once.
  const tunnelChain = findLinkedTunnelChain(
    edge,
    activeGraph.nodes,
    activeGraph.edges,
  );
  if (tunnelChain) {
    const { edgeUg, zeroBilledStubs } = tunnelChain;
    const ugCurrentTier: BeltTier = edgeUg.data?.beltTier ?? 1;
    const allAlreadyAtTarget =
      ugCurrentTier === targetTier &&
      zeroBilledStubs.every((s) => (s.data?.beltTier ?? 1) === targetTier);
    if (allAlreadyAtTarget) return true;

    const ugSegments = getBilledSegmentsForEdge(edgeUg);
    const { spend, refund } =
      ugSegments > 0 && ugCurrentTier !== targetTier
        ? computeBeltTransitionDelta(ugCurrentTier, targetTier, ugSegments)
        : { spend: {}, refund: {} };

    if (Object.keys(spend).length > 0) {
      const afford = canAffordMaterialCost(runtimeGlobal.warehouse, spend, 1);
      if (!afford.ok) {
        toast.warning(`升级材料不足（${ugSegments} 组）`, {
          description: `缺少：${formatMaterialSummary(afford.missing)}`,
        });
        return false;
      }
      applyMaterialDelta(negateMaterialCost(spend, 1));
    }
    if (Object.keys(refund).length > 0) {
      applyMaterialDelta(refund);
    }

    const ugNextPaidCost =
      ugSegments > 0 ? computeBeltBuildCost(targetTier, ugSegments) : {};
    graphState.batchUpdateEdgeBeltTiers([
      { edgeId: edgeUg.id, beltTier: targetTier, nextPaidCost: ugNextPaidCost },
      ...zeroBilledStubs.map((stub) => ({
        edgeId: stub.id,
        beltTier: targetTier,
        nextPaidCost: {},
      })),
    ]);

    const spec = BELT_SPECS[targetTier];
    const isUpgrade = targetTier >= ugCurrentTier;
    const desc =
      Object.keys(spend).length > 0
        ? `同步隧道链路 · 消耗 (${ugSegments} 组)：${formatMaterialSummary(spend)}`
        : Object.keys(refund).length > 0
          ? `同步隧道链路 · 退还：${formatMaterialSummary(refund)}`
          : '已同步地下隧道三段传送带等级';
    toast.success(
      isUpgrade
        ? `已升级为 ${spec.name} (${spec.ratePerMin}/m)`
        : `已降级为 ${spec.name} 并退还差价材料`,
      { description: desc },
    );
    return true;
  }

  const currentTier: BeltTier = edge.data?.beltTier ?? 1;
  if (currentTier === targetTier) return true;

  const segments = getBilledSegmentsForEdge(edge);
  const { spend, refund } =
    segments > 0
      ? computeBeltTransitionDelta(currentTier, targetTier, segments)
      : { spend: {}, refund: {} };

  if (Object.keys(spend).length > 0) {
    const afford = canAffordMaterialCost(runtimeGlobal.warehouse, spend, 1);
    if (!afford.ok) {
      toast.warning(`升级材料不足（${segments} 组）`, {
        description: `缺少：${formatMaterialSummary(afford.missing)}`,
      });
      return false;
    }
    applyMaterialDelta(negateMaterialCost(spend, 1));
  }

  if (Object.keys(refund).length > 0) {
    applyMaterialDelta(refund);
  }

  const nextPaidCost =
    segments > 0 ? computeBeltBuildCost(targetTier, segments) : {};
  graphState.updateEdgeBeltTier(edgeId, targetTier, nextPaidCost);

  const spec = BELT_SPECS[targetTier];
  const isUpgrade = targetTier > currentTier;
  toast.success(
    isUpgrade
      ? `已升级为 ${spec.name} (${spec.ratePerMin}/m)`
      : `已降级为 ${spec.name} 并退还差价材料`,
    {
      description:
        segments === 0
          ? '零计费附属传送带段已同步等级（无额外材料变动）'
          : isUpgrade
            ? `消耗 (${segments} 组)：${formatMaterialSummary(spend)}`
            : `退还：${formatMaterialSummary(refund)}`,
    },
  );
  return true;
}

export function resolveEdgeSorterEndpoints(
  edge: Edge<EngineeringEdgeData>,
  nodes: readonly Node<FactoryNodeData>[],
) {
  const nodeById = getNodeSpatialIndex(nodes).nodeById;
  const srcNode = nodeById.get(edge.source);
  const tgtNode = nodeById.get(edge.target);
  return countEdgeSorters({
    sourceBuildingId: srcNode?.data.buildingId,
    targetBuildingId: tgtNode?.data.buildingId,
    sourceHandle: edge.sourceHandle,
    targetHandle: edge.targetHandle,
    isVeinCoupling: edge.data?.isVeinCoupling,
    isUnderground: edge.data?.isUnderground,
    sourceBlueprint: srcNode?.data.blueprint,
    targetBlueprint: tgtNode?.data.blueprint,
  });
}

function computeEdgeSorterTransitionFinancials(
  edge: Edge<EngineeringEdgeData>,
  nodes: readonly Node<FactoryNodeData>[],
  targetTier: SorterTier,
): {
  currentTier: SorterTier;
  sorterCount: number;
  spend: MaterialCost;
  refund: MaterialCost;
  nextSorterPaidCost: MaterialCost;
} {
  const endpoints = resolveEdgeSorterEndpoints(edge, nodes);
  const sorterCount = endpoints.count;
  const currentTier: SorterTier =
    edge.data?.sorterTier ?? edge.data?.beltTier ?? 1;

  if (sorterCount <= 0 || currentTier === targetTier) {
    return {
      currentTier,
      sorterCount,
      spend: {},
      refund: {},
      nextSorterPaidCost: edge.data?.sorterPaidCost ?? {},
    };
  }

  // Exact accounting when sorterPaidCost was recorded at placement or prior upgrade
  if (edge.data?.sorterPaidCost !== undefined) {
    const fromCost = edge.data.sorterPaidCost;
    const toCost = computeSorterBuildCost(targetTier, sorterCount);
    const spend: MaterialCost = {};
    const refund: MaterialCost = {};
    const keys = new Set<ItemId>([
      ...(Object.keys(fromCost) as ItemId[]),
      ...(Object.keys(toCost) as ItemId[]),
    ]);
    for (const key of keys) {
      const diff = (toCost[key] ?? 0) - (fromCost[key] ?? 0);
      if (diff > 0) spend[key] = diff;
      else if (diff < 0) refund[key] = Math.abs(diff);
    }
    return {
      currentTier,
      sorterCount,
      spend,
      refund,
      nextSorterPaidCost: toCost,
    };
  }

  // Legacy edge without prior sorterPaidCost: charge only incremental upgrade cost,
  // never refund unpaid baseline materials, and record spent materials for future demolish.
  const delta = computeSorterTransitionDelta(
    currentTier,
    targetTier,
    sorterCount,
  );
  return {
    currentTier,
    sorterCount,
    spend: delta.spend,
    refund: {},
    nextSorterPaidCost: delta.spend,
  };
}

export function tryUpgradeEdgeSorterTier(
  edgeId: string,
  targetTier: SorterTier,
): boolean {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式禁止修改分拣器');
    return false;
  }

  const graphState = useGraphStore.getState();
  const activeGraph = graphState.graphs[graphState.activeBoardId];
  const edge = activeGraph?.edges.find((e) => e.id === edgeId);
  if (!edge || !activeGraph) return false;
  if (edge.data?.isVeinCoupling || edge.data?.isUnderground) {
    toast.info('该连接无需挂载分拣器');
    return false;
  }

  const runtimeGlobal = useRuntimeStore.getState().global;
  const maxUnlockedSorter = getMaxSorterTier(runtimeGlobal.unlockedTechIds);
  if (targetTier > maxUnlockedSorter) {
    const reqTech = TECH_BY_ID[SORTER_SPECS[targetTier].requiredTechId];
    toast.warning('分拣器等级尚未解锁', {
      description: `请先研究科技：${reqTech.name}`,
    });
    return false;
  }

  const fin = computeEdgeSorterTransitionFinancials(
    edge,
    activeGraph.nodes,
    targetTier,
  );
  if (fin.sorterCount <= 0) {
    toast.info('该传送带两端均为直连槽口，无需配备分拣器');
    return false;
  }
  if (fin.currentTier === targetTier) return true;

  if (Object.keys(fin.spend).length > 0) {
    const afford = canAffordMaterialCost(runtimeGlobal.warehouse, fin.spend, 1);
    if (!afford.ok) {
      toast.warning(`分拣器升级材料不足（共 ${fin.sorterCount} 只）`, {
        description: `缺少：${formatMaterialSummary(afford.missing)}`,
      });
      return false;
    }
    applyMaterialDelta(negateMaterialCost(fin.spend, 1));
  }
  if (Object.keys(fin.refund).length > 0) {
    applyMaterialDelta(fin.refund);
  }

  graphState.updateEdgeSorterTier(
    edgeId,
    targetTier,
    fin.sorterCount,
    fin.nextSorterPaidCost,
  );

  const spec = SORTER_SPECS[targetTier];
  const isUpgrade = targetTier > fin.currentTier;
  const rateText = spec.scalesWithStack
    ? `${spec.ratePerMin * runtimeGlobal.maxBeltStack}/m`
    : `${spec.ratePerMin}/m`;
  toast.success(
    isUpgrade
      ? `端口已换装 ${spec.name} (${rateText} ×${fin.sorterCount})`
      : `端口分拣器已降级为 ${spec.shortLabel}`,
    {
      description:
        Object.keys(fin.spend).length > 0
          ? `消耗 (${fin.sorterCount} 只)：${formatMaterialSummary(fin.spend)}`
          : Object.keys(fin.refund).length > 0
            ? `退还：${formatMaterialSummary(fin.refund)}`
            : undefined,
    },
  );
  return true;
}

export function tryConvertEdgeToTunnel(edgeId: string): boolean {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式禁止修改传送带');
    return false;
  }

  const runtimeGlobal = useRuntimeStore.getState().global;
  const housingCost = getBuildingPlacementCost('underground_tunnel', 1);
  const afford = canAffordMaterialCost(runtimeGlobal.warehouse, housingCost, 1);
  if (!afford.ok) {
    toast.warning('建筑栏成品不足，无法建造隧道出入口', {
      description: `缺少：${formatMaterialSummary(afford.missing)}`,
    });
    return false;
  }

  const res = useGraphStore.getState().convertEdgeToUndergroundTunnel(edgeId);
  if (!res.ok) {
    toast.warning('无法转换为地下隧道', { description: res.reason });
    return false;
  }

  applyMaterialDelta(negateMaterialCost(housingCost, 1));
  toast.success(`已转为地下隧道 ${res.tunnelCode}`, {
    description: '原传送带已保留等级并改为地下工程虚线跨线，可自由拖动入/出地口位置。',
  });
  return true;
}

export function demolishEdgeWithRefund(edgeId: string): boolean {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式禁止拆除传送带');
    return false;
  }
  const graphState = useGraphStore.getState();
  const activeGraph = graphState.graphs[graphState.activeBoardId];
  const edge = activeGraph?.edges.find((e) => e.id === edgeId);
  if (!edge) return false;

  // Deleting an underground span removes the paired tunnel cleanly with full refund
  if (edge.data?.isUnderground) {
    return demolishNodeWithRefund(edge.source);
  }

  const refund = graphState.deleteEdge(edgeId);
  if (!refund) return false;
  applyMaterialDelta(refund);
  return true;
}

export function demolishEdgesWithRefund(edgeIds: readonly string[]): boolean {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式禁止拆除传送带');
    return false;
  }
  if (edgeIds.length === 0) return false;
  if (edgeIds.length === 1) {
    return demolishEdgeWithRefund(edgeIds[0]);
  }
  const refund = useGraphStore.getState().deleteEdgesBatch(edgeIds);
  applyMaterialDelta(refund);
  return true;
}

function validateNodeTechAccess(
  data: FactoryNodeData,
  unlockedTechIds: readonly TechId[],
): { ok: true; clampedStack: number } | { ok: false; title: string; description: string } {
  const unlockedBuildings = getUnlockedBuildings(unlockedTechIds);
  if (!unlockedBuildings.has(data.buildingId)) {
    const reqTech = getRequiredTechForBuilding(data.buildingId);
    return {
      ok: false,
      title: '包含尚未解锁的建筑',
      description: reqTech
        ? `请先研究科技：${reqTech.name}`
        : `建筑 [${BUILDINGS_BY_ID[data.buildingId]?.code ?? data.buildingId}] 尚未解锁。`,
    };
  }

  if (data.recipeId) {
    const unlockedRecipes = getUnlockedRecipes(unlockedTechIds);
    if (!RECIPES_BY_ID[data.recipeId] || !unlockedRecipes.has(data.recipeId)) {
      const reqTech = getRequiredTechForRecipe(data.recipeId);
      return {
        ok: false,
        title: '包含尚未解锁的合成配方',
        description: reqTech
          ? `请先研究科技：${reqTech.name}`
          : `配方 ${data.recipeId} 尚未解锁。`,
      };
    }
  }

  if (
    data.buildingId === 'ray_receiver' &&
    data.receiverMode === 'photon' &&
    !isReceiverPhotonUnlocked(unlockedTechIds)
  ) {
    return {
      ok: false,
      title: '临界光子模式尚未解锁',
      description: '请先研究科技：引力矩阵与狄拉克逆变。',
    };
  }

  const maxStack = getMaxStackCount(data.buildingId, unlockedTechIds);
  const clampedStack = Math.max(
    1,
    Math.min(maxStack, Math.floor(Number(data.stackCount) || 1)),
  );
  return { ok: true, clampedStack };
}

function validateAndAdaptBlueprintForTech(
  rawBlueprint: BlueprintModuleSpec,
  unlockedTechIds: readonly TechId[],
): { ok: true; spec: BlueprintModuleSpec } | { ok: false; title: string; description: string } {
  const sanitized = sanitizeAndRecomputeBlueprint(rawBlueprint, {
    preserveTemplateId: true,
  });
  if (!sanitized.ok) {
    return {
      ok: false,
      title: '蓝图校验失败',
      description: sanitized.error,
    };
  }

  const maxBeltTier = getMaxBeltTier(unlockedTechIds);
  const maxSorterTier = getMaxSorterTier(unlockedTechIds);
  const adaptedNodes: BlueprintInternalNode[] = [];
  const adaptedNodeMap = new Map<string, BlueprintInternalNode>();
  let recomputedCost: MaterialCost = {};
  let recomputedPowerKw = 0;

  for (const inner of sanitized.spec.internalNodes) {
    const check = validateNodeTechAccess(inner.data, unlockedTechIds);
    if (!check.ok) {
      return check;
    }
    const nextData: FactoryNodeData = {
      ...inner.data,
      stackCount: check.clampedStack,
    };
    const def = BUILDINGS_BY_ID[nextData.buildingId];
    recomputedPowerKw += def.powerKw * check.clampedStack;
    recomputedCost = mergeMaterialCosts(
      recomputedCost,
      computeNodeTotalBuildCost(nextData),
    );
    const adaptedNode: BlueprintInternalNode = {
      ...inner,
      data: nextData,
    };
    adaptedNodes.push(adaptedNode);
    adaptedNodeMap.set(adaptedNode.id, adaptedNode);
  }

  const adaptedEdges: BlueprintInternalEdge[] = sanitized.spec.internalEdges.map(
    (ie) => {
      const clampedTier = Math.min(ie.beltTier ?? 1, maxBeltTier) as BeltTier;
      const clampedSorterTier = Math.min(
        ie.sorterTier ?? 1,
        maxSorterTier,
      ) as SorterTier;
      const srcInner = adaptedNodeMap.get(ie.source);
      const tgtInner = adaptedNodeMap.get(ie.target);
      const endpoints = countEdgeSorters({
        sourceBuildingId: srcInner?.data.buildingId,
        targetBuildingId: tgtInner?.data.buildingId,
        sourceHandle: ie.sourceHandle,
        targetHandle: ie.targetHandle,
        isUnderground: Boolean(ie.isUnderground),
      });
      const sorterCount = endpoints.count;
      const sorterPaidCost =
        sorterCount > 0
          ? computeSorterBuildCost(clampedSorterTier, sorterCount)
          : {};
      const segs =
        ie.billedSegments === 0 ? 0 : Math.max(1, ie.billedSegments ?? 1);
      const paidCost =
        segs > 0 ? computeBeltBuildCost(clampedTier, segs) : {};
      recomputedCost = mergeMaterialCosts(
        recomputedCost,
        paidCost,
        sorterPaidCost,
      );
      return {
        ...ie,
        beltTier: clampedTier,
        sorterTier: clampedSorterTier,
        sorterCount,
        sorterPaidCost,
        billedSegments: segs,
        paidCost,
      };
    },
  );

  return {
    ok: true,
    spec: {
      ...sanitized.spec,
      internalNodes: adaptedNodes,
      internalEdges: adaptedEdges,
      buildCost: recomputedCost,
      totalBasePowerKw: recomputedPowerKw,
    },
  };
}

export function tryPlaceBlueprint(
  blueprint: BlueprintModuleSpec,
  position?: { x: number; y: number },
): boolean {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('当前处于只读观摩模式', {
      description: '观摩期间无法放置封装子模块。',
    });
    return false;
  }

  if (isActiveBoardGasGiant()) {
    toast.warning('环带气态巨星无固态陆地，仅可部署 [ORB] 轨道采集器');
    return false;
  }

  if (
    blueprint.internalNodes.some(
      (n) => n.data.buildingId === 'orbital_collector',
    )
  ) {
    toast.warning('轨道采集器仅可部署于气态巨星', {
      description: '该蓝图包含轨道采集器，请前往 [04] 环带气态巨星单独部署。',
    });
    return false;
  }

  const runtimeGlobal = useRuntimeStore.getState().global;
  const adapted = validateAndAdaptBlueprintForTech(
    blueprint,
    runtimeGlobal.unlockedTechIds,
  );
  if (!adapted.ok) {
    toast.warning(adapted.title, { description: adapted.description });
    return false;
  }

  const finalSpec = adapted.spec;
  const graphState = useGraphStore.getState();
  const activeGraph = graphState.graphs[graphState.activeBoardId] ?? {
    nodes: [],
    edges: [],
  };
  const previewBpData: FactoryNodeData = {
    buildingId: 'blueprint_module',
    label: finalSpec.name,
    enabled: true,
    stackCount: 1,
    blueprint: finalSpec,
  };

  let targetPos: { x: number; y: number };
  if (position) {
    const check = canPlaceSingleNodeAt(activeGraph.nodes, previewBpData, position);
    if (!check.ok) {
      toast.warning('禁止放置封装子模块', { description: check.reason });
      return false;
    }
    targetPos = check.snapped;
  } else {
    const free = findNearestFreeNodePosition({
      existingNodes: activeGraph.nodes,
      data: previewBpData,
      preferredPos: { x: 420, y: 200 },
    });
    if (!free) {
      toast.warning('禁止放置封装子模块', {
        description: '当前画布附近无可用空位。',
      });
      return false;
    }
    targetPos = free;
  }

  const afford = canAffordMaterialCost(
    runtimeGlobal.warehouse,
    finalSpec.buildCost,
    1,
  );
  if (!afford.ok) {
    toast.warning('封装子模块建材不足', {
      description: `缺少：${formatMaterialSummary(afford.missing)}`,
    });
    return false;
  }

  applyMaterialDelta(negateMaterialCost(finalSpec.buildCost, 1));
  const node = useGraphStore.getState().addBlueprintNode(finalSpec, targetPos);
  toast.success('已放置封装子模块', {
    description: `[${finalSpec.code}] ${node.data.label}`,
  });
  return true;
}

export function tryDuplicateNode(nodeId: string): boolean {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式禁止编辑');
    return false;
  }

  const graphState = useGraphStore.getState();
  const activeGraph = graphState.graphs[graphState.activeBoardId];
  const original = activeGraph?.nodes.find((n) => n.id === nodeId);
  if (!original) return false;
  if (
    original.data.buildingId === 'ore_vein' ||
    original.data.buildingId === 'landing_pod'
  ) {
    toast.warning('该核心地形/基地节点不可复制');
    return false;
  }
  if (!checkPlanetPlacementRule(original.data.buildingId)) {
    return false;
  }
  if (original.data.buildingId === 'underground_tunnel') {
    const partner = original.data.tunnelPairId
      ? activeGraph.nodes.find((n) => n.id === original.data.tunnelPairId)
      : undefined;
    const entryNode =
      original.data.tunnelRole === 'exit' && partner ? partner : original;
    const rot = (entryNode.data.rotation ?? 0) as NodeRotation;
    const dir = getRotationUnitVector(rot);
    const perpX = dir.x === 0 ? 1 : 0;
    const perpY = dir.y === 0 ? 1 : 0;
    for (const step of [2, -2, 3, -3, 4, -4, 6, -6]) {
      const candEntry = snapPointToCanvasGrid({
        x: entryNode.position.x + perpX * step * CANVAS_GRID_SIZE,
        y: entryNode.position.y + perpY * step * CANVAS_GRID_SIZE,
      });
      const candExit = snapPointToCanvasGrid({
        x: candEntry.x + dir.x * DEFAULT_TUNNEL_SPAN,
        y: candEntry.y + dir.y * DEFAULT_TUNNEL_SPAN,
      });
      const check = canPlaceTunnelPairAt({
        existingNodes: activeGraph.nodes,
        existingEdges: activeGraph.edges,
        entryPos: candEntry,
        exitPos: candExit,
        rotation: rot,
      });
      if (check.ok) {
        return tryPlaceUndergroundTunnelPair(check.entryPos, rot);
      }
    }
    toast.warning('禁止复制地下隧道', {
      description: '周围空间不足或会与其他地下隧道交叉。',
    });
    return false;
  }
  if (original.data.buildingId === 'blueprint_module' && original.data.blueprint) {
    const freePos = findNearestFreeNodePosition({
      existingNodes: activeGraph.nodes,
      data: original.data,
      preferredPos: original.position,
    });
    if (!freePos) {
      toast.warning('周围空间不足，无法复制蓝图模块');
      return false;
    }
    return tryPlaceBlueprint(original.data.blueprint, freePos);
  }

  const runtimeGlobal = useRuntimeStore.getState().global;
  const techCheck = validateNodeTechAccess(
    original.data,
    runtimeGlobal.unlockedTechIds,
  );
  if (!techCheck.ok) {
    toast.warning(techCheck.title, { description: techCheck.description });
    return false;
  }

  const effectiveData: FactoryNodeData = {
    ...original.data,
    stackCount: techCheck.clampedStack,
  };
  const freePos = findNearestFreeNodePosition({
    existingNodes: activeGraph.nodes,
    data: effectiveData,
    preferredPos: original.position,
  });
  if (!freePos) {
    toast.warning('禁止复制：周围无可用空位');
    return false;
  }

  const cost = computeNodeTotalBuildCost(effectiveData);
  const afford = canAffordMaterialCost(runtimeGlobal.warehouse, cost, 1);
  if (!afford.ok) {
    toast.warning('工程建材不足，无法复制', {
      description: `缺少：${formatMaterialSummary(afford.missing)}`,
    });
    return false;
  }

  const clone = graphState.duplicateNode(nodeId, freePos);
  if (clone) {
    if (clone.data.stackCount !== techCheck.clampedStack) {
      useGraphStore
        .getState()
        .updateNodeData(clone.id, { stackCount: techCheck.clampedStack });
    }
    applyMaterialDelta(negateMaterialCost(cost, 1));
    toast.success('已复制节点', { description: clone.data.label });
    return true;
  }
  return false;
}

export function tryChangeNodeStackCount(
  nodeId: string,
  targetStack: number,
): boolean {
  if (useAuthStore.getState().visitorMode.active) return false;

  const graphState = useGraphStore.getState();
  const activeGraph = graphState.graphs[graphState.activeBoardId];
  const node = activeGraph?.nodes.find((n) => n.id === nodeId);
  if (!node) return false;

  const runtimeState = useRuntimeStore.getState();
  const runtimeGlobal = runtimeState.global;
  const maxStack = getMaxStackCount(
    node.data.buildingId,
    runtimeGlobal.unlockedTechIds,
  );
  const clamped = Math.max(1, Math.min(maxStack, Math.round(targetStack)));
  const diff = clamped - (node.data.stackCount || 1);
  if (diff === 0) return true;

  if (
    diff < 0 &&
    (node.data.buildingId === 'storage_mk1' ||
      node.data.buildingId === 'storage_mk2' ||
      node.data.buildingId === 'fluid_tank')
  ) {
    const usedSlots = runtimeState.nodesById[nodeId]?.storageUsedSlots ?? 0;
    const nextSlotLimit =
      getStorageSlotsPerStack(node.data.buildingId) * clamped;
    if (usedSlots > nextSlotLimit) {
      toast.warning('当前存货格数超出目标层数上限，请先转移仓内货物', {
        description: `当前已用 ${usedSlots} 格，降至 ${clamped} 层后上限为 ${nextSlotLimit} 格。`,
      });
      return false;
    }
  }

  if (diff > 0) {
    const stackCost = getBuildingPlacementCost(node.data.buildingId, diff);
    const afford = canAffordMaterialCost(
      runtimeGlobal.warehouse,
      stackCost,
      1,
    );
    if (!afford.ok) {
      toast.warning('建筑成品不足，无法增加阵列/堆叠层数', {
        description: `缺少：${formatMaterialSummary(afford.missing)}`,
      });
      return false;
    }
    applyMaterialDelta(negateMaterialCost(stackCost, 1));
  } else {
    applyMaterialDelta(
      getBuildingPlacementCost(node.data.buildingId, Math.abs(diff)),
    );
  }

  graphState.updateNodeData(nodeId, { stackCount: clamped });
  return true;
}

export function demolishNodeWithRefund(nodeId: string): boolean {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式禁止拆除设施');
    return false;
  }
  const refund = useGraphStore.getState().deleteNode(nodeId);
  if (!refund) return false;
  applyMaterialDelta(refund);
  return true;
}

export function demolishNodesWithRefund(nodeIds: readonly string[]): boolean {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式禁止拆除设施');
    return false;
  }
  if (nodeIds.length === 0) return false;
  if (nodeIds.length === 1) {
    return demolishNodeWithRefund(nodeIds[0]);
  }
  const refund = useGraphStore.getState().deleteNodesBatch(nodeIds);
  applyMaterialDelta(refund);
  return true;
}

export function clearBoardWithRefund(): void {
  if (useAuthStore.getState().visitorMode.active) return;
  const refund = useGraphStore.getState().clearActiveBoard();
  applyMaterialDelta(refund);
}

function applyHistoryTransition(direction: 'undo' | 'redo'): boolean {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式禁止撤销或重做');
    return false;
  }

  const graphState = useGraphStore.getState();
  const committed =
    direction === 'undo' ? graphState.commitUndo() : graphState.commitRedo();
  if (!committed) return false;

  toast.info(
    direction === 'undo'
      ? '已撤销画布布局移动/旋转'
      : '已重做画布布局移动/旋转',
  );
  return true;
}

export function tryUndoGraphAction(): boolean {
  return applyHistoryTransition('undo');
}

export function tryRedoGraphAction(): boolean {
  return applyHistoryTransition('redo');
}

export function tryCopySelectedNodes(): boolean {
  const graphState = useGraphStore.getState();
  const activeGraph = graphState.graphs[graphState.activeBoardId];
  if (!activeGraph) return false;

  const rawSelected = activeGraph.nodes.filter((n) => n.selected);
  const candidates =
    rawSelected.length > 0
      ? rawSelected
      : graphState.selectedNodeId
        ? activeGraph.nodes.filter((n) => n.id === graphState.selectedNodeId)
        : [];

  const selectedIds = new Set<string>();
  for (const n of candidates) {
    if (
      n.data.buildingId === 'ore_vein' ||
      n.data.buildingId === 'landing_pod'
    ) {
      continue;
    }
    selectedIds.add(n.id);
    if (
      n.data.buildingId === 'underground_tunnel' &&
      n.data.tunnelPairId &&
      activeGraph.nodes.some((other) => other.id === n.data.tunnelPairId)
    ) {
      selectedIds.add(n.data.tunnelPairId);
    }
  }

  const copiedNodes = activeGraph.nodes.filter((n) => selectedIds.has(n.id));
  if (copiedNodes.length === 0) {
    toast.info('请先选中可复制的生产或物流节点');
    return false;
  }

  const copiedEdges = activeGraph.edges.filter(
    (e) =>
      selectedIds.has(e.source) &&
      selectedIds.has(e.target) &&
      !e.data?.isVeinCoupling,
  );

  graphClipboard = {
    nodes: structuredClone(copiedNodes),
    edges: structuredClone(copiedEdges),
    pasteCount: 0,
  };

  toast.success('已复制节点', {
    description: `共 ${copiedNodes.length} 个节点、${copiedEdges.length} 条内部连线（按 Ctrl+V 粘贴）`,
  });
  return true;
}

export function tryPasteCopiedNodes(): boolean {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式禁止粘贴节点');
    return false;
  }

  if (!graphClipboard || graphClipboard.nodes.length === 0) {
    toast.info('剪贴板为空，请先选中节点并按 Ctrl+C 复制');
    return false;
  }

  const runtimeGlobal = useRuntimeStore.getState().global;
  const maxBeltTier = getMaxBeltTier(runtimeGlobal.unlockedTechIds);
  const normalizedNodes: Node<FactoryNodeData>[] = [];

  for (const n of graphClipboard.nodes) {
    if (!checkPlanetPlacementRule(n.data.buildingId)) {
      return false;
    }
    if (n.data.buildingId === 'blueprint_module') {
      if (
        n.data.blueprint?.internalNodes.some(
          (inner) => inner.data.buildingId === 'orbital_collector',
        ) &&
        !isActiveBoardGasGiant()
      ) {
        toast.warning('轨道采集器仅可部署于 [04] 环带气态巨星');
        return false;
      }
      if (!n.data.blueprint) {
        toast.warning('剪贴板中的蓝图节点数据不完整');
        return false;
      }
      const adaptedBp = validateAndAdaptBlueprintForTech(
        n.data.blueprint,
        runtimeGlobal.unlockedTechIds,
      );
      if (!adaptedBp.ok) {
        toast.warning(adaptedBp.title, { description: adaptedBp.description });
        return false;
      }
      normalizedNodes.push({
        ...n,
        data: {
          ...n.data,
          stackCount: 1,
          blueprint: adaptedBp.spec,
        },
      });
      continue;
    }

    const techCheck = validateNodeTechAccess(
      n.data,
      runtimeGlobal.unlockedTechIds,
    );
    if (!techCheck.ok) {
      toast.warning(techCheck.title, { description: techCheck.description });
      return false;
    }
    normalizedNodes.push({
      ...n,
      data: {
        ...n.data,
        stackCount: techCheck.clampedStack,
      },
    });
  }

  const maxSorterTier = getMaxSorterTier(runtimeGlobal.unlockedTechIds);
  const normalizedNodeMap = new Map(normalizedNodes.map((n) => [n.id, n]));
  const normalizedEdges: Edge<EngineeringEdgeData>[] = graphClipboard.edges.map(
    (e) => {
      const origTier = e.data?.beltTier ?? 1;
      const clampedTier = Math.min(origTier, maxBeltTier) as BeltTier;
      const origSorterTier = e.data?.sorterTier ?? origTier;
      const clampedSorterTier = Math.min(
        origSorterTier,
        maxSorterTier,
      ) as SorterTier;
      const srcN = normalizedNodeMap.get(e.source);
      const tgtN = normalizedNodeMap.get(e.target);
      const endpoints = countEdgeSorters({
        sourceBuildingId: srcN?.data.buildingId,
        targetBuildingId: tgtN?.data.buildingId,
        sourceHandle: e.sourceHandle,
        targetHandle: e.targetHandle,
        isVeinCoupling: e.data?.isVeinCoupling,
        isUnderground: e.data?.isUnderground,
        sourceBlueprint: srcN?.data.blueprint,
        targetBlueprint: tgtN?.data.blueprint,
      });
      const sorterCount = endpoints.count;
      const sorterPaidCost =
        sorterCount > 0
          ? computeSorterBuildCost(clampedSorterTier, sorterCount)
          : {};
      const segs =
        e.data?.billedSegments === 0
          ? 0
          : Math.max(1, e.data?.billedSegments ?? 1);
      const paidCost =
        segs > 0 ? computeBeltBuildCost(clampedTier, segs) : {};
      return {
        ...e,
        data: {
          ...(e.data ?? { beltTier: clampedTier }),
          beltTier: clampedTier,
          sorterTier: clampedSorterTier,
          sorterCount,
          sorterPaidCost,
          billedSegments: segs,
          paidCost,
        },
      };
    },
  );

  const totalCost = mergeMaterialCosts(
    ...normalizedNodes.map((n) => computeNodeTotalBuildCost(n.data)),
    ...normalizedEdges.map((e) =>
      mergeMaterialCosts(e.data?.paidCost, e.data?.sorterPaidCost),
    ),
  );

  const graphState = useGraphStore.getState();
  const activeGraph = graphState.graphs[graphState.activeBoardId] ?? {
    nodes: [],
    edges: [],
  };
  const preferredOffset = {
    x: 40 * (graphClipboard.pasteCount + 1),
    y: 40 * (graphClipboard.pasteCount + 1),
  };
  const freeOffset = findNearestFreeGroupOffset({
    existingNodes: activeGraph.nodes,
    existingEdges: activeGraph.edges,
    groupNodes: normalizedNodes,
    groupEdges: normalizedEdges,
    preferredOffset,
  });
  if (!freeOffset) {
    toast.warning('禁止粘贴：周围无可用空位或会与现有隧道交叉');
    return false;
  }

  const afford = canAffordMaterialCost(runtimeGlobal.warehouse, totalCost, 1);
  if (!afford.ok) {
    toast.warning('背包建材不足，无法粘贴', {
      description: `缺少：${formatMaterialSummary(afford.missing)}`,
    });
    return false;
  }

  graphClipboard.pasteCount += 1;

  const result = useGraphStore
    .getState()
    .pasteNodesAndEdges(normalizedNodes, normalizedEdges, freeOffset);
  applyMaterialDelta(negateMaterialCost(totalCost, 1));

  toast.success('已粘贴节点', {
    description: `已部署 ${result.nodes.length} 个节点、${result.edges.length} 条内部连线`,
  });
  return true;
}

export function handMineResource(itemId: ItemId, amount = 5): boolean {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式不可手动采集');
    return false;
  }
  if (!SOLID_ORE_IDS.includes(itemId)) {
    toast.warning('该流体资源需建造专用采集站获取');
    return false;
  }
  const runtimeGlobal = useRuntimeStore.getState().global;
  const slotLimit = runtimeGlobal.backpackSlotLimit || BACKPACK_SLOT_LIMIT;
  const buildingSlotLimit =
    runtimeGlobal.buildingBagSlotLimit || BUILDING_BAG_SLOT_LIMIT;
  const warehouse = runtimeGlobal.warehouse;
  const headroom = Math.floor(
    calcPartitionedSlotHeadroom(warehouse, itemId, slotLimit, buildingSlotLimit),
  );
  const gain = Math.min(amount, headroom);
  if (gain <= 0) {
    toast.warning('背包格位已满', {
      description: `背包上限 ${slotLimit} 格，请先将多余材料存入储物仓或消耗库存。`,
    });
    return false;
  }
  useRuntimeStore
    .getState()
    .applyOptimisticWarehouseDelta({ [itemId]: gain });
  engineClient.send({ type: 'HAND_MINE', itemId, amount: gain });
  return true;
}

export function enqueueManualCraft(recipeId: RecipeId, count = 1): boolean {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式不可手动合成');
    return false;
  }
  const recipe = RECIPES_BY_ID[recipeId];
  if (!recipe || recipe.handCraftable !== true) {
    toast.warning('该配方不支持手搓，请搭建自动化产线生产');
    return false;
  }

  const runtimeGlobal = useRuntimeStore.getState().global;
  const unlockedRecipes = getUnlockedRecipes(runtimeGlobal.unlockedTechIds);
  if (!unlockedRecipes.has(recipeId)) {
    const reqTech = getRequiredTechForRecipe(recipeId);
    toast.warning('配方尚未解锁', {
      description: reqTech ? `请先研究科技：${reqTech.name}` : '请先解锁前置科技',
    });
    return false;
  }

  const plan = planRecursiveHandCraft(
    recipeId,
    count,
    runtimeGlobal.warehouse,
    unlockedRecipes,
  );
  if (!plan.ok) {
    const missingSummary = formatMaterialSummary(plan.missing);
    toast.warning('背包原料不足，无法手搓', {
      description: missingSummary
        ? `缺少：${missingSummary}（可右键储物仓取出到背包）`
        : '缺少前置原料或配方未解锁。',
    });
    return false;
  }

  const deltas: Partial<Record<ItemId, number>> = {};
  const simulated: Partial<Record<ItemId, number>> = { ...runtimeGlobal.warehouse };
  for (const [rawId, need] of Object.entries(plan.leafInputs)) {
    if (typeof need !== 'number' || need <= 0) continue;
    const itemId = rawId as ItemId;
    deltas[itemId] = (deltas[itemId] ?? 0) - need;
    simulated[itemId] = Math.max(0, (simulated[itemId] ?? 0) - need);
  }

  const craftSlotLimit = runtimeGlobal.backpackSlotLimit || BACKPACK_SLOT_LIMIT;
  const craftBuildingSlotLimit =
    runtimeGlobal.buildingBagSlotLimit || BUILDING_BAG_SLOT_LIMIT;
  for (const queued of runtimeGlobal.craftQueue) {
    const qRecipe = RECIPES_BY_ID[queued.recipeId];
    if (!qRecipe) continue;
    const rem = Math.max(0, queued.totalCount - queued.completedCount);
    if (rem <= 0) continue;
    for (const qOut of qRecipe.outputs) {
      const reserved = queued.reservedOutputs?.[qOut.itemId] ?? 0;
      const net = Math.max(0, qOut.amount * rem - reserved);
      if (net > 0) {
        simulated[qOut.itemId] = (simulated[qOut.itemId] ?? 0) + net;
      }
    }
  }
  for (const [rawId, netAmt] of Object.entries(plan.netOutputs)) {
    if (typeof netAmt !== 'number' || netAmt <= 0) continue;
    const itemId = rawId as ItemId;
    const headroom = calcPartitionedSlotHeadroom(
      simulated,
      itemId,
      craftSlotLimit,
      craftBuildingSlotLimit,
    );
    if (headroom < netAmt) {
      const bagLabel = isBuildingItem(itemId) ? '建筑栏' : '物料背包';
      toast.warning(`${bagLabel}格位空间不足，无法容纳合成产物`, {
        description: `请先清理${bagLabel}格位或存入储物仓后再手搓。`,
      });
      return false;
    }
    simulated[itemId] = (simulated[itemId] ?? 0) + netAmt;
  }

  useRuntimeStore.getState().applyOptimisticWarehouseDelta(deltas);
  engineClient.send({ type: 'ENQUEUE_CRAFT', recipeId, count });

  const mainOut = recipe.outputs[0];
  const outName = mainOut
    ? (ITEMS_BY_ID[mainOut.itemId]?.name ?? recipe.name)
    : recipe.name;
  const outQty = (mainOut?.amount ?? 1) * count;

  if (plan.expandedSubRecipes) {
    const preNames = plan.steps
      .slice(0, -1)
      .map((s) => `${RECIPES_BY_ID[s.recipeId]?.name ?? s.recipeId}×${s.count}`)
      .join('、');
    toast.success(`已加入合成队列：${outName} ×${outQty}`, {
      description: `连带前置：${preNames}`,
    });
  } else {
    toast.success(`已加入合成队列：${outName} ×${outQty}`);
  }
  return true;
}

export function cancelManualCraft(jobId: string): void {
  if (useAuthStore.getState().visitorMode.active) return;
  engineClient.send({ type: 'CANCEL_CRAFT', jobId });
}

export function transferFromStorageToBackpack(
  nodeId: string,
  itemId: ItemId,
  amount: number,
): boolean {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式不可存取物品');
    return false;
  }
  if (amount <= 0) return false;
  const runtime = useRuntimeStore.getState();
  const slotLimit = runtime.global.backpackSlotLimit || BACKPACK_SLOT_LIMIT;
  const buildingSlotLimit =
    runtime.global.buildingBagSlotLimit || BUILDING_BAG_SLOT_LIMIT;
  const headroom = Math.floor(
    calcPartitionedSlotHeadroom(
      runtime.global.warehouse,
      itemId,
      slotLimit,
      buildingSlotLimit,
    ),
  );
  if (headroom <= 0) {
    toast.warning('背包格位已满，无法继续取出', {
      description: `背包上限 ${slotLimit} 格，请先消耗或存入部分物品。`,
    });
    return false;
  }
  const actual = Math.min(Math.floor(amount), headroom);
  runtime.applyOptimisticWarehouseDelta({ [itemId]: actual });
  engineClient.send({
    type: 'TRANSFER_STORAGE_TO_BACKPACK',
    nodeId,
    itemId,
    amount: actual,
  });
  return true;
}

export function transferFromBackpackToStorage(
  nodeId: string,
  itemId: ItemId,
  amount: number,
): boolean {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式不可存取物品');
    return false;
  }
  if (amount <= 0) return false;
  const runtime = useRuntimeStore.getState();
  const have = Math.floor(runtime.global.warehouse[itemId] ?? 0);
  const actual = Math.min(have, Math.floor(amount));
  if (actual <= 0) return false;
  runtime.applyOptimisticWarehouseDelta({ [itemId]: -actual });
  engineClient.send({
    type: 'TRANSFER_BACKPACK_TO_STORAGE',
    nodeId,
    itemId,
    amount: actual,
  });
  return true;
}

export function extractEdgeCargoToBackpack(edgeId: string): boolean {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式不可取出传送带物料');
    return false;
  }
  const graphState = useGraphStore.getState();
  const activeGraph = graphState.graphs[graphState.activeBoardId];
  const edge = activeGraph?.edges.find((e) => e.id === edgeId);
  if (edge?.data?.isVeinCoupling) {
    return false;
  }

  const runtime = useRuntimeStore.getState();
  const edgeRuntime = runtime.edgesById[edgeId];
  const itemId = edgeRuntime?.itemId ?? null;
  const rawAmt = edgeRuntime?.inFlightAmount ?? 0;
  if (!itemId || !ITEMS_BY_ID[itemId] || rawAmt <= 0) {
    toast.info('当前传送带暂无在途物料');
    return false;
  }

  const whole = Math.floor(rawAmt);
  const slotLimit = runtime.global.backpackSlotLimit || BACKPACK_SLOT_LIMIT;
  const buildingSlotLimit =
    runtime.global.buildingBagSlotLimit || BUILDING_BAG_SLOT_LIMIT;
  const headroom = Math.floor(
    calcPartitionedSlotHeadroom(
      runtime.global.warehouse,
      itemId,
      slotLimit,
      buildingSlotLimit,
    ),
  );
  if (whole > 0 && headroom <= 0) {
    toast.warning('背包格位已满，无法取出传送带物料', {
      description: `背包上限 ${slotLimit} 格，请先消耗或存入部分物品。`,
    });
    return false;
  }

  const expectedMoved = Math.min(whole, headroom);
  if (expectedMoved > 0) {
    runtime.applyOptimisticWarehouseDelta({ [itemId]: expectedMoved });
  }
  engineClient.send({
    type: 'EXTRACT_EDGE_TO_BACKPACK',
    edgeId,
  });

  const itemName = ITEMS_BY_ID[itemId]?.name ?? itemId;
  if (whole > 0 && expectedMoved < whole) {
    toast.warning(`背包空间不足，已取出 ${itemName} ×${expectedMoved}`, {
      description: '剩余物料仍留在传送带上，请清理背包后再继续取出。',
    });
  } else if (expectedMoved > 0) {
    toast.success(`已一键取出传送带物料：${itemName} ×${expectedMoved}`);
  } else {
    toast.success(`已清空传送带残留物料：${itemName}`);
  }
  return true;
}

export function selectActiveTech(techId: TechId | null): void {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式无法修改科研队列');
    return;
  }
  if (techId === null) {
    clearResearchQueue();
    return;
  }
  enqueueResearchTech(techId, 'prepend');
}

export function enqueueResearchTech(
  techId: TechId,
  mode: 'append' | 'prepend' = 'append',
): void {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式无法修改科研队列');
    return;
  }

  const tech = TECH_BY_ID[techId];
  if (!tech) return;

  const global = useRuntimeStore.getState().global;
  if (!tech.isInfinite && global.unlockedTechIds.includes(techId)) {
    toast.info(`科技「${tech.name}」已完成研究`);
    return;
  }

  const res = buildEnqueuedResearchQueue(
    techId,
    global.researchQueue,
    global.unlockedTechIds,
    mode,
  );
  useRuntimeStore.getState().applyOptimisticResearchQueue(res.nextQueue);
  engineClient.send({ type: 'ENQUEUE_TECH', techId, mode });

  const addedPrereqs = res.addedTechIds.filter((id) => id !== techId);
  const pos = res.nextQueue.indexOf(techId);
  const formatNames = (ids: readonly TechId[]): string =>
    ids.map((id) => TECH_BY_ID[id]?.name ?? id).join(' → ');

  if (res.truncated) {
    if (pos === -1) {
      toast.warning(`科研队列已达上限 (${MAX_RESEARCH_QUEUE} 项)`, {
        description:
          res.addedTechIds.length > 0
            ? `已按前置顺序先排入 ${res.addedTechIds.length} 项前置科技，完整前置链超出 ${MAX_RESEARCH_QUEUE} 项上限。`
            : `请先移出部分排队科技后再排入「${tech.name}」。`,
      });
    } else {
      toast.warning(
        `已排入「${tech.name}」，但队列已截断至上限 ${MAX_RESEARCH_QUEUE} 项`,
        addedPrereqs.length > 0
          ? { description: `连带排入前置：${formatNames(addedPrereqs)}` }
          : undefined,
      );
    }
    return;
  }

  if (mode === 'prepend') {
    const headName = res.nextQueue[0]
      ? (TECH_BY_ID[res.nextQueue[0]]?.name ?? res.nextQueue[0])
      : tech.name;
    if (addedPrereqs.length > 0) {
      toast.success(
        `已插队排入「${tech.name}」及 ${addedPrereqs.length} 项前置`,
        {
          description: `当前优先研究：${headName}（连带前置：${formatNames(addedPrereqs)}）`,
        },
      );
    } else if (res.nextQueue[0] === techId) {
      toast.success(`已置顶优先研究：${tech.name}`);
    } else {
      toast.success(`已将「${tech.name}」依赖链提至队首`, {
        description: `当前优先研究：${headName}`,
      });
    }
    return;
  }

  if (res.addedTechIds.length === 0) {
    if (pos >= 0) {
      toast.info(`「${tech.name}」已在科研队列 #${pos + 1}`);
    }
    return;
  }

  if (addedPrereqs.length > 0) {
    toast.success(`已连带前置排入科研队列 (${res.addedTechIds.length} 项)`, {
      description: `按序排入：${formatNames(res.addedTechIds)}`,
    });
  } else if (res.nextQueue.length === 1) {
    toast.success(`已开始研究：${tech.name}`);
  } else {
    toast.success(`已加入科研队列 #${pos + 1}：${tech.name}`);
  }
}

export function removeResearchQueueTech(techId: TechId): void {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式无法修改科研队列');
    return;
  }

  const global = useRuntimeStore.getState().global;
  const res = removeTechAndDependentsFromQueue(
    techId,
    global.researchQueue,
    global.unlockedTechIds,
  );
  if (res.removedTechIds.length === 0) return;

  useRuntimeStore.getState().applyOptimisticResearchQueue(res.nextQueue);
  engineClient.send({ type: 'REMOVE_TECH_FROM_QUEUE', techId });

  const targetName = TECH_BY_ID[techId]?.name ?? techId;
  const cascaded = res.removedTechIds.filter((id) => id !== techId);
  if (cascaded.length > 0) {
    const names = cascaded.map((id) => TECH_BY_ID[id]?.name ?? id).join('、');
    toast.info(`已移出「${targetName}」及 ${cascaded.length} 项后置依赖`, {
      description: `一并移出：${names}`,
    });
  } else {
    toast.info(`已从科研队列移出：${targetName}`);
  }
}

export function reorderResearchQueueTech(
  techId: TechId,
  direction: 'up' | 'down' | 'top',
): void {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式无法调整科研队列');
    return;
  }

  const global = useRuntimeStore.getState().global;
  const res = reorderResearchQueue(
    techId,
    global.researchQueue,
    global.unlockedTechIds,
    direction,
  );
  if (!res.moved) {
    toast.warning('无法调整该科技顺序', {
      description: '目标位置会破坏前置科技依赖顺序，或已处于边界位置。',
    });
    return;
  }

  useRuntimeStore.getState().applyOptimisticResearchQueue(res.nextQueue);
  engineClient.send({ type: 'REORDER_RESEARCH_QUEUE', techId, direction });

  if (direction === 'top') {
    const techName = TECH_BY_ID[techId]?.name ?? techId;
    toast.success(
      canResearchTech(techId, global.unlockedTechIds)
        ? `已置顶优先研究：${techName}`
        : `已将「${techName}」及其前置链移至队首`,
    );
  }
}

export function clearResearchQueue(): void {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式无法清空科研队列');
    return;
  }
  if (useRuntimeStore.getState().global.researchQueue.length === 0) return;
  useRuntimeStore.getState().applyOptimisticResearchQueue([]);
  engineClient.send({ type: 'CLEAR_RESEARCH_QUEUE' });
  toast.info('已清空科研队列');
}

function buildAutoSaveSlotName(
  homePlanetName: string,
  nextIndex: number,
): string {
  const base = homePlanetName.trim() || '地中海母星';
  const raw =
    nextIndex <= 1
      ? `${base} 自动存档`
      : `${base} 自动存档 #${String(nextIndex).padStart(2, '0')}`;
  return Array.from(raw).slice(0, 40).join('');
}

export async function saveActiveCloudSlotNow(
  silent = false,
): Promise<SaveSlotMeta | null> {
  const auth = useAuthStore.getState();
  if (auth.visitorMode.active || auth.status !== 'authenticated') {
    return null;
  }

  return withCloudSyncLock(async () => {
    const currentAuth = useAuthStore.getState();
    if (
      currentAuth.visitorMode.active ||
      currentAuth.status !== 'authenticated'
    ) {
      return null;
    }

    const genBefore = getLocalDirtyGeneration();
    currentAuth.setCloudSyncStatus('syncing');
    try {
      const engineState =
        (await engineClient.requestSavePayload(1200)) ??
        engineClient.getLastKnownEngineState();
      if (!engineState) {
        currentAuth.setCloudSyncStatus('error');
        if (!silent) {
          toast.error('获取仿真引擎状态超时，已中止保存存档以防数据残缺，请稍后重试');
        }
        return null;
      }

      const graphState = useGraphStore.getState();
      const payload = graphState.toSavePayload(engineState);
      const envelope = createSaveEnvelope(payload, graphState.createdAt);
      const summary = computeSaveSummary(
        graphState.boards,
        graphState.graphs,
        useRuntimeStore.getState().global,
      );

      await saveWorkspaceToIndexedDB(payload, graphState.createdAt, {
        mode: 'dirty',
      }).catch(() => undefined);
      const savedLive = await uploadMySave(envelope, summary);
      const hasNewerDirty = getLocalDirtyGeneration() !== genBefore;
      await markCloudSyncConfirmed(
        savedLive.updatedAt,
        envelope.updatedAt,
        hasNewerDirty,
      ).catch(() => undefined);

      let savedSlot: SaveSlotMeta | null = null;
      let autoCreated = false;
      const latestAuth = useAuthStore.getState();
      const homePlanetName = summary.homePlanetName?.trim() || '地中海母星';

      if (
        latestAuth.activeSaveSlotId !== null &&
        !latestAuth.preferNewSlotOnNextSave
      ) {
        try {
          savedSlot = await overwriteSaveSlot(
            latestAuth.activeSaveSlotId,
            envelope,
            summary,
          );
        } catch (err) {
          if (err instanceof ApiError && err.status === 404) {
            latestAuth.setActiveSaveSlot(null);
          } else {
            throw err;
          }
        }
      }

      if (!savedSlot) {
        const { slots, maxSlots } = await fetchSaveSlots();
        const shouldCreateNew =
          slots.length === 0 ||
          (useAuthStore.getState().preferNewSlotOnNextSave &&
            slots.length < maxSlots);

        if (shouldCreateNew) {
          const autoName = buildAutoSaveSlotName(
            homePlanetName,
            slots.length + 1,
          );
          savedSlot = await createSaveSlot(autoName, envelope, summary);
          autoCreated = true;
        } else {
          savedSlot = await overwriteSaveSlot(slots[0].id, envelope, summary);
        }
      }

      useAuthStore.getState().setActiveSaveSlot({
        id: savedSlot.id,
        name: savedSlot.name,
      });
      graphState.markSaved(savedSlot.updatedAt);
      useAuthStore.getState().setCloudSyncStatus('synced', savedSlot.updatedAt);

      if (!silent) {
        if (autoCreated) {
          toast.success(`已自动创建并保存存档「${savedSlot.name}」`, {
            description: `后续将每 30 秒自动保存至该存档 · 发电 ${summary.powerGenMW.toFixed(2)} MW · 科技 ${summary.techUnlocked}/${TECH_TREE_LIST.length}`,
          });
        } else {
          toast.success(`存档「${savedSlot.name}」已保存`, {
            description: `发电 ${summary.powerGenMW.toFixed(2)} MW · 太阳帆 ${summary.solarSails} · 科技 ${summary.techUnlocked}/${TECH_TREE_LIST.length}`,
          });
        }
      }
      return savedSlot;
    } catch (err) {
      useAuthStore.getState().setCloudSyncStatus('error');
      if (!silent) {
        toast.error('保存存档失败', {
          description: err instanceof Error ? err.message : String(err),
        });
      }
      return null;
    }
  });
}

export async function syncSaveToCloudNow(silent = false): Promise<boolean> {
  const auth = useAuthStore.getState();
  if (auth.visitorMode.active || auth.status !== 'authenticated') {
    return false;
  }

  return withCloudSyncLock(async () => {
    const currentAuth = useAuthStore.getState();
    if (
      currentAuth.visitorMode.active ||
      currentAuth.status !== 'authenticated'
    ) {
      return false;
    }

    const genBefore = getLocalDirtyGeneration();
    currentAuth.setCloudSyncStatus('syncing');
    try {
      const engineState =
        (await engineClient.requestSavePayload(1200)) ??
        engineClient.getLastKnownEngineState();
      if (!engineState) {
        currentAuth.setCloudSyncStatus('error');
        if (!silent) {
          toast.error('获取仿真引擎状态超时，已中止云端同步以防存档残缺，请稍后重试');
        }
        return false;
      }
      const graphState = useGraphStore.getState();
      const payload = graphState.toSavePayload(engineState);
      const envelope = createSaveEnvelope(payload, graphState.createdAt);
      const summary = computeSaveSummary(
        graphState.boards,
        graphState.graphs,
        useRuntimeStore.getState().global,
      );

      await saveWorkspaceToIndexedDB(payload, graphState.createdAt, {
        mode: 'dirty',
      });
      const saved = await uploadMySave(envelope, summary);
      const hasNewerDirty = getLocalDirtyGeneration() !== genBefore;
      await markCloudSyncConfirmed(
        saved.updatedAt,
        envelope.updatedAt,
        hasNewerDirty,
      );
      graphState.markSaved(saved.updatedAt);
      currentAuth.setCloudSyncStatus('synced', saved.updatedAt);

      if (!silent) {
        toast.success('云端快照已同步', {
          description: `发电 ${summary.powerGenMW.toFixed(2)} MW · 太阳帆 ${summary.solarSails} · 科技 ${summary.techUnlocked}/${TECH_TREE_LIST.length}`,
        });
      }
      return true;
    } catch (err) {
      currentAuth.setCloudSyncStatus('error');
      if (!silent) {
        toast.error('云端同步失败', {
          description: err instanceof Error ? err.message : String(err),
        });
      }
      return false;
    }
  });
}

export async function renameHomePlanetAndSync(
  rawName: string,
): Promise<boolean> {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式不可修改母星名称');
    return false;
  }
  const trimmed = rawName.trim();
  if (!trimmed) {
    toast.error('母星名称不能为空');
    return false;
  }
  if (Array.from(trimmed).length > 24) {
    toast.error('母星名称长度不能超过 24 个字符');
    return false;
  }

  const renamed = useGraphStore.getState().renameHomePlanet(trimmed);
  if (!renamed) return false;

  // Immediately push to cloud so neighbors can see the updated home planet name right away
  if (useAuthStore.getState().status === 'authenticated') {
    await syncSaveToCloudNow(true).catch(() => false);
  }
  return true;
}

export async function createCloudSaveSlot(
  rawName: string,
): Promise<SaveSlotMeta | null> {
  const auth = useAuthStore.getState();
  if (auth.visitorMode.active) {
    toast.warning('只读观摩模式不可保存存档');
    return null;
  }
  if (auth.status !== 'authenticated') {
    toast.error('请先登录后再保存云端存档');
    return null;
  }

  const name = rawName.trim();
  if (!name) {
    toast.error('请输入存档名称');
    return null;
  }
  if (Array.from(name).length > 40) {
    toast.error('存档名称长度不能超过 40 个字符');
    return null;
  }

  const engineState =
    (await engineClient.requestSavePayload(1200)) ??
    engineClient.getLastKnownEngineState();
  if (!engineState) {
    toast.error('获取仿真引擎状态超时，请稍后重试');
    return null;
  }

  const graphState = useGraphStore.getState();
  const payload = graphState.toSavePayload(engineState);
  const envelope = createSaveEnvelope(payload, graphState.createdAt);
  const summary = computeSaveSummary(
    graphState.boards,
    graphState.graphs,
    useRuntimeStore.getState().global,
  );

  const slot = await createSaveSlot(name, envelope, summary);
  useAuthStore.getState().setActiveSaveSlot({ id: slot.id, name: slot.name });
  return slot;
}

export async function overwriteCloudSaveSlot(
  slotId: number,
  name?: string,
): Promise<SaveSlotMeta | null> {
  const auth = useAuthStore.getState();
  if (auth.visitorMode.active) {
    toast.warning('只读观摩模式不可覆盖存档');
    return null;
  }
  if (auth.status !== 'authenticated') {
    toast.error('请先登录后再覆盖云端存档');
    return null;
  }

  const engineState =
    (await engineClient.requestSavePayload(1200)) ??
    engineClient.getLastKnownEngineState();
  if (!engineState) {
    toast.error('获取仿真引擎状态超时，请稍后重试');
    return null;
  }

  const graphState = useGraphStore.getState();
  const payload = graphState.toSavePayload(engineState);
  const envelope = createSaveEnvelope(payload, graphState.createdAt);
  const summary = computeSaveSummary(
    graphState.boards,
    graphState.graphs,
    useRuntimeStore.getState().global,
  );

  const slot = await overwriteSaveSlot(slotId, envelope, summary, name);
  useAuthStore.getState().setActiveSaveSlot({ id: slot.id, name: slot.name });
  return slot;
}

export async function loadCloudSaveSlot(slotId: number): Promise<boolean> {
  const auth = useAuthStore.getState();
  if (auth.visitorMode.active) {
    toast.warning('只读观摩模式不可读取存档，请先返回自己的母星');
    return false;
  }
  if (auth.status !== 'authenticated') {
    toast.error('请先登录后再读取云端存档');
    return false;
  }

  const slot = await fetchSaveSlot(slotId);
  const parsed = migrateAndValidateEnvelope(slot.envelope);
  if (!parsed.ok) {
    toast.error('存档解析失败', { description: parsed.error });
    return false;
  }

  await rehydrateWorkspaceFromSave(parsed.envelope.payload, {
    createdAt: parsed.envelope.createdAt,
    updatedAt: Date.now(),
  });

  useAuthStore.getState().setActiveSaveSlot({ id: slot.id, name: slot.name });

  // Immediately sync active workspace to /api/saves/me so page refresh preserves loaded save
  await syncSaveToCloudNow(true).catch(() => false);
  return true;
}

export async function visitNeighborPlanet(username: string): Promise<boolean> {
  try {
    const res = await fetchNeighborSave(username);
    const ownerLabel = res.owner.displayName?.trim() || res.owner.username;
    if (!res.save || !res.save.envelope) {
      toast.info(`${ownerLabel} 尚未上传星球存档快照`);
      return false;
    }

    const parsed = migrateAndValidateEnvelope(res.save.envelope);
    if (!parsed.ok) {
      toast.error('无法解析对方星球存档', { description: parsed.error });
      return false;
    }

    const auth = useAuthStore.getState();
    let ownBackup = auth.visitorMode.ownBackup;
    if (!auth.visitorMode.active) {
      // Back up our current factory + engine state before switching
      const ownEngineState =
        (await engineClient.requestSavePayload(1200)) ??
        engineClient.getLastKnownEngineState();
      if (!ownEngineState) {
        toast.error('获取当前母星仿真状态超时，已取消观摩以防丢档，请稍后重试');
        return false;
      }
      const ownGraph = useGraphStore.getState();
      const ownPayload = ownGraph.toSavePayload(ownEngineState);
      ownBackup = createSaveEnvelope(ownPayload, ownGraph.createdAt);
      // Persist locally as safety net
      await saveWorkspaceToIndexedDB(ownPayload, ownGraph.createdAt).catch(
        () => undefined,
      );
    }

    if (!ownBackup) return false;

    const visitedHomeBoard =
      parsed.envelope.payload.boards.find(
        (b) => b.id === 'board-mediterranean' || b.planetSlot === 1,
      ) ?? parsed.envelope.payload.boards[0];
    const resolvedHomePlanetName =
      res.owner.homePlanetName?.trim() ||
      visitedHomeBoard?.name?.trim() ||
      null;

    engineClient.withSuppressedGraphPatch(() => {
      auth.enterVisitorMode({
        ownerUsername: res.owner.username,
        ownerDisplayName: ownerLabel,
        ownerHomePlanetName: resolvedHomePlanetName,
        ownerCreatedAt: res.owner.createdAt,
        snapshotUpdatedAt: res.save!.updatedAt,
        ownBackup: ownBackup!,
      });

      useGraphStore.getState().hydrateFromSave(parsed.envelope.payload, {
        createdAt: parsed.envelope.createdAt,
        updatedAt: parsed.envelope.updatedAt,
      });
    });

    useRuntimeStore.getState().resetRuntime();

    engineClient.send({
      type: 'INIT_SNAPSHOT',
      snapshot: useGraphStore.getState().toEngineSnapshot(),
      engineState: parsed.envelope.payload.engineState,
      speed: usePreferencesStore.getState().simulationSpeed,
      // Do not run offline catch-up mutation when observing neighbor's static snapshot
      nowMs: parsed.envelope.payload.engineState?.savedAtMs ?? Date.now(),
    });

    const planetSuffix = resolvedHomePlanetName
      ? ` · 母星「${resolvedHomePlanetName}」`
      : '';
    toast.info(`已进入只读观摩模式：${ownerLabel}${planetSuffix}`, {
      description: '本地 Worker 正在实时演算对方产线，所有编辑与存档写入已锁定。',
    });
    return true;
  } catch (err) {
    toast.error('载入同事星球失败', {
      description: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

export function returnToOwnPlanet(): void {
  const backup = useAuthStore.getState().visitorMode.ownBackup;
  if (!backup) return;

  let mergedCount = 0;

  engineClient.withSuppressedGraphPatch(() => {
    useGraphStore.getState().hydrateFromSave(backup.payload, {
      createdAt: backup.createdAt,
      updatedAt: backup.updatedAt,
    });

    // Merge any cross-planet copied blueprints stashed in localStorage during neighbor visit
    try {
      const raw = window.localStorage.getItem(COPIED_BLUEPRINTS_STORAGE_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const validBlueprints: BlueprintModuleSpec[] = [];
          for (const item of parsed) {
            const sanitized = sanitizeAndRecomputeBlueprint(item, {
              preserveTemplateId: true,
            });
            if (sanitized.ok) {
              validBlueprints.push(sanitized.spec);
            }
          }
          if (validBlueprints.length > 0) {
            mergedCount = useGraphStore
              .getState()
              .mergeSavedBlueprints(validBlueprints);
          }
        }
        window.localStorage.removeItem(COPIED_BLUEPRINTS_STORAGE_KEY);
      }
    } catch {
      // Ignore malformed localStorage cache
    }
  });

  useRuntimeStore.getState().resetRuntime();

  engineClient.send({
    type: 'INIT_SNAPSHOT',
    snapshot: useGraphStore.getState().toEngineSnapshot(),
    engineState: backup.payload.engineState,
    speed: usePreferencesStore.getState().simulationSpeed,
    nowMs: Date.now(),
  });

  // Switch off visitor mode ONLY AFTER graph hydrate + new epoch INIT_SNAPSHOT + runtime reset
  useAuthStore.getState().exitVisitorMode();

  if (mergedCount > 0) {
    engineClient.markPersistenceDirty();
  }

  toast.success('已返回我的母星', {
    description:
      mergedCount > 0
        ? `你的产线状态已恢复，并已带回 ${mergedCount} 个跨星复制蓝图。`
        : '你的产线状态与编辑权限已完整恢复。',
  });
}

function buildNetMaterialDeltas(
  spend: MaterialCost,
  refund: MaterialCost,
): Partial<Record<ItemId, number>> {
  const deltas: Partial<Record<ItemId, number>> = {};
  for (const [k, v] of Object.entries(spend)) {
    if (typeof v === 'number' && v > 0) {
      const key = k as ItemId;
      deltas[key] = (deltas[key] ?? 0) - v;
    }
  }
  for (const [k, v] of Object.entries(refund)) {
    if (typeof v === 'number' && v > 0) {
      const key = k as ItemId;
      deltas[key] = (deltas[key] ?? 0) + v;
    }
  }
  for (const k of Object.keys(deltas) as ItemId[]) {
    if (deltas[k] === 0) {
      delete deltas[k];
    }
  }
  return deltas;
}

function aggregateNetTransitions(
  transitions: ReadonlyArray<{ spend: MaterialCost; refund: MaterialCost }>,
): { spend: MaterialCost; refund: MaterialCost } {
  const balance: Partial<Record<ItemId, number>> = {};
  for (const t of transitions) {
    for (const [k, v] of Object.entries(t.spend)) {
      if (typeof v === 'number' && v > 0) {
        const key = k as ItemId;
        balance[key] = (balance[key] ?? 0) + v;
      }
    }
    for (const [k, v] of Object.entries(t.refund)) {
      if (typeof v === 'number' && v > 0) {
        const key = k as ItemId;
        balance[key] = (balance[key] ?? 0) - v;
      }
    }
  }
  const spend: MaterialCost = {};
  const refund: MaterialCost = {};
  for (const [k, net] of Object.entries(balance)) {
    if (typeof net !== 'number' || net === 0) continue;
    const key = k as ItemId;
    if (net > 0) spend[key] = net;
    else refund[key] = Math.abs(net);
  }
  return { spend, refund };
}

function buildStorageUpgradeDataPatch(
  node: Node<FactoryNodeData>,
  targetBuildingId: BuildingId,
): Partial<FactoryNodeData> | undefined {
  if (node.data.buildingId === 'storage_mk1' && targetBuildingId === 'storage_mk2') {
    const nextFilters: Record<string, ItemId | null> = {
      ...(node.data.portOutFilters ?? {}),
    };
    if (node.data.storageOutFilter && nextFilters['out-0'] === undefined) {
      nextFilters['out-0'] = node.data.storageOutFilter;
    }
    return {
      portOutFilters: nextFilters,
      storageOutFilter: null,
    };
  }
  if (node.data.buildingId === 'storage_mk2' && targetBuildingId === 'storage_mk1') {
    const preserved: Record<string, ItemId | null> = {};
    for (const h of ['out-0', 'out-1', 'out-2'] as const) {
      const f = node.data.portOutFilters?.[h];
      if (f) {
        preserved[h] = f;
      }
    }
    return {
      storageOutFilter: preserved['out-0'] ?? null,
      portOutFilters: Object.keys(preserved).length > 0 ? preserved : undefined,
    };
  }
  return undefined;
}

export function tryUpgradeNodeBuilding(
  nodeId: string,
  targetBuildingId: BuildingId,
): boolean {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式禁止升降级建筑');
    return false;
  }

  const graphState = useGraphStore.getState();
  const activeGraph = graphState.graphs[graphState.activeBoardId];
  const node = activeGraph?.nodes.find((n) => n.id === nodeId);
  if (!node) return false;

  const fromId = node.data.buildingId;
  if (fromId === targetBuildingId) return false;

  const chain = getBuildingUpgradeChain(fromId);
  if (!chain || !chain.includes(targetBuildingId)) {
    toast.warning('无法原地替换该建筑', {
      description: '仅支持同系列建筑原地升降级（行星内物流站与星际物流站不可互升）。',
    });
    return false;
  }

  const runtimeState = useRuntimeStore.getState();
  const unlocked = getUnlockedBuildings(runtimeState.global.unlockedTechIds);
  if (!unlocked.has(targetBuildingId)) {
    const reqTech = getRequiredTechForBuilding(targetBuildingId);
    toast.warning('目标建筑尚未解锁', {
      description: reqTech
        ? `请先在科技树研究：${reqTech.name}`
        : `请先解锁前置科技后再升级至 ${BUILDINGS_BY_ID[targetBuildingId].name}。`,
    });
    return false;
  }

  const stackCount = Math.max(1, node.data.stackCount || 1);

  if (fromId === 'storage_mk2' && targetBuildingId === 'storage_mk1') {
    const mk1Ports = getNodePorts({
      ...node.data,
      buildingId: 'storage_mk1',
    });
    const validMk1In = new Set(mk1Ports.inputs.map((p) => p.id));
    const validMk1Out = new Set(mk1Ports.outputs.map((p) => p.id));
    const hasExtraPortBelt = activeGraph.edges.some(
      (e) =>
        (e.target === nodeId && !validMk1In.has(e.targetHandle ?? 'in-0')) ||
        (e.source === nodeId && !validMk1Out.has(e.sourceHandle ?? 'out-0')),
    );
    if (hasExtraPortBelt) {
      toast.warning('请先拆除大型储物仓 #4 ~ #6 端口的传送带再降级');
      return false;
    }

    const usedSlots = runtimeState.nodesById[nodeId]?.storageUsedSlots ?? 0;
    const mk1Limit = STORAGE_SLOTS_PER_STACK * stackCount;
    if (usedSlots > mk1Limit) {
      toast.warning('当前存货格数超出小型储物仓上限，请先转移部分物品', {
        description: `当前已用 ${usedSlots} 格，小型储物仓上限为 ${mk1Limit} 格。`,
      });
      return false;
    }
  }

  const { spend, refund } = computeBuildingTransitionDelta(
    fromId,
    targetBuildingId,
    stackCount,
  );
  if (Object.keys(spend).length > 0) {
    const afford = canAffordMaterialCost(
      runtimeState.global.warehouse,
      spend,
      1,
    );
    if (!afford.ok) {
      toast.warning('背包材料不足，无法升降级建筑', {
        description: `缺少：${formatMaterialSummary(afford.missing)}`,
      });
      return false;
    }
  }

  const dataPatch = buildStorageUpgradeDataPatch(node, targetBuildingId);
  const upgraded = graphState.upgradeNodeBuilding(
    nodeId,
    targetBuildingId,
    dataPatch,
  );
  if (!upgraded) return false;

  applyMaterialDelta(buildNetMaterialDeltas(spend, refund));

  const isUpgrade = chain.indexOf(targetBuildingId) > chain.indexOf(fromId);
  const targetDef = BUILDINGS_BY_ID[targetBuildingId];
  const parts: string[] = [];
  if (Object.keys(spend).length > 0) {
    parts.push(`补扣：${formatMaterialSummary(spend)}`);
  }
  if (Object.keys(refund).length > 0) {
    parts.push(`退还：${formatMaterialSummary(refund)}`);
  }
  toast.success(
    isUpgrade
      ? `已原地升级为 [${targetDef.code}] ${targetDef.name}`
      : `已原地降级为 [${targetDef.code}] ${targetDef.name}`,
    parts.length > 0 ? { description: parts.join(' · ') } : undefined,
  );
  return true;
}

interface BatchBeltCandidate {
  edge: Edge<EngineeringEdgeData>;
  fromTier: BeltTier;
  targetTier: BeltTier;
  segments: number;
  spend: MaterialCost;
  refund: MaterialCost;
}

interface BatchSorterCandidate {
  edge: Edge<EngineeringEdgeData>;
  fromTier: SorterTier;
  targetTier: SorterTier;
  sorterCount: number;
  spend: MaterialCost;
  refund: MaterialCost;
  nextSorterPaidCost: MaterialCost;
}

interface BatchBuildingCandidate {
  node: Node<FactoryNodeData>;
  fromId: BuildingId;
  targetId: BuildingId;
  spend: MaterialCost;
  refund: MaterialCost;
}

export interface BatchUpgradePreview {
  beltCount: number;
  beltTargetTier: BeltTier;
  beltSpend: MaterialCost;
  beltRefund: MaterialCost;
  sorterEdgeCount: number;
  sorterUnitCount: number;
  sorterTargetTier: SorterTier;
  sorterSpend: MaterialCost;
  sorterRefund: MaterialCost;
  buildingCount: number;
  buildingSpend: MaterialCost;
  buildingRefund: MaterialCost;
}

function collectBatchUpgradeCandidates(
  nodes: readonly Node<FactoryNodeData>[],
  edges: readonly Edge<EngineeringEdgeData>[],
  selectedNodeId: string | null,
  selectedEdgeId: string | null,
  unlockedTechIds: readonly TechId[],
): {
  beltTargetTier: BeltTier;
  belts: BatchBeltCandidate[];
  sorterTargetTier: SorterTier;
  sorters: BatchSorterCandidate[];
  buildings: BatchBuildingCandidate[];
} {
  const rawSelectedNodes = nodes.filter((n) => n.selected);
  const selectedNodes =
    rawSelectedNodes.length > 0
      ? rawSelectedNodes
      : selectedNodeId
        ? nodes.filter((n) => n.id === selectedNodeId)
        : [];
  const selectedNodeIdSet = new Set(selectedNodes.map((n) => n.id));

  const maxBeltTier = getMaxBeltTier(unlockedTechIds);
  const maxSorterTier = getMaxSorterTier(unlockedTechIds);
  const belts: BatchBeltCandidate[] = [];
  const sorters: BatchSorterCandidate[] = [];

  const hasAnyEdgeSelected =
    selectedEdgeId !== null || edges.some((e) => Boolean(e.selected));
  if (selectedNodeIdSet.size === 0 && !hasAnyEdgeSelected) {
    return {
      beltTargetTier: maxBeltTier,
      belts,
      sorterTargetTier: maxSorterTier,
      sorters,
      buildings: [],
    };
  }

  for (const edge of edges) {
    if (edge.data?.isVeinCoupling) continue;
    const edgeSelected =
      Boolean(edge.selected) ||
      (selectedEdgeId !== null && edge.id === selectedEdgeId);
    const srcSelected = selectedNodeIdSet.has(edge.source);
    const tgtSelected = selectedNodeIdSet.has(edge.target);

    if (!edgeSelected && !srcSelected && !tgtSelected) {
      continue;
    }

    const inBeltScope = edgeSelected || (srcSelected && tgtSelected);
    if (inBeltScope) {
      const fromTier: BeltTier = edge.data?.beltTier ?? 1;
      if (fromTier < maxBeltTier) {
        const segments =
          edge.data?.billedSegments === 0
            ? 0
            : Math.max(1, edge.data?.billedSegments ?? 1);
        const { spend, refund } =
          segments > 0
            ? computeBeltTransitionDelta(fromTier, maxBeltTier, segments)
            : { spend: {}, refund: {} };
        belts.push({
          edge,
          fromTier,
          targetTier: maxBeltTier,
          segments,
          spend,
          refund,
        });
      }
    }

    if (!edge.data?.isUnderground) {
      const endpoints = resolveEdgeSorterEndpoints(edge, nodes);
      const inSorterScope =
        endpoints.count > 0 &&
        (edgeSelected ||
          (srcSelected && endpoints.srcNeedsSorter) ||
          (tgtSelected && endpoints.tgtNeedsSorter) ||
          (srcSelected && tgtSelected));
      if (inSorterScope) {
        const fin = computeEdgeSorterTransitionFinancials(
          edge,
          nodes,
          maxSorterTier,
        );
        if (fin.sorterCount > 0 && fin.currentTier < maxSorterTier) {
          sorters.push({
            edge,
            fromTier: fin.currentTier,
            targetTier: maxSorterTier,
            sorterCount: fin.sorterCount,
            spend: fin.spend,
            refund: fin.refund,
            nextSorterPaidCost: fin.nextSorterPaidCost,
          });
        }
      }
    }
  }

  const unlockedBuildings = getUnlockedBuildings(unlockedTechIds);
  const buildings: BatchBuildingCandidate[] = [];
  for (const node of selectedNodes) {
    const fromId = node.data.buildingId;
    const chain = getBuildingUpgradeChain(fromId);
    if (!chain) continue;
    const currIdx = chain.indexOf(fromId);
    if (currIdx < 0) continue;

    let targetId: BuildingId | null = null;
    for (let i = chain.length - 1; i > currIdx; i--) {
      if (unlockedBuildings.has(chain[i])) {
        targetId = chain[i];
        break;
      }
    }
    if (!targetId) continue;

    const stackCount = Math.max(1, node.data.stackCount || 1);
    const { spend, refund } = computeBuildingTransitionDelta(
      fromId,
      targetId,
      stackCount,
    );
    buildings.push({
      node,
      fromId,
      targetId,
      spend,
      refund,
    });
  }

  return {
    beltTargetTier: maxBeltTier,
    belts,
    sorterTargetTier: maxSorterTier,
    sorters,
    buildings,
  };
}

export function computeBatchUpgradePreview(
  nodes: readonly Node<FactoryNodeData>[],
  edges: readonly Edge<EngineeringEdgeData>[],
  selectedNodeId: string | null,
  selectedEdgeId: string | null,
  unlockedTechIds: readonly TechId[],
): BatchUpgradePreview {
  const { beltTargetTier, belts, sorterTargetTier, sorters, buildings } =
    collectBatchUpgradeCandidates(
      nodes,
      edges,
      selectedNodeId,
      selectedEdgeId,
      unlockedTechIds,
    );
  const beltNet = aggregateNetTransitions(belts);
  const sorterNet = aggregateNetTransitions(sorters);
  const buildingNet = aggregateNetTransitions(buildings);
  const sorterUnitCount = sorters.reduce((sum, s) => sum + s.sorterCount, 0);
  return {
    beltCount: belts.length,
    beltTargetTier,
    beltSpend: beltNet.spend,
    beltRefund: beltNet.refund,
    sorterEdgeCount: sorters.length,
    sorterUnitCount,
    sorterTargetTier,
    sorterSpend: sorterNet.spend,
    sorterRefund: sorterNet.refund,
    buildingCount: buildings.length,
    buildingSpend: buildingNet.spend,
    buildingRefund: buildingNet.refund,
  };
}

export function getBatchUpgradePreview(): BatchUpgradePreview {
  const graphState = useGraphStore.getState();
  const activeGraph = graphState.graphs[graphState.activeBoardId];
  const unlockedTechIds = useRuntimeStore.getState().global.unlockedTechIds;
  return computeBatchUpgradePreview(
    activeGraph?.nodes ?? [],
    activeGraph?.edges ?? [],
    graphState.selectedNodeId,
    graphState.selectedEdgeId,
    unlockedTechIds,
  );
}

export function tryBatchUpgradeSelectedBelts(): number {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式禁止批量升级传送带');
    return 0;
  }

  const graphState = useGraphStore.getState();
  const activeGraph = graphState.graphs[graphState.activeBoardId];
  if (!activeGraph) return 0;

  const runtimeGlobal = useRuntimeStore.getState().global;
  const { beltTargetTier, belts } = collectBatchUpgradeCandidates(
    activeGraph.nodes,
    activeGraph.edges,
    graphState.selectedNodeId,
    graphState.selectedEdgeId,
    runtimeGlobal.unlockedTechIds,
  );

  if (belts.length === 0) {
    toast.info('选中范围内没有可升级的传送带');
    return 0;
  }

  const totalNet = aggregateNetTransitions(belts);
  const fullAfford = canAffordMaterialCost(
    runtimeGlobal.warehouse,
    totalNet.spend,
    1,
  );

  if (fullAfford.ok) {
    const batchUpdatesMap = new Map<
      string,
      { edgeId: string; beltTier: BeltTier; nextPaidCost: MaterialCost }
    >();
    for (const item of belts) {
      const nextPaidCost =
        item.segments > 0
          ? computeBeltBuildCost(beltTargetTier, item.segments)
          : {};
      batchUpdatesMap.set(item.edge.id, {
        edgeId: item.edge.id,
        beltTier: beltTargetTier,
        nextPaidCost,
      });
      const chain = findLinkedTunnelChain(
        item.edge,
        activeGraph.nodes,
        activeGraph.edges,
      );
      if (chain) {
        for (const stub of chain.zeroBilledStubs) {
          if (!batchUpdatesMap.has(stub.id)) {
            batchUpdatesMap.set(stub.id, {
              edgeId: stub.id,
              beltTier: beltTargetTier,
              nextPaidCost: {},
            });
          }
        }
      }
    }
    graphState.batchUpdateEdgeBeltTiers(Array.from(batchUpdatesMap.values()));
    applyMaterialDelta(buildNetMaterialDeltas(totalNet.spend, totalNet.refund));

    const spec = BELT_SPECS[beltTargetTier];
    const parts: string[] = [];
    if (Object.keys(totalNet.spend).length > 0) {
      parts.push(`消耗：${formatMaterialSummary(totalNet.spend)}`);
    }
    if (Object.keys(totalNet.refund).length > 0) {
      parts.push(`退还：${formatMaterialSummary(totalNet.refund)}`);
    }
    toast.success(`已批量升级 ${belts.length} 条传送带至 ${spec.name}`, {
      description: parts.length > 0 ? parts.join(' · ') : `运力 ${spec.ratePerMin}/m`,
    });
    return belts.length;
  }

  // Partial settlement in order (committed atomically in one store mutation)
  const simPool: Partial<Record<ItemId, number>> = { ...runtimeGlobal.warehouse };
  const appliedTransitions: Array<{ spend: MaterialCost; refund: MaterialCost }> = [];
  const partialUpdatesMap = new Map<
    string,
    { edgeId: string; beltTier: BeltTier; nextPaidCost: MaterialCost }
  >();
  let upgradedCount = 0;
  let skippedCount = 0;

  for (const item of belts) {
    const afford = canAffordMaterialCost(simPool, item.spend, 1);
    if (!afford.ok) {
      skippedCount += 1;
      continue;
    }
    const stepDeltas = buildNetMaterialDeltas(item.spend, item.refund);
    for (const [k, delta] of Object.entries(stepDeltas)) {
      if (typeof delta === 'number') {
        const key = k as ItemId;
        simPool[key] = Math.max(0, (simPool[key] ?? 0) + delta);
      }
    }
    const nextPaidCost =
      item.segments > 0
        ? computeBeltBuildCost(beltTargetTier, item.segments)
        : {};
    partialUpdatesMap.set(item.edge.id, {
      edgeId: item.edge.id,
      beltTier: beltTargetTier,
      nextPaidCost,
    });
    const chain = findLinkedTunnelChain(
      item.edge,
      activeGraph.nodes,
      activeGraph.edges,
    );
    if (chain) {
      for (const stub of chain.zeroBilledStubs) {
        if (!partialUpdatesMap.has(stub.id)) {
          partialUpdatesMap.set(stub.id, {
            edgeId: stub.id,
            beltTier: beltTargetTier,
            nextPaidCost: {},
          });
        }
      }
    }
    appliedTransitions.push(item);
    upgradedCount += 1;
  }

  if (upgradedCount === 0) {
    toast.warning('背包材料不足，无法升级选中的传送带', {
      description: `全量升级缺少：${formatMaterialSummary(fullAfford.missing)}`,
    });
    return 0;
  }

  graphState.batchUpdateEdgeBeltTiers(Array.from(partialUpdatesMap.values()));
  const appliedNet = aggregateNetTransitions(appliedTransitions);
  applyMaterialDelta(buildNetMaterialDeltas(appliedNet.spend, appliedNet.refund));
  toast.warning(
    `已升级 ${upgradedCount} 条传送带至 ${BELT_SPECS[beltTargetTier].name}（跳过 ${skippedCount} 条）`,
    {
      description: '其余传送带因背包材料不足已跳过。',
    },
  );
  return upgradedCount;
}

export function tryBatchUpgradeSelectedSorters(): number {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式禁止批量升级分拣器');
    return 0;
  }

  const graphState = useGraphStore.getState();
  const activeGraph = graphState.graphs[graphState.activeBoardId];
  if (!activeGraph) return 0;

  const runtimeGlobal = useRuntimeStore.getState().global;
  const { sorterTargetTier, sorters } = collectBatchUpgradeCandidates(
    activeGraph.nodes,
    activeGraph.edges,
    graphState.selectedNodeId,
    graphState.selectedEdgeId,
    runtimeGlobal.unlockedTechIds,
  );

  if (sorters.length === 0) {
    toast.info('选中范围内没有可升级的端口分拣器');
    return 0;
  }

  const totalNet = aggregateNetTransitions(sorters);
  const fullAfford = canAffordMaterialCost(
    runtimeGlobal.warehouse,
    totalNet.spend,
    1,
  );

  if (fullAfford.ok) {
    const totalUnits = sorters.reduce((sum, s) => sum + s.sorterCount, 0);
    graphState.batchUpdateEdgeSorterTiers(
      sorters.map((item) => ({
        edgeId: item.edge.id,
        sorterTier: sorterTargetTier,
        sorterCount: item.sorterCount,
        nextSorterPaidCost: item.nextSorterPaidCost,
      })),
    );
    applyMaterialDelta(buildNetMaterialDeltas(totalNet.spend, totalNet.refund));

    const spec = SORTER_SPECS[sorterTargetTier];
    const parts: string[] = [];
    if (Object.keys(totalNet.spend).length > 0) {
      parts.push(`消耗：${formatMaterialSummary(totalNet.spend)}`);
    }
    if (Object.keys(totalNet.refund).length > 0) {
      parts.push(`退还：${formatMaterialSummary(totalNet.refund)}`);
    }
    toast.success(
      `已批量升级 ${totalUnits} 只端口分拣器至 ${spec.shortLabel}`,
      {
        description:
          parts.length > 0 ? parts.join(' · ') : `单口上限 ${spec.ratePerMin}/m`,
      },
    );
    return sorters.length;
  }

  const simPool: Partial<Record<ItemId, number>> = { ...runtimeGlobal.warehouse };
  const appliedTransitions: Array<{ spend: MaterialCost; refund: MaterialCost }> = [];
  const partialUpdates: Array<{
    edgeId: string;
    sorterTier: SorterTier;
    sorterCount: number;
    nextSorterPaidCost: MaterialCost;
  }> = [];
  let upgradedEdges = 0;
  let upgradedUnits = 0;
  let skippedEdges = 0;

  for (const item of sorters) {
    const afford = canAffordMaterialCost(simPool, item.spend, 1);
    if (!afford.ok) {
      skippedEdges += 1;
      continue;
    }
    const stepDeltas = buildNetMaterialDeltas(item.spend, item.refund);
    for (const [k, delta] of Object.entries(stepDeltas)) {
      if (typeof delta === 'number') {
        const key = k as ItemId;
        simPool[key] = Math.max(0, (simPool[key] ?? 0) + delta);
      }
    }
    partialUpdates.push({
      edgeId: item.edge.id,
      sorterTier: sorterTargetTier,
      sorterCount: item.sorterCount,
      nextSorterPaidCost: item.nextSorterPaidCost,
    });
    appliedTransitions.push(item);
    upgradedEdges += 1;
    upgradedUnits += item.sorterCount;
  }

  if (upgradedEdges === 0) {
    toast.warning('背包材料不足，无法升级选中的分拣器', {
      description: `全量升级缺少：${formatMaterialSummary(fullAfford.missing)}`,
    });
    return 0;
  }

  graphState.batchUpdateEdgeSorterTiers(partialUpdates);
  const appliedNet = aggregateNetTransitions(appliedTransitions);
  applyMaterialDelta(buildNetMaterialDeltas(appliedNet.spend, appliedNet.refund));
  toast.warning(
    `已升级 ${upgradedUnits} 只分拣器至 ${SORTER_SPECS[sorterTargetTier].shortLabel}（跳过 ${skippedEdges} 条连线）`,
    {
      description: '其余端口分拣器因背包材料不足已跳过。',
    },
  );
  return upgradedEdges;
}

export function tryBatchUpgradeSelectedBuildings(): number {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式禁止批量升级建筑');
    return 0;
  }

  const graphState = useGraphStore.getState();
  const activeGraph = graphState.graphs[graphState.activeBoardId];
  if (!activeGraph) return 0;

  const runtimeGlobal = useRuntimeStore.getState().global;
  const { buildings } = collectBatchUpgradeCandidates(
    activeGraph.nodes,
    activeGraph.edges,
    graphState.selectedNodeId,
    graphState.selectedEdgeId,
    runtimeGlobal.unlockedTechIds,
  );

  if (buildings.length === 0) {
    toast.info('选中范围内没有可升级的同系建筑');
    return 0;
  }

  const totalNet = aggregateNetTransitions(buildings);
  const fullAfford = canAffordMaterialCost(
    runtimeGlobal.warehouse,
    totalNet.spend,
    1,
  );

  if (fullAfford.ok) {
    graphState.batchUpgradeNodeBuildings(
      buildings.map((item) => ({
        nodeId: item.node.id,
        targetBuildingId: item.targetId,
        dataPatch: buildStorageUpgradeDataPatch(item.node, item.targetId),
      })),
    );
    applyMaterialDelta(buildNetMaterialDeltas(totalNet.spend, totalNet.refund));

    const parts: string[] = [];
    if (Object.keys(totalNet.spend).length > 0) {
      parts.push(`补扣：${formatMaterialSummary(totalNet.spend)}`);
    }
    if (Object.keys(totalNet.refund).length > 0) {
      parts.push(`退还：${formatMaterialSummary(totalNet.refund)}`);
    }
    toast.success(
      `已批量升级 ${buildings.length} 座建筑至当前最高已解锁等级`,
      parts.length > 0 ? { description: parts.join(' · ') } : undefined,
    );
    return buildings.length;
  }

  // Partial settlement in order (committed atomically in one store mutation)
  const simPool: Partial<Record<ItemId, number>> = { ...runtimeGlobal.warehouse };
  const appliedTransitions: Array<{ spend: MaterialCost; refund: MaterialCost }> = [];
  const partialUpdates: Array<{
    nodeId: string;
    targetBuildingId: BuildingId;
    dataPatch?: Partial<FactoryNodeData>;
  }> = [];
  let upgradedCount = 0;
  let skippedCount = 0;

  for (const item of buildings) {
    const afford = canAffordMaterialCost(simPool, item.spend, 1);
    if (!afford.ok) {
      skippedCount += 1;
      continue;
    }
    const stepDeltas = buildNetMaterialDeltas(item.spend, item.refund);
    for (const [k, delta] of Object.entries(stepDeltas)) {
      if (typeof delta === 'number') {
        const key = k as ItemId;
        simPool[key] = Math.max(0, (simPool[key] ?? 0) + delta);
      }
    }
    partialUpdates.push({
      nodeId: item.node.id,
      targetBuildingId: item.targetId,
      dataPatch: buildStorageUpgradeDataPatch(item.node, item.targetId),
    });
    appliedTransitions.push(item);
    upgradedCount += 1;
  }

  if (upgradedCount === 0) {
    toast.warning('背包材料不足，无法升级选中的建筑', {
      description: `全量升级缺少：${formatMaterialSummary(fullAfford.missing)}`,
    });
    return 0;
  }

  graphState.batchUpgradeNodeBuildings(partialUpdates);
  const appliedNet = aggregateNetTransitions(appliedTransitions);
  applyMaterialDelta(buildNetMaterialDeltas(appliedNet.spend, appliedNet.refund));
  toast.warning(
    `已升级 ${upgradedCount} 座建筑（跳过 ${skippedCount} 座）`,
    {
      description: '其余建筑因背包材料不足已跳过。',
    },
  );
  return upgradedCount;
}

export function tryUpdateNodeConfig(
  nodeId: string,
  patch: Partial<FactoryNodeData>,
): boolean {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式禁止修改节点配置');
    return false;
  }

  const graphState = useGraphStore.getState();
  const activeGraph = graphState.graphs[graphState.activeBoardId];
  const node = activeGraph?.nodes.find((n) => n.id === nodeId);
  if (!activeGraph || !node) return false;

  const unlockedTechIds = useRuntimeStore.getState().global.unlockedTechIds;

  if (patch.recipeId !== undefined) {
    const unlockedRecipes = getUnlockedRecipes(unlockedTechIds);
    if (!RECIPES_BY_ID[patch.recipeId] || !unlockedRecipes.has(patch.recipeId)) {
      const reqTech = getRequiredTechForRecipe(patch.recipeId);
      toast.warning('该配方尚未解锁', {
        description: reqTech
          ? `请先研究科技：${reqTech.name}`
          : '请先解锁对应前置科技。',
      });
      return false;
    }
  }

  if (
    patch.receiverMode === 'photon' &&
    !isReceiverPhotonUnlocked(unlockedTechIds)
  ) {
    toast.warning('临界光子模式尚未解锁', {
      description: '请先研究科技：引力矩阵与狄拉克逆变。',
    });
    return false;
  }

  const nextData: FactoryNodeData = { ...node.data, ...patch };
  const nextPorts = getNodePorts(nextData);
  const nextInMap = new Map(nextPorts.inputs.map((p) => [p.id, p]));
  const nextOutMap = new Map(nextPorts.outputs.map((p) => [p.id, p]));
  const simulatedNodes = activeGraph.nodes.map((n) =>
    n.id === nodeId ? { ...n, data: nextData } : n,
  );

  const invalidatedEdgeIds: string[] = [];
  for (const edge of activeGraph.edges) {
    if (edge.target !== nodeId && edge.source !== nodeId) continue;

    if (edge.target === nodeId) {
      const handle = edge.targetHandle ?? 'in-0';
      if (!nextInMap.has(handle)) {
        invalidatedEdgeIds.push(edge.id);
        continue;
      }
    }
    if (edge.source === nodeId) {
      const handle = edge.sourceHandle ?? 'out-0';
      if (!nextOutMap.has(handle)) {
        invalidatedEdgeIds.push(edge.id);
        continue;
      }
    }

    const otherEdges = activeGraph.edges.filter((other) => other.id !== edge.id);
    const check = validateConnection(
      {
        source: edge.source,
        sourceHandle: edge.sourceHandle,
        target: edge.target,
        targetHandle: edge.targetHandle,
      },
      simulatedNodes,
      otherEdges,
    );
    if (!check.valid) {
      invalidatedEdgeIds.push(edge.id);
    }
  }

  if (invalidatedEdgeIds.length > 0) {
    const refund = graphState.deleteEdgesBatch(invalidatedEdgeIds);
    applyMaterialDelta(refund);
    const refundSummary = formatMaterialSummary(refund);
    toast.info(`已自动拆除 ${invalidatedEdgeIds.length} 条不兼容传送带并退还材料`, {
      description: refundSummary ? `退还：${refundSummary}` : undefined,
    });
  }

  useGraphStore.getState().updateNodeData(nodeId, patch);
  return true;
}

export function tryBatchRotateNodes(
  nodeIds: readonly string[],
  stepClockwise = true,
): number {
  if (useAuthStore.getState().visitorMode.active) return 0;
  const graphState = useGraphStore.getState();
  const activeGraph = graphState.graphs[graphState.activeBoardId];
  if (!activeGraph || nodeIds.length === 0) return 0;

  const targetSet = new Set(nodeIds);
  const validNodes = activeGraph.nodes.filter((n) => targetSet.has(n.id));
  const validIds = validNodes.map((n) => n.id);
  if (validIds.length === 0) return 0;

  const preSnap = graphState.captureLayoutSnapshot();
  const rotatedCount = graphState.batchRotateNodes(validIds, stepClockwise);
  if (rotatedCount > 0 && preSnap) {
    graphState.pushLayoutSnapshot(preSnap);
  } else if (
    rotatedCount === 0 &&
    validNodes.some((n) => n.data.buildingId === 'underground_tunnel')
  ) {
    toast.warning('无法旋转地下隧道', {
      description: '旋转后的隧道位置会与其他建筑重叠或与其他地下隧道交叉。',
    });
  }
  return rotatedCount;
}

export function tryAlignActiveBoardToGrid(): boolean {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式禁止修改画布布局');
    return false;
  }

  const graphState = useGraphStore.getState();
  const preSnap = graphState.captureLayoutSnapshot();
  const res = graphState.alignActiveBoardToGrid();

  if (res.movedNodes === 0 && res.snappedEdges === 0) {
    toast.info('当前画布已全部对齐 20px 网格，无需调整');
    return false;
  }

  if (res.movedNodes > 0 && preSnap) {
    graphState.pushLayoutSnapshot(preSnap);
  }

  const parts: string[] = [];
  if (res.movedNodes > 0) parts.push(`已对齐 ${res.movedNodes} 个设施/隧道`);
  if (res.resolvedOverlaps > 0) {
    parts.push(`自动分开 ${res.resolvedOverlaps} 处重叠`);
  }
  if (res.snappedEdges > 0) parts.push(`规整 ${res.snappedEdges} 条自定义带`);

  toast.success('已一键对齐画布到 20px 网格', {
    description: `${parts.join('，')}（可按 Ctrl+Z 撤销）`,
  });
  return true;
}

export function demolishBoardWithRefund(boardId: string): boolean {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式禁止拆除扩展画布');
    return false;
  }
  const graphState = useGraphStore.getState();
  if (graphState.boards.length <= 1) return false;
  const targetGraph = graphState.graphs[boardId];
  if (!targetGraph) return false;

  const refund = computeGraphTotalBuildCost(targetGraph);
  graphState.removeBoard(boardId);
  applyMaterialDelta(refund);
  return true;
}

export async function rehydrateWorkspaceFromSave(
  payload: WorkspaceSavePayload,
  meta?: { createdAt?: number; updatedAt?: number },
): Promise<void> {
  engineClient.withSuppressedGraphPatch(() => {
    useGraphStore.getState().hydrateFromSave(payload, meta);
  });
  useRuntimeStore.getState().resetRuntime();
  engineClient.send({
    type: 'INIT_SNAPSHOT',
    snapshot: useGraphStore.getState().toEngineSnapshot(),
    engineState: payload.engineState,
    speed: usePreferencesStore.getState().simulationSpeed,
    nowMs: Date.now(),
  });

  let finalEngineState = payload.engineState;
  if (!finalEngineState) {
    finalEngineState =
      (await engineClient.requestSavePayload(1000)) ??
      engineClient.getLastKnownEngineState() ??
      undefined;
  }
  if (finalEngineState) {
    const graphState = useGraphStore.getState();
    const payloadToPersist = graphState.toSavePayload(finalEngineState);
    await saveWorkspaceToIndexedDB(
      payloadToPersist,
      meta?.createdAt ?? graphState.createdAt,
    );
  }
  engineClient.markPersistenceDirty();
}

export async function resetWorkspaceToStarterPlanet(): Promise<void> {
  if (useAuthStore.getState().visitorMode.active) return;
  useAuthStore.getState().markPreferNewSlotOnNextSave(true);
  await clearWorkspaceFromIndexedDB({ preserveSyncMeta: true });
  engineClient.withSuppressedGraphPatch(() => {
    useGraphStore.getState().resetStarterPlanet();
  });
  usePreferencesStore.getState().setSimulationSpeed(1);
  useRuntimeStore.getState().resetRuntime();
  engineClient.send({
    type: 'INIT_SNAPSHOT',
    snapshot: useGraphStore.getState().toEngineSnapshot(),
    speed: 1,
    nowMs: Date.now(),
  });

  const baseline = await engineClient.requestSavePayload(1000);
  if (baseline) {
    const graphState = useGraphStore.getState();
    const payload = graphState.toSavePayload(baseline);
    const envelope = await saveWorkspaceToIndexedDB(payload, graphState.createdAt);
    graphState.markSaved(envelope.updatedAt);
  }
  engineClient.markPersistenceDirty();
}

/**
 * Complete factory reset from scratch (triggered explicitly from top-right "重置一切"):
 * 1. Demolish all self-built buildings on the current canvas.
 * 2. Reset the entire workspace, tech tree, and engine to fresh [01] Mediterranean starter state.
 * 3. Sync the fresh starter state to cloud (if authenticated) without wiping browser caches or multi-save slots.
 */
export async function resetEverythingFromScratch(): Promise<void> {
  const auth = useAuthStore.getState();
  if (auth.visitorMode.active) return;
  graphClipboard = null;
  clearBoardWithRefund();
  await resetWorkspaceToStarterPlanet();
  if (auth.status === 'authenticated') {
    await syncSaveToCloudNow(true).catch(() => false);
  }
  toast.info('已重置一切，恢复至初始地中海母星');
}

export async function saveWorkspaceLocallyNow(): Promise<boolean> {
  if (useAuthStore.getState().visitorMode.active) return false;
  const engineState =
    (await engineClient.requestSavePayload(1200)) ??
    engineClient.getLastKnownEngineState();
  if (!engineState) {
    toast.error('获取仿真引擎状态超时，请稍后重试');
    return false;
  }
  const graphState = useGraphStore.getState();
  const payload = graphState.toSavePayload(engineState);
  const envelope = await saveWorkspaceToIndexedDB(payload, graphState.createdAt);
  graphState.markSaved(envelope.updatedAt);
  return true;
}

export async function exportWorkspaceJsonNow(): Promise<boolean> {
  const engineState =
    (await engineClient.requestSavePayload(1200)) ??
    engineClient.getLastKnownEngineState();
  if (!engineState) {
    toast.error('获取仿真引擎状态超时，导出已取消以防存档残缺');
    return false;
  }
  const graphState = useGraphStore.getState();
  const payload = graphState.toSavePayload(engineState);
  const envelope = createSaveEnvelope(payload, graphState.createdAt);
  downloadSaveEnvelopeJson(envelope);
  return true;
}

let logoutFlushInFlight: Promise<void> | null = null;
let logoutAlreadyFlushed = false;

useAuthStore.subscribe((state, prev) => {
  if (state.status === 'authenticated' && prev.status !== 'authenticated') {
    logoutAlreadyFlushed = false;
  }
});

export async function flushCloudSaveBeforeLogout(): Promise<void> {
  if (logoutFlushInFlight) {
    await logoutFlushInFlight;
    return;
  }
  if (logoutAlreadyFlushed) {
    return;
  }

  logoutFlushInFlight = (async () => {
    try {
      const auth = useAuthStore.getState();
      if (!auth.visitorMode.active && auth.status === 'authenticated') {
        await syncSaveToCloudNow(true).catch(() => false);
      }
    } finally {
      logoutAlreadyFlushed = true;
      graphClipboard = null;
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          window.localStorage.removeItem(COPIED_BLUEPRINTS_STORAGE_KEY);
        }
      } catch {
        // Ignore storage cleanup error
      }
      engineClient.withSuppressedGraphPatch(() => {
        useGraphStore.getState().resetStarterPlanet();
      });
      useRuntimeStore.getState().resetRuntime();
      engineClient.setLastKnownEngineState(null);
      logoutFlushInFlight = null;
    }
  })();

  await logoutFlushInFlight;
}

registerBeforeLogoutHandler(flushCloudSaveBeforeLogout);

const FORBIDDEN_BLUEPRINT_BUILDINGS = new Set<BuildingId>([
  'ore_vein',
  'magma_fissure',
  'landing_pod',
  'blueprint_module',
  'orbital_collector',
]);

export function sanitizeAndRecomputeBlueprint(
  raw: unknown,
  options?: { preserveTemplateId?: boolean },
): { ok: true; spec: BlueprintModuleSpec } | { ok: false; error: string } {
  const candidate = raw as Partial<BlueprintModuleSpec> | null;
  if (
    !candidate ||
    typeof candidate !== 'object' ||
    typeof candidate.name !== 'string' ||
    typeof candidate.code !== 'string' ||
    !Array.isArray(candidate.internalNodes) ||
    candidate.internalNodes.length < 1 ||
    !Array.isArray(candidate.internalEdges) ||
    !Array.isArray(candidate.inputPorts) ||
    !Array.isArray(candidate.outputPorts)
  ) {
    return { ok: false, error: '蓝图结构不完整，缺少节点、连线或端口定义。' };
  }

  const sanitizedNodes: BlueprintInternalNode[] = [];
  const nodeMap = new Map<string, BlueprintInternalNode>();

  for (const inner of candidate.internalNodes) {
    if (
      !inner ||
      typeof inner !== 'object' ||
      typeof inner.id !== 'string' ||
      inner.id.trim().length === 0 ||
      nodeMap.has(inner.id) ||
      !inner.position ||
      typeof inner.position.x !== 'number' ||
      !Number.isFinite(inner.position.x) ||
      typeof inner.position.y !== 'number' ||
      !Number.isFinite(inner.position.y) ||
      !inner.data ||
      typeof inner.data !== 'object' ||
      !inner.data.buildingId ||
      !BUILDINGS_BY_ID[inner.data.buildingId]
    ) {
      return { ok: false, error: '蓝图包含无法识别的建筑类型或损坏的节点数据。' };
    }

    if (FORBIDDEN_BLUEPRINT_BUILDINGS.has(inner.data.buildingId)) {
      return {
        ok: false,
        error: `蓝图禁止包含特殊/嵌套建筑：${BUILDINGS_BY_ID[inner.data.buildingId].name}。`,
      };
    }

    const cleanData = structuredClone(inner.data);
    cleanData.stackCount = Math.max(
      1,
      Math.min(64, Math.floor(Number(cleanData.stackCount) || 1)),
    );
    cleanData.enabled = cleanData.enabled !== false;
    if (
      cleanData.buildingId === 'storage_mk1' ||
      cleanData.buildingId === 'storage_mk2'
    ) {
      cleanData.botCount = 0;
    } else {
      delete cleanData.botCount;
    }
    if (
      cleanData.buildingId === 'planetary_logistics_station' ||
      cleanData.buildingId === 'interstellar_logistics_station'
    ) {
      cleanData.droneCount = 0;
      cleanData.vesselCount = 0;
      if (cleanData.buildingId === 'interstellar_logistics_station') {
        cleanData.warperCount = 0;
      } else {
        delete cleanData.warperCount;
      }
    } else {
      delete cleanData.droneCount;
      delete cleanData.vesselCount;
      delete cleanData.warperCount;
    }
    if (
      cleanData.proliferatorMode !== undefined &&
      cleanData.proliferatorMode !== 'extra' &&
      cleanData.proliferatorMode !== 'speedup'
    ) {
      delete cleanData.proliferatorMode;
    }
    if (
      cleanData.splitterInputPriority !== undefined &&
      cleanData.splitterInputPriority !== 'balanced' &&
      cleanData.splitterInputPriority !== 'top_priority' &&
      cleanData.splitterInputPriority !== 'bottom_priority'
    ) {
      delete cleanData.splitterInputPriority;
    }

    const cleanNode: BlueprintInternalNode = {
      id: inner.id,
      position: {
        x: Math.round(inner.position.x),
        y: Math.round(inner.position.y),
      },
      data: cleanData,
    };
    sanitizedNodes.push(cleanNode);
    nodeMap.set(cleanNode.id, cleanNode);
  }

  // Validate underground tunnels appear only in complete entry/exit pairs
  for (const node of sanitizedNodes) {
    if (node.data.buildingId !== 'underground_tunnel') continue;
    const pairId = node.data.tunnelPairId;
    if (!pairId || pairId === node.id) {
      return { ok: false, error: '蓝图包含孤立的半截地下隧道，已拒绝导入。' };
    }
    const partner = nodeMap.get(pairId);
    if (
      !partner ||
      partner.data.buildingId !== 'underground_tunnel' ||
      partner.data.tunnelPairId !== node.id
    ) {
      return { ok: false, error: '蓝图包含未成对匹配的地下隧道节点，已拒绝导入。' };
    }
    const roleA = node.data.tunnelRole === 'exit' ? 'exit' : 'entry';
    const roleB = partner.data.tunnelRole === 'exit' ? 'exit' : 'entry';
    if (roleA === roleB) {
      return { ok: false, error: '蓝图中的配对地下隧道入/出口角色冲突，已拒绝导入。' };
    }
  }

  const sanitizedEdges: BlueprintInternalEdge[] = [];
  for (let idx = 0; idx < candidate.internalEdges.length; idx++) {
    const ie = candidate.internalEdges[idx];
    if (
      !ie ||
      typeof ie !== 'object' ||
      typeof ie.source !== 'string' ||
      typeof ie.target !== 'string' ||
      ie.source === ie.target
    ) {
      return { ok: false, error: '蓝图包含无效的内部连线定义。' };
    }
    const srcNode = nodeMap.get(ie.source);
    const tgtNode = nodeMap.get(ie.target);
    if (!srcNode || !tgtNode) {
      return { ok: false, error: '蓝图内部连线引用了不存在的节点。' };
    }

    const beltTier: BeltTier =
      ie.beltTier === 2 || ie.beltTier === 3 ? ie.beltTier : 1;
    const isTunnelZeroStub =
      ie.billedSegments === 0 &&
      !ie.isUnderground &&
      ((tgtNode.data.buildingId === 'underground_tunnel' &&
        tgtNode.data.tunnelRole !== 'exit') ||
        (srcNode.data.buildingId === 'underground_tunnel' &&
          srcNode.data.tunnelRole === 'exit'));

    let billedSegments: number;
    if (isTunnelZeroStub) {
      billedSegments = 0;
    } else if (
      typeof ie.billedSegments === 'number' &&
      Number.isFinite(ie.billedSegments) &&
      ie.billedSegments >= 1
    ) {
      billedSegments = Math.floor(ie.billedSegments);
    } else {
      const distPx =
        Math.abs(tgtNode.position.x - srcNode.position.x) +
        Math.abs(tgtNode.position.y - srcNode.position.y);
      billedSegments = computeBeltSegmentsFromLength(distPx);
    }

    const paidCost =
      billedSegments > 0 ? computeBeltBuildCost(beltTier, billedSegments) : {};

    const sorterTier: SorterTier =
      ie.sorterTier === 2 || ie.sorterTier === 3 || ie.sorterTier === 4
        ? ie.sorterTier
        : 1;
    const endpoints = countEdgeSorters({
      sourceBuildingId: srcNode.data.buildingId,
      targetBuildingId: tgtNode.data.buildingId,
      sourceHandle: ie.sourceHandle,
      targetHandle: ie.targetHandle,
      isUnderground: Boolean(ie.isUnderground),
    });
    const sorterCount = endpoints.count;
    const sorterPaidCost =
      sorterCount > 0 && ie.sorterTier !== undefined
        ? computeSorterBuildCost(sorterTier, sorterCount)
        : {};

    sanitizedEdges.push({
      id: typeof ie.id === 'string' && ie.id.trim().length > 0 ? ie.id : `bpe-${idx}`,
      source: ie.source,
      sourceHandle: ie.sourceHandle ?? 'out-0',
      target: ie.target,
      targetHandle: ie.targetHandle ?? 'in-0',
      beltTier,
      ...(ie.sorterTier !== undefined
        ? { sorterTier, sorterCount, sorterPaidCost }
        : {}),
      ...(ie.isUnderground ? { isUnderground: true } : {}),
      billedSegments,
      paidCost,
    });
  }

  const normalizePorts = (
    rawPorts: readonly BlueprintPortMapping[],
    direction: 'in' | 'out',
  ): BlueprintPortMapping[] => {
    const out: BlueprintPortMapping[] = [];
    for (const p of rawPorts) {
      if (
        !p ||
        typeof p !== 'object' ||
        typeof p.handleId !== 'string' ||
        typeof p.internalNodeId !== 'string' ||
        typeof p.internalHandleId !== 'string'
      ) {
        continue;
      }
      const owner = nodeMap.get(p.internalNodeId);
      if (!owner) continue;
      const ports = getNodePorts(owner.data);
      const list = direction === 'in' ? ports.inputs : ports.outputs;
      const matched = list.find((spec) => spec.id === p.internalHandleId);
      if (!matched) continue;
      out.push({
        handleId: p.handleId,
        label: typeof p.label === 'string' && p.label.trim() ? p.label : matched.label,
        internalNodeId: p.internalNodeId,
        internalHandleId: p.internalHandleId,
        itemId: matched.kind === 'matrix' ? undefined : (matched.itemId ?? p.itemId),
        kind: matched.kind,
      });
    }
    return out;
  };

  let recomputedCost: MaterialCost = {};
  let recomputedPowerKw = 0;
  for (const node of sanitizedNodes) {
    const def = BUILDINGS_BY_ID[node.data.buildingId];
    recomputedPowerKw += def.powerKw * node.data.stackCount;
    recomputedCost = mergeMaterialCosts(
      recomputedCost,
      computeNodeTotalBuildCost(node.data),
    );
  }
  for (const edge of sanitizedEdges) {
    if (edge.paidCost) {
      recomputedCost = mergeMaterialCosts(recomputedCost, edge.paidCost);
    }
    if (edge.sorterPaidCost) {
      recomputedCost = mergeMaterialCosts(recomputedCost, edge.sorterPaidCost);
    }
  }

  const templateId =
    options?.preserveTemplateId &&
    typeof candidate.templateId === 'string' &&
    candidate.templateId.trim().length > 0
      ? candidate.templateId
      : `bptpl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

  return {
    ok: true,
    spec: migrateLegacyCoatersInBlueprint({
      templateId,
      name: candidate.name.trim().slice(0, 40) || '导入蓝图子模块',
      code: (candidate.code.trim().toUpperCase() || 'IMP').slice(0, 4),
      internalNodes: sanitizedNodes,
      internalEdges: sanitizedEdges,
      inputPorts: normalizePorts(candidate.inputPorts, 'in'),
      outputPorts: normalizePorts(candidate.outputPorts, 'out'),
      buildCost: recomputedCost,
      totalBasePowerKw: recomputedPowerKw,
    }),
  };
}

// ---------------------------------------------------------------------------
// V5 Domain Actions: Proliferator, Splitter Priority, ILS Warpers, Backpack Quota, Dyson Config
// ---------------------------------------------------------------------------

const MAX_STATION_WARPERS_UI = 200;

export function setNodeProliferatorMode(
  nodeId: string,
  mode: ProliferatorMode,
): void {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式禁止修改增产模式');
    return;
  }
  const graphState = useGraphStore.getState();
  const activeGraph = graphState.graphs[graphState.activeBoardId];
  const node = activeGraph?.nodes.find((n) => n.id === nodeId);
  if (!node) return;
  graphState.updateNodeData(nodeId, { proliferatorMode: mode });
}

export function setSplitterInputPriority(
  nodeId: string,
  priority: SplitterInputPriority,
): void {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式禁止修改分流器输入优先级');
    return;
  }
  const graphState = useGraphStore.getState();
  const activeGraph = graphState.graphs[graphState.activeBoardId];
  const node = activeGraph?.nodes.find((n) => n.id === nodeId);
  if (!node || node.data.buildingId !== 'splitter') return;
  graphState.updateNodeData(nodeId, { splitterInputPriority: priority });
}

export function adjustLogisticsWarpers(
  nodeId: string,
  targetCount: number,
): boolean {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式禁止调整星际物流翘曲器');
    return false;
  }
  const graphState = useGraphStore.getState();
  const activeGraph = graphState.graphs[graphState.activeBoardId];
  const node = activeGraph?.nodes.find((n) => n.id === nodeId);
  if (!node || node.data.buildingId !== 'interstellar_logistics_station') {
    return false;
  }

  const runtime = useRuntimeStore.getState();
  const current = Math.max(
    0,
    Math.min(
      MAX_STATION_WARPERS_UI,
      Math.floor(runtime.nodesById[nodeId]?.warperCount ?? node.data.warperCount ?? 0),
    ),
  );
  const clampedTarget = Math.max(
    0,
    Math.min(MAX_STATION_WARPERS_UI, Math.floor(Number(targetCount) || 0)),
  );
  const requestedDelta = clampedTarget - current;
  if (requestedDelta === 0) return true;

  const warehouse = runtime.global.warehouse;
  const slotLimit = runtime.global.backpackSlotLimit || BACKPACK_SLOT_LIMIT;
  const buildingSlotLimit =
    runtime.global.buildingBagSlotLimit || BUILDING_BAG_SLOT_LIMIT;

  if (requestedDelta > 0) {
    const space = Math.max(0, MAX_STATION_WARPERS_UI - current);
    if (space <= 0) {
      toast.info(`翘曲器槽位已满 (${MAX_STATION_WARPERS_UI}/${MAX_STATION_WARPERS_UI})`);
      return false;
    }
    const inBackpack = Math.floor(warehouse.space_warper ?? 0);
    if (inBackpack <= 0) {
      toast.warning('背包中暂无可用的空间翘曲器');
      return false;
    }
    const added = Math.min(requestedDelta, space, inBackpack);
    if (added <= 0) return false;

    engineClient.send({
      type: 'SET_LOGISTICS_VEHICLES',
      nodeId,
      kind: 'warper',
      delta: added,
    });
    runtime.applyOptimisticWarehouseDelta({ space_warper: -added });
    runtime.applyOptimisticNodeWarperCount(nodeId, current + added);
    return true;
  }

  if (current <= 0) {
    toast.info('星际物流站内已无空间翘曲器可取回');
    return false;
  }
  const headroom = Math.floor(
    calcPartitionedSlotHeadroom(
      warehouse,
      'space_warper',
      slotLimit,
      buildingSlotLimit,
    ),
  );
  if (headroom <= 0) {
    toast.warning('背包格位已满，无法取回空间翘曲器');
    return false;
  }
  const removed = Math.min(-requestedDelta, current, headroom);
  if (removed <= 0) return false;

  engineClient.send({
    type: 'SET_LOGISTICS_VEHICLES',
    nodeId,
    kind: 'warper',
    delta: -removed,
  });
  runtime.applyOptimisticWarehouseDelta({ space_warper: removed });
  runtime.applyOptimisticNodeWarperCount(nodeId, current - removed);
  return true;
}

const MAX_STORAGE_BOTS_UI = 10;

export function trySetStorageBotCount(
  nodeId: string,
  targetCount: number,
): boolean {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式禁止装填或取回配送运输机');
    return false;
  }

  const graphState = useGraphStore.getState();
  const activeGraph = graphState.graphs[graphState.activeBoardId];
  const node = activeGraph?.nodes.find((n) => n.id === nodeId);
  if (
    !node ||
    (node.data.buildingId !== 'storage_mk1' &&
      node.data.buildingId !== 'storage_mk2')
  ) {
    toast.warning('仅储物仓与大型储物仓支持装填配送运输机');
    return false;
  }

  const runtime = useRuntimeStore.getState();
  const current = Math.max(
    0,
    Math.min(
      MAX_STORAGE_BOTS_UI,
      Math.floor(runtime.nodesById[nodeId]?.botCount ?? node.data.botCount ?? 0),
    ),
  );
  const clampedTarget = Math.max(
    0,
    Math.min(MAX_STORAGE_BOTS_UI, Math.floor(Number(targetCount) || 0)),
  );
  const requestedDelta = clampedTarget - current;
  if (requestedDelta === 0) return true;

  const warehouse = runtime.global.warehouse;
  const slotLimit = runtime.global.backpackSlotLimit || BACKPACK_SLOT_LIMIT;
  const buildingSlotLimit =
    runtime.global.buildingBagSlotLimit || BUILDING_BAG_SLOT_LIMIT;

  if (requestedDelta > 0) {
    const space = Math.max(0, MAX_STORAGE_BOTS_UI - current);
    if (space <= 0) {
      toast.info(`配送运输机机位已满 (${MAX_STORAGE_BOTS_UI}/${MAX_STORAGE_BOTS_UI})`);
      return false;
    }
    const inBackpack = Math.floor(warehouse.logistics_bot ?? 0);
    if (inBackpack <= 0) {
      toast.warning('背包中暂无可用的配送运输机', {
        description: '请在科技树解锁 [T06] 高速物流与垂直建造 I 后手搓或生产配送运输机。',
      });
      return false;
    }
    const added = Math.min(requestedDelta, space, inBackpack);
    if (added <= 0) return false;

    engineClient.send({
      type: 'SET_LOGISTICS_VEHICLES',
      nodeId,
      kind: 'bot',
      delta: added,
    });
    runtime.applyOptimisticWarehouseDelta({ logistics_bot: -added });
    runtime.applyOptimisticNodeBotCount(nodeId, current + added);
    return true;
  }

  if (current <= 0) {
    toast.info('储物仓内已无配送运输机可取回');
    return false;
  }
  const headroom = Math.floor(
    calcPartitionedSlotHeadroom(
      warehouse,
      'logistics_bot',
      slotLimit,
      buildingSlotLimit,
    ),
  );
  if (headroom <= 0) {
    toast.warning('背包格位已满，无法取回配送运输机');
    return false;
  }
  const removed = Math.min(-requestedDelta, current, headroom);
  if (removed <= 0) return false;

  engineClient.send({
    type: 'SET_LOGISTICS_VEHICLES',
    nodeId,
    kind: 'bot',
    delta: -removed,
  });
  runtime.applyOptimisticWarehouseDelta({ logistics_bot: removed });
  runtime.applyOptimisticNodeBotCount(nodeId, current - removed);
  return true;
}

export function discardBackpackItem(
  itemId: ItemId,
  rawAmount: number,
): number {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式禁止丢弃背包物品');
    return 0;
  }
  const runtime = useRuntimeStore.getState();
  const have = Math.floor(runtime.global.warehouse[itemId] ?? 0);
  const actual = Math.min(Math.floor(rawAmount), have);
  if (actual <= 0) return 0;

  engineClient.send({
    type: 'DISCARD_BACKPACK_ITEM',
    itemId,
    amount: actual,
  });
  runtime.applyOptimisticWarehouseDelta({ [itemId]: -actual });
  const item = ITEMS_BY_ID[itemId];
  toast.warning(`已丢弃销毁 ${item.name} ×${actual.toLocaleString()}`, {
    description: '对应背包格位已立即释放。',
  });
  return actual;
}

export function setBackpackItemQuota(
  itemId: ItemId,
  quota: number | null,
): void {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式禁止修改背包配额');
    return;
  }
  const normalized =
    quota === null || !Number.isFinite(quota)
      ? null
      : Math.max(0, Math.floor(quota));
  useRuntimeStore.getState().applyOptimisticBackpackQuota(itemId, normalized);
  engineClient.send({
    type: 'SET_BACKPACK_QUOTA',
    itemId,
    quota: normalized,
  });
}

export function updateDysonSphereConfig(
  layers: DysonShellLayerConfig[],
  luminosityMultiplier?: number,
  starSystem?: StarSystemId,
): void {
  if (useAuthStore.getState().visitorMode.active) {
    toast.warning('只读观摩模式禁止修改戴森球规划配置');
    return;
  }
  const runtime = useRuntimeStore.getState();
  const graphState = useGraphStore.getState();
  const hasBlueGiant =
    runtime.global.unlockedTechIds.includes('deep_space_expedition') ||
    graphState.boards.some((b) => b.id === BLUE_GIANT_BOARD_ID);
  const hasVolcanic =
    runtime.global.unlockedTechIds.includes('space_warper_systems') ||
    graphState.boards.some((b) => b.id === 'planet-5');

  let clampedLum: number | undefined;
  if (
    typeof luminosityMultiplier === 'number' &&
    Number.isFinite(luminosityMultiplier)
  ) {
    const maxAllowed = hasBlueGiant
      ? 2.4
      : starSystem === 'volcanic' && hasVolcanic
        ? 1.35
        : 1.0;
    if (luminosityMultiplier > maxAllowed + 0.001) {
      toast.warning('高光度恒星系尚未解锁', {
        description: '请先研究对应外星系远征科技后再切换高光度戴森球。',
      });
      clampedLum = maxAllowed;
    } else {
      clampedLum = Math.max(1, Math.min(maxAllowed, luminosityMultiplier));
    }
  }

  runtime.applyOptimisticDysonConfig(layers, clampedLum, starSystem);
  engineClient.send({
    type: 'UPDATE_DYSON_CONFIG',
    layers,
    ...(clampedLum !== undefined ? { luminosityMultiplier: clampedLum } : {}),
    ...(starSystem ? { starSystem } : {}),
  });
}
