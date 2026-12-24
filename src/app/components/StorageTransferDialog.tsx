import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Backpack,
  Box,
  Droplets,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  AppButton,
  AppDialog,
  AppInput,
  GameIcon,
  StateTag,
  toast,
  useConfirm,
} from '@/components/ui';
import {
  ITEMS_BY_ID,
  ITEMS_LIST,
  calcSlotHeadroom,
  calcStorageCapacityMetrics,
  getItemStackSize,
  canSingleItemStorageAccept,
  getSingleItemStorageAssignment,
  getStorageSlotsPerStack,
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

export interface StorageTransferDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  nodeId: string;
  nodeLabel: string;
  initialTab?: 'withdraw' | 'deposit';
}

type TransferTab = 'withdraw' | 'deposit';

export function StorageTransferDialog({
  open,
  onOpenChange,
  nodeId,
  nodeLabel,
  initialTab = 'withdraw',
}: StorageTransferDialogProps) {
  const [tab, setTab] = useState<TransferTab>(initialTab);
  const [customAmounts, setCustomAmounts] = useState<Record<string, string>>({});

  useEffect(() => {
    if (open) {
      setTab(initialTab);
    }
  }, [initialTab, open]);

  const confirm = useConfirm();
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

  const isFluidTank = targetNode?.data.buildingId === 'fluid_tank';
  const isStorageMini = targetNode?.data.buildingId === 'storage_mini';
  const isStorageMk2 = targetNode?.data.buildingId === 'storage_mk2';
  const containerName = isFluidTank
    ? '储液罐'
    : isStorageMini
      ? '小储仓'
      : isStorageMk2
        ? '大型储物仓'
        : '储物仓';

  const storageEntries = useMemo(() => {
    return (runtime?.storageSummary ?? [])
      .filter((e) => Math.floor(e.amount) > 0)
      .sort((a, b) => b.amount - a.amount);
  }, [runtime?.storageSummary]);

  const backpackEntries = useMemo(() => {
    const list = ITEMS_LIST.map((item) => ({
      itemId: item.id,
      amount: Math.floor(warehouse[item.id] ?? 0),
      isFluid: item.state === 'fluid',
    })).filter((e) => e.amount > 0);

    if (isFluidTank) {
      // Float fluids to the top when transferring into a fluid tank
      list.sort((a, b) => Number(b.isFluid) - Number(a.isFluid));
    }
    return list;
  }, [isFluidTank, warehouse]);

  const depositableCount = useMemo(
    () =>
      isFluidTank
        ? backpackEntries.filter((e) => e.isFluid).length
        : backpackEntries.length,
    [backpackEntries, isFluidTank],
  );

  const storageUsedSlots = runtime?.storageUsedSlots ?? 0;
  const stackCount = Math.max(1, targetNode?.data.stackCount || 1);
  const fallbackSlotLimit = targetNode
    ? getStorageSlotsPerStack(targetNode.data.buildingId) * stackCount
    : isFluidTank
      ? 50
      : 30;
  const storageSlotLimit = targetNode
    ? fallbackSlotLimit
    : (runtime?.storageSlotLimit ?? fallbackSlotLimit);
  const storageAutoLimitSlots = targetNode
    ? Math.max(
        1,
        Math.round(storageSlotLimit * (targetNode.data.storageLimitRatio ?? 1)),
      )
    : (runtime?.storageAutoLimitSlots ?? storageSlotLimit);
  const firstConfiguredOutFilter: ItemId | null = (() => {
    if (targetNode?.data.portOutFilters) {
      for (const f of Object.values(targetNode.data.portOutFilters)) {
        if (f) return f;
      }
    }
    return targetNode?.data.storageOutFilter ?? null;
  })();
  const storageRefItemId: ItemId | null =
    storageEntries[0]?.itemId ?? firstConfiguredOutFilter ?? null;
  const storageCapMetrics = calcStorageCapacityMetrics(
    runtime?.storageSummary,
    storageSlotLimit,
    storageAutoLimitSlots,
    storageRefItemId,
  );

  const storageMap = useMemo(() => {
    const map: Partial<Record<ItemId, number>> = {};
    for (const entry of runtime?.storageSummary ?? []) {
      map[entry.itemId] = entry.amount;
    }
    return map;
  }, [runtime?.storageSummary]);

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
        description: `当前背包上限 ${backpackSlotLimit} 格，请先销毁或存入部分物品。`,
      });
      return;
    }
    const actual = Math.min(Math.floor(amount), headroom);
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
      description: `取出数量 ×${actual}`,
    });
  };

  const handleDeposit = (itemId: ItemId, amount: number) => {
    if (isVisitor) {
      toast.warning('只读观摩模式不可存取物品');
      return;
    }
    const item = ITEMS_BY_ID[itemId];
    if (isFluidTank && item.state !== 'fluid') {
      toast.warning('储液罐仅允许存入流体物品', {
        description: `${item.name} 为固体物料，无法存入储液罐。`,
      });
      return;
    }
    if (
      isStorageMini &&
      !canSingleItemStorageAccept(
        storageMap,
        getSingleItemStorageAssignment(targetNode?.data),
        itemId,
      )
    ) {
      toast.warning('小储仓只放一种物品', {
        description: '请先取出仓内的其他物品，或在右侧面板改选箱间配送物品。',
      });
      return;
    }
    const storageHeadroom = Math.floor(
      calcSlotHeadroom(storageMap, itemId, storageSlotLimit),
    );
    if (storageHeadroom <= 0) {
      toast.warning(`该${containerName}格位已满，无法继续存入`);
      return;
    }
    const have = Math.floor(warehouse[itemId] ?? 0);
    const actual = Math.min(Math.floor(amount), have, storageHeadroom);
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
      description: `存入数量 ×${actual}`,
    });
  };

  const handleDiscardBackpack = (itemId: ItemId, availableAmount: number) => {
    if (isVisitor || availableAmount <= 0) return;
    const item = ITEMS_BY_ID[itemId];
    void confirm({
      title: 'DISCARD ITEM',
      subtitle: '销毁背包物品',
      tone: 'danger',
      confirmText: `确认销毁 (${availableAmount.toLocaleString()})`,
      message: (
        <span>
          确定要永久销毁背包中全部{' '}
          <strong className="text-fg-primary">{item.name}</strong>（共{' '}
          <strong className="text-danger tabular-nums">
            {availableAmount.toLocaleString()}
          </strong>{' '}
          个）以释放背包格位吗？
        </span>
      ),
    }).then((ok) => {
      if (!ok) return;
      const latestHave = Math.floor(
        useRuntimeStore.getState().global.warehouse[itemId] ?? 0,
      );
      const actual = Math.min(availableAmount, latestHave);
      if (actual <= 0) return;
      engineClient.send({
        type: 'DISCARD_BACKPACK_ITEM',
        itemId,
        amount: actual,
      });
      useRuntimeStore.getState().applyOptimisticWarehouseDelta({
        [itemId]: -actual,
      });
      toast.warning(`已销毁背包中的 ${item.name} ×${actual.toLocaleString()}`, {
        description: '对应背包格位已立即释放。',
      });
    });
  };

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title={isFluidTank ? 'FLUID TANK TRANSFER' : 'STORAGE TRANSFER'}
      subtitle={`${nodeLabel} · ${containerName}存取`}
      size="lg"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <span className="text-[12px] text-fg-muted">
            {isFluidTank
              ? '储液罐仅限流体存取；取出多余副产物后可在背包页签直接销毁腾格'
              : '从储物仓取出到背包后可用于建造与手搓；多余物品可在背包页签直接销毁'}
          </span>
          <AppButton size="sm" onClick={() => onOpenChange(false)}>
            关闭
          </AppButton>
        </div>
      }
    >
      <div className="space-y-3.5">
        {/* Capacity Summary Strip */}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div className="flex items-center justify-between gap-2 rounded-[3px] border border-subtle bg-header px-3 py-2 tabular-nums">
            <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-fg-primary">
              {isFluidTank ? (
                <Droplets className="h-4 w-4 text-sky" />
              ) : (
                <Box className="h-4 w-4 text-sky" />
              )}
              <span>当前{containerName}</span>
              {stackCount > 1 ? (
                <StateTag tone="teal">×{stackCount}层</StateTag>
              ) : null}
            </span>
            <div className="text-right">
              <div className="text-[12.5px] font-bold text-sky">
                {storageCapMetrics.totalStored.toLocaleString()} /{' '}
                {storageCapMetrics.isEstimated ? '~' : ''}
                {storageCapMetrics.maxItemCapacity.toLocaleString()}
              </div>
              <div className="text-[10.5px] text-fg-muted">
                {storageUsedSlots} / {storageSlotLimit} 格
                {storageAutoLimitSlots < storageSlotLimit ? (
                  <span className="ml-1 text-amber">
                    (自动限 {storageAutoLimitSlots} 格 /{' '}
                    {storageCapMetrics.isEstimated ? '~' : ''}
                    {storageCapMetrics.autoLimitItemCapacity.toLocaleString()})
                  </span>
                ) : null}
              </div>
            </div>
          </div>

          <div
            className={cn(
              'flex items-center justify-between gap-2 rounded-[3px] border bg-header px-3 py-2 tabular-nums',
              backpackUsedSlots >= backpackSlotLimit
                ? 'border-danger/60'
                : 'border-subtle',
            )}
          >
            <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-fg-primary">
              <Backpack className="h-4 w-4 text-teal" />
              <span>伊卡洛斯背包</span>
            </span>
            <span
              className={cn(
                'text-[12.5px] font-bold',
                backpackUsedSlots >= backpackSlotLimit
                  ? 'text-danger'
                  : backpackUsedSlots >= backpackSlotLimit - 2
                    ? 'text-amber'
                    : 'text-teal',
              )}
            >
              {backpackUsedSlots} / {backpackSlotLimit} 格
            </span>
          </div>
        </div>

        {/* Mode Switch */}
        <div className="grid grid-cols-2 gap-2">
          <AppButton
            size="sm"
            active={tab === 'withdraw'}
            onClick={() => setTab('withdraw')}
            className="w-full"
          >
            <ArrowUpFromLine className="h-3.5 w-3.5 text-teal" />
            <span>
              从{containerName}取出 → 背包 ({storageEntries.length})
            </span>
          </AppButton>
          <AppButton
            size="sm"
            active={tab === 'deposit'}
            onClick={() => setTab('deposit')}
            className="w-full"
          >
            <ArrowDownToLine className="h-3.5 w-3.5 text-sky" />
            <span>
              从背包存入 → {containerName} ({depositableCount}
              {isFluidTank ? `/${backpackEntries.length}` : ''})
            </span>
          </AppButton>
        </div>

        {/* Transfer List */}
        {tab === 'withdraw' ? (
          storageEntries.length > 0 ? (
            <div className="space-y-2">
              {storageEntries.map((entry) => {
                const item = ITEMS_BY_ID[entry.itemId];
                const stored = Math.floor(entry.amount);
                const stackSize = getItemStackSize(entry.itemId);
                const headroom = Math.floor(
                  calcSlotHeadroom(warehouse, entry.itemId, backpackSlotLimit),
                );
                const maxCanTake = Math.min(stored, headroom);
                const customVal = customAmounts[`w-${entry.itemId}`] ?? '';
                const parsedCustom = Math.max(
                  1,
                  Math.min(maxCanTake, Math.floor(Number(customVal) || 0)),
                );

                return (
                  <div
                    key={entry.itemId}
                    className="space-y-2 rounded-[3px] border border-subtle border-l-2 border-l-teal bg-header p-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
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
                            <StateTag tone="blue">{stackSize}/格</StateTag>
                            {item.state === 'fluid' ? (
                              <StateTag tone="blue">流体</StateTag>
                            ) : null}
                          </div>
                          <div className="text-[12px] text-fg-secondary tabular-nums">
                            {isFluidTank ? '罐内' : '仓内'}{' '}
                            <strong className="text-sky">{stored}</strong> ·
                            背包当前{' '}
                            <strong className="text-teal">
                              {Math.floor(warehouse[entry.itemId] ?? 0)}
                            </strong>
                            （可再装 {headroom}）
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <AppButton
                          size="xs"
                          disabled={isVisitor || maxCanTake < 1}
                          onClick={() =>
                            handleWithdraw(
                              entry.itemId,
                              Math.min(10, maxCanTake),
                            )
                          }
                        >
                          取 10
                        </AppButton>
                        <AppButton
                          size="xs"
                          disabled={isVisitor || maxCanTake < 1}
                          onClick={() =>
                            handleWithdraw(
                              entry.itemId,
                              Math.min(50, maxCanTake),
                            )
                          }
                        >
                          取 50
                        </AppButton>
                        <AppButton
                          size="xs"
                          disabled={isVisitor || maxCanTake < 1}
                          onClick={() =>
                            handleWithdraw(
                              entry.itemId,
                              Math.min(stackSize, maxCanTake),
                            )
                          }
                        >
                          取 1 组
                        </AppButton>
                        <AppButton
                          size="xs"
                          variant="primary"
                          disabled={isVisitor || maxCanTake < 1}
                          onClick={() =>
                            handleWithdraw(entry.itemId, maxCanTake)
                          }
                        >
                          全取 ({maxCanTake})
                        </AppButton>
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-1.5 border-t border-subtle pt-1.5">
                      <span className="text-[11.5px] text-fg-muted">
                        自定义数量：
                      </span>
                      <div className="w-[100px]">
                        <AppInput
                          type="number"
                          min={1}
                          max={Math.max(1, maxCanTake)}
                          placeholder={`1~${maxCanTake}`}
                          disabled={isVisitor || maxCanTake < 1}
                          value={customVal}
                          onChange={(e) =>
                            setCustomAmounts((prev) => ({
                              ...prev,
                              [`w-${entry.itemId}`]: e.target.value,
                            }))
                          }
                        />
                      </div>
                      <AppButton
                        size="xs"
                        disabled={
                          isVisitor ||
                          maxCanTake < 1 ||
                          !(Number(customVal) > 0)
                        }
                        onClick={() => {
                          handleWithdraw(entry.itemId, parsedCustom);
                          setCustomAmounts((prev) => ({
                            ...prev,
                            [`w-${entry.itemId}`]: '',
                          }));
                        }}
                      >
                        取出
                      </AppButton>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="rounded-[3px] border border-subtle bg-header py-8 text-center text-[13px] text-fg-muted">
              该{containerName}目前为空，请先将上游产线传送带接入{containerName}入口。
            </div>
          )
        ) : backpackEntries.length > 0 ? (
          <div className="space-y-2">
            {isFluidTank ? (
              <div className="flex items-center gap-2 rounded-[3px] border border-sky/40 bg-sky-soft px-2.5 py-1.5 text-[11.5px] text-sky">
                <Droplets className="h-3.5 w-3.5 shrink-0" />
                <span>
                  储液罐仅支持存入<strong>流体</strong>物料（固体物品无法存入，但可直接点击 [销毁] 释放背包格位）。
                </span>
              </div>
            ) : null}
            {backpackEntries.map((entry) => {
              const item = ITEMS_BY_ID[entry.itemId];
              const stackSize = getItemStackSize(entry.itemId);
              const allowedInContainer = !isFluidTank || item.state === 'fluid';
              const storageHeadroom = allowedInContainer
                ? Math.floor(
                    calcSlotHeadroom(storageMap, entry.itemId, storageSlotLimit),
                  )
                : 0;
              const maxCanPut = Math.min(entry.amount, storageHeadroom);

              return (
                <div
                  key={entry.itemId}
                  className={cn(
                    'flex flex-wrap items-center justify-between gap-2 rounded-[3px] border border-subtle border-l-2 bg-header p-2.5',
                    allowedInContainer
                      ? 'border-l-sky'
                      : 'border-l-subtle opacity-80',
                  )}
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
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-[13.5px] font-bold text-fg-primary">
                          {item.name}
                        </span>
                        <StateTag tone={item.state === 'fluid' ? 'blue' : 'muted'}>
                          {item.state === 'fluid' ? '流体' : '固体'} · {stackSize}/格
                        </StateTag>
                        {!allowedInContainer ? (
                          <StateTag tone="orange">仅限流体</StateTag>
                        ) : null}
                      </div>
                      <div className="text-[12px] text-fg-secondary tabular-nums">
                        背包拥有{' '}
                        <strong className="text-teal">{entry.amount}</strong>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <AppButton
                      size="xs"
                      disabled={isVisitor || !allowedInContainer || maxCanPut < 1}
                      onClick={() =>
                        handleDeposit(entry.itemId, Math.min(10, maxCanPut))
                      }
                    >
                      存 10
                    </AppButton>
                    <AppButton
                      size="xs"
                      disabled={isVisitor || !allowedInContainer || maxCanPut < 1}
                      onClick={() =>
                        handleDeposit(entry.itemId, Math.min(50, maxCanPut))
                      }
                    >
                      存 50
                    </AppButton>
                    <AppButton
                      size="xs"
                      disabled={isVisitor || !allowedInContainer || maxCanPut < 1}
                      onClick={() =>
                        handleDeposit(
                          entry.itemId,
                          Math.min(stackSize, maxCanPut),
                        )
                      }
                    >
                      存 1 组
                    </AppButton>
                    <AppButton
                      size="xs"
                      variant="primary"
                      disabled={isVisitor || !allowedInContainer || maxCanPut < 1}
                      onClick={() => handleDeposit(entry.itemId, maxCanPut)}
                    >
                      全存 ({maxCanPut})
                    </AppButton>
                    <AppButton
                      size="xs"
                      variant="danger"
                      disabled={isVisitor || entry.amount < 1}
                      onClick={() =>
                        handleDiscardBackpack(entry.itemId, entry.amount)
                      }
                      title={`销毁背包中全部 ${item.name}`}
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>销毁</span>
                    </AppButton>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="rounded-[3px] border border-subtle bg-header py-8 text-center text-[13px] text-fg-muted">
            背包当前为空。
          </div>
        )}
      </div>
    </AppDialog>
  );
}
