import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Backpack,
  Box,
  Droplets,
  Eye,
  LayoutGrid,
  Radio,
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
  type AppMenuEntry,
} from '@/components/ui';
import { isSlotStorageBuilding } from '@/data/buildings';
import {
  ITEMS_BY_ID,
  ITEMS_LIST,
  calcItemSlots,
  calcSlotHeadroom,
  calcStorageCapacityMetrics,
  getItemStackSize,
  canSingleItemStorageAccept,
  getSingleItemStorageAssignment,
  getStorageSlotsPerStack,
  isConstructionMaterial,
  type ItemDef,
  type ItemId,
} from '@/data/items';
import { cn } from '@/lib/cn';
import { engineClient } from '@/services/engineClient';
import {
  useAuthStore,
  useGraphStore,
  useNodeRuntime,
  useRuntimeStore,
} from '@/stores';
import { ItemDetailDialog } from './ItemDetailDialog';

export interface StorageContentsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  nodeId: string;
  nodeLabel: string;
  onOpenTransfer?: (initialTab?: 'withdraw' | 'deposit') => void;
}

type StorageFilterKey =
  | 'stored'
  | 'building_material'
  | 'raw'
  | 'refined'
  | 'industrial'
  | 'endgame';

const STORAGE_FILTER_OPTIONS: Array<{ key: StorageFilterKey; label: string }> = [
  { key: 'stored', label: '仓内全部' },
  { key: 'building_material', label: '工程建材' },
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

function matchesStorageFilter(
  item: ItemDef,
  filter: StorageFilterKey,
): boolean {
  switch (filter) {
    case 'stored':
      return true;
    case 'building_material':
      return isConstructionMaterial(item.id);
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

export function StorageContentsDialog({
  open,
  onOpenChange,
  nodeId,
  nodeLabel,
  onOpenTransfer,
}: StorageContentsDialogProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<StorageFilterKey>('stored');
  const [selectedItemId, setSelectedItemId] = useState<ItemId | null>(null);

  const runtime = useNodeRuntime(nodeId);
  const warehouse = useRuntimeStore((s) => s.global.warehouse);
  const backpackUsedSlots = useRuntimeStore((s) => s.global.backpackUsedSlots);
  const backpackSlotLimit = useRuntimeStore((s) => s.global.backpackSlotLimit);
  const isVisitor = useAuthStore((s) => s.visitorMode.active);
  const graphs = useGraphStore((s) => s.graphs);
  const activeBoardId = useGraphStore((s) => s.activeBoardId);

  const targetNode = useMemo(() => {
    const inActive = graphs[activeBoardId]?.nodes.find((n) => n.id === nodeId);
    if (inActive) return inActive;
    for (const g of Object.values(graphs)) {
      const found = g.nodes.find((n) => n.id === nodeId);
      if (found) return found;
    }
    return undefined;
  }, [activeBoardId, graphs, nodeId]);

  const buildingId = targetNode?.data.buildingId;
  const isFluidTank = buildingId === 'fluid_tank';
  const isStorageMk2 = buildingId === 'storage_mk2';
  const isSlotStorage = isSlotStorageBuilding(buildingId);
  const isStation =
    buildingId === 'planetary_logistics_station' ||
    buildingId === 'interstellar_logistics_station';
  const isOrbital = buildingId === 'orbital_collector';

  const containerName = isFluidTank
    ? '储液罐'
    : buildingId === 'storage_mini'
      ? '小储仓'
      : isStorageMk2
        ? '大型储物仓'
        : buildingId === 'interstellar_logistics_station'
          ? '星际物流站'
          : buildingId === 'planetary_logistics_station'
            ? '行星内物流站'
            : isOrbital
              ? '轨道采集器'
              : '储物仓';

  const dialogTitle = isFluidTank
    ? 'FLUID TANK'
    : isStation
      ? 'LOGISTICS STATION'
      : isOrbital
        ? 'ORBITAL COLLECTOR'
        : 'STORAGE INVENTORY';

  const storageMap = useMemo(() => {
    const map: Partial<Record<ItemId, number>> = {};
    for (const entry of runtime?.storageSummary ?? []) {
      if (entry.amount > 0.0001) {
        map[entry.itemId] = entry.amount;
      }
    }
    return map;
  }, [runtime?.storageSummary]);

  const storedItems = useMemo(() => {
    return (runtime?.storageSummary ?? [])
      .filter((e) => Math.floor(e.amount) > 0 && Boolean(ITEMS_BY_ID[e.itemId]))
      .map((e) => ({
        item: ITEMS_BY_ID[e.itemId],
        qty: Math.floor(e.amount),
      }))
      .sort((a, b) => b.qty - a.qty);
  }, [runtime?.storageSummary]);

  const filteredOutItemIds = useMemo(() => {
    const set = new Set<ItemId>();
    if (targetNode?.data.storageOutFilter) {
      set.add(targetNode.data.storageOutFilter);
    }
    if (targetNode?.data.portOutFilters) {
      for (const id of Object.values(targetNode.data.portOutFilters)) {
        if (id) set.add(id);
      }
    }
    return set;
  }, [targetNode?.data.portOutFilters, targetNode?.data.storageOutFilter]);

  const stationQuotaMap = useMemo(() => {
    const map = new Map<ItemId, number>();
    if (!isStation) return map;
    for (const slot of targetNode?.data.logisticsSlots ?? []) {
      if (slot.itemId) {
        map.set(slot.itemId, (map.get(slot.itemId) ?? 0) + slot.maxQuota);
      }
    }
    return map;
  }, [isStation, targetNode?.data.logisticsSlots]);

  const stackCount = Math.max(1, targetNode?.data.stackCount || 1);
  const storageUsedSlots = runtime?.storageUsedSlots ?? 0;
  const storageSlotLimit = isSlotStorage && buildingId
    ? getStorageSlotsPerStack(buildingId) * stackCount
    : (runtime?.storageSlotLimit ?? 0);
  const storageAutoLimitSlots = isSlotStorage
    ? Math.max(
        1,
        Math.round(storageSlotLimit * (targetNode?.data.storageLimitRatio ?? 1)),
      )
    : storageSlotLimit;
  const firstConfiguredOutFilter = useMemo(() => {
    if (targetNode?.data.portOutFilters) {
      for (const f of Object.values(targetNode.data.portOutFilters)) {
        if (f) return f;
      }
    }
    return targetNode?.data.storageOutFilter ?? null;
  }, [targetNode?.data.portOutFilters, targetNode?.data.storageOutFilter]);

  const storageRefItemId: ItemId | null =
    storedItems[0]?.item.id ?? firstConfiguredOutFilter ?? null;

  const storageCapMetrics = useMemo(
    () =>
      isSlotStorage
        ? calcStorageCapacityMetrics(
            runtime?.storageSummary,
            storageSlotLimit,
            storageAutoLimitSlots,
            storageRefItemId,
          )
        : null,
    [
      isSlotStorage,
      runtime?.storageSummary,
      storageAutoLimitSlots,
      storageRefItemId,
      storageSlotLimit,
    ],
  );

  const totalStoredNonSlot = useMemo(
    () => storedItems.reduce((sum, e) => sum + e.qty, 0),
    [storedItems],
  );
  const totalStationQuota = useMemo(() => {
    if (isOrbital) return 10_000;
    let sum = 0;
    for (const q of stationQuotaMap.values()) sum += q;
    return sum;
  }, [isOrbital, stationQuotaMap]);

  const capacityPct = isSlotStorage
    ? Math.min(
        100,
        Math.round((storageUsedSlots / Math.max(1, storageSlotLimit)) * 100),
      )
    : totalStationQuota > 0
      ? Math.min(
          100,
          Math.round((totalStoredNonSlot / totalStationQuota) * 100),
        )
      : 0;

  const filteredEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    return storedItems.filter(({ item }) => {
      if (!q && !matchesStorageFilter(item, filter)) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.shortCode.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q)
      );
    });
  }, [filter, query, storedItems]);

  const getContainerDepositHeadroom = (itemId: ItemId): number => {
    if (isOrbital) return 0;
    if (isFluidTank && ITEMS_BY_ID[itemId]?.state !== 'fluid') return 0;
    if (
      buildingId === 'storage_mini' &&
      !canSingleItemStorageAccept(
        storageMap,
        getSingleItemStorageAssignment(targetNode?.data),
        itemId,
      )
    ) {
      return 0;
    }
    if (isSlotStorage) {
      return Math.floor(calcSlotHeadroom(storageMap, itemId, storageSlotLimit));
    }
    if (isStation) {
      const quota = stationQuotaMap.get(itemId) ?? 0;
      const have = storageMap[itemId] ?? 0;
      return Math.max(0, Math.floor(quota - have));
    }
    return 0;
  };

  const handleWithdraw = (itemId: ItemId, amount: number) => {
    if (isVisitor) {
      toast.warning('只读观摩模式不可存取物品');
      return;
    }
    const item = ITEMS_BY_ID[itemId];
    const headroom = Math.floor(
      calcSlotHeadroom(warehouse, itemId, backpackSlotLimit),
    );
    if (headroom <= 0) {
      toast.warning('背包格位已满，无法继续取出', {
        description: `当前背包上限 ${backpackSlotLimit} 格，请先清理或存入部分物品。`,
      });
      return;
    }
    const stored = Math.floor(storageMap[itemId] ?? 0);
    const actual = Math.min(Math.floor(amount), stored, headroom);
    if (actual <= 0) return;

    useRuntimeStore.getState().applyOptimisticWarehouseDelta({
      [itemId]: actual,
    });
    engineClient.send({
      type: 'TRANSFER_STORAGE_TO_BACKPACK',
      nodeId,
      itemId,
      amount: actual,
    });
    toast.success(`已从${containerName}取出 ${item.name} 到背包`, {
      description: `取出数量 ×${actual.toLocaleString()}`,
    });
  };

  const handleDeposit = (itemId: ItemId, amount: number) => {
    if (isVisitor) {
      toast.warning('只读观摩模式不可存取物品');
      return;
    }
    const item = ITEMS_BY_ID[itemId];
    const containerHeadroom = getContainerDepositHeadroom(itemId);
    if (containerHeadroom <= 0) {
      toast.warning(
        buildingId === 'storage_mini'
          ? '小储仓放不下：已满，或仓里放的是另一种物品'
          : `该${containerName}已无可用存入空间`,
      );
      return;
    }
    const have = Math.floor(warehouse[itemId] ?? 0);
    const actual = Math.min(Math.floor(amount), have, containerHeadroom);
    if (actual <= 0) return;

    useRuntimeStore.getState().applyOptimisticWarehouseDelta({
      [itemId]: -actual,
    });
    engineClient.send({
      type: 'TRANSFER_BACKPACK_TO_STORAGE',
      nodeId,
      itemId,
      amount: actual,
    });
    toast.success(`已存入 ${item.name} 到${containerName}`, {
      description: `存入数量 ×${actual.toLocaleString()}`,
    });
  };

  const totalDisplayedQty = isSlotStorage
    ? (storageCapMetrics?.totalStored ?? 0)
    : totalStoredNonSlot;

  const canDepositIntoContainer = !isOrbital;
  const backpackOwnedKinds = useMemo(
    () =>
      ITEMS_LIST.filter((item) => Math.floor(warehouse[item.id] ?? 0) > 0).length,
    [warehouse],
  );

  return (
    <>
      <AppDialog
        open={open}
        onOpenChange={onOpenChange}
        title={dialogTitle}
        subtitle={`${nodeLabel} · ${containerName}内容`}
        description="同物品合并显示（与背包视图一致）；左键查看物品详情，右键快捷取出到背包或从背包存入。"
        size="xl"
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[12px] text-fg-secondary tabular-nums">
              <LayoutGrid className="h-3.5 w-3.5 text-sky" />
              <span>
                仓内{' '}
                <strong className="text-fg-primary">{storedItems.length}</strong>{' '}
                种 · 共{' '}
                <strong className="text-sky">
                  {totalDisplayedQty.toLocaleString()}
                </strong>
                {isSlotStorage && storageCapMetrics ? (
                  <>
                    {' '}
                    /{' '}
                    <span className="text-fg-muted">
                      {storageCapMetrics.isEstimated ? '~' : ''}
                      {storageCapMetrics.maxItemCapacity.toLocaleString()}
                    </span>
                  </>
                ) : totalStationQuota > 0 ? (
                  <>
                    {' '}
                    /{' '}
                    <span className="text-fg-muted">
                      {totalStationQuota.toLocaleString()}
                    </span>
                  </>
                ) : null}
              </span>
              <span className="hidden text-fg-muted sm:inline">
                · 左键详情 · 右键存取
              </span>
            </div>

            <div className="flex items-center gap-2">
              {!isVisitor && onOpenTransfer ? (
                <AppButton
                  size="sm"
                  variant="primary"
                  onClick={() => {
                    onOpenChange(false);
                    onOpenTransfer('withdraw');
                  }}
                >
                  <ArrowUpFromLine className="h-3.5 w-3.5" />
                  <span>批量存取管理</span>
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
          {/* Compact Capacity Strip (matches Backpack WarehouseDialog layout) */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="space-y-1 rounded-[4px] border border-subtle bg-header px-2.5 py-2">
              <div className="flex items-center justify-between gap-2 text-[11.5px] tabular-nums">
                <span className="inline-flex min-w-0 items-center gap-1.5 font-bold text-fg-primary">
                  {isFluidTank ? (
                    <Droplets className="h-3.5 w-3.5 shrink-0 text-sky" />
                  ) : isStation || isOrbital ? (
                    <Radio className="h-3.5 w-3.5 shrink-0 text-sky" />
                  ) : (
                    <Box className="h-3.5 w-3.5 shrink-0 text-sky" />
                  )}
                  <span className="truncate">{containerName}容量</span>
                  {isSlotStorage && stackCount > 1 ? (
                    <StateTag tone="teal">×{stackCount}层</StateTag>
                  ) : null}
                </span>
                <span
                  className={cn(
                    'shrink-0 font-bold',
                    capacityPct >= 98
                      ? 'text-danger'
                      : capacityPct >= 85
                        ? 'text-amber'
                        : 'text-sky',
                  )}
                >
                  {isSlotStorage
                    ? `${storageUsedSlots} / ${storageSlotLimit} 格 (${capacityPct}%)`
                    : `${totalStoredNonSlot.toLocaleString()} / ${totalStationQuota.toLocaleString()} (${capacityPct}%)`}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-[2px] border border-subtle bg-base">
                <div
                  className={cn(
                    'h-full transition-all duration-150',
                    capacityPct >= 98
                      ? 'bg-danger'
                      : capacityPct >= 85
                        ? 'bg-amber'
                        : 'bg-sky',
                  )}
                  style={{ width: `${capacityPct}%` }}
                />
              </div>
              <div className="flex items-center justify-between gap-2 text-[10px] text-fg-muted tabular-nums">
                {isSlotStorage && storageCapMetrics ? (
                  <>
                    <span>
                      总数量{' '}
                      <strong className="text-fg-secondary">
                        {storageCapMetrics.totalStored.toLocaleString()}
                      </strong>{' '}
                      / {storageCapMetrics.isEstimated ? '~' : ''}
                      {storageCapMetrics.maxItemCapacity.toLocaleString()}
                    </span>
                    {storageAutoLimitSlots < storageSlotLimit ? (
                      <span className="text-amber">
                        自动限 {storageAutoLimitSlots} 格 (
                        {storageCapMetrics.isEstimated ? '~' : ''}
                        {storageCapMetrics.autoLimitItemCapacity.toLocaleString()})
                      </span>
                    ) : (
                      <span>同物品合并显示，按堆叠占格</span>
                    )}
                  </>
                ) : (
                  <>
                    <span>共 {storedItems.length} 种在仓物料</span>
                    <span>
                      {isOrbital ? '气巨轨道采集缓冲' : '按物流槽位配额存储'}
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 rounded-[4px] border border-subtle bg-header px-2.5 py-2">
              <div className="space-y-0.5">
                <div className="inline-flex items-center gap-1.5 text-[11.5px] font-bold text-fg-primary">
                  <Backpack className="h-3.5 w-3.5 text-teal" />
                  <span>伊卡洛斯背包</span>
                </div>
                <div className="text-[10.5px] text-fg-muted">
                  {isVisitor
                    ? '当前为只读观摩模式，仅可查看仓内物品详情'
                    : '右键任意格位可直接取出到背包，或点击右侧批量存入'}
                </div>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1 tabular-nums">
                <div
                  className={cn(
                    'text-[13px] font-extrabold',
                    backpackUsedSlots >= backpackSlotLimit
                      ? 'text-danger'
                      : backpackUsedSlots >= backpackSlotLimit - 2
                        ? 'text-amber'
                        : 'text-teal',
                  )}
                >
                  {backpackUsedSlots} / {backpackSlotLimit} 格
                </div>
                {!isVisitor && canDepositIntoContainer && onOpenTransfer ? (
                  <AppButton
                    size="xs"
                    onClick={() => {
                      onOpenChange(false);
                      onOpenTransfer('deposit');
                    }}
                  >
                    <ArrowDownToLine className="h-3 w-3 text-sky" />
                    <span>从背包存入 ({backpackOwnedKinds})</span>
                  </AppButton>
                ) : null}
              </div>
            </div>
          </div>

          {/* Search & Category Filter Row */}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="w-full sm:w-[220px]">
              <SearchFilterInput
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onClear={() => setQuery('')}
                placeholder="搜索仓内物品或代号..."
              />
            </div>

            <div className="flex flex-wrap items-center gap-1">
              {STORAGE_FILTER_OPTIONS.map((opt) => (
                <AppButton
                  key={opt.key}
                  size="xs"
                  active={filter === opt.key}
                  onClick={() => setFilter(opt.key)}
                >
                  <span>{opt.label}</span>
                  {opt.key === 'stored' ? (
                    <span className="ml-0.5 text-[10px] opacity-80 tabular-nums">
                      ({storedItems.length})
                    </span>
                  ) : null}
                </AppButton>
              ))}
            </div>
          </div>

          {/* Icon-Only Inventory Grid (1 Item = 1 Tile, same style as Backpack) */}
          {filteredEntries.length > 0 ? (
            <div className="grid grid-cols-5 gap-2 sm:grid-cols-7 md:grid-cols-8 lg:grid-cols-10">
              {filteredEntries.map(({ item, qty }) => {
                const usedSlots = calcItemSlots(item.id, qty);
                const backpackQty = Math.floor(warehouse[item.id] ?? 0);
                const backpackHeadroom = Math.floor(
                  calcSlotHeadroom(warehouse, item.id, backpackSlotLimit),
                );
                const maxCanTake = Math.min(qty, backpackHeadroom);
                const depositHeadroom = getContainerDepositHeadroom(item.id);
                const maxCanPut = Math.min(backpackQty, depositHeadroom);
                const isFilteredOut = filteredOutItemIds.has(item.id);
                const stackSize = getItemStackSize(item.id);
                const stationQuota = stationQuotaMap.get(item.id);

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
                  menuItems.push({
                    type: 'separator',
                    id: `${item.id}-sep-transfer`,
                  });
                  menuItems.push({
                    type: 'sub',
                    id: `${item.id}-withdraw-sub`,
                    label: '取出到背包',
                    icon: <ArrowUpFromLine className="h-3.5 w-3.5 text-teal" />,
                    shortcut:
                      maxCanTake > 0 ? `可取 ${maxCanTake.toLocaleString()}` : '背包满',
                    disabled: maxCanTake < 1,
                    items: [
                      {
                        id: `${item.id}-take-10`,
                        label: `取出 ×${Math.min(10, maxCanTake)}`,
                        disabled: maxCanTake < 1,
                        onSelect: () =>
                          handleWithdraw(item.id, Math.min(10, maxCanTake)),
                      },
                      {
                        id: `${item.id}-take-50`,
                        label: `取出 ×${Math.min(50, maxCanTake)}`,
                        disabled: maxCanTake < 1,
                        onSelect: () =>
                          handleWithdraw(item.id, Math.min(50, maxCanTake)),
                      },
                      {
                        id: `${item.id}-take-stack`,
                        label: `取出 1 组 (${Math.min(stackSize, maxCanTake)})`,
                        disabled: maxCanTake < 1,
                        onSelect: () =>
                          handleWithdraw(
                            item.id,
                            Math.min(stackSize, maxCanTake),
                          ),
                      },
                      { type: 'separator', id: `${item.id}-take-sep` },
                      {
                        id: `${item.id}-take-all`,
                        label: `全部取出 (${maxCanTake.toLocaleString()})`,
                        disabled: maxCanTake < 1,
                        onSelect: () => handleWithdraw(item.id, maxCanTake),
                      },
                    ],
                  });

                  if (canDepositIntoContainer && backpackQty > 0) {
                    menuItems.push({
                      type: 'sub',
                      id: `${item.id}-deposit-sub`,
                      label: `从背包存入${containerName}`,
                      icon: <ArrowDownToLine className="h-3.5 w-3.5 text-sky" />,
                      shortcut:
                        maxCanPut > 0 ? `可存 ${maxCanPut.toLocaleString()}` : '已满',
                      disabled: maxCanPut < 1,
                      items: [
                        {
                          id: `${item.id}-put-10`,
                          label: `存入 ×${Math.min(10, maxCanPut)}`,
                          disabled: maxCanPut < 1,
                          onSelect: () =>
                            handleDeposit(item.id, Math.min(10, maxCanPut)),
                        },
                        {
                          id: `${item.id}-put-stack`,
                          label: `存入 1 组 (${Math.min(stackSize, maxCanPut)})`,
                          disabled: maxCanPut < 1,
                          onSelect: () =>
                            handleDeposit(
                              item.id,
                              Math.min(stackSize, maxCanPut),
                            ),
                        },
                        { type: 'separator', id: `${item.id}-put-sep` },
                        {
                          id: `${item.id}-put-all`,
                          label: `全部存入 (${maxCanPut.toLocaleString()})`,
                          disabled: maxCanPut < 1,
                          onSelect: () => handleDeposit(item.id, maxCanPut),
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
                        {stackSize}/格
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-fg-secondary">
                      <span>
                        {isFluidTank ? '罐内' : '仓内'}{' '}
                        <strong className="text-sky">
                          {qty.toLocaleString()}
                        </strong>
                        {isSlotStorage
                          ? ` (${usedSlots}格)`
                          : stationQuota
                            ? ` / ${stationQuota.toLocaleString()}`
                            : ''}
                      </span>
                      <span className="text-teal">
                        背包 {backpackQty.toLocaleString()}
                      </span>
                      {isFilteredOut ? (
                        <span className="text-teal">出口过滤</span>
                      ) : null}
                    </div>
                    <div className="border-t border-subtle pt-1 text-[10px] text-fg-muted">
                      {isVisitor
                        ? '左键查看详情'
                        : '左键详情 · 右键取出/存入'}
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
                          aria-label={`${item.name} ${qty}`}
                          className={cn(
                            'group relative flex aspect-square w-full cursor-pointer items-center justify-center rounded-[3px] border bg-header transition-colors hover:bg-cell',
                            isFilteredOut
                              ? 'border-teal/70 hover:border-teal'
                              : 'border-subtle hover:border-sky',
                          )}
                        >
                          {isFilteredOut ? (
                            <span className="pointer-events-none absolute left-1 top-1 rounded-[2px] border border-teal/60 bg-teal-soft px-1 text-[9px] font-bold leading-tight text-teal">
                              滤
                            </span>
                          ) : null}

                          <GameIcon
                            kind="item"
                            id={item.id}
                            size={38}
                            alt={item.name}
                            fallbackCode={item.shortCode}
                            fallbackTone={item.tone}
                            className="transition-transform duration-100 group-hover:scale-105"
                          />

                          <span className="pointer-events-none absolute bottom-1 right-1 rounded-[2px] bg-panel/90 px-1 py-[0.5px] text-[11px] font-extrabold leading-none text-fg-primary tabular-nums">
                            {formatCompactCount(qty)}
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
                  ? `仓内未找到匹配 “${query}” 的物料`
                  : filter !== 'stored'
                    ? '当前分类下仓内暂无物料'
                    : `该${containerName}目前为空，请接入上游传送带或从背包存入物料`}
              </div>
              {filter !== 'stored' && !query.trim() ? (
                <AppButton size="xs" onClick={() => setFilter('stored')}>
                  查看仓内全部
                </AppButton>
              ) : !isVisitor &&
                canDepositIntoContainer &&
                onOpenTransfer &&
                !query.trim() ? (
                <AppButton
                  size="xs"
                  variant="primary"
                  onClick={() => {
                    onOpenChange(false);
                    onOpenTransfer('deposit');
                  }}
                >
                  <ArrowDownToLine className="h-3.5 w-3.5" />
                  <span>从背包存入物品</span>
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
      />
    </>
  );
}
