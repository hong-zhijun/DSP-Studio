import {
  Backpack,
  Check,
  ChevronDown,
  ChevronRight,
  Eye,
  Hammer,
  Lock,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import {
  memo,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
  type TouchEvent as ReactTouchEvent,
} from 'react';
import { useCanvasInteractionStore } from '@/canvas';
import {
  AppButton,
  AppContextMenu,
  AppTooltip,
  DragCursorGhost,
  GameIcon,
  SearchFilterInput,
  StateTag,
  toast,
  type AppMenuEntry,
} from '@/components/ui';
import {
  BUILDINGS_BY_ID,
  BUILDINGS_LIST,
  PALETTE_GROUP_LABELS,
  getBuildingItemId,
  type BuildingDef,
  type BuildingId,
} from '@/data/buildings';
import {
  BUILDING_MATERIAL_IDS,
  ITEMS_BY_ID,
  STARTER_MATERIALS,
  type ItemId,
} from '@/data/items';
import {
  RECIPES_BY_ID,
  getBuildingRecipeId,
  getRecipesForBuilding,
  planRecursiveHandCraft,
  type RecipeId,
} from '@/data/recipes';
import {
  getRequiredTechForBuilding,
  getUnlockedBuildings,
  getUnlockedRecipes,
} from '@/data/techTree';
import { cn } from '@/lib/cn';
import {
  enqueueManualCraft,
  setBackpackItemQuota,
} from '@/services/factoryActions';
import { useAuthStore, useGraphStore, useRuntimeStore } from '@/stores';
import type { BlueprintModuleSpec } from '@/types';
import { BuildingDetailDialog } from './BuildingDetailDialog';
import { CraftQueueDialog } from './CraftQueueDialog';
import { WarehouseDialog } from './WarehouseDialog';

export const DRAG_BUILDING_MIME = 'application/x-dsp-studio-building';
export const DRAG_BLUEPRINT_MIME = 'application/x-dsp-studio-blueprint';
export const PALETTE_POINTER_DROP_EVENT = 'dsp:palette-pointer-drop';

export type PalettePointerDropDetail =
  | {
      kind: 'building';
      buildingId: BuildingId;
      clientX: number;
      clientY: number;
    }
  | {
      kind: 'blueprint';
      templateId: string;
      clientX: number;
      clientY: number;
    };

interface PaletteDragSessionParams {
  startX: number;
  startY: number;
  canDrag: boolean;
  blockedMessage?: string;
  payload:
    | { kind: 'building'; buildingId: BuildingId; label: string }
    | { kind: 'blueprint'; templateId: string; label: string };
  onDragActivated: () => void;
}

function dispatchPaletteDrop(
  payload: PaletteDragSessionParams['payload'],
  clientX: number,
  clientY: number,
): void {
  const detail: PalettePointerDropDetail =
    payload.kind === 'building'
      ? {
          kind: 'building',
          buildingId: payload.buildingId,
          clientX,
          clientY,
        }
      : {
          kind: 'blueprint',
          templateId: payload.templateId,
          clientX,
          clientY,
        };
  window.dispatchEvent(
    new CustomEvent<PalettePointerDropDetail>(PALETTE_POINTER_DROP_EVENT, {
      detail,
    }),
  );
}

/**
 * Pure DOM mousedown -> window mousemove/mouseup drag engine (same mechanism as React Flow node dragging).
 * Completely bypasses HTML5 OS DoDragDrop so Microsoft Edge SuperDrag / Edge Drop / Mouse Gesture extensions
 * can never hijack or swallow building installation drags.
 */
function startPaletteMouseDrag(params: PaletteDragSessionParams): void {
  const { startX, startY, canDrag, blockedMessage, payload, onDragActivated } =
    params;
  let active = false;
  let blockedWarned = false;
  let prevBodyCursor = '';

  const cleanup = () => {
    window.removeEventListener('mousemove', onMove, true);
    window.removeEventListener('mouseup', onUp, true);
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('blur', onBlur);
    if (active) {
      document.body.style.cursor = prevBodyCursor;
      useCanvasInteractionStore.getState().setActivePaletteDrag(null);
    }
  };

  const onMove = (e: MouseEvent) => {
    if (typeof e.buttons === 'number' && (e.buttons & 1) === 0) {
      cleanup();
      return;
    }

    const dist = Math.hypot(e.clientX - startX, e.clientY - startY);
    if (!canDrag) {
      if (!blockedWarned && dist >= 5 && blockedMessage) {
        blockedWarned = true;
        onDragActivated();
        toast.warning(blockedMessage);
      }
      return;
    }

    if (!active && dist >= 4) {
      active = true;
      onDragActivated();
      prevBodyCursor = document.body.style.cursor;
      document.body.style.cursor = 'grabbing';
      useCanvasInteractionStore.getState().setActivePaletteDrag(
        payload.kind === 'building'
          ? {
              kind: 'building',
              buildingId: payload.buildingId,
              label: payload.label,
              clientX: e.clientX,
              clientY: e.clientY,
            }
          : {
              kind: 'blueprint',
              templateId: payload.templateId,
              label: payload.label,
              clientX: e.clientX,
              clientY: e.clientY,
            },
      );
      return;
    }

    if (active) {
      e.preventDefault();
      useCanvasInteractionStore
        .getState()
        .updateActivePaletteDragCursor(e.clientX, e.clientY);
    }
  };

  const onUp = (e: MouseEvent) => {
    if (e.button !== 0 && active) {
      // Right/middle click cancels active drag cleanly
      cleanup();
      return;
    }
    const wasActive = active;
    cleanup();
    if (wasActive && e.button === 0) {
      dispatchPaletteDrop(payload, e.clientX, e.clientY);
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      cleanup();
    }
  };

  const onBlur = () => {
    cleanup();
  };

  window.addEventListener('mousemove', onMove, true);
  window.addEventListener('mouseup', onUp, true);
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('blur', onBlur);
}

function startPaletteTouchDrag(params: PaletteDragSessionParams): void {
  const { startX, startY, canDrag, blockedMessage, payload, onDragActivated } =
    params;
  let active = false;
  let blockedWarned = false;

  const cleanup = () => {
    window.removeEventListener('touchmove', onTouchMove, true);
    window.removeEventListener('touchend', onTouchEnd, true);
    window.removeEventListener('touchcancel', onTouchCancel, true);
    if (active) {
      useCanvasInteractionStore.getState().setActivePaletteDrag(null);
    }
  };

  const onTouchMove = (e: TouchEvent) => {
    const t = e.touches[0];
    if (!t) return;
    const dx = t.clientX - startX;
    const dy = t.clientY - startY;
    const dist = Math.hypot(dx, dy);

    if (!active) {
      // Preserve natural vertical scrolling inside the sidebar list
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx) * 1.4) {
        cleanup();
        return;
      }
      if (dist < 8) return;
      if (!canDrag) {
        if (!blockedWarned && blockedMessage) {
          blockedWarned = true;
          onDragActivated();
          toast.warning(blockedMessage);
        }
        cleanup();
        return;
      }
      active = true;
      onDragActivated();
      if (e.cancelable) e.preventDefault();
      useCanvasInteractionStore.getState().setActivePaletteDrag(
        payload.kind === 'building'
          ? {
              kind: 'building',
              buildingId: payload.buildingId,
              label: payload.label,
              clientX: t.clientX,
              clientY: t.clientY,
            }
          : {
              kind: 'blueprint',
              templateId: payload.templateId,
              label: payload.label,
              clientX: t.clientX,
              clientY: t.clientY,
            },
      );
      return;
    }

    if (e.cancelable) e.preventDefault();
    useCanvasInteractionStore
      .getState()
      .updateActivePaletteDragCursor(t.clientX, t.clientY);
  };

  const onTouchEnd = (e: TouchEvent) => {
    const wasActive = active;
    const t = e.changedTouches[0];
    cleanup();
    if (wasActive && t) {
      dispatchPaletteDrop(payload, t.clientX, t.clientY);
    }
  };

  const onTouchCancel = () => {
    cleanup();
  };

  window.addEventListener('touchmove', onTouchMove, {
    capture: true,
    passive: false,
  });
  window.addEventListener('touchend', onTouchEnd, true);
  window.addEventListener('touchcancel', onTouchCancel, true);
}

