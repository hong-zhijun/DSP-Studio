import {
  Handle,
  Position,
  useNodeId,
  type HandleProps,
} from '@xyflow/react';
import { useMemo } from 'react';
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

export function EngineeringHandle({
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

  const activeConnectSource = useCanvasInteractionStore(
    (s) => s.activeConnectSource,
  );
  const snappedState = useCanvasInteractionStore((s) => {
    if (
      !resolvedNodeId ||
      !s.snappedPortTarget ||
      s.snappedPortTarget.nodeId !== resolvedNodeId ||
      s.snappedPortTarget.handleId !== handleId
    ) {
      return null;
    }
    const routeBlocked = Boolean(s.manualBeltDraft?.blocked);
    return s.snappedPortTarget.valid && !routeBlocked ? 'valid' : 'invalid';
  });

  const isSourceActive = Boolean(
    !isInput &&
      activeConnectSource &&
      resolvedNodeId &&
      activeConnectSource.nodeId === resolvedNodeId &&
      activeConnectSource.handleId === handleId,
  );

  // Only validate port compatibility while a connection/manual-belt draft is actively in flight
  const targetCompatState = useMemo<'none' | 'compatible' | 'incompatible'>(
    () => {
      if (!activeConnectSource || !resolvedNodeId) return 'none';
      if (!isInput) {
        return isSourceActive ? 'none' : 'incompatible';
      }
      if (activeConnectSource.nodeId === resolvedNodeId) {
        return 'incompatible';
      }
      const graphState = useGraphStore.getState();
      const activeGraph = graphState.graphs[graphState.activeBoardId];
      if (!activeGraph) return 'none';
      const check = validateConnection(
        {
          source: activeConnectSource.nodeId,
          sourceHandle: activeConnectSource.handleId,
          target: resolvedNodeId,
          targetHandle: handleId,
        },
        activeGraph.nodes,
        activeGraph.edges,
      );
      return check.valid ? 'compatible' : 'incompatible';
    },
    [activeConnectSource, handleId, isInput, isSourceActive, resolvedNodeId],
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
    // Align handle center onto exact 20n+10 belt lane centerline, compensating for
    // EngineeringNodeShell's 1px top border and 3px left accent border.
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
      style={{ ...axisStyle, ...style }}
      className={cn(
        '!z-20 !bg-panel transition-[transform,scale,opacity,border-color,background-color] duration-100',
        SIZE_CLASS[size],
        isInput ? '!border-sky' : '!border-teal',
        POSITION_OFFSET_CLASS[resolvedPosition],
        className,
        !activeConnectSource &&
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
}
