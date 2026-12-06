import {
  Position,
  useUpdateNodeInternals,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import { RotateCw, Trash2 } from 'lucide-react';
import { memo, useCallback, useEffect, useRef } from 'react';
import {
  AppContextMenu,
  toast,
  type AppMenuEntry,
} from '@/components/ui';
import { cn } from '@/lib/cn';
import {
  demolishNodeWithRefund,
  tryBatchRotateNodes,
} from '@/services/factoryActions';
import { useAuthStore, useGraphStore, useNodeRuntime } from '@/stores';
import type { FactoryNodeData, NodeRotation } from '@/types';
import { EngineeringHandle } from '../components/EngineeringHandle';
import { getRotationSpec, normalizeNodeRotation } from '../rotation';
import { useCanvasInteractionStore } from '../useCanvasInteractionStore';

function getJunctionHandles(rotation: NodeRotation): {
  mainIn: Position;
  mainOut: Position;
  side1: Position;
  side2: Position;
} {
  switch (rotation) {
    case 90:
      return {
        mainIn: Position.Top,
        mainOut: Position.Bottom,
        side1: Position.Right,
        side2: Position.Left,
      };
    case 180:
      return {
        mainIn: Position.Right,
        mainOut: Position.Left,
        side1: Position.Bottom,
        side2: Position.Top,
      };
    case 270:
      return {
        mainIn: Position.Bottom,
        mainOut: Position.Top,
        side1: Position.Left,
        side2: Position.Right,
      };
    case 0:
    default:
      return {
        mainIn: Position.Left,
        mainOut: Position.Right,
        side1: Position.Top,
        side2: Position.Bottom,
      };
  }
}

/**
 * Seamless 20x20px metallic T-merge weld sitting flush on double-rail conveyor belts.
 * Implements vanilla DSP straight-priority belt merging with zero building clutter.
 */
export const BeltJunctionNode = memo(function BeltJunctionNode({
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
  const dirs = getJunctionHandles(rotation);
  const prevRotRef = useRef<number | null>(null);

  useEffect(() => {
    if (prevRotRef.current !== null && prevRotRef.current !== rotation) {
      updateNodeInternals(id);
    }
    prevRotRef.current = rotation;
  }, [id, rotation, updateNodeInternals]);

  const getMenuItems = useCallback((): AppMenuEntry[] => {
    if (isVisitor) {
      return [
        { type: 'label', id: 'jnc-ro', label: 'READ-ONLY // JNC' },
        {
          id: 'jnc-inspect',
          label: '在检视面板查看详情',
          onSelect: () => useGraphStore.getState().setSelectedNodeId(id),
        },
      ];
    }

    return [
      { type: 'label', id: 'jnc-hdr', label: 'BELT // 顺路并带接头' },
      {
        id: 'jnc-rotate',
        label: `顺时针旋转 90° (${rotationSpec.shortLabel})`,
        icon: <RotateCw className="h-3.5 w-3.5 text-teal" />,
        shortcut: 'R',
        onSelect: () => {
          tryBatchRotateNodes([id], true);
        },
      },
      { type: 'separator', id: 'jnc-sep' },
      {
        id: 'jnc-delete',
        label: '拆除并带接头及关联支带',
        icon: <Trash2 className="h-3.5 w-3.5" />,
        shortcut: 'Del',
        danger: true,
        onSelect: () => {
          if (demolishNodeWithRefund(id)) {
            toast.warning('已拆除并带接头并退还关联传送带材料');
          }
        },
      },
    ];
  }, [id, isVisitor, rotationSpec.shortLabel]);

  const status = runtime?.status ?? 'IDLE';
  const isBlocked = status === 'BLOCKED';
  const isFlowing = status === 'SYNC' || status === 'RUN';

  return (
    <AppContextMenu getItems={getMenuItems}>
      <div
        onContextMenu={(e) => {
          e.stopPropagation();
          useGraphStore.getState().setSelectedNodeId(id);
        }}
        title={`顺路并带接头 · 实时 ${(runtime?.throughputPerMin ?? 0).toFixed(0)}/m（按 R 旋转 · Del 拆除）`}
        className={cn(
          'relative flex h-[20px] w-[20px] items-center justify-center rounded-[2px] border-[1.5px] bg-panel shadow-panel transition-colors',
          isDragConflicting
            ? 'border-danger bg-danger-soft ring-2 ring-danger/60'
            : selected
              ? 'border-teal ring-2 ring-teal/35'
              : isBlocked
                ? 'border-danger'
                : isFlowing
                  ? 'border-teal/80'
                  : 'border-strong hover:border-teal',
        )}
      >
        {/* Subtle center directional core */}
        <span
          className={cn(
            'h-[6px] w-[6px] rounded-[1px]',
            isBlocked
              ? 'bg-danger'
              : isFlowing
                ? 'bg-teal'
                : 'bg-fg-muted/70',
          )}
        />

        <EngineeringHandle
          nodeId={id}
          id="in-0"
          direction="in"
          position={dirs.mainIn}
          size="sm"
          title="主干直行输入（优先）"
        />
        <EngineeringHandle
          nodeId={id}
          id="in-1"
          direction="in"
          position={dirs.side1}
          size="sm"
          title="侧向并带输入 #1"
          className="!border-sky/80"
        />
        <EngineeringHandle
          nodeId={id}
          id="in-2"
          direction="in"
          position={dirs.side2}
          size="sm"
          title="侧向并带输入 #2"
          className="!border-sky/80"
        />
        <EngineeringHandle
          nodeId={id}
          id="out-0"
          direction="out"
          position={dirs.mainOut}
          size="sm"
          title="合流主干输出"
        />
      </div>
    </AppContextMenu>
  );
});
