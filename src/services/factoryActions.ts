import { toast } from '@/components/ui';
import { BUILDINGS_BY_ID, type BuildingId } from '@/data/buildings';
import {
  BACKPACK_SLOT_LIMIT,
  ITEMS_BY_ID,
  SOLID_ORE_IDS,
  calcSlotHeadroom,
  type BuildingMaterialId,
  type ItemId,
} from '@/data/items';
import { RECIPES_BY_ID, type RecipeId } from '@/data/recipes';
import {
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
  negateMaterialCost,
  scaleMaterialCost,
  useAuthStore,
  useGraphStore,
  usePreferencesStore,
  useRuntimeStore,
} from '@/stores';
import type { BlueprintModuleSpec } from '@/types';

function formatMissingMaterials(
  missing: Partial<Record<BuildingMaterialId, number>>,
): string {
  return Object.entries(missing)
    .filter(([, amt]) => (amt ?? 0) > 0)
    .map(([id, amt]) => `${ITEMS_BY_ID[id as BuildingMaterialId].name}×${amt}`)
    .join('、');
}

export function applyMaterialDelta(
  deltas: Partial<Record<BuildingMaterialId, number>>,
): void {
  if (Object.keys(deltas).length === 0) return;
  useRuntimeStore.getState().applyOptimisticMaterialDelta(deltas);
  engineClient.send({ type: 'ADJUST_MATERIALS', deltas });
}

export function tryPlaceBuilding(
  buildingId: BuildingId,
  position?: { x: number; y: number },
): boolean {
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
  const afford = canAffordMaterialCost(runtimeGlobal.materials, def.buildCost, 1);
  if (!afford.ok) {
    toast.warning('背包建材不足', {
      description: `缺少：${formatMissingMaterials(afford.missing)}（可右键画布储物仓取出到背包，或在背包中手搓）`,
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
  const afford = canAffordMaterialCost(runtimeGlobal.materials, blueprint.buildCost, 1);
  if (!afford.ok) {
    toast.warning('封装子模块建材不足', {
      description: `缺少：${formatMissingMaterials(afford.missing)}`,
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

  const cost = computeNodeTotalBuildCost(original.data);
  const afford = canAffordMaterialCost(
    useRuntimeStore.getState().global.materials,
    cost,
    1,
  );
  if (!afford.ok) {
    toast.warning('工程建材不足，无法复制', {
      description: `缺少：${formatMissingMaterials(afford.missing)}`,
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
      runtimeGlobal.materials,
      def.buildCost,
      diff,
    );
    if (!afford.ok) {
      toast.warning('建材不足，无法增加阵列/堆叠层数', {
        description: `缺少：${formatMissingMaterials(afford.missing)}`,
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