const PaletteDragGhostHost = memo(function PaletteDragGhostHost() {
  const drag = useCanvasInteractionStore((s) => s.activePaletteDrag);
  if (!drag || drag.clientX === null || drag.clientY === null) {
    return null;
  }

  if (drag.kind === 'building') {
    const def = BUILDINGS_BY_ID[drag.buildingId as BuildingId];
    return (
      <DragCursorGhost
        open
        clientX={drag.clientX}
        clientY={drag.clientY}
        label={drag.label}
        tone={def?.accent ?? 'teal'}
        badgeText="DRAG"
        icon={
          def ? (
            <GameIcon
              kind="building"
              id={def.id}
              size={18}
              alt={def.name}
              fallbackCode={def.code}
              fallbackTone={def.accent}
            />
          ) : undefined
        }
      />
    );
  }

  return (
    <DragCursorGhost
      open
      clientX={drag.clientX}
      clientY={drag.clientY}
      label={drag.label}
      tone="purple"
      badgeText="MOD"
      icon={
        <GameIcon
          kind="building"
          id="blueprint_module"
          size={18}
          fallbackCode="MOD"
          fallbackTone="purple"
        />
      }
    />
  );
});

export interface LeftPaletteSidebarProps {
  onOpenTechTree: () => void;
}

