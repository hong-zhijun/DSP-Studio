import { useReactFlow, useStore } from '@xyflow/react';
import {
  Grid3X3,
  LocateFixed,
  Lock,
  Maximize2,
  Minimize2,
  Minus,
  // Package,
  Plane,
  Plus,
  Radar,
  Redo2,
  RotateCcw,
  Route,
  Undo2,
} from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { getNodeSpatialIndex } from '../layoutCollision';
// import { PackBlueprintDialog } from '@/app/components/PackBlueprintDialog';
import {
  AppButton,
  AppPopover,
  AppTooltip,
  GameIcon,
  IconButton,
  StateTag,
  toast,
} from '@/components/ui';
import { BELT_SPECS, BELT_TIER_LIST, getBeltItemId, type BeltTier } from '@/data/belts';
import { ITEMS_BY_ID, type ItemId } from '@/data/items';
import { SORTER_SPECS, SORTER_TIER_LIST, getSorterItemId, type SorterTier } from '@/data/sorters';
import { TECH_BY_ID, getMaxBeltTier, getMaxSorterTier } from '@/data/techTree';
import { cn } from '@/lib/cn';
import {
  computeBatchUpgradePreview,
  tryBatchUpgradeSelectedBelts,
  tryBatchUpgradeSelectedBuildings,
  tryBatchUpgradeSelectedSorters,
  tryRedoGraphAction,
  tryUndoGraphAction,
} from '@/services/factoryActions';
import {
  useAuthStore,
  useGraphStore,
  usePreferencesStore,
  useRuntimeStore,
} from '@/stores';
import type { FlightOverlayMode } from '@/stores/usePreferencesStore';
import { useCanvasInteractionStore } from '../useCanvasInteractionStore';

const FLIGHT_MODE_LABELS: Record<FlightOverlayMode, string> = {
  all: '全显',
  selected: '仅选中',
  off: '隐藏',
};

function formatUnitCost(cost: Partial<Record<ItemId, number>>): string {
  return Object.entries(cost)
    .filter(([, v]) => typeof v === 'number' && v > 0)
    .map(([id, v]) => `${ITEMS_BY_ID[id as ItemId]?.name ?? id}×${v}`)
    .join(' + ');
}

const ZoomPercentButton = memo(function ZoomPercentButton({
  onReset,
}: {
  onReset: () => void;
}) {
  const zoomPct = useStore((s) => Math.round(s.transform[2] * 100));
  return (
    <AppTooltip side="top" content="点击重置缩放至 100%">
      <AppButton
        size="xs"
        variant="ghost"
        onClick={onReset}
        className="h-[22px] min-w-[44px] rounded-[2px] px-1.5 text-[11px] font-semibold leading-none text-fg-primary tabular-nums"
      >
        {zoomPct}%
      </AppButton>
    </AppTooltip>
  );
});

