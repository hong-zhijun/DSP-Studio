import { useUpdateNodeInternals, type Node, type NodeProps } from '@xyflow/react';
import {
  ArrowRight,
  ArrowUpFromLine,
  Copy,
  PackageOpen,
  Pickaxe,
  Power,
  RotateCw,
  Trash2,
} from 'lucide-react';
import { memo, useEffect, useMemo, useState } from 'react';
import { StorageTransferDialog } from '@/app/components/StorageTransferDialog';
import { RecipePickerPopover } from '@/components/RecipePickerPopover';
import {
  AppContextMenu,
  AppTooltip,
  GameIcon,
  KvRow,
  StateTag,
  toast,
  useConfirm,
  type AppMenuEntry,
} from '@/components/ui';
import { BUILDINGS_BY_ID } from '@/data/buildings';
import {
  ITEMS_BY_ID,
  SOLID_ORE_IDS,
  STORAGE_SLOTS_PER_STACK,
  type ItemId,
} from '@/data/items';
import { getNodePorts } from '@/data/ports';
import { RECIPES_BY_ID, getRecipesForBuilding } from '@/data/recipes';
import { isFixedTerrainBuilding } from '@/data/starterPlanet';
import { TECH_BY_ID, getUnlockedRecipes } from '@/data/techTree';
import type { EngineNodeStatus } from '@/engine/protocol';
import { cn } from '@/lib/cn';
import {
  demolishNodeWithRefund,
  handMineResource,
  tryDuplicateNode,
} from '@/services/factoryActions';
import {
  useAuthStore,
  useGraphStore,
  useNodeRuntime,
  useRuntimeStore,
} from '@/stores';
import type { FactoryNodeData, SemanticTone } from '@/types';
import { EngineeringHandle } from '../components/EngineeringHandle';
import {
  EngineeringNodeShell,
  NODE_TIER_SPECS,
  getBuildingSizeTier,
} from '../components/EngineeringNodeShell';
import {
  getRotationSpec,
  normalizeNodeRotation,
  stepNodeRotation,
} from '../rotation';

const TONE_TEXT_CLASS: Record<SemanticTone, string> = {
  teal: 'text-teal',
  blue: 'text-sky',
  orange: 'text-amber',
  red: 'text-danger',
  purple: 'text-quantum',
  muted: 'text-fg-muted',
};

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

