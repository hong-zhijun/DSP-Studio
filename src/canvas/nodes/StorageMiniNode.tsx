import { useUpdateNodeInternals, type Node, type NodeProps } from '@xyflow/react';
import { ArrowUpFromLine, Copy, LayoutGrid, RotateCw, Trash2 } from 'lucide-react';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { StorageContentsDialog } from '@/app/components/StorageContentsDialog';
import { StorageTransferDialog } from '@/app/components/StorageTransferDialog';
import {
  AppContextMenu,
  GameIcon,
  SegmentedBar,
  toast,
  type AppMenuEntry,
} from '@/components/ui';
import { getPrimaryStoredItemId, ITEMS_BY_ID } from '@/data/items';
import { cn } from '@/lib/cn';
import {
  demolishNodeWithRefund,
  tryBatchRotateNodes,
  tryDuplicateNode,
} from '@/services/factoryActions';
import { useAuthStore, useGraphStore, useNodeRuntime } from '@/stores';
import type { FactoryNodeData } from '@/types';
import { EngineeringHandle } from '../components/EngineeringHandle';
import { estimateNodeSize } from '../layoutCollision';
import { getRotationSpec, normalizeNodeRotation } from '../rotation';
import { useCanvasInteractionStore } from '../useCanvasInteractionStore';

/**
 * 3x3 single-item buffer box. Shows only what is inside and how full it is;
 * item choice and box-to-box delivery are configured in the right-hand inspector.
 */
