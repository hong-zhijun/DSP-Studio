import { Handle, Position, type HandleProps } from '@xyflow/react';
import { cn } from '@/lib/cn';
import { getFactoryPortLaneOffsetPx } from '../layoutCollision';

export interface EngineeringHandleProps
  extends Omit<HandleProps, 'position' | 'type'> {
  direction: 'in' | 'out';
  /** Explicit side of the node; defaults to Left for 'in' and Right for 'out' */
  position?: Position;
  /** Zero-based index when rendering multiple ports on the same side */
  portIndex?: number;
  /** Total number of ports on this side */
  portTotal?: number;
  /** When set (standard FactoryNode), aligns handle to exact 20px grid belt lane centerlines */
  nodeWidthPx?: number;
  /** Handle visual size: 'md' (8x8 standard node) or 'sm' (7x7 compact junction) */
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
  md: '!h-2 !w-2 !rounded-none !border-2',
  sm: '!h-[7px] !w-[7px] !rounded-[1px] !border',
};

export function EngineeringHandle({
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
  const isInput = direction === 'in';
  const resolvedPosition = position ?? (isInput ? Position.Left : Position.Right);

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
        '!z-20 !bg-panel transition-transform duration-100 hover:scale-125',
        SIZE_CLASS[size],
        isInput ? '!border-sky' : '!border-teal',
        POSITION_OFFSET_CLASS[resolvedPosition],
        className,
      )}
    />
  );
}
