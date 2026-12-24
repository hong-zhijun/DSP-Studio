import {
  Activity,
  AlertTriangle,
  ArrowDownCircle,
  ArrowDownUp,
  ArrowRight,
  ArrowUpCircle,
  ArrowUpFromLine,
  BatteryCharging,
  Copy,
  Flame,
  Gauge,
  LayoutGrid,
  Layers,
  Lock,
  PackageOpen,
  Pickaxe,
  Plane,
  Rocket,
  RotateCw,
  Sparkles,
  Sun,
  Trash2,
  Zap,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  NODE_ROTATION_LIST,
  normalizeNodeRotation,
  stepNodeRotation,
} from '@/canvas';
import { RecipePickerPopover } from '@/components/RecipePickerPopover';
import { StorageContentsDialog } from './StorageContentsDialog';
import { StorageMiniControls } from './StorageMiniControls';
import { StorageTransferDialog } from './StorageTransferDialog';
import {
  AppButton,
  AppInput,
  AppSelect,
  AppSwitch,
  GameIcon,
  HelpHint,
  KvRow,
  ModuleBox,
  NumberStepper,
  SegmentedBar,
  StateTag,
  toast,
  useConfirm,
  type AppSelectOption,
} from '@/components/ui';
import {
  BELT_SPECS,
  BELT_TIER_LIST,
  computeBeltTransitionDelta,
  type BeltTier,
} from '@/data/belts';
import {
  BUILDINGS_BY_ID,
  computeBuildingTransitionDelta,
  getBuildingUpgradeChain,
  isSlotStorageBuilding,
  type BuildingId,
} from '@/data/buildings';
import {
  BACKPACK_SLOT_LIMIT,
  BUILDING_MATERIAL_IDS,
  ITEMS_BY_ID,
  ITEMS_LIST,
  PROLIFERATOR_SPECS,
  SOLID_ORE_IDS,
  STORAGE_MK2_SLOTS_PER_STACK,
  STORAGE_SLOTS_PER_STACK,
  calcSlotHeadroom,
  calcStorageCapacityMetrics,
  getPrimaryStoredItemId,
  getStorageSlotsPerStack,
  isMinableSolidVein,
  isResearchMatrix,
  type ItemId,
} from '@/data/items';
import { getNodePorts, getStoragePortOutFilter } from '@/data/ports';
import { RECIPES_BY_ID, getRecipesForBuilding } from '@/data/recipes';
import {
  SORTER_SPECS,
  SORTER_TIER_LIST,
  computeSorterTransitionDelta,
  getSorterItemId,
  type SorterTier,
} from '@/data/sorters';
import { ICE_GIANT_BOARD_ID } from '@/data/starterPlanet';
import {
  TECH_BY_ID,
  getInfiniteTechLevel,
  getMaxBeltTier,
  getMaxSorterTier,
  getMaxStackCount,
  getRequiredTechForBuilding,
  getRequiredTechMatrices,
  getUnlockedBuildings,
  getUnlockedRecipes,
  getVeinConsumptionRatio,
  isReceiverPhotonUnlocked,
} from '@/data/techTree';
import { cn } from '@/lib/cn';
import { engineClient } from '@/services/engineClient';
import {
  adjustLogisticsWarpers,
  applyMaterialDelta,
  demolishEdgeWithRefund,
  demolishNodeWithRefund,
  extractEdgeCargoToBackpack,
  handMineResource,
  resolveEdgeSorterEndpoints,
  setNodeProliferatorMode,
  setSplitterInputPriority,
  tryChangeNodeStackCount,
  tryConvertEdgeToTunnel,
  tryDuplicateNode,
  trySetStorageBotCount,
  tryUpdateNodeConfig,
  tryUpgradeEdgeBeltTier,
  tryUpgradeEdgeSorterTier,
  tryUpgradeNodeBuilding,
} from '@/services/factoryActions';
import {
  useAuthStore,
  useEdgeRuntime,
  useGraphStore,
  useNodeRuntime,
  useRuntimeStore,
} from '@/stores';
import type {
  BoxLogisticsMode,
  EngineeringEdgeData,
  ExchangerMode,
  FactoryNodeData,
  LogisticsMinLoadPercent,
  LogisticsMode,
  LogisticsSlotConfig,
  MonitorCondition,
  NodeRotation,
  ProliferatorMode,
  ReceiverMode,
  SemanticTone,
  SplitterInputPriority,
  SplitterMode,
} from '@/types';

const SPLITTER_MODE_OPTIONS: AppSelectOption[] = [
  { value: 'even', label: '双口均分 (EVEN)', code: '1:1' },
  { value: 'top_priority', label: '上口优先，溢出走下口', code: 'TOP' },
  { value: 'bottom_priority', label: '下口优先，溢出走上口', code: 'BOT' },
];

const SPLITTER_INPUT_PRIORITY_OPTIONS: AppSelectOption[] = [
  { value: 'balanced', label: '均衡轮询吸取', code: 'BAL' },
  { value: 'top_priority', label: '上入口 in-0 优先 (副产物回流)', code: 'IN0' },
  { value: 'bottom_priority', label: '下入口 in-1 优先', code: 'IN1' },
];

const PROLIFERATOR_ROMAN: Record<1 | 2 | 3, string> = {
  1: 'I',
  2: 'II',
  3: 'III',
};

const MAX_STATION_WARPERS = 200;

import { getNodeSpatialIndex } from '@/canvas/layoutCollision';

const STORAGE_LIMIT_PRESETS: Array<{ ratio: number; label: string }> = [
  { ratio: 0.25, label: '25%' },
  { ratio: 0.5, label: '50%' },
  { ratio: 0.75, label: '75%' },
  { ratio: 1, label: '100%' },
];

const LOGISTICS_MODE_OPTIONS: Array<{
  mode: LogisticsMode;
  localLabel: string;
  remoteLabel: string;
}> = [
  { mode: 'supply', localLabel: '本地供应', remoteLabel: '星际供应' },
  { mode: 'demand', localLabel: '本地需求', remoteLabel: '星际需求' },
  { mode: 'storage', localLabel: '本地仓储', remoteLabel: '星际仓储' },
];

const PLS_QUOTA_PRESETS = [1000, 2500, 5000] as const;
const ILS_QUOTA_PRESETS = [1000, 2500, 5000, 10000] as const;

const EXCHANGER_MODE_OPTIONS: Array<{
  mode: ExchangerMode;
  label: string;
  powerLabel: string;
}> = [
  { mode: 'charge', label: '充电', powerLabel: '-45MW' },
  { mode: 'standby', label: '待机', powerLabel: '0MW' },
  { mode: 'discharge', label: '放电', powerLabel: '+45MW' },
];

const MONITOR_RATE_PRESETS = [60, 180, 360, 720, 1800, 3600, 7200] as const;

const MONITOR_CONDITION_OPTIONS: Array<{
  value: MonitorCondition;
  label: string;
  short: string;
}> = [
  { value: 'below', label: '低于目标告警', short: '< 低于' },
  { value: 'above', label: '高于目标告警', short: '> 高于' },
  { value: 'blocked', label: '堵线停滞告警', short: '堵线' },
];

const MINER_OVERCLOCK_PRESETS = [1.0, 1.5, 2.0, 2.5, 3.0] as const;

const LOGISTICS_MIN_LOAD_PRESETS: readonly LogisticsMinLoadPercent[] = [
  10, 25, 50, 100,
];

const BOX_LOGISTICS_MODE_OPTIONS: Array<{
  mode: BoxLogisticsMode;
  label: string;
}> = [
  { mode: 'none', label: '关闭' },
  { mode: 'supply', label: '箱间供应' },
  { mode: 'demand', label: '箱间需求' },
];

const RESEARCH_MATRIX_PORTS: Array<{
  handleId: string;
  itemId: ItemId;
  shortLabel: string;
  tone: SemanticTone;
}> = [
  { handleId: 'in-0', itemId: 'em_matrix', shortLabel: '蓝糖', tone: 'blue' },
  { handleId: 'in-1', itemId: 'energy_matrix', shortLabel: '红糖', tone: 'red' },
  { handleId: 'in-2', itemId: 'structure_matrix', shortLabel: '黄糖', tone: 'orange' },
  { handleId: 'in-3', itemId: 'information_matrix', shortLabel: '紫糖', tone: 'purple' },
  { handleId: 'in-4', itemId: 'gravity_matrix', shortLabel: '绿糖', tone: 'teal' },
  { handleId: 'in-5', itemId: 'universe_matrix', shortLabel: '白糖', tone: 'blue' },
];

function getBuildingTierMetric(buildingId: BuildingId): string {
  switch (buildingId) {
    case 'miner_mk1':
      return '90/m · -420kW';
    case 'miner_mk2':
      return '180/m · -1.20MW';
    case 'arc_smelter':
      return '1.00× · -360kW';
    case 'plane_smelter':
      return '2.00× · -1.44MW';
    case 'assembler_mk1':
      return '0.75× · -270kW';
    case 'assembler_mk2':
      return '1.00× · -540kW';
    case 'assembler_mk3':
      return '1.50× · -1.08MW';
    case 'chemical_plant':
      return '1.00× · -720kW';
    case 'chemical_plant_mk2':
      return '2.00× · -2.16MW';
    case 'storage_mk1':
      return `${STORAGE_SLOTS_PER_STACK}格/层 · 3进3出`;
    case 'storage_mk2':
      return `${STORAGE_MK2_SLOTS_PER_STACK}格/层 · 6进6出`;
    case 'matrix_lab':
      return '1.00× · 4/m/层';
    case 'matrix_lab_mk2':
      return '2.00× · 8/m/层';
    default: {
      const def = BUILDINGS_BY_ID[buildingId];
      return `${def.speedMultiplier.toFixed(2)}×`;
    }
  }
}

const MAX_STATION_DRONES = 50;
const MAX_STATION_VESSELS = 10;
const ACCUMULATOR_UNIT_CAPACITY_KJ = 90_000;
const ORBITAL_POOL_CAP = 5000;

function formatPower(kw: number): string {
  const sign = kw > 0 ? '+' : '';
  if (Math.abs(kw) >= 1000) return `${sign}${(kw / 1000).toFixed(2)} MW`;
  return `${sign}${Math.round(kw)} kW`;
}

