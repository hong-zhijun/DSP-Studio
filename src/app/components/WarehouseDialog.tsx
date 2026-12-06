import {
  Backpack,
  Box,
  Check,
  Eye,
  Hammer,
  Pickaxe,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  AppButton,
  AppContextMenu,
  AppDialog,
  AppTooltip,
  GameIcon,
  SearchFilterInput,
  StateTag,
  toast,
  useConfirm,
  type AppMenuEntry,
} from '@/components/ui';
import {
  BACKPACK_SLOT_LIMIT,
  ITEMS_BY_ID,
  ITEMS_LIST,
  SOLID_ORE_IDS,
  STARTER_MATERIALS,
  calcItemSlots,
  calcSlotHeadroom,
  isConstructionMaterial,
  isMinableSolidVein,
  type BuildingMaterialId,
  type ItemDef,
  type ItemId,
} from '@/data/items';
import {
  RECIPES_BY_ID,
  RECIPES_LIST,
  getHandCraftRecipeForItem,
  planRecursiveHandCraft,
} from '@/data/recipes';
import { getUnlockedRecipes } from '@/data/techTree';
import { cn } from '@/lib/cn';
import {
  applyMaterialDelta,
  discardBackpackItem,
  enqueueManualCraft,
  handMineResource,
  setBackpackItemQuota,
} from '@/services/factoryActions';
import { useAuthStore, useGraphStore, useRuntimeStore } from '@/stores';
import { ItemDetailDialog } from './ItemDetailDialog';

const BACKPACK_QUOTA_PRESETS: ReadonlyArray<{
  label: string;
  value: number | null;
}> = [
  { label: '不限 (默认)', value: null },
  { label: '禁补 (0)', value: 0 },
  { label: '100', value: 100 },
  { label: '200', value: 200 },
  { label: '400', value: 400 },
  { label: '800', value: 800 },
];

export interface WarehouseDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenCraftQueue: () => void;
}

type FilterKey =
  | 'in_backpack'
  | 'all'
  | 'building_material'
  | 'craftable'
  | 'raw'
  | 'refined'
  | 'industrial'
  | 'endgame';

const FILTER_OPTIONS: Array<{ key: FilterKey; label: string }> = [
  { key: 'in_backpack', label: '背包现有' },
  { key: 'all', label: '全部物料' },
  { key: 'building_material', label: '工程建材' },
  { key: 'craftable', label: '可手搓' },
  { key: 'raw', label: '矿产流体' },
  { key: 'refined', label: '冶炼精炼' },
  { key: 'industrial', label: '组件化工' },
  { key: 'endgame', label: '科研终局' },
];

function formatCompactCount(qty: number): string {
  if (qty >= 1_000_000) return `${(qty / 1_000_000).toFixed(1)}M`;
  if (qty >= 10_000) return `${(qty / 1_000).toFixed(1)}k`;
  return String(qty);
}

function matchesFilter(
  item: ItemDef,
  filter: FilterKey,
  backpackQty: number,
): boolean {
  switch (filter) {
    case 'in_backpack':
      return backpackQty > 0;
    case 'all':
      return true;
    case 'building_material':
      return isConstructionMaterial(item.id);
    case 'craftable':
      return Boolean(getHandCraftRecipeForItem(item.id));
    case 'raw':
      return item.category === 'raw';
    case 'refined':
      return item.category === 'smelt' || item.category === 'fluid';
    case 'industrial':
      return item.category === 'component' || item.category === 'chemical';
    case 'endgame':
      return item.category === 'endgame';
  }
}

