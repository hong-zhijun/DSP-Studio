import type { Connection, Edge, Node } from '@xyflow/react';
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
  getBuildingUpgradeChain,
  type BuildingId,
  type MaterialCost,
} from '@/data/buildings';
import {
  BACKPACK_SLOT_LIMIT,
  ITEMS_BY_ID,
  SOLID_ORE_IDS,
  STORAGE_SLOTS_PER_STACK,
  calcSlotHeadroom,
  type ItemId,
} from '@/data/items';
import {
  getNodePorts,
  isVeinCouplingBuildingPair,
  validateConnection,
} from '@/data/ports';
import { RECIPES_BY_ID, type RecipeId } from '@/data/recipes';
import { GAS_GIANT_BOARD_ID } from '@/data/starterPlanet';
import {
  MAX_RESEARCH_QUEUE,
  TECH_BY_ID,
  TECH_TREE_LIST,
  buildEnqueuedResearchQueue,
  canResearchTech,
  getMaxBeltTier,
  getMaxStackCount,
  getRequiredTechForBuilding,
  getRequiredTechForRecipe,
  getUnlockedBuildings,
  getUnlockedRecipes,
  removeTechAndDependentsFromQueue,
  reorderResearchQueue,
  type TechId,
} from '@/data/techTree';
import { fetchNeighborSave, uploadMySave } from '@/services/api/savesApi';
import { engineClient } from '@/services/engineClient';
import {
  clearWorkspaceFromIndexedDB,
  createSaveEnvelope,
  downloadSaveEnvelopeJson,
  migrateAndValidateEnvelope,
  saveWorkspaceToIndexedDB,
  type WorkspaceSavePayload,
} from '@/services/persistence';
import {
  canAffordMaterialCost,
  computeNodeTotalBuildCost,
  computeSaveSummary,
  mergeMaterialCosts,
  negateMaterialCost,
  scaleMaterialCost,
  useAuthStore,
  useGraphStore,
  usePreferencesStore,
  useRuntimeStore,
} from '@/stores';
import type {
  BlueprintModuleSpec,
  EngineeringEdgeData,
  FactoryNodeData,
  NodeRotation,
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
    state.activeBoardId === GAS_GIANT_BOARD_ID
  );
}