function SelectedNodeInspector({
  nodeId,
  data,
}: {
  nodeId: string;
  data: FactoryNodeData;
}) {
  const runtime = useNodeRuntime(nodeId);
  const unlockedTechIds = useRuntimeStore((s) => s.global.unlockedTechIds);
  const infiniteTechLevels = useRuntimeStore((s) => s.global.infiniteTechLevels);
  const activeTechId = useRuntimeStore((s) => s.global.activeTechId);
  const techProgress = useRuntimeStore((s) => s.global.techProgress);
  const researchQueue = useRuntimeStore((s) => s.global.researchQueue);
  const warehouse = useRuntimeStore((s) => s.global.warehouse);
  const backpackSlotLimit = useRuntimeStore((s) => s.global.backpackSlotLimit);
  const maxBeltStack = useRuntimeStore((s) => s.global.maxBeltStack ?? 1);
  const rayTransmissionEfficiency = useRuntimeStore(
    (s) => s.global.rayTransmissionEfficiency ?? 0.8,
  );
  const isVisitor = useAuthStore((s) => s.visitorMode.active);
  const unpackBlueprintNode = useGraphStore((s) => s.unpackBlueprintNode);
  const confirm = useConfirm();
  const [contentsOpen, setContentsOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferInitialTab, setTransferInitialTab] = useState<
    'withdraw' | 'deposit'
  >('withdraw');

  const buildingDef = BUILDINGS_BY_ID[data.buildingId];
  const nodePorts = useMemo(() => getNodePorts(data), [data]);
  const canRotate = nodePorts.inputs.length > 0 || nodePorts.outputs.length > 0;
  const currentRotation = normalizeNodeRotation(data.rotation);
  const maxStack = getMaxStackCount(data.buildingId, unlockedTechIds);
  const buildingRecipes = useMemo(
    () => getRecipesForBuilding(data.buildingId),
    [data.buildingId],
  );
  const unlockedRecipes = useMemo(
    () => getUnlockedRecipes(unlockedTechIds),
    [unlockedTechIds],
  );
  const unlockedBuildings = useMemo(
    () => getUnlockedBuildings(unlockedTechIds),
    [unlockedTechIds],
  );
  const upgradeChain = useMemo(
    () => getBuildingUpgradeChain(data.buildingId),
    [data.buildingId],
  );
  const photonUnlocked = useMemo(
    () => isReceiverPhotonUnlocked(unlockedTechIds),
    [unlockedTechIds],
  );
  const isMatrixLab =
    data.buildingId === 'matrix_lab' || data.buildingId === 'matrix_lab_mk2';
  const isSlotStorage = isSlotStorageBuilding(data.buildingId);
  const storageSlotLimit = isSlotStorage
    ? getStorageSlotsPerStack(data.buildingId) * Math.max(1, data.stackCount || 1)
    : 0;
  const storageAutoLimitSlots = isSlotStorage
    ? Math.max(1, Math.round(storageSlotLimit * (data.storageLimitRatio ?? 1)))
    : 0;
  const storageRefItemId: ItemId | null = (() => {
    if (!isSlotStorage) return null;
    const primaryStored = getPrimaryStoredItemId(runtime?.storageSummary);
    if (primaryStored) {
      return primaryStored;
    }
    if (data.buildingId === 'storage_mini') return data.boxLogisticsItem ?? null;
    if (data.buildingId === 'storage_mk1') {
      for (const h of ['out-0', 'out-1', 'out-2'] as const) {
        const f = getStoragePortOutFilter(data, h);
        if (f) return f;
      }
      return null;
    }
    if (data.portOutFilters) {
      for (const f of Object.values(data.portOutFilters)) {
        if (f) return f;
      }
    }
    return null;
  })();
  const storageCapMetrics = isSlotStorage
    ? calcStorageCapacityMetrics(
        runtime?.storageSummary,
        storageSlotLimit,
        storageAutoLimitSlots,
        storageRefItemId,
      )
    : null;
  const storageCapPrefix = storageCapMetrics?.isEstimated ? '~' : '';

  const handleSetRotation = (nextRotation: NodeRotation) => {
    if (isVisitor || nextRotation === currentRotation) return;
    useGraphStore.getState().pushHistorySnapshot();
    tryUpdateNodeConfig(nodeId, { rotation: nextRotation });
  };

  const isPls = data.buildingId === 'planetary_logistics_station';
  const isIls = data.buildingId === 'interstellar_logistics_station';
  const isStation = isPls || isIls;
  const stationSlotCount = isIls ? 5 : 3;
  const stationOutputCount = isIls ? 6 : 4;
  const stationMaxQuota = isIls ? 10000 : 5000;
  const stationQuotaPresets = isIls ? ILS_QUOTA_PRESETS : PLS_QUOTA_PRESETS;

  const normalizedStationSlots = useMemo<LogisticsSlotConfig[]>(() => {
    if (!isStation) return [];
    const raw = Array.isArray(data.logisticsSlots) ? data.logisticsSlots : [];
    return Array.from({ length: stationSlotCount }, (_, idx) => {
      const existing = raw[idx];
      if (!existing) {
        return {
          itemId: null,
          localMode: 'storage' as const,
          ...(isIls ? { remoteMode: 'storage' as const } : {}),
          maxQuota: stationMaxQuota,
        };
      }
      return {
        itemId: existing.itemId ?? null,
        localMode: existing.localMode ?? 'storage',
        ...(isIls ? { remoteMode: existing.remoteMode ?? 'storage' } : {}),
        maxQuota: Math.min(
          stationMaxQuota,
          Math.max(100, Number(existing.maxQuota) || stationMaxQuota),
        ),
      };
    });
  }, [data.logisticsSlots, isIls, isStation, stationMaxQuota, stationSlotCount]);

  const filterItemOptions = useMemo<AppSelectOption[]>(
    () => [
      { value: '__none__', label: '不过滤 (按优先级分配)' },
      ...ITEMS_LIST.map((item) => ({
        value: item.id,
        label: item.name,
        code: item.shortCode,
      })),
    ],
    [],
  );

  // Storage output filter options: pin items currently in this storage to top for 1-click selection
  const storageFilterOptions = useMemo<AppSelectOption[]>(() => {
    if (data.buildingId !== 'storage_mk1' && data.buildingId !== 'storage_mk2') {
      return [];
    }
    const inStockMap = new Map<ItemId, number>();
    for (const entry of runtime?.storageSummary ?? []) {
      if (entry.amount > 0) {
        inStockMap.set(entry.itemId, Math.floor(entry.amount));
      }
    }
    const inStockItems = ITEMS_LIST.filter((it) => inStockMap.has(it.id));
    const otherItems = ITEMS_LIST.filter((it) => !inStockMap.has(it.id));

    return [
      { value: '__none__', label: '不限制 (自动匹配)' },
      ...inStockItems.map((item) => ({
        value: item.id,
        label: `${item.name} [仓内 ${inStockMap.get(item.id)}]`,
        code: item.shortCode,
      })),
      ...otherItems.map((item) => ({
        value: item.id,
        label: item.name,
        code: item.shortCode,
      })),
    ];
  }, [data.buildingId, runtime?.storageSummary]);

  // Fluid tank output filter options: fluid items only, pinning stored fluids to top
  const fluidFilterOptions = useMemo<AppSelectOption[]>(() => {
    if (data.buildingId !== 'fluid_tank') return [];
    const fluidItems = ITEMS_LIST.filter((it) => it.state === 'fluid');
    const inStockMap = new Map<ItemId, number>();
    for (const entry of runtime?.storageSummary ?? []) {
      if (entry.amount > 0) {
        inStockMap.set(entry.itemId, Math.floor(entry.amount));
      }
    }
    const inStock = fluidItems.filter((it) => inStockMap.has(it.id));
    const others = fluidItems.filter((it) => !inStockMap.has(it.id));

    return [
      { value: '__none__', label: '不限制 (自动匹配)' },
      ...inStock.map((item) => ({
        value: item.id,
        label: `${item.name} [罐内 ${inStockMap.get(item.id)}]`,
        code: item.shortCode,
      })),
      ...others.map((item) => ({
        value: item.id,
        label: item.name,
        code: item.shortCode,
      })),
    ];
  }, [data.buildingId, runtime?.storageSummary]);

  // PLS / ILS output filter options: pin configured slot items to top
  const stationPortFilterOptions = useMemo<AppSelectOption[]>(() => {
    if (!isStation) return [];
    const configuredIds = new Set<ItemId>();
    for (const slot of normalizedStationSlots) {
      if (slot.itemId) configuredIds.add(slot.itemId);
    }
    const storageMap = runtime?.logisticsStorage ?? {};
    const pinnedItems = ITEMS_LIST.filter((it) => configuredIds.has(it.id));
    const otherItems = ITEMS_LIST.filter((it) => !configuredIds.has(it.id));

    return [
      { value: '__none__', label: '不限制 / 自动匹配' },
      ...pinnedItems.map((item) => ({
        value: item.id,
        label: `${item.name} [槽位 · 存 ${Math.floor(storageMap[item.id] ?? 0)}]`,
        code: item.shortCode,
      })),
      ...otherItems.map((item) => ({
        value: item.id,
        label: item.name,
        code: item.shortCode,
      })),
    ];
  }, [isStation, normalizedStationSlots, runtime?.logisticsStorage]);

  const currentBots = runtime?.botCount ?? data.botCount ?? 0;
  const currentDrones = runtime?.droneCount ?? data.droneCount ?? 0;
  const currentVessels = runtime?.vesselCount ?? data.vesselCount ?? 0;
  const currentWarpers = runtime?.warperCount ?? data.warperCount ?? 0;
  const backpackBots = Math.floor(warehouse.logistics_bot ?? 0);
  const backpackDrones = Math.floor(warehouse.logistics_drone ?? 0);
  const backpackVessels = Math.floor(warehouse.logistics_vessel ?? 0);
  const backpackWarpers = Math.floor(warehouse.space_warper ?? 0);

  const handleMineSolidVein = (itemId: ItemId) => {
    if (isVisitor) return;
    if (SOLID_ORE_IDS.includes(itemId)) {
      handMineResource(itemId, 5);
      return;
    }
    const slotLimit = backpackSlotLimit || BACKPACK_SLOT_LIMIT;
    const headroom = Math.floor(calcSlotHeadroom(warehouse, itemId, slotLimit));
    const gain = Math.min(5, headroom);
    if (gain <= 0) {
      toast.warning('背包格位已满', {
        description: `背包上限 ${slotLimit} 格，请先将多余材料存入储物仓或消耗库存。`,
      });
      return;
    }
    applyMaterialDelta({ [itemId]: gain });
    toast.success(`已手动采集 ${ITEMS_BY_ID[itemId].name} +${gain}`);
  };

  const handleAdjustVehicles = (kind: 'drone' | 'vessel', requestedDelta: number) => {
    if (isVisitor || requestedDelta === 0) return;
    const itemId: ItemId =
      kind === 'drone' ? 'logistics_drone' : 'logistics_vessel';
    const maxCap = kind === 'drone' ? MAX_STATION_DRONES : MAX_STATION_VESSELS;
    const current = kind === 'drone' ? currentDrones : currentVessels;
    const itemName = ITEMS_BY_ID[itemId].name;

    if (requestedDelta > 0) {
      const space = Math.max(0, maxCap - current);
      if (space <= 0) {
        toast.info(`${itemName}机库已满 (${maxCap}/${maxCap})`);
        return;
      }
      const inBackpack = Math.floor(warehouse[itemId] ?? 0);
      if (inBackpack <= 0) {
        toast.warning(`背包中暂无可用的${itemName}`);
        return;
      }
      const added = Math.min(Math.floor(requestedDelta), space, inBackpack);
      if (added <= 0) return;

      engineClient.send({
        type: 'SET_LOGISTICS_VEHICLES',
        nodeId,
        kind,
        delta: added,
      });
      useRuntimeStore.getState().applyOptimisticWarehouseDelta({
        [itemId]: -added,
      });
      return;
    }

    if (current <= 0) {
      toast.info(`机库中已无${itemName}可取回`);
      return;
    }
    const headroom = Math.floor(
      calcSlotHeadroom(warehouse, itemId, backpackSlotLimit),
    );
    if (headroom <= 0) {
      toast.warning('背包格位已满，无法取回载具');
      return;
    }
    const removed = Math.min(Math.floor(-requestedDelta), current, headroom);
    if (removed <= 0) return;

    engineClient.send({
      type: 'SET_LOGISTICS_VEHICLES',
      nodeId,
      kind,
      delta: -removed,
    });
    useRuntimeStore.getState().applyOptimisticWarehouseDelta({
      [itemId]: removed,
    });
  };

  const handleUpdateStationSlot = (
    slotIdx: number,
    patch: Partial<LogisticsSlotConfig>,
  ) => {
    if (isVisitor) return;
    const nextSlots = normalizedStationSlots.map((slot, idx) =>
      idx === slotIdx ? { ...slot, ...patch } : slot,
    );
    tryUpdateNodeConfig(nodeId, { logisticsSlots: nextSlots });
  };

  const handlePortOutFilterChange = (handleId: string, val: string) => {
    if (isVisitor) return;
    const nextFilter: ItemId | null = val === '__none__' ? null : (val as ItemId);
    const nextMap: Record<string, ItemId | null> = {
      ...(data.portOutFilters ?? {}),
      [handleId]: nextFilter,
    };
    const patch: Partial<FactoryNodeData> = { portOutFilters: nextMap };
    if (data.buildingId === 'storage_mk1' && handleId === 'out-0') {
      patch.storageOutFilter = nextFilter;
    }
    tryUpdateNodeConfig(nodeId, patch);

    if (!nextFilter) return;
    const state = useGraphStore.getState();
    const activeGraph = state.graphs[state.activeBoardId];
    if (!activeGraph) return;

    const outEdge = activeGraph.edges.find(
      (e) => e.source === nodeId && (e.sourceHandle ?? 'out-0') === handleId,
    );
    if (!outEdge) return;

    const tgtNode = activeGraph.nodes.find((n) => n.id === outEdge.target);
    if (!tgtNode) return;
    const tgtPort = getNodePorts(tgtNode.data).inputs.find(
      (p) => p.id === (outEdge.targetHandle ?? 'in-0'),
    );
    if (tgtPort?.kind === 'matrix' && !isResearchMatrix(nextFilter)) {
      toast.warning(`出口 [${handleId}] 过滤与下游端口不匹配`, {
        description: `当前锁定输出 ${ITEMS_BY_ID[nextFilter].name}，但下游矩阵研究站科研上传口仅接收六色科研矩阵；出口已停发以防串货。`,
      });
    } else if (tgtPort?.kind === 'item' && tgtPort.itemId && tgtPort.itemId !== nextFilter) {
      toast.warning(`出口 [${handleId}] 过滤与下游端口不匹配`, {
        description: `当前锁定输出 ${ITEMS_BY_ID[nextFilter].name}，但下游需要 ${ITEMS_BY_ID[tgtPort.itemId].name}；出口已停发以防串货。`,
      });
    }
  };

  const handleDemolish = async () => {
    const ok = await confirm({
      title: 'DEMOLISH UNIT',
      subtitle: '确认拆除设施',
      tone: 'danger',
      confirmText: '确认拆除',
      message: `确定从画布拆除 [${buildingDef.code}] ${data.label} 吗？基础建材将 100% 退还库存。`,
    });
    if (ok && demolishNodeWithRefund(nodeId)) {
      toast.warning('已拆除设施并退还建材', { description: data.label });
    }
  };

  return (
    <div className="space-y-2.5">
      {/* Header identity */}
      <div className="flex items-center gap-2 rounded-[3px] border border-subtle bg-panel p-2">
        <GameIcon
          kind="building"
          id={data.buildingId}
          size={26}
          alt={buildingDef.name}
          fallbackCode={buildingDef.code}
          fallbackTone={buildingDef.accent}
        />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13.5px] font-bold text-fg-primary">
            {buildingDef.name}
          </div>
          <div className="flex items-center gap-1.5 text-[11.5px] text-fg-muted tabular-nums">
            <span>
              {formatPower(runtime?.powerKw ?? buildingDef.powerKw * data.stackCount)}
            </span>
            {runtime?.standby ? (
              <StateTag tone="blue">5% 待机</StateTag>
            ) : null}
          </div>
        </div>
        <StateTag
          tone={
            runtime?.status === 'BLOCKED' || runtime?.status === 'HALT'
              ? 'red'
              : runtime?.status === 'STARVED' || runtime?.status === 'LOW_PWR'
                ? 'orange'
                : 'teal'
          }
        >
          {runtime?.status ?? 'IDLE'}
        </StateTag>
      </div>

      {/* Same-Family In-Place Building Tier Upgrade / Downgrade */}
      {upgradeChain && upgradeChain.length > 1 ? (
        <div className="space-y-1.5 rounded-[3px] border border-subtle bg-panel p-2">
          <div className="flex items-center justify-between gap-1 text-[10.5px]">
            <span className="font-semibold tracking-wider text-fg-muted">
              BUILDING TIER // 同系设施升降级
            </span>
            {data.stackCount > 1 ? (
              <StateTag tone="blue">×{data.stackCount}</StateTag>
            ) : null}
          </div>
          <div className="space-y-1">
            {upgradeChain.map((targetId, idx) => {
              const targetDef = BUILDINGS_BY_ID[targetId];
              const isCurrent = targetId === data.buildingId;
              const currentIdx = upgradeChain.indexOf(data.buildingId);
              const isUpgrade = idx > currentIdx;
              const unlocked = unlockedBuildings.has(targetId);
              const reqTech = !unlocked
                ? getRequiredTechForBuilding(targetId)
                : undefined;
              const { spend, refund } = computeBuildingTransitionDelta(
                data.buildingId,
                targetId,
                data.stackCount,
              );
              const spendLabel = formatCostCompact(spend);
              const refundLabel = formatCostCompact(refund);

              return (
                <AppButton
                  key={targetId}
                  size="xs"
                  active={isCurrent}
                  disabled={isVisitor || !unlocked || isCurrent}
                  onClick={() => tryUpgradeNodeBuilding(nodeId, targetId)}
                  className={cn(
                    'h-auto w-full flex-col items-stretch gap-0.5 py-1.5 text-left',
                    isCurrent && 'border-teal bg-teal-soft/40',
                  )}
                >
                  <div className="flex w-full items-center justify-between gap-1.5">
                    <span className="inline-flex min-w-0 items-center gap-1.5">
                      <GameIcon
                        kind="building"
                        id={targetId}
                        size={16}
                        alt={targetDef.name}
                        fallbackCode={targetDef.code}
                        fallbackTone={unlocked ? targetDef.accent : 'muted'}
                      />
                      <span className="truncate font-semibold text-fg-primary">
                        {targetDef.name}
                      </span>
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-1 text-[10px] tabular-nums">
                      {isCurrent ? (
                        <StateTag tone="teal">当前</StateTag>
                      ) : !unlocked ? (
                        <span className="inline-flex items-center gap-0.5 text-amber">
                          <Lock className="h-2.5 w-2.5" />
                          <span>{reqTech?.code ?? 'LOCKED'}</span>
                        </span>
                      ) : isUpgrade ? (
                        <span className="inline-flex items-center gap-0.5 font-semibold text-teal">
                          <ArrowUpCircle className="h-3 w-3" />
                          <span>升级</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-0.5 font-semibold text-sky">
                          <ArrowDownCircle className="h-3 w-3" />
                          <span>降级</span>
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="flex w-full items-center justify-between gap-1 text-[9.5px] text-fg-muted tabular-nums">
                    <span>{getBuildingTierMetric(targetId)}</span>
                    {!unlocked && reqTech ? (
                      <span className="truncate text-amber">
                        需 {reqTech.name}
                      </span>
                    ) : null}
                  </div>
                  {unlocked && !isCurrent && (spendLabel || refundLabel) ? (
                    <div className="space-y-0.5 border-t border-subtle/60 pt-0.5 text-[9.5px] tabular-nums">
                      {spendLabel ? (
                        <div className="flex items-start justify-between gap-1">
                          <span className="shrink-0 text-fg-muted">补扣</span>
                          <span className="text-right text-amber">
                            -{spendLabel}
                          </span>
                        </div>
                      ) : null}
                      {refundLabel ? (
                        <div className="flex items-start justify-between gap-1">
                          <span className="shrink-0 text-fg-muted">退还</span>
                          <span className="text-right text-teal">
                            +{refundLabel}
                          </span>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </AppButton>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Node Name */}
      <div className="space-y-1">
        <span className="text-[12px] text-fg-muted">节点名称</span>
        <AppInput
          value={data.label}
          disabled={isVisitor}
          onChange={(e) => tryUpdateNodeConfig(nodeId, { label: e.target.value })}
        />
      </div>

      {/* Port Flow Rotation Control */}
      {canRotate ? (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[12px]">
            <span className="text-fg-muted">端口流向朝向</span>
            <button
              type="button"
              disabled={isVisitor}
              onClick={() =>
                handleSetRotation(stepNodeRotation(currentRotation, 90))
              }
              title="顺时针旋转 90°（快捷键 R）"
              className="inline-flex cursor-pointer items-center gap-1 rounded-[2px] px-1 py-0.5 text-[10px] font-semibold text-teal hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              <RotateCw className="h-3 w-3" />
              <span>旋转 [R]</span>
            </button>
          </div>
          <div className="grid grid-cols-4 gap-1">
            {NODE_ROTATION_LIST.map((opt) => (
              <AppButton
                key={opt.rotation}
                size="xs"
                active={currentRotation === opt.rotation}
                disabled={isVisitor}
                title={`${opt.shortLabel} (${opt.rotation}°)`}
                onClick={() => handleSetRotation(opt.rotation)}
                className="px-1 tabular-nums"
              >
                <span className="font-bold">{opt.arrow}</span>
                <span className="text-[9.5px]">{opt.rotation}°</span>
              </AppButton>
            ))}
          </div>
        </div>
      ) : null}

      {/* Ore Vein Reserve / Oil Half-Life Telemetry + Hand-Mining Action */}
      {data.buildingId === 'ore_vein' && data.veinResource ? (() => {
        const resItem = ITEMS_BY_ID[data.veinResource];
        const isSolid = isMinableSolidVein(data.veinResource);
        const isOil = data.veinResource === 'crude_oil';
        const veinUtilLevel = getInfiniteTechLevel(
          infiniteTechLevels,
          'inf_vein_utilization',
        );
        const consumptionPct = (
          getVeinConsumptionRatio(infiniteTechLevels) * 100
        ).toFixed(1);
        const veinInitial = runtime?.veinInitial ?? data.veinReserve ?? 1_200_000;
        const veinRemaining = runtime?.veinRemaining ?? veinInitial;
        const reserveRatio =
          veinInitial > 0 ? Math.max(0, Math.min(1, veinRemaining / veinInitial)) : 0;
        const oilInitialYield = data.veinYieldRate ?? 60;
        const oilEffectiveYield = runtime?.veinEffectiveYield ?? oilInitialYield;
        const oilRatio =
          oilInitialYield > 0
            ? Math.max(0, Math.min(1, oilEffectiveYield / oilInitialYield))
            : 1;

        return (
          <div className="space-y-2">
            {isSolid ? (
              <div className="space-y-1.5 rounded-[3px] border border-subtle bg-panel p-2 tabular-nums">
                <div className="flex items-center justify-between gap-1 text-[11px] font-semibold">
                  <span className="inline-flex items-center gap-1 text-fg-primary">
                    <span>固体矿脉储量遥测</span>
                    <HelpHint
                      title="储量与矿物利用"
                      content={`「矿物利用」每级减耗 6%（当前按 ${consumptionPct}% 扣减储量），储量归零后接入矿机将停机。`}
                    />
                  </span>
                  <StateTag
                    tone={
                      veinRemaining <= 0
                        ? 'red'
                        : reserveRatio < 0.15
                          ? 'orange'
                          : 'teal'
                    }
                    bordered
                  >
                    {veinRemaining <= 0
                      ? 'DEPLETED'
                      : `${Math.round(reserveRatio * 100)}%`}
                  </StateTag>
                </div>
                <KvRow
                  label="剩余 / 初始储量"
                  value={`${Math.floor(veinRemaining).toLocaleString()} / ${Math.floor(veinInitial).toLocaleString()}`}
                  tone={
                    veinRemaining <= 0
                      ? 'red'
                      : reserveRatio < 0.15
                        ? 'orange'
                        : 'teal'
                  }
                />
                <SegmentedBar
                  value={reserveRatio}
                  tone={
                    veinRemaining <= 0
                      ? 'red'
                      : reserveRatio < 0.15
                        ? 'orange'
                        : 'teal'
                  }
                />
                <KvRow
                  label={`矿物利用单矿损耗 (Lv.${veinUtilLevel})`}
                  value={`${consumptionPct}%`}
                  tone={veinUtilLevel > 0 ? 'purple' : 'blue'}
                />
              </div>
            ) : null}

            {isOil ? (
              <div className="space-y-1.5 rounded-[3px] border border-amber/40 bg-panel p-2 tabular-nums">
                <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-amber">
                  <span className="inline-flex items-center gap-1">
                    <span>原油渗出点半衰遥测</span>
                    <HelpHint
                      title="原油半衰衰减"
                      content="每累计开采 80,000 单位原油产量减半，衰减至保底 6.0 /m 后永不断流。"
                    />
                  </span>
                  <StateTag tone={oilEffectiveYield <= 6.05 ? 'orange' : 'teal'}>
                    {oilEffectiveYield.toFixed(1)} /m
                  </StateTag>
                </div>
                <KvRow
                  label="当前有效涌出速率"
                  value={`${oilEffectiveYield.toFixed(1)} /m (初始 ${oilInitialYield.toFixed(0)} /m)`}
                  tone="orange"
                />
                <SegmentedBar
                  value={oilRatio}
                  tone={oilEffectiveYield <= 6.05 ? 'orange' : 'teal'}
                />
                <KvRow
                  label="半衰保底速率"
                  value="6.0 /m (永不枯竭)"
                  tone="blue"
                />
              </div>
            ) : null}

            {isSolid ? (
              <AppButton
                size="sm"
                variant="primary"
                disabled={isVisitor || veinRemaining <= 0}
                onClick={() => handleMineSolidVein(data.veinResource!)}
                className="w-full"
              >
                <Pickaxe className="h-3.5 w-3.5" />
                <span>
                  {veinRemaining <= 0
                    ? '矿脉已枯竭'
                    : `手动采集 ${resItem.name} +5`}
                </span>
              </AppButton>
            ) : null}
          </div>
        );
      })() : null}

      {/* Magma Fissure Natural Geothermal Source Telemetry */}
      {data.buildingId === 'magma_fissure' ? (() => {
        const strength = data.geothermalStrength ?? 1.0;
        const strengthPct = Math.round(strength * 100);
        const geoPowerMw = (4.8 * strength).toFixed(2);
        return (
          <div className="space-y-1.5 rounded-[3px] border border-amber/50 bg-panel p-2 tabular-nums">
            <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-amber">
              <span className="inline-flex items-center gap-1">
                <Flame className="h-3.5 w-3.5" />
                <span>天然地热岩浆裂缝</span>
                <HelpHint
                  title="地热发电接入"
                  content="不可拆除天然地热源；使用 [GEO] 地热发电站左口免带直连即可免燃料持续并网供电。"
                />
              </span>
              <StateTag tone="orange">{strengthPct}% 热流</StateTag>
            </div>
            <KvRow
              label="地热热流强度"
              value={`${strengthPct}% (${strength.toFixed(2)}×)`}
              tone="orange"
            />
            <KvRow
              label="单座地热电站发电潜力"
              value={`+${geoPowerMw} MW`}
              tone="teal"
            />
            <SegmentedBar
              value={Math.min(1, strength / 1.5)}
              tone="orange"
            />
          </div>
        );
      })() : null}

      {/* Traffic Monitor Configuration & Live Alarm */}
      {data.buildingId === 'traffic_monitor' ? (() => {
        const targetRate = Math.max(0, Math.round(data.monitorTargetRate ?? 60));
        const condition: MonitorCondition = data.monitorCondition ?? 'below';
        const isAlarm = Boolean(runtime?.monitorAlarm);
        const liveRate = runtime?.throughputPerMin ?? 0;

        return (
          <div
            className={cn(
              'space-y-2 rounded-[3px] border bg-panel p-2 tabular-nums',
              isAlarm ? 'border-danger/70' : 'border-teal/50',
            )}
          >
            <div className="flex items-center justify-between gap-1 text-[11px] font-semibold">
              <span className="inline-flex items-center gap-1 text-fg-primary">
                <Activity
                  className={cn(
                    'h-3.5 w-3.5',
                    isAlarm ? 'text-danger' : 'text-teal',
                  )}
                />
                <span>流速监测与告警</span>
              </span>
              <StateTag tone={isAlarm ? 'red' : 'teal'} bordered>
                {isAlarm ? 'ALARM' : 'NORMAL'}
              </StateTag>
            </div>

            <KvRow
              label="实时在线流速"
              value={`${liveRate.toFixed(1)} /m`}
              tone={isAlarm ? 'red' : 'teal'}
            />

            <div className="space-y-1 border-t border-subtle pt-1.5">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-fg-secondary">目标流速阈值</span>
                <NumberStepper
                  value={targetRate}
                  min={0}
                  max={7200}
                  step={60}
                  prefix=""
                  suffix="/m"
                  disabled={isVisitor}
                  onChange={(next) =>
                    tryUpdateNodeConfig(nodeId, {
                      monitorTargetRate: Math.max(0, Math.min(7200, Math.round(next))),
                    })
                  }
                />
              </div>
              <div className="grid grid-cols-4 gap-1">
                {MONITOR_RATE_PRESETS.map((rate) => (
                  <AppButton
                    key={rate}
                    size="xs"
                    active={targetRate === rate}
                    disabled={isVisitor}
                    onClick={() =>
                      tryUpdateNodeConfig(nodeId, { monitorTargetRate: rate })
                    }
                    className="px-1 text-[10px] tabular-nums"
                  >
                    {rate}
                  </AppButton>
                ))}
              </div>
            </div>

            <div className="space-y-1 border-t border-subtle pt-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[10.5px] text-fg-muted">告警触发条件</span>
                <HelpHint
                  title="流速监测器"
                  content="0 kW 零功耗透传集装层数与增产喷涂；触发告警时同步推送至顶栏与星图巡检告警徽章。"
                />
              </div>
              <div className="grid grid-cols-3 gap-1">
                {MONITOR_CONDITION_OPTIONS.map((opt) => (
                  <AppButton
                    key={opt.value}
                    size="xs"
                    active={condition === opt.value}
                    disabled={isVisitor}
                    title={opt.label}
                    onClick={() =>
                      tryUpdateNodeConfig(nodeId, { monitorCondition: opt.value })
                    }
                    className="px-1 text-[10px]"
                  >
                    {opt.short}
                  </AppButton>
                ))}
              </div>
            </div>
          </div>
        );
      })() : null}

      {/* Miner Mk.II Overclock & Direct Drone Supply Controls */}
      {data.buildingId === 'miner_mk2' ? (() => {
        const ratio = Math.max(
          1,
          Math.min(3, Number(data.minerOverclockRatio ?? 1) || 1),
        );
        const ratePct = Math.round(ratio * 100);
        const powerMultiplier = ratio * ratio;
        const powerPct = Math.round(powerMultiplier * 100);
        const ratedPowerKw = -1200 * powerMultiplier;
        const directSupply = data.minerDirectSupply !== false;
        const localPoolEntries = Object.entries(runtime?.logisticsStorage ?? {}).filter(
          ([, amt]) => typeof amt === 'number' && amt > 0.1,
        ) as Array<[ItemId, number]>;

        return (
          <div className="space-y-2 rounded-[3px] border border-sky/45 bg-panel p-2 tabular-nums">
            <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-sky">
              <span className="inline-flex items-center gap-1">
                <Gauge className="h-3.5 w-3.5" />
                <span>大型采矿机超频与直供</span>
              </span>
              <StateTag tone={ratio > 2 ? 'orange' : ratio > 1 ? 'blue' : 'teal'}>
                {ratePct}%
              </StateTag>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-fg-secondary">采集超频倍率</span>
                <NumberStepper
                  value={ratePct}
                  min={100}
                  max={300}
                  step={25}
                  prefix=""
                  suffix="%"
                  disabled={isVisitor}
                  onChange={(next) =>
                    tryUpdateNodeConfig(nodeId, {
                      minerOverclockRatio: Math.max(
                        1,
                        Math.min(3, Math.round(next) / 100),
                      ),
                    })
                  }
                />
              </div>
              <div className="grid grid-cols-5 gap-1">
                {MINER_OVERCLOCK_PRESETS.map((preset) => {
                  const pPct = Math.round(preset * 100);
                  return (
                    <AppButton
                      key={preset}
                      size="xs"
                      active={Math.abs(ratio - preset) < 0.01}
                      disabled={isVisitor}
                      onClick={() =>
                        tryUpdateNodeConfig(nodeId, {
                          minerOverclockRatio: preset,
                        })
                      }
                      className="px-0.5 text-[10px] tabular-nums"
                    >
                      {pPct}%
                    </AppButton>
                  );
                })}
              </div>
              <KvRow
                label="超频速率 · 平方功耗"
                value={`${ratePct}% 速率 · ${powerPct}% 功耗 (${formatPower(ratedPowerKw)})`}
                tone={ratio > 2 ? 'orange' : 'blue'}
              />
            </div>

            <div className="space-y-1.5 border-t border-subtle pt-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-fg-primary">
                    同星系物流塔无人机直取
                  </div>
                  <div className="text-[9.5px] text-fg-muted">
                    内置 500 上限本地原矿供应池，PLS/ILS 可直接派机取矿
                  </div>
                </div>
                <AppSwitch
                  checked={directSupply}
                  disabled={isVisitor}
                  onCheckedChange={(checked) =>
                    tryUpdateNodeConfig(nodeId, { minerDirectSupply: checked })
                  }
                  label={directSupply ? 'ON' : 'OFF'}
                />
              </div>
              {directSupply && localPoolEntries.length > 0 ? (
                <div className="space-y-0.5">
                  {localPoolEntries.map(([itemId, amt]) => (
                    <KvRow
                      key={itemId}
                      label={`直供池 · ${ITEMS_BY_ID[itemId]?.name ?? itemId}`}
                      value={`${Math.floor(amt)} / 500`}
                      tone="teal"
                    />
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        );
      })() : null}

      {/* Matrix Lab Mode Switch (matrix_lab & matrix_lab_mk2) */}
      {isMatrixLab ? (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[10.5px]">
            <span className="text-fg-muted">研究站运行模式</span>
            <StateTag
              tone={data.buildingId === 'matrix_lab_mk2' ? 'purple' : 'blue'}
            >
              {buildingDef.speedMultiplier.toFixed(2)}× 速率
            </StateTag>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <AppButton
              size="xs"
              active={(data.labMode ?? 'craft') === 'craft'}
              disabled={isVisitor}
              onClick={() => tryUpdateNodeConfig(nodeId, { labMode: 'craft' })}
            >
              矩阵合成
            </AppButton>
            <AppButton
              size="xs"
              active={data.labMode === 'research'}
              disabled={isVisitor}
              onClick={() => tryUpdateNodeConfig(nodeId, { labMode: 'research' })}
            >
              科研上传
            </AppButton>
          </div>
        </div>
      ) : null}

      {/* Recipe Selector */}
      {buildingRecipes.length > 0 &&
      !(isMatrixLab && data.labMode === 'research') ? (
        <div className="space-y-1.5">
          <span className="text-[12px] text-fg-muted">生产配方</span>
          <RecipePickerPopover
            recipes={buildingRecipes}
            activeRecipeId={data.recipeId ?? buildingRecipes[0]?.id}
            unlockedRecipeIds={unlockedRecipes}
            speedMultiplier={buildingDef.speedMultiplier}
            disabled={isVisitor}
            variant="inspector"
            onSelect={(recipe) => {
              if (tryUpdateNodeConfig(nodeId, { recipeId: recipe.id })) {
                toast.info('已切换配方', {
                  description: `${data.label} → ${recipe.name}`,
                });
              }
            }}
          />
          {data.recipeId && RECIPES_BY_ID[data.recipeId] ? (
            <div className="flex flex-wrap items-center gap-1 rounded-[2px] border border-subtle bg-panel px-2 py-1 text-[10.5px] text-fg-secondary tabular-nums">
              {RECIPES_BY_ID[data.recipeId].inputs.map((s, idx) => {
                const inp = ITEMS_BY_ID[s.itemId];
                return (
                  <span key={s.itemId} className="inline-flex items-center gap-0.5">
                    {idx > 0 ? <span className="text-fg-muted">+</span> : null}
                    <GameIcon
                      kind="item"
                      id={inp.id}
                      size={14}
                      alt={inp.name}
                      fallbackCode={inp.shortCode}
                      fallbackTone={inp.tone}
                    />
                    <span>{inp.name}</span>
                    <span className="font-semibold text-sky">×{s.amount}</span>
                  </span>
                );
              })}
              <span className="mx-0.5 font-bold text-teal">→</span>
              {RECIPES_BY_ID[data.recipeId].outputs.map((s, idx) => {
                const out = ITEMS_BY_ID[s.itemId];
                return (
                  <span key={s.itemId} className="inline-flex items-center gap-0.5">
                    {idx > 0 ? <span className="text-fg-muted">+</span> : null}
                    <GameIcon
                      kind="item"
                      id={out.id}
                      size={14}
                      alt={out.name}
                      fallbackCode={out.shortCode}
                      fallbackTone={out.tone}
                    />
                    <span>{out.name}</span>
                    <span className="font-semibold text-teal">×{s.amount}</span>
                  </span>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Proliferator Mode Controls (all processors except fractionator + matrix labs) */}
      {(buildingDef.stackKind === 'processor' &&
        data.buildingId !== 'fractionator') ||
      isMatrixLab ? (() => {
        const isLabResearch = isMatrixLab && data.labMode === 'research';
        const activeRecipe =
          !isLabResearch && data.recipeId ? RECIPES_BY_ID[data.recipeId] : undefined;
        const isSpeedupOnly = Boolean(activeRecipe?.speedupOnly);
        const currentMode: ProliferatorMode = isSpeedupOnly
          ? 'speedup'
          : (data.proliferatorMode ?? 'extra');
        const sprayLevel = runtime?.sprayLevel ?? 0;
        const activeSpec =
          sprayLevel === 1 || sprayLevel === 2 || sprayLevel === 3
            ? PROLIFERATOR_SPECS[sprayLevel]
            : null;
        return (
          <div className="space-y-1.5 rounded-[3px] border border-subtle bg-panel p-2">
            <div className="flex items-center justify-between gap-1 text-[10.5px]">
              <span className="font-semibold tracking-wider text-fg-muted">
                PROLIFERATOR // 增产剂模式
              </span>
              {activeSpec ? (
                <StateTag tone="blue">
                  Mk.{PROLIFERATOR_ROMAN[activeSpec.tier]} · 功耗{' '}
                  {activeSpec.powerMultiplier.toFixed(1)}×
                </StateTag>
              ) : (
                <StateTag tone="muted">未喷涂</StateTag>
              )}
            </div>

            {isSpeedupOnly ? (
              <div className="flex items-center justify-between gap-1 rounded-[2px] border border-amber/40 bg-amber-soft px-2 py-1.5 text-[10.5px]">
                <span className="inline-flex items-center gap-1 font-semibold text-amber">
                  <span>仅限生产加速</span>
                  <HelpHint
                    title="增产加速限制"
                    content="该配方（如反物质裂解、绿糖制翘曲器等）不可触发额外产出，仅生效生产加速 (+25%~100%)。"
                  />
                </span>
                <StateTag tone="orange">+25%~100%</StateTag>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-1.5">
                <AppButton
                  size="xs"
                  active={currentMode === 'extra'}
                  disabled={isVisitor}
                  onClick={() => setNodeProliferatorMode(nodeId, 'extra')}
                  className="h-auto flex-col gap-0 py-1 text-[10.5px] tabular-nums"
                >
                  <span className="font-bold">额外产出</span>
                  <span className="text-[9.5px] text-fg-muted">+12.5%~25%</span>
                </AppButton>
                <AppButton
                  size="xs"
                  active={currentMode === 'speedup'}
                  disabled={isVisitor}
                  onClick={() => setNodeProliferatorMode(nodeId, 'speedup')}
                  className="h-auto flex-col gap-0 py-1 text-[10.5px] tabular-nums"
                >
                  <span className="font-bold">生产加速</span>
                  <span className="text-[9.5px] text-fg-muted">+25%~100%</span>
                </AppButton>
              </div>
            )}

            <KvRow
              label="当前输入喷涂档位"
              value={
                activeSpec
                  ? currentMode === 'extra'
                    ? `Mk.${PROLIFERATOR_ROMAN[activeSpec.tier]} · 额外 +${(activeSpec.extraBonus * 100).toFixed(1).replace(/\.0$/, '')}%`
                    : `Mk.${PROLIFERATOR_ROMAN[activeSpec.tier]} · 加速 +${Math.round(activeSpec.speedBonus * 100)}%`
                  : '0 档（接入喷涂货物后生效）'
              }
              tone={activeSpec ? 'blue' : 'muted'}
            />
            <KvRow
              label="增产功耗倍率"
              value={
                activeSpec
                  ? `${activeSpec.powerMultiplier.toFixed(2)}× (+${Math.round((activeSpec.powerMultiplier - 1) * 100)}%)`
                  : '1.00×（Mk.I~III 为 1.3~2.5×）'
              }
              tone={activeSpec ? 'orange' : 'muted'}
            />
          </div>
        );
      })() : null}

      {/* Spray Coater Dedicated Inspector */}
      {data.buildingId === 'spray_coater' ? (() => {
        const tier = runtime?.proliferatorTier ?? 0;
        const charges = runtime?.proliferatorCharges ?? 0;
        const spec =
          tier === 1 || tier === 2 || tier === 3 ? PROLIFERATOR_SPECS[tier] : null;
        const reagentBufs =
          runtime?.inputBuffers.filter(
            (b) => b.handleId === 'in-1' || b.handleId === 'in-2',
          ) ?? [];
        const reagentBuf = reagentBufs.find((b) => b.amount > 0) ?? reagentBufs[0];
        return (
          <div className="space-y-1.5 rounded-[3px] border border-amber/40 bg-panel p-2">
            <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-amber">
              <span className="inline-flex items-center gap-1">
                <Sparkles className="h-3.5 w-3.5" />
                <span>增产喷涂机状态</span>
                <HelpHint
                  title="自喷涂与防堵机制"
                  content="增产剂从两侧任一端口送入。已喷涂的增产剂可获最多 +25% 额外喷涂次数（如 Mk.III 60→75 次）。缺药或停电时主路货物原样直通，绝不卡带。"
                />
              </span>
              <StateTag tone={spec ? 'orange' : 'muted'}>
                {spec ? `Mk.${PROLIFERATOR_ROMAN[spec.tier]}` : '待装药'}
              </StateTag>
            </div>
            <KvRow
              label="当前药剂余量"
              value={`${charges.toFixed(1)} 次`}
              tone={charges > 0 ? 'teal' : 'orange'}
            />
            <KvRow
              label="药剂进料槽"
              value={
                reagentBuf?.itemId
                  ? `${ITEMS_BY_ID[reagentBuf.itemId].name} ${reagentBuf.amount}/${reagentBuf.capacity}`
                  : `0/${reagentBuf?.capacity ?? 20}`
              }
              tone={reagentBuf && reagentBuf.amount > 0 ? 'blue' : 'muted'}
            />
            {spec ? (
              <KvRow
                label="单瓶基准 / 功耗"
                value={`${spec.baseCharges} 次 · 功耗 ${spec.powerMultiplier.toFixed(1)}×`}
                tone="blue"
              />
            ) : null}
          </div>
        );
      })() : null}

      {/* Automatic Piler Dedicated Inspector */}
      {data.buildingId === 'automatic_piler' ? (
        <div className="space-y-1.5 rounded-[3px] border border-sky/40 bg-panel p-2">
          <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-sky">
            <span className="inline-flex items-center gap-1">
              <Layers className="h-3.5 w-3.5" />
              <span>自动集装叠层状态</span>
              <HelpHint
                title="自动集装规则"
                content="支持双口汇流或单带自动叠层；研究「增产剂 Mk.III 与集装物流整合」后最高支持 4 层集装（蓝带 3600/m）。"
              />
            </span>
            <StateTag tone="blue">×{maxBeltStack} 层上限</StateTag>
          </div>
          <KvRow
            label="当前解锁集装层数"
            value={`${maxBeltStack} 层（蓝带最高 ${900 * maxBeltStack}/m）`}
            tone="teal"
          />
          <KvRow
            label="实时输出叠层"
            value={`×${runtime?.piledLayers ?? maxBeltStack} 层`}
            tone="blue"
          />
        </div>
      ) : null}

      {/* Stack / Parallel Count Stepper */}
      {buildingDef.stackKind !== 'none' ? (
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[11px] text-fg-secondary">
              {buildingDef.stackKind === 'vertical'
                ? '垂直堆叠层数'
                : buildingDef.stackKind === 'generator'
                  ? '发电 / 发射阵列台数'
                  : '紧凑阵列台数'}
            </div>
            <div className="text-[9.5px] text-fg-muted tabular-nums">
              上限 ×{maxStack}
              {isSlotStorage && storageCapMetrics
                ? ` · ${storageSlotLimit} 格 (${storageCapPrefix}${storageCapMetrics.maxItemCapacity.toLocaleString()})`
                : buildingDef.powerKw < 0
                  ? ' · 停工 5% 待机'
                  : ''}
            </div>
          </div>
          <NumberStepper
            value={data.stackCount}
            min={1}
            max={maxStack}
            disabled={isVisitor}
            onChange={(next) => {
              tryChangeNodeStackCount(nodeId, next);
            }}
          />
        </div>
      ) : null}

      {/* Splitter Controls */}
      {data.buildingId === 'splitter' ? (
        <div className="space-y-2">
          <div className="space-y-1">
            <span className="text-[10.5px] text-fg-muted">输入口优先级</span>
            <AppSelect
              value={data.splitterInputPriority ?? 'balanced'}
              options={SPLITTER_INPUT_PRIORITY_OPTIONS}
              disabled={isVisitor}
              onValueChange={(val) =>
                setSplitterInputPriority(nodeId, val as SplitterInputPriority)
              }
              ariaLabel="分流器输入口优先级"
            />
          </div>
          <div className="space-y-1">
            <span className="text-[10.5px] text-fg-muted">输出优先策略</span>
            <AppSelect
              value={data.splitterMode ?? 'even'}
              options={SPLITTER_MODE_OPTIONS}
              disabled={isVisitor}
              onValueChange={(val) =>
                tryUpdateNodeConfig(nodeId, { splitterMode: val as SplitterMode })
              }
              ariaLabel="分流器优先策略"
            />
          </div>
          <div className="space-y-1">
            <span className="text-[10.5px] text-fg-muted">上口专属物品过滤</span>
            <AppSelect
              value={data.splitterFilterItem ?? '__none__'}
              options={filterItemOptions}
              disabled={isVisitor}
              onValueChange={(val) =>
                tryUpdateNodeConfig(nodeId, {
                  splitterFilterItem: val === '__none__' ? null : (val as ItemId),
                })
              }
              ariaLabel="上口物品过滤"
            />
          </div>
        </div>
      ) : null}

      {/* Storage Controls: Transfer + Output Filter + DSP Slot Lock Limit */}
      {data.buildingId === 'storage_mk1' ? (
        <div className="space-y-2 border-t border-subtle pt-2">
          <div className="grid grid-cols-2 gap-1.5">
            <AppButton
              size="sm"
              onClick={() => setContentsOpen(true)}
              className="w-full"
            >
              <LayoutGrid className="h-3.5 w-3.5 text-sky" />
              <span>查看仓内内容</span>
            </AppButton>
            <AppButton
              size="sm"
              variant="primary"
              disabled={isVisitor}
              onClick={() => {
                setTransferInitialTab('withdraw');
                setTransferOpen(true);
              }}
              className="w-full"
            >
              <ArrowUpFromLine className="h-3.5 w-3.5" />
              <span>存取背包</span>
            </AppButton>
          </div>

          <div className="space-y-1.5 rounded-[3px] border border-subtle bg-panel px-2 py-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="inline-flex items-center gap-1 text-[11px] font-semibold text-fg-primary">
                  <span>仓储配送至背包</span>
                  <HelpHint
                    title="配送至背包"
                    content="装填配送运输机（30/m·架，30~90 kW）后，按背包内设置的物品配额自动补给。"
                  />
                </div>
              </div>
              <AppSwitch
                checked={data.storageSyncMaterials === true}
                disabled={isVisitor}
                onCheckedChange={(checked) =>
                  tryUpdateNodeConfig(nodeId, { storageSyncMaterials: checked })
                }
                label={data.storageSyncMaterials ? 'SYNC' : 'OFF'}
              />
            </div>

            <div className="flex items-center justify-between gap-1.5 border-t border-subtle pt-1.5 text-[11px] tabular-nums">
              <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-fg-primary">
                <GameIcon
                  kind="item"
                  id="logistics_bot"
                  size={16}
                  alt="配送运输机"
                  fallbackCode="BOT"
                  fallbackTone="teal"
                />
                <span className="truncate">配送机</span>
                <span
                  className={cn(
                    'font-bold',
                    currentBots > 0 ? 'text-teal' : 'text-fg-muted',
                  )}
                >
                  {currentBots}/10
                </span>
              </span>
              <span className="shrink-0 text-[10px] text-fg-muted">
                包内 {backpackBots}
              </span>
            </div>

            <div className="grid grid-cols-4 gap-1">
              <AppButton
                size="xs"
                disabled={isVisitor || currentBots <= 0}
                onClick={() => trySetStorageBotCount(nodeId, 0)}
              >
                全撤
              </AppButton>
              <AppButton
                size="xs"
                disabled={isVisitor || currentBots <= 0}
                onClick={() => trySetStorageBotCount(nodeId, currentBots - 1)}
              >
                -1
              </AppButton>
              <AppButton
                size="xs"
                disabled={isVisitor || currentBots >= 10 || backpackBots <= 0}
                onClick={() => trySetStorageBotCount(nodeId, currentBots + 1)}
              >
                +1
              </AppButton>
              <AppButton
                size="xs"
                variant="primary"
                disabled={isVisitor || currentBots >= 10 || backpackBots <= 0}
                onClick={() => trySetStorageBotCount(nodeId, 10)}
              >
                满载
              </AppButton>
            </div>

            {data.storageSyncMaterials ? (
              currentBots > 0 ? (
                <div className="text-[10px] text-teal tabular-nums">
                  配送运力上限 {currentBots * 30}/m · 功耗 30~90 kW
                </div>
              ) : (
                <div className="text-[10px] font-semibold text-amber">
                  未装填配送运输机，自动补给暂停（T06 解锁制作）
                </div>
              )
            ) : null}

            <div className="flex items-center justify-between gap-2 border-t border-subtle pt-1.5">
              <div className="min-w-0">
                <div className="inline-flex items-center gap-1 text-[11px] font-semibold text-fg-primary">
                  <span>自动回收超额物品</span>
                  <HelpHint
                    title="超额自动回收"
                    content="背包内物品超出配额，且本仓已有该物品或已配置对应输出/箱间过滤时，配送机自动将其抽回入仓（不会混入无关物品）。"
                  />
                </div>
              </div>
              <AppSwitch
                checked={data.storageRecycleOverflow === true}
                disabled={isVisitor}
                onCheckedChange={(checked) =>
                  tryUpdateNodeConfig(nodeId, { storageRecycleOverflow: checked })
                }
                label={data.storageRecycleOverflow ? 'REC' : 'OFF'}
              />
            </div>

            <div className="space-y-1.5 border-t border-subtle pt-1.5">
              <div className="flex items-center justify-between text-[10.5px]">
                <span className="inline-flex items-center gap-1 font-semibold text-fg-primary">
                  <span>同星箱间配送</span>
                  <HelpHint
                    title="箱间配送"
                    content="同星球内供方/需方储物仓任一端装填配送运输机（30/m·架），即可自动点对点飞运指定物料。"
                  />
                </span>
                <StateTag
                  tone={
                    data.boxLogisticsMode === 'supply'
                      ? 'teal'
                      : data.boxLogisticsMode === 'demand'
                        ? 'blue'
                        : 'muted'
                  }
                >
                  {data.boxLogisticsMode === 'supply'
                    ? 'SUPPLY'
                    : data.boxLogisticsMode === 'demand'
                      ? 'DEMAND'
                      : 'OFF'}
                </StateTag>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {BOX_LOGISTICS_MODE_OPTIONS.map((opt) => (
                  <AppButton
                    key={opt.mode}
                    size="xs"
                    active={(data.boxLogisticsMode ?? 'none') === opt.mode}
                    disabled={isVisitor}
                    onClick={() =>
                      tryUpdateNodeConfig(nodeId, { boxLogisticsMode: opt.mode })
                    }
                    className="px-1 text-[10px]"
                  >
                    {opt.label}
                  </AppButton>
                ))}
              </div>
              {(data.boxLogisticsMode ?? 'none') !== 'none' ? (
                <div className="space-y-1">
                  <AppSelect
                    value={data.boxLogisticsItem ?? '__none__'}
                    options={storageFilterOptions}
                    disabled={isVisitor}
                    onValueChange={(val) =>
                      tryUpdateNodeConfig(nodeId, {
                        boxLogisticsItem: val === '__none__' ? null : (val as ItemId),
                      })
                    }
                    ariaLabel="箱间配送指定物品"
                    className="h-7 text-[11px]"
                  />
                </div>
              ) : null}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-fg-muted">
              三出口独立物品过滤 (out-0 ~ out-2)
            </div>
            {(['out-0', 'out-1', 'out-2'] as const).map((handleId, idx) => {
              const selectedItem = getStoragePortOutFilter(data, handleId);
              return (
                <div key={handleId} className="space-y-1">
                  <div className="flex items-center justify-between text-[10.5px]">
                    <span className="text-fg-secondary">
                      出仓口 #{idx + 1} [{handleId}]
                    </span>
                    {selectedItem ? (
                      <StateTag tone="teal">
                        锁: {ITEMS_BY_ID[selectedItem]?.name ?? selectedItem}
                      </StateTag>
                    ) : (
                      <span className="text-[10px] text-fg-muted">自动匹配</span>
                    )}
                  </div>
                  <AppSelect
                    value={selectedItem ?? '__none__'}
                    options={storageFilterOptions}
                    disabled={isVisitor}
                    onValueChange={(val) =>
                      handlePortOutFilterChange(handleId, val)
                    }
                    ariaLabel={`储物仓 ${handleId} 出仓过滤`}
                    className="h-7 text-[11.5px]"
                  />
                </div>
              );
            })}
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11.5px] tabular-nums">
              <span className="text-fg-muted">自动入库上限（锁格）</span>
              <span className="font-semibold text-sky">
                {storageAutoLimitSlots} / {storageSlotLimit} 格
                {storageCapMetrics ? (
                  <span className="ml-1 text-[10px] text-fg-muted">
                    (
                    {storageAutoLimitSlots < storageSlotLimit
                      ? `限 ${storageCapPrefix}${storageCapMetrics.autoLimitItemCapacity.toLocaleString()}`
                      : `共 ${storageCapPrefix}${storageCapMetrics.maxItemCapacity.toLocaleString()}`}
                    )
                  </span>
                ) : null}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1">
              {STORAGE_LIMIT_PRESETS.map((preset) => (
                <AppButton
                  key={preset.ratio}
                  size="xs"
                  active={(data.storageLimitRatio ?? 1) === preset.ratio}
                  disabled={isVisitor}
                  onClick={() =>
                    tryUpdateNodeConfig(nodeId, { storageLimitRatio: preset.ratio })
                  }
                >
                  {preset.label}
                </AppButton>
              ))}
            </div>
          </div>

          {contentsOpen ? (
            <StorageContentsDialog
              open={contentsOpen}
              onOpenChange={setContentsOpen}
              nodeId={nodeId}
              nodeLabel={data.label}
              onOpenTransfer={(tab) => {
                setTransferInitialTab(tab ?? 'withdraw');
                setTransferOpen(true);
              }}
            />
          ) : null}

          {transferOpen ? (
            <StorageTransferDialog
              open={transferOpen}
              onOpenChange={setTransferOpen}
              nodeId={nodeId}
              nodeLabel={data.label}
              initialTab={transferInitialTab}
            />
          ) : null}
        </div>
      ) : null}

      {data.buildingId === 'storage_mini' ? (
        <>
          <StorageMiniControls
            nodeId={nodeId}
            data={data}
            onOpenContents={() => setContentsOpen(true)}
            onOpenTransfer={() => {
              setTransferInitialTab('deposit');
              setTransferOpen(true);
            }}
          />
          {contentsOpen ? (
            <StorageContentsDialog
              open={contentsOpen}
              onOpenChange={setContentsOpen}
              nodeId={nodeId}
              nodeLabel={data.label}
              onOpenTransfer={(tab) => {
                setTransferInitialTab(tab ?? 'withdraw');
                setTransferOpen(true);
              }}
            />
          ) : null}
          {transferOpen ? (
            <StorageTransferDialog
              open={transferOpen}
              onOpenChange={setTransferOpen}
              nodeId={nodeId}
              nodeLabel={data.label}
              initialTab={transferInitialTab}
            />
          ) : null}
        </>
      ) : null}

      {/* Storage Mk.II Controls: Transfer + Dual Output Filters + Sync Materials + Slot Lock */}
      {data.buildingId === 'storage_mk2' ? (
        <div className="space-y-2 border-t border-subtle pt-2">
          <div className="grid grid-cols-2 gap-1.5">
            <AppButton
              size="sm"
              onClick={() => setContentsOpen(true)}
              className="w-full"
            >
              <LayoutGrid className="h-3.5 w-3.5 text-sky" />
              <span>查看仓内内容</span>
            </AppButton>
            <AppButton
              size="sm"
              variant="primary"
              disabled={isVisitor}
              onClick={() => {
                setTransferInitialTab('withdraw');
                setTransferOpen(true);
              }}
              className="w-full"
            >
              <ArrowUpFromLine className="h-3.5 w-3.5" />
              <span>存取背包</span>
            </AppButton>
          </div>

          <div className="space-y-1.5 rounded-[3px] border border-subtle bg-panel px-2 py-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="inline-flex items-center gap-1 text-[11px] font-semibold text-fg-primary">
                  <span>仓储配送至背包</span>
                  <HelpHint
                    title="配送至背包"
                    content="装填配送运输机（30/m·架，30~90 kW）后，按背包内设置的物品配额自动补给。"
                  />
                </div>
              </div>
              <AppSwitch
                checked={data.storageSyncMaterials === true}
                disabled={isVisitor}
                onCheckedChange={(checked) =>
                  tryUpdateNodeConfig(nodeId, { storageSyncMaterials: checked })
                }
                label={data.storageSyncMaterials ? 'SYNC' : 'OFF'}
              />
            </div>

            <div className="flex items-center justify-between gap-1.5 border-t border-subtle pt-1.5 text-[11px] tabular-nums">
              <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-fg-primary">
                <GameIcon
                  kind="item"
                  id="logistics_bot"
                  size={16}
                  alt="配送运输机"
                  fallbackCode="BOT"
                  fallbackTone="teal"
                />
                <span className="truncate">配送机</span>
                <span
                  className={cn(
                    'font-bold',
                    currentBots > 0 ? 'text-teal' : 'text-fg-muted',
                  )}
                >
                  {currentBots}/10
                </span>
              </span>
              <span className="shrink-0 text-[10px] text-fg-muted">
                包内 {backpackBots}
              </span>
            </div>

            <div className="grid grid-cols-4 gap-1">
              <AppButton
                size="xs"
                disabled={isVisitor || currentBots <= 0}
                onClick={() => trySetStorageBotCount(nodeId, 0)}
              >
                全撤
              </AppButton>
              <AppButton
                size="xs"
                disabled={isVisitor || currentBots <= 0}
                onClick={() => trySetStorageBotCount(nodeId, currentBots - 1)}
              >
                -1
              </AppButton>
              <AppButton
                size="xs"
                disabled={isVisitor || currentBots >= 10 || backpackBots <= 0}
                onClick={() => trySetStorageBotCount(nodeId, currentBots + 1)}
              >
                +1
              </AppButton>
              <AppButton
                size="xs"
                variant="primary"
                disabled={isVisitor || currentBots >= 10 || backpackBots <= 0}
                onClick={() => trySetStorageBotCount(nodeId, 10)}
              >
                满载
              </AppButton>
            </div>

            {data.storageSyncMaterials ? (
              currentBots > 0 ? (
                <div className="text-[10px] text-teal tabular-nums">
                  配送运力上限 {currentBots * 30}/m · 功耗 30~90 kW
                </div>
              ) : (
                <div className="text-[10px] font-semibold text-amber">
                  未装填配送运输机，自动补给暂停（T06 解锁制作）
                </div>
              )
            ) : null}

            <div className="flex items-center justify-between gap-2 border-t border-subtle pt-1.5">
              <div className="min-w-0">
                <div className="inline-flex items-center gap-1 text-[11px] font-semibold text-fg-primary">
                  <span>自动回收超额物品</span>
                  <HelpHint
                    title="超额自动回收"
                    content="背包内物品超出配额，且本仓已有该物品或已配置对应输出/箱间过滤时，配送机自动将其抽回入仓（不会混入无关物品）。"
                  />
                </div>
              </div>
              <AppSwitch
                checked={data.storageRecycleOverflow === true}
                disabled={isVisitor}
                onCheckedChange={(checked) =>
                  tryUpdateNodeConfig(nodeId, { storageRecycleOverflow: checked })
                }
                label={data.storageRecycleOverflow ? 'REC' : 'OFF'}
              />
            </div>

            <div className="space-y-1.5 border-t border-subtle pt-1.5">
              <div className="flex items-center justify-between text-[10.5px]">
                <span className="inline-flex items-center gap-1 font-semibold text-fg-primary">
                  <span>同星箱间配送</span>
                  <HelpHint
                    title="箱间配送"
                    content="同星球内供方/需方储物仓任一端装填配送运输机（30/m·架），即可自动点对点飞运指定物料。"
                  />
                </span>
                <StateTag
                  tone={
                    data.boxLogisticsMode === 'supply'
                      ? 'teal'
                      : data.boxLogisticsMode === 'demand'
                        ? 'blue'
                        : 'muted'
                  }
                >
                  {data.boxLogisticsMode === 'supply'
                    ? 'SUPPLY'
                    : data.boxLogisticsMode === 'demand'
                      ? 'DEMAND'
                      : 'OFF'}
                </StateTag>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {BOX_LOGISTICS_MODE_OPTIONS.map((opt) => (
                  <AppButton
                    key={opt.mode}
                    size="xs"
                    active={(data.boxLogisticsMode ?? 'none') === opt.mode}
                    disabled={isVisitor}
                    onClick={() =>
                      tryUpdateNodeConfig(nodeId, { boxLogisticsMode: opt.mode })
                    }
                    className="px-1 text-[10px]"
                  >
                    {opt.label}
                  </AppButton>
                ))}
              </div>
              {(data.boxLogisticsMode ?? 'none') !== 'none' ? (
                <div className="space-y-1">
                  <AppSelect
                    value={data.boxLogisticsItem ?? '__none__'}
                    options={storageFilterOptions}
                    disabled={isVisitor}
                    onValueChange={(val) =>
                      tryUpdateNodeConfig(nodeId, {
                        boxLogisticsItem: val === '__none__' ? null : (val as ItemId),
                      })
                    }
                    ariaLabel="箱间配送指定物品"
                    className="h-7 text-[11px]"
                  />
                </div>
              ) : null}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-fg-muted">
              六出口独立物品过滤 (out-0 ~ out-5)
            </div>
            {(
              ['out-0', 'out-1', 'out-2', 'out-3', 'out-4', 'out-5'] as const
            ).map((handleId, idx) => {
              const selectedItem = data.portOutFilters?.[handleId] ?? null;
              return (
                <div key={handleId} className="space-y-1">
                  <div className="flex items-center justify-between text-[10.5px]">
                    <span className="text-fg-secondary">
                      出仓口 #{idx + 1} [{handleId}]
                    </span>
                    {selectedItem ? (
                      <StateTag tone="teal">
                        锁: {ITEMS_BY_ID[selectedItem]?.name ?? selectedItem}
                      </StateTag>
                    ) : (
                      <span className="text-[10px] text-fg-muted">自动匹配</span>
                    )}
                  </div>
                  <AppSelect
                    value={selectedItem ?? '__none__'}
                    options={storageFilterOptions}
                    disabled={isVisitor}
                    onValueChange={(val) =>
                      handlePortOutFilterChange(handleId, val)
                    }
                    ariaLabel={`大型储物仓 ${handleId} 出仓过滤`}
                    className="h-7 text-[11.5px]"
                  />
                </div>
              );
            })}
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11.5px] tabular-nums">
              <span className="text-fg-muted">自动入库上限（锁格）</span>
              <span className="font-semibold text-sky">
                {storageAutoLimitSlots} / {storageSlotLimit} 格
                {storageCapMetrics ? (
                  <span className="ml-1 text-[10px] text-fg-muted">
                    (
                    {storageAutoLimitSlots < storageSlotLimit
                      ? `限 ${storageCapPrefix}${storageCapMetrics.autoLimitItemCapacity.toLocaleString()}`
                      : `共 ${storageCapPrefix}${storageCapMetrics.maxItemCapacity.toLocaleString()}`}
                    )
                  </span>
                ) : null}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1">
              {STORAGE_LIMIT_PRESETS.map((preset) => (
                <AppButton
                  key={preset.ratio}
                  size="xs"
                  active={(data.storageLimitRatio ?? 1) === preset.ratio}
                  disabled={isVisitor}
                  onClick={() =>
                    tryUpdateNodeConfig(nodeId, { storageLimitRatio: preset.ratio })
                  }
                >
                  {preset.label}
                </AppButton>
              ))}
            </div>
          </div>

          {contentsOpen ? (
            <StorageContentsDialog
              open={contentsOpen}
              onOpenChange={setContentsOpen}
              nodeId={nodeId}
              nodeLabel={data.label}
              onOpenTransfer={(tab) => {
                setTransferInitialTab(tab ?? 'withdraw');
                setTransferOpen(true);
              }}
            />
          ) : null}

          {transferOpen ? (
            <StorageTransferDialog
              open={transferOpen}
              onOpenChange={setTransferOpen}
              nodeId={nodeId}
              nodeLabel={data.label}
              initialTab={transferInitialTab}
            />
          ) : null}
        </div>
      ) : null}

      {/* Fluid Tank Controls: Transfer + Independent Fluid Output Filters + Slot Limit */}
      {data.buildingId === 'fluid_tank' ? (
        <div className="space-y-2 border-t border-subtle pt-2">
          <div className="grid grid-cols-2 gap-1.5">
            <AppButton
              size="sm"
              onClick={() => setContentsOpen(true)}
              className="w-full"
            >
              <LayoutGrid className="h-3.5 w-3.5 text-sky" />
              <span>查看罐内内容</span>
            </AppButton>
            <AppButton
              size="sm"
              variant="primary"
              disabled={isVisitor}
              onClick={() => {
                setTransferInitialTab('withdraw');
                setTransferOpen(true);
              }}
              className="w-full"
            >
              <ArrowUpFromLine className="h-3.5 w-3.5" />
              <span>存取背包</span>
            </AppButton>
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-fg-muted">
              独立出液口过滤（仅流体）
            </div>
            {(['out-0', 'out-1'] as const).map((handleId, idx) => {
              const selectedFluid = data.portOutFilters?.[handleId] ?? null;
              return (
                <div key={handleId} className="space-y-1">
                  <div className="flex items-center justify-between text-[10.5px]">
                    <span className="text-fg-secondary">
                      流体出口 #{idx + 1} [{handleId}]
                    </span>
                    {selectedFluid ? (
                      <StateTag tone="blue">
                        {ITEMS_BY_ID[selectedFluid]?.name ?? selectedFluid}
                      </StateTag>
                    ) : (
                      <span className="text-[10px] text-fg-muted">自动匹配</span>
                    )}
                  </div>
                  <AppSelect
                    value={selectedFluid ?? '__none__'}
                    options={fluidFilterOptions}
                    disabled={isVisitor}
                    onValueChange={(val) =>
                      handlePortOutFilterChange(handleId, val)
                    }
                    ariaLabel={`储液罐 ${handleId} 出液过滤`}
                    className="h-7 text-[11.5px]"
                  />
                </div>
              );
            })}
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] tabular-nums">
              <span className="text-fg-muted">自动入罐上限（锁格）</span>
              <span className="font-semibold text-sky">
                {storageAutoLimitSlots} / {storageSlotLimit} 格
                {storageCapMetrics ? (
                  <span className="ml-1 text-[10px] text-fg-muted">
                    (
                    {storageAutoLimitSlots < storageSlotLimit
                      ? `限 ${storageCapMetrics.autoLimitItemCapacity.toLocaleString()}`
                      : `共 ${storageCapMetrics.maxItemCapacity.toLocaleString()}`}
                    )
                  </span>
                ) : null}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1">
              {STORAGE_LIMIT_PRESETS.map((preset) => (
                <AppButton
                  key={preset.ratio}
                  size="xs"
                  active={(data.storageLimitRatio ?? 1) === preset.ratio}
                  disabled={isVisitor}
                  onClick={() =>
                    tryUpdateNodeConfig(nodeId, { storageLimitRatio: preset.ratio })
                  }
                >
                  {preset.label}
                </AppButton>
              ))}
            </div>
          </div>

          {contentsOpen ? (
            <StorageContentsDialog
              open={contentsOpen}
              onOpenChange={setContentsOpen}
              nodeId={nodeId}
              nodeLabel={data.label}
              onOpenTransfer={(tab) => {
                setTransferInitialTab(tab ?? 'withdraw');
                setTransferOpen(true);
              }}
            />
          ) : null}

          {transferOpen ? (
            <StorageTransferDialog
              open={transferOpen}
              onOpenChange={setTransferOpen}
              nodeId={nodeId}
              nodeLabel={data.label}
              initialTab={transferInitialTab}
            />
          ) : null}
        </div>
      ) : null}

      {/* PLS / ILS Logistics Station Inspector: Hangar + Supply/Demand Slots + Port Filters */}
      {isStation ? (
        <div className="space-y-2.5 border-t border-subtle pt-2">
          {/* 1. Vehicle Hangar */}
          <div className="space-y-1.5 rounded-[3px] border border-subtle bg-panel p-2">
            <div className="flex items-center justify-between text-[11px] font-semibold text-fg-primary">
              <span className="inline-flex items-center gap-1">
                <Plane className="h-3 w-3 text-teal" />
                <span>载具机库</span>
              </span>
              <StateTag tone={isIls ? 'purple' : 'teal'}>
                {isIls ? 'ILS' : 'PLS'}
              </StateTag>
            </div>

            {/* Drones */}
            <div className="space-y-1 rounded-[2px] border border-subtle bg-header p-1.5 tabular-nums">
              <div className="flex items-center justify-between text-[11px]">
                <span className="inline-flex items-center gap-1 text-fg-primary font-semibold">
                  <GameIcon
                    kind="item"
                    id="logistics_drone"
                    size={14}
                    fallbackCode="DRN"
                    fallbackTone="teal"
                  />
                  <span>运输机</span>
                  <span className="text-teal">
                    {currentDrones}/{MAX_STATION_DRONES}
                  </span>
                </span>
                <span className="text-[10px] text-fg-muted">
                  活跃 {runtime?.activeDrones ?? 0} · 背包 {backpackDrones}
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1">
                <AppButton
                  size="xs"
                  disabled={
                    isVisitor ||
                    currentDrones >= MAX_STATION_DRONES ||
                    backpackDrones <= 0
                  }
                  onClick={() => handleAdjustVehicles('drone', 1)}
                >
                  +1
                </AppButton>
                <AppButton
                  size="xs"
                  disabled={
                    isVisitor ||
                    currentDrones >= MAX_STATION_DRONES ||
                    backpackDrones <= 0
                  }
                  onClick={() => handleAdjustVehicles('drone', 10)}
                >
                  +10
                </AppButton>
                <AppButton
                  size="xs"
                  variant="primary"
                  disabled={
                    isVisitor ||
                    currentDrones >= MAX_STATION_DRONES ||
                    backpackDrones <= 0
                  }
                  onClick={() =>
                    handleAdjustVehicles(
                      'drone',
                      MAX_STATION_DRONES - currentDrones,
                    )
                  }
                >
                  装满
                </AppButton>
                <AppButton
                  size="xs"
                  disabled={isVisitor || currentDrones <= 0}
                  onClick={() => handleAdjustVehicles('drone', -1)}
                >
                  -1
                </AppButton>
              </div>
            </div>

            {/* Vessels (ILS only) */}
            {isIls ? (
              <div className="space-y-1 rounded-[2px] border border-subtle bg-header p-1.5 tabular-nums">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="inline-flex items-center gap-1 text-fg-primary font-semibold">
                    <GameIcon
                      kind="item"
                      id="logistics_vessel"
                      size={14}
                      fallbackCode="VSL"
                      fallbackTone="purple"
                    />
                    <span>星际船</span>
                    <span className="text-quantum">
                      {currentVessels}/{MAX_STATION_VESSELS}
                    </span>
                  </span>
                  <span className="text-[10px] text-fg-muted">
                    活跃 {runtime?.activeVessels ?? 0} · 背包 {backpackVessels}
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1">
                  <AppButton
                    size="xs"
                    disabled={
                      isVisitor ||
                      currentVessels >= MAX_STATION_VESSELS ||
                      backpackVessels <= 0
                    }
                    onClick={() => handleAdjustVehicles('vessel', 1)}
                  >
                    +1
                  </AppButton>
                  <AppButton
                    size="xs"
                    disabled={
                      isVisitor ||
                      currentVessels >= MAX_STATION_VESSELS ||
                      backpackVessels <= 0
                    }
                    onClick={() => handleAdjustVehicles('vessel', 5)}
                  >
                    +5
                  </AppButton>
                  <AppButton
                    size="xs"
                    variant="primary"
                    disabled={
                      isVisitor ||
                      currentVessels >= MAX_STATION_VESSELS ||
                      backpackVessels <= 0
                    }
                    onClick={() =>
                      handleAdjustVehicles(
                        'vessel',
                        MAX_STATION_VESSELS - currentVessels,
                      )
                    }
                  >
                    装满
                  </AppButton>
                  <AppButton
                    size="xs"
                    disabled={isVisitor || currentVessels <= 0}
                    onClick={() => handleAdjustVehicles('vessel', -1)}
                  >
                    -1
                  </AppButton>
                </div>
              </div>
            ) : null}

            {/* Space Warpers Hangar (ILS only) */}
            {isIls ? (
              <div
                className={cn(
                  'space-y-1.5 rounded-[2px] border bg-header p-1.5 tabular-nums',
                  runtime?.warpStarved ? 'border-danger/70' : 'border-subtle',
                )}
              >
                <div className="flex items-center justify-between gap-1 text-[11px]">
                  <span className="inline-flex items-center gap-1 font-semibold text-fg-primary">
                    <GameIcon
                      kind="item"
                      id="space_warper"
                      size={14}
                      fallbackCode="WRP"
                      fallbackTone="purple"
                    />
                    <span>空间翘曲器</span>
                    <span className="text-quantum">
                      {currentWarpers}/{MAX_STATION_WARPERS}
                    </span>
                  </span>
                  {runtime?.warpStarved ? (
                    <StateTag tone="red">缺翘曲器</StateTag>
                  ) : (
                    <span className="text-[10px] text-fg-muted">
                      背包 {backpackWarpers}
                    </span>
                  )}
                </div>

                <div className="flex items-center justify-between gap-1.5">
                  <span className="inline-flex items-center gap-1 text-[10px] text-fg-muted">
                    <span>机库装载</span>
                    <HelpHint
                      title="空间翘曲器规则"
                      content="同星系免消耗；跨外星系（[05]/[06]）每船派发消耗 2 枚翘曲器，由物流槽或传送带送入可自动补至 50 枚。"
                    />
                  </span>
                  <NumberStepper
                    value={currentWarpers}
                    min={0}
                    max={MAX_STATION_WARPERS}
                    step={2}
                    prefix=""
                    suffix="枚"
                    disabled={isVisitor}
                    onChange={(next) => adjustLogisticsWarpers(nodeId, next)}
                  />
                </div>

                <div className="grid grid-cols-3 gap-1">
                  <AppButton
                    size="xs"
                    disabled={
                      isVisitor ||
                      currentWarpers >= MAX_STATION_WARPERS ||
                      backpackWarpers <= 0
                    }
                    onClick={() =>
                      adjustLogisticsWarpers(nodeId, currentWarpers + 10)
                    }
                  >
                    +10
                  </AppButton>
                  <AppButton
                    size="xs"
                    variant="primary"
                    disabled={
                      isVisitor ||
                      currentWarpers >= MAX_STATION_WARPERS ||
                      backpackWarpers <= 0
                    }
                    onClick={() =>
                      adjustLogisticsWarpers(nodeId, currentWarpers + 50)
                    }
                  >
                    +50
                  </AppButton>
                  <AppButton
                    size="xs"
                    disabled={isVisitor || currentWarpers <= 0}
                    onClick={() => adjustLogisticsWarpers(nodeId, 0)}
                  >
                    全部取回
                  </AppButton>
                </div>
              </div>
            ) : null}

            {/* Dispatch Rules: Min Load Percent + ILS Orbital Collection */}
            <div className="space-y-1.5 rounded-[2px] border border-subtle bg-header p-1.5 tabular-nums">
              <div className="flex items-center justify-between text-[10.5px]">
                <span className="inline-flex items-center gap-1 font-semibold text-fg-primary">
                  <span>起飞最低装载量</span>
                  <HelpHint
                    title="最低起飞装载量"
                    content={`供方存量或需方缺口低于单趟运载量 × ${data.minLoadPercent ?? 10}% 时暂缓派发载具，避免空跑浪费电力与翘曲器。`}
                  />
                </span>
                <span className="font-bold text-teal">
                  {data.minLoadPercent ?? 10}%
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1">
                {LOGISTICS_MIN_LOAD_PRESETS.map((pct) => (
                  <AppButton
                    key={pct}
                    size="xs"
                    active={(data.minLoadPercent ?? 10) === pct}
                    disabled={isVisitor}
                    onClick={() =>
                      tryUpdateNodeConfig(nodeId, { minLoadPercent: pct })
                    }
                    className="px-1 text-[10px]"
                  >
                    {pct}%
                  </AppButton>
                ))}
              </div>

              {isIls ? (
                <div className="flex items-center justify-between gap-2 border-t border-subtle pt-1.5">
                  <span className="inline-flex min-w-0 items-center gap-1 text-[10.5px] font-semibold text-fg-primary">
                    <span className="truncate">轨道采集器取货</span>
                    <HelpHint
                      title="气巨/冰巨轨道取货"
                      content="开启后自动向 [04] 气态巨星与 [07] 冰巨星的轨道采集器派船取货；关闭后仅与其他星际物流塔互通。"
                    />
                  </span>
                  <AppSwitch
                    checked={data.collectFromOrbital !== false}
                    disabled={isVisitor}
                    onCheckedChange={(checked) =>
                      tryUpdateNodeConfig(nodeId, { collectFromOrbital: checked })
                    }
                    label={data.collectFromOrbital !== false ? 'ON' : 'OFF'}
                  />
                </div>
              ) : null}
            </div>
          </div>

          {/* 2. Supply / Demand Slots */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-semibold text-fg-muted">
              <span>物料供需槽 ({stationSlotCount} 槽)</span>
              <span className="text-[10px] tabular-nums">
                上限 {stationMaxQuota}/槽
              </span>
            </div>

            <div className="space-y-1.5">
              {normalizedStationSlots.map((slot, idx) => {
                const usedByOther = new Set<ItemId>(
                  normalizedStationSlots
                    .filter((s, sIdx) => sIdx !== idx && s.itemId !== null)
                    .map((s) => s.itemId as ItemId),
                );
                const slotItemOptions: AppSelectOption[] = [
                  { value: '__empty__', label: `槽位 #${idx + 1} · 未配置 (空)` },
                  ...ITEMS_LIST.map((item) => {
                    const qty = Math.floor(
                      runtime?.logisticsStorage?.[item.id] ?? 0,
                    );
                    return {
                      value: item.id,
                      label: qty > 0 ? `${item.name} [存 ${qty}]` : item.name,
                      code: item.shortCode,
                      disabled: usedByOther.has(item.id),
                    };
                  }),
                ];
                const storedAmt = slot.itemId
                  ? Math.floor(runtime?.logisticsStorage?.[slot.itemId] ?? 0)
                  : 0;
                const fillRatio =
                  slot.maxQuota > 0 ? Math.min(1, storedAmt / slot.maxQuota) : 0;

                return (
                  <div
                    key={idx}
                    className="space-y-1.5 rounded-[3px] border border-subtle bg-panel p-1.5"
                  >
                    <div className="flex items-center justify-between gap-1.5 text-[10.5px] tabular-nums">
                      <span className="font-semibold text-fg-muted">
                        SLOT 0{idx + 1}
                      </span>
                      {slot.itemId ? (
                        <span className="font-semibold text-teal">
                          存量 {storedAmt} / {slot.maxQuota}
                        </span>
                      ) : (
                        <span className="text-fg-muted">空槽</span>
                      )}
                    </div>

                    <AppSelect
                      value={slot.itemId ?? '__empty__'}
                      options={slotItemOptions}
                      disabled={isVisitor}
                      onValueChange={(val) =>
                        handleUpdateStationSlot(idx, {
                          itemId: val === '__empty__' ? null : (val as ItemId),
                        })
                      }
                      ariaLabel={`物流槽位 ${idx + 1} 物料`}
                      className="h-7 text-[11.5px]"
                    />

                    {slot.itemId ? (
                      <>
                        <SegmentedBar
                          value={fillRatio}
                          tone={
                            slot.localMode === 'supply'
                              ? 'teal'
                              : slot.localMode === 'demand'
                                ? 'blue'
                                : 'muted'
                          }
                        />

                        {/* Local Mode */}
                        <div className="grid grid-cols-3 gap-1">
                          {LOGISTICS_MODE_OPTIONS.map((opt) => (
                            <AppButton
                              key={opt.mode}
                              size="xs"
                              active={slot.localMode === opt.mode}
                              disabled={isVisitor}
                              onClick={() =>
                                handleUpdateStationSlot(idx, {
                                  localMode: opt.mode,
                                })
                              }
                              className="px-1 text-[10px]"
                            >
                              {opt.localLabel}
                            </AppButton>
                          ))}
                        </div>

                        {/* Remote Mode (ILS only) */}
                        {isIls ? (
                          <div className="grid grid-cols-3 gap-1">
                            {LOGISTICS_MODE_OPTIONS.map((opt) => (
                              <AppButton
                                key={opt.mode}
                                size="xs"
                                active={(slot.remoteMode ?? 'storage') === opt.mode}
                                disabled={isVisitor}
                                onClick={() =>
                                  handleUpdateStationSlot(idx, {
                                    remoteMode: opt.mode,
                                  })
                                }
                                className="px-1 text-[10px]"
                              >
                                {opt.remoteLabel}
                              </AppButton>
                            ))}
                          </div>
                        ) : null}

                        {/* Max Quota Presets */}
                        <div className="flex items-center gap-1">
                          <span className="shrink-0 text-[10px] text-fg-muted">
                            上限
                          </span>
                          <div
                            className={
                              isIls
                                ? 'grid flex-1 grid-cols-4 gap-1'
                                : 'grid flex-1 grid-cols-3 gap-1'
                            }
                          >
                            {stationQuotaPresets.map((quota) => (
                              <AppButton
                                key={quota}
                                size="xs"
                                active={slot.maxQuota === quota}
                                disabled={isVisitor}
                                onClick={() =>
                                  handleUpdateStationSlot(idx, {
                                    maxQuota: quota,
                                  })
                                }
                                className="px-1 text-[10px] tabular-nums"
                              >
                                {quota >= 1000 ? `${quota / 1000}k` : quota}
                              </AppButton>
                            ))}
                          </div>
                        </div>
                      </>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>

          {/* 3. Independent Output Port Filters */}
          <div className="space-y-1.5 border-t border-subtle pt-2">
            <div className="text-[11px] font-semibold text-fg-muted">
              出口独立物品过滤 ({stationOutputCount} 口)
            </div>
            <div className="space-y-1">
              {Array.from({ length: stationOutputCount }, (_, idx) => {
                const handleId = `out-${idx}`;
                const selectedItem = data.portOutFilters?.[handleId] ?? null;
                return (
                  <div
                    key={handleId}
                    className="flex items-center gap-1.5"
                  >
                    <span className="w-[46px] shrink-0 text-[10.5px] font-semibold text-fg-secondary tabular-nums">
                      {handleId}
                    </span>
                    <AppSelect
                      value={selectedItem ?? '__none__'}
                      options={stationPortFilterOptions}
                      disabled={isVisitor}
                      onValueChange={(val) =>
                        handlePortOutFilterChange(handleId, val)
                      }
                      ariaLabel={`物流站 ${handleId} 出口过滤`}
                      className="h-7 flex-1 text-[11px]"
                    />
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}

      {/* Energy Exchanger Mode Controls */}
      {data.buildingId === 'energy_exchanger' ? (() => {
        const excSpray = runtime?.sprayLevel ?? 0;
        const excSpec =
          excSpray === 1 || excSpray === 2 || excSpray === 3
            ? PROLIFERATOR_SPECS[excSpray]
            : null;
        const speedMult = excSpec ? 1 + excSpec.speedBonus : 1;
        const maxMw = 45 * speedMult * data.stackCount;
        const loadPct = ((runtime?.loadRatio ?? 0) * 100).toFixed(1);
        return (
          <div className="space-y-1.5 border-t border-subtle pt-2 tabular-nums">
            <div className="flex items-center justify-between text-[11px]">
              <span className="inline-flex items-center gap-1 font-semibold text-fg-muted">
                <span>能量枢纽工作模式</span>
                <HelpHint
                  title="能量枢纽充放电规则"
                  content="充电模式消耗电网余电将空蓄电器充至满蓄电器（Mk.III 喷涂达 -90 MW/台）；放电模式享有第 2 顺位供电（优先于燃料电厂省燃料），输出完整保留喷涂点数。"
                />
              </span>
              <StateTag
                tone={
                  data.exchangerMode === 'charge'
                    ? 'blue'
                    : data.exchangerMode === 'discharge'
                      ? 'orange'
                      : 'muted'
                }
              >
                {data.exchangerMode === 'charge'
                  ? 'CHARGE'
                  : data.exchangerMode === 'discharge'
                    ? 'DISCHARGE'
                    : 'STANDBY'}
              </StateTag>
            </div>
            <div className="grid grid-cols-3 gap-1">
              {EXCHANGER_MODE_OPTIONS.map((opt) => (
                <AppButton
                  key={opt.mode}
                  size="xs"
                  active={(data.exchangerMode ?? 'standby') === opt.mode}
                  disabled={isVisitor}
                  onClick={() =>
                    tryUpdateNodeConfig(nodeId, { exchangerMode: opt.mode })
                  }
                  className="h-auto flex-col gap-0 py-1 text-[10.5px] tabular-nums"
                >
                  <span className="font-bold">{opt.label}</span>
                  <span className="text-[9.5px] text-fg-muted">{opt.powerLabel}</span>
                </AppButton>
              ))}
            </div>
            <div className="space-y-1 rounded-[3px] border border-subtle bg-panel p-2">
              <KvRow
                label="实时功率 / 节流负载"
                value={`${formatPower(runtime?.powerKw ?? 0)} (${loadPct}%)`}
                tone={
                  data.exchangerMode === 'discharge'
                    ? 'orange'
                    : data.exchangerMode === 'charge'
                      ? 'blue'
                      : 'muted'
                }
              />
              <KvRow
                label="蓄电器喷涂功率上限"
                value={
                  excSpec
                    ? `Mk.${PROLIFERATOR_ROMAN[excSpec.tier]} · ${maxMw.toFixed(1)} MW (${speedMult.toFixed(2)}×)`
                    : `${maxMw.toFixed(1)} MW (未喷涂 1.00×)`
                }
                tone={excSpec ? 'teal' : 'muted'}
              />
              <SegmentedBar
                value={runtime?.loadRatio ?? 0}
                tone={
                  data.exchangerMode === 'discharge'
                    ? 'orange'
                    : data.exchangerMode === 'charge'
                      ? 'blue'
                      : 'muted'
                }
              />
            </div>
          </div>
        );
      })() : null}

      {/* Geothermal Power Plant Dedicated Telemetry */}
      {data.buildingId === 'geothermal_power_plant' ? (
        <div className="space-y-1 rounded-[3px] border border-amber/45 bg-panel p-2 tabular-nums">
          <div className="flex items-center justify-between text-[11px] font-semibold text-amber">
            <span className="inline-flex items-center gap-1">
              <Flame className="h-3.5 w-3.5" />
              <span>地热发电站遥测</span>
              <HelpHint
                title="地热发电机制"
                content="左口免带直连 [MAG] 岩浆裂缝即可免燃料全额常发电，第 1 顺位优先覆盖电网负载。"
              />
            </span>
            <StateTag tone="teal">第 1 顺位</StateTag>
          </div>
          <KvRow
            label="实时并网出力"
            value={formatPower(runtime?.powerKw ?? 0)}
            tone={(runtime?.powerKw ?? 0) > 1 ? 'teal' : 'orange'}
          />
          <KvRow
            label="额定基准出力"
            value={`+${(4.8 * data.stackCount).toFixed(2)} MW × 热流 (×${data.stackCount})`}
            tone="orange"
          />
        </div>
      ) : null}

      {/* Thermal Power Plant Dedicated Throttle & Proliferator Telemetry */}
      {data.buildingId === 'thermal_power_plant' ? (() => {
        const fuelSpray = runtime?.sprayLevel ?? 0;
        const fuelSpec =
          fuelSpray === 1 || fuelSpray === 2 || fuelSpray === 3
            ? PROLIFERATOR_SPECS[fuelSpray]
            : null;
        const extraMult = fuelSpec ? 1 + fuelSpec.extraBonus : 1;
        const maxMw = 2.16 * extraMult * data.stackCount;
        const loadPct = ((runtime?.loadRatio ?? 0) * 100).toFixed(1);
        return (
          <div className="space-y-1.5 rounded-[3px] border border-amber/45 bg-panel p-2 tabular-nums">
            <div className="flex items-center justify-between text-[11px] font-semibold text-amber">
              <span className="inline-flex items-center gap-1">
                <Flame className="h-3.5 w-3.5" />
                <span>火力发电厂遥测</span>
                <HelpHint
                  title="火力发电节流规则"
                  content="第 3 顺位按电网剩余缺口节流烧燃料（清洁电与能量枢纽充足时 0 耗燃料）；喷涂燃料可额外增产发电最高 +25% 不增耗。"
                />
              </span>
              <StateTag tone={fuelSpec ? 'teal' : 'orange'}>
                {fuelSpec ? `Mk.${PROLIFERATOR_ROMAN[fuelSpec.tier]}` : '1.00×'}
              </StateTag>
            </div>
            <KvRow
              label="实时并网出力"
              value={formatPower(runtime?.powerKw ?? 0)}
              tone={(runtime?.powerKw ?? 0) > 1 ? 'teal' : 'muted'}
            />
            <KvRow
              label="按需节流负载率"
              value={`${loadPct}% (上限 +${maxMw.toFixed(2)} MW)`}
              tone={(runtime?.loadRatio ?? 0) > 0.9 ? 'orange' : 'blue'}
            />
            <SegmentedBar
              value={runtime?.loadRatio ?? 0}
              tone={(runtime?.loadRatio ?? 0) > 0.9 ? 'orange' : 'teal'}
            />
            <KvRow
              label="燃料喷涂增产加成"
              value={
                fuelSpec
                  ? `Mk.${PROLIFERATOR_ROMAN[fuelSpec.tier]} · +${(fuelSpec.extraBonus * 100).toFixed(1).replace(/\.0$/, '')}%`
                  : '未喷涂 (最高 +25%)'
              }
              tone={fuelSpec ? 'teal' : 'muted'}
            />
          </div>
        );
      })() : null}

      {/* Accumulator Node Dedicated Energy Telemetry */}
      {data.buildingId === 'accumulator_node' ? (
        <div className="space-y-1.5 rounded-[3px] border border-subtle bg-panel p-2">
          <div className="flex items-center justify-between text-[11px] font-semibold text-fg-primary">
            <span className="inline-flex items-center gap-1">
              <BatteryCharging className="h-3.5 w-3.5 text-teal" />
              <span>蓄电阵列储能</span>
            </span>
            <span className="text-teal tabular-nums">
              {((runtime?.accumulatorEnergyKj ?? 0) / 1000).toFixed(1)} /{' '}
              {(
                (runtime?.accumulatorCapacityKj ??
                  ACCUMULATOR_UNIT_CAPACITY_KJ * data.stackCount) / 1000
              ).toFixed(1)}{' '}
              MJ
            </span>
          </div>
          <SegmentedBar
            value={
              (runtime?.accumulatorCapacityKj ??
                ACCUMULATOR_UNIT_CAPACITY_KJ * data.stackCount) > 0
                ? (runtime?.accumulatorEnergyKj ?? 0) /
                  (runtime?.accumulatorCapacityKj ??
                    ACCUMULATOR_UNIT_CAPACITY_KJ * data.stackCount)
                : 0
            }
            tone={(runtime?.powerKw ?? 0) > 1 ? 'orange' : 'teal'}
          />
          <KvRow
            label="当前充放状态"
            value={
              (runtime?.powerKw ?? 0) < -1
                ? `充电中 ${formatPower(runtime?.powerKw ?? 0)}`
                : (runtime?.powerKw ?? 0) > 1
                  ? `放电补网 ${formatPower(runtime?.powerKw ?? 0)}`
                  : '待机浮充 (0 kW)'
            }
            tone={
              (runtime?.powerKw ?? 0) < -1
                ? 'blue'
                : (runtime?.powerKw ?? 0) > 1
                  ? 'orange'
                  : 'muted'
            }
          />
        </div>
      ) : null}

      {/* Orbital Collector Dedicated Telemetry */}
      {data.buildingId === 'orbital_collector' ? (() => {
        const isIceGiantBoard =
          useGraphStore.getState().activeBoardId === ICE_GIANT_BOARD_ID ||
          (runtime?.logisticsStorage?.fire_ice ?? 0) > 0;
        const primaryItem: ItemId = isIceGiantBoard ? 'fire_ice' : 'hydrogen';
        const secondaryItem: ItemId = isIceGiantBoard ? 'hydrogen' : 'deuterium';
        return (
          <div className="space-y-1.5 rounded-[3px] border border-quantum/40 bg-panel p-2">
            <div className="flex items-center justify-between text-[11px] font-semibold text-quantum">
              <span>
                {isIceGiantBoard
                  ? '冰巨赤道轨道采集 · 星际直供'
                  : '气巨赤道轨道采集 · 星际直供'}
              </span>
              <StateTag tone="purple">0 kW</StateTag>
            </div>
            <KvRow
              label="额定采集速率"
              value={
                isIceGiantBoard
                  ? '可燃冰 120/m · 氢 60/m'
                  : '氢 120/m · 重氢 20/m'
              }
              tone="teal"
            />
            <div className="space-y-1 border-t border-subtle pt-1">
              <KvRow
                label={`星际${ITEMS_BY_ID[primaryItem].name}供应池`}
                value={`${Math.floor(runtime?.logisticsStorage?.[primaryItem] ?? 0)} / ${ORBITAL_POOL_CAP}`}
                tone={isIceGiantBoard ? 'teal' : 'blue'}
              />
              <SegmentedBar
                value={
                  (runtime?.logisticsStorage?.[primaryItem] ?? 0) / ORBITAL_POOL_CAP
                }
                tone={isIceGiantBoard ? 'teal' : 'blue'}
              />
              <KvRow
                label={`星际${ITEMS_BY_ID[secondaryItem].name}供应池`}
                value={`${Math.floor(runtime?.logisticsStorage?.[secondaryItem] ?? 0)} / ${ORBITAL_POOL_CAP}`}
                tone={isIceGiantBoard ? 'blue' : 'purple'}
              />
              <SegmentedBar
                value={
                  (runtime?.logisticsStorage?.[secondaryItem] ?? 0) / ORBITAL_POOL_CAP
                }
                tone={isIceGiantBoard ? 'blue' : 'purple'}
              />
            </div>
          </div>
        );
      })() : null}

      {/* Fractionator Dedicated Telemetry */}
      {data.buildingId === 'fractionator' ? (
        <div className="space-y-1 rounded-[3px] border border-subtle bg-panel p-2">
          <div className="text-[11px] font-semibold text-quantum">
            同位素分馏遥测
          </div>
          <KvRow
            label="单次过氢转化率"
            value={`${data.stackCount}% (×${data.stackCount} 并联)`}
            tone="purple"
          />
          <KvRow
            label="重氢实时产出"
            value={`${(runtime?.throughputPerMin ?? 0).toFixed(1)} /m`}
            tone="teal"
          />
        </div>
      ) : null}

      {/* Mini Fusion Plant Dedicated Telemetry */}
      {data.buildingId === 'mini_fusion_plant' ? (() => {
        const fuelSpray = runtime?.sprayLevel ?? 0;
        const fuelSpec =
          fuelSpray === 1 || fuelSpray === 2 || fuelSpray === 3
            ? PROLIFERATOR_SPECS[fuelSpray]
            : null;
        const extraMult = fuelSpec ? 1 + fuelSpec.extraBonus : 1;
        const maxMw = 15 * extraMult * data.stackCount;
        const loadPct = ((runtime?.loadRatio ?? 0) * 100).toFixed(1);
        return (
          <div className="space-y-1.5 rounded-[3px] border border-subtle bg-panel p-2 tabular-nums">
            <div className="flex items-center justify-between text-[11px] font-semibold text-sky">
              <span className="inline-flex items-center gap-1">
                <span>微型聚变反应堆遥测</span>
                <HelpHint
                  title="聚变节流规则"
                  content="第 3 顺位按电网剩余缺口节流省棒（空载 0 耗棒）；喷涂氘核棒可额外提升功率与总热值最高 +25% 不增耗。"
                />
              </span>
              <StateTag tone={fuelSpec ? 'teal' : 'blue'}>
                {fuelSpec ? `Mk.${PROLIFERATOR_ROMAN[fuelSpec.tier]}` : '1.00×'}
              </StateTag>
            </div>
            <KvRow
              label="实时并网出力"
              value={formatPower(runtime?.powerKw ?? 0)}
              tone={(runtime?.powerKw ?? 0) > 1 ? 'teal' : 'orange'}
            />
            <KvRow
              label="按需节流负载率"
              value={`${loadPct}% (上限 +${maxMw.toFixed(2)} MW)`}
              tone={(runtime?.loadRatio ?? 0) > 0.9 ? 'orange' : 'blue'}
            />
            <SegmentedBar
              value={runtime?.loadRatio ?? 0}
              tone={(runtime?.loadRatio ?? 0) > 0.9 ? 'orange' : 'teal'}
            />
            <KvRow
              label="满载燃料 / 喷涂加成"
              value={
                fuelSpec
                  ? `${(1 * data.stackCount).toFixed(1)}/m · +${(fuelSpec.extraBonus * 100).toFixed(1).replace(/\.0$/, '')}%`
                  : `${(1 * data.stackCount).toFixed(1)}/m 氘核棒`
              }
              tone={fuelSpec ? 'teal' : 'blue'}
            />
          </div>
        );
      })() : null}

      {/* Ray Receiver Dual-Mode & Graviton Lens Catalyst Controls */}
      {data.buildingId === 'ray_receiver' ? (() => {
        const receiverMode: ReceiverMode = data.receiverMode ?? 'power';
        const lensBuf = runtime?.inputBuffers.find((b) => b.handleId === 'in-0');
        const lensAmount = lensBuf?.amount ?? 0;
        const lensCapacity = lensBuf?.capacity ?? 10;
        const hasLens = lensAmount > 0.0001;
        const lensSpray = lensBuf?.sprayLevel ?? runtime?.sprayLevel ?? 0;
        const lensSpec =
          hasLens && (lensSpray === 1 || lensSpray === 2 || lensSpray === 3)
            ? PROLIFERATOR_SPECS[lensSpray]
            : null;
        const lensMult = hasLens
          ? 2 * (1 + (lensSpec?.speedBonus ?? 0))
          : 1;
        const loadPct = ((runtime?.loadRatio ?? 0) * 100).toFixed(1);
        return (
          <div className="space-y-2 border-t border-subtle pt-2">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-fg-muted">接收站模式</span>
                <StateTag tone={receiverMode === 'photon' ? 'orange' : 'teal'}>
                  {receiverMode === 'photon' ? 'PHOTON' : 'POWER'}
                </StateTag>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <AppButton
                  size="xs"
                  active={receiverMode === 'power'}
                  disabled={isVisitor}
                  onClick={() =>
                    tryUpdateNodeConfig(nodeId, { receiverMode: 'power' })
                  }
                  className="h-auto flex-col gap-0.5 py-1.5 text-[10.5px] tabular-nums"
                >
                  <span className="inline-flex items-center gap-1 font-bold">
                    <Zap className="h-3 w-3 text-teal" />
                    <span>并网发电</span>
                  </span>
                  <span className="text-[9.5px] text-fg-muted">+15~60 MW</span>
                </AppButton>
                <AppButton
                  size="xs"
                  active={receiverMode === 'photon'}
                  disabled={isVisitor || !photonUnlocked}
                  title={
                    photonUnlocked
                      ? '切换为临界光子凝聚模式 (3~12 光子/m)'
                      : '需先研究 [T32] 引力矩阵与狄拉克逆变 解锁'
                  }
                  onClick={() =>
                    tryUpdateNodeConfig(nodeId, { receiverMode: 'photon' })
                  }
                  className="h-auto flex-col gap-0.5 py-1.5 text-[10.5px] tabular-nums"
                >
                  <span className="inline-flex items-center gap-1 font-bold">
                    {photonUnlocked ? (
                      <Sun className="h-3 w-3 text-amber" />
                    ) : (
                      <Lock className="h-3 w-3 text-fg-muted" />
                    )}
                    <span>光子生成</span>
                  </span>
                  <span className="text-[9.5px] text-fg-muted">3~12 光子/m</span>
                </AppButton>
              </div>
              {!photonUnlocked ? (
                <div className="flex items-center gap-1.5 rounded-[2px] border border-amber/40 bg-amber-soft px-2 py-1 text-[10px] font-semibold text-amber">
                  <Lock className="h-3 w-3 shrink-0" />
                  <span>需研究 [T32] 引力矩阵解锁光子模式</span>
                </div>
              ) : null}
            </div>

            {/* Graviton Lens Catalyst Slot */}
            <div
              className={cn(
                'space-y-1.5 rounded-[3px] border bg-panel p-2 tabular-nums',
                hasLens ? 'border-teal/60' : 'border-subtle',
              )}
            >
              <div className="flex items-center justify-between gap-1 text-[10.5px]">
                <span className="inline-flex items-center gap-1 font-semibold text-fg-primary">
                  <GameIcon
                    kind="item"
                    id="graviton_lens"
                    size={14}
                    alt="引力透镜"
                    fallbackCode="LEN"
                    fallbackTone="teal"
                  />
                  <span>[in-0] 引力透镜催化</span>
                  <HelpHint
                    title="引力透镜催化"
                    content="可选输入引力透镜（0.05/m）触发 2.0× 催化，增产喷涂 Mk.III 透镜最高达 4.0×（+60 MW 或 12 光子/m·台）。"
                  />
                </span>
                <StateTag tone={lensSpec ? 'orange' : hasLens ? 'teal' : 'muted'}>
                  {hasLens
                    ? `透镜 ${lensMult.toFixed(1)}×${lensSpec ? ` (Mk.${PROLIFERATOR_ROMAN[lensSpec.tier]})` : ''}`
                    : '1.0×'}
                </StateTag>
              </div>
              <KvRow
                label="透镜槽库存"
                value={`${lensAmount.toFixed(1)} / ${lensCapacity}`}
                tone={hasLens ? 'teal' : 'muted'}
              />
              <SegmentedBar
                value={lensCapacity > 0 ? lensAmount / lensCapacity : 0}
                tone={hasLens ? 'teal' : 'muted'}
              />
            </div>

            <div className="space-y-1 rounded-[3px] border border-subtle bg-panel p-2 tabular-nums">
              <KvRow
                label="实时接收负载率"
                value={`${loadPct}%`}
                tone="blue"
              />
              {receiverMode === 'photon' ? (
                <>
                  <KvRow
                    label="临界光子产出"
                    value={`${(runtime?.throughputPerMin ?? 0).toFixed(1)} /m`}
                    tone="orange"
                  />
                  <KvRow
                    label="轨道功率需求"
                    value={`${(60 * lensMult * data.stackCount).toFixed(2)} MW (${lensMult.toFixed(1)}× · ×${data.stackCount})`}
                    tone="purple"
                  />
                </>
              ) : (
                <>
                  <KvRow
                    label="实时并网出力"
                    value={formatPower(runtime?.powerKw ?? 0)}
                    tone={(runtime?.powerKw ?? 0) > 1 ? 'teal' : 'orange'}
                  />
                  <KvRow
                    label={`发电上限 (${(rayTransmissionEfficiency * 100).toFixed(1)}%效)`}
                    value={`+${(15 * lensMult * data.stackCount).toFixed(2)} MW (${lensMult.toFixed(1)}× · ×${data.stackCount})`}
                    tone="purple"
                  />
                </>
              )}
            </div>
          </div>
        );
      })() : null}

      {/* Chemical Plant Mk.II & Particle Collider Dedicated Telemetry */}
      {data.buildingId === 'chemical_plant_mk2' ? (
        <div className="space-y-1 rounded-[3px] border border-quantum/40 bg-panel p-2">
          <div className="flex items-center justify-between text-[11px] font-semibold text-quantum">
            <span className="inline-flex items-center gap-1">
              <Sparkles className="h-3 w-3" />
              <span>量子化工极速催化</span>
            </span>
            <StateTag tone="purple">2.00×</StateTag>
          </div>
          <KvRow
            label="阵列等效速度"
            value={`${(buildingDef.speedMultiplier * data.stackCount).toFixed(2)}× (×${data.stackCount})`}
            tone="purple"
          />
          <KvRow
            label="实时功耗"
            value={formatPower(runtime?.powerKw ?? buildingDef.powerKw * data.stackCount)}
            tone="orange"
          />
        </div>
      ) : null}

      {data.buildingId === 'particle_collider' ? (
        <div className="space-y-1 rounded-[3px] border border-quantum/40 bg-panel p-2">
          <div className="flex items-center justify-between text-[11px] font-semibold text-quantum">
            <span className="inline-flex items-center gap-1">
              <Sparkles className="h-3 w-3" />
              <span>高能粒子对撞机遥测</span>
              <HelpHint
                title="双产物背压"
                content="执行质能裂解（反物质 + 氢）时任一出口满仓会触发背压 BLOCKED，请保持双产物及时疏导。"
              />
            </span>
            <StateTag tone="orange">-12 MW/台</StateTag>
          </div>
          <KvRow
            label="实时功耗"
            value={formatPower(runtime?.powerKw ?? buildingDef.powerKw * data.stackCount)}
            tone="orange"
          />
        </div>
      ) : null}

      {/* Artificial Star Dedicated Telemetry */}
      {data.buildingId === 'artificial_star' ? (() => {
        const rodBuf = runtime?.inputBuffers.find((b) => b.handleId === 'in-0');
        const rodAmount = rodBuf?.amount ?? 0;
        const rodCapacity = rodBuf?.capacity ?? 10;
        const rodSpray = rodBuf?.sprayLevel ?? runtime?.sprayLevel ?? 0;
        const rodSpec =
          rodSpray === 1 || rodSpray === 2 || rodSpray === 3
            ? PROLIFERATOR_SPECS[rodSpray]
            : null;
        const speedMult = rodSpec ? 1 + rodSpec.speedBonus : 1;
        const maxMw = 72 * speedMult * data.stackCount;
        const maxBurnPerMin = 0.5 * speedMult * data.stackCount;
        const loadPct = ((runtime?.loadRatio ?? 0) * 100).toFixed(1);
        return (
          <div className="space-y-1.5 rounded-[3px] border border-amber/50 bg-panel p-2 tabular-nums">
            <div className="flex items-center justify-between text-[11px] font-semibold text-amber">
              <span className="inline-flex items-center gap-1">
                <Flame className="h-3.5 w-3.5 text-danger" />
                <span>人造恒星湮灭反应堆</span>
                <HelpHint
                  title="人造恒星节流与喷涂"
                  content="第 3 顺位按剩余缺口节流省棒；喷涂燃料棒使最大功率与满载耗棒同乘 (1+speedBonus)，Mk.III 爆发 +144 MW/台。"
                />
              </span>
              <StateTag tone={rodSpec ? 'teal' : 'orange'}>
                +{maxMw.toFixed(1)} MW{rodSpec ? ` · Mk.${PROLIFERATOR_ROMAN[rodSpec.tier]}` : ''}
              </StateTag>
            </div>
            <KvRow
              label="实时并网出力"
              value={formatPower(runtime?.powerKw ?? 0)}
              tone={(runtime?.powerKw ?? 0) > 1 ? 'teal' : 'orange'}
            />
            <KvRow
              label="按需节流负载率"
              value={`${loadPct}% (${speedMult.toFixed(2)}× 功率密度)`}
              tone={(runtime?.loadRatio ?? 0) > 0.9 ? 'orange' : 'blue'}
            />
            <SegmentedBar
              value={runtime?.loadRatio ?? 0}
              tone={(runtime?.loadRatio ?? 0) > 0.9 ? 'orange' : 'teal'}
            />
            <KvRow
              label="满载燃料消耗"
              value={`${maxBurnPerMin.toFixed(2)} /m 反物质棒 (×${data.stackCount})`}
              tone="red"
            />
            <div className="space-y-1 border-t border-subtle pt-1">
              <div className="flex items-center justify-between text-[10.5px]">
                <span className="inline-flex items-center gap-1 text-fg-primary">
                  <GameIcon
                    kind="item"
                    id="antimatter_fuel_rod"
                    size={13}
                    alt="反物质燃料棒"
                    fallbackCode="AFR"
                    fallbackTone="red"
                  />
                  <span>[in-0] 反物质燃料棒缓冲</span>
                </span>
                <span className="font-semibold text-fg-secondary">
                  {rodAmount.toFixed(1)}/{rodCapacity}
                </span>
              </div>
              <SegmentedBar
                value={rodCapacity > 0 ? rodAmount / rodCapacity : 0}
                tone={rodAmount > 0.1 ? 'red' : 'orange'}
              />
            </div>
          </div>
        );
      })() : null}

      {/* Vertical Launching Silo Dedicated Telemetry */}
      {data.buildingId === 'vertical_launching_silo' ? (
        <div className="space-y-1 rounded-[3px] border border-amber/40 bg-panel p-2">
          <div className="flex items-center justify-between text-[11px] font-semibold text-amber">
            <span className="inline-flex items-center gap-1">
              <Rocket className="h-3 w-3" />
              <span>戴森壳火箭发射井</span>
            </span>
            <StateTag tone="orange">
              {Number((2.5 * data.stackCount).toFixed(1))} 枚/m
            </StateTag>
          </div>
          <KvRow
            label="实时发射速率"
            value={`${(runtime?.throughputPerMin ?? 0).toFixed(1)} 枚/m`}
            tone="orange"
          />
          <KvRow
            label="单箭壳体收益"
            value="+10 结构点 · +96 kW"
            tone="purple"
          />
        </div>
      ) : null}

      {/* Matrix Lab Research Mode: 6-Color Matrix Buffer Slots (matrix_lab & matrix_lab_mk2) */}
      {isMatrixLab && data.labMode === 'research' ? (() => {
        const activeTech = activeTechId ? TECH_BY_ID[activeTechId] : null;
        const requiredSpecs = activeTech
          ? getRequiredTechMatrices(activeTech, infiniteTechLevels)
          : [];
        const activeTechNextLv = activeTech?.isInfinite
          ? getInfiniteTechLevel(infiniteTechLevels, activeTech.id) + 1
          : null;
        const progressEntry = activeTech ? techProgress[activeTech.id] : undefined;
        const missingSet = new Set<ItemId>(
          runtime?.missingResearchMatrices ?? [],
        );

        const requiredInfoByItem = new Map<
          ItemId,
          { cost: number; done: number; remaining: number; weight: number }
        >();
        let totalRemaining = 0;
        for (const spec of requiredSpecs) {
          const done = Math.min(
            spec.cost,
            Math.max(0, progressEntry?.[spec.itemId] ?? 0),
          );
          const remaining = Math.max(0, spec.cost - done);
          totalRemaining += remaining;
          requiredInfoByItem.set(spec.itemId, {
            cost: spec.cost,
            done,
            remaining,
            weight: 0,
          });
        }
        for (const info of requiredInfoByItem.values()) {
          info.weight = totalRemaining > 1e-4 ? info.remaining / totalRemaining : 0;
        }

        const queueList = researchQueue ?? [];
        const nextTechId = queueList.length > 1 ? queueList[1] : null;
        const nextTechName = nextTechId
          ? (TECH_BY_ID[nextTechId]?.name ?? nextTechId)
          : '';

        return (
          <div className="space-y-2 rounded-[3px] border border-sky/40 bg-panel p-2">
            <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-sky">
              <span className="inline-flex items-center gap-1">
                <span>六色矩阵科研缓冲槽</span>
                <HelpHint
                  title="多色同步上传规则"
                  content="左侧 6 个输入口均不限颜色，输入何种矩阵即自动归入对应色槽；必需各色矩阵按剩余成本占比共同分摊总上传速率并同步扣减，缺任一色将停机等待。"
                />
              </span>
              <span className="shrink-0 text-[10px] text-fg-muted tabular-nums">
                合计上传 {Number((4 * buildingDef.speedMultiplier * data.stackCount).toFixed(1))}/m
              </span>
            </div>

            <KvRow
              label="当前课题"
              value={
                activeTech
                  ? `[${activeTech.code}] ${activeTech.name}${activeTechNextLv !== null ? ` Lv.${activeTechNextLv}` : ''}`
                  : '未选定课题'
              }
              tone={activeTech ? 'blue' : 'muted'}
            />

            <div className="space-y-1.5 border-t border-subtle pt-1.5">
              {RESEARCH_MATRIX_PORTS.map((port) => {
                const buf =
                  runtime?.inputBuffers.find((b) => b.itemId === port.itemId) ??
                  runtime?.inputBuffers.find((b) => b.handleId === port.handleId);
                const amount = buf?.amount ?? 0;
                const capacity = buf?.capacity ?? 20;
                const item = ITEMS_BY_ID[port.itemId];
                const reqInfo = requiredInfoByItem.get(port.itemId);
                const isRequired = Boolean(reqInfo);
                const isMissing = isRequired && missingSet.has(port.itemId);

                return (
                  <div
                    key={port.itemId}
                    className={cn(
                      'space-y-0.5 tabular-nums',
                      !isRequired && 'opacity-55',
                    )}
                  >
                    <div className="flex items-center justify-between gap-1 text-[10.5px]">
                      <span className="inline-flex min-w-0 items-center gap-1 text-fg-primary">
                        <GameIcon
                          kind="item"
                          id={port.itemId}
                          size={13}
                          fallbackCode={item.shortCode}
                          fallbackTone={item.tone}
                        />
                        <span
                          className={cn(
                            'truncate',
                            isMissing && 'font-semibold text-danger',
                          )}
                        >
                          {port.shortLabel} · {item.name}
                        </span>
                        {isMissing ? (
                          <StateTag tone="red">缺料</StateTag>
                        ) : !isRequired ? (
                          <span className="shrink-0 text-[9.5px] text-fg-muted">
                            当前无需
                          </span>
                        ) : null}
                      </span>
                      <span
                        className={cn(
                          'shrink-0 font-semibold',
                          isMissing ? 'text-danger' : 'text-fg-secondary',
                        )}
                      >
                        {amount}/{capacity}
                      </span>
                    </div>
                    {isRequired && reqInfo ? (
                      <div className="flex items-center justify-between gap-1 text-[9.5px] tabular-nums">
                        <span className="text-fg-muted">
                          课题进度 {Math.floor(reqInfo.done)}/{reqInfo.cost}
                        </span>
                        {reqInfo.remaining > 1e-4 ? (
                          <span className="rounded-[2px] border border-sky/40 bg-sky-soft px-1 font-semibold text-sky">
                            占比 {Math.round(reqInfo.weight * 100)}%
                          </span>
                        ) : (
                          <span className="rounded-[2px] border border-teal/40 bg-teal-soft px-1 font-semibold text-teal">
                            已满额
                          </span>
                        )}
                      </div>
                    ) : null}
                    <SegmentedBar
                      value={capacity > 0 ? amount / capacity : 0}
                      tone={isMissing ? 'red' : isRequired ? port.tone : 'muted'}
                    />
                  </div>
                );
              })}
            </div>

            {queueList.length > 1 ? (
              <div className="border-t border-subtle pt-1.5">
                <KvRow
                  label="待研队列"
                  value={`共 ${queueList.length} 项（下一项: ${nextTechName}）`}
                  tone="purple"
                />
              </div>
            ) : null}
          </div>
        );
      })() : null}

      {/* Underground Tunnel Pair Controls */}
      {data.buildingId === 'underground_tunnel' && data.tunnelPairId ? (
        <div className="space-y-1.5 rounded-[3px] border border-sky/40 bg-sky-soft/40 p-2">
          <div className="flex items-center justify-between text-[11.5px]">
            <span className="inline-flex items-center gap-1 font-semibold text-sky">
              <span>
                {data.tunnelCode ?? 'TUN'} ·{' '}
                {data.tunnelRole === 'exit' ? '地下出地口' : '地下入地口'}
              </span>
              <HelpHint
                title="地下隧道跨线"
                content="拖动任意一端即可跨越挡路建筑与传送带；点击虚线通道可补差价同步升级至 Mk.II / Mk.III。"
              />
            </span>
            <StateTag tone="blue">
              {data.tunnelRole === 'exit' ? 'OUT' : 'IN'}
            </StateTag>
          </div>
          <AppButton
            size="xs"
            onClick={() =>
              useGraphStore.getState().setSelectedNodeId(data.tunnelPairId!)
            }
            className="w-full"
          >
            <ArrowRight className="h-3 w-3 text-sky" />
            <span>
              {data.tunnelRole === 'exit' ? '跳转到配对入地口' : '跳转到配对出地口'}
            </span>
          </AppButton>
        </div>
      ) : null}

      {/* Enable / Disable Switch */}
      {data.buildingId !== 'ore_vein' && data.buildingId !== 'magma_fissure' ? (
        <div className="flex items-center justify-between border-y border-subtle py-2">
          <span className="text-[11px] text-fg-secondary">设施使能状态</span>
          <AppSwitch
            checked={data.enabled}
            disabled={isVisitor}
            onCheckedChange={(enabled) => tryUpdateNodeConfig(nodeId, { enabled })}
            label={data.enabled ? 'RUN' : 'HALT'}
          />
        </div>
      ) : null}

      {/* Live Buffers & Telemetry */}
      <div className="space-y-1">
        <KvRow
          label="实时速率"
          value={`${(runtime?.throughputPerMin ?? 0).toFixed(1)} /m`}
          tone="teal"
        />
        {!(isMatrixLab && data.labMode === 'research')
          ? runtime?.inputBuffers.map((buf) => {
              const item = buf.itemId ? ITEMS_BY_ID[buf.itemId] : null;
              return (
                <KvRow
                  key={buf.handleId}
                  label={`入 [${buf.handleId}] ${item?.name ?? '空'}`}
                  value={`${buf.amount}/${buf.capacity}`}
                  tone={buf.amount <= 0.1 ? 'orange' : 'blue'}
                />
              );
            })
          : null}
        {runtime?.outputBuffers.map((buf) => {
          const item = buf.itemId ? ITEMS_BY_ID[buf.itemId] : null;
          return (
            <KvRow
              key={buf.handleId}
              label={`出 [${buf.handleId}] ${item?.name ?? '空'}`}
              value={`${buf.amount}/${buf.capacity}`}
              tone={buf.amount >= buf.capacity - 0.1 ? 'red' : 'teal'}
            />
          );
        })}
        {isSlotStorage && storageCapMetrics ? (
          <>
            <KvRow
              label="已用格位"
              value={`${runtime?.storageUsedSlots ?? 0} / ${storageSlotLimit} 格`}
              tone="blue"
            />
            <KvRow
              label={data.buildingId === 'fluid_tank' ? '罐内总液量' : '仓内总数量'}
              value={`${storageCapMetrics.totalStored.toLocaleString()} / ${storageCapPrefix}${storageCapMetrics.maxItemCapacity.toLocaleString()}`}
              tone="teal"
            />
          </>
        ) : null}
        {!isStation &&
        data.buildingId !== 'orbital_collector' &&
        runtime?.storageSummary &&
        runtime.storageSummary.some((e) => Math.floor(e.amount) > 0) ? (
          <div className="space-y-0.5 border-t border-subtle pt-1">
            {runtime.storageSummary
              .filter((entry) => Math.floor(entry.amount) > 0)
              .map((entry) => (
                <KvRow
                  key={entry.itemId}
                  label={`仓存 · ${ITEMS_BY_ID[entry.itemId].name}`}
                  value={`${Math.floor(entry.amount)}`}
                  tone="blue"
                />
              ))}
          </div>
        ) : null}
        <SegmentedBar
          value={runtime?.bufferRatio ?? 0}
          tone={data.enabled ? buildingDef.accent : 'muted'}
          className="pt-0.5"
        />
      </div>

      {/* Blueprint Unpack */}
      {data.buildingId === 'blueprint_module' && !isVisitor ? (
        <AppButton
          size="xs"
          variant="default"
          onClick={() => {
            if (unpackBlueprintNode(nodeId)) {
              toast.success('已拆解展开封装子模块', { description: data.label });
            }
          }}
          className="w-full"
        >
          <PackageOpen className="h-3.5 w-3.5 text-quantum" />
          <span>拆解展开为原始节点</span>
        </AppButton>
      ) : null}

      {/* Actions */}
      {buildingDef.destructible && !isVisitor ? (
        <div className="grid grid-cols-2 gap-1.5 pt-1">
          <AppButton size="xs" onClick={() => tryDuplicateNode(nodeId)}>
            <Copy className="h-3 w-3" />
            <span>复制</span>
          </AppButton>
          <AppButton
            size="xs"
            variant="danger"
            onClick={() => void handleDemolish()}
          >
            <Trash2 className="h-3 w-3" />
            <span>拆除退料</span>
          </AppButton>
        </div>
      ) : null}
    </div>
  );
}

function formatCostCompact(cost: Partial<Record<ItemId, number>>): string {
  return Object.entries(cost)
    .filter(([, amt]) => typeof amt === 'number' && amt > 0)
    .map(([id, amt]) => `${ITEMS_BY_ID[id as ItemId]?.name ?? id}×${amt}`)
    .join(' ');
}

function SelectedEdgeInspector({
  edgeId,
  data,
}: {
  edgeId: string;
  data: EngineeringEdgeData | undefined;
}) {
  const runtime = useEdgeRuntime(edgeId);
  const activeGraph = useGraphStore((s) => s.graphs[s.activeBoardId]);
  const unlockedTechIds = useRuntimeStore((s) => s.global.unlockedTechIds);
  const maxBeltStack = useRuntimeStore((s) => s.global.maxBeltStack);
  const isVisitor = useAuthStore((s) => s.visitorMode.active);

  const currentTier: BeltTier = data?.beltTier ?? 1;
  const maxUnlockedTier = getMaxBeltTier(unlockedTechIds);
  const maxUnlockedSorterTier = getMaxSorterTier(unlockedTechIds);
  const item = runtime?.itemId ? ITEMS_BY_ID[runtime.itemId] : null;
  const isBlocked = Boolean(runtime?.blocked);
  const isMismatch = isBlocked && runtime?.blockedReason === 'mismatch';
  const expectedItem =
    isMismatch && runtime?.expectedItemId
      ? ITEMS_BY_ID[runtime.expectedItemId] ?? null
      : null;
  const isVeinCoupling = data?.isVeinCoupling === true;
  const isUnderground = data?.isUnderground === true;
  const segments = Math.max(1, data?.billedSegments ?? 1);
  const currentSpec = BELT_SPECS[currentTier];

  const edgeObj = activeGraph?.edges.find((e) => e.id === edgeId);
  const sorterEndpoints = edgeObj
    ? resolveEdgeSorterEndpoints(edgeObj, activeGraph?.nodes ?? [])
    : { srcNeedsSorter: false, tgtNeedsSorter: false, count: 0 };
  const sorterCount = runtime?.sorterCount ?? data?.sorterCount ?? sorterEndpoints.count;
  const currentSorterTier: SorterTier =
    runtime?.sorterTier ?? data?.sorterTier ?? currentTier;
  const currentSorterSpec = SORTER_SPECS[currentSorterTier] ?? SORTER_SPECS[1];
  const sorterCapPerMin = runtime?.sorterCapPerMin ?? null;
  const isSorterBottlenecked = Boolean(runtime?.sorterBottlenecked);
  const transitSecPerSeg =
    currentTier === 3 ? 0.1 : currentTier === 2 ? 0.25 : 0.5;
  const transitTotalSec = segments * transitSecPerSeg;

  return (
    <div className="space-y-2.5">
      <div className="space-y-1.5 rounded-[3px] border border-subtle bg-panel p-2">
        <div className="flex items-center gap-2 border-b border-subtle pb-1.5">
          <GameIcon
            kind="building"
            id={isUnderground ? 'underground_tunnel' : currentSpec.iconId}
            size={24}
            alt={currentSpec.name}
            fallbackCode={currentSpec.code}
            fallbackTone={currentSpec.tone}
          />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[12.5px] font-bold text-fg-primary">
              {isVeinCoupling
                ? '矿脉采集耦合'
                : isUnderground
                  ? `${data?.label ?? '地下隧道'} · ${currentSpec.code}`
                  : currentSpec.name}
            </div>
            <div className="text-[10.5px] text-fg-muted tabular-nums">
              {isVeinCoupling
                ? '免建材耦合 · 不限带速'
                : `计费长度 ${segments} 组 · 运力 ${currentSpec.ratePerMin}/m (${currentSpec.ratePerSec}/s)`}
            </div>
          </div>
        </div>

        {isBlocked ? (
          <div className="rounded-[3px] border border-danger/45 border-l-2 border-l-danger bg-danger-soft/50 px-2 py-1 text-[10.5px] leading-snug text-danger">
            {isMismatch
              ? item && expectedItem
                ? `错料：「${item.name}」→ 需「${expectedItem.name}」`
                : expectedItem
                  ? `错料：目标仅收「${expectedItem.name}」`
                  : item
                    ? `错料：目标拒收「${item.name}」`
                    : '错料：上游与目标端口不匹配'
              : '背压堵塞：目标缓冲已满'}
          </div>
        ) : null}

        <KvRow
          label="传输物料"
          value={
            item ? (
              <span className="inline-flex items-center gap-1">
                <GameIcon
                  kind="item"
                  id={item.id}
                  size={13}
                  fallbackCode={item.shortCode}
                  fallbackTone={item.tone}
                />
                <span>{item.name}</span>
              </span>
            ) : (
              '空载'
            )
          }
        />
        <KvRow
          label="实时流量"
          value={
            isVeinCoupling
              ? `${(runtime?.flowRatePerMin ?? 0).toFixed(1)} /m`
              : `${(runtime?.flowRatePerMin ?? 0).toFixed(1)} / ${runtime?.capacityPerMin ?? currentSpec.ratePerMin} /m`
          }
          tone={
            runtime?.blocked
              ? 'red'
              : isSorterBottlenecked
                ? 'orange'
                : 'teal'
          }
        />
        {!isVeinCoupling ? (
          <>
            <KvRow
              label="端口分拣器"
              value={
                isUnderground || sorterCount <= 0 ? (
                  <span className="text-fg-muted">直连槽口 (免爪)</span>
                ) : (
                  <span className="inline-flex items-center gap-1">
                    <span>
                      {currentSorterSpec.shortLabel} ×{sorterCount}
                      {sorterCapPerMin !== null
                        ? ` (上限 ${sorterCapPerMin}/m)`
                        : ''}
                    </span>
                    {isSorterBottlenecked ? (
                      <StateTag tone="orange">爪限瓶颈</StateTag>
                    ) : null}
                  </span>
                )
              }
              tone={
                isUnderground || sorterCount <= 0
                  ? 'muted'
                  : isSorterBottlenecked
                    ? 'orange'
                    : currentSorterSpec.tone
              }
            />
            <KvRow
              label="单程渡越 / 在途"
              value={
                runtime?.inFlightAmount !== undefined && runtime.inFlightAmount > 0
                  ? `${transitTotalSec.toFixed(1)}s · 在途 ${runtime.inFlightAmount.toFixed(1)} 件`
                  : `${transitTotalSec.toFixed(1)}s (${segments} 组)`
              }
              tone="muted"
            />
          </>
        ) : null}
        {!isVeinCoupling && ((runtime?.stackLayers ?? 1) > 1 || (runtime?.sprayLevel ?? 0) > 0) ? (
          <div className="flex flex-wrap items-center gap-1 pt-0.5">
            {(runtime?.stackLayers ?? 1) > 1 ? (
              <StateTag tone="blue">
                集装 ×{runtime?.stackLayers} 层
              </StateTag>
            ) : null}
            {runtime?.sprayLevel === 1 ||
            runtime?.sprayLevel === 2 ||
            runtime?.sprayLevel === 3 ? (
              <StateTag tone="orange">
                增产喷涂 Mk.{PROLIFERATOR_ROMAN[runtime.sprayLevel]}
              </StateTag>
            ) : null}
          </div>
        ) : null}
        {!isVeinCoupling ? (
          <SegmentedBar
            value={runtime?.utilization ?? 0}
            tone={
              runtime?.blocked
                ? 'red'
                : (runtime?.utilization ?? 0) > 0.92
                  ? 'orange'
                  : 'teal'
            }
            className="pt-1"
          />
        ) : null}
      </div>

      {!isVeinCoupling && !isVisitor ? (
        <AppButton
          size="xs"
          variant={
            (runtime?.inFlightAmount ?? 0) > 0 && isMismatch
              ? 'primary'
              : 'default'
          }
          disabled={!item || (runtime?.inFlightAmount ?? 0) <= 0}
          onClick={() => extractEdgeCargoToBackpack(edgeId)}
          className="w-full justify-between"
        >
          <span className="inline-flex items-center gap-1.5">
            <PackageOpen className="h-3 w-3 text-teal" />
            <span>一键取出在途物料</span>
          </span>
          <span className="text-[9.5px] text-fg-muted tabular-nums">
            {item && (runtime?.inFlightAmount ?? 0) > 0
              ? `${item.name} ×${Math.floor(runtime?.inFlightAmount ?? 0) > 0 ? Math.floor(runtime?.inFlightAmount ?? 0) : (runtime?.inFlightAmount ?? 0).toFixed(1)}`
              : '无在途物料'}
          </span>
        </AppButton>
      ) : null}

      {!isVeinCoupling ? (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[10.5px] text-fg-muted">
            <span>升级 / 切换传送带等级</span>
            <span className="tabular-nums">{segments} 组</span>
          </div>
          <div className="space-y-1">
            {BELT_TIER_LIST.map((spec) => {
              const unlocked = spec.tier <= maxUnlockedTier;
              const reqTech = TECH_BY_ID[spec.requiredTechId];
              const isCurrent = currentTier === spec.tier;
              const { spend, refund } = computeBeltTransitionDelta(
                currentTier,
                spec.tier,
                segments,
              );
              const spendLabel = formatCostCompact(spend);
              const refundLabel = formatCostCompact(refund);

              return (
                <AppButton
                  key={spec.tier}
                  size="xs"
                  active={isCurrent}
                  disabled={isVisitor || !unlocked || isCurrent}
                  onClick={() => tryUpgradeEdgeBeltTier(edgeId, spec.tier)}
                  className="h-auto w-full flex-col items-stretch gap-0.5 py-1.5"
                >
                  <div className="flex w-full items-center justify-between gap-1">
                    <span className="inline-flex items-center gap-1.5">
                      <GameIcon
                        kind="building"
                        id={spec.iconId}
                        size={14}
                        alt={spec.name}
                        fallbackCode={spec.code}
                        fallbackTone={unlocked ? spec.tone : 'muted'}
                      />
                      <span>{spec.name}</span>
                    </span>
                    <span className="text-[10px] text-fg-muted tabular-nums">
                      {unlocked ? `${spec.ratePerMin}/m` : `需 ${reqTech.name}`}
                    </span>
                  </div>
                  {unlocked && !isCurrent && (spendLabel || refundLabel) ? (
                    <div className="flex w-full justify-between text-[9.5px] tabular-nums">
                      <span className="text-fg-muted">
                        {spendLabel ? '补差价' : '降级退料'}
                      </span>
                      <span className={spendLabel ? 'text-amber' : 'text-teal'}>
                        {spendLabel ? `-${spendLabel}` : `+${refundLabel}`}
                      </span>
                    </div>
                  ) : null}
                </AppButton>
              );
            })}
          </div>
        </div>
      ) : null}

      {!isVeinCoupling && !isUnderground && sorterCount > 0 ? (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[10.5px] text-fg-muted">
            <span>升级 / 切换端口分拣器</span>
            <span className="tabular-nums">共 {sorterCount} 只端口爪</span>
          </div>
          <div className="space-y-1">
            {SORTER_TIER_LIST.map((spec) => {
              const unlocked = spec.tier <= maxUnlockedSorterTier;
              const reqTech = TECH_BY_ID[spec.requiredTechId];
              const isCurrent = currentSorterTier === spec.tier;
              const { spend, refund } = computeSorterTransitionDelta(
                currentSorterTier,
                spec.tier,
                sorterCount,
              );
              const spendLabel = formatCostCompact(spend);
              const refundLabel =
                data?.sorterPaidCost !== undefined
                  ? formatCostCompact(refund)
                  : '';
              const effRate = spec.scalesWithStack
                ? spec.ratePerMin * maxBeltStack
                : spec.ratePerMin;

              return (
                <AppButton
                  key={spec.tier}
                  size="xs"
                  active={isCurrent}
                  disabled={isVisitor || !unlocked || isCurrent}
                  onClick={() => tryUpgradeEdgeSorterTier(edgeId, spec.tier)}
                  className="h-auto w-full flex-col items-stretch gap-0.5 py-1.5"
                >
                  <div className="flex w-full items-center justify-between gap-1">
                    <span className="inline-flex items-center gap-1.5">
                      <GameIcon
                        kind="item"
                        id={getSorterItemId(spec.tier)}
                        size={16}
                        alt={spec.name}
                        fallbackCode={spec.code}
                        fallbackTone={unlocked ? spec.tone : 'muted'}
                      />
                      <StateTag tone={unlocked ? spec.tone : 'muted'}>
                        {spec.code}
                      </StateTag>
                      <span>{spec.shortLabel}</span>
                    </span>
                    <span className="text-[10px] text-fg-muted tabular-nums">
                      {unlocked
                        ? `${effRate}/m${spec.hasDistanceDecay ? ' (远口÷2/÷3)' : ' (免衰减)'}`
                        : `需 ${reqTech.name}`}
                    </span>
                  </div>
                  {unlocked && !isCurrent && (spendLabel || refundLabel) ? (
                    <div className="flex w-full justify-between text-[9.5px] tabular-nums">
                      <span className="text-fg-muted">
                        {spendLabel ? `补差价 (${sorterCount} 只)` : '降级退料'}
                      </span>
                      <span className={spendLabel ? 'text-amber' : 'text-teal'}>
                        {spendLabel ? `-${spendLabel}` : `+${refundLabel}`}
                      </span>
                    </div>
                  ) : null}
                </AppButton>
              );
            })}
          </div>
        </div>
      ) : null}

      {!isVeinCoupling && !isUnderground && !isVisitor ? (
        <AppButton
          size="xs"
          variant="default"
          onClick={() => tryConvertEdgeToTunnel(edgeId)}
          className="w-full justify-between"
        >
          <span className="inline-flex items-center gap-1.5">
            <ArrowDownUp className="h-3 w-3 text-sky" />
            <span>转为地下隧道跨线</span>
          </span>
          <span className="text-[9.5px] text-fg-muted tabular-nums">
            {formatCostCompact(BUILDINGS_BY_ID.underground_tunnel.buildCost)}
          </span>
        </AppButton>
      ) : null}

      {!isVisitor ? (
        <AppButton
          size="xs"
          variant="danger"
          onClick={() => {
            if (demolishEdgeWithRefund(edgeId)) {
              toast.warning(
                isUnderground
                  ? '已拆除整对地下隧道并全额退料'
                  : '已拆除传送带并全额退还材料',
              );
            }
          }}
          className="w-full"
        >
          <Trash2 className="h-3 w-3" />
          <span>
            {isUnderground
              ? '拆除整对地下隧道 (全额退料)'
              : '拆除该传送带 (全额退料)'}
          </span>
        </AppButton>
      ) : null}
    </div>
  );
}

export function RightTelemetrySidebar() {
  const global = useRuntimeStore((s) => s.global);
  const nodesById = useRuntimeStore((s) => s.nodesById);

  const selectedNodeId = useGraphStore((s) => s.selectedNodeId);
  const selectedEdgeId = useGraphStore((s) => s.selectedEdgeId);
  const setSelectedNodeId = useGraphStore((s) => s.setSelectedNodeId);
  const boards = useGraphStore((s) => s.boards);
  const activeBoardId = useGraphStore((s) => s.activeBoardId);
  const revision = useGraphStore((s) => s.revision);
  const activeBoard = useMemo(
    () => boards.find((b) => b.id === activeBoardId),
    [boards, activeBoardId],
  );
  const activeGraph = useMemo(
    () => useGraphStore.getState().graphs[activeBoardId],
    [activeBoardId, revision, selectedNodeId, selectedEdgeId],
  );

  const selectedNode = useMemo(() => {
    if (!selectedNodeId || !activeGraph) return undefined;
    return getNodeSpatialIndex(activeGraph.nodes).nodeById.get(selectedNodeId);
  }, [activeGraph, selectedNodeId]);
  const selectedEdge = useMemo(() => {
    if (!selectedEdgeId || !activeGraph) return undefined;
    return activeGraph.edges.find((e) => e.id === selectedEdgeId);
  }, [activeGraph, selectedEdgeId]);

  const bottlenecks = useMemo(() => {
    if (selectedNode || selectedEdge || !activeGraph) return [];
    const out: typeof activeGraph.nodes = [];
    for (let i = 0; i < activeGraph.nodes.length && out.length < 5; i++) {
      const n = activeGraph.nodes[i];
      const st = nodesById[n.id]?.status;
      if (st === 'BLOCKED' || st === 'STARVED' || st === 'LOW_PWR') {
        out.push(n);
      }
    }
    return out;
  }, [activeGraph, nodesById, selectedEdge, selectedNode]);

  return (
    <aside
      data-tour="right-inspector"
      className="flex h-full w-[306px] shrink-0 flex-col gap-3 overflow-y-auto border-l border-subtle bg-panel p-3"
    >
      {/* Node / Edge Inspector */}
      <ModuleBox
        title="INSPECTOR // 节点与连线配置"
        status={
          selectedNode ? (
            <span className="text-[10.5px] font-bold text-amber">
              #{BUILDINGS_BY_ID[selectedNode.data.buildingId].code}
            </span>
          ) : selectedEdge ? (
            <span className="text-[10.5px] font-bold text-sky">BELT</span>
          ) : (
            <span className="text-[10px] text-fg-muted">OVERVIEW</span>
          )
        }
      >
        {selectedNode && selectedNodeId ? (
          <SelectedNodeInspector
            key={selectedNodeId}
            nodeId={selectedNodeId}
            data={selectedNode.data}
          />
        ) : selectedEdge && selectedEdgeId ? (
          <SelectedEdgeInspector edgeId={selectedEdgeId} data={selectedEdge.data} />
        ) : (
          <div className="space-y-2">
            <KvRow
              label="当前星球"
              value={activeBoard ? `[${activeBoard.code}] ${activeBoard.name}` : '--'}
              tone="teal"
            />
            <KvRow
              label="拓扑规模"
              value={`${global.nodeCount} 节点 / ${global.edgeCount} 传送带`}
            />

            {/* Building Materials Summary */}
            <div className="space-y-1 border-t border-subtle pt-1.5">
              <div className="flex items-center justify-between text-[11.5px] font-semibold text-fg-muted tabular-nums">
                <span>背包核心建材</span>
                <span className="text-teal">
                  {global.backpackUsedSlots}/{global.backpackSlotLimit} 格
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {BUILDING_MATERIAL_IDS.map((mId) => {
                  const item = ITEMS_BY_ID[mId];
                  return (
                    <div
                      key={mId}
                      className="flex items-center justify-between rounded-[2px] border border-subtle bg-panel px-2 py-1 text-[12px] tabular-nums"
                    >
                      <span className="inline-flex items-center gap-1.5 text-fg-secondary">
                        <GameIcon
                          kind="item"
                          id={mId}
                          size={14}
                          fallbackCode={item.shortCode}
                          fallbackTone={item.tone}
                        />
                        {item.name}
                      </span>
                      <span className="font-semibold text-fg-primary">
                        {global.materials[mId] ?? 0}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Bottleneck Alerts */}
            {bottlenecks.length > 0 ? (
              <div className="space-y-1 border-t border-subtle pt-1.5">
                <div className="flex items-center gap-1 text-[10px] font-semibold text-amber">
                  <AlertTriangle className="h-3 w-3" />
                  <span>产线告警 ({bottlenecks.length})</span>
                </div>
                {bottlenecks.map((n) => {
                  const st = nodesById[n.id]?.status ?? 'IDLE';
                  return (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => setSelectedNodeId(n.id)}
                      className="flex w-full cursor-pointer items-center justify-between rounded-[2px] border border-subtle bg-panel px-2 py-1 text-left text-[10.5px] hover:border-teal"
                    >
                      <span className="truncate text-fg-primary">
                        {n.data.label}
                      </span>
                      <StateTag tone={st === 'BLOCKED' ? 'red' : 'orange'}>
                        {st}
                      </StateTag>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        )}
      </ModuleBox>
    </aside>
  );
}