export function WarehouseDialog({
  open,
  onOpenChange,
  onOpenCraftQueue,
}: WarehouseDialogProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterKey>('in_backpack');
  const [selectedItemId, setSelectedItemId] = useState<ItemId | null>(null);

  const confirm = useConfirm();
  const warehouse = useRuntimeStore((s) => s.global.warehouse);
  const backpackQuotas = useRuntimeStore((s) => s.global.backpackQuotas);
  const backpackUsedSlots = useRuntimeStore((s) => s.global.backpackUsedSlots);
  const backpackSlotLimit = useRuntimeStore((s) => s.global.backpackSlotLimit);
  const craftQueue = useRuntimeStore((s) => s.global.craftQueue);
  const unlockedTechIds = useRuntimeStore((s) => s.global.unlockedTechIds);
  const nodesById = useRuntimeStore((s) => s.nodesById);
  const graphs = useGraphStore((s) => s.graphs);
  const isVisitor = useAuthStore((s) => s.visitorMode.active);

  const unlockedRecipes = useMemo(
    () => getUnlockedRecipes(unlockedTechIds),
    [unlockedTechIds],
  );

  const unlockedSolidVeins = useMemo(() => {
    const set = new Set<ItemId>();
    for (const graph of Object.values(graphs)) {
      for (const n of graph.nodes) {
        if (
          n.data.buildingId === 'ore_vein' &&
          n.data.veinResource &&
          isMinableSolidVein(n.data.veinResource)
        ) {
          set.add(n.data.veinResource);
        }
      }
    }
    return set;
  }, [graphs]);

  const { storageByItem, storageUsedSlotsTotal, storageLimitSlotsTotal } =
    useMemo(() => {
      const map = {} as Record<ItemId, number>;
      for (const item of ITEMS_LIST) {
        map[item.id] = 0;
      }
      let usedTotal = 0;
      let capTotal = 0;
      for (const metrics of Object.values(nodesById)) {
        if (typeof metrics.storageSlotLimit === 'number') {
          usedTotal += metrics.storageUsedSlots ?? 0;
          capTotal += metrics.storageSlotLimit;
        }
        if (metrics.storageSummary) {
          for (const entry of metrics.storageSummary) {
            map[entry.itemId] = (map[entry.itemId] ?? 0) + entry.amount;
          }
        }
      }
      for (const item of ITEMS_LIST) {
        map[item.id] = Math.floor(map[item.id]);
      }
      return {
        storageByItem: map,
        storageUsedSlotsTotal: usedTotal,
        storageLimitSlotsTotal: capTotal,
      };
    }, [nodesById]);

  const ownedKindCount = useMemo(
    () => ITEMS_LIST.filter((item) => Math.floor(warehouse[item.id] ?? 0) > 0).length,
    [warehouse],
  );

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    // Searching automatically scans all items so players can find 0-stock recipes quickly
    const effectiveFilter: FilterKey =
      q && filter === 'in_backpack' ? 'all' : filter;

    return ITEMS_LIST.filter((item) => {
      const qty = Math.floor(warehouse[item.id] ?? 0);
      if (!matchesFilter(item, effectiveFilter, qty)) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.shortCode.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q)
      );
    });
  }, [filter, query, warehouse]);

  const queuedCraftCount = useMemo(
    () =>
      craftQueue.reduce(
        (sum, job) => sum + Math.max(0, job.totalCount - job.completedCount),
        0,
      ),
    [craftQueue],
  );

  const backpackPct = Math.min(
    100,
    Math.round((backpackUsedSlots / Math.max(1, backpackSlotLimit)) * 100),
  );

  const handleHandMineItem = (item: ItemDef) => {
    if (isVisitor || !unlockedSolidVeins.has(item.id)) return;
    if (SOLID_ORE_IDS.includes(item.id)) {
      handMineResource(item.id, 5);
      return;
    }
    const slotLimit = backpackSlotLimit || BACKPACK_SLOT_LIMIT;
    const headroom = Math.floor(calcSlotHeadroom(warehouse, item.id, slotLimit));
    const gain = Math.min(5, headroom);
    if (gain <= 0) {
      toast.warning('背包格位已满', {
        description: `背包上限 ${slotLimit} 格，请先将多余材料存入储物仓或销毁库存。`,
      });
      return;
    }
    applyMaterialDelta({ [item.id]: gain });
    toast.success(`已手动采集天然 ${item.name} +${gain}`);
  };

  const handleConfirmDiscardAll = (item: ItemDef, qty: number) => {
    if (isVisitor || qty <= 0) return;
    void confirm({
      title: 'DISCARD ITEM',
      subtitle: '永久销毁背包物品',
      tone: 'danger',
      confirmText: `确认销毁全部 (${qty.toLocaleString()})`,
      message: (
        <span>
          确定要永久销毁背包中全部{' '}
          <strong className="text-fg-primary">{item.name}</strong>（共{' '}
          <strong className="text-danger tabular-nums">
            {qty.toLocaleString()}
          </strong>{' '}
          个）吗？销毁后无法找回，但会立即腾出对应背包格位。
        </span>
      ),
    }).then((ok) => {
      if (ok) {
        discardBackpackItem(item.id, qty);
      }
    });
  };

  return (
    <>
      <AppDialog
        open={open}
        onOpenChange={onOpenChange}
        title="BACKPACK"
        subtitle="伊卡洛斯背包"
        description="一个物品占一格，点击查看详情，右键菜单可手搓、设置配送配额、手采或销毁。"
        size="xl"
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[12px] text-fg-secondary tabular-nums">
              <Backpack className="h-3.5 w-3.5 text-teal" />
              <span>
                占格{' '}
                <strong
                  className={
                    backpackUsedSlots >= backpackSlotLimit
                      ? 'text-danger'
                      : 'text-teal'
                  }
                >
                  {backpackUsedSlots}/{backpackSlotLimit}
                </strong>{' '}
                · 现有{' '}
                <strong className="text-fg-primary">{ownedKindCount}</strong> 种
              </span>
              <span className="hidden text-fg-muted sm:inline">
                · 左键详情 · 右键操作
              </span>
            </div>
            <div className="flex items-center gap-2">
              {queuedCraftCount > 0 ? (
                <AppButton
                  size="sm"
                  variant="primary"
                  onClick={onOpenCraftQueue}
                >
                  <Hammer className="h-3.5 w-3.5 animate-pulse" />
                  <span>合成队列 ({queuedCraftCount})</span>
                </AppButton>
              ) : null}
              <AppButton size="sm" onClick={() => onOpenChange(false)}>
                关闭
              </AppButton>
            </div>
          </div>
        }
      >
        <div className="space-y-3">
          {/* Compact Capacity Strip */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="space-y-1 rounded-[4px] border border-subtle bg-header px-2.5 py-2">
              <div className="flex items-center justify-between text-[11.5px] tabular-nums">
                <span className="inline-flex items-center gap-1.5 font-bold text-fg-primary">
                  <Backpack className="h-3.5 w-3.5 text-teal" />
                  <span>背包容量</span>
                </span>
                <span
                  className={cn(
                    'font-bold',
                    backpackUsedSlots >= backpackSlotLimit
                      ? 'text-danger'
                      : backpackUsedSlots >= backpackSlotLimit - 2
                        ? 'text-amber'
                        : 'text-teal',
                  )}
                >
                  {backpackUsedSlots} / {backpackSlotLimit} 格 ({backpackPct}%)
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-[2px] border border-subtle bg-base">
                <div
                  className={cn(
                    'h-full transition-all duration-150',
                    backpackUsedSlots >= backpackSlotLimit
                      ? 'bg-danger'
                      : backpackUsedSlots >= backpackSlotLimit - 2
                        ? 'bg-amber'
                        : 'bg-teal',
                  )}
                  style={{ width: `${backpackPct}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[10px] text-fg-muted">
                <span>同物品合并显示，按堆叠占用总格位</span>
                {backpackSlotLimit < 64 ? (
                  <span className="tabular-nums text-sky">
                    科技扩容 →{' '}
                    {backpackSlotLimit < 32
                      ? '32/48/64'
                      : backpackSlotLimit < 48
                        ? '48/64'
                        : '64'}
                    格
                  </span>
                ) : (
                  <span className="text-teal">已达上限 64 格</span>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 rounded-[4px] border border-subtle bg-header px-2.5 py-2">
              <div className="space-y-0.5">
                <div className="inline-flex items-center gap-1.5 text-[11.5px] font-bold text-fg-primary">
                  <Box className="h-3.5 w-3.5 text-sky" />
                  <span>画布仓储 & 配送</span>
                </div>
                <div className="text-[10.5px] text-fg-muted">
                  储物仓装填配送运输机并开启配送后，将按配额自动补给
                </div>
              </div>
              <div className="shrink-0 text-right tabular-nums">
                <div className="text-[13.5px] font-extrabold text-sky">
                  {storageUsedSlotsTotal} / {storageLimitSlotsTotal} 格
                </div>
                <div className="text-[10px] text-fg-muted">
                  右键储物仓可手动存取
                </div>
              </div>
            </div>
          </div>

          {/* Search & Filter Row */}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="w-full sm:w-[220px]">
              <SearchFilterInput
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onClear={() => setQuery('')}
                placeholder="搜索名称或代号..."
              />
            </div>

            <div className="flex flex-wrap items-center gap-1">
              {FILTER_OPTIONS.map((opt) => (
                <AppButton
                  key={opt.key}
                  size="xs"
                  active={filter === opt.key}
                  onClick={() => setFilter(opt.key)}
                >
                  <span>{opt.label}</span>
                  {opt.key === 'in_backpack' ? (
                    <span className="ml-0.5 text-[10px] opacity-80 tabular-nums">
                      ({ownedKindCount})
                    </span>
                  ) : null}
                </AppButton>
              ))}
            </div>
          </div>

          {/* Icon-Only Inventory Grid (1 Item = 1 Tile) */}
          {filteredItems.length > 0 ? (
            <div className="grid grid-cols-5 gap-2 sm:grid-cols-7 md:grid-cols-8 lg:grid-cols-10">
              {filteredItems.map((item) => {
                const backpackQty = Math.floor(warehouse[item.id] ?? 0);
                const usedSlots = calcItemSlots(item.id, backpackQty);
                const inStorage = storageByItem[item.id] ?? 0;
                const quotaValue =
                  typeof backpackQuotas?.[item.id] === 'number'
                    ? backpackQuotas[item.id]!
                    : null;
                const isMatRelevantNow =
                  Boolean(item.isBuildingMaterial) &&
                  ((STARTER_MATERIALS[item.id as BuildingMaterialId] ?? 0) > 0 ||
                    RECIPES_LIST.some(
                      (r) =>
                        unlockedRecipes.has(r.id) &&
                        r.outputs.some((o) => o.itemId === item.id),
                    ));
                const isLowMat = isMatRelevantNow && backpackQty <= 5;
                const handRecipe = getHandCraftRecipeForItem(item.id);
                const canHandCraftNow =
                  Boolean(handRecipe) && unlockedRecipes.has(handRecipe!.id);
                const plan1 =
                  canHandCraftNow && handRecipe
                    ? planRecursiveHandCraft(
                        handRecipe.id,
                        1,
                        warehouse,
                        unlockedRecipes,
                      )
                    : null;
                const plan5 =
                  canHandCraftNow && handRecipe
                    ? planRecursiveHandCraft(
                        handRecipe.id,
                        5,
                        warehouse,
                        unlockedRecipes,
                      )
                    : null;
                const plan10 =
                  canHandCraftNow && handRecipe
                    ? planRecursiveHandCraft(
                        handRecipe.id,
                        10,
                        warehouse,
                        unlockedRecipes,
                      )
                    : null;
                const planByCount = { 1: plan1, 5: plan5, 10: plan10 } as const;
                const prereqPreview =
                  plan1?.ok && plan1.expandedSubRecipes
                    ? plan1.steps
                        .slice(0, -1)
                        .map((s) => {
                          const r = RECIPES_BY_ID[s.recipeId];
                          const outId = r?.outputs[0]?.itemId;
                          const name = outId
                            ? (ITEMS_BY_ID[outId]?.name ?? r.name)
                            : s.recipeId;
                          const outQty = (r?.outputs[0]?.amount ?? 1) * s.count;
                          return `${name}×${outQty}`;
                        })
                        .join(' → ')
                    : '';
                const missingLeafPreview =
                  plan1 && !plan1.ok && plan1.reason === 'missing_materials'
                    ? Object.entries(plan1.missing)
                        .filter(([, amt]) => typeof amt === 'number' && amt > 0)
                        .slice(0, 3)
                        .map(
                          ([mId, amt]) =>
                            `${ITEMS_BY_ID[mId as ItemId]?.name ?? mId}×${amt}`,
                        )
                        .join('、')
                    : '';
                const canHandMineNow = unlockedSolidVeins.has(item.id);

                const quotaLabel =
                  quotaValue === 0
                    ? '禁补'
                    : quotaValue !== null
                      ? `限 ${quotaValue}`
                      : '不限';

                const menuItems: AppMenuEntry[] = [
                  {
                    type: 'label',
                    id: `${item.id}-lbl`,
                    label: `${item.name} // ${item.shortCode}`,
                  },
                  {
                    id: `${item.id}-detail`,
                    label: '查看物品详情',
                    icon: <Eye className="h-3.5 w-3.5 text-sky" />,
                    shortcut: '左键',
                    onSelect: () => setSelectedItemId(item.id),
                  },
                ];

                if (!isVisitor) {
                  if (canHandCraftNow && handRecipe) {
                    menuItems.push({ type: 'separator', id: `${item.id}-sep-craft` });
                    menuItems.push({
                      type: 'sub',
                      id: `${item.id}-craft-sub`,
                      label: '手搓合成',
                      icon: <Hammer className="h-3.5 w-3.5 text-teal" />,
                      shortcut: plan1?.ok
                        ? plan1.expandedSubRecipes
                          ? '连带前置'
                          : '直接可造'
                        : '缺底层料',
                      items: ([1, 5, 10] as const).map((cnt) => {
                        const p = planByCount[cnt];
                        return {
                          id: `${item.id}-craft-${cnt}`,
                          label: `手搓 ×${cnt}`,
                          shortcut: p?.ok && p.expandedSubRecipes ? '含前置' : undefined,
                          disabled: !p?.ok,
                          onSelect: () => {
                            if (enqueueManualCraft(handRecipe.id, cnt)) {
                              onOpenCraftQueue();
                            }
                          },
                        };
                      }),
                    });
                  }

                  if (canHandMineNow) {
                    menuItems.push({
                      id: `${item.id}-mine`,
                      label: '手动采集 +5',
                      icon: <Pickaxe className="h-3.5 w-3.5 text-teal" />,
                      onSelect: () => handleHandMineItem(item),
                    });
                  }

                  menuItems.push({ type: 'separator', id: `${item.id}-sep-quota` });
                  menuItems.push({
                    type: 'sub',
                    id: `${item.id}-quota-sub`,
                    label: '仓储配送配额',
                    icon: <SlidersHorizontal className="h-3.5 w-3.5 text-sky" />,
                    shortcut: quotaLabel,
                    items: BACKPACK_QUOTA_PRESETS.map((preset) => ({
                      id: `${item.id}-quota-${String(preset.value)}`,
                      label: preset.label,
                      icon:
                        quotaValue === preset.value ? (
                          <Check className="h-3 w-3 text-teal" />
                        ) : undefined,
                      onSelect: () =>
                        setBackpackItemQuota(item.id, preset.value),
                    })),
                  });

                  if (backpackQty > 0) {
                    const drop10 = Math.min(10, backpackQty);
                    const dropStack = Math.min(item.stackSize, backpackQty);
                    menuItems.push({
                      type: 'separator',
                      id: `${item.id}-sep-drop`,
                    });
                    menuItems.push({
                      type: 'sub',
                      id: `${item.id}-drop-sub`,
                      label: '丢弃销毁',
                      icon: <Trash2 className="h-3.5 w-3.5 text-danger" />,
                      danger: true,
                      items: [
                        {
                          id: `${item.id}-drop-10`,
                          label: `丢弃 ×${drop10}`,
                          onSelect: () => discardBackpackItem(item.id, drop10),
                        },
                        {
                          id: `${item.id}-drop-stack`,
                          label: `丢弃 1 组 (${dropStack})`,
                          onSelect: () =>
                            discardBackpackItem(item.id, dropStack),
                        },
                        {
                          type: 'separator',
                          id: `${item.id}-drop-sep`,
                        },
                        {
                          id: `${item.id}-drop-all`,
                          label: `全部销毁 (${backpackQty.toLocaleString()})`,
                          danger: true,
                          onSelect: () =>
                            handleConfirmDiscardAll(item, backpackQty),
                        },
                      ],
                    });
                  }
                }

                const tooltipContent = (
                  <div className="space-y-1 text-[11px] tabular-nums">
                    <div className="flex items-center justify-between gap-3 font-bold text-fg-primary">
                      <span>{item.name}</span>
                      <span className="text-[10px] font-semibold text-fg-muted">
                        {item.stackSize}/格
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-fg-secondary">
                      <span>
                        背包{' '}
                        <strong
                          className={
                            backpackQty > 0 ? 'text-teal' : 'text-fg-muted'
                          }
                        >
                          {backpackQty.toLocaleString()}
                        </strong>
                        {usedSlots > 0 ? ` (${usedSlots}格)` : ''}
                      </span>
                      {inStorage > 0 ? (
                        <span className="text-sky">
                          仓储 {inStorage.toLocaleString()}
                        </span>
                      ) : null}
                      {quotaValue !== null ? (
                        <span
                          className={
                            quotaValue === 0 ? 'text-danger' : 'text-amber'
                          }
                        >
                          {quotaValue === 0 ? '禁补' : `配额 ${quotaValue}`}
                        </span>
                      ) : null}
                    </div>
                    {prereqPreview ? (
                      <div className="text-[10px] text-sky">
                        自动展开前置：{prereqPreview}
                      </div>
                    ) : missingLeafPreview ? (
                      <div className="text-[10px] text-amber">
                        手搓缺底层料：{missingLeafPreview}
                      </div>
                    ) : null}
                    <div className="border-t border-subtle pt-1 text-[10px] text-fg-muted">
                      左键详情 · 右键更多操作
                    </div>
                  </div>
                );

                return (
                  <AppContextMenu key={item.id} items={menuItems}>
                    <div>
                      <AppTooltip content={tooltipContent} side="top">
                        <button
                          type="button"
                          onClick={() => setSelectedItemId(item.id)}
                          aria-label={`${item.name} ${backpackQty}`}
                          className={cn(
                            'group relative flex aspect-square w-full cursor-pointer items-center justify-center rounded-[3px] border transition-colors',
                            backpackQty > 0
                              ? isLowMat
                                ? 'border-amber/70 bg-header hover:border-amber hover:bg-cell'
                                : 'border-subtle bg-header hover:border-teal hover:bg-cell'
                              : 'border-subtle/60 bg-base/70 opacity-60 hover:border-strong hover:bg-header hover:opacity-100',
                          )}
                        >
                          {/* Tiny top-left quota marker only when constrained */}
                          {quotaValue === 0 ? (
                            <span className="pointer-events-none absolute left-1 top-1 rounded-[2px] border border-danger/60 bg-danger-soft px-1 text-[9px] font-bold leading-tight text-danger">
                              禁
                            </span>
                          ) : quotaValue !== null ? (
                            <span className="pointer-events-none absolute left-1 top-1 rounded-[2px] border border-amber/60 bg-amber-soft px-1 text-[9px] font-bold leading-tight text-amber">
                              限
                            </span>
                          ) : null}

                          <GameIcon
                            kind="item"
                            id={item.id}
                            size={38}
                            alt={item.name}
                            fallbackCode={item.shortCode}
                            fallbackTone={item.tone}
                            className={cn(
                              'transition-transform duration-100 group-hover:scale-105',
                              backpackQty === 0 && 'grayscale-[35%]',
                            )}
                          />

                          {/* Bottom-right quantity readout */}
                          <span
                            className={cn(
                              'pointer-events-none absolute bottom-1 right-1 rounded-[2px] bg-panel/90 px-1 py-[0.5px] text-[11px] font-extrabold leading-none tabular-nums',
                              isLowMat
                                ? 'text-amber'
                                : backpackQty > 0
                                  ? 'text-fg-primary'
                                  : 'text-fg-muted',
                            )}
                          >
                            {formatCompactCount(backpackQty)}
                          </span>
                        </button>
                      </AppTooltip>
                    </div>
                  </AppContextMenu>
                );
              })}
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center gap-2 rounded-[3px] border border-subtle bg-header py-10 text-center">
              <StateTag tone="muted">EMPTY</StateTag>
              <div className="text-[12.5px] text-fg-muted">
                {query.trim()
                  ? `未找到匹配 “${query}” 的物料`
                  : filter === 'in_backpack'
                    ? '背包当前为空，可切换「全部物料 / 可手搓」查看或合成'
                    : '当前分类下暂无物料'}
              </div>
              {filter === 'in_backpack' && !query.trim() ? (
                <AppButton size="xs" onClick={() => setFilter('all')}>
                  查看全部物料
                </AppButton>
              ) : null}
            </div>
          )}
        </div>
      </AppDialog>

      <ItemDetailDialog
        itemId={selectedItemId}
        onClose={() => setSelectedItemId(null)}
        onSelectItem={setSelectedItemId}
        onOpenCraftQueue={onOpenCraftQueue}
      />
    </>
  );
}