export const StorageMiniNode = memo(function StorageMiniNode({
  id,
  data,
  selected,
}: NodeProps<Node<FactoryNodeData>>) {
  const runtime = useNodeRuntime(id);
  const isDragConflicting = useCanvasInteractionStore((s) =>
    s.conflictingNodeIds.has(id),
  );
  const isVisitor = useAuthStore((s) => s.visitorMode.active);
  const updateNodeInternals = useUpdateNodeInternals();
  const [contentsOpen, setContentsOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferTab, setTransferTab] = useState<'withdraw' | 'deposit'>('withdraw');
  const rotation = normalizeNodeRotation(data.rotation);
  const rotationSpec = getRotationSpec(rotation);
  const { width, height } = estimateNodeSize(data);
  const prevRotRef = useRef<number | null>(null);

  useEffect(() => {
    if (prevRotRef.current !== null && prevRotRef.current !== rotation) {
      updateNodeInternals(id);
    }
    prevRotRef.current = rotation;
  }, [id, rotation, updateNodeInternals]);

  const getMenuItems = useCallback((): AppMenuEntry[] => {
    const contents: AppMenuEntry = {
      id: 'sts-contents',
      label: '查看仓内内容',
      icon: <LayoutGrid className="h-3.5 w-3.5 text-sky" />,
      onSelect: () => setContentsOpen(true),
    };
    if (isVisitor) {
      return [{ type: 'label', id: 'sts-ro', label: 'READ-ONLY // STS' }, contents];
    }
    return [
      { type: 'label', id: 'sts-hdr', label: 'UNIT // STS 小储仓' },
      contents,
      {
        id: 'sts-transfer',
        label: '与背包存取',
        icon: <ArrowUpFromLine className="h-3.5 w-3.5 text-teal" />,
        onSelect: () => {
          setTransferTab('deposit');
          setTransferOpen(true);
        },
      },
      {
        id: 'sts-rotate',
        label: `顺时针旋转 90° (${rotationSpec.shortLabel})`,
        icon: <RotateCw className="h-3.5 w-3.5 text-teal" />,
        shortcut: 'R',
        onSelect: () => {
          tryBatchRotateNodes([id], true);
        },
      },
      {
        id: 'sts-duplicate',
        label: '复制节点',
        icon: <Copy className="h-3.5 w-3.5" />,
        shortcut: 'Ctrl+D',
        onSelect: () => {
          tryDuplicateNode(id);
        },
      },
      { type: 'separator', id: 'sts-sep' },
      {
        id: 'sts-delete',
        label: '拆除小储仓',
        icon: <Trash2 className="h-3.5 w-3.5" />,
        shortcut: 'Del',
        danger: true,
        onSelect: () => {
          if (demolishNodeWithRefund(id)) {
            toast.warning('已拆除小储仓并退还建材', { description: data.label });
          }
        },
      },
    ];
  }, [data.label, id, isVisitor, rotationSpec.shortLabel]);

  const storedItemId = getPrimaryStoredItemId(runtime?.storageSummary);
  const itemId = storedItemId ?? data.boxLogisticsItem ?? null;
  const item = itemId ? ITEMS_BY_ID[itemId] : null;
  const amount = Math.floor(
    runtime?.storageSummary?.find((e) => e.itemId === storedItemId)?.amount ?? 0,
  );
  const mode = data.boxLogisticsMode ?? 'none';
  const deliveryClass =
    mode === 'none' || !data.boxLogisticsItem
      ? 'bg-fg-muted/50'
      : mode === 'demand'
        ? 'bg-sky'
        : 'bg-teal';
  const deliveryLabel =
    mode === 'none'
      ? '未开启配送'
      : !data.boxLogisticsItem
        ? '配送待选择物品'
        : mode === 'demand'
          ? '配送补货中'
          : '对外配送中';

  return (
    <>
      <AppContextMenu getItems={getMenuItems}>
        <div
          onContextMenu={(e) => {
            e.stopPropagation();
            useGraphStore.getState().setSelectedNodeId(id);
          }}
          title={`${data.label} · ${item?.name ?? '空'} ${amount.toLocaleString()} · ${deliveryLabel}`}
          style={{ width, height }}
          className={cn(
            'relative flex flex-col items-center justify-between rounded-[3px] border-[1.5px] bg-panel px-1.5 pb-1 pt-1.5 shadow-panel transition-colors',
            !data.enabled && 'opacity-60',
            isDragConflicting
              ? 'border-danger bg-danger-soft ring-2 ring-danger/60'
              : selected
                ? 'border-teal ring-2 ring-teal/35'
                : 'border-strong hover:border-teal',
          )}
        >
          <span
            className={cn('absolute right-1 top-1 h-1.5 w-1.5 rounded-[1px]', deliveryClass)}
          />
          {item ? (
            <GameIcon
              kind="item"
              id={item.id}
              size={24}
              alt={item.name}
              fallbackCode={item.shortCode}
              fallbackTone={item.tone}
              className={amount > 0 ? undefined : 'opacity-40'}
            />
          ) : (
            <GameIcon
              kind="building"
              id="storage_mini"
              size={24}
              alt="小储仓"
              fallbackCode="STS"
              fallbackTone="blue"
            />
          )}
          <span
            className={cn(
              'text-[10px] font-semibold leading-none tabular-nums',
              amount > 0 ? 'text-fg-primary' : 'text-fg-muted',
            )}
          >
            {amount}
          </span>
          <SegmentedBar
            value={runtime?.bufferRatio ?? 0}
            tone={data.enabled ? 'blue' : 'muted'}
            className="w-full gap-px"
            ariaLabel="小储仓库存"
          />

          <EngineeringHandle
            nodeId={id}
            id="in-0"
            direction="in"
            position={rotationSpec.inputPosition}
            size="sm"
            title="入仓入口"
          />
          <EngineeringHandle
            nodeId={id}
            id="out-0"
            direction="out"
            position={rotationSpec.outputPosition}
            size="sm"
            title="出仓出口"
          />
        </div>
      </AppContextMenu>

      {contentsOpen ? (
        <StorageContentsDialog
          open={contentsOpen}
          onOpenChange={setContentsOpen}
          nodeId={id}
          nodeLabel={data.label}
          onOpenTransfer={(tab) => {
            setTransferTab(tab ?? 'withdraw');
            setTransferOpen(true);
          }}
        />
      ) : null}
      {transferOpen ? (
        <StorageTransferDialog
          open={transferOpen}
          onOpenChange={setTransferOpen}
          nodeId={id}
          nodeLabel={data.label}
          initialTab={transferTab}
        />
      ) : null}
    </>
  );
});