export const FactoryNode = memo(function FactoryNode({
  id,
  data,
  selected,
}: NodeProps<Node<FactoryNodeData>>) {
  const runtime = useNodeRuntime(id);
  const isVisitor = useAuthStore((s) => s.visitorMode.active);
  const unlockedTechIds = useRuntimeStore((s) => s.global.unlockedTechIds);
  const activeTechId = useRuntimeStore((s) => s.global.activeTechId);
  const confirm = useConfirm();
  const updateNodeInternals = useUpdateNodeInternals();
  const [recipePickerOpen, setRecipePickerOpen] = useState(false);
  const [storageTransferOpen, setStorageTransferOpen] = useState(false);
  const [minePulse, setMinePulse] = useState(0);

  const hasInputConnected = useGraphStore((s) => {
    const edges = s.graphs[s.activeBoardId]?.edges;
    if (!edges) return false;
    return edges.some((e) => e.target === id);
  });
  const hasOutputConnected = useGraphStore((s) => {
    const edges = s.graphs[s.activeBoardId]?.edges;
    if (!edges) return false;
    return edges.some((e) => e.source === id);
  });

  const buildingDef = BUILDINGS_BY_ID[data.buildingId];
  const sizeTier = getBuildingSizeTier(data.buildingId);
  const tierSpec = NODE_TIER_SPECS[sizeTier];
  const ports = useMemo(() => getNodePorts(data), [data]);
  const rotation = normalizeNodeRotation(data.rotation);
  const rotationSpec = getRotationSpec(rotation);
  const canRotate = ports.inputs.length > 0 || ports.outputs.length > 0;

  useEffect(() => {
    updateNodeInternals(id);
  }, [id, rotation, ports.inputs.length, ports.outputs.length, updateNodeInternals]);

  const status: EngineNodeStatus =
    runtime?.status ?? (data.enabled ? 'IDLE' : 'HALT');
  const statusTone = resolveStatusTone(status, buildingDef.accent);
  const faultTone = resolveFaultTone(status);
  const bufferRatio = runtime?.bufferRatio ?? 0;
  const throughput = runtime?.throughputPerMin ?? 0;
  const powerKw =
    runtime?.powerKw ?? buildingDef.powerKw * (data.stackCount || 1);
  const stackCount = Math.max(1, data.stackCount || 1);

  const buildingRecipes = useMemo(
    () => getRecipesForBuilding(data.buildingId),
    [data.buildingId],
  );
  const unlockedRecipes = useMemo(
    () => getUnlockedRecipes(unlockedTechIds),
    [unlockedTechIds],
  );

  const isRecipeMachine =
    buildingRecipes.length > 0 &&
    !(data.buildingId === 'matrix_lab' && data.labMode === 'research');
  const activeRecipe = data.recipeId ? RECIPES_BY_ID[data.recipeId] : undefined;

  const menuItems = useMemo<AppMenuEntry[]>(() => {
    const code =
      data.buildingId === 'blueprint_module'
        ? (data.blueprint?.code ?? 'MOD')
        : buildingDef.code;

    if (isVisitor) {
      return [
        { type: 'label', id: 'hdr', label: `READ-ONLY // ${code}` },
        {
          id: 'inspect',
          label: '在检视面板查看详情',
          onSelect: () => useGraphStore.getState().setSelectedNodeId(id),
        },
      ];
    }

    const entries: AppMenuEntry[] = [
      { type: 'label', id: 'hdr', label: `UNIT // ${code}` },
    ];

    if (data.buildingId === 'storage_mk1') {
      entries.push({
        id: 'storage-transfer',
        label: '取出材料到背包 / 存取',
        icon: <ArrowUpFromLine className="h-3.5 w-3.5 text-teal" />,
        onSelect: () => setStorageTransferOpen(true),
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
          useGraphStore.getState().updateNodeData(id, {
            rotation: stepNodeRotation(rotation, 90),
          });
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

    if (data.buildingId !== 'ore_vein') {
      entries.push({
        id: 'toggle',
        label: data.enabled ? '停机休眠 (HALT)' : '启动运行 (RUN)',
        icon: <Power className="h-3.5 w-3.5" />,
        shortcut: 'Space',
        onSelect: () => {
          useGraphStore
            .getState()
            .updateNodeData(id, { enabled: !data.enabled });
          toast.info(data.enabled ? '设施已停机' : '设施已启动', {
            description: data.label,
          });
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
    id,
    isVisitor,
    rotation,
    rotationSpec.shortLabel,
  ]);

  const handles = (
    <>
      {ports.inputs.map((port, idx) => (
        <EngineeringHandle
          key={port.id}
          id={port.id}
          direction="in"
          position={rotationSpec.inputPosition}
          portIndex={idx}
          portTotal={ports.inputs.length}
          title={`输入口 (${rotationSpec.inputSideLabel}): ${port.label}`}
        />
      ))}
      {ports.outputs.map((port, idx) => (
        <EngineeringHandle
          key={port.id}
          id={port.id}
          direction="out"
          position={rotationSpec.outputPosition}
          portIndex={idx}
          portTotal={ports.outputs.length}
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
  const storedCount =
    data.buildingId === 'storage_mk1'
      ? Math.round(
          (runtime?.storageSummary ?? []).reduce((a, b) => a + b.amount, 0),
        )
      : 0;
  const storageUsedSlots = runtime?.storageUsedSlots ?? 0;
  const storageSlotLimit =
    runtime?.storageSlotLimit ?? STORAGE_SLOTS_PER_STACK * stackCount;
  const storageAutoLimitRatio = data.storageLimitRatio ?? 1;
  const topStoredItem =
    data.buildingId === 'storage_mk1' && runtime?.storageSummary?.[0]
      ? ITEMS_BY_ID[runtime.storageSummary[0].itemId]
      : null;
  const storageFilterItem =
    data.buildingId === 'storage_mk1' && data.storageOutFilter
      ? ITEMS_BY_ID[data.storageOutFilter]
      : null;

  const extractorItemId: ItemId | null =
    data.buildingId === 'miner_mk1' ||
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
    data.buildingId !== 'wind_turbine' &&
    data.buildingId !== 'solar_panel' &&
    data.buildingId !== 'landing_pod';

  // Header Row 2 secondary metric
  let headerMeta: string;
  let headerMetaTone: SemanticTone = 'muted';
  if (data.buildingId === 'ore_vein') {
    headerMeta = data.veinYieldRate
      ? `丰度 ${data.veinYieldRate}/m`
      : '∞ 无限储量';
    headerMetaTone = data.veinYieldRate ? 'orange' : 'blue';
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
  } else if (data.buildingId === 'storage_mk1') {
    headerMeta =
      storageAutoLimitRatio < 1
        ? `${storageUsedSlots}/${storageSlotLimit}格 · 限${Math.round(storageAutoLimitRatio * 100)}%`
        : `${storageUsedSlots}/${storageSlotLimit} 格`;
    headerMetaTone = storageUsedSlots >= storageSlotLimit ? 'orange' : 'blue';
  } else if (
    data.buildingId === 'wind_turbine' ||
    data.buildingId === 'solar_panel'
  ) {
    headerMeta = '免燃料并网';
    headerMetaTone = 'muted';
  } else if (
    data.buildingId === 'thermal_power_plant' ||
    data.buildingId === 'ray_receiver'
  ) {
    headerMeta =
      data.buildingId === 'ray_receiver' ? '效率 80%' : '额定 +2.16M';
    headerMetaTone = data.buildingId === 'ray_receiver' ? 'purple' : 'muted';
  } else {
    headerMeta = formatPowerKw(powerKw);
    headerMetaTone = powerKw > 0 ? 'teal' : 'muted';
  }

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

    // 2. Natural Ore Vein (sm: 192px, no buffer bar, solid ores support hand-mining)
    if (data.buildingId === 'ore_vein') {
      const resId = data.veinResource ?? 'iron_ore';
      const res = ITEMS_BY_ID[resId];
      const canHandMine = SOLID_ORE_IDS.includes(res.id) && !isVisitor;
      return (
        <div className="flex w-full flex-col gap-1.5">
          <div className="flex w-full items-center gap-2">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[3px] border border-subtle bg-cell">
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
                  TONE_TEXT_CLASS[res.tone],
                )}
              >
                {res.name}
              </span>
              <span className="text-[11px] text-fg-secondary tabular-nums">
                {ports.outputs.length} 路采集接口
              </span>
            </div>
          </div>
          {canHandMine ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (handMineResource(res.id, 5)) {
                  setMinePulse((c) => c + 1);
                }
              }}
              className="nodrag nopan flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-[3px] border border-strong bg-cell px-2 py-1 text-[11.5px] font-semibold text-fg-primary transition-colors hover:border-teal hover:bg-teal-soft hover:text-teal active:scale-[0.98]"
            >
              <Pickaxe className="h-3.5 w-3.5 text-teal" />
              <span>手采 +5</span>
              {minePulse > 0 ? (
                <span className="text-[10.5px] font-bold text-teal tabular-nums">
                  (已采 {minePulse * 5})
                </span>
              ) : null}
            </button>
          ) : null}
        </div>
      );
    }

    // 3. Splitter (sm: 192px)
    if (data.buildingId === 'splitter') {
      if (splitterFilterItem) {
        return (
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
        );
      }

      return (
        <div className="flex w-full flex-col gap-1">
          <KvRow
            label="分流策略"
            value={formatSplitterMode(data.splitterMode)}
            tone="blue"
          />
          <KvRow
            label="转发速率"
            value={`${throughput.toFixed(1)} /m`}
            tone={throughput > 0 ? 'teal' : 'muted'}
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

    // 5. Storage Mk.I (md: 210px, compact icon + count + optional output filter + slot readout)
    if (data.buildingId === 'storage_mk1') {
      const displayItem = storageFilterItem ?? topStoredItem;
      const filteredStock = storageFilterItem
        ? Math.round(
            runtime?.storageSummary?.find(
              (entry) => entry.itemId === storageFilterItem.id,
            )?.amount ?? 0,
          )
        : storedCount;
      return (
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
            {storageFilterItem ? (
              <span className="truncate text-[11px] font-bold leading-tight text-teal">
                滤: {storageFilterItem.name}
              </span>
            ) : (
              <span className="truncate text-[12px] font-semibold leading-tight text-fg-primary">
                {topStoredItem ? topStoredItem.name : '待入库仓储'}
              </span>
            )}
            <span className="truncate text-[15px] font-extrabold leading-tight text-sky tabular-nums">
              {filteredStock}{' '}
              <span className="text-[10.5px] font-semibold text-fg-muted">
                {storageFilterItem && storedCount !== filteredStock
                  ? `/ 总 ${storedCount}`
                  : '· 右键取货'}
              </span>
            </span>
          </div>
        </div>
      );
    }

    // 6. Extractors (md: 210px)
    if (
      data.buildingId === 'miner_mk1' ||
      data.buildingId === 'water_pump' ||
      data.buildingId === 'oil_extractor'
    ) {
      return (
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
      );
    }

    // 7. Thermal Power Plant (md: 210px)
    if (data.buildingId === 'thermal_power_plant') {
      return (
        <div className="flex w-full items-center gap-2">
          <div
            className={cn(
              'flex h-11 w-11 shrink-0 items-center justify-center rounded-[3px] border bg-cell',
              fuelItem ? 'border-amber/50' : 'border-danger/50',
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
            <span
              className={cn(
                'truncate text-[11px] font-semibold leading-tight',
                fuelItem ? 'text-amber' : 'text-danger',
              )}
            >
              {fuelItem ? `燃烧: ${fuelItem.name}` : '待接入燃料'}
            </span>
            <span
              className={cn(
                'text-[15.5px] font-extrabold leading-tight tabular-nums',
                powerKw > 0 ? 'text-teal' : 'text-amber',
              )}
            >
              {formatPowerKw(powerKw)}
            </span>
          </div>
        </div>
      );
    }

    // 8. Ray Receiver (md: 210px)
    if (data.buildingId === 'ray_receiver') {
      return (
        <div className="flex w-full flex-col gap-1">
          <KvRow
            label="无线并网"
            value={formatPowerKw(powerKw)}
            tone={powerKw > 0 ? 'teal' : 'muted'}
          />
          <KvRow label="接收上限" value="+15.00 MW" tone="purple" />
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
            ) : (
              <RecipePickerPopover
                recipes={buildingRecipes}
                activeRecipeId={data.recipeId}
                unlockedRecipeIds={unlockedRecipes}
                speedMultiplier={buildingDef.speedMultiplier}
                variant="node"
                open={recipePickerOpen}
                onOpenChange={setRecipePickerOpen}
                onSelect={(r) => {
                  useGraphStore
                    .getState()
                    .updateNodeData(id, { recipeId: r.id });
                  toast.info('已切换配方', {
                    description: `${data.label} → ${r.name}`,
                  });
                }}
              />
            )}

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
          </div>
        </div>
      );
    }

    // 11. Matrix Lab — Research Mode (lg: 248px)
    if (data.buildingId === 'matrix_lab' && data.labMode === 'research') {
      const activeTech = activeTechId ? TECH_BY_ID[activeTechId] : null;
      return (
        <div className="flex w-full items-center gap-2.5">
          <div className="flex h-12 w-[68px] shrink-0 items-center justify-center gap-1 rounded-[3px] border border-sky/40 bg-cell px-1">
            <GameIcon
              kind="item"
              id="em_matrix"
              size={28}
              alt="电磁矩阵"
              fallbackCode="EM"
              fallbackTone="blue"
            />
            <GameIcon
              kind="item"
              id="energy_matrix"
              size={28}
              alt="能量矩阵"
              fallbackCode="EN"
              fallbackTone="red"
            />
          </div>
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
            <span
              className={cn(
                'truncate text-[11.5px] font-bold leading-tight',
                activeTech ? 'text-fg-primary' : 'text-fg-muted',
              )}
            >
              {activeTech ? activeTech.name : '未选定科研课题'}
            </span>
            <span
              className={cn(
                'text-[16px] font-extrabold leading-tight tabular-nums',
                throughput > 0 ? 'text-sky' : 'text-fg-muted',
              )}
            >
              {throughput.toFixed(1)}{' '}
              <span className="text-[10.5px] font-semibold">/m 科研消耗</span>
            </span>
          </div>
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

  const recipeIoTooltip = useMemo(() => {
    if (!isRecipeMachine || !activeRecipe || isRecipeFlowing || recipePickerOpen) {
      return null;
    }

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
              const buf = runtime?.inputBuffers[idx];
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
    isRecipeFlowing,
    isRecipeMachine,
    recipePickerOpen,
    rotationSpec.inputSideLabel,
    rotationSpec.outputSideLabel,
    runtime?.inputBuffers,
    stackCount,
    status,
  ]);

  return (
    <>
      <AppContextMenu items={menuItems}>
        <div
          className={isLockedTerrain ? 'cursor-default' : undefined}
          onContextMenu={(e) => {
            e.stopPropagation();
            useGraphStore.getState().setSelectedNodeId(id);
          }}
        >
          <AppTooltip
            content={recipeIoTooltip}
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
                flowArrow={canRotate ? rotationSpec.arrow : undefined}
                flowRotated={rotation !== 0}
                headerMeta={headerMeta}
                headerMetaTone={headerMetaTone}
                statusLabel={formatStatusLabel(status)}
                statusTone={statusTone}
                faultTone={faultTone}
                bufferRatio={bufferRatio}
                showBufferBar={showBufferBar}
                selected={selected}
                disabled={!data.enabled}
                locked={isLockedTerrain}
                handles={handles}
              >
                {renderBody()}
              </EngineeringNodeShell>
            </div>
          </AppTooltip>
        </div>
      </AppContextMenu>

      {data.buildingId === 'storage_mk1' ? (
        <StorageTransferDialog
          open={storageTransferOpen}
          onOpenChange={setStorageTransferOpen}
          nodeId={id}
          nodeLabel={data.label}
        />
      ) : null}
    </>
  );
});