function checkPlanetPlacementRule(buildingId: BuildingId): boolean {
  if (isActiveBoardGasGiant()) {
    if (buildingId !== 'orbital_collector') {
      toast.warning('环带气态巨星无固态陆地，仅可部署 [ORB] 轨道采集器');
      return false;
    }
    return true;
  }

  if (buildingId === 'orbital_collector') {
    toast.warning('轨道采集器仅可部署于气态巨星', {
      description: '请先切换至 [04] 环带气态巨星画布后再部署 [ORB] 轨道采集器。',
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

  const maxTier = getMaxBeltTier(runtimeGlobal.unlockedTechIds);
  const preferredTier = usePreferencesStore.getState().activeBeltTier;
  const beltTier = Math.min(preferredTier, maxTier) as BeltTier;

  const def = BUILDINGS_BY_ID.underground_tunnel;
  const defaultSpanSegments = computeBeltSegmentsFromLength(300);
  const beltCost = computeBeltBuildCost(beltTier, defaultSpanSegments);
  const totalCost = mergeMaterialCosts(def.buildCost, beltCost);

  const afford = canAffordMaterialCost(runtimeGlobal.warehouse, totalCost, 1);
  if (!afford.ok) {
    toast.warning('背包材料不足，无法部署地下隧道', {
      description: `缺少：${formatMaterialSummary(afford.missing)}`,
    });
    return false;
  }

  applyMaterialDelta(negateMaterialCost(totalCost, 1));
  const { entry } = useGraphStore
    .getState()
    .addUndergroundTunnelPair(position, beltTier, defaultSpanSegments, beltCost);
  toast.success('已成对部署地下隧道', {
    description: `${entry.data.tunnelCode ?? 'TUN'} · ${BELT_SPECS[beltTier].name}（拖动入/出地口即可跨越挡路产线）`,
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
  const afford = canAffordMaterialCost(runtimeGlobal.warehouse, def.buildCost, 1);
  if (!afford.ok) {
    toast.warning('背包建材不足', {
      description: `缺少：${formatMaterialSummary(afford.missing)}（可右键画布储物仓取出到背包，或在背包中手搓）`,
    });
    return false;
  }

  applyMaterialDelta(negateMaterialCost(def.buildCost, 1));
  const node = useGraphStore.getState().addBuildingNode(buildingId, position);
  toast.success('已部署设施', {
    description: `[${def.code}] ${node.data.label}`,
  });
  return true;
}

export function tryConnectBelt(connection: Connection): boolean {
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

  const runtimeGlobal = useRuntimeStore.getState().global;
  const maxUnlockedTier = getMaxBeltTier(runtimeGlobal.unlockedTechIds);
  const preferredTier = usePreferencesStore.getState().activeBeltTier;
  const beltTier = Math.min(preferredTier, maxUnlockedTier) as BeltTier;

  const distPx =
    srcNode && tgtNode
      ? Math.abs(tgtNode.position.x - srcNode.position.x) +
        Math.abs(tgtNode.position.y - srcNode.position.y)
      : 160;
  const segments = computeBeltSegmentsFromLength(distPx);
  const cost = computeBeltBuildCost(beltTier, segments);

  const afford = canAffordMaterialCost(runtimeGlobal.warehouse, cost, 1);
  if (!afford.ok) {
    toast.warning(`背包材料不足，无法铺设 ${BELT_SPECS[beltTier].name} (${segments} 组)`, {
      description: `缺少：${formatMaterialSummary(afford.missing)}`,
    });
    return false;
  }

  const res = graphState.onConnect(connection, {
    beltTier,
    billedSegments: segments,
    paidCost: cost,
    isVeinCoupling: false,
  });
  if (!res.ok) {
    if (res.reason) toast.warning('传送带连接被拒绝', { description: res.reason });
    return false;
  }

  applyMaterialDelta(negateMaterialCost(cost, 1));
  return true;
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

  const distPx =
    Math.abs(params.dropPoint.x - srcNode.position.x) +
    Math.abs(params.dropPoint.y - srcNode.position.y);
  const sideSegments = computeBeltSegmentsFromLength(distPx);
  const sideCost = computeBeltBuildCost(sideBeltTier, sideSegments);

  const afford = canAffordMaterialCost(runtimeGlobal.warehouse, sideCost, 1);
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
    sideItemId: srcPort.itemId,
  });

  if (!res.ok) {
    toast.warning('顺路并带失败', { description: res.reason });
    return false;
  }

  applyMaterialDelta(negateMaterialCost(sideCost, 1));
  toast.success('已顺路并入主干传送带', {
    description: `${BELT_SPECS[sideBeltTier].name} 支线 (${sideSegments} 组) 已 T 型汇流（直行优先 · 零接头造价）`,
  });
  return true;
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
  if (!edge) return false;
  if (edge.data?.isVeinCoupling) {
    toast.info('矿脉耦合连接不受传送带等级限制');
    return false;
  }

  const currentTier: BeltTier = edge.data?.beltTier ?? 1;
  if (currentTier === targetTier) return true;

  const runtimeGlobal = useRuntimeStore.getState().global;
  const maxUnlockedTier = getMaxBeltTier(runtimeGlobal.unlockedTechIds);
  if (targetTier > maxUnlockedTier) {
    const reqTech = TECH_BY_ID[BELT_SPECS[targetTier].requiredTechId];
    toast.warning('传送带等级尚未解锁', {
      description: `请先研究科技：${reqTech.name}`,
    });
    return false;
  }

  const segments = Math.max(1, edge.data?.billedSegments ?? 1);
  const { spend, refund } = computeBeltTransitionDelta(
    currentTier,
    targetTier,
    segments,
  );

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

  const nextPaidCost = computeBeltBuildCost(targetTier, segments);
  graphState.updateEdgeBeltTier(edgeId, targetTier, nextPaidCost);

  const spec = BELT_SPECS[targetTier];
  const isUpgrade = targetTier > currentTier;
  toast.success(
    isUpgrade
      ? `已升级为 ${spec.name} (${spec.ratePerMin}/m)`
      : `已降级为 ${spec.name} 并退还差价材料`,
    {
      description: isUpgrade
        ? `消耗 (${segments} 组)：${formatMaterialSummary(spend)}`
        : `退还：${formatMaterialSummary(refund)}`,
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
  const housingCost = BUILDINGS_BY_ID.underground_tunnel.buildCost;
  const afford = canAffordMaterialCost(runtimeGlobal.warehouse, housingCost, 1);
  if (!afford.ok) {
    toast.warning('背包材料不足，无法建造隧道出入口', {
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
  const afford = canAffordMaterialCost(runtimeGlobal.warehouse, blueprint.buildCost, 1);
  if (!afford.ok) {
    toast.warning('封装子模块建材不足', {
      description: `缺少：${formatMaterialSummary(afford.missing)}`,
    });
    return false;
  }

  applyMaterialDelta(negateMaterialCost(blueprint.buildCost, 1));
  const node = useGraphStore.getState().addBlueprintNode(blueprint, position);
  toast.success('已放置封装子模块', {
    description: `[${blueprint.code}] ${node.data.label}`,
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
    return tryPlaceUndergroundTunnelPair({
      x: original.position.x + 40,
      y: original.position.y + 80,
    });
  }

  const cost = computeNodeTotalBuildCost(original.data);
  const afford = canAffordMaterialCost(
    useRuntimeStore.getState().global.warehouse,
    cost,
    1,
  );
  if (!afford.ok) {
    toast.warning('工程建材不足，无法复制', {
      description: `缺少：${formatMaterialSummary(afford.missing)}`,
    });
    return false;
  }

  applyMaterialDelta(negateMaterialCost(cost, 1));
  const clone = graphState.duplicateNode(nodeId);
  if (clone) {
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

  const runtimeGlobal = useRuntimeStore.getState().global;
  const maxStack = getMaxStackCount(
    node.data.buildingId,
    runtimeGlobal.unlockedTechIds,
  );
  const clamped = Math.max(1, Math.min(maxStack, Math.round(targetStack)));
  const diff = clamped - (node.data.stackCount || 1);
  if (diff === 0) return true;

  const def = BUILDINGS_BY_ID[node.data.buildingId];
  if (diff > 0) {
    const afford = canAffordMaterialCost(
      runtimeGlobal.warehouse,
      def.buildCost,
      diff,
    );
    if (!afford.ok) {
      toast.warning('建材不足，无法增加阵列/堆叠层数', {
        description: `缺少：${formatMaterialSummary(afford.missing)}`,
      });
      return false;
    }
    applyMaterialDelta(negateMaterialCost(def.buildCost, diff));
  } else {
    applyMaterialDelta(scaleMaterialCost(def.buildCost, Math.abs(diff)));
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
  const unlocked = getUnlockedBuildings(runtimeGlobal.unlockedTechIds);
  const maxBeltTier = getMaxBeltTier(runtimeGlobal.unlockedTechIds);

  for (const n of graphClipboard.nodes) {
    if (!checkPlanetPlacementRule(n.data.buildingId)) {
      return false;
    }
    if (
      n.data.buildingId === 'blueprint_module' &&
      n.data.blueprint?.internalNodes.some(
        (inner) => inner.data.buildingId === 'orbital_collector',
      ) &&
      !isActiveBoardGasGiant()
    ) {
      toast.warning('轨道采集器仅可部署于 [04] 环带气态巨星');
      return false;
    }
    if (!unlocked.has(n.data.buildingId)) {
      const reqTech = getRequiredTechForBuilding(n.data.buildingId);
      toast.warning('无法粘贴未解锁建筑', {
        description: reqTech
          ? `请先研究科技：${reqTech.name}`
          : `建筑 [${BUILDINGS_BY_ID[n.data.buildingId]?.code ?? n.data.buildingId}] 尚未解锁`,
      });
      return false;
    }
  }

  const normalizedEdges: Edge<EngineeringEdgeData>[] = graphClipboard.edges.map(
    (e) => {
      const origTier = e.data?.beltTier ?? 1;
      const clampedTier = Math.min(origTier, maxBeltTier) as BeltTier;
      const segs = e.data?.billedSegments ?? 1;
      const paidCost =
        clampedTier === origTier && e.data?.paidCost
          ? e.data.paidCost
          : segs > 0
            ? computeBeltBuildCost(clampedTier, segs)
            : {};
      return {
        ...e,
        data: {
          ...(e.data ?? { beltTier: clampedTier }),
          beltTier: clampedTier,
          billedSegments: segs,
          paidCost,
        },
      };
    },
  );

  const totalCost = mergeMaterialCosts(
    ...graphClipboard.nodes.map((n) => computeNodeTotalBuildCost(n.data)),
    ...normalizedEdges.map((e) => e.data?.paidCost),
  );

  const afford = canAffordMaterialCost(runtimeGlobal.warehouse, totalCost, 1);
  if (!afford.ok) {
    toast.warning('背包建材不足，无法粘贴', {
      description: `缺少：${formatMaterialSummary(afford.missing)}`,
    });
    return false;
  }

  graphClipboard.pasteCount += 1;
  const offset = {
    x: 40 * graphClipboard.pasteCount,
    y: 40 * graphClipboard.pasteCount,
  };

  const result = useGraphStore
    .getState()
    .pasteNodesAndEdges(graphClipboard.nodes, normalizedEdges, offset);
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
  const warehouse = runtimeGlobal.warehouse;
  const headroom = Math.floor(
    calcSlotHeadroom(warehouse, itemId, slotLimit),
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

  const missing: string[] = [];
  const deltas: Partial<Record<ItemId, number>> = {};
  const simulated: Partial<Record<ItemId, number>> = { ...runtimeGlobal.warehouse };
  for (const slot of recipe.inputs) {
    const need = slot.amount * count;
    const have = Math.floor(runtimeGlobal.warehouse[slot.itemId] ?? 0);
    if (have < need) {
      missing.push(`${ITEMS_BY_ID[slot.itemId].name}×${need - have}`);
    }
    deltas[slot.itemId] = (deltas[slot.itemId] ?? 0) - need;
    simulated[slot.itemId] = Math.max(0, have - need);
  }

  if (missing.length > 0) {
    toast.warning('背包原料不足，无法手搓', {
      description: `缺少：${missing.join('、')}（可右键储物仓取出到背包）`,
    });
    return false;
  }

  const craftSlotLimit = runtimeGlobal.backpackSlotLimit || BACKPACK_SLOT_LIMIT;
  for (const outSlot of recipe.outputs) {
    const headroom = calcSlotHeadroom(simulated, outSlot.itemId, craftSlotLimit);
    if (headroom < outSlot.amount * count) {
      toast.warning('背包格位空间不足，无法容纳合成产物', {
        description: `请先清理背包格位或存入储物仓后再手搓。`,
      });
      return false;
    }
    simulated[outSlot.itemId] =
      (simulated[outSlot.itemId] ?? 0) + outSlot.amount * count;
  }

  useRuntimeStore.getState().applyOptimisticWarehouseDelta(deltas);
  engineClient.send({ type: 'ENQUEUE_CRAFT', recipeId, count });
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
  const headroom = Math.floor(
    calcSlotHeadroom(runtime.global.warehouse, itemId, slotLimit),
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
  if (global.unlockedTechIds.includes(techId)) {
    toast.info(`科技「${tech.name}」已完成研究`);
    return;
  }

  const res = buildEnqueuedResearchQueue(
    techId,
    global.researchQueue,
    global.unlockedTechIds,
    mode,
  );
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
  engineClient.send({ type: 'CLEAR_RESEARCH_QUEUE' });
  toast.info('已清空科研队列');
}

export async function syncSaveToCloudNow(silent = false): Promise<boolean> {
  const auth = useAuthStore.getState();
  if (auth.visitorMode.active || auth.status !== 'authenticated') {
    return false;
  }

  auth.setCloudSyncStatus('syncing');
  try {
    const engineState = await engineClient.requestSavePayload(1200);
    const graphState = useGraphStore.getState();
    const payload = graphState.toSavePayload(engineState ?? undefined);
    const envelope = createSaveEnvelope(payload, graphState.createdAt);
    const summary = computeSaveSummary(
      graphState.boards,
      graphState.graphs,
      useRuntimeStore.getState().global,
    );

    await saveWorkspaceToIndexedDB(payload, graphState.createdAt);
    const saved = await uploadMySave(envelope, summary);
    graphState.markSaved(saved.updatedAt);
    auth.setCloudSyncStatus('synced', saved.updatedAt);

    if (!silent) {
      toast.success('云端快照已同步', {
        description: `发电 ${summary.powerGenMW.toFixed(2)} MW · 太阳帆 ${summary.solarSails} · 科技 ${summary.techUnlocked}/${TECH_TREE_LIST.length}`,
      });
    }
    return true;
  } catch (err) {
    auth.setCloudSyncStatus('error');
    if (!silent) {
      toast.error('云端同步失败', {
        description: err instanceof Error ? err.message : String(err),
      });
    }
    return false;
  }
}

export async function visitNeighborPlanet(username: string): Promise<boolean> {
  try {
    const res = await fetchNeighborSave(username);
    if (!res.save || !res.save.envelope) {
      toast.info(`${username} 尚未上传星球存档快照`);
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
      const ownEngineState = await engineClient.requestSavePayload(1200);
      const ownGraph = useGraphStore.getState();
      const ownPayload = ownGraph.toSavePayload(ownEngineState ?? undefined);
      ownBackup = createSaveEnvelope(ownPayload, ownGraph.createdAt);
      // Persist locally as safety net
      await saveWorkspaceToIndexedDB(ownPayload, ownGraph.createdAt).catch(() => undefined);
    }

    if (!ownBackup) return false;

    auth.enterVisitorMode({
      ownerUsername: res.owner.username,
      ownerCreatedAt: res.owner.createdAt,
      snapshotUpdatedAt: res.save.updatedAt,
      ownBackup,
    });

    useGraphStore.getState().hydrateFromSave(parsed.envelope.payload, {
      createdAt: parsed.envelope.createdAt,
      updatedAt: parsed.envelope.updatedAt,
    });

    engineClient.send({
      type: 'INIT_SNAPSHOT',
      snapshot: useGraphStore.getState().toEngineSnapshot(),
      engineState: parsed.envelope.payload.engineState,
      speed: usePreferencesStore.getState().simulationSpeed,
      // Do not run offline catch-up mutation when observing neighbor's static snapshot
      nowMs: parsed.envelope.payload.engineState?.savedAtMs ?? Date.now(),
    });

    toast.info(`已进入只读观摩模式：${res.owner.username}`, {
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
  const backup = useAuthStore.getState().exitVisitorMode();
  if (!backup) return;

  useGraphStore.getState().hydrateFromSave(backup.payload, {
    createdAt: backup.createdAt,
    updatedAt: backup.updatedAt,
  });

  // Merge any cross-planet copied blueprints stashed in localStorage during neighbor visit
  let mergedCount = 0;
  try {
    const raw = window.localStorage.getItem(COPIED_BLUEPRINTS_STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const validBlueprints = parsed.filter(
          (item): item is BlueprintModuleSpec =>
            Boolean(
              item &&
                typeof item === 'object' &&
                typeof (item as BlueprintModuleSpec).templateId === 'string' &&
                typeof (item as BlueprintModuleSpec).name === 'string' &&
                Array.isArray((item as BlueprintModuleSpec).internalNodes),
            ),
        );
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

  engineClient.send({
    type: 'INIT_SNAPSHOT',
    snapshot: useGraphStore.getState().toEngineSnapshot(),
    engineState: backup.payload.engineState,
    speed: usePreferencesStore.getState().simulationSpeed,
    nowMs: Date.now(),
  });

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
    if (node.data.storageOutFilter) {
      nextFilters['out-0'] = node.data.storageOutFilter;
    }
    return {
      portOutFilters: nextFilters,
      storageOutFilter: null,
    };
  }
  if (node.data.buildingId === 'storage_mk2' && targetBuildingId === 'storage_mk1') {
    return {
      storageOutFilter: node.data.portOutFilters?.['out-0'] ?? null,
      portOutFilters: undefined,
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
    const hasPort2Belt = activeGraph.edges.some(
      (e) =>
        (e.target === nodeId && (e.targetHandle ?? 'in-0') === 'in-1') ||
        (e.source === nodeId && (e.sourceHandle ?? 'out-0') === 'out-1'),
    );
    if (hasPort2Belt) {
      toast.warning('请先拆除大型储物仓 #2 端口的传送带再降级');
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
  const belts: BatchBeltCandidate[] = [];
  for (const edge of edges) {
    if (edge.data?.isVeinCoupling) continue;
    const inScope =
      Boolean(edge.selected) ||
      (selectedEdgeId !== null && edge.id === selectedEdgeId) ||
      (selectedNodeIdSet.has(edge.source) && selectedNodeIdSet.has(edge.target));
    if (!inScope) continue;

    const fromTier: BeltTier = edge.data?.beltTier ?? 1;
    if (fromTier >= maxBeltTier) continue;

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

  return { beltTargetTier: maxBeltTier, belts, buildings };
}

export function computeBatchUpgradePreview(
  nodes: readonly Node<FactoryNodeData>[],
  edges: readonly Edge<EngineeringEdgeData>[],
  selectedNodeId: string | null,
  selectedEdgeId: string | null,
  unlockedTechIds: readonly TechId[],
): BatchUpgradePreview {
  const { beltTargetTier, belts, buildings } = collectBatchUpgradeCandidates(
    nodes,
    edges,
    selectedNodeId,
    selectedEdgeId,
    unlockedTechIds,
  );
  const beltNet = aggregateNetTransitions(belts);
  const buildingNet = aggregateNetTransitions(buildings);
  return {
    beltCount: belts.length,
    beltTargetTier,
    beltSpend: beltNet.spend,
    beltRefund: beltNet.refund,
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
    for (const item of belts) {
      const nextPaidCost =
        item.segments > 0
          ? computeBeltBuildCost(beltTargetTier, item.segments)
          : {};
      graphState.updateEdgeBeltTier(item.edge.id, beltTargetTier, nextPaidCost);
    }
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

  // Partial settlement in order
  const simPool: Partial<Record<ItemId, number>> = { ...runtimeGlobal.warehouse };
  const appliedTransitions: Array<{ spend: MaterialCost; refund: MaterialCost }> = [];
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
    graphState.updateEdgeBeltTier(item.edge.id, beltTargetTier, nextPaidCost);
    appliedTransitions.push(item);
    upgradedCount += 1;
  }

  if (upgradedCount === 0) {
    toast.warning('背包材料不足，无法升级选中的传送带', {
      description: `全量升级缺少：${formatMaterialSummary(fullAfford.missing)}`,
    });
    return 0;
  }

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
    for (const item of buildings) {
      const dataPatch = buildStorageUpgradeDataPatch(item.node, item.targetId);
      graphState.upgradeNodeBuilding(item.node.id, item.targetId, dataPatch);
    }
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

  // Partial settlement in order
  const simPool: Partial<Record<ItemId, number>> = { ...runtimeGlobal.warehouse };
  const appliedTransitions: Array<{ spend: MaterialCost; refund: MaterialCost }> = [];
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
    const dataPatch = buildStorageUpgradeDataPatch(item.node, item.targetId);
    graphState.upgradeNodeBuilding(item.node.id, item.targetId, dataPatch);
    appliedTransitions.push(item);
    upgradedCount += 1;
  }

  if (upgradedCount === 0) {
    toast.warning('背包材料不足，无法升级选中的建筑', {
      description: `全量升级缺少：${formatMaterialSummary(fullAfford.missing)}`,
    });
    return 0;
  }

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
  let count = 0;
  for (const id of nodeIds) {
    const n = activeGraph.nodes.find((item) => item.id === id);
    if (!n) continue;
    const prevRot = (n.data.rotation ?? 0) as NodeRotation;
    const nextRot = (((prevRot + (stepClockwise ? 90 : 270)) % 360) as NodeRotation);
    graphState.updateNodeData(id, { rotation: nextRot });
    count += 1;
  }
  return count;
}

export function demolishBoardWithRefund(boardId: string): boolean {
  if (useAuthStore.getState().visitorMode.active) return false;
  useGraphStore.getState().removeBoard(boardId);
  return true;
}

export async function rehydrateWorkspaceFromSave(
  payload: WorkspaceSavePayload,
  meta?: { createdAt?: number; updatedAt?: number },
): Promise<void> {
  useGraphStore.getState().hydrateFromSave(payload, meta);
  await saveWorkspaceToIndexedDB(payload, meta?.createdAt);
  engineClient.send({
    type: 'INIT_SNAPSHOT',
    snapshot: useGraphStore.getState().toEngineSnapshot(),
    engineState: payload.engineState,
    speed: usePreferencesStore.getState().simulationSpeed,
    nowMs: Date.now(),
  });
}

export async function resetWorkspaceToStarterPlanet(): Promise<void> {
  if (useAuthStore.getState().visitorMode.active) return;
  await clearWorkspaceFromIndexedDB();
  useGraphStore.getState().resetStarterPlanet();
  usePreferencesStore.getState().setSimulationSpeed(1);
  engineClient.send({
    type: 'INIT_SNAPSHOT',
    snapshot: useGraphStore.getState().toEngineSnapshot(),
    speed: 1,
    nowMs: Date.now(),
  });
}

export async function saveWorkspaceLocallyNow(): Promise<boolean> {
  if (useAuthStore.getState().visitorMode.active) return false;
  const engineState = await engineClient.requestSavePayload(1200);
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
  const engineState = await engineClient.requestSavePayload(1200);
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

export async function flushCloudSaveBeforeLogout(): Promise<void> {
  await syncSaveToCloudNow(true).catch(() => false);
}

export function sanitizeAndRecomputeBlueprint(
  raw: unknown,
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
  let recomputedCost: MaterialCost = {};
  let recomputedPowerKw = 0;
  for (const inner of candidate.internalNodes) {
    if (!inner?.data?.buildingId || !BUILDINGS_BY_ID[inner.data.buildingId]) {
      return { ok: false, error: '蓝图包含无法识别的建筑类型或损坏的节点数据。' };
    }
    const def = BUILDINGS_BY_ID[inner.data.buildingId];
    const stackCount = Math.max(1, Math.floor(Number(inner.data.stackCount) || 1));
    recomputedPowerKw += def.powerKw * stackCount;
    recomputedCost = mergeMaterialCosts(
      recomputedCost,
      scaleMaterialCost(def.buildCost, stackCount),
    );
  }
  return {
    ok: true,
    spec: {
      templateId: `bptpl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      name: candidate.name.trim().slice(0, 40) || '导入蓝图子模块',
      code: (candidate.code.trim().toUpperCase() || 'IMP').slice(0, 4),
      internalNodes: structuredClone(candidate.internalNodes),
      internalEdges: structuredClone(candidate.internalEdges),
      inputPorts: structuredClone(candidate.inputPorts),
      outputPorts: structuredClone(candidate.outputPorts),
      buildCost: recomputedCost,
      totalBasePowerKw: recomputedPowerKw,
    },
  };
}
