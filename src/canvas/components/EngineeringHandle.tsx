import {
  Handle,
  Position,
  useNodeId,
  type HandleProps,
} from '@xyflow/react';
import { memo, useMemo } from 'react';
import { validateConnection } from '@/data/ports';
import { cn } from '@/lib/cn';
import { useGraphStore } from '@/stores';
import { getFactoryPortLaneOffsetPx } from '../layoutCollision';
import { useCanvasInteractionStore } from '../useCanvasInteractionStore';

export interface EngineeringHandleProps
  extends Omit<HandleProps, 'position' | 'type'> {
  /** Optional explicit node ID; automatically resolved via React Flow `useNodeId()` when omitted */
  nodeId?: string;
  direction: 'in' | 'out';
  /** Explicit side of the node; defaults to Left for 'in' and Right for 'out' */
  position?: Position;
  /** Zero-based index when rendering multiple ports on the same side */
  portIndex?: number;
  /** Total number of ports on this side */
  portTotal?: number;
  /** When set (standard FactoryNode), aligns handle to exact 20px grid belt lane centerlines */
  nodeWidthPx?: number;
  /** Handle visual size: 'md' (8x8 standard node, 24x24 hit zone) or 'sm' (7x7 compact junction, 16x16 hit zone) */
  size?: 'md' | 'sm';
  /** Tooltip label describing accepted/emitted resource */
  title?: string;
  className?: string;
}

const POSITION_OFFSET_CLASS: Record<Position, string> = {
  [Position.Left]: '!left-0',
  [Position.Right]: '!right-0',
  [Position.Top]: '!top-0',
  [Position.Bottom]: '!bottom-0',
};

const SIZE_CLASS: Record<'md' | 'sm', string> = {
  md: "!h-2 !w-2 !rounded-none !border-2 before:absolute before:-inset-2 before:content-['']",
  sm: "!h-[7px] !w-[7px] !rounded-[1px] !border before:absolute before:-inset-[4.5px] before:content-['']",
};

export const EngineeringHandle = memo(function EngineeringHandle({
  nodeId,
  direction,
  position,
  portIndex = 0,
  portTotal = 1,
  nodeWidthPx,
  size = 'md',
  title,
  className,
  style,
  ...props
}: EngineeringHandleProps) {
  const contextNodeId = useNodeId();
  const resolvedNodeId = nodeId ?? contextNodeId ?? null;
  const isInput = direction === 'in';
  const handleId = props.id ?? (isInput ? 'in-0' : 'out-0');
  const resolvedPosition = position ?? (isInput ? Position.Left : Position.Right);

  // Single primitive string selector: returns 'idle' immediately in O(1) when not connecting
  const interactionKey = useCanvasInteractionStore((s) => {
    const src = s.activeConnectSource;
    if (!src || !resolvedNodeId) return 'idle';
    if (!isInput && src.nodeId === resolvedNodeId && src.handleId === handleId) {
      return 'source-active';
    }
    const snap = s.snappedPortTarget;
    if (snap && snap.nodeId === resolvedNodeId && snap.handleId === handleId) {
      const routeBlocked = Boolean(s.manualBeltDraft?.blocked);
      return snap.valid && !routeBlocked ? 'snap-valid' : 'snap-invalid';
    }
    return `connect:${src.nodeId}:${src.handleId}`;
  });

  const isIdle = interactionKey === 'idle';
  const isSourceActive = interactionKey === 'source-active';
  const snappedState =
    interactionKey === 'snap-valid'
      ? 'valid'
      : interactionKey === 'snap-invalid'
        ? 'invalid'
        : null;

  // Only validate port compatibility while a connection/manual-belt draft is actively in flight
  const targetCompatState = useMemo<'none' | 'compatible' | 'incompatible'>(
    () => {
      if (isIdle || !resolvedNodeId) return 'none';
      if (isSourceActive || snappedState !== null) return 'none';
      if (!isInput) {
        return 'incompatible';
      }
      const activeSource = useCanvasInteractionStore.getState().activeConnectSource;
      if (!activeSource) return 'none';
      if (activeSource.nodeId === resolvedNodeId) {
        return 'incompatible';
      }
      const graphState = useGraphStore.getState();
      const activeGraph = graphState.graphs[graphState.activeBoardId];
      if (!activeGraph) return 'none';
      const check = validateConnection(
        {
          source: activeSource.nodeId,
          sourceHandle: activeSource.handleId,
          target: resolvedNodeId,
          targetHandle: handleId,
        },
        activeGraph.nodes,
        activeGraph.edges,
      );
      return check.valid ? 'compatible' : 'incompatible';
    },
    [handleId, isIdle, isInput, isSourceActive, interactionKey, resolvedNodeId, snappedState],
  );

  const isSnappedTarget = snappedState !== null;
  const isCompatibleTarget =
    isInput && !isSnappedTarget && targetCompatState === 'compatible';
  const isDimmedIncompatible =
    !isSourceActive && !isSnappedTarget && targetCompatState === 'incompatible';

  const isVerticalEdge =
    resolvedPosition === Position.Left || resolvedPosition === Position.Right;

  let axisStyle: { top?: string; left?: string };
  if (nodeWidthPx !== undefined) {
    const lanePx = getFactoryPortLaneOffsetPx(
      portIndex,
      portTotal,
      isVerticalEdge,
      nodeWidthPx,
    );
    axisStyle = isVerticalEdge
      ? { top: `${lanePx - 1}px`, left: undefined }
      : { left: `${lanePx - 3}px`, top: undefined };
  } else {
    const offsetPercent =
      portTotal <= 1 ? 50 : ((portIndex + 1) / (portTotal + 1)) * 100;
    axisStyle = isVerticalEdge
      ? { top: `${offsetPercent}%`, left: undefined }
      : { left: `${offsetPercent}%`, top: undefined };
  }

  return (
    <Handle
      {...props}
      type={isInput ? 'target' : 'source'}
      position={resolvedPosition}
      title={title}
      style={style ? { ...axisStyle, ...style } : axisStyle}
      className={cn(
        '!z-20 !bg-panel transition-[transform,scale,opacity,border-color,background-color] duration-100',
        SIZE_CLASS[size],
        isInput ? '!border-sky' : '!border-teal',
        POSITION_OFFSET_CLASS[resolvedPosition],
        className,
        isIdle &&
          (isInput
            ? 'hover:scale-150 hover:!border-teal'
            : 'hover:scale-150 hover:!bg-teal-soft'),
        isSourceActive &&
          '!z-30 scale-150 !border-teal !bg-teal !opacity-100 ring-4 ring-teal-soft',
        snappedState === 'valid' &&
          '!z-30 scale-[1.75] !border-teal !bg-teal !opacity-100 ring-4 ring-teal-soft',
        snappedState === 'invalid' &&
          '!z-30 scale-[1.75] !border-danger !bg-danger !opacity-100 ring-4 ring-danger-soft',
        isCompatibleTarget &&
          '!z-[25] scale-[1.35] !border-sky !bg-sky-soft !opacity-100 ring-2 ring-sky/45 animate-pulse',
        isDimmedIncompatible && '!opacity-35',
      )}
    />
  );
});
