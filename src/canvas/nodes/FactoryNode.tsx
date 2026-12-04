import type { Node, NodeProps } from '@xyflow/react';
import {
  ChevronDown,
  Copy,
  PackageOpen,
  Power,
  Radio,
  Shield,
  Trash2,
  Zap,
} from 'lucide-react';
import { memo, useMemo } from 'react';
import {
  AppButton,
  AppContextMenu,
  AppPopover,
  GameIcon,
  toast,
  useConfirm,
  type AppMenuEntry,
} from '@/components/ui';
import { BUILDINGS_BY_ID } from '@/data/buildings';
import { ITEMS_BY_ID, type ItemId } from '@/data/items';
import { getNodePorts } from '@/data/ports';
import { RECIPES_BY_ID, getRecipesForBuilding } from '@/data/recipes';
import { isFixedTerrainBuilding } from '@/data/starterPlanet';
import { TECH_BY_ID, getUnlockedRecipes } from '@/data/techTree';
import type { EngineNodeStatus } from '@/engine/protocol';
import { cn } from '@/lib/cn';
import {
  demolishNodeWithRefund,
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
  NODE_CONTOUR_SPECS,
  getBuildingContour,
} from '../components/EngineeringNodeShell';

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

function formatMacroFault(status: EngineNodeStatus): string | null {
  switch (status) {
    case 'BLOCKED':
      return 'BLOCK';
    case 'STARVED':
      return 'STARV';
    case 'LOW_PWR':
      return 'LOWPW';
    case 'HALT':
      return 'HALT';
    default:
      return null;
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

function formatMacroPower(kw: number): string {
  if (Math.abs(kw) >= 1000) {
    const sign = kw > 0 ? '+' : '';
    return `${sign}${(kw / 1000).toFixed(kw >= 10000 ? 1 : 2)}M`;
  }
  const sign = kw > 0 ? '+' : '';
  return `${sign}${Math.round(kw)}k`;
}

function formatMacroRate(rate: number): string {
  if (rate <= 0) return '0/m';
  if (rate < 10) return `${rate.toFixed(1)}/m`;
  if (rate >= 1000) return `${(rate / 1000).toFixed(1)}k`;
  return `${Math.round(rate)}/m`;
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

  const buildingDef = BUILDINGS_BY_ID[data.buildingId];
  const contour = getBuildingContour(data.buildingId);
  const contourSpec = NODE_CONTOUR_SPECS[contour];
  const ports = useMemo(() => getNodePorts(data), [data]);

  const status: EngineNodeStatus =
    runtime?.status ?? (data.enabled ? 'IDLE' : 'HALT');
  const statusTone = resolveStatusTone(status, buildingDef.accent);
  const faultTone = resolveFaultTone(status);
  const bufferRatio =
    runtime?.bufferRatio ?? (data.buildingId === 'ore_vein' ? 1 : 0);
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
    confirm,
    data.blueprint,
    data.buildingId,
    data.enabled,
    data.label,
    id,
    isVisitor,
  ]);

  const handles = (
    <>
      {ports.inputs.map((port, idx) => (
        <EngineeringHandle
          key={port.id}
          id={port.id}
          direction="in"
          portIndex={idx}
          portTotal={ports.inputs.length}
          title={`输入口: ${port.label}`}
        />
      ))}
      {ports.outputs.map((port, idx) => (
        <EngineeringHandle
          key={port.id}
          id={port.id}
          direction="out"
          portIndex={idx}
          portTotal={ports.outputs.length}
          title={`输出口: ${port.label}`}
        />
      ))}
    </>
  );

  const shellCode =
    data.buildingId === 'blueprint_module'
      ? (data.blueprint?.code ?? 'MOD')
      : buildingDef.code;

  // Derived per-category telemetry shared by header meta, detail 1B body, and macro card
  const storedCount =
    data.buildingId === 'storage_mk1'
      ? Math.round(
          (runtime?.storageSummary ?? []).reduce((a, b) => a + b.amount, 0),
        )
      : 0;
  const storageCap = 2000 * stackCount;
  const topStoredItem =
    data.buildingId === 'storage_mk1' && runtime?.storageSummary?.[0]
      ? ITEMS_BY_ID[runtime.storageSummary[0].itemId]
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

  // Header Row 2 secondary metric (frees body height for big 1B product bay)
  let headerMeta: string;
  let headerMetaTone: SemanticTone = 'muted';
  if (data.buildingId === 'ore_vein') {
    headerMeta = data.veinYieldRate
      ? `${data.veinYieldRate}/m`
      : '∞ 无限储量';
    headerMetaTone = data.veinYieldRate ? 'orange' : 'blue';
  } else if (data.buildingId === 'landing_pod') {
    headerMeta = '+2.00 MW';
    headerMetaTone = 'teal';
  } else if (data.buildingId === 'splitter') {
    headerMeta = '2进/2出';
    headerMetaTone = 'blue';
  } else if (data.buildingId === 'storage_mk1') {
    headerMeta = `${stackCount}层 · ${storageCap}`;
    headerMetaTone = 'muted';
  } else if (
    data.buildingId === 'wind_turbine' ||
    data.buildingId === 'solar_panel' ||
    data.buildingId === 'thermal_power_plant' ||
    data.buildingId === 'ray_receiver'
  ) {
    headerMeta = formatPowerKw(powerKw);
    headerMetaTone = powerKw > 0 ? 'teal' : 'orange';
  } else {
    headerMeta = formatPowerKw(powerKw);
    headerMetaTone = powerKw > 0 ? 'teal' : 'muted';
  }

  // ==================== 1B NEAR-VIEW DETAIL BODY ====================
  const renderDetailBody = () => {
    // 1. Natural Ore Vein
    if (data.buildingId === 'ore_vein') {
      const resId = data.veinResource ?? 'iron_ore';
      const res = ITEMS_BY_ID[resId];
      return (
        <div className="flex w-full items-center gap-2.5">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[3px] border border-subtle bg-cell">
            <GameIcon
              kind="item"
              id={res.id}
              size={40}
              alt={res.name}
              fallbackCode={res.shortCode}
              fallbackTone={res.tone}
            />
          </div>
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
            <span
              className={cn(
                'truncate text-[12px] font-bold leading-tight',
                TONE_TEXT_CLASS[res.tone],
              )}
            >
              {res.name}
            </span>
            <span className="text-[11px] font-semibold text-fg-primary tabular-nums">
              {ports.outputs.length} 路输出口
            </span>
            <span
              className={cn(
                'truncate text-[10px] tabular-nums',
                data.veinYieldRate ? 'font-semibold text-amber' : 'text-fg-muted',
              )}
            >
              {data.veinYieldRate
                ? `油井丰度 ${data.veinYieldRate} /m`
                : '固定天然矿床'}
            </span>
          </div>
        </div>
      );
    }

    // 2. Icarus Landing Pod
    if (data.buildingId === 'landing_pod') {
      return (
        <div className="flex w-full items-center gap-2.5">
          <div className="flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-[3px] border border-teal/50 bg-teal-soft text-teal">
            <Shield className="h-5 w-5" />
            <span className="text-[9px] font-bold leading-none tracking-wider">
              CORE
            </span>
          </div>
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
            <span className="text-[16.5px] font-extrabold leading-tight text-teal tabular-nums">
              +2.00 MW
            </span>
            <span className="truncate text-[11px] font-semibold text-sky">
              2 路建材回收入口
            </span>
            <span className="truncate text-[10px] text-fg-muted">
              选中可空投应急建材
            </span>
          </div>
        </div>
      );
    }

    // 3. Extractors (Miner / Water Pump / Oil Extractor)
    if (
      data.buildingId === 'miner_mk1' ||
      data.buildingId === 'water_pump' ||
      data.buildingId === 'oil_extractor'
    ) {
      return (
        <div className="flex w-full items-center gap-2.5">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[3px] border border-subtle bg-cell">
            {extractorItem ? (
              <GameIcon
                kind="item"
                id={extractorItem.id}
                size={40}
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
                'truncate text-[11px] font-semibold leading-tight',
                extractorItem
                  ? TONE_TEXT_CLASS[extractorItem.tone]
                  : 'text-fg-muted',
              )}
            >
              {extractorItem ? extractorItem.name : '未接入天然矿脉'}
            </span>
            <span
              className={cn(
                'text-[16px] font-extrabold leading-tight tabular-nums',
                throughput > 0 ? TONE_TEXT_CLASS[statusTone] : 'text-fg-muted',
              )}
            >
              {throughput.toFixed(1)}{' '}
              <span className="text-[11px] font-semibold">/m</span>
            </span>
            <span className="truncate text-[10px] text-fg-muted">
              {data.buildingId === 'water_pump'
                ? '海岸抽水 · 60/m'
                : data.buildingId === 'oil_extractor'
                  ? '原油萃取 · 按丰度'
                  : '固体矿脉 · 30/m'}
            </span>
          </div>
        </div>
      );
    }

    // 4. Recipe Crafters (Smelter / Assembler / Oil Refinery / Chemical Plant / Craft Matrix Lab)
    if (isRecipeMachine) {
      const primaryOut = activeRecipe?.outputs[0]
        ? ITEMS_BY_ID[activeRecipe.outputs[0].itemId]
        : null;
      const secondaryOut = activeRecipe?.outputs[1]
        ? ITEMS_BY_ID[activeRecipe.outputs[1].itemId]
        : null;
      const isDualOut = Boolean(primaryOut && secondaryOut);

      return (
        <div className="flex w-full items-center gap-2">
          {/* Left big product chamber: 80x48 dual bay or 48x48 single bay */}
          <div
            className={cn(
              'flex h-12 shrink-0 items-center justify-center rounded-[3px] border border-subtle bg-cell',
              isDualOut ? 'w-[80px] gap-1 px-1' : 'w-12',
            )}
          >
            {isDualOut && primaryOut && secondaryOut ? (
              <>
                <GameIcon
                  kind="item"
                  id={primaryOut.id}
                  size={34}
                  alt={primaryOut.name}
                  fallbackCode={primaryOut.shortCode}
                  fallbackTone={primaryOut.tone}
                />
                <GameIcon
                  kind="item"
                  id={secondaryOut.id}
                  size={34}
                  alt={secondaryOut.name}
                  fallbackCode={secondaryOut.shortCode}
                  fallbackTone={secondaryOut.tone}
                />
              </>
            ) : primaryOut ? (
              <GameIcon
                kind="item"
                id={primaryOut.id}
                size={40}
                alt={primaryOut.name}
                fallbackCode={primaryOut.shortCode}
                fallbackTone={primaryOut.tone}
              />
            ) : (
              <span className="text-[10px] font-bold text-fg-muted">NONE</span>
            )}
          </div>

          {/* Right telemetry & recipe column */}
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
            {/* Top: Quick recipe switcher popover (nodrag) or read-only label */}
            {isVisitor ? (
              <span className="truncate text-[11px] font-semibold leading-tight text-fg-primary">
                {activeRecipe?.name ?? '未选配方'}
              </span>
            ) : (
              <AppPopover
                title="RECIPE // 快速切换配方"
                trigger={
                  <button
                    type="button"
                    className="nodrag inline-flex max-w-full cursor-pointer items-center justify-between gap-1 rounded-[2px] border border-subtle bg-cell px-1.5 py-[1px] text-[10.5px] font-semibold leading-tight text-fg-primary transition-colors hover:border-teal hover:bg-hover"
                  >
                    <span className="truncate">
                      {activeRecipe?.name ?? '选择配方'}
                    </span>
                    <ChevronDown className="h-3 w-3 shrink-0 text-fg-muted" />
                  </button>
                }
              >
                <div className="space-y-1">
                  {buildingRecipes.map((r) => {
                    const locked = !unlockedRecipes.has(r.id);
                    const outItem = ITEMS_BY_ID[r.outputs[0].itemId];
                    return (
                      <AppButton
                        key={r.id}
                        size="xs"
                        active={data.recipeId === r.id}
                        disabled={locked}
                        onClick={() => {
                          useGraphStore
                            .getState()
                            .updateNodeData(id, { recipeId: r.id });
                          toast.info('已切换配方', {
                            description: `${data.label} → ${r.name}`,
                          });
                        }}
                        className="w-full justify-between"
                      >
                        <span className="inline-flex items-center gap-1.5 truncate">
                          <GameIcon
                            kind="item"
                            id={outItem.id}
                            size={14}
                            fallbackCode={outItem.shortCode}
                            fallbackTone={outItem.tone}
                          />
                          <span className="truncate">{r.name}</span>
                        </span>
                        <span className="text-[10px] text-fg-muted">
                          {locked ? 'LOCKED' : `${r.durationSec}s`}
                        </span>
                      </AppButton>
                    );
                  })}
                </div>
              </AppPopover>
            )}

            {/* Middle: Large extra-bold tabular throughput */}
            <div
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
            </div>

            {/* Bottom: Compact input recipe ingredients row */}
            <div className="flex min-w-0 items-center gap-1 overflow-hidden text-[10px] text-fg-secondary tabular-nums">
              <span className="shrink-0 text-fg-muted">入:</span>
              {activeRecipe ? (
                <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
                  {activeRecipe.inputs.map((slot) => {
                    const inp = ITEMS_BY_ID[slot.itemId];
                    return (
                      <span
                        key={slot.itemId}
                        title={`${inp.name} ×${slot.amount}`}
                        className="inline-flex shrink-0 items-center gap-0.5"
                      >
                        <GameIcon
                          kind="item"
                          id={inp.id}
                          size={14}
                          alt={inp.name}
                          fallbackCode={inp.shortCode}
                          fallbackTone={inp.tone}
                        />
                        <span className="text-[9.5px] font-semibold text-fg-secondary">
                          {slot.amount}
                        </span>
                      </span>
                    );
                  })}
                </div>
              ) : (
                <span className="text-fg-muted">—</span>
              )}
            </div>
          </div>
        </div>
      );
    }

    // 5. Matrix Lab — Research Mode
    if (data.buildingId === 'matrix_lab' && data.labMode === 'research') {
      const activeTech = activeTechId ? TECH_BY_ID[activeTechId] : null;
      return (
        <div className="flex w-full items-center gap-2">
          <div className="flex h-12 w-[62px] shrink-0 items-center justify-center gap-1 rounded-[3px] border border-sky/40 bg-cell px-1">
            <GameIcon
              kind="item"
              id="em_matrix"
              size={25}
              alt="电磁矩阵"
              fallbackCode="EM"
              fallbackTone="blue"
            />
            <GameIcon
              kind="item"
              id="energy_matrix"
              size={25}
              alt="能量矩阵"
              fallbackCode="EN"
              fallbackTone="red"
            />
          </div>
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
            <span className="truncate text-[10px] font-semibold text-sky">
              科研上传 // TECH
            </span>
            <span
              className={cn(
                'truncate text-[11px] font-bold leading-tight',
                activeTech ? 'text-fg-primary' : 'text-fg-muted',
              )}
            >
              {activeTech ? activeTech.name : '未选定科技'}
            </span>
            <span
              className={cn(
                'text-[16px] font-extrabold leading-tight tabular-nums',
                throughput > 0 ? 'text-sky' : 'text-fg-muted',
              )}
            >
              {throughput.toFixed(1)}{' '}
              <span className="text-[10.5px] font-semibold">/m</span>
            </span>
          </div>
        </div>
      );
    }

    // 6. Splitter (Compact 180x120)
    if (data.buildingId === 'splitter') {
      return (
        <div className="flex w-full items-center gap-2">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[3px] border border-subtle bg-cell">
            {splitterFilterItem ? (
              <GameIcon
                kind="item"
                id={splitterFilterItem.id}
                size={34}
                alt={splitterFilterItem.name}
                fallbackCode={splitterFilterItem.shortCode}
                fallbackTone={splitterFilterItem.tone}
              />
            ) : (
              <GameIcon
                kind="building"
                id="splitter"
                size={30}
                alt="四向分流器"
                fallbackCode="SPL"
                fallbackTone="blue"
              />
            )}
          </div>
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
            <span className="truncate text-[10.5px] font-semibold leading-tight text-sky">
              {formatSplitterMode(data.splitterMode)}
            </span>
            <span
              className={cn(
                'text-[15.5px] font-extrabold leading-tight tabular-nums',
                throughput > 0 ? 'text-teal' : 'text-fg-muted',
              )}
            >
              {throughput.toFixed(1)}{' '}
              <span className="text-[10px] font-semibold">/m</span>
            </span>
            {splitterFilterItem ? (
              <span className="truncate text-[9.5px] font-semibold text-amber">
                滤: {splitterFilterItem.name}
              </span>
            ) : (
              <span className="truncate text-[9.5px] text-fg-muted">
                全物料转发
              </span>
            )}
          </div>
        </div>
      );
    }

    // 7. Storage Mk.I (Tower 212x150)
    if (data.buildingId === 'storage_mk1') {
      return (
        <div className="flex w-full items-center gap-2.5">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[3px] border border-subtle bg-cell">
            {topStoredItem ? (
              <GameIcon
                kind="item"
                id={topStoredItem.id}
                size={40}
                alt={topStoredItem.name}
                fallbackCode={topStoredItem.shortCode}
                fallbackTone={topStoredItem.tone}
              />
            ) : (
              <span className="text-[10px] font-bold text-fg-muted">空仓</span>
            )}
          </div>
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
            <span className="truncate text-[11px] font-semibold leading-tight text-fg-primary">
              {topStoredItem ? topStoredItem.name : '待入库缓冲'}
            </span>
            <span className="truncate text-[15.5px] font-extrabold leading-tight text-sky tabular-nums">
              {storedCount}
              <span className="text-[10.5px] font-semibold text-fg-muted">
                /{storageCap}
              </span>
            </span>
            <span
              className={cn(
                'truncate text-[10px] font-semibold',
                data.storageSyncMaterials === true
                  ? 'text-teal'
                  : 'text-fg-muted',
              )}
            >
              {data.storageSyncMaterials === true
                ? 'SYNC · 建材同步'
                : '仅本地缓冲'}
            </span>
          </div>
        </div>
      );
    }

    // 8. Clean Compact Power (Wind Turbine / Solar Panel, 184x120)
    if (
      data.buildingId === 'wind_turbine' ||
      data.buildingId === 'solar_panel'
    ) {
      const isSolar = data.buildingId === 'solar_panel';
      return (
        <div className="flex w-full items-center gap-2">
          <div
            className={cn(
              'flex h-10 w-10 shrink-0 items-center justify-center rounded-[3px] border',
              isSolar
                ? 'border-amber/40 bg-amber-soft text-amber'
                : 'border-teal/40 bg-teal-soft text-teal',
            )}
          >
            <Zap className="h-5 w-5" />
          </div>
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
            <span
              className={cn(
                'truncate text-[16px] font-extrabold leading-tight tabular-nums',
                powerKw > 0 ? 'text-teal' : 'text-amber',
              )}
            >
              {formatPowerKw(powerKw)}
            </span>
            <span className="truncate text-[10px] text-fg-muted">
              {isSolar ? '光伏免燃料阵列' : '风电清洁并网'}
            </span>
          </div>
        </div>
      );
    }

    // 9. Thermal Power Plant (Heavy Power 220x128)
    if (data.buildingId === 'thermal_power_plant') {
      return (
        <div className="flex w-full items-center gap-2.5">
          <div
            className={cn(
              'flex h-12 w-12 shrink-0 items-center justify-center rounded-[3px] border bg-cell',
              fuelItem ? 'border-amber/50' : 'border-danger/50',
            )}
          >
            {fuelItem ? (
              <GameIcon
                kind="item"
                id={fuelItem.id}
                size={38}
                alt={fuelItem.name}
                fallbackCode={fuelItem.shortCode}
                fallbackTone={fuelItem.tone}
              />
            ) : (
              <span className="text-center text-[9.5px] font-bold leading-tight text-danger">
                缺燃料
              </span>
            )}
          </div>
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
            <span
              className={cn(
                'truncate text-[11px] font-semibold leading-tight',
                fuelItem ? 'text-amber' : 'text-danger',
              )}
            >
              {fuelItem ? `燃烧: ${fuelItem.name}` : '待接入燃料带'}
            </span>
            <span
              className={cn(
                'text-[16.5px] font-extrabold leading-tight tabular-nums',
                powerKw > 0 ? 'text-teal' : 'text-amber',
              )}
            >
              {formatPowerKw(powerKw)}
            </span>
            <span className="truncate text-[10px] text-fg-muted">
              额定 +2.16 MW
            </span>
          </div>
        </div>
      );
    }

    // 10. Ray Receiver (Heavy Power 220x128)
    if (data.buildingId === 'ray_receiver') {
      return (
        <div className="flex w-full items-center gap-2.5">
          <div className="flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-[3px] border border-quantum/50 bg-quantum-soft text-quantum">
            <Radio className="h-5 w-5" />
            <span className="text-[9px] font-bold leading-none">80%</span>
          </div>
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
            <span className="truncate text-[10.5px] font-semibold text-quantum">
              戴森云高能射线
            </span>
            <span
              className={cn(
                'text-[16.5px] font-extrabold leading-tight tabular-nums',
                powerKw > 0 ? 'text-teal' : 'text-fg-muted',
              )}
            >
              {formatPowerKw(powerKw)}
            </span>
            <span className="truncate text-[10px] text-fg-muted">
              单台上限 +15.0 MW
            </span>
          </div>
        </div>
      );
    }

    // 11. EM Rail Ejector (Tower 212x150)
    if (data.buildingId === 'em_rail_ejector') {
      return (
        <div className="flex w-full items-center gap-2.5">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[3px] border border-amber/40 bg-cell">
            <GameIcon
              kind="item"
              id="solar_sail"
              size={40}
              alt="太阳帆"
              fallbackCode="SAL"
              fallbackTone="orange"
            />
          </div>
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
            <span className="truncate text-[11px] font-semibold text-amber">
              太阳帆弹射入轨
            </span>
            <span
              className={cn(
                'text-[16.5px] font-extrabold leading-tight tabular-nums',
                throughput > 0 ? 'text-amber' : 'text-fg-muted',
              )}
            >
              {throughput.toFixed(1)}{' '}
              <span className="text-[10.5px] font-semibold">/m</span>
            </span>
            <span className="truncate text-[10px] text-fg-muted">
              峰值 10.0 /m · 戴森云
            </span>
          </div>
        </div>
      );
    }

    // 12. Blueprint Sub-module (Wide Complex 266x136)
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
              bpDual ? 'w-[80px] gap-1 px-1' : 'w-12',
            )}
          >
            {bpDual && bpOut0 && bpOut1 ? (
              <>
                <GameIcon
                  kind="item"
                  id={bpOut0.id}
                  size={34}
                  alt={bpOut0.name}
                  fallbackCode={bpOut0.shortCode}
                  fallbackTone={bpOut0.tone}
                />
                <GameIcon
                  kind="item"
                  id={bpOut1.id}
                  size={34}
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
              {data.blueprint.internalNodes.length} 单元 ·{' '}
              {ports.inputs.length}进/{ports.outputs.length}出
            </span>
            <span
              className={cn(
                'text-[16.5px] font-extrabold leading-tight tabular-nums',
                throughput > 0 ? 'text-teal' : 'text-fg-muted',
              )}
            >
              {throughput.toFixed(1)}{' '}
              <span className="text-[10.5px] font-semibold">/m</span>
            </span>
            <span className="truncate text-[10px] text-fg-muted">
              封装黑盒复合蓝图
            </span>
          </div>
        </div>
      );
    }

    return (
      <div className="flex w-full items-center justify-between">
        <span className="text-fg-secondary">实时速率</span>
        <span
          className={cn(
            'text-[16px] font-extrabold tabular-nums',
            TONE_TEXT_CLASS[statusTone],
          )}
        >
          {throughput.toFixed(1)} /m
        </span>
      </div>
    );
  };

  // ==================== MACRO TACTICAL CARD (< 50% ZOOM) ====================
  const renderMacroContent = () => {
    const macroFault = formatMacroFault(status);
    const isCompactShape =
      contour === 'splitter' || contour === 'power_compact';
    const singleHeroSize =
      contour === 'tower'
        ? 60
        : isCompactShape
          ? 50
          : contour === 'vein'
            ? 54
            : 58;

    let heroVisual: React.ReactNode;
    let heroIsBuilding = false;
    let metricText: string;
    let metricTone: SemanticTone = statusTone;

    // Determine giant left visual + bottom-right huge metric per building type
    if (data.buildingId === 'ore_vein') {
      const res = ITEMS_BY_ID[data.veinResource ?? 'iron_ore'];
      heroVisual = (
        <GameIcon
          kind="item"
          id={res.id}
          size={singleHeroSize}
          alt={res.name}
          fallbackCode={res.shortCode}
          fallbackTone={res.tone}
        />
      );
      metricText = data.veinYieldRate
        ? `${data.veinYieldRate}/m`
        : `∞×${ports.outputs.length}`;
      metricTone = data.veinYieldRate ? 'orange' : res.tone;
    } else if (isRecipeMachine && activeRecipe && activeRecipe.outputs.length > 0) {
      const out0 = ITEMS_BY_ID[activeRecipe.outputs[0].itemId];
      const out1 = activeRecipe.outputs[1]
        ? ITEMS_BY_ID[activeRecipe.outputs[1].itemId]
        : null;
      if (out1) {
        heroVisual = (
          <div className="flex shrink-0 items-center gap-1">
            <GameIcon
              kind="item"
              id={out0.id}
              size={44}
              alt={out0.name}
              fallbackCode={out0.shortCode}
              fallbackTone={out0.tone}
            />
            <GameIcon
              kind="item"
              id={out1.id}
              size={44}
              alt={out1.name}
              fallbackCode={out1.shortCode}
              fallbackTone={out1.tone}
            />
          </div>
        );
      } else {
        heroVisual = (
          <GameIcon
            kind="item"
            id={out0.id}
            size={singleHeroSize}
            alt={out0.name}
            fallbackCode={out0.shortCode}
            fallbackTone={out0.tone}
          />
        );
      }
      metricText = macroFault ?? formatMacroRate(throughput);
      metricTone = macroFault
        ? faultTone === 'red'
          ? 'red'
          : 'orange'
        : throughput > 0
          ? statusTone
          : 'muted';
    } else if (
      data.buildingId === 'matrix_lab' &&
      data.labMode === 'research'
    ) {
      heroVisual = (
        <div className="flex shrink-0 items-center gap-1">
          <GameIcon
            kind="item"
            id="em_matrix"
            size={38}
            alt="电磁矩阵"
            fallbackCode="EM"
            fallbackTone="blue"
          />
          <GameIcon
            kind="item"
            id="energy_matrix"
            size={38}
            alt="能量矩阵"
            fallbackCode="EN"
            fallbackTone="red"
          />
        </div>
      );
      metricText = macroFault ?? formatMacroRate(throughput);
      metricTone = macroFault
        ? faultTone === 'red'
          ? 'red'
          : 'orange'
        : throughput > 0
          ? 'blue'
          : 'muted';
    } else if (extractorItem) {
      heroVisual = (
        <GameIcon
          kind="item"
          id={extractorItem.id}
          size={singleHeroSize}
          alt={extractorItem.name}
          fallbackCode={extractorItem.shortCode}
          fallbackTone={extractorItem.tone}
        />
      );
      metricText = macroFault ?? formatMacroRate(throughput);
      metricTone = macroFault
        ? faultTone === 'red'
          ? 'red'
          : 'orange'
        : throughput > 0
          ? statusTone
          : 'muted';
    } else if (data.buildingId === 'em_rail_ejector') {
      heroVisual = (
        <GameIcon
          kind="item"
          id="solar_sail"
          size={singleHeroSize}
          alt="太阳帆"
          fallbackCode="SAL"
          fallbackTone="orange"
        />
      );
      metricText = macroFault ?? formatMacroRate(throughput);
      metricTone = macroFault
        ? faultTone === 'red'
          ? 'red'
          : 'orange'
        : throughput > 0
          ? 'orange'
          : 'muted';
    } else if (data.buildingId === 'thermal_power_plant' && fuelItem) {
      heroVisual = (
        <GameIcon
          kind="item"
          id={fuelItem.id}
          size={singleHeroSize}
          alt={fuelItem.name}
          fallbackCode={fuelItem.shortCode}
          fallbackTone={fuelItem.tone}
        />
      );
      metricText = macroFault ?? formatMacroPower(powerKw);
      metricTone = macroFault
        ? faultTone === 'red'
          ? 'red'
          : 'orange'
        : powerKw > 0
          ? 'teal'
          : 'orange';
    } else if (data.buildingId === 'storage_mk1' && topStoredItem) {
      heroVisual = (
        <GameIcon
          kind="item"
          id={topStoredItem.id}
          size={singleHeroSize}
          alt={topStoredItem.name}
          fallbackCode={topStoredItem.shortCode}
          fallbackTone={topStoredItem.tone}
        />
      );
      metricText =
        macroFault ??
        (storedCount >= 1000
          ? `${(storedCount / 1000).toFixed(1)}k`
          : `${storedCount}`);
      metricTone = macroFault
        ? faultTone === 'red'
          ? 'red'
          : 'orange'
        : 'blue';
    } else if (data.buildingId === 'splitter' && splitterFilterItem) {
      heroVisual = (
        <GameIcon
          kind="item"
          id={splitterFilterItem.id}
          size={singleHeroSize}
          alt={splitterFilterItem.name}
          fallbackCode={splitterFilterItem.shortCode}
          fallbackTone={splitterFilterItem.tone}
        />
      );
      metricText = macroFault ?? formatMacroRate(throughput);
      metricTone = macroFault
        ? faultTone === 'red'
          ? 'red'
          : 'orange'
        : throughput > 0
          ? 'teal'
          : 'muted';
    } else if (
      data.buildingId === 'blueprint_module' &&
      blueprintOutputItems.length > 0
    ) {
      const bp0 = ITEMS_BY_ID[blueprintOutputItems[0]];
      const bp1 = blueprintOutputItems[1]
        ? ITEMS_BY_ID[blueprintOutputItems[1]]
        : null;
      heroVisual = bp1 ? (
        <div className="flex shrink-0 items-center gap-1">
          <GameIcon
            kind="item"
            id={bp0.id}
            size={44}
            alt={bp0.name}
            fallbackCode={bp0.shortCode}
            fallbackTone={bp0.tone}
          />
          <GameIcon
            kind="item"
            id={bp1.id}
            size={44}
            alt={bp1.name}
            fallbackCode={bp1.shortCode}
            fallbackTone={bp1.tone}
          />
        </div>
      ) : (
        <GameIcon
          kind="item"
          id={bp0.id}
          size={singleHeroSize}
          alt={bp0.name}
          fallbackCode={bp0.shortCode}
          fallbackTone={bp0.tone}
        />
      );
      metricText = macroFault ?? formatMacroRate(throughput);
      metricTone = macroFault
        ? faultTone === 'red'
          ? 'red'
          : 'orange'
        : throughput > 0
          ? 'teal'
          : 'muted';
    } else {
      // Pure building hero (wind, solar, ray_receiver, landing_pod, unfiltered splitter, empty storage, etc.)
      heroIsBuilding = true;
      heroVisual = (
        <GameIcon
          kind="building"
          id={data.buildingId}
          size={singleHeroSize}
          alt={buildingDef.name}
          fallbackCode={shellCode}
          fallbackTone={buildingDef.accent}
        />
      );
      if (
        data.buildingId === 'wind_turbine' ||
        data.buildingId === 'solar_panel' ||
        data.buildingId === 'thermal_power_plant' ||
        data.buildingId === 'ray_receiver' ||
        data.buildingId === 'landing_pod'
      ) {
        metricText = macroFault ?? formatMacroPower(powerKw);
        metricTone = macroFault
          ? faultTone === 'red'
            ? 'red'
            : 'orange'
          : powerKw > 0
            ? 'teal'
            : 'orange';
      } else if (data.buildingId === 'storage_mk1') {
        metricText = macroFault ?? '0';
        metricTone = macroFault ? 'red' : 'muted';
      } else {
        metricText = macroFault ?? formatMacroRate(throughput);
        metricTone = macroFault
          ? faultTone === 'red'
            ? 'red'
            : 'orange'
          : throughput > 0
            ? statusTone
            : 'muted';
      }
    }

    return (
      <>
        <div className="flex shrink-0 items-center justify-center">
          {heroVisual}
        </div>

        <div className="flex min-w-0 flex-1 flex-col items-end justify-between self-stretch py-1">
          {/* Top-right compact building badge + multiplier */}
          <div className="flex items-center gap-1">
            {!heroIsBuilding ? (
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[2px] border border-strong bg-cell">
                <GameIcon
                  kind="building"
                  id={data.buildingId}
                  size={20}
                  alt={buildingDef.name}
                  fallbackCode={shellCode}
                  fallbackTone={buildingDef.accent}
                />
              </span>
            ) : (
              <span className="rounded-[2px] border border-subtle bg-cell px-1.5 py-0.5 text-[11px] font-bold leading-none text-fg-secondary">
                {shellCode}
              </span>
            )}

            {stackCount > 1 ? (
              <span className="rounded-[2px] border border-teal/50 bg-teal-soft px-1.5 py-0.5 text-[12px] font-extrabold leading-none text-teal tabular-nums">
                ×{stackCount}
              </span>
            ) : !heroIsBuilding ? (
              <span className="rounded-[2px] border border-subtle bg-cell px-1 py-0.5 text-[10px] font-bold leading-none text-fg-muted">
                {shellCode}
              </span>
            ) : null}
          </div>

          {/* Bottom-right giant tactical metric / fault code */}
          <div
            className={cn(
              'max-w-full truncate font-extrabold leading-none tracking-tight tabular-nums',
              isCompactShape ? 'text-[18px]' : 'text-[20px]',
              TONE_TEXT_CLASS[metricTone],
            )}
          >
            {metricText}
          </div>
        </div>
      </>
    );
  };

  const isLockedTerrain = isFixedTerrainBuilding(data.buildingId);

  return (
    <AppContextMenu items={menuItems}>
      <div
        className={isLockedTerrain ? 'cursor-default' : undefined}
        onContextMenu={(e) => {
          e.stopPropagation();
          useGraphStore.getState().setSelectedNodeId(id);
        }}
      >
        <EngineeringNodeShell
          contour={contour}
          accentTone={buildingDef.accent}
          icon={
            <GameIcon
              kind="building"
              id={data.buildingId}
              size={contourSpec.compactDock ? 26 : 30}
              alt={buildingDef.name}
              fallbackCode={shellCode}
              fallbackTone={buildingDef.accent}
            />
          }
          code={shellCode}
          title={data.label}
          parallelCount={stackCount}
          headerMeta={headerMeta}
          headerMetaTone={headerMetaTone}
          statusLabel={formatStatusLabel(status)}
          statusTone={statusTone}
          faultTone={faultTone}
          bufferRatio={bufferRatio}
          selected={selected}
          disabled={!data.enabled}
          locked={isLockedTerrain}
          handles={handles}
          macroContent={renderMacroContent()}
        >
          {renderDetailBody()}
        </EngineeringNodeShell>
      </div>
    </AppContextMenu>
  );
});