type PaletteGroupKey = '01' | '02' | '03' | '04' | '05';
const ALL_GROUP_KEYS: PaletteGroupKey[] = ['01', '02', '03', '04', '05'];

function formatPowerHint(powerKw: number): string {
  if (powerKw === 0) return '0 kW';
  const sign = powerKw > 0 ? '+' : '';
  if (Math.abs(powerKw) >= 1000) {
    return `${sign}${(powerKw / 1000).toFixed(2)} MW`;
  }
  return `${sign}${powerKw} kW`;
}

function computeMaxBuildable(
  cost: BuildingDef['buildCost'],
  warehouse: Partial<Record<ItemId, number>>,
): number {
  const entries = Object.entries(cost).filter(
    ([, amt]) => typeof amt === 'number' && amt > 0,
  ) as Array<[ItemId, number]>;
  if (entries.length === 0) return 999;
  let minCount = Infinity;
  for (const [matId, need] of entries) {
    const owned = Math.floor(warehouse[matId] ?? 0);
    minCount = Math.min(minCount, Math.floor(owned / need));
  }
  return Number.isFinite(minCount) ? Math.max(0, minCount) : 0;
}

const PALETTE_QUOTA_PRESETS: ReadonlyArray<{
  label: string;
  value: number | null;
}> = [
  { label: '不限 (默认)', value: null },
  { label: '禁补 (0)', value: 0 },
  { label: '10', value: 10 },
  { label: '30', value: 30 },
  { label: '50', value: 50 },
  { label: '100', value: 100 },
];

interface PaletteUnitItemProps {
  building: BuildingDef;
  unlocked: boolean;
  requiredTechName?: string;
  readOnly: boolean;
  warehouse: Partial<Record<ItemId, number>>;
  backpackQuotas: Partial<Record<ItemId, number>>;
  unlockedRecipes: Set<RecipeId>;
  onInspect: (buildingId: BuildingId) => void;
}

