import { useUpdateNodeInternals, type Node, type NodeProps } from '@xyflow/react';
import {
  ArrowDownCircle,
  ArrowRight,
  ArrowUpCircle,
  ArrowUpFromLine,
  ChevronDown,
  Copy,
  LayoutGrid,
  PackageOpen,
  Pickaxe,
  Plane,
  Power,
  Rocket,
  RotateCw,
  Trash2,
} from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StorageContentsDialog } from '@/app/components/StorageContentsDialog';
import { StorageTransferDialog } from '@/app/components/StorageTransferDialog';
import { RecipePickerPopover } from '@/components/RecipePickerPopover';
import {
  AppButton,
  AppContextMenu,
  AppPopover,
  AppTooltip,
  GameIcon,
  KvRow,
  StateTag,
  toast,
  useConfirm,
  type AppMenuEntry,
} from '@/components/ui';
import {
  BUILDINGS_BY_ID,
  getNextBuildingTier,
  getPrevBuildingTier,
} from '@/data/buildings';
import {
  ITEMS_BY_ID,
  SOLID_ORE_IDS,
  calcStorageCapacityMetrics,
  getPrimaryStoredItemId,
  getStorageSlotsPerStack,
  type ItemId,
} from '@/data/items';
import { getNodePorts, getStoragePortOutFilter } from '@/data/ports';
import { RECIPES_BY_ID, getRecipesForBuilding } from '@/data/recipes';
import { isFixedTerrainBuilding } from '@/data/starterPlanet';
import {
  TECH_BY_ID,
  getMiningBonusMultiplier,
  getRequiredTechForBuilding,
  getUnlockedBuildings,
  getUnlockedRecipes,
  isReceiverPhotonUnlocked,
} from '@/data/techTree';
import type { EngineNodeStatus } from '@/engine/protocol';
import { cn } from '@/lib/cn';
import {
  demolishNodeWithRefund,
  handMineResource,
  setNodeProliferatorMode,
  tryBatchRotateNodes,
  tryDuplicateNode,
  tryUpdateNodeConfig,
  tryUpgradeNodeBuilding,
} from '@/services/factoryActions';
import {
  useAuthStore,
  useGraphStore,
  useNodeRuntime,
  useRuntimeStore,
} from '@/stores';
import type {
  FactoryNodeData,
  ProliferatorMode,
  ProliferatorTier,
  SemanticTone,
} from '@/types';
import { useCanvasNodeLod } from '../CanvasLodContext';
import { getEdgeTopologyIndex } from '../beltGeometry';
import { EngineeringHandle } from '../components/EngineeringHandle';
import {
  EngineeringNodeShell,
  NODE_TIER_SPECS,
  getBuildingSizeTier,
  type VerticalStackMeterSpec,
} from '../components/EngineeringNodeShell';
import { estimateNodeSize } from '../layoutCollision';
import {
  getRotationSpec,
  normalizeNodeRotation,
} from '../rotation';
import { useCanvasInteractionStore } from '../useCanvasInteractionStore';

const TONE_TEXT_CLASS: Record<SemanticTone, string> = {
  teal: 'text-teal',
  blue: 'text-sky',
  orange: 'text-amber',
  red: 'text-danger',
  purple: 'text-quantum',
  muted: 'text-fg-muted',
};

const RESEARCH_MATRIX_CHANNELS: ReadonlyArray<{
  id: ItemId;
  handleId: string;
  name: string;
  shortLabel: string;
  code: string;
  tone: SemanticTone;
  colorVar: string;
  softVar: string;
}> = [
  { id: 'em_matrix', handleId: 'in-0', name: '电磁矩阵', shortLabel: '蓝糖', code: 'EM', tone: 'blue', colorVar: 'var(--matrix-blue)', softVar: 'var(--matrix-blue-soft)' },
  { id: 'energy_matrix', handleId: 'in-1', name: '能量矩阵', shortLabel: '红糖', code: 'EN', tone: 'red', colorVar: 'var(--matrix-red)', softVar: 'var(--matrix-red-soft)' },
  { id: 'structure_matrix', handleId: 'in-2', name: '结构矩阵', shortLabel: '黄糖', code: 'YLW', tone: 'orange', colorVar: 'var(--matrix-yellow)', softVar: 'var(--matrix-yellow-soft)' },
  { id: 'information_matrix', handleId: 'in-3', name: '信息矩阵', shortLabel: '紫糖', code: 'PRP', tone: 'purple', colorVar: 'var(--matrix-purple)', softVar: 'var(--matrix-purple-soft)' },
  { id: 'gravity_matrix', handleId: 'in-4', name: '引力矩阵', shortLabel: '绿糖', code: 'GRN', tone: 'teal', colorVar: 'var(--matrix-green)', softVar: 'var(--matrix-green-soft)' },
  { id: 'universe_matrix', handleId: 'in-5', name: '宇宙矩阵', shortLabel: '白糖', code: 'WHT', tone: 'blue', colorVar: 'var(--matrix-white)', softVar: 'var(--matrix-white-soft)' },
];

function resolveStatusTone(
  status: EngineNodeStatus,
  fallback: SemanticTone,
): SemanticTone {
  switch (status) {
    case 'BLOCKED':
    case 'HALT':
      return 'red';
    case 'STARVED':
    case 'LOW_PWR':
    case 'FIRING':
      return 'orange';
    case 'IDLE':
      return 'muted';
    case 'SYNC':
      return 'blue';
    case 'RUN':
    default:
      return fallback;
  }
}

function resolveFaultTone(status: EngineNodeStatus): 'none' | 'red' | 'orange' {
  if (status === 'BLOCKED' || status === 'HALT') return 'red';
  if (status === 'STARVED' || status === 'LOW_PWR') return 'orange';
  return 'none';
}

function formatStatusLabel(status: EngineNodeStatus): string {
  switch (status) {
    case 'LOW_PWR':
      return 'LOW-PWR';
    default:
      return status;
  }
}

function formatPowerKw(kw: number): string {
  if (Math.abs(kw) >= 1000) {
    const sign = kw > 0 ? '+' : '';
    return `${sign}${(kw / 1000).toFixed(2)} MW`;
  }
  const sign = kw > 0 ? '+' : '';
  return `${sign}${Math.round(kw)} kW`;
}

function formatSplitterMode(mode?: FactoryNodeData['splitterMode']): string {
  switch (mode) {
    case 'top_priority':
      return '上口优先';
    case 'bottom_priority':
      return '下口优先';
    case 'even':
    default:
      return '双口均分';
  }
}

function formatSplitterInputPriority(
  priority?: FactoryNodeData['splitterInputPriority'],
): string {
  switch (priority) {
    case 'top_priority':
      return '上入口优先';
    case 'bottom_priority':
      return '下入口优先';
    case 'balanced':
    default:
      return '均衡进料';
  }
}

function formatSprayCoaterTier(tier?: ProliferatorTier): {
  label: string;
  tone: SemanticTone;
} {
  switch (tier) {
    case 3:
      return { label: 'Mk.III (+25%/+100%)', tone: 'blue' };
    case 2:
      return { label: 'Mk.II (+20%/+50%)', tone: 'teal' };
    case 1:
      return { label: 'Mk.I (+12.5%/+25%)', tone: 'orange' };
    case 0:
    default:
      return { label: '未装填（直通）', tone: 'muted' };
  }
}

function getSprayLevelDisplay(tier?: ProliferatorTier): {
  code: string;
  tone: SemanticTone;
  extraText: string;
  speedText: string;
} {
  switch (tier) {
    case 3:
      return {
        code: 'Mk.III',
        tone: 'blue',
        extraText: '+25% 额外',
        speedText: '×2.0 加速',
      };
    case 2:
      return {
        code: 'Mk.II',
        tone: 'teal',
        extraText: '+20% 额外',
        speedText: '×1.5 加速',
      };
    case 1:
      return {
        code: 'Mk.I',
        tone: 'orange',
        extraText: '+12.5% 额外',
        speedText: '×1.25 加速',
      };
    case 0:
    default:
      return {
        code: '未喷涂',
        tone: 'muted',
        extraText: '',
        speedText: '',
      };
  }
}

function formatLogisticsModeCode(mode?: 'supply' | 'demand' | 'storage'): {
  label: string;
  className: string;
} {
  switch (mode) {
    case 'supply':
      return { label: '供', className: 'border-teal/50 bg-teal-soft text-teal' };
    case 'demand':
      return { label: '需', className: 'border-amber/50 bg-amber-soft text-amber' };
    case 'storage':
    default:
      return { label: '存', className: 'border-subtle bg-cell text-fg-muted' };
  }
}

