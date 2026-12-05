import {
  Backpack,
  Box,
  ChevronRight,
  Hammer,
  Pickaxe,
  SlidersHorizontal,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  AppButton,
  AppDialog,
  AppPopover,
  GameIcon,
  SearchFilterInput,
  StateTag,
} from '@/components/ui';
import {
  ITEMS_LIST,
  STARTER_MATERIALS,
  calcItemSlots,
  isConstructionMaterial,
  isMinableSolidVein,
  type BuildingMaterialId,
  type ItemCategory,
  type ItemDef,
  type ItemId,
} from '@/data/items';
import { RECIPES_LIST, getHandCraftRecipeForItem } from '@/data/recipes';
import { getUnlockedRecipes } from '@/data/techTree';
import { cn } from '@/lib/cn';
import { setBackpackItemQuota } from '@/services/factoryActions';
import { useAuthStore, useRuntimeStore } from '@/stores';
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
  | 'all'
  | 'in_backpack'
  | 'building_material'
  | 'craftable'
  | 'raw'
  | 'refined'
  | 'industrial'
  | 'endgame';

const FILTER_TABS: Array<{ key: FilterKey; label: string }> = [
  { key: 'all', label: '全部材料' },
  { key: 'in_backpack', label: '背包现有' },
  { key: 'building_material', label: '工程建材' },
  { key: 'craftable', label: '可手搓' },
  { key: 'raw', label: '基础矿产' },
  { key: 'refined', label: '冶炼精炼' },
  { key: 'industrial', label: '组件化工' },
  { key: 'endgame', label: '科研终局' },
];

const CATEGORY_SECTION_LABELS: Record<ItemCategory, string> = {
  raw: '01 // 基础矿产与流体',
  smelt: '02 // 初级冶炼产物',
  fluid: '03 // 精炼流体燃料',
  component: '04 // 工业基础组件',
  chemical: '05 // 精密化工产物',
  endgame: '06 // 科研矩阵与戴森终局',
};

const CATEGORY_ORDER: ItemCategory[] = [
  'raw',
  'smelt',
  'fluid',
  'component',
  'chemical',
  'endgame',
];