function PaletteUnitItem({
  building,
  unlocked,
  requiredTechName,
  readOnly,
  warehouse,
  backpackQuotas,
  unlockedRecipes,
  onInspect,
}: PaletteUnitItemProps) {
  const suppressClickRef = useRef(false);

  const getBlockedMessage = () =>
    readOnly
      ? '当前处于只读观摩模式，请点击右上角 [返回我的母星] 后再拖拽建造'
      : !unlocked
        ? requiredTechName
          ? `该建筑尚未解锁，请先研究科技：${requiredTechName}`
          : '该建筑尚未解锁，请先在科技树研究前置科技'
        : undefined;

  const handleMouseDown = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    // Suppress Blink's native drag controller immediately so Edge SuperDrag / Edge Drop cannot intercept
    event.preventDefault();
    suppressClickRef.current = false;
    startPaletteMouseDrag({
      startX: event.clientX,
      startY: event.clientY,
      canDrag: unlocked && !readOnly,
      blockedMessage: getBlockedMessage(),
      payload: {
        kind: 'building',
        buildingId: building.id,
        label: `[${building.code}] ${building.name}`,
      },
      onDragActivated: () => {
        suppressClickRef.current = true;
      },
    });
  };

  const handleTouchStart = (event: ReactTouchEvent<HTMLDivElement>) => {
    if (event.touches.length !== 1) return;
    const t = event.touches[0];
    suppressClickRef.current = false;
    startPaletteTouchDrag({
      startX: t.clientX,
      startY: t.clientY,
      canDrag: unlocked && !readOnly,
      blockedMessage: getBlockedMessage(),
      payload: {
        kind: 'building',
        buildingId: building.id,
        label: `[${building.code}] ${building.name}`,
      },
      onDragActivated: () => {
        suppressClickRef.current = true;
      },
    });
  };

  const buildingItemId = getBuildingItemId(building.id);
  const ownedCount = buildingItemId
    ? Math.floor(warehouse[buildingItemId] ?? 0)
    : 0;
  const craftRecipeId = getBuildingRecipeId(building.id);
  const craftRecipe = craftRecipeId ? RECIPES_BY_ID[craftRecipeId] : undefined;
  const recipeInputs: Array<[ItemId, number]> = craftRecipe
    ? craftRecipe.inputs.map((slot) => [slot.itemId, slot.amount])
    : (Object.entries(building.buildCost).filter(
        ([, amt]) => typeof amt === 'number' && amt > 0,
      ) as Array<[ItemId, number]>);

  const quotaValue =
    buildingItemId && typeof backpackQuotas[buildingItemId] === 'number'
      ? backpackQuotas[buildingItemId]!
      : null;
  const canCraft = Boolean(
    !readOnly &&
      unlocked &&
      craftRecipe &&
      craftRecipe.handCraftable &&
      unlockedRecipes.has(craftRecipe.id),
  );
  const plan1 =
    canCraft && craftRecipe
      ? planRecursiveHandCraft(craftRecipe.id, 1, warehouse, unlockedRecipes)
      : null;
  const plan5 =
    canCraft && craftRecipe
      ? planRecursiveHandCraft(craftRecipe.id, 5, warehouse, unlockedRecipes)
      : null;

  const contextMenuItems: AppMenuEntry[] = [
    {
      type: 'label',
      id: `pal-lbl-${building.id}`,
      label: `[${building.code}] ${building.name} · 库存 ${ownedCount}`,
    },
    {
      id: `pal-detail-${building.id}`,
      label: '查看设施详情',
      icon: <Eye className="h-3.5 w-3.5 text-sky" />,
      shortcut: '左键',
      onSelect: () => onInspect(building.id),
    },
  ];

  if (canCraft && craftRecipe) {
    contextMenuItems.push({ type: 'separator', id: `pal-sep-craft-${building.id}` });
    contextMenuItems.push({
      id: `pal-craft-1-${building.id}`,
      label: '手搓制造 ×1',
      icon: <Hammer className="h-3.5 w-3.5 text-teal" />,
      shortcut: plan1?.ok
        ? plan1.expandedSubRecipes
          ? '含前置'
          : '直接可造'
        : '缺料',
      disabled: !plan1?.ok,
      onSelect: () => enqueueManualCraft(craftRecipe.id, 1),
    });
    contextMenuItems.push({
      id: `pal-craft-5-${building.id}`,
      label: '手搓制造 ×5',
      icon: <Hammer className="h-3.5 w-3.5 text-teal" />,
      shortcut: plan5?.ok
        ? plan5.expandedSubRecipes
          ? '含前置'
          : '直接可造'
        : '缺料',
      disabled: !plan5?.ok,
      onSelect: () => enqueueManualCraft(craftRecipe.id, 5),
    });
  }

  if (!readOnly && buildingItemId) {
    const quotaLabel =
      quotaValue === 0
        ? '禁补'
        : quotaValue !== null
          ? `限 ${quotaValue}`
          : '不限';
    contextMenuItems.push({ type: 'separator', id: `pal-sep-q-${building.id}` });
    contextMenuItems.push({
      type: 'sub',
      id: `pal-quota-${building.id}`,
      label: '小飞机补货配额',
      icon: <SlidersHorizontal className="h-3.5 w-3.5 text-sky" />,
      shortcut: quotaLabel,
      items: PALETTE_QUOTA_PRESETS.map((preset) => ({
        id: `pal-q-${building.id}-${String(preset.value)}`,
        label: preset.label,
        icon:
          quotaValue === preset.value ? (
            <Check className="h-3 w-3 text-teal" />
          ) : undefined,
        onSelect: () => setBackpackItemQuota(buildingItemId, preset.value),
      })),
    });
  }

  const tooltipContent = (
    <div className="min-w-[245px] max-w-[295px] space-y-2 py-0.5">
      <div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[13px] font-bold text-fg-primary">
            [{building.code}] {building.name}
          </span>
          {unlocked ? (
            <span
              className={cn(
                'text-[12px] font-bold tabular-nums',
                ownedCount > 0 ? 'text-teal' : 'text-amber',
              )}
            >
              成品 {ownedCount}
            </span>
          ) : null}
        </div>
        <div className="mt-0.5 text-[12px] leading-snug text-fg-secondary">
          {building.description}
        </div>
      </div>

      <div className="flex items-center justify-between border-t border-subtle pt-1.5 text-[12px] tabular-nums">
        <span className="text-fg-muted">
          电力{building.powerKw < 0 ? '（停工 5% 待机）' : ''}
        </span>
        <span
          className={cn(
            'font-semibold',
            building.powerKw > 0
              ? 'text-teal'
              : building.powerKw < 0
                ? 'text-amber'
                : 'text-fg-secondary',
          )}
        >
          {formatPowerHint(building.powerKw)}
        </span>
      </div>
      {building.stackKind !== 'none' ? (
        <div className="flex items-center justify-between text-[11px] text-fg-muted">
          <span>阵列扩建</span>
          <span className="font-semibold text-sky">
            {building.stackKind === 'vertical'
              ? '支持垂直堆叠'
              : building.stackKind === 'generator'
                ? '支持发电/发射并联'
                : '支持加工阵列并联'}
          </span>
        </div>
      ) : null}
      {quotaValue !== null ? (
        <div className="flex items-center justify-between text-[11px] text-fg-muted tabular-nums">
          <span>小飞机补货配额</span>
          <span className="font-semibold text-sky">
            {quotaValue === 0 ? '禁补 (0)' : `补至 ${quotaValue} 台`}
          </span>
        </div>
      ) : null}

      <div className="space-y-1.5 border-t border-subtle pt-1.5">
        <div className="flex items-center justify-between text-[12px] font-semibold text-fg-secondary">
          <span>制造配方（制造台 / 手搓）</span>
          {craftRecipe ? (
            <span className="text-[10.5px] font-normal text-fg-muted tabular-nums">
              {craftRecipe.durationSec}s
            </span>
          ) : null}
        </div>
        {recipeInputs.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {recipeInputs.map(([matId, amt]) => {
              const item = ITEMS_BY_ID[matId];
              const owned = Math.floor(warehouse[matId] ?? 0);
              const enough = owned >= amt;
              return (
                <span
                  key={matId}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-[3px] border px-2 py-1 text-[12.5px] leading-none tabular-nums',
                    enough
                      ? 'border-subtle bg-cell text-fg-primary'
                      : 'border-amber/60 bg-amber-soft text-amber',
                  )}
                >
                  <GameIcon
                    kind="item"
                    id={matId}
                    size={18}
                    alt={item.name}
                    fallbackCode={item.shortCode}
                    fallbackTone={item.tone}
                  />
                  <span className="font-medium">{item.name}</span>
                  <span
                    className={cn(
                      'font-bold',
                      enough ? 'text-teal' : 'text-amber',
                    )}
                  >
                    ×{amt}
                  </span>
                </span>
              );
            })}
          </div>
        ) : (
          <div className="text-[12.5px] text-fg-muted">免消耗工程建材</div>
        )}
      </div>

      {!unlocked && requiredTechName ? (
        <div className="border-t border-subtle pt-1 text-[11.5px] font-semibold text-amber">
          需要解锁科技：{requiredTechName}
        </div>
      ) : (
        <div className="border-t border-subtle pt-1 text-[11px] text-fg-muted">
          拖拽建造 · 左键详情 · 右键快速手搓 / 设小飞机配额
        </div>
      )}
    </div>
  );

  return (
    <AppContextMenu items={contextMenuItems}>
      <AppTooltip content={tooltipContent} side="right" className="max-w-none px-3 py-2">
        <div
          role="button"
          tabIndex={0}
          draggable={false}
          onDragStart={(e: DragEvent<HTMLDivElement>) => e.preventDefault()}
          onMouseDown={handleMouseDown}
          onTouchStart={handleTouchStart}
          onClick={() => {
            if (suppressClickRef.current) {
              suppressClickRef.current = false;
              return;
            }
            onInspect(building.id);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onInspect(building.id);
            }
          }}
          className={cn(
            'flex w-full items-center justify-between gap-1.5 rounded-[3px] border border-l-2 bg-header px-2 py-1.5 text-left text-[12.5px] transition-all duration-100 outline-none focus-visible:border-teal',
            unlocked && !readOnly
              ? 'border-subtle border-l-strong text-fg-primary hover:translate-x-[2px] hover:border-teal hover:border-l-teal hover:bg-cell cursor-grab active:cursor-grabbing'
              : 'border-subtle border-l-subtle text-fg-muted opacity-60 cursor-pointer hover:border-strong hover:opacity-85',
          )}
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <GameIcon
              kind="building"
              id={building.id}
              size={22}
              alt={building.name}
              fallbackCode={building.code}
              fallbackTone={unlocked ? building.accent : 'muted'}
            />
            <span className="truncate font-medium">{building.name}</span>
          </span>
          {unlocked ? (
            <span
              title={`建筑栏成品库存 ${ownedCount} 台（右键快捷手搓或配置小飞机补货配额）`}
              className={cn(
                'shrink-0 rounded-[2px] border px-1.5 py-[1px] text-[11px] font-bold tabular-nums',
                ownedCount > 0
                  ? 'border-teal/35 bg-teal-soft text-teal'
                  : 'border-amber/40 bg-amber-soft text-amber',
              )}
            >
              {ownedCount}
            </span>
          ) : (
            <Lock className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
          )}
        </div>
      </AppTooltip>
    </AppContextMenu>
  );
}

