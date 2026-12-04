import { ArrowDownToLine, ArrowUpFromLine, Backpack, Box } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  AppButton,
  AppDialog,
  AppInput,
  GameIcon,
  StateTag,
  toast,
} from '@/components/ui';
import {
  BACKPACK_SLOT_LIMIT,
  ITEMS_BY_ID,
  ITEMS_LIST,
  calcSlotHeadroom,
  getItemStackSize,
  type ItemId,
} from '@/data/items';
import { cn } from '@/lib/cn';
import {
  transferFromBackpackToStorage,
  transferFromStorageToBackpack,
} from '@/services/factoryActions';
import { useAuthStore, useNodeRuntime, useRuntimeStore } from '@/stores';

export interface StorageTransferDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  nodeId: string;
  nodeLabel: string;
}

type TransferTab = 'withdraw' | 'deposit';

export function StorageTransferDialog({
  open,
  onOpenChange,
  nodeId,
  nodeLabel,
}: StorageTransferDialogProps) {
  const [tab, setTab] = useState<TransferTab>('withdraw');
  const [customAmounts, setCustomAmounts] = useState<Record<string, string>>({});

  const runtime = useNodeRuntime(nodeId);
  const warehouse = useRuntimeStore((s) => s.global.warehouse);
  const backpackUsedSlots = useRuntimeStore((s) => s.global.backpackUsedSlots);
  const backpackSlotLimit = useRuntimeStore((s) => s.global.backpackSlotLimit);
  const isVisitor = useAuthStore((s) => s.visitorMode.active);

  const storageEntries = useMemo(() => {
    return (runtime?.storageSummary ?? [])
      .filter((e) => Math.floor(e.amount) > 0)
      .sort((a, b) => b.amount - a.amount);
  }, [runtime?.storageSummary]);

  const backpackEntries = useMemo(() => {
    return ITEMS_LIST.map((item) => ({
      itemId: item.id,
      amount: Math.floor(warehouse[item.id] ?? 0),
    })).filter((e) => e.amount > 0);
  }, [warehouse]);

  const storageUsedSlots = runtime?.storageUsedSlots ?? 0;
  const storageSlotLimit = runtime?.storageSlotLimit ?? 20;
  const storageAutoLimitSlots = runtime?.storageAutoLimitSlots ?? storageSlotLimit;

  const storageMap = useMemo(() => {
    const map: Partial<Record<ItemId, number>> = {};
    for (const entry of runtime?.storageSummary ?? []) {
      map[entry.itemId] = entry.amount;
    }
    return map;
  }, [runtime?.storageSummary]);

  const handleWithdraw = (itemId: ItemId, amount: number) => {
    const item = ITEMS_BY_ID[itemId];
    if (transferFromStorageToBackpack(nodeId, itemId, amount)) {
      toast.success(`已取出 ${item.name} 到背包`, {
        description: `请求数量 ×${Math.floor(amount)}`,
      });
    }
  };

  const handleDeposit = (itemId: ItemId, amount: number) => {
    const item = ITEMS_BY_ID[itemId];
    const storageHeadroom = Math.floor(
      calcSlotHeadroom(storageMap, itemId, storageSlotLimit),
    );
    if (storageHeadroom <= 0) {
      toast.warning('该储物仓格位已满，无法继续存入');
      return;
    }
    const actual = Math.min(Math.floor(amount), storageHeadroom);
    if (transferFromBackpackToStorage(nodeId, itemId, actual)) {
      toast.success(`已存入 ${item.name} 到储物仓`, {
        description: `存入数量 ×${actual}`,
      });
    }
  };

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title="STORAGE TRANSFER"
      subtitle={`${nodeLabel} · 存取物品`}
      size="lg"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <span className="text-[12px] text-fg-muted">
            从储物仓取出到背包后，即可用于建造设施与手搓合成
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
              <Box className="h-4 w-4 text-sky" />
              <span>当前储物仓</span>
            </span>
            <span className="text-[12.5px] font-bold text-sky">
              {storageUsedSlots} / {storageSlotLimit} 格
              {storageAutoLimitSlots < storageSlotLimit ? (
                <span className="ml-1 text-[11px] text-amber">
                  (自动限 {storageAutoLimitSlots} 格)
                </span>
              ) : null}
            </span>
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
            <span>从储物仓取出 → 背包 ({storageEntries.length})</span>
          </AppButton>
          <AppButton
            size="sm"
            active={tab === 'deposit'}
            onClick={() => setTab('deposit')}
            className="w-full"
          >
            <ArrowDownToLine className="h-3.5 w-3.5 text-sky" />
            <span>从背包存入 → 储物仓 ({backpackEntries.length})</span>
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
                  calcSlotHeadroom(warehouse, entry.itemId, BACKPACK_SLOT_LIMIT),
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
                          </div>
                          <div className="text-[12px] text-fg-secondary tabular-nums">
                            仓内 <strong className="text-sky">{stored}</strong> ·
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
                            handleWithdraw(entry.itemId, Math.min(10, maxCanTake))
                          }
                        >
                          取 10
                        </AppButton>
                        <AppButton
                          size="xs"
                          disabled={isVisitor || maxCanTake < 1}
                          onClick={() =>
                            handleWithdraw(entry.itemId, Math.min(50, maxCanTake))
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
                          onClick={() => handleWithdraw(entry.itemId, maxCanTake)}
                        >
                          全取 ({maxCanTake})
                        </AppButton>
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-1.5 border-t border-subtle pt-1.5">
                      <span className="text-[11.5px] text-fg-muted">自定义数量：</span>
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
              该储物仓目前为空，请先将上游产线传送带接入储物仓入口。
            </div>
          )
        ) : backpackEntries.length > 0 ? (
          <div className="space-y-2">
            {backpackEntries.map((entry) => {
              const item = ITEMS_BY_ID[entry.itemId];
              const stackSize = getItemStackSize(entry.itemId);
              const storageHeadroom = Math.floor(
                calcSlotHeadroom(storageMap, entry.itemId, storageSlotLimit),
              );
              const maxCanPut = Math.min(entry.amount, storageHeadroom);

              return (
                <div
                  key={entry.itemId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-[3px] border border-subtle border-l-2 border-l-sky bg-header p-2.5"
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
                        <span className="truncate text-[13.5px] font-bold text-fg-primary">
                          {item.name}
                        </span>
                        <StateTag tone="muted">{stackSize}/格</StateTag>
                      </div>
                      <div className="text-[12px] text-fg-secondary tabular-nums">
                        背包拥有 <strong className="text-teal">{entry.amount}</strong>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <AppButton
                      size="xs"
                      disabled={isVisitor || maxCanPut < 1}
                      onClick={() =>
                        handleDeposit(entry.itemId, Math.min(10, maxCanPut))
                      }
                    >
                      存 10
                    </AppButton>
                    <AppButton
                      size="xs"
                      disabled={isVisitor || maxCanPut < 1}
                      onClick={() =>
                        handleDeposit(entry.itemId, Math.min(50, maxCanPut))
                      }
                    >
                      存 50
                    </AppButton>
                    <AppButton
                      size="xs"
                      disabled={isVisitor || maxCanPut < 1}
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
                      disabled={isVisitor || maxCanPut < 1}
                      onClick={() => handleDeposit(entry.itemId, maxCanPut)}
                    >
                      全存 ({maxCanPut})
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
