import { useUpdateNodeInternals, type Node, type NodeProps } from '@xyflow/react';
import { ArrowRight, Copy, Power, RotateCw, Trash2 } from 'lucide-react';
import { memo, useCallback, useEffect, useRef } from 'react';
import { AppContextMenu, GameIcon, toast, type AppMenuEntry } from '@/components/ui';
import { cn } from '@/lib/cn';
import {
  demolishNodeWithRefund,
  tryBatchRotateNodes,
  tryDuplicateNode,
  tryUpdateNodeConfig,
} from '@/services/factoryActions';
import { useAuthStore, useGraphStore, useNodeRuntime } from '@/stores';
import type { FactoryNodeData, ProliferatorTier } from '@/types';
import { getSprayCoaterSidePosition } from '../beltGeometry';
import { EngineeringHandle } from '../components/EngineeringHandle';
import { estimateNodeSize } from '../layoutCollision';
import { getRotationSpec, normalizeNodeRotation } from '../rotation';
import { useCanvasInteractionStore } from '../useCanvasInteractionStore';

const TIER_FILL_CLASS: Record<ProliferatorTier, string> = {
  0: 'bg-fg-muted/50',
  1: 'bg-amber',
  2: 'bg-teal',
  3: 'bg-sky',
};

const TIER_LABEL: Record<ProliferatorTier, string> = {
  0: '未装填（直通）',
  1: '增产剂 Mk.I',
  2: '增产剂 Mk.II',
  3: '增产剂 Mk.III',
};

/**
 * 3x1 belt-mounted spray gantry: cargo flows straight through, proliferator enters from either long side.
 * Detailed readings live in the right-hand inspector.
 */
export const SprayCoaterNode = memo(function SprayCoaterNode({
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
  const rotation = normalizeNodeRotation(data.rotation);
  const rotationSpec = getRotationSpec(rotation);
  const { width, height } = estimateNodeSize(data);
  const isVertical = height > width;
  const prevRotRef = useRef<number | null>(null);

  useEffect(() => {
    if (prevRotRef.current !== null && prevRotRef.current !== rotation) {
      updateNodeInternals(id);
    }
    prevRotRef.current = rotation;
  }, [id, rotation, updateNodeInternals]);

  const getMenuItems = useCallback((): AppMenuEntry[] => {
    const inspect: AppMenuEntry = {
      id: 'spr-inspect',
      label: '在检视面板查看详情',
      onSelect: () => useGraphStore.getState().setSelectedNodeId(id),
    };
    if (isVisitor) {
      return [{ type: 'label', id: 'spr-ro', label: 'READ-ONLY // SPR' }, inspect];
    }
    return [
      { type: 'label', id: 'spr-hdr', label: 'UNIT // SPR 喷涂机' },
      inspect,
      {
        id: 'spr-rotate',
        label: `顺时针旋转 90° (${rotationSpec.shortLabel})`,
        icon: <RotateCw className="h-3.5 w-3.5 text-teal" />,
        shortcut: 'R',
        onSelect: () => {
          tryBatchRotateNodes([id], true);
        },
      },
      {
        id: 'spr-duplicate',
        label: '复制节点',
        icon: <Copy className="h-3.5 w-3.5" />,
        shortcut: 'Ctrl+D',
        onSelect: () => {
          tryDuplicateNode(id);
        },
      },
      {
        id: 'spr-toggle',
        label: data.enabled ? '停机休眠 (HALT)' : '启动运行 (RUN)',
        icon: <Power className="h-3.5 w-3.5" />,
        shortcut: 'Space',
        onSelect: () => {
          tryUpdateNodeConfig(id, { enabled: !data.enabled });
        },
      },
      { type: 'separator', id: 'spr-sep' },
      {
        id: 'spr-delete',
        label: '拆除喷涂机 (传送带自动接回)',
        icon: <Trash2 className="h-3.5 w-3.5" />,
        shortcut: 'Del',
        danger: true,
        onSelect: () => {
          if (demolishNodeWithRefund(id)) {
            toast.warning('已拆除喷涂机并退还建材', { description: data.label });
          }
        },
      },
    ];
  }, [data.enabled, data.label, id, isVisitor, rotationSpec.shortLabel]);

  const tier: ProliferatorTier = runtime?.proliferatorTier ?? 0;
  const charges = runtime?.proliferatorCharges ?? 0;
  const isBlocked = data.enabled && runtime?.status === 'BLOCKED';

  return (
    <AppContextMenu getItems={getMenuItems}>
      <div
        onContextMenu={(e) => {
          e.stopPropagation();
          useGraphStore.getState().setSelectedNodeId(id);
        }}
        title={`${data.label} · ${TIER_LABEL[tier]} · 剩余 ${charges.toFixed(0)} 次 · ${(runtime?.throughputPerMin ?? 0).toFixed(0)}/m`}
        style={{ width, height }}
        className={cn(
          'relative flex items-center justify-between rounded-[2px] border-[1.5px] bg-panel shadow-panel transition-colors',
          isVertical ? 'flex-col py-[7px]' : 'px-[7px]',
          !data.enabled && 'opacity-60',
          isDragConflicting
            ? 'border-danger bg-danger-soft ring-2 ring-danger/60'
            : selected
              ? 'border-teal ring-2 ring-teal/35'
              : isBlocked
                ? 'border-danger'
                : 'border-amber/80 hover:border-teal',
        )}
      >
        <ArrowRight
          aria-hidden="true"
          className="h-2.5 w-2.5 shrink-0 text-fg-secondary"
          style={{ transform: `rotate(${rotation}deg)` }}
        />
        <GameIcon
          kind="building"
          id="spray_coater"
          size={15}
          alt="喷涂机"
          fallbackCode="SPR"
          fallbackTone="orange"
        />
        <span
          className={cn('h-2 w-2 shrink-0 rounded-[1px]', TIER_FILL_CLASS[tier])}
        />

        <EngineeringHandle
          nodeId={id}
          id="in-0"
          direction="in"
          position={getSprayCoaterSidePosition(rotation, 'in-0')}
          size="sm"
          title="待喷货物输入"
        />
        <EngineeringHandle
          nodeId={id}
          id="in-1"
          direction="in"
          position={getSprayCoaterSidePosition(rotation, 'in-1')}
          size="sm"
          title="增产剂输入（两侧任选其一）"
          className="!border-amber"
        />
        <EngineeringHandle
          nodeId={id}
          id="in-2"
          direction="in"
          position={getSprayCoaterSidePosition(rotation, 'in-2')}
          size="sm"
          title="增产剂输入（两侧任选其一）"
          className="!border-amber"
        />
        <EngineeringHandle
          nodeId={id}
          id="out-0"
          direction="out"
          position={getSprayCoaterSidePosition(rotation, 'out-0', 'source')}
          size="sm"
          title="已喷货物输出"
        />
      </div>
    </AppContextMenu>
  );
});
