import { useReactFlow, useViewport } from '@xyflow/react';
import {
  Grid3X3,
  Lock,
  Maximize2,
  Minus,
  Package,
  Plane,
  Plus,
  Redo2,
  RotateCcw,
  Undo2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { PackBlueprintDialog } from '@/app/components/PackBlueprintDialog';
import { AppButton, AppTooltip, GameIcon, IconButton, toast } from '@/components/ui';
import { BELT_TIER_LIST, type BeltTier } from '@/data/belts';
import { ITEMS_BY_ID, type ItemId } from '@/data/items';
import { TECH_BY_ID, getMaxBeltTier } from '@/data/techTree';
import { cn } from '@/lib/cn';
import {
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

export function CanvasToolbar() {
  const { zoomIn, zoomOut, fitView, setViewport } = useReactFlow();
  const { zoom } = useViewport();
  const showGrid = usePreferencesStore((s) => s.showGrid);
  const setShowGrid = usePreferencesStore((s) => s.setShowGrid);
  const activeBeltTier = usePreferencesStore((s) => s.activeBeltTier);
  const setActiveBeltTier = usePreferencesStore((s) => s.setActiveBeltTier);
  const flightOverlayMode = usePreferencesStore((s) => s.flightOverlayMode);
  const cycleFlightOverlayMode = usePreferencesStore(
    (s) => s.cycleFlightOverlayMode,
  );
  const isVisitor = useAuthStore((s) => s.visitorMode.active);
  const unlockedTechIds = useRuntimeStore((s) => s.global.unlockedTechIds);

  const maxUnlockedTier = getMaxBeltTier(unlockedTechIds);
  const effectiveBeltTier = Math.min(activeBeltTier, maxUnlockedTier) as BeltTier;

  const activeGraph = useGraphStore((s) => s.graphs[s.activeBoardId]);
  const canUndo = useGraphStore(
    (s) => (s.historyByBoard[s.activeBoardId]?.past.length ?? 0) > 0,
  );
  const canRedo = useGraphStore(
    (s) => (s.historyByBoard[s.activeBoardId]?.future.length ?? 0) > 0,
  );
  const selectedNodeIds = useMemo(
    () => (activeGraph?.nodes ?? []).filter((n) => n.selected).map((n) => n.id),
    [activeGraph?.nodes],
  );

  const [packOpen, setPackOpen] = useState(false);
  const [packInitialTab, setPackInitialTab] = useState<'pack' | 'share'>('pack');

  const handleResetZoom = () => {
    void setViewport({ x: 40, y: 20, zoom: 1 }, { duration: 180 });
  };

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

  const handleOpenPack = () => {
    setPackInitialTab(selectedNodeIds.length >= 2 ? 'pack' : 'share');
    setPackOpen(true);
  };

  return (
    <>
      <div
        className="pointer-events-auto absolute bottom-3.5 left-3.5 z-20 flex flex-wrap items-center gap-1 rounded-[4px] border border-subtle bg-panel p-1 shadow-panel"
        onContextMenu={(e) => e.stopPropagation()}
      >
        {/* Active Belt Tier Selector (Mk.I / Mk.II / Mk.III) */}
        <div className="flex items-center gap-0.5 rounded-[3px] border border-subtle bg-base p-0.5">
          {BELT_TIER_LIST.map((spec) => {
            const unlocked = spec.tier <= maxUnlockedTier;
            const selected = unlocked && effectiveBeltTier === spec.tier;
            const reqTech = TECH_BY_ID[spec.requiredTechId];
            return (
              <AppTooltip
                key={spec.tier}
                side="top"
                content={
                  <div className="space-y-1 text-[11px] tabular-nums">
                    <div className="font-bold text-fg-primary">
                      {spec.name} · {spec.ratePerMin}/m ({spec.ratePerSec}/s) [{spec.tier}]
                    </div>
                    <div className="text-fg-secondary">
                      每组造价：{formatUnitCost(spec.unitBuildCost)}
                    </div>
                    {!unlocked ? (
                      <div className="font-semibold text-amber">
                        需先解锁科技：{reqTech.name}
                      </div>
                    ) : (
                      <div className="text-fg-muted">
                        切换后新建传送带与隧道将默认按此等级铺设
                      </div>
                    )}
                  </div>
                }
              >
                <button
                  type="button"
                  onClick={() => handleSelectBeltTier(spec.tier)}
                  className={cn(
                    'flex cursor-pointer items-center gap-1 rounded-[2px] border px-1.5 py-0.5 font-mono text-[10.5px] font-bold leading-none tabular-nums transition-colors',
                    selected
                      ? spec.tier === 3
                        ? 'border-sky bg-sky-soft text-sky'
                        : spec.tier === 2
                          ? 'border-teal bg-teal-soft text-teal'
                          : 'border-amber bg-amber-soft text-amber'
                      : unlocked
                        ? 'border-transparent text-fg-secondary hover:border-subtle hover:bg-hover hover:text-fg-primary'
                        : 'border-transparent text-fg-muted opacity-55 hover:opacity-80',
                  )}
                >
                  <GameIcon
                    kind="building"
                    id={spec.iconId}
                    size={14}
                    alt={spec.name}
                    fallbackCode={spec.code}
                    fallbackTone={unlocked ? spec.tone : 'muted'}
                  />
                  <span>{spec.code}</span>
                  {!unlocked ? <Lock className="h-2.5 w-2.5" /> : null}
                </button>
              </AppTooltip>
            );
          })}
        </div>

        <div className="mx-0.5 h-4 w-px bg-subtle" />

        <IconButton
          size="xs"
          tooltip="放大视口"
          tooltipSide="top"
          shortcut="+"
          onClick={() => void zoomIn({ duration: 150 })}
          aria-label="放大视口"
        >
          <Plus className="h-3.5 w-3.5" />
        </IconButton>

        <IconButton
          size="xs"
          tooltip="缩小视口"
          tooltipSide="top"
          shortcut="-"
          onClick={() => void zoomOut({ duration: 150 })}
          aria-label="缩小视口"
        >
          <Minus className="h-3.5 w-3.5" />
        </IconButton>

        <AppButton
          size="xs"
          onClick={handleResetZoom}
          title="重置缩放至 100%"
          className="min-w-[52px] tabular-nums"
        >
          {Math.round(zoom * 100)}%
        </AppButton>

        <IconButton
          size="xs"
          tooltip="自适应居中全图"
          tooltipSide="top"
          shortcut="F"
          onClick={() => void fitView({ padding: 0.16, duration: 220 })}
          aria-label="自适应视口"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </IconButton>

        <IconButton
          size="xs"
          tooltip="重置坐标原点"
          tooltipSide="top"
          onClick={handleResetZoom}
          aria-label="重置坐标原点"
        >
          <RotateCcw className="h-3 w-3" />
        </IconButton>

        <div className="mx-0.5 h-4 w-px bg-subtle" />

        <IconButton
          size="xs"
          tooltip="撤销上一步拓扑变更"
          tooltipSide="top"
          shortcut="Ctrl+Z"
          disabled={isVisitor || !canUndo}
          onClick={() => tryUndoGraphAction()}
          aria-label="撤销"
        >
          <Undo2 className="h-3.5 w-3.5" />
        </IconButton>

        <IconButton
          size="xs"
          tooltip="重做拓扑变更"
          tooltipSide="top"
          shortcut="Ctrl+Y"
          disabled={isVisitor || !canRedo}
          onClick={() => tryRedoGraphAction()}
          aria-label="重做"
        >
          <Redo2 className="h-3.5 w-3.5" />
        </IconButton>

        <div className="mx-0.5 h-4 w-px bg-subtle" />

        <IconButton
          size="xs"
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
            className="gap-1 tabular-nums"
          >
            <Plane
              className={cn(
                'h-3 w-3',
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

        <AppButton
          size="xs"
          variant={selectedNodeIds.length >= 2 ? 'primary' : 'default'}
          onClick={handleOpenPack}
          className="gap-1"
        >
          <Package className="h-3 w-3 text-quantum" />
          <span>
            {isVisitor
              ? selectedNodeIds.length >= 2
                ? `[提取同事蓝图 · ${selectedNodeIds.length}]`
                : '[蓝图分享码]'
              : selectedNodeIds.length >= 2
                ? `[封装子模块 · ${selectedNodeIds.length}]`
                : '[封装 / 分享码]'}
          </span>
        </AppButton>
      </div>

      <PackBlueprintDialog
        open={packOpen}
        onOpenChange={setPackOpen}
        selectedNodeIds={selectedNodeIds}
        initialTab={packInitialTab}
      />
    </>
  );
}
