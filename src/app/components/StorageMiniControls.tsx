import { ArrowUpFromLine, LayoutGrid } from 'lucide-react';
import { useMemo } from 'react';
import {
  AppButton,
  AppSelect,
  HelpHint,
  KvRow,
  NumberStepper,
  StateTag,
  type AppSelectOption,
} from '@/components/ui';
import { isStorageBoxBuilding } from '@/data/buildings';
import {
  getItemStackSize,
  ITEMS_BY_ID,
  ITEMS_LIST,
  STORAGE_MINI_SLOTS,
  type ItemId,
} from '@/data/items';
import {
  transferFromStorageToBackpack,
  trySetStorageBotCount,
  tryUpdateNodeConfig,
} from '@/services/factoryActions';
import { useAuthStore, useGraphStore, useNodeRuntime, useRuntimeStore } from '@/stores';
import type { BoxLogisticsMode, FactoryNodeData } from '@/types';

const AUTO_ITEM_VALUE = '__none__';

const MODE_OPTIONS: Array<{ mode: BoxLogisticsMode; label: string }> = [
  { mode: 'none', label: '关闭' },
  { mode: 'demand', label: '接收补货' },
  { mode: 'supply', label: '对外供货' },
];

/** Proliferators first: feeding spray coaters is what this box is mostly for. */
const ITEM_OPTIONS: AppSelectOption[] = [
  { value: AUTO_ITEM_VALUE, label: '自动（先放进来的那种）' },
  ...[...ITEMS_LIST]
    .sort((a, b) => Number(Boolean(b.proliferatorTier)) - Number(Boolean(a.proliferatorTier)))
    .map((item) => ({ value: item.id, label: item.name, code: item.shortCode })),
];

