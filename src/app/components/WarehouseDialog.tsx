import { Gift, Warehouse } from 'lucide-react';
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
  ITEMS_LIST,
  isBuildingMaterial,
  type ItemCategory,
  type ItemDef,
  type ItemId,
} from '@/data/items';
import { cn } from '@/lib/cn';
import { triggerEmergencySupply } from '@/services/factoryActions';
import { useAuthStore, useRuntimeStore } from '@/stores';

export interface WarehouseDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

type FilterKey = 'all' | 'building_material' | 'raw' | 'refined' | 'industrial' | 'endgame';

const FILTER_TABS: Array<{ key: FilterKey; label: string }> = [
  { key: 'all', label: '全部材料' },
  { key: 'building_material', label: '工程建材' },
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

interface ItemStockInfo {
  globalMat: number;
  storage: number;
  inLineBuffer: number;
  totalWarehouse: number;
}

export function WarehouseDialog({ open, onOpenChange }: WarehouseDialogProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');

  const materials = useRuntimeStore((s) => s.global.materials);
  const nodesById = useRuntimeStore((s) => s.nodesById);
  const isVisitor = useAuthStore((s) => s.visitorMode.active);

  const stockByItem = useMemo(() => {
    const map = {} as Record<ItemId, ItemStockInfo>;
    for (const item of ITEMS_LIST) {
      const globalMat = isBuildingMaterial(item.id)
        ? Math.floor(materials[item.id] ?? 0)
        : 0;
      map[item.id] = {
        globalMat,
        storage: 0,
        inLineBuffer: 0,
        totalWarehouse: globalMat,
      };
    }

    for (const metrics of Object.values(nodesById)) {
      if (metrics.storageSummary) {
        for (const entry of metrics.storageSummary) {
          const rec = map[entry.itemId];
          if (rec) {
            rec.storage += entry.amount;
          }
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
      const rec = map[item.id];
      rec.storage = Math.floor(rec.storage);
      rec.inLineBuffer = Math.floor(rec.inLineBuffer);
      rec.totalWarehouse = rec.globalMat + rec.storage;
    }

    return map;
  }, [materials, nodesById]);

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
      ITEMS_LIST.filter((item) => stockByItem[item.id].totalWarehouse > 0).length,
    [stockByItem],
  );

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title="WAREHOUSE"
      subtitle="全星系材料仓库"
      description="统一展示所有工程建材库存与画布储物仓缓冲物料（将产线接入着陆舱或开启 SYNC 的储物仓可自动补充工程建材）。"
      size="xl"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[11px] text-fg-secondary tabular-nums">
            <Warehouse className="h-3.5 w-3.5 text-teal" />
            <span>
              已收录 <strong className="text-fg-primary">{ITEMS_LIST.length}</strong>{' '}
              种物料 · 有库存{' '}
              <strong className="text-teal">{totalStockedTypes}</strong> 种
            </span>
          </div>
          <div className="flex items-center gap-2">
            {!isVisitor ? (
              <AppButton
                size="sm"
                variant="primary"
                onClick={triggerEmergencySupply}
              >
                <Gift className="h-3.5 w-3.5" />
                <span>[空投应急建材包]</span>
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
          <div className="space-y-3.5">
            {groupedSections.map((section) => (
              <div key={section.category} className="space-y-1.5">
                <div className="flex items-center justify-between border-b border-subtle pb-1 text-[10.5px] font-bold tracking-wider text-fg-muted">
                  <span>{section.title}</span>
                  <span className="tabular-nums">
                    {String(section.items.length).padStart(2, '0')}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {section.items.map((item) => {
                    const stock = stockByItem[item.id];
                    const isMat = Boolean(item.isBuildingMaterial);
                    const isLowMat = isMat && stock.globalMat <= 5;

                    return (
                      <AppTooltip
                        key={item.id}
                        side="top"
                        content={
                          <div className="space-y-0.5 text-[11px] tabular-nums">
                            <div className="font-bold text-fg-primary">
                              {item.name} [{item.shortCode}]
                            </div>
                            {isMat ? (
                              <div className="text-teal">
                                全局工程建材库：{stock.globalMat}
                              </div>
                            ) : null}
                            <div className="text-sky">
                              储物仓缓冲存量：{stock.storage}
                            </div>
                            {stock.inLineBuffer > 0 ? (
                              <div className="text-fg-secondary">
                                产线设备输出槽暂存：{stock.inLineBuffer}
                              </div>
                            ) : null}
                          </div>
                        }
                      >
                        <div
                          className={cn(
                            'flex items-center justify-between gap-2.5 rounded-[3px] border border-l-2 bg-header px-2.5 py-2 transition-colors hover:border-teal hover:bg-cell',
                            isLowMat
                              ? 'border-amber/60 border-l-amber'
                              : isMat
                                ? 'border-subtle border-l-teal'
                                : stock.totalWarehouse > 0
                                  ? 'border-subtle border-l-sky'
                                  : 'border-subtle border-l-strong',
                          )}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[3px] border border-subtle bg-base">
                              <GameIcon
                                kind="item"
                                id={item.id}
                                size={26}
                                alt={item.name}
                                fallbackCode={item.shortCode}
                                fallbackTone={item.tone}
                              />
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1">
                                <span className="truncate text-[12px] font-bold text-fg-primary">
                                  {item.name}
                                </span>
                                <span className="shrink-0 rounded-[2px] border border-subtle bg-base px-1 text-[9px] text-fg-muted">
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
                                  <span className="text-[10px] text-fg-muted">
                                    固体物料
                                  </span>
                                ) : null}
                              </div>
                            </div>
                          </div>

                          <div className="shrink-0 text-right tabular-nums">
                            <div
                              className={cn(
                                'text-[15px] font-extrabold leading-tight',
                                isLowMat
                                  ? 'text-amber'
                                  : stock.totalWarehouse > 0
                                    ? isMat
                                      ? 'text-teal'
                                      : 'text-fg-primary'
                                    : 'text-fg-muted',
                              )}
                            >
                              {stock.totalWarehouse.toLocaleString()}
                            </div>
                            <div className="text-[9.5px] text-fg-muted">
                              {isMat && stock.storage > 0
                                ? `库${stock.globalMat}+仓${stock.storage}`
                                : stock.inLineBuffer > 0
                                  ? `产线 +${stock.inLineBuffer}`
                                  : isMat
                                    ? '工程建材库'
                                    : '储物仓存量'}
                            </div>
                          </div>
                        </div>
                      </AppTooltip>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-[3px] border border-subtle bg-header py-8 text-center text-[12px] text-fg-muted">
            未找到匹配 “{query}” 的材料
          </div>
        )}
      </div>
    </AppDialog>
  );
}