function matchesFilter(
  item: ItemDef,
  filter: FilterKey,
  backpackQty: number,
): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'in_backpack':
      return backpackQty > 0;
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
  const [filter, setFilter] = useState<FilterKey>('all');
  const [selectedItemId, setSelectedItemId] = useState<ItemId | null>(null);

  const warehouse = useRuntimeStore((s) => s.global.warehouse);
  const backpackQuotas = useRuntimeStore((s) => s.global.backpackQuotas);
  const backpackUsedSlots = useRuntimeStore((s) => s.global.backpackUsedSlots);
  const backpackSlotLimit = useRuntimeStore((s) => s.global.backpackSlotLimit);
  const craftQueue = useRuntimeStore((s) => s.global.craftQueue);
  const unlockedTechIds = useRuntimeStore((s) => s.global.unlockedTechIds);
  const nodesById = useRuntimeStore((s) => s.nodesById);
  const isVisitor = useAuthStore((s) => s.visitorMode.active);

  const unlockedRecipes = useMemo(
    () => getUnlockedRecipes(unlockedTechIds),
    [unlockedTechIds],
  );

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

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ITEMS_LIST.filter((item) => {
      const qty = Math.floor(warehouse[item.id] ?? 0);
      if (!matchesFilter(item, filter, qty)) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.shortCode.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q)
      );
    });
  }, [filter, query, warehouse]);

  const groupedSections = useMemo(() => {
    return CATEGORY_ORDER.map((cat) => ({
      category: cat,
      title: CATEGORY_SECTION_LABELS[cat],
      items: filteredItems.filter((item) => item.category === cat),
    })).filter((sec) => sec.items.length > 0);
  }, [filteredItems]);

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

  return (
    <>
      <AppDialog
        open={open}
        onOpenChange={onOpenChange}
        title="BACKPACK"
        subtitle="伊卡洛斯背包 & 物料图鉴"
        description="建造设施与手搓合成均消耗背包内库存。手采与手搓成品进入背包；产线大宗产物请接入储物仓/储液罐，右键即可取出到背包，点击物料详情可丢弃销毁多余物品。"
        size="xl"
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[12.5px] text-fg-secondary tabular-nums">
              <Backpack className="h-4 w-4 text-teal" />
              <span>
                背包格位{' '}
                <strong
                  className={
                    backpackUsedSlots >= backpackSlotLimit
                      ? 'text-danger'
                      : 'text-teal'
                  }
                >
                  {backpackUsedSlots}/{backpackSlotLimit}
                </strong>{' '}
                格
                {storageLimitSlotsTotal > 0
                  ? ` · 画布仓储 ${storageUsedSlotsTotal}/${storageLimitSlotsTotal} 格`
                  : ' · 画布暂无储物仓/储液罐'}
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
                  <span>查看合成进度 ({queuedCraftCount})</span>
                </AppButton>
              ) : null}
              <AppButton size="sm" onClick={() => onOpenChange(false)}>
                关闭
              </AppButton>
            </div>
          </div>
        }
      >
        <div className="space-y-3.5">
          {/* Backpack & Storage Slot Telemetry Bar */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div className="space-y-1.5 rounded-[4px] border border-subtle bg-header p-2.5">
              <div className="flex items-center justify-between text-[12px] tabular-nums">
                <span className="inline-flex items-center gap-1.5 font-bold text-fg-primary">
                  <Backpack className="h-4 w-4 text-teal" />
                  <span>伊卡洛斯背包容量</span>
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
              <div className="h-2 w-full overflow-hidden rounded-[2px] border border-subtle bg-base">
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
              <div className="flex items-center justify-between text-[10.5px] text-fg-muted">
                <span>点击任意物料卡片可查看详情、手搓或丢弃销毁</span>
                {backpackSlotLimit < 64 ? (
                  <span className="tabular-nums text-sky">
                    物流科技可扩容至{' '}
                    {backpackSlotLimit < 32
                      ? '32 / 48 / 64'
                      : backpackSlotLimit < 48
                        ? '48 / 64'
                        : '64'}{' '}
                    格
                  </span>
                ) : (
                  <span className="text-teal">已达最大扩容 (64 格)</span>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 rounded-[4px] border border-subtle bg-header p-2.5">
              <div className="space-y-0.5">
                <div className="inline-flex items-center gap-1.5 text-[12px] font-bold text-fg-primary">
                  <Box className="h-4 w-4 text-sky" />
                  <span>画布仓储总容量</span>
                </div>
                <div className="text-[11px] text-fg-muted">
                  右键画布上的储物仓或储液罐即可存取物品
                </div>
              </div>
              <div className="shrink-0 text-right tabular-nums">
                <div className="text-[14px] font-extrabold text-sky">
                  {storageUsedSlotsTotal} / {storageLimitSlotsTotal} 格
                </div>
                <div className="text-[10.5px] text-fg-muted">
                  小仓 20 / 大仓 60 / 罐 50 格/层
                </div>
              </div>
            </div>
          </div>

          {/* Search & Category Filter Bar */}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="w-full sm:w-[240px]">
              <SearchFilterInput
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onClear={() => setQuery('')}
                placeholder="搜索材料名称或代号..."
              />
            </div>

            <div className="flex flex-wrap items-center gap-1">
              {FILTER_TABS.map((tab) => (
                <AppButton
                  key={tab.key}
                  size="xs"
                  active={filter === tab.key}
                  onClick={() => setFilter(tab.key)}
                >
                  {tab.label}
                </AppButton>
              ))}
            </div>
          </div>

          {/* Grouped Material Grid */}
          {groupedSections.length > 0 ? (
            <div className="space-y-4">
              {groupedSections.map((section) => (
                <div key={section.category} className="space-y-2">
                  <div className="flex items-center justify-between border-b border-subtle pb-1 text-[12px] font-bold tracking-wider text-fg-muted">
                    <span>{section.title}</span>
                    <span className="tabular-nums">
                      {String(section.items.length).padStart(2, '0')}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {section.items.map((item) => {
                      const backpackQty = Math.floor(warehouse[item.id] ?? 0);
                      const usedSlots = calcItemSlots(item.id, backpackQty);
                      const inStorage = storageByItem[item.id] ?? 0;
                      const isMat = isConstructionMaterial(item.id);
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
                        Boolean(handRecipe) &&
                        unlockedRecipes.has(handRecipe!.id);
                      const isSolidVein = isMinableSolidVein(item.id);

                      return (
                        <div
                          key={item.id}
                          className={cn(
                            'group flex w-full flex-col gap-2 rounded-[3px] border border-l-2 bg-header px-3 py-2.5 text-left transition-colors hover:border-teal hover:bg-cell',
                            isLowMat
                              ? 'border-amber/60 border-l-amber'
                              : isMat
                                ? 'border-subtle border-l-teal'
                                : backpackQty > 0
                                  ? 'border-subtle border-l-sky'
                                  : 'border-subtle border-l-strong',
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedItemId(item.id)}
                            className="flex w-full cursor-pointer items-center justify-between gap-2.5 text-left"
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[3px] border border-subtle bg-base">
                                <GameIcon
                                  kind="item"
                                  id={item.id}
                                  size={28}
                                  alt={item.name}
                                  fallbackCode={item.shortCode}
                                  fallbackTone={item.tone}
                                />
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="truncate text-[13.5px] font-bold text-fg-primary group-hover:text-teal">
                                    {item.name}
                                  </span>
                                  <span className="shrink-0 rounded-[2px] border border-subtle bg-base px-1 text-[10px] text-fg-muted">
                                    {item.stackSize}/格
                                  </span>
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-1">
                                  {isMat ? (
                                    <StateTag tone="teal">建材</StateTag>
                                  ) : null}
                                  {quotaValue === 0 ? (
                                    <StateTag tone="red">禁补</StateTag>
                                  ) : quotaValue !== null ? (
                                    <StateTag tone="orange">
                                      限 {quotaValue}
                                    </StateTag>
                                  ) : null}
                                  {item.proliferatorTier ? (
                                    <StateTag tone="purple">增产剂</StateTag>
                                  ) : null}
                                  {item.state === 'fluid' ? (
                                    <StateTag tone="blue">流体</StateTag>
                                  ) : null}
                                  {item.fuelBurnRatePerMin ||
                                  item.id === 'deuteron_fuel_rod' ||
                                  item.id === 'antimatter_fuel_rod' ? (
                                    <StateTag tone="orange">燃料</StateTag>
                                  ) : null}
                                  {usedSlots > 0 ? (
                                    <span className="text-[10.5px] text-fg-muted tabular-nums">
                                      占 {usedSlots} 格
                                    </span>
                                  ) : null}
                                </div>
                              </div>
                            </div>

                            <div className="shrink-0 text-right tabular-nums">
                              <div
                                className={cn(
                                  'text-[17px] font-extrabold leading-tight',
                                  isLowMat
                                    ? 'text-amber'
                                    : backpackQty > 0
                                      ? isMat
                                        ? 'text-teal'
                                        : 'text-fg-primary'
                                      : 'text-fg-muted',
                                )}
                              >
                                {backpackQty.toLocaleString()}
                              </div>
                              {inStorage > 0 ? (
                                <div className="text-[10.5px] font-semibold text-sky">
                                  储物仓 {inStorage.toLocaleString()}
                                </div>
                              ) : (
                                <div className="text-[10.5px] text-fg-muted">
                                  背包存量
                                </div>
                              )}
                            </div>
                          </button>

                          <div className="flex w-full items-center justify-between gap-2 border-t border-subtle pt-1.5 text-[11px] text-fg-muted">
                            <button
                              type="button"
                              onClick={() => setSelectedItemId(item.id)}
                              className="inline-flex min-w-0 flex-1 cursor-pointer items-center gap-1 truncate text-left hover:text-fg-primary"
                            >
                              {canHandCraftNow ? (
                                <>
                                  <Hammer className="h-3 w-3 shrink-0 text-teal" />
                                  <span className="truncate text-fg-secondary">
                                    支持手动合成 / 产线生产
                                  </span>
                                </>
                              ) : handRecipe ? (
                                <span className="truncate">待解锁配方后可手搓</span>
                              ) : isSolidVein ? (
                                <>
                                  <Pickaxe className="h-3 w-3 shrink-0 text-teal" />
                                  <span className="truncate">矿脉手采 / 采矿机采集</span>
                                </>
                              ) : (
                                <span className="truncate">需自动化产线获取</span>
                              )}
                            </button>

                            <div className="flex shrink-0 items-center gap-1.5">
                              {!isVisitor ? (
                                <AppPopover
                                  side="top"
                                  align="end"
                                  title={`AUTO QUOTA // ${item.name}`}
                                  className="w-[236px]"
                                  trigger={
                                    <button
                                      type="button"
                                      onClick={(e) => e.stopPropagation()}
                                      className={cn(
                                        'inline-flex cursor-pointer items-center gap-1 rounded-[2px] border px-1.5 py-[1px] text-[10px] font-semibold tabular-nums transition-colors',
                                        quotaValue === 0
                                          ? 'border-danger/60 bg-danger-soft text-danger'
                                          : quotaValue !== null
                                            ? 'border-amber/60 bg-amber-soft text-amber'
                                            : 'border-subtle bg-panel text-fg-secondary hover:border-teal hover:text-teal',
                                      )}
                                    >
                                      <SlidersHorizontal className="h-2.5 w-2.5" />
                                      <span>
                                        {quotaValue === 0
                                          ? '禁补'
                                          : quotaValue !== null
                                            ? `限 ${quotaValue}`
                                            : '补给配额'}
                                      </span>
                                    </button>
                                  }
                                >
                                  <div className="space-y-2">
                                    <p className="text-[10.5px] leading-snug text-fg-secondary">
                                      限制同步储物仓自动往背包补给「{item.name}」的库存上限，防止低阶物料塞满背包。
                                    </p>
                                    <div className="grid grid-cols-3 gap-1">
                                      {BACKPACK_QUOTA_PRESETS.map((preset) => (
                                        <AppButton
                                          key={preset.label}
                                          size="xs"
                                          active={quotaValue === preset.value}
                                          onClick={() =>
                                            setBackpackItemQuota(
                                              item.id,
                                              preset.value,
                                            )
                                          }
                                          className="px-1 text-[10px] tabular-nums"
                                        >
                                          {preset.label}
                                        </AppButton>
                                      ))}
                                    </div>
                                  </div>
                                </AppPopover>
                              ) : null}

                              <button
                                type="button"
                                onClick={() => setSelectedItemId(item.id)}
                                className="inline-flex cursor-pointer items-center gap-0.5 text-fg-secondary hover:text-teal"
                              >
                                <span>详情</span>
                                <ChevronRight className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-[3px] border border-subtle bg-header py-8 text-center text-[13px] text-fg-muted">
              未找到匹配 “{query}” 的材料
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