/** Inspector controls for storage_mini: one item setting shared by the intake lock and box-to-box delivery. */
export function StorageMiniControls({
  nodeId,
  data,
  onOpenContents,
  onOpenTransfer,
}: {
  nodeId: string;
  data: FactoryNodeData;
  onOpenContents: () => void;
  onOpenTransfer: () => void;
}) {
  const runtime = useNodeRuntime(nodeId);
  const isVisitor = useAuthStore((s) => s.visitorMode.active);
  const backpackBots = useRuntimeStore((s) =>
    Math.floor(s.global.warehouse.logistics_bot ?? 0),
  );
  const nodes = useGraphStore((s) => s.graphs[s.activeBoardId]?.nodes);

  const mode = data.boxLogisticsMode ?? 'none';
  const assignedItemId = data.boxLogisticsItem ?? null;
  const assignedItem = assignedItemId ? ITEMS_BY_ID[assignedItemId] : null;
  const botCount = runtime?.botCount ?? data.botCount ?? 0;
  const strandedEntry = assignedItemId
    ? runtime?.storageSummary?.find(
        (e) => e.itemId !== assignedItemId && Math.floor(e.amount) > 0,
      )
    : undefined;

  const partnerIds = useMemo(() => {
    if (mode === 'none' || !assignedItemId) return [];
    const partnerMode: BoxLogisticsMode = mode === 'demand' ? 'supply' : 'demand';
    return (nodes ?? [])
      .filter(
        (n) =>
          n.id !== nodeId &&
          isStorageBoxBuilding(n.data.buildingId) &&
          n.data.boxLogisticsMode === partnerMode &&
          n.data.boxLogisticsItem === assignedItemId,
      )
      .map((n) => n.id);
  }, [assignedItemId, mode, nodeId, nodes]);
  const partnerBots = useRuntimeStore((s) =>
    partnerIds.reduce((sum, id) => sum + (s.nodesById[id]?.botCount ?? 0), 0),
  );

  const partnerName = mode === 'demand' ? '供货仓' : '收货仓';
  const deliveryIssue =
    mode === 'none'
      ? null
      : !assignedItem
        ? '先选好存放物品，配送才会开始'
        : partnerIds.length === 0
          ? mode === 'demand'
            ? `本星球没有仓在供应${assignedItem.name}，请在供货仓开启「箱间供应」并选它`
            : `本星球没有仓在接收${assignedItem.name}`
          : partnerBots + botCount <= 0
            ? `${partnerName}和本仓都没有配送运输机，任意一边装上即可`
            : null;

  return (
    <div className="space-y-2 border-t border-subtle pt-2">
      <div className="grid grid-cols-2 gap-1.5">
        <AppButton size="sm" onClick={onOpenContents} className="w-full">
          <LayoutGrid className="h-3.5 w-3.5 text-sky" />
          <span>查看仓内内容</span>
        </AppButton>
        <AppButton
          size="sm"
          variant="primary"
          disabled={isVisitor}
          onClick={onOpenTransfer}
          className="w-full"
        >
          <ArrowUpFromLine className="h-3.5 w-3.5" />
          <span>存取背包</span>
        </AppButton>
      </div>

      <div className="space-y-1">
        <div className="flex items-center justify-between text-[11px]">
          <span className="inline-flex items-center gap-1 font-semibold text-fg-primary">
            <span>存放物品</span>
            <HelpHint
              title="存放物品"
              content="小储仓只放一种物品。选定后只收这种，配送也按它补货。"
            />
          </span>
          <span className="text-[10px] text-fg-muted tabular-nums">
            {assignedItemId
              ? `最多 ${(STORAGE_MINI_SLOTS * getItemStackSize(assignedItemId)).toLocaleString()}`
              : `${STORAGE_MINI_SLOTS} 格`}
          </span>
        </div>
        <AppSelect
          value={assignedItemId ?? AUTO_ITEM_VALUE}
          options={ITEM_OPTIONS}
          disabled={isVisitor}
          onValueChange={(val) =>
            tryUpdateNodeConfig(nodeId, {
              boxLogisticsItem: val === AUTO_ITEM_VALUE ? null : (val as ItemId),
            })
          }
          ariaLabel="小储仓存放物品"
          className="h-7 text-[11.5px]"
        />
        {strandedEntry ? (
          <div className="flex items-center justify-between gap-2 border-l-2 border-amber bg-amber-soft px-2 py-1 text-[10.5px] text-amber">
            <span>
              仓内还有 {ITEMS_BY_ID[strandedEntry.itemId].name}{' '}
              {Math.floor(strandedEntry.amount)}，清空后才收新物品
            </span>
            <AppButton
              size="xs"
              className="shrink-0 whitespace-nowrap"
              disabled={isVisitor}
              onClick={() =>
                transferFromStorageToBackpack(
                  nodeId,
                  strandedEntry.itemId,
                  Math.floor(strandedEntry.amount),
                )
              }
            >
              取回背包
            </AppButton>
          </div>
        ) : null}
      </div>

      <div className="space-y-1.5 rounded-[3px] border border-subtle bg-panel px-2 py-2">
        <div className="flex items-center justify-between text-[11px]">
          <span className="inline-flex items-center gap-1 font-semibold text-fg-primary">
            <span>同星箱间配送</span>
            <HelpHint
              title="箱间配送"
              content="同一星球上，供货仓和收货仓任意一边装了配送运输机（30/m·架），就会自动把物品飞运过来。"
            />
          </span>
          <StateTag tone={mode === 'supply' ? 'teal' : mode === 'demand' ? 'blue' : 'muted'}>
            {mode === 'supply' ? 'SUPPLY' : mode === 'demand' ? 'DEMAND' : 'OFF'}
          </StateTag>
        </div>
        <div className="grid grid-cols-3 gap-1">
          {MODE_OPTIONS.map((opt) => (
            <AppButton
              key={opt.mode}
              size="xs"
              active={mode === opt.mode}
              disabled={isVisitor}
              onClick={() => tryUpdateNodeConfig(nodeId, { boxLogisticsMode: opt.mode })}
              className="px-1 text-[10px]"
            >
              {opt.label}
            </AppButton>
          ))}
        </div>
        {mode !== 'none' ? (
          <>
            {deliveryIssue ? (
              <div className="text-[10.5px] text-amber">{deliveryIssue}</div>
            ) : (
              <KvRow
                label={partnerName}
                value={`${partnerIds.length} 个 · 配送机 ${partnerBots} 架`}
                tone="teal"
              />
            )}
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-fg-secondary">
                本仓配送机
                <span className="ml-1 whitespace-nowrap text-[10px] text-fg-muted tabular-nums">
                  可不装 · 包内 {backpackBots}
                </span>
              </span>
              <NumberStepper
                value={botCount}
                min={0}
                max={10}
                disabled={isVisitor}
                onChange={(next) => trySetStorageBotCount(nodeId, next)}
              />
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
