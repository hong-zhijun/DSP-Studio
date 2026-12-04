import type { Connection } from '@xyflow/react';
import { toast } from '@/components/ui';
import {
  BELT_SPECS,
  computeBeltBuildCost,
  computeBeltSegmentsFromLength,
  computeBeltTransitionDelta,
  type BeltTier,
} from '@/data/belts';
import { BUILDINGS_BY_ID, type BuildingId } from '@/data/buildings';
import {
  BACKPACK_SLOT_LIMIT,
  ITEMS_BY_ID,
  SOLID_ORE_IDS,
  calcSlotHeadroom,
  type ItemId,
} from '@/data/items';
import {
  getNodePorts,
  isVeinCouplingBuildingPair,
  validateConnection,
} from '@/data/ports';
import { RECIPES_BY_ID, type RecipeId } from '@/data/recipes';
import {
  TECH_BY_ID,
  getMaxBeltTier,
  getMaxStackCount,
  getRequiredTechForBuilding,
  getRequiredTechForRecipe,
  getUnlockedBuildings,
  getUnlockedRecipes,
  type TechId,
} from '@/data/techTree';
import { fetchNeighborSave, uploadMySave } from '@/services/api/savesApi';
import { engineClient } from '@/services/engineClient';
import {
  createSaveEnvelope,
  migrateAndValidateEnvelope,
  saveWorkspaceToIndexedDB,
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
import type { BlueprintModuleSpec, NodeRotation } from '@/types';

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

export function clearBoardWithRefund(): void {
  if (useAuthStore.getState().visitorMode.active) return;
  const refund = useGraphStore.getState().clearActiveBoard();
  applyMaterialDelta(refund);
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
  const warehouse = useRuntimeStore.getState().global.warehouse;
  const headroom = Math.floor(
    calcSlotHeadroom(warehouse, itemId, BACKPACK_SLOT_LIMIT),
  );
  const gain = Math.min(amount, headroom);
  if (gain <= 0) {
    toast.warning('背包格位已满', {
      description: `背包上限 ${BACKPACK_SLOT_LIMIT} 格，请先将多余材料存入储物仓或消耗库存。`,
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

  for (const outSlot of recipe.outputs) {
    const headroom = calcSlotHeadroom(simulated, outSlot.itemId, BACKPACK_SLOT_LIMIT);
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
  const headroom = Math.floor(
    calcSlotHeadroom(runtime.global.warehouse, itemId, BACKPACK_SLOT_LIMIT),
  );
  if (headroom <= 0) {
    toast.warning('背包格位已满，无法继续取出', {
      description: `背包上限 ${BACKPACK_SLOT_LIMIT} 格，请先消耗或存入部分物品。`,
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
    toast.warning('只读观摩模式无法切换科研目标');
    return;
  }
  engineClient.send({ type: 'SET_ACTIVE_TECH', techId });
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
        description: `发电 ${summary.powerGenMW.toFixed(2)} MW · 太阳帆 ${summary.solarSails} · 科技 ${summary.techUnlocked}/12`,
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

  engineClient.send({
    type: 'INIT_SNAPSHOT',
    snapshot: useGraphStore.getState().toEngineSnapshot(),
    engineState: backup.payload.engineState,
    speed: usePreferencesStore.getState().simulationSpeed,
    nowMs: Date.now(),
  });

  toast.success('已返回我的母星', {
    description: '你的产线状态与编辑权限已完整恢复。',
  });
}
