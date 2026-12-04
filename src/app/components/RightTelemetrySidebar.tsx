import {
  AlertTriangle,
  ArrowDownUp,
  ArrowRight,
  ArrowUpFromLine,
  Copy,
  PackageOpen,
  Pickaxe,
  RotateCw,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  NODE_ROTATION_LIST,
  normalizeNodeRotation,
  stepNodeRotation,
} from '@/canvas';
import { RecipePickerPopover } from '@/components/RecipePickerPopover';
import { StorageTransferDialog } from './StorageTransferDialog';
import {
  AppButton,
  AppInput,
  AppSelect,
  AppSwitch,
  GameIcon,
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
import { BUILDINGS_BY_ID } from '@/data/buildings';
import {
  BUILDING_MATERIAL_IDS,
  ITEMS_BY_ID,
  ITEMS_LIST,
  SOLID_ORE_IDS,
  STORAGE_SLOTS_PER_STACK,
  type ItemId,
} from '@/data/items';
import { getNodePorts } from '@/data/ports';
import { RECIPES_BY_ID, getRecipesForBuilding } from '@/data/recipes';
import {
  TECH_BY_ID,
  getMaxBeltTier,
  getMaxStackCount,
  getUnlockedRecipes,
} from '@/data/techTree';
import {
  demolishEdgeWithRefund,
  demolishNodeWithRefund,
  handMineResource,
  tryChangeNodeStackCount,
  tryConvertEdgeToTunnel,
  tryDuplicateNode,
  tryUpgradeEdgeBeltTier,
} from '@/services/factoryActions';
import {
  useAuthStore,
  useEdgeRuntime,
  useGraphStore,
  useNodeRuntime,
  usePreferencesStore,
  useRuntimeStore,
} from '@/stores';
import { getCanvasPalette } from '@/styles/canvasPalette';
import type { EngineeringEdgeData, FactoryNodeData, SplitterMode } from '@/types';

const SPLITTER_MODE_OPTIONS: AppSelectOption[] = [
  { value: 'even', label: '双口均分 (EVEN)', code: '1:1' },
  { value: 'top_priority', label: '上口优先，溢出走下口', code: 'TOP' },
  { value: 'bottom_priority', label: '下口优先，溢出走上口', code: 'BOT' },
];

const STORAGE_LIMIT_PRESETS: Array<{ ratio: number; label: string }> = [
  { ratio: 0.25, label: '25%' },
  { ratio: 0.5, label: '50%' },
  { ratio: 0.75, label: '75%' },
  { ratio: 1, label: '100%' },
];

function formatPower(kw: number): string {
  const sign = kw > 0 ? '+' : '';
  if (Math.abs(kw) >= 1000) return `${sign}${(kw / 1000).toFixed(2)} MW`;
  return `${sign}${Math.round(kw)} kW`;
}

/**
 * CAD Wireframe Dyson Swarm Telemetry Canvas driven by real in-orbit solarSails count.
 */
function DysonSphereCanvas() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = 112;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    canvas.style.width = `${size}px`;
    canvas.style.height = `${size}px`;

    let rafId = 0;
    let angle = 0;
    let last = performance.now();

    const draw = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;

      const runtime = useRuntimeStore.getState();
      if (runtime.speed > 0) {
        angle += dt * 0.65 * Math.min(runtime.speed, 4);
      }

      const theme = usePreferencesStore.getState().resolvedTheme;
      const palette = getCanvasPalette(theme);
      const sails = runtime.global.dysonSolarSails;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size, size);

      const cx = size / 2;
      const cy = size / 2;
      const r = 36;

      // CAD Crosshair & outer orbital reference
      ctx.strokeStyle = palette.tealSoft;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.moveTo(8, cy);
      ctx.lineTo(size - 8, cy);
      ctx.moveTo(cx, 8);
      ctx.lineTo(cx, size - 8);
      ctx.stroke();

      // Rotating wireframe star meridians
      for (let i = 0; i < 5; i++) {
        const rx = Math.abs(Math.cos(angle + i * 0.62)) * r;
        ctx.beginPath();
        ctx.ellipse(cx, cy, Math.max(2, rx), r, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Dynamic Dyson Swarm solar sail particle rings proportional to real sail count
      if (sails > 0) {
        const visualDots = Math.min(60, Math.max(4, Math.ceil(Math.sqrt(sails) * 1.4)));
        ctx.fillStyle = palette.orange;
        for (let i = 0; i < visualDots; i++) {
          const ring = i % 2;
          const a =
            angle * (ring === 0 ? 1.5 : -1.1) + (i * Math.PI * 2) / visualDots;
          const tilt = ring === 0 ? 0.25 : -0.35;
          const ox = Math.cos(a) * 46;
          const oy = Math.sin(a) * 14;
          const px = cx + ox * Math.cos(tilt) - oy * Math.sin(tilt);
          const py = cy + ox * Math.sin(tilt) + oy * Math.cos(tilt);
          ctx.fillRect(px - 1.3, py - 1.3, 2.6, 2.6);
        }
      } else {
        // Subtle idle orbit ring indicator
        ctx.strokeStyle = palette.borderStrong;
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.ellipse(cx, cy, 46, 14, 0.2, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-label="戴森云实时轨道遥测图"
      className="h-[112px] w-[112px] shrink-0"
    />
  );
}

/**
 * Dual-trace real Power Grid Oscilloscope Canvas (generation ceiling + live load).
 */
function PowerWaveformCanvas() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const height = 72;
    let width = 240;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(120, Math.floor(rect.width));
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
    };
    resize();

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    let rafId = 0;
    const draw = () => {
      const runtime = useRuntimeStore.getState();
      const history = runtime.waveformHistory;
      const sat = runtime.global.powerSatisfaction;
      const theme = usePreferencesStore.getState().resolvedTheme;
      const palette = getCanvasPalette(theme);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      // Reference grid lines
      ctx.strokeStyle = palette.borderSubtle;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, height * 0.5);
      ctx.lineTo(width, height * 0.5);
      ctx.stroke();

      if (history.length > 1) {
        const stepX = width / (history.length - 1);

        // Generation ceiling dashed trace (teal)
        ctx.strokeStyle = palette.teal;
        ctx.lineWidth = 1.2;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        for (let i = 0; i < history.length; i++) {
          const x = i * stepX;
          const y = height - 8 - history[i].gen * (height - 16);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.setLineDash([]);

        // Live demand load trace (blue normal, orange/red under-powered)
        ctx.strokeStyle =
          sat < 0.7 ? palette.red : sat < 0.99 ? palette.orange : palette.blue;
        ctx.lineWidth = 1.7;
        ctx.beginPath();
        for (let i = 0; i < history.length; i++) {
          const x = i * stepX;
          const y = height - 8 - history[i].load * (height - 16);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-label="电网实时功率波形示波器"
      className="block h-[72px] w-full"
    />
  );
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
  const isVisitor = useAuthStore((s) => s.visitorMode.active);
  const updateNodeData = useGraphStore((s) => s.updateNodeData);
  const unpackBlueprintNode = useGraphStore((s) => s.unpackBlueprintNode);
  const confirm = useConfirm();
  const [transferOpen, setTransferOpen] = useState(false);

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
    if (data.buildingId !== 'storage_mk1') return [];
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

  const handleStorageOutFilterChange = (val: string) => {
    const nextFilter: ItemId | null = val === '__none__' ? null : (val as ItemId);
    updateNodeData(nodeId, { storageOutFilter: nextFilter });

    if (!nextFilter) return;
    const state = useGraphStore.getState();
    const activeGraph = state.graphs[state.activeBoardId];
    if (!activeGraph) return;

    const outEdge = activeGraph.edges.find(
      (e) => e.source === nodeId && (e.sourceHandle ?? 'out-0') === 'out-0',
    );
    if (!outEdge) return;

    const tgtNode = activeGraph.nodes.find((n) => n.id === outEdge.target);
    if (!tgtNode) return;
    const tgtPort = getNodePorts(tgtNode.data).inputs.find(
      (p) => p.id === (outEdge.targetHandle ?? 'in-0'),
    );
    if (tgtPort?.kind === 'item' && tgtPort.itemId && tgtPort.itemId !== nextFilter) {
      toast.warning('出仓过滤与下游端口不匹配', {
        description: `当前锁定出仓 ${ITEMS_BY_ID[nextFilter].name}，但下游需要 ${ITEMS_BY_ID[tgtPort.itemId].name}；出口已停发以防串货。`,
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
          <div className="text-[11.5px] text-fg-muted">
            {formatPower(runtime?.powerKw ?? buildingDef.powerKw * data.stackCount)}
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

      {/* Node Name */}
      <div className="space-y-1">
        <span className="text-[12px] text-fg-muted">节点名称</span>
        <AppInput
          value={data.label}
          disabled={isVisitor}
          onChange={(e) => updateNodeData(nodeId, { label: e.target.value })}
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
                updateNodeData(nodeId, {
                  rotation: stepNodeRotation(currentRotation, 90),
                })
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
                onClick={() => updateNodeData(nodeId, { rotation: opt.rotation })}
                className="px-1 tabular-nums"
              >
                <span className="font-bold">{opt.arrow}</span>
                <span className="text-[9.5px]">{opt.rotation}°</span>
              </AppButton>
            ))}
          </div>
        </div>
      ) : null}

      {/* Ore Vein Hand-Mining Action */}
      {data.buildingId === 'ore_vein' &&
      data.veinResource &&
      SOLID_ORE_IDS.includes(data.veinResource) ? (
        <div className="space-y-1.5 rounded-[3px] border border-teal/40 bg-teal-soft p-2">
          <div className="text-[12px] font-semibold text-teal">
            矿脉手动采集
          </div>
          <p className="text-[11.5px] leading-relaxed text-fg-secondary">
            前期可直接手动采集 {ITEMS_BY_ID[data.veinResource].name} 进入背包，用于背包内手搓基础建材。
          </p>
          <AppButton
            size="sm"
            variant="primary"
            disabled={isVisitor}
            onClick={() => handMineResource(data.veinResource!, 5)}
            className="w-full"
          >
            <Pickaxe className="h-3.5 w-3.5" />
            <span>手动采集 {ITEMS_BY_ID[data.veinResource].name} +5</span>
          </AppButton>
        </div>
      ) : null}

      {/* Matrix Lab Mode Switch */}
      {data.buildingId === 'matrix_lab' ? (
        <div className="space-y-1">
          <span className="text-[10.5px] text-fg-muted">研究站运行模式</span>
          <div className="grid grid-cols-2 gap-1.5">
            <AppButton
              size="xs"
              active={(data.labMode ?? 'craft') === 'craft'}
              disabled={isVisitor}
              onClick={() => updateNodeData(nodeId, { labMode: 'craft' })}
            >
              矩阵合成
            </AppButton>
            <AppButton
              size="xs"
              active={data.labMode === 'research'}
              disabled={isVisitor}
              onClick={() => updateNodeData(nodeId, { labMode: 'research' })}
            >
              科研上传
            </AppButton>
          </div>
        </div>
      ) : null}

      {/* Recipe Selector */}
      {buildingRecipes.length > 0 &&
      !(data.buildingId === 'matrix_lab' && data.labMode === 'research') ? (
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
              updateNodeData(nodeId, { recipeId: recipe.id });
              toast.info('已切换配方', {
                description: `${data.label} → ${recipe.name}`,
              });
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

      {/* Stack / Parallel Count Stepper */}
      {buildingDef.stackKind !== 'none' ? (
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[11px] text-fg-secondary">
              {buildingDef.stackKind === 'vertical' ? '垂直堆叠层数' : '紧凑阵列台数'}
            </div>
            <div className="text-[9.5px] text-fg-muted">
              当前科技上限: ×{maxStack}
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
            <span className="text-[10.5px] text-fg-muted">输出优先策略</span>
            <AppSelect
              value={data.splitterMode ?? 'even'}
              options={SPLITTER_MODE_OPTIONS}
              disabled={isVisitor}
              onValueChange={(val) =>
                updateNodeData(nodeId, { splitterMode: val as SplitterMode })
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
                updateNodeData(nodeId, {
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
          <AppButton
            size="sm"
            variant="primary"
            disabled={isVisitor}
            onClick={() => setTransferOpen(true)}
            className="w-full"
          >
            <ArrowUpFromLine className="h-3.5 w-3.5" />
            <span>取出到背包 / 存入储物仓</span>
          </AppButton>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-fg-muted">出仓物品过滤</span>
              {data.storageOutFilter ? (
                <StateTag tone="teal">
                  锁: {ITEMS_BY_ID[data.storageOutFilter].name}
                </StateTag>
              ) : (
                <span className="text-[10px] text-fg-muted">自动匹配</span>
              )}
            </div>
            <AppSelect
              value={data.storageOutFilter ?? '__none__'}
              options={storageFilterOptions}
              disabled={isVisitor}
              onValueChange={handleStorageOutFilterChange}
              ariaLabel="储物仓出仓物品过滤"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11.5px] tabular-nums">
              <span className="text-fg-muted">自动入库上限（锁格）</span>
              <span className="font-semibold text-sky">
                {runtime?.storageAutoLimitSlots ??
                  Math.round(
                    STORAGE_SLOTS_PER_STACK *
                      data.stackCount *
                      (data.storageLimitRatio ?? 1),
                  )}{' '}
                / {runtime?.storageSlotLimit ?? STORAGE_SLOTS_PER_STACK * data.stackCount}{' '}
                格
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
                    updateNodeData(nodeId, { storageLimitRatio: preset.ratio })
                  }
                >
                  {preset.label}
                </AppButton>
              ))}
            </div>
          </div>

          <StorageTransferDialog
            open={transferOpen}
            onOpenChange={setTransferOpen}
            nodeId={nodeId}
            nodeLabel={data.label}
          />
        </div>
      ) : null}

      {/* Underground Tunnel Pair Controls */}
      {data.buildingId === 'underground_tunnel' && data.tunnelPairId ? (
        <div className="space-y-1.5 rounded-[3px] border border-sky/40 bg-sky-soft/40 p-2">
          <div className="flex items-center justify-between text-[11.5px]">
            <span className="font-semibold text-sky">
              {data.tunnelCode ?? 'TUN'} ·{' '}
              {data.tunnelRole === 'exit' ? '地下出地口' : '地下入地口'}
            </span>
            <StateTag tone="blue">
              {data.tunnelRole === 'exit' ? 'OUT' : 'IN'}
            </StateTag>
          </div>
          <p className="text-[11px] leading-snug text-fg-secondary">
            拖动任意一端即可跨越挡路建筑与传送带；点击虚线通道可补差价同步升级至 Mk.II / Mk.III。
          </p>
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
      {data.buildingId !== 'ore_vein' ? (
        <div className="flex items-center justify-between border-y border-subtle py-2">
          <span className="text-[11px] text-fg-secondary">设施使能状态</span>
          <AppSwitch
            checked={data.enabled}
            disabled={isVisitor}
            onCheckedChange={(enabled) => updateNodeData(nodeId, { enabled })}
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
        {runtime?.inputBuffers.map((buf) => {
          const item = buf.itemId ? ITEMS_BY_ID[buf.itemId] : null;
          return (
            <KvRow
              key={buf.handleId}
              label={`入 [${buf.handleId}] ${item?.name ?? '空'}`}
              value={`${buf.amount}/${buf.capacity}`}
              tone={buf.amount <= 0.1 ? 'orange' : 'blue'}
            />
          );
        })}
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
        {data.buildingId === 'storage_mk1' ? (
          <KvRow
            label="已用格位"
            value={`${runtime?.storageUsedSlots ?? 0} / ${runtime?.storageSlotLimit ?? STORAGE_SLOTS_PER_STACK * data.stackCount} 格`}
            tone="blue"
          />
        ) : null}
        {runtime?.storageSummary && runtime.storageSummary.length > 0 ? (
          <div className="space-y-0.5 border-t border-subtle pt-1">
            {runtime.storageSummary.map((entry) => (
              <KvRow
                key={entry.itemId}
                label={`仓存 · ${ITEMS_BY_ID[entry.itemId].name}`}
                value={`${entry.amount}`}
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
  const unlockedTechIds = useRuntimeStore((s) => s.global.unlockedTechIds);
  const isVisitor = useAuthStore((s) => s.visitorMode.active);

  const currentTier: BeltTier = data?.beltTier ?? 1;
  const maxUnlockedTier = getMaxBeltTier(unlockedTechIds);
  const item = runtime?.itemId ? ITEMS_BY_ID[runtime.itemId] : null;
  const isVeinCoupling = data?.isVeinCoupling === true;
  const isUnderground = data?.isUnderground === true;
  const segments = Math.max(1, data?.billedSegments ?? 1);
  const currentSpec = BELT_SPECS[currentTier];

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
              : `${(runtime?.flowRatePerMin ?? 0).toFixed(1)} / ${currentSpec.ratePerMin} /m`
          }
          tone={runtime?.blocked ? 'red' : 'teal'}
        />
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
          <span className="text-[9.5px] text-fg-muted">铁6 石4 齿4</span>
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
  const workerConnected = useRuntimeStore((s) => s.workerConnected);
  const global = useRuntimeStore((s) => s.global);
  const nodesById = useRuntimeStore((s) => s.nodesById);

  const selectedNodeId = useGraphStore((s) => s.selectedNodeId);
  const selectedEdgeId = useGraphStore((s) => s.selectedEdgeId);
  const setSelectedNodeId = useGraphStore((s) => s.setSelectedNodeId);
  const activeBoard = useGraphStore((s) =>
    s.boards.find((b) => b.id === s.activeBoardId),
  );
  const activeGraph = useGraphStore((s) => s.graphs[s.activeBoardId]);

  const selectedNode = selectedNodeId
    ? activeGraph?.nodes.find((n) => n.id === selectedNodeId)
    : undefined;
  const selectedEdge = selectedEdgeId
    ? activeGraph?.edges.find((e) => e.id === selectedEdgeId)
    : undefined;

  const bottlenecks = useMemo(() => {
    if (!activeGraph) return [];
    return activeGraph.nodes
      .filter((n) => {
        const st = nodesById[n.id]?.status;
        return st === 'BLOCKED' || st === 'STARVED' || st === 'LOW_PWR';
      })
      .slice(0, 5);
  }, [activeGraph, nodesById]);

  const satPct = Math.round(global.powerSatisfaction * 100);

  return (
    <aside className="flex h-full w-[306px] shrink-0 flex-col gap-3 overflow-y-auto border-l border-subtle bg-panel p-3">
      {/* Module 1: Dyson Swarm Telemetry */}
      <ModuleBox
        title="DYSON SHELL // 戴森球遥测"
        status={
          <StateTag tone={global.dysonSolarSails > 0 ? 'orange' : workerConnected ? 'teal' : 'red'}>
            {global.dysonSolarSails > 0 ? 'SWARM' : workerConnected ? 'ONLINE' : 'INIT'}
          </StateTag>
        }
      >
        <div className="flex items-center gap-2.5">
          <DysonSphereCanvas />
          <div className="min-w-0 flex-1 space-y-1.5">
            <KvRow
              label="在轨太阳帆"
              value={global.dysonSolarSails.toLocaleString()}
              tone="orange"
            />
            <KvRow
              label="轨道总功率"
              value={`${(global.dysonOrbitPowerKw / 1000).toFixed(2)} MW`}
              tone="teal"
            />
            <KvRow
              label="射线接收"
              value={`${(global.rayReceivedKw / 1000).toFixed(2)} MW`}
              tone="purple"
            />
            <KvRow
              label="蓝 / 红糖"
              value={`${global.blueRatePerMin.toFixed(0)} / ${global.redRatePerMin.toFixed(0)}`}
              tone="blue"
            />
          </div>
        </div>
      </ModuleBox>

      {/* Module 2: Power Grid Waveform */}
      <ModuleBox
        title="POWER GRID // 电网实时波形"
        status={
          <span
            className={
              satPct < 70
                ? 'text-[11px] font-bold text-danger tabular-nums'
                : satPct < 99
                  ? 'text-[11px] font-bold text-amber tabular-nums'
                  : 'text-[11px] font-bold text-teal tabular-nums'
            }
          >
            {satPct}%
          </span>
        }
      >
        <PowerWaveformCanvas />
        <div className="mt-1.5 space-y-1 border-t border-subtle pt-1.5">
          <KvRow
            label="总发电出力"
            value={`${(global.powerGenKw / 1000).toFixed(2)} MW`}
            tone="teal"
          />
          <KvRow
            label="总用电需求"
            value={`${(global.powerReqKw / 1000).toFixed(2)} MW`}
            tone={global.powerReqKw > global.powerGenKw ? 'red' : 'blue'}
          />
        </div>
      </ModuleBox>

      {/* Module 3: Node / Edge Inspector */}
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
          <SelectedNodeInspector nodeId={selectedNodeId} data={selectedNode.data} />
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
            ) : (
              <p className="rounded-[3px] border border-subtle bg-panel px-2 py-1.5 text-[10.5px] leading-relaxed text-fg-muted">
                点击画布中任意建筑或传送带，可配置配方、堆叠层数、分流优先口或升级绿/蓝高速传送带。
              </p>
            )}
          </div>
        )}
      </ModuleBox>
    </aside>
  );
}