export function LeftPaletteSidebar({ onOpenTechTree }: LeftPaletteSidebarProps) {
  const [query, setQuery] = useState('');
  // All groups collapsed by default; expand on demand (or auto-expand when searching)
  const [expandedGroups, setExpandedGroups] = useState<
    Partial<Record<PaletteGroupKey, boolean>>
  >({});
  const [detailBuildingId, setDetailBuildingId] = useState<BuildingId | null>(null);
  const [warehouseOpen, setWarehouseOpen] = useState(false);
  const [craftQueueOpen, setCraftQueueOpen] = useState(false);

  const unlockedTechIds = useRuntimeStore((s) => s.global.unlockedTechIds);
  const materials = useRuntimeStore((s) => s.global.materials);
  const warehouse = useRuntimeStore((s) => s.global.warehouse);
  const backpackQuotas = useRuntimeStore((s) => s.global.backpackQuotas);
  const backpackUsedSlots = useRuntimeStore((s) => s.global.backpackUsedSlots);
  const backpackSlotLimit = useRuntimeStore((s) => s.global.backpackSlotLimit);
  const buildingBagUsedSlots = useRuntimeStore(
    (s) => s.global.buildingBagUsedSlots,
  );
  const buildingBagSlotLimit = useRuntimeStore(
    (s) => s.global.buildingBagSlotLimit,
  );
  const isVisitor = useAuthStore((s) => s.visitorMode.active);
  const unlockedRecipes = useMemo(
    () => getUnlockedRecipes(unlockedTechIds),
    [unlockedTechIds],
  );
  const savedBlueprints = useGraphStore((s) => s.savedBlueprints);
  const deleteSavedBlueprint = useGraphStore((s) => s.deleteSavedBlueprint);

  const unlockedSet = useMemo(
    () => getUnlockedBuildings(unlockedTechIds),
    [unlockedTechIds],
  );

  const placeableBuildings = useMemo(
    () => BUILDINGS_LIST.filter((b) => b.placeable),
    [],
  );

  const trimmedQuery = query.trim().toLowerCase();
  const isSearching = trimmedQuery.length > 0;

  const grouped = useMemo(() => {
    const filtered = isSearching
      ? placeableBuildings.filter((b) => {
          if (
            b.name.toLowerCase().includes(trimmedQuery) ||
            b.code.toLowerCase().includes(trimmedQuery) ||
            b.id.toLowerCase().includes(trimmedQuery) ||
            b.description.toLowerCase().includes(trimmedQuery)
          ) {
            return true;
          }
          // Match buildCost material names/codes
          for (const matId of Object.keys(b.buildCost) as ItemId[]) {
            const item = ITEMS_BY_ID[matId];
            if (
              item &&
              (item.name.toLowerCase().includes(trimmedQuery) ||
                item.shortCode.toLowerCase().includes(trimmedQuery))
            ) {
              return true;
            }
          }
          // Match producible recipes & output item names
          const recipes = getRecipesForBuilding(b.id);
          return recipes.some(
            (r) =>
              r.name.toLowerCase().includes(trimmedQuery) ||
              r.outputs.some((o) => {
                const outItem = ITEMS_BY_ID[o.itemId];
                return (
                  outItem?.name.toLowerCase().includes(trimmedQuery) ||
                  outItem?.shortCode.toLowerCase().includes(trimmedQuery)
                );
              }),
          );
        })
      : placeableBuildings;

    return (['01', '02', '03', '04'] as const).map((groupKey) => ({
      key: groupKey,
      title: PALETTE_GROUP_LABELS[groupKey],
      items: filtered.filter((b) => b.group === groupKey),
    }));
  }, [isSearching, placeableBuildings, trimmedQuery]);

  const filteredBlueprints = useMemo(() => {
    if (!isSearching) return savedBlueprints;
    return savedBlueprints.filter(
      (bp) =>
        bp.name.toLowerCase().includes(trimmedQuery) ||
        bp.code.toLowerCase().includes(trimmedQuery),
    );
  }, [isSearching, savedBlueprints, trimmedQuery]);

  const lowMaterialCount = useMemo(
    () =>
      BUILDING_MATERIAL_IDS.filter(
        (matId) =>
          (STARTER_MATERIALS[matId] ?? 0) > 0 && (materials[matId] ?? 0) <= 5,
      ).length,
    [materials],
  );

  const anyExpanded = ALL_GROUP_KEYS.some((k) => Boolean(expandedGroups[k]));

  const toggleGroup = (key: PaletteGroupKey) => {
    setExpandedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleAllGroups = () => {
    if (anyExpanded) {
      setExpandedGroups({});
    } else {
      setExpandedGroups({
        '01': true,
        '02': true,
        '03': true,
        '04': true,
        '05': true,
      });
    }
  };

  const startBlueprintMouseDrag = (
    event: ReactMouseEvent<HTMLDivElement>,
    bp: BlueprintModuleSpec,
  ) => {
    if (event.button !== 0) return;
    event.preventDefault();
    startPaletteMouseDrag({
      startX: event.clientX,
      startY: event.clientY,
      canDrag: !isVisitor,
      blockedMessage: isVisitor
        ? '当前处于只读观摩模式，请点击右上角 [返回我的母星] 后再部署子模块'
        : undefined,
      payload: {
        kind: 'blueprint',
        templateId: bp.templateId,
        label: `[${bp.code}] ${bp.name}`,
      },
      onDragActivated: () => undefined,
    });
  };

  const startBlueprintTouchDrag = (
    event: ReactTouchEvent<HTMLDivElement>,
    bp: BlueprintModuleSpec,
  ) => {
    if (event.touches.length !== 1) return;
    const t = event.touches[0];
    startPaletteTouchDrag({
      startX: t.clientX,
      startY: t.clientY,
      canDrag: !isVisitor,
      blockedMessage: isVisitor
        ? '当前处于只读观摩模式，请点击右上角 [返回我的母星] 后再部署子模块'
        : undefined,
      payload: {
        kind: 'blueprint',
        templateId: bp.templateId,
        label: `[${bp.code}] ${bp.name}`,
      },
      onDragActivated: () => undefined,
    });
  };

  return (
    <>
      <aside
        data-tour="left-palette"
        className="flex h-full w-[244px] shrink-0 flex-col border-r border-subtle bg-panel"
      >
        <div className="space-y-1.5 border-b border-subtle p-2.5">
          <SearchFilterInput
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onClear={() => setQuery('')}
            placeholder="搜索建筑或子模块..."
          />
          <div className="flex items-center justify-between text-[11px] text-fg-muted">
            <span>拖拽建造 · 点击看详情</span>
            <button
              type="button"
              onClick={toggleAllGroups}
              className="cursor-pointer rounded-[2px] px-1 py-0.5 text-[11px] font-semibold text-fg-secondary transition-colors hover:bg-hover hover:text-teal"
            >
              {anyExpanded ? '[全部折叠]' : '[全部展开]'}
            </button>
          </div>
          {isVisitor ? (
            <div className="flex items-center justify-between rounded-[2px] border border-amber/40 bg-amber-soft px-2 py-1 text-[11px] font-semibold text-amber">
              <span>只读观摩模式</span>
              <StateTag tone="orange">LOCKED</StateTag>
            </div>
          ) : null}
        </div>

        <div className="flex-1 space-y-2 overflow-y-auto p-2.5">
          {grouped.map((section) => {
            if (section.items.length === 0) return null;
            const isOpen = isSearching || Boolean(expandedGroups[section.key]);
            return (
              <div key={section.key} className="space-y-1">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => toggleGroup(section.key)}
                  className={cn(
                    'flex w-full cursor-pointer items-center justify-between gap-1.5 rounded-[3px] border px-2 py-1.5 text-left text-[12px] font-semibold tracking-wider transition-colors',
                    isOpen
                      ? 'border-strong bg-cell text-fg-primary'
                      : 'border-subtle bg-header text-fg-secondary hover:border-teal hover:bg-hover hover:text-fg-primary',
                  )}
                >
                  <span className="flex min-w-0 items-center gap-1">
                    {isOpen ? (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-teal" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                    )}
                    <span className="truncate">{section.title}</span>
                  </span>
                  <span className="shrink-0 rounded-[2px] border border-subtle bg-base px-1.5 py-[1px] text-[10.5px] tabular-nums text-fg-muted">
                    {String(section.items.length).padStart(2, '0')}
                  </span>
                </button>

                {isOpen ? (
                  <div className="space-y-1 pl-1">
                    {section.items.map((b) => {
                      const unlocked = unlockedSet.has(b.id);
                      const reqTech = !unlocked
                        ? getRequiredTechForBuilding(b.id)
                        : undefined;
                      return (
                        <PaletteUnitItem
                          key={b.id}
                          building={b}
                          unlocked={unlocked}
                          requiredTechName={reqTech?.name}
                          readOnly={isVisitor}
                          warehouse={warehouse}
                          backpackQuotas={backpackQuotas}
                          unlockedRecipes={unlockedRecipes}
                          onInspect={setDetailBuildingId}
                        />
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })}

          {/* 05 // 封装子模块 */}
          {(() => {
            if (isSearching && filteredBlueprints.length === 0) return null;
            const isOpen = isSearching || Boolean(expandedGroups['05']);
            return (
              <div className="space-y-1">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => toggleGroup('05')}
                  className={cn(
                    'flex w-full cursor-pointer items-center justify-between gap-1.5 rounded-[3px] border px-2 py-1.5 text-left text-[12px] font-semibold tracking-wider transition-colors',
                    isOpen
                      ? 'border-strong bg-cell text-fg-primary'
                      : 'border-subtle bg-header text-fg-secondary hover:border-quantum hover:bg-hover hover:text-fg-primary',
                  )}
                >
                  <span className="flex min-w-0 items-center gap-1">
                    {isOpen ? (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-quantum" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                    )}
                    <span className="truncate">{PALETTE_GROUP_LABELS['05']}</span>
                  </span>
                  <span className="shrink-0 rounded-[2px] border border-subtle bg-base px-1.5 py-[1px] text-[10.5px] tabular-nums text-fg-muted">
                    {String(filteredBlueprints.length).padStart(2, '0')}
                  </span>
                </button>

                {isOpen ? (
                  <div className="pl-1">
                    {filteredBlueprints.length > 0 ? (
                      <div className="space-y-1">
                        {filteredBlueprints.map((bp) => {
                          const bpBuildable = computeMaxBuildable(
                            bp.buildCost,
                            warehouse,
                          );
                          return (
                            <div
                              key={bp.templateId}
                              className="group flex items-center gap-1"
                            >
                              <div
                                role="button"
                                tabIndex={0}
                                draggable={false}
                                onDragStart={(e: DragEvent<HTMLDivElement>) =>
                                  e.preventDefault()
                                }
                                onMouseDown={(e) => startBlueprintMouseDrag(e, bp)}
                                onTouchStart={(e) => startBlueprintTouchDrag(e, bp)}
                                title={`按住拖拽至画布复用封装子模块（当前可造 ${bpBuildable} 套）`}
                                className={cn(
                                  'flex min-w-0 flex-1 items-center justify-between gap-1.5 rounded-[3px] border border-subtle border-l-2 border-l-quantum bg-header px-2 py-1.5 text-left text-[12px] text-fg-primary transition-all duration-100 outline-none focus-visible:border-quantum',
                                  !isVisitor
                                    ? 'hover:border-quantum hover:bg-cell cursor-grab active:cursor-grabbing'
                                    : 'opacity-55 cursor-not-allowed',
                                )}
                              >
                                <span className="flex min-w-0 items-center gap-1.5">
                                  <GameIcon
                                    kind="building"
                                    id="blueprint_module"
                                    size={20}
                                    fallbackCode={bp.code}
                                    fallbackTone="purple"
                                  />
                                  <span className="truncate">{bp.name}</span>
                                </span>
                                <span
                                  className={cn(
                                    'shrink-0 rounded-[2px] border px-1.5 py-[1px] text-[10.5px] font-bold tabular-nums',
                                    bpBuildable > 0
                                      ? 'border-quantum/40 bg-quantum-soft text-quantum'
                                      : 'border-amber/40 bg-amber-soft text-amber',
                                  )}
                                >
                                  {bpBuildable}
                                </span>
                              </div>
                              {!isVisitor ? (
                                <button
                                  type="button"
                                  aria-label={`删除蓝图模板 ${bp.name}`}
                                  onClick={() => deleteSavedBlueprint(bp.templateId)}
                                  className="cursor-pointer rounded-[2px] p-1 text-fg-muted opacity-50 hover:bg-danger-soft hover:text-danger hover:opacity-100"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="rounded-[3px] border border-subtle bg-header px-2.5 py-2 text-[11.5px] leading-relaxed text-fg-muted">
                        按 Shift 框选 ≥2 个节点并点击左下角 [封装子模块] 即可归档复用。
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
            );
          })()}
        </div>

        {/* Bottom-left Backpack Button */}
        <div className="border-t border-subtle bg-header p-2.5">
          <AppButton
            size="md"
            variant={
              backpackUsedSlots >= backpackSlotLimit ||
              buildingBagUsedSlots >= buildingBagSlotLimit
                ? 'danger'
                : lowMaterialCount > 0
                  ? 'default'
                  : 'primary'
            }
            onClick={() => setWarehouseOpen(true)}
            className={cn(
              'w-full justify-between px-2',
              backpackUsedSlots < backpackSlotLimit &&
                buildingBagUsedSlots < buildingBagSlotLimit &&
                lowMaterialCount > 0 &&
                'border-amber/70 text-amber hover:border-amber',
            )}
          >
            <span className="inline-flex items-center gap-1.5">
              <Backpack className="h-4 w-4 shrink-0" />
              <span className="font-bold">背包</span>
            </span>
            <span className="flex items-center gap-1">
              <StateTag
                tone={
                  backpackUsedSlots >= backpackSlotLimit
                    ? 'red'
                    : backpackUsedSlots >= backpackSlotLimit - 2
                      ? 'orange'
                      : 'teal'
                }
              >
                料 {backpackUsedSlots}/{backpackSlotLimit}
              </StateTag>
              <StateTag
                tone={
                  buildingBagUsedSlots >= buildingBagSlotLimit
                    ? 'red'
                    : buildingBagUsedSlots >= buildingBagSlotLimit - 2
                      ? 'orange'
                      : 'blue'
                }
              >
                建 {buildingBagUsedSlots}/{buildingBagSlotLimit}
              </StateTag>
            </span>
          </AppButton>
        </div>
      </aside>

      <BuildingDetailDialog
        buildingId={detailBuildingId}
        onClose={() => setDetailBuildingId(null)}
        onSelectBuilding={setDetailBuildingId}
        onOpenTechTree={onOpenTechTree}
      />

      <WarehouseDialog
        open={warehouseOpen}
        onOpenChange={setWarehouseOpen}
        onOpenCraftQueue={() => setCraftQueueOpen(true)}
      />

      <CraftQueueDialog
        open={craftQueueOpen}
        onOpenChange={setCraftQueueOpen}
      />

      <PaletteDragGhostHost />
    </>
  );
}
