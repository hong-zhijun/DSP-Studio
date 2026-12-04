import { Hammer, Lock, Pickaxe, Warehouse, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  AppButton,
  AppDialog,
  AppTooltip,
  GameIcon,
  SearchFilterInput,
  StateTag,
} from '@/components/ui';
import {
  ITEMS_BY_ID,
  ITEMS_LIST,
  SOLID_ORE_IDS,
  type ItemCategory,
  type ItemDef,
  type ItemId,
} from '@/data/items';
import {
  RECIPES_BY_ID,
  getHandCraftDurationSec,
  getHandCraftRecipeForItem,
} from '@/data/recipes';
import { getRequiredTechForRecipe, getUnlockedRecipes } from '@/data/techTree';
import { cn } from '@/lib/cn';
import {
  cancelManualCraft,
  enqueueManualCraft,
} from '@/services/factoryActions';
import { useAuthStore, useRuntimeStore } from '@/stores';

export interface WarehouseDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

type FilterKey =
  | 'all'
  | 'building_material'
  | 'craftable'
  | 'raw'
  | 'refined'
  | 'industrial'
  | 'endgame';

const FILTER_TABS: Array<{ key: FilterKey; label: string }> = [
  { key: 'all', label: '全部材料' },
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

function matchesFilter(item: ItemDef, filter: FilterKey): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'building_material':
      return Boolean(item.isBuildingMaterial);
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

export function WarehouseDialog({ open, onOpenChange }: WarehouseDialogProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');

  const warehouse = useRuntimeStore((s) => s.global.warehouse);
  const craftQueue = useRuntimeStore((s) => s.global.craftQueue);
  const unlockedTechIds = useRuntimeStore((s) => s.global.unlockedTechIds);
  const nodesById = useRuntimeStore((s) => s.nodesById);
  const isVisitor = useAuthStore((s) => s.visitorMode.active);

  const unlockedRecipes = useMemo(
    () => getUnlockedRecipes(unlockedTechIds),
    [unlockedTechIds],
  );

  // Compute secondary telemetry breakdown (on-canvas storage vs machine output buffers)
  const breakdownByItem = useMemo(() => {
    const map = {} as Record<ItemId, { storage: number; inLineBuffer: number }>;
    for (const item of ITEMS_LIST) {
      map[item.id] = { storage: 0, inLineBuffer: 0 };
    }
    for (const metrics of Object.values(nodesById)) {
      if (metrics.storageSummary) {
        for (const entry of metrics.storageSummary) {
          const rec = map[entry.itemId];
          if (rec) rec.storage += entry.amount;
        }
      }
      for (const buf of metrics.outputBuffers) {
        if (buf.itemId && buf.amount > 0) {
          const rec = map[buf.itemId];
          if (rec) rec.inLineBuffer += buf.amount;
        }
      }
    }
    for (const item of ITEMS_LIST) {
      map[item.id].storage = Math.floor(map[item.id].storage);
      map[item.id].inLineBuffer = Math.floor(map[item.id].inLineBuffer);
    }
    return map;
  }, [nodesById]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ITEMS_LIST.filter((item) => {
      if (!matchesFilter(item, filter)) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.shortCode.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q)
      );
    });
  }, [filter, query]);

  const groupedSections = useMemo(() => {
    return CATEGORY_ORDER.map((cat) => ({
      category: cat,
      title: CATEGORY_SECTION_LABELS[cat],
      items: filteredItems.filter((item) => item.category === cat),
    })).filter((sec) => sec.items.length > 0);
  }, [filteredItems]);

  const totalStockedTypes = useMemo(
    () =>
      ITEMS_LIST.filter((item) => Math.floor(warehouse[item.id] ?? 0) > 0)
        .length,
    [warehouse],
  );

  const headJob = craftQueue[0];
  const headRecipe = headJob ? RECIPES_BY_ID[headJob.recipeId] : undefined;
  const headOutItem = headRecipe?.outputs[0]
    ? ITEMS_BY_ID[headRecipe.outputs[0].itemId]
    : undefined;
  const headProgressPct = headJob
    ? Math.min(100, Math.round((headJob.progressSec / Math.max(0.1, headJob.durationSec)) * 100))
    : 0;

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title="WAREHOUSE"
      subtitle="全星系材料仓库 & 手动合成台"
      description="所有储物仓与着陆舱存入的物料统一汇入本仓库，可直接用于建造设施或手搓基础冶炼/组装件（流体化工与科研矩阵须由产线生产）。"
      size="xl"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[12.5px] text-fg-secondary tabular-nums">
            <Warehouse className="h-4 w-4 text-teal" />
            <span>
              共 <strong className="text-fg-primary">{ITEMS_LIST.length}</strong>{' '}
              种物料 · 有库存{' '}
              <strong className="text-teal">{totalStockedTypes}</strong> 种
            </span>
          </div>
          <AppButton size="sm" onClick={() => onOpenChange(false)}>
            关闭
          </AppButton>
        </div>
      }
    >
      <div className="space-y-3.5">
        {/* Active Manual Craft Queue Strip */}
        {headJob && headRecipe && headOutItem ? (
          <div className="space-y-2 rounded-[4px] border border-teal/50 border-l-2 border-l-teal bg-header p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Hammer className="h-4 w-4 text-teal" />
                <span className="text-[12px] font-bold tracking-wider text-teal uppercase">
                  REPLICATOR // 手动合成队列
                </span>
                <StateTag tone="teal">
                  {craftQueue.reduce(
                    (sum, j) => sum + Math.max(0, j.totalCount - j.completedCount),
                    0,
                  )}{' '}
                  件待完成
                </StateTag>
              </div>
              <button
                type="button"
                disabled={isVisitor}
                onClick={() => cancelManualCraft(headJob.id)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-[3px] border border-subtle bg-cell px-2 py-0.5 text-[11.5px] text-fg-secondary transition-colors hover:border-danger hover:bg-danger-soft hover:text-danger"
              >
                <X className="h-3 w-3" />
                <span>取消当前（100%退料）</span>
              </button>
            </div>

            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[3px] border border-teal/40 bg-cell">
                <GameIcon
                  kind="item"
                  id={headOutItem.id}
                  size={28}
                  alt={headOutItem.name}
                  fallbackCode={headOutItem.shortCode}
                  fallbackTone={headOutItem.tone}
                />
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center justify-between gap-2 text-[12.5px] tabular-nums">
                  <span className="truncate font-bold text-fg-primary">
                    正在手搓：{headRecipe.name}（每次产出{' '}
                    {headOutItem.name}×{headRecipe.outputs[0].amount}）
                  </span>
                  <span className="shrink-0 font-bold text-teal">
                    {headJob.completedCount + 1} / {headJob.totalCount} ·{' '}
                    {headProgressPct}%
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-[2px] border border-subtle bg-base">
                  <div
                    className="h-full bg-teal transition-all duration-75"
                    style={{ width: `${headProgressPct}%` }}
                  />
                </div>
              </div>
            </div>

            {craftQueue.length > 1 ? (
              <div className="flex flex-wrap items-center gap-1.5 border-t border-subtle pt-1.5">
                <span className="text-[11px] text-fg-muted">后续队列：</span>
                {craftQueue.slice(1).map((job) => {
                  const rec = RECIPES_BY_ID[job.recipeId];
                  const out = rec?.outputs[0]
                    ? ITEMS_BY_ID[rec.outputs[0].itemId]
                    : undefined;
                  if (!rec || !out) return null;
                  const rem = Math.max(0, job.totalCount - job.completedCount);
                  return (
                    <span
                      key={job.id}
                      className="inline-flex items-center gap-1.5 rounded-[3px] border border-subtle bg-cell px-2 py-0.5 text-[11.5px] tabular-nums"
                    >
                      <GameIcon
                        kind="item"
                        id={out.id}
                        size={15}
                        alt={out.name}
                        fallbackCode={out.shortCode}
                        fallbackTone={out.tone}
                      />
                      <span>
                        {out.name} ×{rem}
                      </span>
                      {!isVisitor ? (
                        <button
                          type="button"
                          aria-label={`取消合成 ${out.name}`}
                          onClick={() => cancelManualCraft(job.id)}
                          className="cursor-pointer text-fg-muted hover:text-danger"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      ) : null}
                    </span>
                  );
                })}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Search & Category Filter Bar */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="w-full sm:w-[250px]">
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

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {section.items.map((item) => {
                    const totalStock = Math.floor(warehouse[item.id] ?? 0);
                    const brk = breakdownByItem[item.id];
                    const isMat = Boolean(item.isBuildingMaterial);
                    const isLowMat = isMat && totalStock <= 5;
                    const handRecipe = getHandCraftRecipeForItem(item.id);
                    const recipeUnlocked = handRecipe
                      ? unlockedRecipes.has(handRecipe.id)
                      : false;
                    const reqTech =
                      handRecipe && !recipeUnlocked
                        ? getRequiredTechForRecipe(handRecipe.id)
                        : undefined;
                    const maxCraftable = handRecipe
                      ? handRecipe.inputs.reduce((minC, slot) => {
                          const have = Math.floor(warehouse[slot.itemId] ?? 0);
                          return Math.min(minC, Math.floor(have / slot.amount));
                        }, Infinity)
                      : 0;
                    const craftDurSec = handRecipe
                      ? getHandCraftDurationSec(handRecipe)
                      : 0;

                    return (
                      <div
                        key={item.id}
                        className={cn(
                          'flex flex-col justify-between gap-2 rounded-[3px] border border-l-2 bg-header px-3 py-2.5 transition-colors hover:border-teal',
                          isLowMat
                            ? 'border-amber/60 border-l-amber'
                            : isMat
                              ? 'border-subtle border-l-teal'
                              : totalStock > 0
                                ? 'border-subtle border-l-sky'
                                : 'border-subtle border-l-strong',
                        )}
                      >
                        {/* Top row: Icon + Identity + Unified Stock */}
                        <AppTooltip
                          side="top"
                          content={
                            <div className="space-y-0.5 text-[12px] tabular-nums">
                              <div className="font-bold text-fg-primary">
                                {item.name} [{item.shortCode}]
                              </div>
                              <div className="text-teal">
                                全局仓库可用总量：{totalStock}
                              </div>
                              {brk.storage > 0 ? (
                                <div className="text-sky">
                                  其中储物仓在仓：{brk.storage}
                                </div>
                              ) : null}
                              {brk.inLineBuffer > 0 ? (
                                <div className="text-fg-secondary">
                                  产线机器输出槽暂存：{brk.inLineBuffer}
                                </div>
                              ) : null}
                            </div>
                          }
                        >
                          <div className="flex items-center justify-between gap-2.5">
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
                                  <span className="truncate text-[13.5px] font-bold text-fg-primary">
                                    {item.name}
                                  </span>
                                  <span className="shrink-0 rounded-[2px] border border-subtle bg-base px-1 text-[10px] text-fg-muted">
                                    {item.shortCode}
                                  </span>
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-1">
                                  {isMat ? (
                                    <StateTag tone="teal">建材</StateTag>
                                  ) : null}
                                  {item.state === 'fluid' ? (
                                    <StateTag tone="blue">流体</StateTag>
                                  ) : null}
                                  {item.fuelBurnRatePerMin ? (
                                    <StateTag tone="orange">燃料</StateTag>
                                  ) : null}
                                  {!isMat &&
                                  item.state !== 'fluid' &&
                                  !item.fuelBurnRatePerMin ? (
                                    <span className="text-[11px] text-fg-muted">
                                      固体物料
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
                                    : totalStock > 0
                                      ? isMat
                                        ? 'text-teal'
                                        : 'text-fg-primary'
                                      : 'text-fg-muted',
                                )}
                              >
                                {totalStock.toLocaleString()}
                              </div>
                              {brk.inLineBuffer > 0 ? (
                                <div className="text-[10.5px] text-fg-muted">
                                  产线 +{brk.inLineBuffer}
                                </div>
                              ) : null}
                            </div>
                          </div>
                        </AppTooltip>

                        {/* Bottom Action Row: Hand-craft controls or source hint */}
                        {handRecipe ? (
                          <div className="space-y-1.5 border-t border-subtle pt-2">
                            <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-fg-secondary tabular-nums">
                              <div className="flex flex-wrap items-center gap-1">
                                {handRecipe.inputs.map((slot, idx) => {
                                  const inp = ITEMS_BY_ID[slot.itemId];
                                  const have = Math.floor(
                                    warehouse[slot.itemId] ?? 0,
                                  );
                                  const ok = have >= slot.amount;
                                  return (
                                    <span
                                      key={slot.itemId}
                                      className="inline-flex items-center gap-0.5"
                                    >
                                      {idx > 0 ? (
                                        <span className="text-fg-muted">+</span>
                                      ) : null}
                                      <GameIcon
                                        kind="item"
                                        id={inp.id}
                                        size={14}
                                        alt={inp.name}
                                        fallbackCode={inp.shortCode}
                                        fallbackTone={inp.tone}
                                      />
                                      <span
                                        className={
                                          ok ? 'text-fg-primary' : 'text-amber'
                                        }
                                      >
                                        {inp.name}×{slot.amount}
                                      </span>
                                    </span>
                                  );
                                })}
                              </div>
                              <span className="text-fg-muted">
                                {craftDurSec}s · 产×{handRecipe.outputs[0].amount}
                              </span>
                            </div>

                            {recipeUnlocked ? (
                              <div className="grid grid-cols-2 gap-1.5">
                                <AppButton
                                  size="xs"
                                  variant={maxCraftable >= 1 ? 'primary' : 'default'}
                                  disabled={isVisitor || maxCraftable < 1}
                                  onClick={() =>
                                    enqueueManualCraft(handRecipe.id, 1)
                                  }
                                  className="w-full"
                                >
                                  <Hammer className="h-3 w-3" />
                                  <span>手搓 ×1</span>
                                </AppButton>
                                <AppButton
                                  size="xs"
                                  disabled={isVisitor || maxCraftable < 5}
                                  onClick={() =>
                                    enqueueManualCraft(handRecipe.id, 5)
                                  }
                                  className="w-full"
                                >
                                  <span>手搓 ×5</span>
                                </AppButton>
                              </div>
                            ) : (
                              <div className="flex items-center gap-1 rounded-[2px] border border-amber/35 bg-amber-soft px-2 py-1 text-[11px] font-semibold text-amber">
                                <Lock className="h-3 w-3 shrink-0" />
                                <span className="truncate">
                                  需解锁科技：{reqTech?.name ?? '前置科技'}
                                </span>
                              </div>
                            )}
                          </div>
                        ) : SOLID_ORE_IDS.includes(item.id) ? (
                          <div className="flex items-center gap-1.5 border-t border-subtle pt-1.5 text-[11px] text-fg-muted">
                            <Pickaxe className="h-3 w-3 shrink-0 text-teal" />
                            <span>可在画布矿脉节点上点击 [手采 +5] 获取</span>
                          </div>
                        ) : (
                          <div className="border-t border-subtle pt-1.5 text-[11px] text-fg-muted">
                            不可手搓 · 需由自动化产线生产并存入仓库
                          </div>
                        )}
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
  );
}
