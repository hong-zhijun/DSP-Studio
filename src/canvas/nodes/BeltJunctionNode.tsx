import {
  Handle,
  Position,
  useUpdateNodeInternals,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import { memo, useEffect } from 'react';
import { cn } from '@/lib/cn';
import { useNodeRuntime } from '@/stores';
import type { FactoryNodeData, NodeRotation } from '@/types';
import { normalizeNodeRotation } from '../rotation';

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
  const updateNodeInternals = useUpdateNodeInternals();
  const rotation = normalizeNodeRotation(data.rotation);
  const dirs = getJunctionHandles(rotation);

  useEffect(() => {
    updateNodeInternals(id);
  }, [id, rotation, updateNodeInternals]);

  const status = runtime?.status ?? 'IDLE';
  const isBlocked = status === 'BLOCKED';
  const isFlowing = status === 'SYNC' || status === 'RUN';

  return (
    <div
      title={`顺路并带接头 · 实时 ${(runtime?.throughputPerMin ?? 0).toFixed(0)}/m（按 R 旋转 · Del 拆除）`}
      className={cn(
        'relative flex h-[20px] w-[20px] items-center justify-center rounded-[2px] border-[1.5px] bg-panel shadow-panel transition-colors',
        selected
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

      <Handle
        id="in-0"
        type="target"
        position={dirs.mainIn}
        title="主干直行输入（优先）"
        className="!h-[7px] !w-[7px] !rounded-[1px] !border !border-sky !bg-panel"
      />
      <Handle
        id="in-1"
        type="target"
        position={dirs.side1}
        title="侧向并带输入 #1"
        className="!h-[7px] !w-[7px] !rounded-[1px] !border !border-sky/80 !bg-panel"
      />
      <Handle
        id="in-2"
        type="target"
        position={dirs.side2}
        title="侧向并带输入 #2"
        className="!h-[7px] !w-[7px] !rounded-[1px] !border !border-sky/80 !bg-panel"
      />
      <Handle
        id="out-0"
        type="source"
        position={dirs.mainOut}
        title="合流主干输出"
        className="!h-[7px] !w-[7px] !rounded-[1px] !border !border-teal !bg-panel"
      />
    </div>
  );
});