export function CanvasToolbar() {
  const { zoomIn, zoomOut, fitBounds, setViewport, setCenter, getZoom } = useReactFlow();
  const showGrid = usePreferencesStore((s) => s.showGrid);
  const setShowGrid = usePreferencesStore((s) => s.setShowGrid);
  const activeBeltTier = usePreferencesStore((s) => s.activeBeltTier);
  const setActiveBeltTier = usePreferencesStore((s) => s.setActiveBeltTier);
  const activeSorterTier = usePreferencesStore((s) => s.activeSorterTier);
  const setActiveSorterTier = usePreferencesStore((s) => s.setActiveSorterTier);
  const flightOverlayMode = usePreferencesStore((s) => s.flightOverlayMode);
  const cycleFlightOverlayMode = usePreferencesStore(
    (s) => s.cycleFlightOverlayMode,
  );
  const isVisitor = useAuthStore((s) => s.visitorMode.active);
  const manualBeltMode = useCanvasInteractionStore((s) => s.manualBeltMode);
  const setManualBeltMode = useCanvasInteractionStore(
    (s) => s.setManualBeltMode,
  );
  const unlockedTechIds = useRuntimeStore((s) => s.global.unlockedTechIds);
  const maxBeltStack = useRuntimeStore((s) => s.global.maxBeltStack);
  const warehouse = useRuntimeStore((s) => s.global.warehouse);

  const maxUnlockedTier = getMaxBeltTier(unlockedTechIds);
  const effectiveBeltTier = Math.min(activeBeltTier, maxUnlockedTier) as BeltTier;
  const maxUnlockedSorterTier = getMaxSorterTier(unlockedTechIds);
  const effectiveSorterTier = Math.min(
    activeSorterTier,
    maxUnlockedSorterTier,
  ) as SorterTier;

  const activeBoardId = useGraphStore((s) => s.activeBoardId);
  const revision = useGraphStore((s) => s.revision);
  const selectionRevision = useGraphStore((s) => s.selectionRevision);
  const selectedNodeId = useGraphStore((s) => s.selectedNodeId);
  const setSelectedNodeId = useGraphStore((s) => s.setSelectedNodeId);
  const selectedEdgeId = useGraphStore((s) => s.selectedEdgeId);
  const canUndo = useGraphStore(
    (s) => (s.historyByBoard[s.activeBoardId]?.past.length ?? 0) > 0,
  );
  const canRedo = useGraphStore(
    (s) => (s.historyByBoard[s.activeBoardId]?.future.length ?? 0) > 0,
  );

  const batchPreview = useMemo(() => {
    const activeGraph = useGraphStore.getState().graphs[activeBoardId];
    return computeBatchUpgradePreview(
      activeGraph?.nodes ?? [],
      activeGraph?.edges ?? [],
      selectedNodeId,
      selectedEdgeId,
      unlockedTechIds,
    );
  }, [
    activeBoardId,
    revision,
    selectionRevision,
    selectedEdgeId,
    selectedNodeId,
    unlockedTechIds,
  ]);

  const [veinLocatorOpen, setVeinLocatorOpen] = useState(false);
  const [selectedVeinResource, setSelectedVeinResource] = useState<ItemId | null>(null);

  const veinGroups = useMemo(() => {
    const activeGraph = useGraphStore.getState().graphs[activeBoardId];
    const nodes = activeGraph?.nodes ?? [];
    const map = new Map<
      ItemId,
      {
        resourceId: ItemId;
        resourceName: string;
        nodes: typeof nodes;
      }
    >();
    const veins = nodes.filter(
      (n) => n.data.buildingId === 'ore_vein' && Boolean(n.data.veinResource),
    );
    for (const node of veins) {
      const resourceId = node.data.veinResource!;
      const existing = map.get(resourceId);
      if (existing) {
        existing.nodes.push(node);
      } else {
        map.set(resourceId, {
          resourceId,
          resourceName: ITEMS_BY_ID[resourceId]?.name ?? resourceId,
          nodes: [node],
        });
      }
    }
    return Array.from(map.values()).map((group) => ({
      ...group,
      nodes: [...group.nodes].sort((a, b) =>
        a.data.label.localeCompare(b.data.label, 'zh-CN', { numeric: true }),
      ),
    }));
  }, [activeBoardId, revision]);

  const totalVeinCount = useMemo(
    () => veinGroups.reduce((sum, g) => sum + g.nodes.length, 0),
    [veinGroups],
  );

  useEffect(() => {
    setSelectedVeinResource(null);
  }, [activeBoardId]);

  const activeVeinGroup = useMemo(
    () =>
      selectedVeinResource
        ? veinGroups.find((g) => g.resourceId === selectedVeinResource) ?? null
        : null,
    [selectedVeinResource, veinGroups],
  );

  const handleLocateVeinNode = (
    node: (typeof veinGroups)[number]['nodes'][number],
  ) => {
    const width = node.measured?.width ?? 220;
    const height = node.measured?.height ?? 116;
    const cx = node.position.x + width / 2;
    const cy = node.position.y + height / 2;
    const targetZoom = Math.min(1.2, Math.max(getZoom(), 0.85));
    setSelectedNodeId(node.id);
    void setCenter(cx, cy, { zoom: targetZoom, duration: 320 });
  };

  const handleFitBoard = useCallback(() => {
    const activeGraph = useGraphStore.getState().graphs[activeBoardId];
    if (!activeGraph || activeGraph.nodes.length === 0) return;
    const bounds = getNodeSpatialIndex(activeGraph.nodes).getBoardBounds();
    if (bounds) {
      void fitBounds(bounds, { padding: 0.16, duration: 220 });
    }
  }, [activeBoardId, fitBounds]);

  const [isFullscreen, setIsFullscreen] = useState<boolean>(() =>
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false,
  );

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
    };
  }, []);

  /* 暂时注释掉页面上封装子模块按钮相关状态
  const [packOpen, setPackOpen] = useState(false);
  const [packInitialTab, setPackInitialTab] = useState<'pack' | 'share'>('pack');
  */

  const handleToggleFullscreen = async () => {
    if (typeof document === 'undefined') return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      toast.warning('当前浏览器环境不支持或已拒绝全屏切换');
    }
  };

  const handleResetZoom = useCallback(() => {
    void setViewport({ x: 40, y: 20, zoom: 1 }, { duration: 180 });
  }, [setViewport]);

  const handleSelectBeltTier = (tier: BeltTier) => {
    if (tier > maxUnlockedTier) {
      const reqTech = TECH_BY_ID[BELT_TIER_LIST[tier - 1].requiredTechId];
      toast.warning(`尚未解锁 ${BELT_TIER_LIST[tier - 1].name}`, {
        description: `请先在科技树研究：${reqTech.name}`,
      });
      return;
    }
    setActiveBeltTier(tier);
  };

  const handleSelectSorterTier = (tier: SorterTier) => {
    if (tier > maxUnlockedSorterTier) {
      const spec = SORTER_SPECS[tier];
      const reqTech = TECH_BY_ID[spec.requiredTechId];
      toast.warning(`尚未解锁 ${spec.name}`, {
        description: `请先在科技树研究：${reqTech.name}`,
      });
      return;
    }
    setActiveSorterTier(tier);
  };

  /* 暂时注释掉页面上封装子模块按钮触发方法
  const handleOpenPack = () => {
    setPackInitialTab(selectedNodeIds.length >= 2 ? 'pack' : 'share');
    setPackOpen(true);
  };
  */

  return (
    <>
      <div
        data-tour="canvas-toolbar"
        className="pointer-events-auto absolute bottom-3.5 left-3.5 z-20 flex flex-wrap items-center gap-1 rounded-[4px] border border-subtle bg-panel p-1 shadow-panel"
        onContextMenu={(e) => e.stopPropagation()}
      >
        {/* Group 1: 铺线与建造参数（模式 -> 传送带等级 -> 分拣器等级） */}
        {!isVisitor ? (
          <AppTooltip
            side="top"
            content="手动铺带 [B]：点输出口起笔 → 单击空白打拐点 → [R] 切地上/地下跨线 → [Tab] 切拐向 → 双击/[Enter] 截断留半截带"
          >
            <AppButton
              size="xs"
              active={manualBeltMode}
              variant={manualBeltMode ? 'primary' : 'default'}
              onClick={() => setManualBeltMode(!manualBeltMode)}
              className="h-7 gap-1 px-2 text-[11px] leading-normal tabular-nums"
            >
              <Route className="h-3.5 w-3.5 shrink-0" />
              <span>[手动铺带]</span>
            </AppButton>
          </AppTooltip>
        ) : null}

        {/* Active Belt Tier Selector (Mk.I / Mk.II / Mk.III) */}
        <div className="inline-flex h-7 items-center gap-0.5 rounded-[3px] border border-subtle bg-base p-[2px]">
          {BELT_TIER_LIST.map((spec) => {
            const unlocked = spec.tier <= maxUnlockedTier;
            const selected = unlocked && effectiveBeltTier === spec.tier;
            const reqTech = TECH_BY_ID[spec.requiredTechId];
            const ownedBelts = Math.floor(warehouse[getBeltItemId(spec.tier)] ?? 0);
            return (
              <AppTooltip
                key={spec.tier}
                side="top"
                content={
                  <div className="space-y-1 text-[11px] tabular-nums">
                    <div className="flex items-center justify-between gap-2 font-bold text-fg-primary">
                      <span>
                        {spec.name} · {spec.ratePerMin}/m ({spec.ratePerSec}/s) [{spec.tier}]
                      </span>
                      {unlocked ? (
                        <span className={ownedBelts > 0 ? 'text-teal' : 'text-amber'}>
                          库存 {ownedBelts}
                        </span>
                      ) : null}
                    </div>
                    {maxBeltStack > 1 ? (
                      <div className="font-semibold text-sky">
                        集装 ×{maxBeltStack} 带宽上限：{spec.ratePerMin * maxBeltStack}/m
                      </div>
                    ) : null}
                    <div className="text-fg-secondary">
                      制造原料（每组）：{formatUnitCost(spec.unitBuildCost)}
                    </div>
                    {!unlocked ? (
                      <div className="font-semibold text-amber">
                        需先解锁科技：{reqTech.name}
                      </div>
                    ) : (
                      <div className="text-fg-muted">
                        铺带消耗成品传送带 · 可在制造台量产或背包手搓
                      </div>
                    )}
                  </div>
                }
              >
                <AppButton
                  size="xs"
                  variant="ghost"
                  onClick={() => handleSelectBeltTier(spec.tier)}
                  className={cn(
                    'h-[22px] gap-1 rounded-[2px] px-1.5 text-[11px] font-bold leading-none tabular-nums',
                    selected
                      ? spec.tier === 3
                        ? 'border-sky bg-sky-soft text-sky hover:bg-sky-soft'
                        : spec.tier === 2
                          ? 'border-teal bg-teal-soft text-teal hover:bg-teal-soft'
                          : 'border-amber bg-amber-soft text-amber hover:bg-amber-soft'
                      : unlocked
                        ? 'border-transparent text-fg-secondary hover:border-subtle hover:bg-hover hover:text-fg-primary'
                        : 'border-transparent text-fg-muted opacity-55 hover:opacity-80',
                  )}
                >
                  <GameIcon
                    kind="building"
                    id={spec.iconId}
                    size={13}
                    alt={spec.name}
                    fallbackCode={spec.code}
                    fallbackTone={unlocked ? spec.tone : 'muted'}
                  />
                  <span>{spec.code}</span>
                  {unlocked ? (
                    <span
                      className={cn(
                        'text-[10px] font-bold',
                        ownedBelts > 0 ? 'opacity-85' : 'text-amber',
                      )}
                    >
                      {ownedBelts}
                    </span>
                  ) : (
                    <Lock className="h-2.5 w-2.5 shrink-0" />
                  )}
                </AppButton>
              </AppTooltip>
            );
          })}
          {maxBeltStack > 1 ? (
            <AppTooltip
              side="top"
              content={
                <div className="space-y-1 text-[11px] tabular-nums">
                  <div className="font-bold text-sky">
                    全局传送带集装上限：×{maxBeltStack} 层
                  </div>
                  <div className="text-fg-secondary">
                    自动集装机、物流塔、轨道采集器、大型采矿机及高并联阵列出货带宽已倍增至最高{' '}
                    <strong className="text-teal">{900 * maxBeltStack}/m</strong>
                  </div>
                  <div className="text-fg-muted">
                    黄带 {180 * maxBeltStack}/m · 绿带 {360 * maxBeltStack}/m · 蓝带{' '}
                    {900 * maxBeltStack}/m
                  </div>
                </div>
              }
            >
              <StateTag
                tone="blue"
                bordered
                className="ml-0.5 inline-flex h-[22px] cursor-default items-center leading-none"
              >
                集装 ×{maxBeltStack}
              </StateTag>
            </AppTooltip>
          ) : null}
        </div>

        {/* Active Sorter (Claw) Tier Selector (爪I / 爪II / 爪III / 爪IV) */}
        <div className="inline-flex h-7 items-center gap-0.5 rounded-[3px] border border-subtle bg-base p-[2px]">
          {SORTER_TIER_LIST.map((spec) => {
            const unlocked = spec.tier <= maxUnlockedSorterTier;
            const selected = unlocked && effectiveSorterTier === spec.tier;
            const reqTech = TECH_BY_ID[spec.requiredTechId];
            const effRate = spec.scalesWithStack
              ? spec.ratePerMin * maxBeltStack
              : spec.ratePerMin;
            const ownedSorters = Math.floor(warehouse[getSorterItemId(spec.tier)] ?? 0);
            return (
              <AppTooltip
                key={spec.tier}
                side="top"
                content={
                  <div className="space-y-1 text-[11px] tabular-nums">
                    <div className="flex items-center justify-between gap-2 font-bold text-fg-primary">
                      <span>
                        {spec.name} · {effRate}/m ({Number((effRate / 60).toFixed(2))}/s)
                      </span>
                      {unlocked ? (
                        <span className={ownedSorters > 0 ? 'text-teal' : 'text-amber'}>
                          库存 {ownedSorters}
                        </span>
                      ) : null}
                    </div>
                    <div className="text-fg-secondary">
                      {spec.hasDistanceDecay
                        ? `多输入远带衰减：#1 口 ${spec.ratePerMin}/m · #2 口 ${Number((spec.ratePerMin / 2).toFixed(1))}/m · #3+ 口 ${Number((spec.ratePerMin / 3).toFixed(1))}/m`
                        : spec.scalesWithStack
                          ? `免远带衰减 · 自动集装出仓 ×${maxBeltStack}（最高 3600/m）`
                          : '货叠补偿免远带衰减 · 全输入口满速 180/m'}
                    </div>
                    <div className="text-fg-secondary">
                      制造原料（单只）：{formatUnitCost(spec.unitBuildCost)}
                    </div>
                    {!unlocked ? (
                      <div className="font-semibold text-amber">
                        需先解锁科技：{reqTech.name}
                      </div>
                    ) : (
                      <div className="text-fg-muted">
                        连线挂载消耗成品分拣器 · 可在制造台量产或背包手搓
                      </div>
                    )}
                  </div>
                }
              >
                <AppButton
                  size="xs"
                  variant="ghost"
                  onClick={() => handleSelectSorterTier(spec.tier)}
                  className={cn(
                    'h-[22px] gap-1 rounded-[2px] px-1.5 text-[11px] font-bold leading-none tabular-nums',
                    selected
                      ? spec.tier === 4
                        ? 'border-quantum bg-quantum-soft text-quantum hover:bg-quantum-soft'
                        : spec.tier === 3
                          ? 'border-sky bg-sky-soft text-sky hover:bg-sky-soft'
                          : spec.tier === 2
                            ? 'border-teal bg-teal-soft text-teal hover:bg-teal-soft'
                            : 'border-amber bg-amber-soft text-amber hover:bg-amber-soft'
                      : unlocked
                        ? 'border-transparent text-fg-secondary hover:border-subtle hover:bg-hover hover:text-fg-primary'
                        : 'border-transparent text-fg-muted opacity-55 hover:opacity-80',
                  )}
                >
                  <GameIcon
                    kind="item"
                    id={getSorterItemId(spec.tier)}
                    size={13}
                    alt={spec.name}
                    fallbackCode={spec.code}
                    fallbackTone={unlocked ? spec.tone : 'muted'}
                  />
                  <span>{spec.code}</span>
                  {unlocked ? (
                    <span
                      className={cn(
                        'text-[10px] font-bold',
                        ownedSorters > 0 ? 'opacity-85' : 'text-amber',
                      )}
                    >
                      {ownedSorters}
                    </span>
                  ) : (
                    <Lock className="h-2.5 w-2.5 shrink-0" />
                  )}
                </AppButton>
              </AppTooltip>
            );
          })}
        </div>

        {/* Group 2: 画布编辑历史与选中批量升级 */}
        {!isVisitor ? (
          <>
            <div className="mx-0.5 h-4 w-px shrink-0 bg-subtle" />

            <IconButton
              size="sm"
              tooltip="撤销画布布局移动/旋转"
              tooltipSide="top"
              shortcut="Ctrl+Z"
              disabled={!canUndo}
              onClick={() => tryUndoGraphAction()}
              aria-label="撤销"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </IconButton>

            <IconButton
              size="sm"
              tooltip="重做画布布局移动/旋转"
              tooltipSide="top"
              shortcut="Ctrl+Y"
              disabled={!canRedo}
              onClick={() => tryRedoGraphAction()}
              aria-label="重做"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </IconButton>

            {batchPreview.beltCount > 0 ? (
              <AppTooltip
                side="top"
                content={
                  <div className="space-y-1 text-[11px] tabular-nums">
                    <div className="font-bold text-fg-primary">
                      一键升带 · {batchPreview.beltCount} 条 →{' '}
                      {BELT_SPECS[batchPreview.beltTargetTier].name}
                    </div>
                    {Object.keys(batchPreview.beltSpend).length > 0 ? (
                      <div className="text-amber">
                        预计补扣：{formatUnitCost(batchPreview.beltSpend)}
                      </div>
                    ) : (
                      <div className="text-teal">无需额外材料</div>
                    )}
                    {Object.keys(batchPreview.beltRefund).length > 0 ? (
                      <div className="text-teal">
                        预计退还：{formatUnitCost(batchPreview.beltRefund)}
                      </div>
                    ) : null}
                  </div>
                }
              >
                <AppButton
                  size="xs"
                  variant="primary"
                  onClick={() => tryBatchUpgradeSelectedBelts()}
                  className="h-7 gap-1 px-2 text-[11px] leading-normal tabular-nums"
                >
                  <span>[⬆ 升带 · {batchPreview.beltCount}]</span>
                </AppButton>
              </AppTooltip>
            ) : null}

            {batchPreview.sorterEdgeCount > 0 ? (
              <AppTooltip
                side="top"
                content={
                  <div className="space-y-1 text-[11px] tabular-nums">
                    <div className="font-bold text-fg-primary">
                      一键升爪 · {batchPreview.sorterUnitCount} 只 ({batchPreview.sorterEdgeCount} 条线) →{' '}
                      {SORTER_SPECS[batchPreview.sorterTargetTier].shortLabel}
                    </div>
                    {Object.keys(batchPreview.sorterSpend).length > 0 ? (
                      <div className="text-amber">
                        预计补扣：{formatUnitCost(batchPreview.sorterSpend)}
                      </div>
                    ) : (
                      <div className="text-teal">无需额外材料</div>
                    )}
                  </div>
                }
              >
                <AppButton
                  size="xs"
                  variant="primary"
                  onClick={() => tryBatchUpgradeSelectedSorters()}
                  className="h-7 gap-1 px-2 text-[11px] leading-normal tabular-nums"
                >
                  <span>[⬆ 升爪 · {batchPreview.sorterUnitCount}]</span>
                </AppButton>
              </AppTooltip>
            ) : null}

            {batchPreview.buildingCount > 0 ? (
              <AppTooltip
                side="top"
                content={
                  <div className="space-y-1 text-[11px] tabular-nums">
                    <div className="font-bold text-fg-primary">
                      一键升机 · {batchPreview.buildingCount} 座同系建筑升至最高已解锁等级
                    </div>
                    {Object.keys(batchPreview.buildingSpend).length > 0 ? (
                      <div className="text-amber">
                        预计补扣：{formatUnitCost(batchPreview.buildingSpend)}
                      </div>
                    ) : (
                      <div className="text-teal">无需额外补扣</div>
                    )}
                    {Object.keys(batchPreview.buildingRefund).length > 0 ? (
                      <div className="text-teal">
                        预计退还：{formatUnitCost(batchPreview.buildingRefund)}
                      </div>
                    ) : null}
                  </div>
                }
              >
                <AppButton
                  size="xs"
                  variant="primary"
                  onClick={() => tryBatchUpgradeSelectedBuildings()}
                  className="h-7 gap-1 px-2 text-[11px] leading-normal tabular-nums"
                >
                  <span>[⬆ 升机 · {batchPreview.buildingCount}]</span>
                </AppButton>
              </AppTooltip>
            ) : null}
          </>
        ) : null}

        <div className="mx-0.5 h-4 w-px shrink-0 bg-subtle" />

        {/* Group 3: 视口缩放与导航定位（缩放 -/100%/+ -> 自适应 -> 重置原点 -> 资源定位） */}
        <div className="inline-flex h-7 items-center gap-0.5 rounded-[3px] border border-subtle bg-base p-[2px]">
          <IconButton
            size="xs"
            variant="ghost"
            tooltip="缩小视口"
            tooltipSide="top"
            shortcut="-"
            onClick={() => void zoomOut({ duration: 150 })}
            aria-label="缩小视口"
            className="h-[22px] w-[22px] rounded-[2px]"
          >
            <Minus className="h-3.5 w-3.5" />
          </IconButton>

          <ZoomPercentButton onReset={handleResetZoom} />

          <IconButton
            size="xs"
            variant="ghost"
            tooltip="放大视口"
            tooltipSide="top"
            shortcut="+"
            onClick={() => void zoomIn({ duration: 150 })}
            aria-label="放大视口"
            className="h-[22px] w-[22px] rounded-[2px]"
          >
            <Plus className="h-3.5 w-3.5" />
          </IconButton>
        </div>

        <IconButton
          size="sm"
          tooltip="自适应居中全图"
          tooltipSide="top"
          shortcut="F"
          onClick={handleFitBoard}
          aria-label="自适应居中全图"
        >
          <LocateFixed className="h-3.5 w-3.5" />
        </IconButton>

        <IconButton
          size="sm"
          tooltip="重置坐标原点"
          tooltipSide="top"
          onClick={handleResetZoom}
          aria-label="重置坐标原点"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </IconButton>

        <AppPopover
          open={veinLocatorOpen}
          onOpenChange={setVeinLocatorOpen}
          side="top"
          align="start"
          title="VEIN LOCATOR // 资源矿脉定位"
          className="w-[348px]"
          trigger={
            <AppButton
              size="xs"
              active={veinLocatorOpen}
              disabled={totalVeinCount === 0}
              className="h-7 gap-1 px-2 text-[11px] leading-normal tabular-nums"
              title="按资源类型与序号快速定位画布上的矿脉节点"
              aria-label="筛选并定位资源矿脉"
            >
              <Radar className="h-3.5 w-3.5 shrink-0 text-teal" />
              <span>[资源定位]</span>
              <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-[2px] border border-subtle bg-base px-1 text-[10px] leading-none text-fg-muted">
                {totalVeinCount}
              </span>
            </AppButton>
          }
        >
          <div className="space-y-2.5 text-[11.5px]">
            {/* Step 1: Resource Type */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[10.5px] font-semibold tracking-wider text-fg-muted uppercase">
                <span>01 // 选择资源类型</span>
                <span className="tabular-nums text-fg-secondary">
                  共 {veinGroups.length} 类 / {totalVeinCount} 处
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {veinGroups.map((group) => {
                  const isSelected = selectedVeinResource === group.resourceId;
                  return (
                    <button
                      key={group.resourceId}
                      type="button"
                      onClick={() => setSelectedVeinResource(group.resourceId)}
                      className={cn(
                        'flex cursor-pointer items-center justify-between gap-1.5 rounded-[3px] border px-2 py-1.5 text-left transition-colors',
                        isSelected
                          ? 'border-teal bg-teal-soft font-semibold text-teal'
                          : 'border-subtle bg-header text-fg-primary hover:border-strong hover:bg-hover',
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <GameIcon
                          kind="item"
                          id={group.resourceId}
                          size={16}
                          alt={group.resourceName}
                        />
                        <span className="truncate">{group.resourceName}</span>
                      </span>
                      <span
                        className={cn(
                          'shrink-0 rounded-[2px] border px-1 text-[10px] font-bold tabular-nums',
                          isSelected
                            ? 'border-teal/40 bg-panel text-teal'
                            : 'border-subtle bg-base text-fg-muted',
                        )}
                      >
                        ×{group.nodes.length}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Step 2: Vein Number & Jump */}
            <div className="space-y-1.5 border-t border-subtle pt-2">
              <div className="flex items-center justify-between text-[10.5px] font-semibold tracking-wider text-fg-muted uppercase">
                <span>
                  02 // 选择资源序号
                  {activeVeinGroup ? ` (${activeVeinGroup.resourceName})` : ''}
                </span>
                {activeVeinGroup ? (
                  <StateTag tone="teal">
                    {activeVeinGroup.nodes.length} 处可选
                  </StateTag>
                ) : null}
              </div>

              {!activeVeinGroup ? (
                <div className="rounded-[3px] border border-subtle bg-base px-2.5 py-2 text-[11px] text-fg-muted">
                  请先在上方点击选择一种资源类型，再选择对应序号将画布定位到该矿脉节点。
                </div>
              ) : (
                <div className="max-h-[180px] space-y-1 overflow-y-auto pr-0.5">
                  {activeVeinGroup.nodes.map((node, idx) => {
                    const indexLabel = `#${String(idx + 1).padStart(2, '0')}`;
                    const isCurrent = selectedNodeId === node.id;
                    return (
                      <button
                        key={node.id}
                        type="button"
                        onClick={() => handleLocateVeinNode(node)}
                        className={cn(
                          'flex w-full cursor-pointer items-center justify-between gap-2 rounded-[3px] border border-l-2 px-2 py-1.5 text-left transition-colors',
                          isCurrent
                            ? 'border-teal border-l-teal bg-teal-soft/50 text-teal'
                            : 'border-subtle border-l-sky bg-header text-fg-primary hover:border-strong hover:bg-hover',
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span
                            className={cn(
                              'shrink-0 rounded-[2px] border px-1 py-[0.5px] text-[10px] font-bold tabular-nums',
                              isCurrent
                                ? 'border-teal bg-panel text-teal'
                                : 'border-subtle bg-base text-sky',
                            )}
                          >
                            {indexLabel}
                          </span>
                          <span className="truncate font-medium">
                            {node.data.label}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5 text-[10.5px] text-fg-muted tabular-nums">
                          <span>
                            ({Math.round(node.position.x)}, {Math.round(node.position.y)})
                          </span>
                          <LocateFixed
                            className={cn(
                              'h-3 w-3',
                              isCurrent ? 'text-teal' : 'text-fg-secondary',
                            )}
                          />
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </AppPopover>

        <div className="mx-0.5 h-4 w-px shrink-0 bg-subtle" />

        {/* Group 4: 显示图层与全屏 */}
        <IconButton
          size="sm"
          active={showGrid}
          tooltip={showGrid ? '隐藏 CAD 网格' : '显示 CAD 网格'}
          tooltipSide="top"
          onClick={() => setShowGrid(!showGrid)}
          aria-label="切换 CAD 网格"
        >
          <Grid3X3 className="h-3.5 w-3.5" />
        </IconButton>

        <AppTooltip
          side="top"
          content="切换高空无人机航道与星际运输船起降动效（全显 / 仅选中塔 / 隐藏）"
        >
          <AppButton
            size="xs"
            active={flightOverlayMode !== 'off'}
            onClick={cycleFlightOverlayMode}
            className="h-7 gap-1 px-2 text-[11px] leading-normal tabular-nums"
          >
            <Plane
              className={cn(
                'h-3.5 w-3.5 shrink-0',
                flightOverlayMode === 'all'
                  ? 'text-sky'
                  : flightOverlayMode === 'selected'
                    ? 'text-teal'
                    : 'text-fg-muted',
              )}
            />
            <span>[航线: {FLIGHT_MODE_LABELS[flightOverlayMode]}]</span>
          </AppButton>
        </AppTooltip>

        <IconButton
          size="sm"
          active={isFullscreen}
          tooltip={isFullscreen ? '退出全屏' : '进入全屏'}
          tooltipSide="top"
          onClick={() => void handleToggleFullscreen()}
          aria-label={isFullscreen ? '退出全屏' : '进入全屏'}
        >
          {isFullscreen ? (
            <Minimize2 className="h-3.5 w-3.5" />
          ) : (
            <Maximize2 className="h-3.5 w-3.5" />
          )}
        </IconButton>
      </div>

      {/* 暂时注释掉页面上封装子模块弹窗
      <PackBlueprintDialog
        open={packOpen}
        onOpenChange={setPackOpen}
        selectedNodeIds={selectedNodeIds}
        initialTab={packInitialTab}
      />
      */}
    </>
  );
}