function formatCompactStock(val: number): string {
  const n = Math.floor(val);
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

export const FactoryNode = memo(function FactoryNode({
  id,
  data,
  selected,
}: NodeProps<Node<FactoryNodeData>>) {
  const nodeLod = useCanvasNodeLod();
  const runtime = useNodeRuntime(id);
  const isDragConflicting = useCanvasInteractionStore((s) =>
    s.conflictingNodeIds.has(id),
  );
  const isVisitor = useAuthStore((s) => s.visitorMode.active);
  const unlockedTechIds = useRuntimeStore((s) => s.global.unlockedTechIds);
  const maxBeltStack = useRuntimeStore((s) => s.global.maxBeltStack);
  const activeTechId = useRuntimeStore((s) => s.global.activeTechId);
  const queuedCount = useRuntimeStore((s) => s.global.researchQueue?.length ?? 0);
  const confirm = useConfirm();
  const updateNodeInternals = useUpdateNodeInternals();
  const [recipePickerOpen, setRecipePickerOpen] = useState(false);
  const [prolifPopoverOpen, setProlifPopoverOpen] = useState(false);
  const [storageContentsOpen, setStorageContentsOpen] = useState(false);
  const [storageTransferOpen, setStorageTransferOpen] = useState(false);
  const [storageTransferInitialTab, setStorageTransferInitialTab] = useState<
    'withdraw' | 'deposit'
  >('withdraw');
  const [minePulse, setMinePulse] = useState(0);

  const connMask = useGraphStore((s) => {
    const edges = s.graphs[s.activeBoardId]?.edges;
    if (!edges || edges.length === 0) return 0;
    return getEdgeTopologyIndex(edges).connectedMaskByNodeId.get(id) ?? 0;
  });
  const hasInputConnected = (connMask & 1) !== 0;
  const hasOutputConnected = (connMask & 2) !== 0;

  const buildingDef = BUILDINGS_BY_ID[data.buildingId];
  const sizeTier = getBuildingSizeTier(data.buildingId);
  const tierSpec = NODE_TIER_SPECS[sizeTier];
  const ports = getNodePorts(data);
  const rotation = normalizeNodeRotation(data.rotation);
  const rotationSpec = getRotationSpec(rotation);
  const canRotate = ports.inputs.length > 0 || ports.outputs.length > 0;

  const isStorageWithDynamicStrips =
    data.buildingId === 'storage_mk1' || data.buildingId === 'storage_mk2';
  const storageDynamicStripSig = isStorageWithDynamicStrips
    ? `${(runtime?.botCount ?? data.botCount ?? 0) > 0 ? 1 : 0}|${data.storageSyncMaterials ? 1 : 0}|${data.storageRecycleOverflow ? 1 : 0}|${data.boxLogisticsMode && data.boxLogisticsMode !== 'none' && data.boxLogisticsItem ? 1 : 0}`
    : '';
  const portLayoutSig = `${data.buildingId}|${rotation}|${ports.inputs.length}|${ports.outputs.length}|${ports.inputs[0]?.id ?? ''}|${ports.outputs[0]?.id ?? ''}|${storageDynamicStripSig}`;
  const prevPortSigRef = useRef<string | null>(null);

  useEffect(() => {
    if (
      prevPortSigRef.current !== null &&
      prevPortSigRef.current !== portLayoutSig
    ) {
      updateNodeInternals(id);
    }
    prevPortSigRef.current = portLayoutSig;
  }, [id, portLayoutSig, updateNodeInternals]);

  const status: EngineNodeStatus =
    runtime?.status ?? (data.enabled ? 'IDLE' : 'HALT');
  const isMonitorAlarm =
    data.buildingId === 'traffic_monitor' && Boolean(runtime?.monitorAlarm);
  const isSolidOreVein =
    data.buildingId === 'ore_vein' &&
    SOLID_ORE_IDS.includes(data.veinResource ?? 'iron_ore');
  const veinRemaining = isSolidOreVein
    ? (runtime?.veinRemaining ?? data.veinReserve)
    : undefined;
  const isVeinDepleted =
    isSolidOreVein && veinRemaining !== undefined && veinRemaining <= 0.01;
  const isMagmaFissure = data.buildingId === 'magma_fissure';

  const statusTone: SemanticTone = isMonitorAlarm || isVeinDepleted
    ? 'red'
    : isMagmaFissure
      ? hasOutputConnected
        ? 'blue'
        : 'orange'
      : resolveStatusTone(status, buildingDef.accent);
  const baseFaultTone = resolveFaultTone(status);
  const faultTone: 'none' | 'red' | 'orange' =
    isMonitorAlarm || isVeinDepleted
      ? 'red'
      : baseFaultTone !== 'none'
        ? baseFaultTone
        : runtime?.warpStarved
          ? 'orange'
          : 'none';
  const displayStatusLabel = isMonitorAlarm
    ? 'ALARM'
    : isVeinDepleted
      ? 'DEPLETED'
      : isMagmaFissure
        ? hasOutputConnected
          ? 'SYNC'
          : 'SRC'
        : formatStatusLabel(status);
  const bufferRatio = runtime?.bufferRatio ?? 0;
  const loadRatioPct = Math.round(
    Math.max(0, Math.min(1, runtime?.loadRatio ?? 0)) * 100,
  );
  const throughput = runtime?.throughputPerMin ?? 0;
  const isRuntimeDrivenGenerator =
    data.buildingId === 'geothermal_power_plant' ||
    data.buildingId === 'thermal_power_plant' ||
    data.buildingId === 'mini_fusion_plant' ||
    data.buildingId === 'artificial_star' ||
    data.buildingId === 'ray_receiver';
  const powerKw =
    runtime?.powerKw ??
    (isRuntimeDrivenGenerator ? 0 : buildingDef.powerKw * (data.stackCount || 1));
  const stackCount = Math.max(1, data.stackCount || 1);
  const isLogisticsStation =
    data.buildingId === 'planetary_logistics_station' ||
    data.buildingId === 'interstellar_logistics_station';
  const isLowPowerStandby = Boolean(
    runtime?.standby && buildingDef.powerKw < 0 && !isLogisticsStation,
  );
  const activeSprayLevel: ProliferatorTier = runtime?.sprayLevel ?? 0;
  const sprayDisplay = getSprayLevelDisplay(activeSprayLevel);
  const isEnergySprayFacility =
    data.buildingId === 'thermal_power_plant' ||
    data.buildingId === 'mini_fusion_plant' ||
    data.buildingId === 'artificial_star' ||
    data.buildingId === 'energy_exchanger' ||
    data.buildingId === 'ray_receiver';
  const minerOverclockRatio =
    data.buildingId === 'miner_mk2'
      ? Math.max(1, Math.min(3, data.minerOverclockRatio ?? 1))
      : 1;
  const minerDirectSupply =
    data.buildingId === 'miner_mk2' && data.minerDirectSupply !== false;

  const buildingRecipes = useMemo(
    () => getRecipesForBuilding(data.buildingId),
    [data.buildingId],
  );
  const unlockedRecipes = useMemo(
    () => (recipePickerOpen ? getUnlockedRecipes(unlockedTechIds) : null),
    [recipePickerOpen, unlockedTechIds],
  );

  const isMatrixLab =
    data.buildingId === 'matrix_lab' || data.buildingId === 'matrix_lab_mk2';
  const isRecipeMachine =
    buildingRecipes.length > 0 && !(isMatrixLab && data.labMode === 'research');
  const activeRecipe = data.recipeId ? RECIPES_BY_ID[data.recipeId] : undefined;
  const isProliferatableNode =
    buildingDef.stackKind === 'processor' || isMatrixLab;
  const showProliferatorInfo =
    isProliferatableNode &&
    (unlockedTechIds.includes('proliferator_tech_1') || activeSprayLevel > 0);
  const isProliferatorSpeedupOnly =
    data.buildingId === 'fractionator' ||
    (!(isMatrixLab && data.labMode === 'research') &&
      Boolean(activeRecipe?.speedupOnly));
  const effectiveProlifMode: ProliferatorMode = isProliferatorSpeedupOnly
    ? 'speedup'
    : (data.proliferatorMode ?? 'extra');

  const getMenuItems = useCallback((): AppMenuEntry[] => {
    const unlockedBuildings = getUnlockedBuildings(unlockedTechIds);
    const code =
      data.buildingId === 'blueprint_module'
        ? (data.blueprint?.code ?? 'MOD')
        : buildingDef.code;

    const canInspectStorage =
      data.buildingId === 'storage_mk1' ||
      data.buildingId === 'storage_mk2' ||
      data.buildingId === 'fluid_tank' ||
      data.buildingId === 'planetary_logistics_station' ||
      data.buildingId === 'interstellar_logistics_station' ||
      data.buildingId === 'orbital_collector';

    if (isVisitor) {
      const visitorEntries: AppMenuEntry[] = [
        { type: 'label', id: 'hdr', label: `READ-ONLY // ${code}` },
      ];
      if (canInspectStorage) {
        visitorEntries.push({
          id: 'storage-contents',
          label: '查看仓内内容',
          icon: <LayoutGrid className="h-3.5 w-3.5 text-sky" />,
          onSelect: () => setStorageContentsOpen(true),
        });
      }
      visitorEntries.push({
        id: 'inspect',
        label: '在检视面板查看详情',
        onSelect: () => useGraphStore.getState().setSelectedNodeId(id),
      });
      return visitorEntries;
    }

    const entries: AppMenuEntry[] = [
      { type: 'label', id: 'hdr', label: `UNIT // ${code}` },
    ];

    if (canInspectStorage) {
      entries.push({
        id: 'storage-contents',
        label: '查看仓内内容',
        icon: <LayoutGrid className="h-3.5 w-3.5 text-sky" />,
        onSelect: () => setStorageContentsOpen(true),
      });
      entries.push({
        id: 'storage-transfer',
        label: '取出材料到背包 / 存取',
        icon: <ArrowUpFromLine className="h-3.5 w-3.5 text-teal" />,
        onSelect: () => {
          setStorageTransferInitialTab('withdraw');
          setStorageTransferOpen(true);
        },
      });
    }

    const nextTierId = getNextBuildingTier(data.buildingId);
    const prevTierId = getPrevBuildingTier(data.buildingId);
    if (nextTierId) {
      const nextDef = BUILDINGS_BY_ID[nextTierId];
      const nextUnlocked = unlockedBuildings.has(nextTierId);
      const reqTech = !nextUnlocked
        ? getRequiredTechForBuilding(nextTierId)
        : undefined;
      entries.push({
        id: 'upgrade-tier',
        label: nextUnlocked
          ? `⬆ 升级至 ${nextDef.name}`
          : `⬆ 升级至 ${nextDef.name} (需: ${reqTech?.name ?? '前置科技'})`,
        icon: <ArrowUpCircle className="h-3.5 w-3.5 text-teal" />,
        disabled: !nextUnlocked,
        onSelect: () => {
          tryUpgradeNodeBuilding(id, nextTierId);
        },
      });
    }
    if (prevTierId) {
      const prevDef = BUILDINGS_BY_ID[prevTierId];
      const prevUnlocked = unlockedBuildings.has(prevTierId);
      entries.push({
        id: 'downgrade-tier',
        label: `⬇ 降级至 ${prevDef.name}`,
        icon: <ArrowDownCircle className="h-3.5 w-3.5 text-amber" />,
        disabled: !prevUnlocked,
        onSelect: () => {
          tryUpgradeNodeBuilding(id, prevTierId);
        },
      });
    }

    if (data.buildingId === 'underground_tunnel' && data.tunnelPairId) {
      entries.push({
        id: 'jump-tunnel-pair',
        label:
          data.tunnelRole === 'exit' ? '选中配对入地口' : '选中配对出地口',
        icon: <ArrowRight className="h-3.5 w-3.5 text-sky" />,
        onSelect: () =>
          useGraphStore.getState().setSelectedNodeId(data.tunnelPairId!),
      });
    }

    if (canRotate) {
      entries.push({
        id: 'rotate',
        label: `顺时针旋转 90° (${rotationSpec.shortLabel})`,
        icon: <RotateCw className="h-3.5 w-3.5 text-teal" />,
        shortcut: 'R',
        onSelect: () => {
          tryBatchRotateNodes([id], true);
        },
      });
    }

    if (buildingDef.destructible) {
      entries.push({
        id: 'duplicate',
        label: '复制节点',
        icon: <Copy className="h-3.5 w-3.5" />,
        shortcut: 'Ctrl+D',
        onSelect: () => {
          tryDuplicateNode(id);
        },
      });
    }

    if (data.buildingId !== 'ore_vein' && data.buildingId !== 'magma_fissure') {
      entries.push({
        id: 'toggle',
        label: data.enabled ? '停机休眠 (HALT)' : '启动运行 (RUN)',
        icon: <Power className="h-3.5 w-3.5" />,
        shortcut: 'Space',
        onSelect: () => {
          if (tryUpdateNodeConfig(id, { enabled: !data.enabled })) {
            toast.info(data.enabled ? '设施已停机' : '设施已启动', {
              description: data.label,
            });
          }
        },
      });
    }

    if (data.buildingId === 'blueprint_module' && data.blueprint) {
      entries.push({
        id: 'unpack',
        label: '拆解展开子模块',
        icon: <PackageOpen className="h-3.5 w-3.5 text-quantum" />,
        onSelect: () => {
          const ok = useGraphStore.getState().unpackBlueprintNode(id);
          if (ok) {
            toast.success('已展开封装子模块', { description: data.label });
          }
        },
      });
    }

    if (buildingDef.destructible) {
      entries.push({ type: 'separator', id: 'sep-1' });
      entries.push({
        id: 'delete',
        label: '拆除设施 (100%退还建材)',
        icon: <Trash2 className="h-3.5 w-3.5" />,
        shortcut: 'Del',
        danger: true,
        onSelect: () => {
          void confirm({
            title: 'DEMOLISH UNIT',
            subtitle: '确认拆除设施',
            tone: 'danger',
            confirmText: '确认拆除',
            message: `确定拆除 [${code}] ${data.label} 及其关联传送带吗？建造消耗的基础建材将全额退回库存。`,
          }).then((ok) => {
            if (ok && demolishNodeWithRefund(id)) {
              toast.warning('已拆除设施并退还建材', {
                description: data.label,
              });
            }
          });
        },
      });
    }

    return entries;
  }, [
    buildingDef.code,
    buildingDef.destructible,
    canRotate,
    confirm,
    data.blueprint,
    data.buildingId,
    data.enabled,
    data.label,
    data.tunnelPairId,
    data.tunnelRole,
    id,
    isVisitor,
    rotationSpec.shortLabel,
    unlockedTechIds,
  ]);

  const handles = (
    <>
      {ports.inputs.map((port, idx) => (
        <EngineeringHandle
          key={port.id}
          nodeId={id}
          id={port.id}
          direction="in"
          position={rotationSpec.inputPosition}
          portIndex={idx}
          portTotal={ports.inputs.length}
          nodeWidthPx={tierSpec.widthPx}
          title={`输入口 (${rotationSpec.inputSideLabel}): ${port.label}`}
        />
      ))}
      {ports.outputs.map((port, idx) => (
        <EngineeringHandle
          key={port.id}
          nodeId={id}
          id={port.id}
          direction="out"
          position={rotationSpec.outputPosition}
          portIndex={idx}
          portTotal={ports.outputs.length}
          nodeWidthPx={tierSpec.widthPx}
          title={`输出口 (${rotationSpec.outputSideLabel}): ${port.label}`}
        />
      ))}
    </>
  );

  const shellCode =
    data.buildingId === 'blueprint_module'
      ? (data.blueprint?.code ?? 'MOD')
      : buildingDef.code;
  const displayTitle = data.label.replace('储物仓 / 缓冲罐', '储物仓');

  // Derived per-category telemetry
  const isSlotStorageNode =
    data.buildingId === 'storage_mk1' ||
    data.buildingId === 'storage_mk2' ||
    data.buildingId === 'fluid_tank';
  const storageUsedSlots = runtime?.storageUsedSlots ?? 0;
  const storageSlotLimit = isSlotStorageNode
    ? getStorageSlotsPerStack(data.buildingId) * stackCount
    : (runtime?.storageSlotLimit ?? 0);
  const storageAutoLimitRatio = data.storageLimitRatio ?? 1;
  const storageAutoLimitSlots = isSlotStorageNode
    ? Math.max(1, Math.round(storageSlotLimit * storageAutoLimitRatio))
    : (runtime?.storageAutoLimitSlots ?? storageSlotLimit);
  const topStoredItemId = isSlotStorageNode
    ? getPrimaryStoredItemId(runtime?.storageSummary)
    : null;
  const topStoredItem = topStoredItemId ? ITEMS_BY_ID[topStoredItemId] : null;
  const firstConfiguredOutFilterId: ItemId | null = (() => {
    if (!isSlotStorageNode) return null;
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
  const storageFilterItem =
    data.buildingId === 'storage_mk1' && firstConfiguredOutFilterId
      ? ITEMS_BY_ID[firstConfiguredOutFilterId]
      : null;
  const storagePrimaryRefItemId: ItemId | null = isSlotStorageNode
    ? (topStoredItem?.id ?? firstConfiguredOutFilterId ?? null)
    : null;
  const storageCapMetrics = isSlotStorageNode
    ? calcStorageCapacityMetrics(
        runtime?.storageSummary,
        storageSlotLimit,
        storageAutoLimitSlots,
        storagePrimaryRefItemId,
      )
    : null;
  const storedCount = storageCapMetrics?.totalStored ?? 0;

  const rayReceiverLensBuf =
    data.buildingId === 'ray_receiver'
      ? runtime?.inputBuffers.find(
          (b) => b.handleId === 'in-0' || b.itemId === 'graviton_lens',
        )
      : undefined;
  const rayReceiverHasLens = (rayReceiverLensBuf?.amount ?? 0) > 0.0001;
  const rayReceiverIsPhoton =
    data.buildingId === 'ray_receiver' &&
    data.receiverMode === 'photon' &&
    isReceiverPhotonUnlocked(unlockedTechIds);

  const extractorItemId: ItemId | null =
    data.buildingId === 'miner_mk1' ||
    data.buildingId === 'miner_mk2' ||
    data.buildingId === 'water_pump' ||
    data.buildingId === 'oil_extractor'
      ? (runtime?.activeItemId ??
        (data.buildingId === 'water_pump'
          ? 'water'
          : data.buildingId === 'oil_extractor'
            ? 'crude_oil'
            : null))
      : null;
  const extractorItem = extractorItemId ? ITEMS_BY_ID[extractorItemId] : null;

  const fuelItem =
    data.buildingId === 'thermal_power_plant' && runtime?.activeItemId
      ? ITEMS_BY_ID[runtime.activeItemId]
      : null;

  const splitterFilterItem =
    data.buildingId === 'splitter' && data.splitterFilterItem
      ? ITEMS_BY_ID[data.splitterFilterItem]
      : null;

  const blueprintOutputItems = useMemo(() => {
    if (data.buildingId !== 'blueprint_module' || !data.blueprint) return [];
    const seen = new Set<ItemId>();
    const list: ItemId[] = [];
    for (const p of data.blueprint.outputPorts) {
      if (p.itemId && !seen.has(p.itemId)) {
        seen.add(p.itemId);
        list.push(p.itemId);
      }
    }
    return list.slice(0, 2);
  }, [data.blueprint, data.buildingId]);

  // Passive nodes without meaningful item/load buffers omit the 10-segment bar for tighter height
  const showBufferBar =
    data.buildingId !== 'ore_vein' &&
    data.buildingId !== 'magma_fissure' &&
    data.buildingId !== 'wind_turbine' &&
    data.buildingId !== 'solar_panel' &&
    data.buildingId !== 'landing_pod';

  const rayLensCatalystMult = rayReceiverHasLens
    ? activeSprayLevel === 3
      ? 4.0
      : activeSprayLevel === 2
        ? 3.0
        : activeSprayLevel === 1
          ? 2.5
          : 2.0
    : 1.0;

  // Header Row 2 secondary metric
  let headerMeta: string;
  let headerMetaTone: SemanticTone = 'muted';
  if (data.buildingId === 'ore_vein') {
    if (isVeinDepleted) {
      headerMeta = '储量耗尽';
      headerMetaTone = 'red';
    } else if (isSolidOreVein && veinRemaining !== undefined) {
      headerMeta = `余 ${formatCompactStock(veinRemaining)}`;
      headerMetaTone = 'blue';
    } else if ((data.veinResource ?? 'iron_ore') === 'crude_oil') {
      const effYield = runtime?.veinEffectiveYield ?? data.veinYieldRate ?? 120;
      headerMeta = `涌出 ${effYield.toFixed(1)}/m`;
      headerMetaTone = 'orange';
    } else {
      headerMeta = data.veinYieldRate
        ? `丰度 ${data.veinYieldRate}/m`
        : '∞ 无限储量';
      headerMetaTone = data.veinYieldRate ? 'orange' : 'blue';
    }
  } else if (data.buildingId === 'magma_fissure') {
    const strength = data.geothermalStrength ?? 1.0;
    headerMeta = `热流 ${Math.round(strength * 100)}%`;
    headerMetaTone = 'orange';
  } else if (data.buildingId === 'geothermal_power_plant') {
    headerMeta = '清洁地热 · 免燃料';
    headerMetaTone = 'teal';
  } else if (data.buildingId === 'traffic_monitor') {
    const cond = data.monitorCondition ?? 'below';
    const targetRate = data.monitorTargetRate ?? 60;
    headerMeta =
      cond === 'blocked'
        ? '堵线监测'
        : `${cond === 'above' ? '>' : '<'} ${targetRate}/m`;
    headerMetaTone = isMonitorAlarm ? 'red' : 'teal';
  } else if (data.buildingId === 'landing_pod') {
    headerMeta = '核心基地';
    headerMetaTone = 'teal';
  } else if (data.buildingId === 'splitter') {
    headerMeta = '2进 / 2出';
    headerMetaTone = 'blue';
  } else if (data.buildingId === 'underground_tunnel') {
    headerMeta =
      data.tunnelRole === 'exit'
        ? `${data.tunnelCode ?? 'TUN'} · 出地`
        : `${data.tunnelCode ?? 'TUN'} · 入地`;
    headerMetaTone = data.tunnelRole === 'exit' ? 'teal' : 'blue';
  } else if (
    data.buildingId === 'storage_mk1' ||
    data.buildingId === 'storage_mk2' ||
    data.buildingId === 'fluid_tank'
  ) {
    headerMeta =
      storageAutoLimitRatio < 1
        ? `${storageUsedSlots}/${storageSlotLimit}格 · 限${Math.round(storageAutoLimitRatio * 100)}%`
        : `${storageUsedSlots}/${storageSlotLimit} 格`;
    headerMetaTone = storageUsedSlots >= storageSlotLimit ? 'orange' : 'blue';
  } else if (data.buildingId === 'orbital_collector') {
    headerMeta = '免电 · 星际直供';
    headerMetaTone = 'purple';
  } else if (data.buildingId === 'accumulator_node') {
    if (powerKw > 0.5) {
      headerMeta = `放 ${formatPowerKw(powerKw)}`;
      headerMetaTone = 'teal';
    } else if (powerKw < -0.5) {
      headerMeta = `充 ${formatPowerKw(powerKw)}`;
      headerMetaTone = 'blue';
    } else {
      headerMeta = '稳态待机';
      headerMetaTone = 'muted';
    }
  } else if (data.buildingId === 'mini_fusion_plant') {
    headerMeta = `负载 ${loadRatioPct}% · +15M`;
    headerMetaTone = loadRatioPct > 0 ? 'blue' : 'muted';
  } else if (data.buildingId === 'artificial_star') {
    headerMeta = `负载 ${loadRatioPct}% · +72M`;
    headerMetaTone = loadRatioPct > 0 ? 'orange' : 'muted';
  } else if (
    data.buildingId === 'wind_turbine' ||
    data.buildingId === 'solar_panel'
  ) {
    headerMeta = '免燃料并网';
    headerMetaTone = 'muted';
  } else if (data.buildingId === 'thermal_power_plant') {
    headerMeta = `负载 ${loadRatioPct}% · +2.16M`;
    headerMetaTone = loadRatioPct > 0 ? 'orange' : 'muted';
  } else if (data.buildingId === 'ray_receiver') {
    if (rayReceiverIsPhoton) {
      const photonMax = Number((3 * rayLensCatalystMult).toFixed(1));
      headerMeta = rayReceiverHasLens
        ? `透镜×${rayLensCatalystMult} · ${photonMax}/m`
        : '光子 · 3/m';
      headerMetaTone = 'orange';
    } else {
      const powerMaxMw = Number((15 * rayLensCatalystMult).toFixed(1));
      headerMeta = rayReceiverHasLens
        ? `透镜×${rayLensCatalystMult} · +${powerMaxMw}M`
        : `负载 ${loadRatioPct}% · +15M`;
      headerMetaTone = 'purple';
    }
  } else if (isLowPowerStandby) {
    headerMeta = `${formatPowerKw(powerKw)} · 待机5%`;
    headerMetaTone = 'muted';
  } else if (isLogisticsStation && runtime?.standby) {
    headerMeta = `${formatPowerKw(powerKw)} · 待机`;
    headerMetaTone = 'muted';
  } else {
    headerMeta = formatPowerKw(powerKw);
    headerMetaTone = powerKw > 0 ? 'teal' : 'muted';
  }

  const headerBadge =
    data.buildingId === 'miner_mk2' && minerOverclockRatio > 1.001 ? (
      <StateTag
        tone="orange"
        className="px-1 py-0 text-[9.5px] leading-tight"
        title={`大型采矿机超频 ${Math.round(minerOverclockRatio * 100)}%（产速×${minerOverclockRatio.toFixed(1)}，功耗×${(minerOverclockRatio * minerOverclockRatio).toFixed(2)}）`}
      >
        {Math.round(minerOverclockRatio * 100)}% OC
      </StateTag>
    ) : (isProliferatableNode || isEnergySprayFacility) && activeSprayLevel > 0 ? (
      <StateTag
        tone={sprayDisplay.tone}
        className="px-1 py-0 text-[9.5px] leading-tight"
        title={
          isEnergySprayFacility
            ? `当前激活 ${sprayDisplay.code} 增产燃料/催化加成`
            : `当前激活 ${sprayDisplay.code} 增产：${effectiveProlifMode === 'speedup' ? sprayDisplay.speedText : sprayDisplay.extraText}`
        }
      >
        {sprayDisplay.code}
      </StateTag>
    ) : undefined;

  const renderProliferatorRow = () => {
    if (!showProliferatorInfo) return null;

    const modeLabel = isProliferatorSpeedupOnly
      ? data.buildingId === 'fractionator'
        ? '喷涂加速 (固定)'
        : '加速模式 (固定)'
      : effectiveProlifMode === 'speedup'
        ? '生产加速'
        : '额外产出';

    const activeBonusLabel =
      activeSprayLevel > 0
        ? effectiveProlifMode === 'speedup'
          ? sprayDisplay.speedText
          : sprayDisplay.extraText
        : null;

    const modeControl =
      isProliferatorSpeedupOnly || isVisitor ? (
        <span
          className={cn(
            'truncate text-[10.5px] font-semibold',
            isProliferatorSpeedupOnly ? 'text-amber' : 'text-fg-secondary',
          )}
        >
          {modeLabel}
        </span>
      ) : prolifPopoverOpen ? (
        <AppPopover
          open={prolifPopoverOpen}
          onOpenChange={setProlifPopoverOpen}
          side="bottom"
          align="start"
          title="PROLIFERATOR // 增产模式"
          className="w-[228px]"
          trigger={
            <button
              type="button"
              onClick={(e) => e.stopPropagation()}
              className="nodrag nopan inline-flex cursor-pointer items-center gap-1 rounded-[2px] border border-subtle bg-cell px-1.5 py-[1px] text-[10.5px] font-semibold text-fg-primary transition-colors hover:border-teal hover:bg-hover hover:text-teal"
              title="点击快捷切换增产模式（额外产出 / 生产加速）"
            >
              <span>{modeLabel}</span>
            </button>
          }
        >
          <div className="space-y-1.5 text-[11px]">
            <AppButton
              size="xs"
              variant={effectiveProlifMode === 'extra' ? 'primary' : 'default'}
              className="w-full justify-between"
              onClick={(e) => {
                e.stopPropagation();
                setNodeProliferatorMode(id, 'extra');
                setProlifPopoverOpen(false);
                toast.info('已切换增产模式：额外产出', {
                  description: `${data.label} · 最高 +25% 额外产出`,
                });
              }}
            >
              <span>额外产出</span>
              <span className="text-[10px] opacity-80 tabular-nums">+12.5%~+25%</span>
            </AppButton>
            <AppButton
              size="xs"
              variant={effectiveProlifMode === 'speedup' ? 'primary' : 'default'}
              className="w-full justify-between"
              onClick={(e) => {
                e.stopPropagation();
                setNodeProliferatorMode(id, 'speedup');
                setProlifPopoverOpen(false);
                toast.info('已切换增产模式：生产加速', {
                  description: `${data.label} · 最高 ×2.0 生产加速`,
                });
              }}
            >
              <span>生产加速</span>
              <span className="text-[10px] opacity-80 tabular-nums">×1.25~×2.0</span>
            </AppButton>
          </div>
        </AppPopover>
      ) : (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setProlifPopoverOpen(true);
          }}
          className="nodrag nopan inline-flex cursor-pointer items-center gap-1 rounded-[2px] border border-subtle bg-cell px-1.5 py-[1px] text-[10.5px] font-semibold text-fg-primary transition-colors hover:border-teal hover:bg-hover hover:text-teal"
          title="点击快捷切换增产模式（额外产出 / 生产加速）"
        >
          <span>{modeLabel}</span>
        </button>
      );

    return (
      <div className="flex w-full items-center justify-between gap-1.5 border-t border-subtle pt-1 text-[10.5px] tabular-nums">
        <div className="flex min-w-0 items-center gap-1">
          <span className="shrink-0 text-fg-muted">增产</span>
          {modeControl}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {activeBonusLabel ? (
            <span
              className={cn(
                'text-[10px] font-bold',
                TONE_TEXT_CLASS[sprayDisplay.tone],
              )}
            >
              {activeBonusLabel}
            </span>
          ) : null}
          <StateTag tone={sprayDisplay.tone} className="text-[10px]">
            {sprayDisplay.code}
          </StateTag>
        </div>
      </div>
    );
  };

  const activeMatrixChannels = useMemo(() => {
    if (!isMatrixLab || !data.enabled) return [];
    const activeIds = new Set<ItemId>();
    for (const buf of runtime?.inputBuffers ?? []) {
      if (buf.itemId && buf.amount > 0.01) {
        activeIds.add(buf.itemId);
      }
    }
    if (data.labMode !== 'research') {
      const isProducing = status === 'RUN' || throughput > 0.1;
      for (const buf of runtime?.outputBuffers ?? []) {
        if (buf.itemId && (buf.amount > 0.01 || isProducing)) {
          activeIds.add(buf.itemId);
        }
      }
      if (isProducing && activeRecipe) {
        for (const out of activeRecipe.outputs) {
          activeIds.add(out.itemId);
        }
      }
    }
    return RESEARCH_MATRIX_CHANNELS.filter((ch) => activeIds.has(ch.id));
  }, [
    activeRecipe,
    data.enabled,
    data.labMode,
    isMatrixLab,
    runtime?.inputBuffers,
    runtime?.outputBuffers,
    status,
    throughput,
  ]);

  const renderMatrixSpectrumStrip = () => {
    if (!isMatrixLab || activeMatrixChannels.length === 0) return null;
    const count = activeMatrixChannels.length;
    const label =
      count >= 6
        ? '6色满载'
        : count === 1
          ? `${activeMatrixChannels[0].shortLabel}单色`
          : `${count}色共振`;
    return (
      <div
        title={`当前活跃矩阵光谱 (${count}色)：${activeMatrixChannels.map((c) => c.name).join(' + ')}`}
        className="flex w-full items-center gap-1.5"
      >
        <div className="flex flex-1 gap-0.5">
          {activeMatrixChannels.map((ch) => (
            <span
              key={ch.id}
              style={{ backgroundColor: ch.colorVar }}
              className="h-1.5 flex-1 rounded-[1px]"
            />
          ))}
        </div>
        <span className="shrink-0 text-[9.5px] font-bold text-fg-secondary tabular-nums">
          {label}
        </span>
      </div>
    );
  };

  const renderBody = () => {
    // 1. Clean Compact Generators (xs: 176px, no buffer bar)
    if (
      data.buildingId === 'wind_turbine' ||
      data.buildingId === 'solar_panel'
    ) {
      return (
        <div className="flex w-full items-baseline justify-between gap-2">
          <span className="text-[11px] text-fg-secondary">实时发电</span>
          <span
            className={cn(
              'text-[15.5px] font-extrabold leading-tight tabular-nums',
              powerKw > 0 ? 'text-teal' : 'text-fg-muted',
            )}
          >
            {formatPowerKw(powerKw)}
          </span>
        </div>
      );
    }

    // 2. Natural Ore Vein (sm: 200px, no buffer bar, finite solid reserves / oil decay + hand-mining)
    if (data.buildingId === 'ore_vein') {
      const resId = data.veinResource ?? 'iron_ore';
      const res = ITEMS_BY_ID[resId];
      const canHandMine = SOLID_ORE_IDS.includes(res.id) && !isVisitor && !isVeinDepleted;
      const isOilVein = resId === 'crude_oil';
      const oilEffectiveYield =
        runtime?.veinEffectiveYield ?? data.veinYieldRate ?? 120;
      return (
        <div className="flex w-full flex-col gap-1.5">
          <div className="flex w-full items-center gap-2">
            <div
              className={cn(
                'flex h-10 w-10 shrink-0 items-center justify-center rounded-[3px] border bg-cell',
                isVeinDepleted ? 'border-danger/55 opacity-60' : 'border-subtle',
              )}
            >
              <GameIcon
                kind="item"
                id={res.id}
                size={34}
                alt={res.name}
                fallbackCode={res.shortCode}
                fallbackTone={res.tone}
              />
            </div>
            <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
              <span
                className={cn(
                  'truncate text-[13px] font-bold leading-tight',
                  isVeinDepleted ? 'text-danger' : TONE_TEXT_CLASS[res.tone],
                )}
              >
                {res.name}
              </span>
              {isSolidOreVein && veinRemaining !== undefined ? (
                <span
                  className={cn(
                    'text-[11px] font-semibold tabular-nums',
                    isVeinDepleted ? 'text-danger' : 'text-fg-secondary',
                  )}
                >
                  {isVeinDepleted
                    ? '矿脉已枯竭 (0)'
                    : `储量 ${formatCompactStock(veinRemaining)} · ${ports.outputs.length}口`}
                </span>
              ) : isOilVein ? (
                <span className="text-[11px] font-semibold text-amber tabular-nums">
                  当前涌出 {oilEffectiveYield.toFixed(1)} /m
                </span>
              ) : (
                <span className="text-[11px] text-fg-secondary tabular-nums">
                  {ports.outputs.length} 路采集接口
                </span>
              )}
            </div>
          </div>
          {canHandMine ? (
            <AppButton
              size="xs"
              onClick={(e) => {
                e.stopPropagation();
                if (handMineResource(res.id, 5)) {
                  setMinePulse((c) => c + 1);
                }
              }}
              className="nodrag nopan w-full gap-1.5 text-[11.5px] font-semibold hover:bg-teal-soft hover:text-teal active:scale-[0.98]"
            >
              <Pickaxe className="h-3.5 w-3.5 text-teal" />
              <span>手采 +5</span>
              {minePulse > 0 ? (
                <span className="text-[10.5px] font-bold text-teal tabular-nums">
                  (已采 {minePulse * 5})
                </span>
              ) : null}
            </AppButton>
          ) : null}
        </div>
      );
    }

    // 2b. Magma Fissure (sm: 200px, no buffer bar, fixed geothermal heat source)
    if (data.buildingId === 'magma_fissure') {
      const strength = data.geothermalStrength ?? 1.0;
      const potentialMw = (4.8 * strength).toFixed(2);
      return (
        <div className="flex w-full flex-col gap-1">
          <KvRow
            label="热流强度"
            value={`${Math.round(strength * 100)}%`}
            tone="orange"
            className="text-[11px]"
          />
          <KvRow
            label="发电潜力"
            value={`+${potentialMw} MW/台`}
            tone="teal"
            className="text-[11px]"
          />
        </div>
      );
    }

    // 2c. Geothermal Power Plant (md: 220px, direct coupling to magma_fissure)
    if (data.buildingId === 'geothermal_power_plant') {
      const isCoupled = powerKw > 0.5 || hasInputConnected;
      return (
        <div className="flex w-full flex-col gap-1">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[11px] text-fg-secondary">地热发电</span>
            <span
              className={cn(
                'text-[15.5px] font-extrabold leading-tight tabular-nums',
                powerKw > 0.5 ? 'text-teal' : 'text-fg-muted',
              )}
            >
              {formatPowerKw(powerKw)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-1 text-[10.5px]">
            <span className="text-fg-muted">裂口耦合</span>
            <span
              className={cn(
                'font-semibold',
                isCoupled && powerKw > 0.5 ? 'text-teal' : 'text-amber',
              )}
            >
              {powerKw > 0.5
                ? '岩浆地热并网'
                : hasInputConnected
                  ? '待启用'
                  : '需连接岩浆裂缝'}
            </span>
          </div>
        </div>
      );
    }

    // 2d. Traffic Monitor (sm: 200px, 0 kW pass-through flow alarm)
    if (data.buildingId === 'traffic_monitor') {
      const targetRate = data.monitorTargetRate ?? 60;
      const cond = data.monitorCondition ?? 'below';
      const condLabel =
        cond === 'above'
          ? `高于 > ${targetRate}/m`
          : cond === 'blocked'
            ? '堵线告警'
            : `低于 < ${targetRate}/m`;
      return (
        <div className="flex w-full flex-col gap-1">
          <div className="flex items-baseline justify-between gap-1">
            <span className="text-[10.5px] text-fg-secondary">实时流速</span>
            <span
              className={cn(
                'text-[14.5px] font-extrabold leading-tight tabular-nums',
                isMonitorAlarm
                  ? 'text-danger'
                  : throughput > 0
                    ? 'text-teal'
                    : 'text-fg-muted',
              )}
            >
              {throughput.toFixed(1)}
              <span className="text-[10px] font-semibold text-fg-muted">
                {' '}/ {targetRate} /m
              </span>
            </span>
          </div>
          <KvRow
            label="监测条件"
            value={condLabel}
            tone={isMonitorAlarm ? 'red' : 'blue'}
            className="text-[10.5px]"
          />
        </div>
      );
    }

    // 3. Splitter (sm: 192px)
    if (data.buildingId === 'splitter') {
      const inputPriorityText = formatSplitterInputPriority(
        data.splitterInputPriority,
      );
      const hasCustomInputPriority =
        Boolean(data.splitterInputPriority) &&
        data.splitterInputPriority !== 'balanced';

      if (splitterFilterItem) {
        return (
          <div className="flex w-full flex-col gap-1.5">
            <div className="flex w-full items-center gap-2">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[3px] border border-amber/40 bg-cell">
                <GameIcon
                  kind="item"
                  id={splitterFilterItem.id}
                  size={32}
                  alt={splitterFilterItem.name}
                  fallbackCode={splitterFilterItem.shortCode}
                  fallbackTone={splitterFilterItem.tone}
                />
              </div>
              <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
                <span className="truncate text-[10.5px] font-semibold text-amber">
                  滤: {splitterFilterItem.name}
                </span>
                <span
                  className={cn(
                    'text-[15px] font-extrabold leading-tight tabular-nums',
                    throughput > 0 ? 'text-teal' : 'text-fg-muted',
                  )}
                >
                  {throughput.toFixed(1)}{' '}
                  <span className="text-[10px] font-semibold">/m</span>
                </span>
              </div>
            </div>
            <div className="flex flex-col gap-0.5 border-t border-subtle pt-1">
              <KvRow
                label="输入优先"
                value={inputPriorityText}
                tone={hasCustomInputPriority ? 'teal' : 'muted'}
                className="text-[11px]"
              />
              <KvRow
                label="输出优先"
                value={formatSplitterMode(data.splitterMode)}
                tone="blue"
                className="text-[11px]"
              />
            </div>
          </div>
        );
      }

      return (
        <div className="flex w-full flex-col gap-1">
          <KvRow
            label="输入优先"
            value={inputPriorityText}
            tone={hasCustomInputPriority ? 'teal' : 'muted'}
            className="text-[11px]"
          />
          <KvRow
            label="输出优先"
            value={formatSplitterMode(data.splitterMode)}
            tone="blue"
            className="text-[11px]"
          />
          <KvRow
            label="转发速率"
            value={`${throughput.toFixed(1)} /m`}
            tone={throughput > 0 ? 'teal' : 'muted'}
            className="text-[11px]"
          />
        </div>
      );
    }

    // 3a. Spray Coater (lg: 248px)
    if (data.buildingId === 'spray_coater') {
      const tierInfo = formatSprayCoaterTier(runtime?.proliferatorTier);
      const charges = runtime?.proliferatorCharges ?? 0;
      return (
        <div className="flex w-full flex-col gap-1">
          <KvRow
            label="药剂档位"
            value={tierInfo.label}
            tone={tierInfo.tone}
            className="text-[11px]"
          />
          <KvRow
            label="剩余喷涂"
            value={`${charges.toFixed(1)} 次`}
            tone={charges > 0 ? tierInfo.tone : 'muted'}
            className="text-[11px]"
          />
          <KvRow
            label="过货吞吐"
            value={`${throughput.toFixed(1)} /m`}
            tone={throughput > 0 ? 'teal' : 'muted'}
            className="text-[11px]"
          />
          <KvRow
            label="节点功耗"
            value={
              isLowPowerStandby
                ? `${formatPowerKw(powerKw)} · 待机5%`
                : formatPowerKw(powerKw)
            }
            tone={isLowPowerStandby ? 'muted' : 'orange'}
            className="text-[11px]"
          />
        </div>
      );
    }

    // 3a2. Automatic Piler (md: 210px)
    if (data.buildingId === 'automatic_piler') {
      const piledLayers = runtime?.piledLayers ?? maxBeltStack;
      return (
        <div className="flex w-full flex-col gap-1">
          <KvRow
            label="输出集装"
            value={
              <StateTag tone={piledLayers > 1 ? 'blue' : 'muted'}>
                ×{piledLayers} 集装
              </StateTag>
            }
            className="text-[11px]"
          />
          <KvRow
            label="集装吞吐"
            value={`${throughput.toFixed(1)} /m`}
            tone={throughput > 0 ? 'teal' : 'muted'}
            className="text-[11px]"
          />
          <KvRow
            label="节点功耗"
            value={
              isLowPowerStandby
                ? `${formatPowerKw(powerKw)} · 待机5%`
                : formatPowerKw(powerKw)
            }
            tone={isLowPowerStandby ? 'muted' : 'orange'}
            className="text-[11px]"
          />
        </div>
      );
    }

    // 3b. Underground Tunnel Portal (xs: 176px)
    if (data.buildingId === 'underground_tunnel') {
      const flowItem = runtime?.activeItemId
        ? ITEMS_BY_ID[runtime.activeItemId]
        : null;
      return (
        <div className="flex w-full items-center gap-2">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[3px] border border-subtle bg-cell">
            {flowItem ? (
              <GameIcon
                kind="item"
                id={flowItem.id}
                size={28}
                alt={flowItem.name}
                fallbackCode={flowItem.shortCode}
                fallbackTone={flowItem.tone}
              />
            ) : (
              <span className="text-[9.5px] font-bold text-sky">
                {data.tunnelRole === 'exit' ? 'OUT' : 'IN'}
              </span>
            )}
          </div>
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
            <span className="truncate text-[11px] font-semibold text-fg-secondary">
              {flowItem
                ? flowItem.name
                : data.tunnelRole === 'exit'
                  ? '地下通道出地口'
                  : '地下通道入地口'}
            </span>
            <span
              className={cn(
                'text-[14px] font-extrabold leading-tight tabular-nums',
                throughput > 0 ? 'text-teal' : 'text-fg-muted',
              )}
            >
              {throughput.toFixed(1)}{' '}
              <span className="text-[10px] font-semibold">/m</span>
            </span>
          </div>
        </div>
      );
    }

    // 4. Icarus Landing Pod (pod: 226px, no buffer bar)
    if (data.buildingId === 'landing_pod') {
      return (
        <div className="flex w-full flex-col gap-1">
          <KvRow label="核心发电" value="+2.00 MW" tone="teal" />
          <KvRow label="全物入库" value="2 路直通仓库" tone="blue" />
        </div>
      );
    }

    // 5. Storage Mk.I (md: 220px, 3-in 3-out, 30 slots/stack + 3 independent output filter badges + bot indicator)
    if (data.buildingId === 'storage_mk1') {
      const mk1OutSlots = (['out-0', 'out-1', 'out-2'] as const).map(
        (handle, idx) => {
          const itemId = getStoragePortOutFilter(data, handle);
          return {
            handle,
            label: `${idx + 1}`,
            item: itemId ? ITEMS_BY_ID[itemId] : null,
          };
        },
      );
      const displayItem = topStoredItem ?? storageFilterItem;
      const botCount = runtime?.botCount ?? data.botCount ?? 0;
      const boxMode = data.boxLogisticsMode ?? 'none';
      const boxItem =
        boxMode !== 'none' && data.boxLogisticsItem
          ? ITEMS_BY_ID[data.boxLogisticsItem]
          : null;
      const hasBoxDelivery = Boolean(boxMode !== 'none' && boxItem);
      const showBotStrip =
        botCount > 0 ||
        data.storageSyncMaterials === true ||
        data.storageRecycleOverflow === true ||
        hasBoxDelivery;
      return (
        <div className="flex w-full flex-col gap-1.5">
          <div className="flex w-full items-center gap-2">
            <div
              className={cn(
                'flex h-10 w-10 shrink-0 items-center justify-center rounded-[3px] border bg-cell',
                storageFilterItem ? 'border-teal/55' : 'border-subtle',
              )}
            >
              {displayItem ? (
                <GameIcon
                  kind="item"
                  id={displayItem.id}
                  size={34}
                  alt={displayItem.name}
                  fallbackCode={displayItem.shortCode}
                  fallbackTone={displayItem.tone}
                />
              ) : (
                <span className="text-[10.5px] font-bold text-fg-muted">空仓</span>
              )}
            </div>
            <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
              <span className="truncate text-[11.5px] font-semibold leading-tight text-fg-primary">
                {topStoredItem
                  ? topStoredItem.name
                  : storageFilterItem
                    ? `滤: ${storageFilterItem.name}`
                    : `储物仓 (${storageSlotLimit}格)`}
              </span>
              <span className="truncate text-[14.5px] font-extrabold leading-tight text-sky tabular-nums">
                {storedCount.toLocaleString()}{' '}
                <span className="text-[10px] font-semibold text-fg-muted">
                  / {storageCapMetrics?.isEstimated ? '~' : ''}
                  {(storageCapMetrics?.maxItemCapacity ?? storageSlotLimit * 100).toLocaleString()}
                </span>
              </span>
            </div>
          </div>

          {showBotStrip ? (
            <div
              className={cn(
                'flex items-center justify-between gap-1 rounded-[2px] border px-1.5 py-0.5 text-[10px] tabular-nums',
                (data.storageSyncMaterials || data.storageRecycleOverflow || hasBoxDelivery) &&
                  botCount > 0
                  ? 'border-teal/45 bg-teal-soft/40 text-teal'
                  : data.storageSyncMaterials || data.storageRecycleOverflow || hasBoxDelivery
                    ? 'border-amber/50 bg-amber-soft/50 text-amber'
                    : 'border-subtle bg-cell text-fg-secondary',
              )}
            >
              <span className="inline-flex items-center gap-1 font-semibold">
                <GameIcon
                  kind="item"
                  id="logistics_bot"
                  size={13}
                  alt="配送运输机"
                  fallbackCode="BOT"
                  fallbackTone="teal"
                />
                <span>配送机 {botCount}/10</span>
              </span>
              <span className="inline-flex items-center gap-1 font-bold">
                {data.storageRecycleOverflow ? (
                  <span className="rounded-[2px] border border-sky/50 bg-sky-soft px-1 text-[9px] text-sky">
                    回收
                  </span>
                ) : null}
                <span>
                  {data.storageSyncMaterials || data.storageRecycleOverflow || hasBoxDelivery
                    ? botCount > 0
                      ? 'SYNC'
                      : '缺机'
                    : '待机'}
                </span>
              </span>
            </div>
          ) : null}

          {hasBoxDelivery && boxItem ? (
            <div className="flex items-center justify-between gap-1 rounded-[2px] border border-subtle bg-cell px-1.5 py-0.5 text-[10px] tabular-nums">
              <span className="text-fg-muted">箱间飞运</span>
              <span className="inline-flex min-w-0 items-center gap-1 font-semibold">
                <StateTag
                  tone={boxMode === 'supply' ? 'teal' : 'orange'}
                  className="px-1 py-0 text-[9px]"
                >
                  {boxMode === 'supply' ? '供' : '需'}
                </StateTag>
                <span className="truncate text-fg-primary">{boxItem.name}</span>
              </span>
            </div>
          ) : null}

          <div className="grid grid-cols-3 gap-1 text-[9.5px] tabular-nums">
            {mk1OutSlots.map((slot) => (
              <div
                key={slot.handle}
                title={
                  slot.item
                    ? `出口 #${slot.label} [${slot.handle}] 过滤: ${slot.item.name}`
                    : `出口 #${slot.label} [${slot.handle}] 自动匹配`
                }
                className={cn(
                  'flex min-w-0 items-center justify-center gap-0.5 rounded-[2px] border px-1 py-0.5',
                  slot.item
                    ? 'border-teal/45 bg-teal-soft/40 text-fg-primary'
                    : 'border-subtle bg-cell text-fg-muted',
                )}
              >
                <span className="shrink-0 font-semibold text-fg-muted">
                  {slot.label}:
                </span>
                {slot.item ? (
                  <span className="truncate font-semibold">{slot.item.shortCode}</span>
                ) : (
                  <span className="truncate">自动</span>
                )}
              </div>
            ))}
          </div>
        </div>
      );
    }

    // 5a. Storage Mk.II (md: 220px, 6-in 6-out, 60 slots/stack + 6 independent output filter badges + bot indicator)
    if (data.buildingId === 'storage_mk2') {
      const filters = data.portOutFilters ?? {};
      const mk2OutSlots = (
        ['out-0', 'out-1', 'out-2', 'out-3', 'out-4', 'out-5'] as const
      ).map((handle, idx) => {
        const itemId = filters[handle];
        return {
          handle,
          label: `${idx + 1}`,
          item: itemId ? ITEMS_BY_ID[itemId] : null,
        };
      });
      const firstFiltered = mk2OutSlots.find((s) => s.item)?.item ?? null;
      const displayItem = topStoredItem ?? firstFiltered;
      const botCount = runtime?.botCount ?? data.botCount ?? 0;
      const boxMode = data.boxLogisticsMode ?? 'none';
      const boxItem =
        boxMode !== 'none' && data.boxLogisticsItem
          ? ITEMS_BY_ID[data.boxLogisticsItem]
          : null;
      const hasBoxDelivery = Boolean(boxMode !== 'none' && boxItem);
      const showBotStrip =
        botCount > 0 ||
        data.storageSyncMaterials === true ||
        data.storageRecycleOverflow === true ||
        hasBoxDelivery;

      return (
        <div className="flex w-full flex-col gap-1.5">
          <div className="flex w-full items-center gap-2">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[3px] border border-sky/45 bg-cell">
              {displayItem ? (
                <GameIcon
                  kind="item"
                  id={displayItem.id}
                  size={32}
                  alt={displayItem.name}
                  fallbackCode={displayItem.shortCode}
                  fallbackTone={displayItem.tone}
                />
              ) : (
                <span className="text-[10.5px] font-bold text-fg-muted">空仓</span>
              )}
            </div>
            <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
              <span className="truncate text-[11.5px] font-bold leading-tight text-fg-primary">
                {topStoredItem
                  ? topStoredItem.name
                  : `大型储物仓 (${storageSlotLimit}格)`}
              </span>
              <span className="truncate text-[14.5px] font-extrabold leading-tight text-sky tabular-nums">
                {storedCount.toLocaleString()}{' '}
                <span className="text-[10px] font-semibold text-fg-muted">
                  / {storageCapMetrics?.isEstimated ? '~' : ''}
                  {(storageCapMetrics?.maxItemCapacity ?? storageSlotLimit * 100).toLocaleString()}
                </span>
              </span>
            </div>
          </div>

          {showBotStrip ? (
            <div
              className={cn(
                'flex items-center justify-between gap-1 rounded-[2px] border px-1.5 py-0.5 text-[10px] tabular-nums',
                (data.storageSyncMaterials || data.storageRecycleOverflow || hasBoxDelivery) &&
                  botCount > 0
                  ? 'border-teal/45 bg-teal-soft/40 text-teal'
                  : data.storageSyncMaterials || data.storageRecycleOverflow || hasBoxDelivery
                    ? 'border-amber/50 bg-amber-soft/50 text-amber'
                    : 'border-subtle bg-cell text-fg-secondary',
              )}
            >
              <span className="inline-flex items-center gap-1 font-semibold">
                <GameIcon
                  kind="item"
                  id="logistics_bot"
                  size={13}
                  alt="配送运输机"
                  fallbackCode="BOT"
                  fallbackTone="teal"
                />
                <span>配送机 {botCount}/10</span>
              </span>
              <span className="inline-flex items-center gap-1 font-bold">
                {data.storageRecycleOverflow ? (
                  <span className="rounded-[2px] border border-sky/50 bg-sky-soft px-1 text-[9px] text-sky">
                    回收
                  </span>
                ) : null}
                <span>
                  {data.storageSyncMaterials || data.storageRecycleOverflow || hasBoxDelivery
                    ? botCount > 0
                      ? 'SYNC'
                      : '缺机'
                    : '待机'}
                </span>
              </span>
            </div>
          ) : null}

          {hasBoxDelivery && boxItem ? (
            <div className="flex items-center justify-between gap-1 rounded-[2px] border border-subtle bg-cell px-1.5 py-0.5 text-[10px] tabular-nums">
              <span className="text-fg-muted">箱间飞运</span>
              <span className="inline-flex min-w-0 items-center gap-1 font-semibold">
                <StateTag
                  tone={boxMode === 'supply' ? 'teal' : 'orange'}
                  className="px-1 py-0 text-[9px]"
                >
                  {boxMode === 'supply' ? '供' : '需'}
                </StateTag>
                <span className="truncate text-fg-primary">{boxItem.name}</span>
              </span>
            </div>
          ) : null}

          <div className="grid grid-cols-3 gap-1 text-[9.5px] tabular-nums">
            {mk2OutSlots.map((slot) => (
              <div
                key={slot.handle}
                title={
                  slot.item
                    ? `出口 #${slot.label} [${slot.handle}] 过滤: ${slot.item.name}`
                    : `出口 #${slot.label} [${slot.handle}] 自动匹配`
                }
                className={cn(
                  'flex min-w-0 items-center justify-center gap-0.5 rounded-[2px] border px-1 py-0.5',
                  slot.item
                    ? 'border-teal/45 bg-teal-soft/40 text-fg-primary'
                    : 'border-subtle bg-cell text-fg-muted',
                )}
              >
                <span className="shrink-0 font-semibold text-fg-muted">
                  {slot.label}:
                </span>
                {slot.item ? (
                  <span className="truncate font-semibold">{slot.item.shortCode}</span>
                ) : (
                  <span className="truncate">自动</span>
                )}
              </div>
            ))}
          </div>
        </div>
      );
    }

    // 5b. Fluid Tank (md: 210px, fluid slot readout + out-0 / out-1 filter badges)
    if (data.buildingId === 'fluid_tank') {
      const filters = data.portOutFilters ?? {};
      const out0Item = filters['out-0'] ? ITEMS_BY_ID[filters['out-0']] : null;
      const out1Item = filters['out-1'] ? ITEMS_BY_ID[filters['out-1']] : null;
      const displayFluid = topStoredItem ?? out0Item ?? out1Item;

      return (
        <div className="flex w-full flex-col gap-1.5">
          <div className="flex w-full items-center gap-2">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[3px] border border-sky/40 bg-cell">
              {displayFluid ? (
                <GameIcon
                  kind="item"
                  id={displayFluid.id}
                  size={32}
                  alt={displayFluid.name}
                  fallbackCode={displayFluid.shortCode}
                  fallbackTone={displayFluid.tone}
                />
              ) : (
                <span className="text-[10px] font-bold text-fg-muted">空罐</span>
              )}
            </div>
            <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
              <span className="truncate text-[11.5px] font-bold leading-tight text-fg-primary">
                {topStoredItem ? topStoredItem.name : '流体专用储罐'}
              </span>
              <span className="truncate text-[14px] font-extrabold leading-tight text-sky tabular-nums">
                {storedCount.toLocaleString()}{' '}
                <span className="text-[10px] font-semibold text-fg-muted">
                  / {(storageCapMetrics?.maxItemCapacity ?? storageSlotLimit * 100).toLocaleString()}
                </span>
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1 text-[10px] tabular-nums">
            {[
              { handle: 'out-0', label: '出1', item: out0Item },
              { handle: 'out-1', label: '出2', item: out1Item },
            ].map((slot) => (
              <div
                key={slot.handle}
                className={cn(
                  'flex min-w-0 items-center gap-1 rounded-[2px] border px-1.5 py-0.5',
                  slot.item
                    ? 'border-teal/45 bg-teal-soft/40 text-fg-primary'
                    : 'border-subtle bg-cell text-fg-muted',
                )}
              >
                <span className="shrink-0 font-semibold text-fg-muted">
                  {slot.label}:
                </span>
                {slot.item ? (
                  <>
                    <GameIcon
                      kind="item"
                      id={slot.item.id}
                      size={13}
                      alt={slot.item.name}
                      fallbackCode={slot.item.shortCode}
                      fallbackTone={slot.item.tone}
                    />
                    <span className="truncate font-semibold">{slot.item.shortCode}</span>
                  </>
                ) : (
                  <span className="truncate">自动</span>
                )}
              </div>
            ))}
          </div>
        </div>
      );
    }

    // 5c. Planetary / Interstellar Logistics Station (xl: 272px)
    if (
      data.buildingId === 'planetary_logistics_station' ||
      data.buildingId === 'interstellar_logistics_station'
    ) {
      const isIls = data.buildingId === 'interstellar_logistics_station';
      const droneCount = runtime?.droneCount ?? data.droneCount ?? 0;
      const vesselCount = runtime?.vesselCount ?? data.vesselCount ?? 0;
      const warperCount = runtime?.warperCount ?? data.warperCount ?? 0;
      const warpStarved = Boolean(runtime?.warpStarved);
      const showWarperRow =
        isIls &&
        (unlockedTechIds.includes('space_warper_systems') ||
          warperCount > 0 ||
          warpStarved);
      const activeDrones = runtime?.activeDrones ?? 0;
      const activeVessels = runtime?.activeVessels ?? 0;
      const configuredSlots = (data.logisticsSlots ?? []).filter(
        (s): s is typeof s & { itemId: ItemId } => Boolean(s.itemId && ITEMS_BY_ID[s.itemId]),
      );
      const outFilters = Object.entries(data.portOutFilters ?? {}).filter(
        ([, itemId]) => Boolean(itemId && ITEMS_BY_ID[itemId]),
      ) as Array<[string, ItemId]>;

      return (
        <div className="flex w-full flex-col gap-1.5">
          {/* Vehicle badges + live throughput */}
          <div className="flex items-center justify-between gap-1 text-[10.5px] tabular-nums">
            <div className="flex items-center gap-1">
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-[2px] border px-1.5 py-0.5 font-bold',
                  activeDrones > 0
                    ? 'border-teal/55 bg-teal-soft text-teal'
                    : droneCount > 0
                      ? 'border-subtle bg-cell text-fg-primary'
                      : 'border-subtle bg-cell text-fg-muted',
                )}
                title={`行星内物流运输机：${droneCount}/50（活跃 ${activeDrones}）`}
              >
                <Plane className="h-3 w-3" />
                <span>{droneCount}/50</span>
              </span>
              {isIls ? (
                <span
                  className={cn(
                    'inline-flex items-center gap-1 rounded-[2px] border px-1.5 py-0.5 font-bold',
                    activeVessels > 0
                      ? 'border-quantum/55 bg-quantum-soft text-quantum'
                      : vesselCount > 0
                        ? 'border-subtle bg-cell text-fg-primary'
                        : 'border-subtle bg-cell text-fg-muted',
                  )}
                  title={`星际物流运输船：${vesselCount}/10（活跃 ${activeVessels}）`}
                >
                  <Rocket className="h-3 w-3" />
                  <span>{vesselCount}/10</span>
                </span>
              ) : null}
            </div>
            <span
              className={cn(
                'font-extrabold',
                throughput > 0 ? 'text-teal' : 'text-fg-muted',
              )}
            >
              {throughput.toFixed(1)}
              <span className="text-[9.5px] font-semibold"> /m</span>
            </span>
          </div>

          {/* Space Warper Reserve & Cross-System Warp Starvation Alert (ILS) */}
          {showWarperRow ? (
            <div className="flex items-center justify-between gap-1.5 rounded-[2px] border border-subtle bg-cell px-1.5 py-0.5 text-[10.5px] tabular-nums">
              <span className="inline-flex min-w-0 items-center gap-1 text-fg-secondary">
                <GameIcon
                  kind="item"
                  id="space_warper"
                  size={14}
                  alt="空间翘曲器"
                  fallbackCode="WRP"
                  fallbackTone="purple"
                />
                <span className="truncate">翘曲器</span>
              </span>
              <div className="flex shrink-0 items-center gap-1.5">
                {warpStarved ? (
                  <StateTag
                    tone="orange"
                    bordered
                    className="text-[9.5px]"
                    title="跨星系运输航线正等待装填空间翘曲器（每航次消耗 2 枚）"
                  >
                    缺翘曲器
                  </StateTag>
                ) : null}
                <span
                  className={cn(
                    'font-bold',
                    warpStarved
                      ? 'text-amber'
                      : warperCount > 0
                        ? 'text-quantum'
                        : 'text-fg-muted',
                  )}
                >
                  {warperCount} / 200
                </span>
              </div>
            </div>
          ) : null}

          {/* Logistics Slots Summary */}
          {configuredSlots.length > 0 ? (
            <div className="flex flex-col gap-1">
              {configuredSlots.map((slot, idx) => {
                const item = ITEMS_BY_ID[slot.itemId];
                const stock = runtime?.logisticsStorage?.[slot.itemId] ?? 0;
                const localBadge = formatLogisticsModeCode(slot.localMode);
                const remoteBadge = isIls
                  ? formatLogisticsModeCode(slot.remoteMode)
                  : null;
                return (
                  <div
                    key={`${slot.itemId}-${idx}`}
                    className="flex items-center justify-between gap-1 rounded-[2px] border border-subtle bg-cell px-1.5 py-0.5 text-[10.5px] tabular-nums"
                  >
                    <div className="flex min-w-0 items-center gap-1">
                      <GameIcon
                        kind="item"
                        id={item.id}
                        size={15}
                        alt={item.name}
                        fallbackCode={item.shortCode}
                        fallbackTone={item.tone}
                      />
                      <span className="truncate font-semibold text-fg-primary">
                        {item.name}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <span
                        title={`行星内: ${slot.localMode}`}
                        className={cn(
                          'rounded-[2px] border px-1 text-[9.5px] font-bold leading-tight',
                          localBadge.className,
                        )}
                      >
                        {localBadge.label}
                      </span>
                      {remoteBadge ? (
                        <span
                          title={`星际: ${slot.remoteMode ?? 'storage'}`}
                          className={cn(
                            'rounded-[2px] border px-1 text-[9.5px] font-bold leading-tight',
                            remoteBadge.className,
                          )}
                        >
                          星{remoteBadge.label}
                        </span>
                      ) : null}
                      <span className="min-w-[34px] text-right font-bold text-sky">
                        {formatCompactStock(stock)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="rounded-[2px] border border-subtle bg-cell px-2 py-1.5 text-center text-[10.5px] text-fg-muted">
              未配置物流槽 · 在右侧检视器添加物料
            </div>
          )}

          {/* Output Port Filter Strip */}
          {outFilters.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1 border-t border-subtle pt-1 text-[9.5px] tabular-nums">
              <span className="font-semibold text-fg-muted">出滤:</span>
              {outFilters.map(([handleId, itemId]) => {
                const item = ITEMS_BY_ID[itemId];
                const portIdx = Number(handleId.replace('out-', '')) + 1;
                return (
                  <span
                    key={handleId}
                    title={`输出口 #${portIdx}: ${item.name}`}
                    className="inline-flex items-center gap-0.5 rounded-[2px] border border-subtle bg-base px-1 py-0.5 text-fg-secondary"
                  >
                    <span className="font-bold text-teal">#{portIdx}</span>
                    <GameIcon
                      kind="item"
                      id={item.id}
                      size={12}
                      alt={item.name}
                      fallbackCode={item.shortCode}
                      fallbackTone={item.tone}
                    />
                  </span>
                );
              })}
            </div>
          ) : null}
        </div>
      );
    }

    // 5d. Orbital Collector (md: 220px, Gas Giant H2/D2 or Ice Giant Fire Ice/H2 + built-in interstellar supply)
    if (data.buildingId === 'orbital_collector') {
      const isIceGiant =
        data.veinResource === 'fire_ice' ||
        ports.outputs[0]?.itemId === 'fire_ice' ||
        (runtime?.logisticsStorage?.fire_ice ?? 0) > 0;
      const primaryItem = isIceGiant
        ? { id: 'fire_ice' as const, name: '可燃冰', code: 'ICE', tone: 'blue' as const, baseRate: 120 }
        : { id: 'hydrogen' as const, name: '氢', code: 'H2', tone: 'blue' as const, baseRate: 120 };
      const secondaryItem = isIceGiant
        ? { id: 'hydrogen' as const, name: '氢', code: 'H2', tone: 'teal' as const, baseRate: 60 }
        : { id: 'deuterium' as const, name: '重氢', code: 'D2', tone: 'purple' as const, baseRate: 20 };

      const primaryStock = Math.floor(
        runtime?.logisticsStorage?.[primaryItem.id] ?? 0,
      );
      const secondaryStock = Math.floor(
        runtime?.logisticsStorage?.[secondaryItem.id] ?? 0,
      );
      const miningBonus = getMiningBonusMultiplier(unlockedTechIds);
      const primaryRate = Math.round(primaryItem.baseRate * miningBonus);
      const secondaryRate = Math.round(secondaryItem.baseRate * miningBonus);
      const isOrbitalStarved = status === 'STARVED';
      return (
        <div className="flex w-full flex-col gap-1.5">
          <div className="flex w-full items-center gap-2">
            <div className="flex h-10 w-[64px] shrink-0 items-center justify-center gap-1 rounded-[3px] border border-quantum/45 bg-cell px-1">
              <GameIcon
                kind="item"
                id={primaryItem.id}
                size={24}
                alt={primaryItem.name}
                fallbackCode={primaryItem.code}
                fallbackTone={primaryItem.tone}
              />
              <GameIcon
                kind="item"
                id={secondaryItem.id}
                size={24}
                alt={secondaryItem.name}
                fallbackCode={secondaryItem.code}
                fallbackTone={secondaryItem.tone}
              />
            </div>
            <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
              {isOrbitalStarved ? (
                <span className="truncate text-[10.5px] font-bold text-amber">
                  {isIceGiant ? '待接入冰巨轨道点' : '待接入巨星轨道点'}
                </span>
              ) : (
                <span className="truncate text-[10.5px] font-bold text-quantum tabular-nums">
                  {primaryItem.name} {primaryRate}/m · {secondaryItem.name} {secondaryRate}/m
                </span>
              )}
              <div className="flex items-center gap-1 text-[10px] text-fg-secondary tabular-nums">
                <StateTag tone="purple">星际供应</StateTag>
                <span className="truncate font-semibold text-sky">
                  {formatCompactStock(primaryStock)}/{formatCompactStock(secondaryStock)}
                </span>
              </div>
            </div>
          </div>
        </div>
      );
    }

    // 5e. Fractionator (lg: 248px, 99% H2 loop | 1% D2 output)
    if (data.buildingId === 'fractionator') {
      const d2Pct = Math.min(50, stackCount);
      const h2Pct = 100 - d2Pct;
      return (
        <div className="flex w-full flex-col gap-1.5">
          <div className="flex w-full items-center gap-2.5">
            <div className="flex h-12 w-[82px] shrink-0 items-center justify-center gap-1 rounded-[3px] border border-quantum/45 bg-cell px-1">
              <GameIcon
                kind="item"
                id="hydrogen"
                size={28}
                alt="氢"
                fallbackCode="H2"
                fallbackTone="blue"
              />
              <ArrowRight className="h-3 w-3 shrink-0 text-fg-muted" />
              <GameIcon
                kind="item"
                id="deuterium"
                size={28}
                alt="重氢"
                fallbackCode="D2"
                fallbackTone="purple"
              />
            </div>
            <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
              <span className="truncate text-[10.5px] font-bold text-quantum tabular-nums">
                氢回流 {h2Pct}% | 重氢 {d2Pct}%
              </span>
              <span
                className={cn(
                  'text-[15.5px] font-extrabold leading-tight tabular-nums',
                  throughput > 0 ? 'text-quantum' : 'text-fg-muted',
                )}
              >
                {throughput.toFixed(1)}{' '}
                <span className="text-[10.5px] font-semibold">/m 重氢</span>
              </span>
            </div>
          </div>
          {renderProliferatorRow()}
        </div>
      );
    }

    // 5f. Accumulator Array (xs: 176px, MJ energy + charge/discharge power + 10-seg bar)
    if (data.buildingId === 'accumulator_node') {
      const energyMj = (runtime?.accumulatorEnergyKj ?? 0) / 1000;
      const capMj = (runtime?.accumulatorCapacityKj ?? 90_000 * stackCount) / 1000;
      const pct = capMj > 0 ? Math.round((energyMj / capMj) * 100) : 0;
      return (
        <div className="flex w-full flex-col gap-0.5 tabular-nums">
          <div className="flex items-baseline justify-between gap-1">
            <span className="text-[10.5px] text-fg-secondary">储能</span>
            <span className="text-[13px] font-extrabold text-teal">
              {energyMj.toFixed(1)}
              <span className="text-[10px] font-semibold text-fg-muted">
                /{capMj.toFixed(0)} MJ
              </span>
            </span>
          </div>
          <div className="flex items-center justify-between text-[10px] text-fg-muted">
            <span>电量 {pct}%</span>
            <span
              className={cn(
                'font-semibold',
                powerKw > 0.5
                  ? 'text-teal'
                  : powerKw < -0.5
                    ? 'text-sky'
                    : 'text-fg-muted',
              )}
            >
              {powerKw > 0.5
                ? `放电 ${formatPowerKw(powerKw)}`
                : powerKw < -0.5
                  ? `充电 ${formatPowerKw(powerKw)}`
                  : '±1.5 MW/台'}
            </span>
          </div>
        </div>
      );
    }

    // 5g. Energy Exchanger (md: 220px, charge -45MW / discharge +45MW / standby, scaled by spray tier + load throttling)
    if (data.buildingId === 'energy_exchanger') {
      const mode = data.exchangerMode ?? 'standby';
      const spraySpeedMult =
        activeSprayLevel === 3
          ? 2.0
          : activeSprayLevel === 2
            ? 1.5
            : activeSprayLevel === 1
              ? 1.25
              : 1.0;
      const capMw = Number((45 * spraySpeedMult).toFixed(2));
      const modeTag =
        mode === 'charge'
          ? { label: `充电 (-${capMw}MW)`, tone: 'orange' as const }
          : mode === 'discharge'
            ? { label: `放电 (+${capMw}MW)`, tone: 'teal' as const }
            : { label: '待机 (0MW)', tone: 'muted' as const };
      const inItemId: ItemId =
        mode === 'discharge' ? 'accumulator_full' : 'accumulator';
      const outItemId: ItemId =
        mode === 'charge' ? 'accumulator_full' : 'accumulator';

      return (
        <div className="flex w-full flex-col gap-1.5">
          <div className="flex items-center justify-between gap-1">
            <StateTag tone={modeTag.tone}>{modeTag.label}</StateTag>
            <span
              className={cn(
                'text-[12.5px] font-extrabold tabular-nums',
                powerKw > 0
                  ? 'text-teal'
                  : powerKw < 0
                    ? 'text-amber'
                    : 'text-fg-muted',
              )}
            >
              {formatPowerKw(powerKw)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-1 rounded-[2px] border border-subtle bg-cell px-1.5 py-1 text-[10.5px] tabular-nums">
            <span className="inline-flex items-center gap-1">
              <GameIcon
                kind="item"
                id={inItemId}
                size={16}
                alt={ITEMS_BY_ID[inItemId].name}
                fallbackCode={ITEMS_BY_ID[inItemId].shortCode}
                fallbackTone={ITEMS_BY_ID[inItemId].tone}
              />
              <ArrowRight className="h-3 w-3 text-fg-muted" />
              <GameIcon
                kind="item"
                id={outItemId}
                size={16}
                alt={ITEMS_BY_ID[outItemId].name}
                fallbackCode={ITEMS_BY_ID[outItemId].shortCode}
                fallbackTone={ITEMS_BY_ID[outItemId].tone}
              />
            </span>
            <span className="font-semibold text-fg-secondary">
              {mode === 'standby'
                ? '检视器切模式'
                : `${throughput.toFixed(1)}/m · 载${loadRatioPct}%`}
            </span>
          </div>
        </div>
      );
    }

    // 5h. Mini Fusion Plant (md: 220px, deuteron_fuel_rod -> +15 MW, throttled by grid load + extra-bonus spray)
    if (data.buildingId === 'mini_fusion_plant') {
      const isFiring = powerKw > 0.5;
      const isFuelThrottled = !isFiring && status !== 'STARVED' && status !== 'HALT';
      return (
        <div className="flex w-full items-center gap-2">
          <div
            className={cn(
              'flex h-11 w-11 shrink-0 items-center justify-center rounded-[3px] border bg-cell',
              isFiring
                ? 'border-sky/55'
                : isFuelThrottled
                  ? 'border-subtle'
                  : 'border-danger/50',
            )}
          >
            <GameIcon
              kind="item"
              id="deuteron_fuel_rod"
              size={34}
              alt="氘核燃料棒"
              fallbackCode="DFR"
              fallbackTone="blue"
            />
          </div>
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
            <div className="flex items-center justify-between gap-1">
              <span
                className={cn(
                  'truncate text-[11px] font-semibold leading-tight',
                  isFiring
                    ? 'text-sky'
                    : isFuelThrottled
                      ? 'text-fg-secondary'
                      : 'text-danger',
                )}
              >
                {isFiring
                  ? '氘核聚变发电'
                  : isFuelThrottled
                    ? '节流待机 (0耗棒)'
                    : '待接氘核燃料棒'}
              </span>
              <span className="shrink-0 text-[10px] font-bold text-fg-muted tabular-nums">
                {loadRatioPct}%
              </span>
            </div>
            <span
              className={cn(
                'text-[15.5px] font-extrabold leading-tight tabular-nums',
                isFiring ? 'text-teal' : 'text-fg-muted',
              )}
            >
              {formatPowerKw(powerKw)}
            </span>
          </div>
        </div>
      );
    }

    // 5h2. Artificial Star (md: 220px, antimatter_fuel_rod -> +72.00 MW, up to +144 MW with Mk.III spray)
    if (data.buildingId === 'artificial_star') {
      const isFiring = powerKw > 0.5;
      const isFuelThrottled = !isFiring && status !== 'STARVED' && status !== 'HALT';
      return (
        <div className="flex w-full items-center gap-2">
          <div
            className={cn(
              'flex h-11 w-11 shrink-0 items-center justify-center rounded-[3px] border bg-cell',
              isFiring
                ? 'border-amber/55'
                : isFuelThrottled
                  ? 'border-subtle'
                  : 'border-danger/50',
            )}
          >
            <GameIcon
              kind="item"
              id="antimatter_fuel_rod"
              size={34}
              alt="反物质燃料棒"
              fallbackCode="AFR"
              fallbackTone="red"
            />
          </div>
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
            <div className="flex items-center justify-between gap-1">
              <span
                className={cn(
                  'truncate text-[11px] font-semibold leading-tight tabular-nums',
                  isFiring
                    ? 'text-amber'
                    : isFuelThrottled
                      ? 'text-fg-secondary'
                      : 'text-danger',
                )}
              >
                {isFiring
                  ? `湮灭燃棒 ${throughput.toFixed(2)}/m`
                  : isFuelThrottled
                    ? '节流待机 (0耗棒)'
                    : '待接反物质燃料棒'}
              </span>
              <span className="shrink-0 text-[10px] font-bold text-fg-muted tabular-nums">
                {loadRatioPct}%
              </span>
            </div>
            <span
              className={cn(
                'text-[15.5px] font-extrabold leading-tight tabular-nums',
                isFiring ? 'text-teal' : 'text-fg-muted',
              )}
            >
              {formatPowerKw(powerKw)}
            </span>
          </div>
        </div>
      );
    }

    // 5i. Vertical Launching Silo (md: 210px, small_carrier_rocket -> Dyson Shell)
    if (data.buildingId === 'vertical_launching_silo') {
      return (
        <div className="flex w-full items-center gap-2">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[3px] border border-amber/45 bg-cell">
            <GameIcon
              kind="item"
              id="small_carrier_rocket"
              size={36}
              alt="小型运载火箭"
              fallbackCode="RKT"
              fallbackTone="orange"
            />
          </div>
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
            <span className="truncate text-[11px] font-semibold text-amber">
              运载火箭发射
            </span>
            <span
              className={cn(
                'text-[15.5px] font-extrabold leading-tight tabular-nums',
                throughput > 0 ? 'text-amber' : 'text-fg-muted',
              )}
            >
              {throughput.toFixed(1)}{' '}
              <span className="text-[10.5px] font-semibold">/m</span>
            </span>
          </div>
        </div>
      );
    }

    // 6. Extractors (md: 220px; miner_mk2 displays overclock & drone direct-supply status)
    if (
      data.buildingId === 'miner_mk1' ||
      data.buildingId === 'miner_mk2' ||
      data.buildingId === 'water_pump' ||
      data.buildingId === 'oil_extractor'
    ) {
      const isMinerMk2 = data.buildingId === 'miner_mk2';
      const directPoolStock =
        isMinerMk2 && extractorItemId
          ? Math.floor(runtime?.logisticsStorage?.[extractorItemId] ?? 0)
          : 0;
      return (
        <div className="flex w-full flex-col gap-1.5">
          <div className="flex w-full items-center gap-2">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[3px] border border-subtle bg-cell">
              {extractorItem ? (
                <GameIcon
                  kind="item"
                  id={extractorItem.id}
                  size={36}
                  alt={extractorItem.name}
                  fallbackCode={extractorItem.shortCode}
                  fallbackTone={extractorItem.tone}
                />
              ) : (
                <span className="text-center text-[9.5px] font-bold leading-tight text-fg-muted">
                  待接
                  <br />
                  矿脉
                </span>
              )}
            </div>
            <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
              <span
                className={cn(
                  'truncate text-[11.5px] font-bold leading-tight',
                  extractorItem
                    ? TONE_TEXT_CLASS[extractorItem.tone]
                    : 'text-fg-muted',
                )}
              >
                {extractorItem ? extractorItem.name : '未接入矿脉'}
              </span>
              <span
                className={cn(
                  'text-[15.5px] font-extrabold leading-tight tabular-nums',
                  throughput > 0 ? TONE_TEXT_CLASS[statusTone] : 'text-fg-muted',
                )}
              >
                {throughput.toFixed(1)}{' '}
                <span className="text-[10.5px] font-semibold">/m</span>
              </span>
            </div>
          </div>
          {isMinerMk2 && (minerDirectSupply || minerOverclockRatio > 1.001) ? (
            <div className="flex items-center justify-between gap-1 rounded-[2px] border border-subtle bg-cell px-1.5 py-0.5 text-[10px] tabular-nums">
              {minerDirectSupply ? (
                <span className="inline-flex items-center gap-1 font-semibold text-sky">
                  <Plane className="h-3 w-3" />
                  <span>无人机直供</span>
                </span>
              ) : (
                <span className="text-fg-muted">仅传送带出矿</span>
              )}
              <span className="font-bold text-fg-secondary">
                {minerDirectSupply ? `${directPoolStock}/500` : `${Math.round(minerOverclockRatio * 100)}%`}
              </span>
            </div>
          ) : null}
        </div>
      );
    }

    // 7. Thermal Power Plant (md: 220px, throttled by grid load)
    if (data.buildingId === 'thermal_power_plant') {
      const isThermalFiring = powerKw > 0.5 && Boolean(fuelItem);
      const isFuelThrottled =
        !isThermalFiring && status !== 'STARVED' && status !== 'HALT' && Boolean(fuelItem);
      return (
        <div className="flex w-full items-center gap-2">
          <div
            className={cn(
              'flex h-11 w-11 shrink-0 items-center justify-center rounded-[3px] border bg-cell',
              isThermalFiring
                ? 'border-amber/50'
                : isFuelThrottled
                  ? 'border-subtle'
                  : 'border-danger/50',
            )}
          >
            {fuelItem ? (
              <GameIcon
                kind="item"
                id={fuelItem.id}
                size={36}
                alt={fuelItem.name}
                fallbackCode={fuelItem.shortCode}
                fallbackTone={fuelItem.tone}
              />
            ) : (
              <span className="text-[9.5px] font-bold text-danger">缺燃料</span>
            )}
          </div>
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
            <div className="flex items-center justify-between gap-1">
              <span
                className={cn(
                  'truncate text-[11px] font-semibold leading-tight',
                  isThermalFiring
                    ? 'text-amber'
                    : isFuelThrottled
                      ? 'text-fg-secondary'
                      : 'text-danger',
                )}
              >
                {isThermalFiring && fuelItem
                  ? `燃烧: ${fuelItem.name}`
                  : isFuelThrottled
                    ? '节流待机 (0耗料)'
                    : '待接入燃料'}
              </span>
              <span className="shrink-0 text-[10px] font-bold text-fg-muted tabular-nums">
                {loadRatioPct}%
              </span>
            </div>
            <span
              className={cn(
                'text-[15.5px] font-extrabold leading-tight tabular-nums',
                isThermalFiring ? 'text-teal' : 'text-amber',
              )}
            >
              {formatPowerKw(powerKw)}
            </span>
          </div>
        </div>
      );
    }

    // 8. Ray Receiver (md: 220px — power / photon dual mode + graviton lens 2x~4x catalyst)
    if (data.buildingId === 'ray_receiver') {
      const receiverMaxMw = Number((15 * rayLensCatalystMult).toFixed(2));
      return (
        <div className="flex w-full flex-col gap-1.5">
          <div className="flex items-center justify-between gap-1">
            <StateTag tone={rayReceiverIsPhoton ? 'orange' : 'teal'}>
              {rayReceiverIsPhoton ? '☀ 光子生成' : '⚡ 并网发电'}
            </StateTag>
            <StateTag tone={rayReceiverHasLens ? 'teal' : 'muted'}>
              {rayReceiverHasLens ? `透镜 ×${rayLensCatalystMult}` : '无催化'}
            </StateTag>
          </div>
          {rayReceiverIsPhoton ? (
            <div className="flex items-center gap-2">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[3px] border border-amber/45 bg-cell">
                <GameIcon
                  kind="item"
                  id="critical_photon"
                  size={28}
                  alt="临界光子"
                  fallbackCode="CPH"
                  fallbackTone="orange"
                />
              </div>
              <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate text-[10.5px] font-semibold text-amber">
                    临界光子凝聚
                  </span>
                  <span className="shrink-0 text-[10px] font-bold text-fg-muted tabular-nums">
                    {loadRatioPct}%
                  </span>
                </div>
                <span
                  className={cn(
                    'text-[14.5px] font-extrabold leading-tight tabular-nums',
                    throughput > 0 ? 'text-amber' : 'text-fg-muted',
                  )}
                >
                  {throughput.toFixed(1)}{' '}
                  <span className="text-[10px] font-semibold">/m</span>
                </span>
              </div>
            </div>
          ) : (
            <div className="flex w-full flex-col gap-0.5">
              <KvRow
                label="无线并网"
                value={formatPowerKw(powerKw)}
                tone={powerKw > 0 ? 'teal' : 'muted'}
              />
              <KvRow
                label="上限 / 负载"
                value={`+${receiverMaxMw.toFixed(2)} MW · ${loadRatioPct}%`}
                tone="purple"
              />
            </div>
          )}
        </div>
      );
    }

    // 9. EM Rail Ejector (md: 210px)
    if (data.buildingId === 'em_rail_ejector') {
      return (
        <div className="flex w-full items-center gap-2">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[3px] border border-amber/40 bg-cell">
            <GameIcon
              kind="item"
              id="solar_sail"
              size={36}
              alt="太阳帆"
              fallbackCode="SAL"
              fallbackTone="orange"
            />
          </div>
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
            <span className="truncate text-[11px] font-semibold text-amber">
              太阳帆弹射
            </span>
            <span
              className={cn(
                'text-[15.5px] font-extrabold leading-tight tabular-nums',
                throughput > 0 ? 'text-amber' : 'text-fg-muted',
              )}
            >
              {throughput.toFixed(1)}{' '}
              <span className="text-[10.5px] font-semibold">/m</span>
            </span>
          </div>
        </div>
      );
    }

    // 10. Recipe Crafters (lg: 248px / xl: 272px — full recipe dropdown + big product bay + ingredients)
    if (isRecipeMachine) {
      const primaryOut = activeRecipe?.outputs[0]
        ? ITEMS_BY_ID[activeRecipe.outputs[0].itemId]
        : null;
      const secondaryOut = activeRecipe?.outputs[1]
        ? ITEMS_BY_ID[activeRecipe.outputs[1].itemId]
        : null;
      const isDualOut = Boolean(primaryOut && secondaryOut);

      return (
        <div className="flex w-full flex-col gap-1.5">
          <div className="flex w-full items-center gap-2.5">
            {/* Left prominent product chamber: 82x48 dual bay or 48x48 single bay */}
            <div
              className={cn(
                'flex h-12 shrink-0 items-center justify-center rounded-[3px] border border-subtle bg-cell',
                isDualOut ? 'w-[82px] gap-1 px-1' : 'w-12',
              )}
            >
              {isDualOut && primaryOut && secondaryOut ? (
                <>
                  <GameIcon
                    kind="item"
                    id={primaryOut.id}
                    size={35}
                    alt={primaryOut.name}
                    fallbackCode={primaryOut.shortCode}
                    fallbackTone={primaryOut.tone}
                  />
                  <GameIcon
                    kind="item"
                    id={secondaryOut.id}
                    size={35}
                    alt={secondaryOut.name}
                    fallbackCode={secondaryOut.shortCode}
                    fallbackTone={secondaryOut.tone}
                  />
                </>
              ) : primaryOut ? (
                <GameIcon
                  kind="item"
                  id={primaryOut.id}
                  size={42}
                  alt={primaryOut.name}
                  fallbackCode={primaryOut.shortCode}
                  fallbackTone={primaryOut.tone}
                />
              ) : (
                <span className="text-[10px] font-bold text-fg-muted">NONE</span>
              )}
            </div>

            {/* Right recipe selector + throughput + ingredients */}
            <div className="flex min-w-0 flex-1 flex-col justify-center gap-1">
              {isVisitor ? (
                <span className="truncate text-[11.5px] font-semibold leading-tight text-fg-primary">
                  {activeRecipe?.name ?? '未选配方'}
                </span>
              ) : recipePickerOpen && unlockedRecipes ? (
                <RecipePickerPopover
                  recipes={buildingRecipes}
                  activeRecipeId={data.recipeId}
                  unlockedRecipeIds={unlockedRecipes}
                  speedMultiplier={buildingDef.speedMultiplier}
                  variant="node"
                  open={recipePickerOpen}
                  onOpenChange={setRecipePickerOpen}
                  onSelect={(r) => {
                    if (tryUpdateNodeConfig(id, { recipeId: r.id })) {
                      toast.info('已切换配方', {
                        description: `${data.label} → ${r.name}`,
                      });
                    }
                  }}
                />
              ) : (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setRecipePickerOpen(true);
                  }}
                  className="nodrag nopan flex w-full cursor-pointer items-center justify-between gap-1 rounded-[2px] border border-subtle bg-cell px-1.5 py-[3px] text-[12px] font-semibold leading-tight text-fg-primary transition-colors hover:border-teal hover:bg-hover"
                >
                  <span className="truncate">{activeRecipe?.name ?? '选择配方'}</span>
                  <ChevronDown className="h-3 w-3 shrink-0 text-fg-muted" />
                </button>
              )}

              {activeRecipe && activeRecipe.inputs.length > 3 ? (
                <div className="flex flex-col gap-1">
                  <span
                    className={cn(
                      'truncate text-[15.5px] font-extrabold leading-tight tabular-nums',
                      faultTone !== 'none'
                        ? TONE_TEXT_CLASS[faultTone]
                        : throughput > 0
                          ? TONE_TEXT_CLASS[statusTone]
                          : 'text-fg-muted',
                    )}
                  >
                    {throughput.toFixed(1)}{' '}
                    <span className="text-[10.5px] font-semibold">/m</span>
                  </span>
                  <div className="flex flex-wrap items-center gap-1 text-[9.5px] text-fg-secondary tabular-nums">
                    <span className="text-fg-muted">入:</span>
                    {activeRecipe.inputs.map((slot) => {
                      const inp = ITEMS_BY_ID[slot.itemId];
                      return (
                        <span
                          key={slot.itemId}
                          title={`${inp.name} ×${slot.amount}`}
                          className="inline-flex items-center gap-0.5 rounded-[2px] border border-subtle bg-cell px-1 py-0.5"
                        >
                          <GameIcon
                            kind="item"
                            id={inp.id}
                            size={12}
                            alt={inp.name}
                            fallbackCode={inp.shortCode}
                            fallbackTone={inp.tone}
                          />
                          <span className="font-semibold">{slot.amount}</span>
                        </span>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="flex items-baseline justify-between gap-1.5">
                  <span
                    className={cn(
                      'truncate text-[16px] font-extrabold leading-tight tabular-nums',
                      faultTone !== 'none'
                        ? TONE_TEXT_CLASS[faultTone]
                        : throughput > 0
                          ? TONE_TEXT_CLASS[statusTone]
                          : 'text-fg-muted',
                    )}
                  >
                    {throughput.toFixed(1)}{' '}
                    <span className="text-[10.5px] font-semibold">/m</span>
                  </span>

                  {activeRecipe ? (
                    <span className="inline-flex shrink-0 items-center gap-1 text-[10px] text-fg-secondary tabular-nums">
                      <span className="text-fg-muted">入:</span>
                      {activeRecipe.inputs.map((slot) => {
                        const inp = ITEMS_BY_ID[slot.itemId];
                        return (
                          <span
                            key={slot.itemId}
                            title={`${inp.name} ×${slot.amount}`}
                            className="inline-flex items-center gap-0.5"
                          >
                            <GameIcon
                              kind="item"
                              id={inp.id}
                              size={14}
                              alt={inp.name}
                              fallbackCode={inp.shortCode}
                              fallbackTone={inp.tone}
                            />
                            <span className="text-[9.5px] font-semibold">
                              {slot.amount}
                            </span>
                          </span>
                        );
                      })}
                    </span>
                  ) : null}
                </div>
              )}
            </div>
          </div>
          {isMatrixLab ? renderMatrixSpectrumStrip() : null}
          {renderProliferatorRow()}
        </div>
      );
    }

    // 11. Matrix Lab / Self-Evolution Lab — 6-Color Research Mode (xl: 256px)
    if (isMatrixLab && data.labMode === 'research') {
      const activeTech = activeTechId ? TECH_BY_ID[activeTechId] : null;
      const missingList = runtime?.missingResearchMatrices ?? [];
      const missingSet = new Set<ItemId>(missingList);
      const perStackRate = Number((4 * buildingDef.speedMultiplier).toFixed(1));
      const isSyncStarved =
        (runtime?.status === 'STARVED' || runtime?.status === 'IDLE') &&
        missingList.length > 0;
      const missingChannels = isSyncStarved
        ? RESEARCH_MATRIX_CHANNELS.filter((ch) => missingSet.has(ch.id))
        : [];
      const missingSummary =
        missingChannels.length === 1
          ? `缺 ${missingChannels[0].name}`
          : missingChannels.length > 1
            ? `缺 ${missingChannels.map((ch) => ch.shortLabel).join('+')}`
            : '';
      const missingDetailTitle =
        missingChannels.length > 0
          ? `同步缺料停机，请从${rotationSpec.inputSideLabel}任意输入口接入：${missingChannels
              .map((ch) => ch.name)
              .join('、')}`
          : undefined;

      return (
        <div className="flex w-full flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1">
              <span
                className={cn(
                  'truncate text-[11.5px] font-bold leading-tight',
                  activeTech ? 'text-fg-primary' : 'text-fg-muted',
                )}
              >
                {activeTech ? activeTech.name : '未选定科研课题'}
              </span>
              {queuedCount > 1 ? (
                <span
                  title={`科研队列共 ${queuedCount} 项（后续 ${queuedCount - 1} 项自动续研）`}
                  className="shrink-0 rounded-[2px] border border-quantum/40 bg-quantum-soft px-1 text-[9px] font-bold text-quantum tabular-nums"
                >
                  +{queuedCount - 1}
                </span>
              ) : null}
            </div>
            <span className="shrink-0 text-[10px] font-semibold text-fg-muted tabular-nums">
              {perStackRate}/m/层
            </span>
          </div>

          <div className="grid grid-cols-6 gap-1">
            {RESEARCH_MATRIX_CHANNELS.map((ch, idx) => {
              const buf =
                runtime?.inputBuffers.find((b) => b.itemId === ch.id) ??
                runtime?.inputBuffers.find((b) => b.handleId === ch.handleId) ??
                runtime?.inputBuffers[idx];
              const rawAmount = buf?.amount ?? 0;
              const hasStock = rawAmount > 0.01;
              const stockDisplay =
                rawAmount >= 1 ? String(Math.floor(rawAmount)) : '<1';
              const costVal = activeTech
                ? (activeTech.cost[ch.id as keyof typeof activeTech.cost] ?? 0)
                : 0;
              const required = Boolean(activeTech && costVal > 0);
              const isMissing = required && missingSet.has(ch.id);
              const slotTitle = isMissing
                ? `${ch.name} · 缺料停机（可从${rotationSpec.inputSideLabel}任意输入口接入传送带）`
                : hasStock
                  ? `${ch.name} · 缓冲 ${stockDisplay}`
                  : required
                    ? `${ch.name} · 课题必需 · 缓冲 0`
                    : `${ch.name} · 当前课题无需`;

              return (
                <div
                  key={ch.id}
                  title={slotTitle}
                  style={
                    hasStock
                      ? {
                          borderColor: ch.colorVar,
                          backgroundColor: ch.softVar,
                        }
                      : undefined
                  }
                  className={cn(
                    'flex flex-col items-center justify-center rounded-[2px] border py-0.5 tabular-nums',
                    hasStock
                      ? undefined
                      : isMissing
                        ? 'border-danger bg-danger-soft text-danger'
                        : required
                          ? 'border-amber/55 bg-amber-soft/30'
                          : 'border-subtle bg-cell opacity-45',
                  )}
                >
                  <GameIcon
                    kind="item"
                    id={ch.id}
                    size={15}
                    alt={ch.name}
                    fallbackCode={ch.code}
                    fallbackTone={ch.tone}
                  />
                  <span
                    style={hasStock ? { color: ch.colorVar } : undefined}
                    className={cn(
                      'text-[9px] leading-tight',
                      hasStock
                        ? 'font-extrabold'
                        : isMissing
                          ? 'font-extrabold text-danger'
                          : required
                            ? 'font-bold text-amber'
                            : 'font-bold text-fg-muted',
                    )}
                  >
                    {hasStock ? stockDisplay : isMissing ? '!' : required ? '0' : '-'}
                  </span>
                </div>
              );
            })}
          </div>

          {renderMatrixSpectrumStrip()}

          {isSyncStarved && missingSummary ? (
            <div
              title={missingDetailTitle}
              className="flex items-baseline justify-between gap-1.5"
            >
              <span className="shrink-0 text-[10.5px] font-semibold text-danger">
                同步缺料
              </span>
              <span className="truncate text-[11px] font-bold text-danger">
                {missingSummary}
              </span>
            </div>
          ) : (
            <div className="flex items-baseline justify-between gap-1">
              <span className="text-[10.5px] text-fg-muted">上传速率</span>
              <span
                className={cn(
                  'text-[14.5px] font-extrabold leading-tight tabular-nums',
                  throughput > 0 ? 'text-sky' : 'text-fg-muted',
                )}
              >
                {throughput.toFixed(1)}{' '}
                <span className="text-[10px] font-semibold">/m 矩阵</span>
              </span>
            </div>
          )}
          {renderProliferatorRow()}
        </div>
      );
    }

    // 12. Blueprint Sub-module (xl: 272px)
    if (data.buildingId === 'blueprint_module' && data.blueprint) {
      const bpOut0 = blueprintOutputItems[0]
        ? ITEMS_BY_ID[blueprintOutputItems[0]]
        : null;
      const bpOut1 = blueprintOutputItems[1]
        ? ITEMS_BY_ID[blueprintOutputItems[1]]
        : null;
      const bpDual = Boolean(bpOut0 && bpOut1);

      return (
        <div className="flex w-full items-center gap-2.5">
          <div
            className={cn(
              'flex h-12 shrink-0 items-center justify-center rounded-[3px] border border-quantum/50 bg-cell',
              bpDual ? 'w-[82px] gap-1 px-1' : 'w-12',
            )}
          >
            {bpDual && bpOut0 && bpOut1 ? (
              <>
                <GameIcon
                  kind="item"
                  id={bpOut0.id}
                  size={35}
                  alt={bpOut0.name}
                  fallbackCode={bpOut0.shortCode}
                  fallbackTone={bpOut0.tone}
                />
                <GameIcon
                  kind="item"
                  id={bpOut1.id}
                  size={35}
                  alt={bpOut1.name}
                  fallbackCode={bpOut1.shortCode}
                  fallbackTone={bpOut1.tone}
                />
              </>
            ) : bpOut0 ? (
              <GameIcon
                kind="item"
                id={bpOut0.id}
                size={40}
                alt={bpOut0.name}
                fallbackCode={bpOut0.shortCode}
                fallbackTone={bpOut0.tone}
              />
            ) : (
              <GameIcon
                kind="building"
                id="blueprint_module"
                size={36}
                alt={data.label}
                fallbackCode={shellCode}
                fallbackTone="purple"
              />
            )}
          </div>
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
            <span className="truncate text-[11px] font-semibold text-quantum tabular-nums">
              {data.blueprint.internalNodes.length} 单元 · {ports.inputs.length}进/{ports.outputs.length}出
            </span>
            <span
              className={cn(
                'text-[16px] font-extrabold leading-tight tabular-nums',
                throughput > 0 ? 'text-teal' : 'text-fg-muted',
              )}
            >
              {throughput.toFixed(1)}{' '}
              <span className="text-[10.5px] font-semibold">/m</span>
            </span>
          </div>
        </div>
      );
    }

    return (
      <KvRow
        label="实时速率"
        value={`${throughput.toFixed(1)} /m`}
        tone={statusTone}
      />
    );
  };

  const isLockedTerrain = isFixedTerrainBuilding(data.buildingId);

  const isRecipeFlowing =
    status === 'RUN' &&
    throughput > 0.05 &&
    hasInputConnected &&
    hasOutputConnected;

  const hasRecipeIoTooltip = Boolean(
    isRecipeMachine &&
      activeRecipe &&
      !isRecipeFlowing &&
      !recipePickerOpen &&
      !prolifPopoverOpen,
  );

  const renderRecipeIoTooltip = useCallback(() => {
    if (!activeRecipe) return null;

    const rateScale = (60 / activeRecipe.durationSec) * buildingDef.speedMultiplier * stackCount;
    let hintBadge = '产线未接通';
    let hintTone: SemanticTone = 'orange';
    if (!data.enabled || status === 'HALT') {
      hintBadge = '设施已停机';
      hintTone = 'red';
    } else if (status === 'BLOCKED') {
      hintBadge = '输出已满堵塞';
      hintTone = 'red';
    } else if (!hasInputConnected) {
      hintBadge = '待接入原料';
      hintTone = 'orange';
    } else if (!hasOutputConnected) {
      hintBadge = '待连接输出';
      hintTone = 'orange';
    } else if (status === 'STARVED') {
      hintBadge = '原料供给不足';
      hintTone = 'orange';
    } else if (status === 'LOW_PWR') {
      hintBadge = '电力不足';
      hintTone = 'orange';
    }

    return (
      <div className="min-w-[230px] max-w-[290px] space-y-2 py-0.5 tabular-nums">
        <div className="flex items-center justify-between gap-2 border-b border-subtle pb-1">
          <span className="truncate text-[11.5px] font-bold text-fg-primary">
            配方：{activeRecipe.name}
          </span>
          <StateTag tone={hintTone}>{hintBadge}</StateTag>
        </div>

        {/* Required Inputs */}
        <div className="space-y-1">
          <div className="text-[10.5px] font-semibold text-sky">
            需要输入材料（{rotationSpec.inputSideLabel}）
          </div>
          <div className="flex flex-wrap gap-1.5">
            {activeRecipe.inputs.map((slot, idx) => {
              const item = ITEMS_BY_ID[slot.itemId];
              const buf =
                runtime?.inputBuffers.find((b) => b.handleId === `in-${idx}`) ??
                runtime?.inputBuffers[idx];
              const hasStock = (buf?.amount ?? 0) > 0.05;
              const needRate = (slot.amount * rateScale).toFixed(0);
              return (
                <div
                  key={slot.itemId}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-[3px] border px-1.5 py-1 text-[11.5px]',
                    hasStock
                      ? 'border-subtle bg-cell text-fg-primary'
                      : 'border-amber/50 bg-amber-soft/50 text-fg-primary',
                  )}
                >
                  <GameIcon
                    kind="item"
                    id={item.id}
                    size={16}
                    alt={item.name}
                    fallbackCode={item.shortCode}
                    fallbackTone={item.tone}
                  />
                  <span className="font-semibold">{item.name}</span>
                  <span className="font-bold text-sky">×{slot.amount}</span>
                  <span className="text-[10px] text-fg-muted">{needRate}/m</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Produced Outputs */}
        <div className="space-y-1 border-t border-subtle pt-1.5">
          <div className="flex items-center gap-1 text-[10.5px] font-semibold text-teal">
            <ArrowRight className="h-3 w-3" />
            <span>将会输出材料（{rotationSpec.outputSideLabel}）</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {activeRecipe.outputs.map((slot) => {
              const item = ITEMS_BY_ID[slot.itemId];
              const outRate = (slot.amount * rateScale).toFixed(0);
              return (
                <div
                  key={slot.itemId}
                  className="inline-flex items-center gap-1.5 rounded-[3px] border border-subtle bg-cell px-1.5 py-1 text-[11.5px] text-fg-primary"
                >
                  <GameIcon
                    kind="item"
                    id={item.id}
                    size={16}
                    alt={item.name}
                    fallbackCode={item.shortCode}
                    fallbackTone={item.tone}
                  />
                  <span className="font-semibold">{item.name}</span>
                  <span className="font-bold text-teal">×{slot.amount}</span>
                  <span className="text-[10px] text-fg-muted">{outRate}/m</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }, [
    activeRecipe,
    buildingDef.speedMultiplier,
    data.enabled,
    hasInputConnected,
    hasOutputConnected,
    rotationSpec.inputSideLabel,
    rotationSpec.outputSideLabel,
    runtime?.inputBuffers,
    stackCount,
    status,
  ]);

  const verticalStackSpec: VerticalStackMeterSpec | undefined = useMemo(() => {
    if (buildingDef.stackKind !== 'vertical' || stackCount <= 1) {
      return undefined;
    }
    if (isMatrixLab) {
      const activeColorVars = data.enabled
        ? activeMatrixChannels.map((c) => c.colorVar)
        : [];
      const labTone: SemanticTone =
        faultTone === 'red'
          ? 'red'
          : faultTone === 'orange'
            ? 'orange'
            : activeColorVars.length > 0 || status === 'RUN'
              ? 'teal'
              : 'muted';
      return {
        floors: stackCount,
        cellColors: activeColorVars.length > 0 ? activeColorVars : undefined,
        fillRatio:
          activeColorVars.length === 0 && status === 'RUN' ? 1 : 0,
        tone: labTone,
        title:
          activeColorVars.length > 0
            ? `垂直叠塔 ${stackCount} 层 · ${activeColorVars.length} 色矩阵活跃`
            : `垂直叠塔 ${stackCount} 层`,
      };
    }

    const storageFill =
      storageSlotLimit > 0
        ? Math.max(0, Math.min(1, storageUsedSlots / storageSlotLimit))
        : Math.max(0, Math.min(1, bufferRatio));
    const fillPct = Math.round(storageFill * 100);
    const storageTone: SemanticTone =
      storageUsedSlots >= storageSlotLimit && storageSlotLimit > 0
        ? 'orange'
        : 'blue';
    return {
      floors: stackCount,
      fillRatio: storageFill,
      tone: storageTone,
      title: `垂直叠塔 ${stackCount} 层 · 已装填 ${storageUsedSlots}/${storageSlotLimit} 格 (${fillPct}%)`,
    };
  }, [
    activeMatrixChannels,
    bufferRatio,
    buildingDef.stackKind,
    data.enabled,
    faultTone,
    isMatrixLab,
    stackCount,
    status,
    storageSlotLimit,
    storageUsedSlots,
  ]);

  if (nodeLod === 'compact') {
    const estSize = estimateNodeSize(data);
    const stripeClass =
      isDragConflicting || faultTone === 'red'
        ? 'border-l-danger'
        : faultTone === 'orange'
          ? 'border-l-amber'
          : buildingDef.accent === 'blue'
            ? 'border-l-sky'
            : buildingDef.accent === 'orange'
              ? 'border-l-amber'
              : buildingDef.accent === 'red'
                ? 'border-l-danger'
                : buildingDef.accent === 'purple'
                  ? 'border-l-quantum'
                  : 'border-l-teal';
    const compactItemId: ItemId | null =
      activeRecipe?.outputs[0]?.itemId ??
      (data.buildingId === 'ore_vein'
        ? (data.veinResource ?? 'iron_ore')
        : null) ??
      extractorItemId ??
      storagePrimaryRefItemId ??
      splitterFilterItem?.id ??
      blueprintOutputItems[0] ??
      runtime?.activeItemId ??
      null;
    const compactItem = compactItemId ? ITEMS_BY_ID[compactItemId] : null;
    const compactMetric =
      data.buildingId === 'ore_vein'
        ? (isVeinDepleted ? '枯竭' : headerMeta)
        : buildingDef.powerKw > 0 ||
            data.buildingId === 'thermal_power_plant' ||
            data.buildingId === 'mini_fusion_plant' ||
            data.buildingId === 'artificial_star' ||
            data.buildingId === 'geothermal_power_plant' ||
            (data.buildingId === 'ray_receiver' && !rayReceiverIsPhoton)
          ? formatPowerKw(powerKw)
          : isSlotStorageNode
            ? `${formatCompactStock(storedCount)}`
            : `${throughput.toFixed(1)}/m`;
    const clampedBarPct = Math.round(
      Math.max(0, Math.min(1, bufferRatio)) * 100,
    );
    const barFillClass =
      faultTone === 'red'
        ? 'bg-danger'
        : faultTone === 'orange'
          ? 'bg-amber'
          : 'bg-teal';

    return (
      <AppContextMenu getItems={getMenuItems}>
        <div
          style={{ minHeight: estSize.height }}
          onContextMenu={(e) => {
            e.stopPropagation();
            useGraphStore.getState().setSelectedNodeId(id);
          }}
          className={cn(
            'relative flex flex-col justify-between overflow-visible rounded-[4px] border border-l-[3px] bg-panel font-mono text-fg-primary shadow-panel select-none',
            tierSpec.widthClass,
            stripeClass,
            isLockedTerrain && 'cursor-default',
            isDragConflicting
              ? 'border-danger ring-2 ring-danger/55'
              : selected
                ? 'border-teal shadow-node-selected'
                : faultTone === 'red'
                  ? 'border-danger'
                  : faultTone === 'orange'
                    ? 'border-amber'
                    : 'border-strong',
            !data.enabled && 'opacity-70',
          )}
        >
          {handles}
          <div className="flex items-center justify-between gap-1.5 rounded-t-[3px] border-b border-subtle bg-header px-2 py-1.5">
            <div className="flex min-w-0 items-center gap-1.5">
              <GameIcon
                kind="building"
                id={data.buildingId}
                size={24}
                alt={buildingDef.name}
                fallbackCode={shellCode}
                fallbackTone={buildingDef.accent}
              />
              <span className="truncate text-[12.5px] font-bold leading-tight text-fg-primary">
                [{shellCode}
                {stackCount > 1
                  ? buildingDef.stackKind === 'vertical'
                    ? `·${stackCount}F`
                    : `×${stackCount}`
                  : ''}] {displayTitle}
              </span>
            </div>
            <StateTag tone={statusTone} className="shrink-0">
              {displayStatusLabel}
            </StateTag>
          </div>
          <div className="flex flex-1 items-center justify-between gap-1.5 px-2.5 py-1.5 tabular-nums">
            <div className="flex min-w-0 items-center gap-1.5">
              {compactItem ? (
                <GameIcon
                  kind="item"
                  id={compactItem.id}
                  size={20}
                  alt={compactItem.name}
                  fallbackCode={compactItem.shortCode}
                  fallbackTone={compactItem.tone}
                />
              ) : null}
              <span className="truncate text-[11.5px] font-semibold text-fg-secondary">
                {activeRecipe?.name ?? compactItem?.name ?? headerMeta}
              </span>
            </div>
            <span
              className={cn(
                'shrink-0 text-[14px] font-extrabold leading-tight',
                TONE_TEXT_CLASS[statusTone],
              )}
            >
              {compactMetric}
            </span>
          </div>
          {showBufferBar ? (
            <div className="px-2.5 pb-1.5">
              <div className="h-[5px] w-full overflow-hidden rounded-[2px] bg-cell">
                <div
                  style={{ width: `${clampedBarPct}%` }}
                  className={cn('h-full rounded-[2px]', barFillClass)}
                />
              </div>
            </div>
          ) : null}
        </div>
      </AppContextMenu>
    );
  }

  return (
    <>
      <AppContextMenu getItems={getMenuItems}>
        <div
          className={isLockedTerrain ? 'cursor-default' : undefined}
          onContextMenu={(e) => {
            e.stopPropagation();
            useGraphStore.getState().setSelectedNodeId(id);
          }}
        >
          <AppTooltip
            content={hasRecipeIoTooltip ? renderRecipeIoTooltip : null}
            side="top"
            className="max-w-none px-2.5 py-2"
          >
            <div>
              <EngineeringNodeShell
                sizeTier={sizeTier}
                accentTone={buildingDef.accent}
                icon={
                  <GameIcon
                    kind="building"
                    id={data.buildingId}
                    size={tierSpec.compactDock ? 26 : 30}
                    alt={buildingDef.name}
                    fallbackCode={shellCode}
                    fallbackTone={buildingDef.accent}
                  />
                }
                code={shellCode}
                title={displayTitle}
                parallelCount={stackCount}
                verticalStack={verticalStackSpec}
                flowArrow={canRotate ? rotationSpec.arrow : undefined}
                flowRotated={rotation !== 0}
                headerBadge={headerBadge}
                headerMeta={headerMeta}
                headerMetaTone={headerMetaTone}
                statusLabel={displayStatusLabel}
                statusTone={statusTone}
                faultTone={faultTone}
                bufferRatio={bufferRatio}
                showBufferBar={showBufferBar}
                selected={selected}
                conflicting={isDragConflicting}
                disabled={!data.enabled}
                locked={isLockedTerrain}
                maxSidePorts={Math.max(ports.inputs.length, ports.outputs.length)}
                handles={handles}
              >
                {renderBody()}
              </EngineeringNodeShell>
            </div>
          </AppTooltip>
        </div>
      </AppContextMenu>

      {storageContentsOpen &&
      (data.buildingId === 'storage_mk1' ||
        data.buildingId === 'storage_mk2' ||
        data.buildingId === 'fluid_tank' ||
        data.buildingId === 'planetary_logistics_station' ||
        data.buildingId === 'interstellar_logistics_station' ||
        data.buildingId === 'orbital_collector') ? (
        <StorageContentsDialog
          open={storageContentsOpen}
          onOpenChange={setStorageContentsOpen}
          nodeId={id}
          nodeLabel={data.label}
          onOpenTransfer={(tab) => {
            setStorageTransferInitialTab(tab ?? 'withdraw');
            setStorageTransferOpen(true);
          }}
        />
      ) : null}

      {storageTransferOpen &&
      (data.buildingId === 'storage_mk1' ||
        data.buildingId === 'storage_mk2' ||
        data.buildingId === 'fluid_tank' ||
        data.buildingId === 'planetary_logistics_station' ||
        data.buildingId === 'interstellar_logistics_station' ||
        data.buildingId === 'orbital_collector') ? (
        <StorageTransferDialog
          open={storageTransferOpen}
          onOpenChange={setStorageTransferOpen}
          nodeId={id}
          nodeLabel={data.label}
          initialTab={storageTransferInitialTab}
        />
      ) : null}
    </>
  );
});
