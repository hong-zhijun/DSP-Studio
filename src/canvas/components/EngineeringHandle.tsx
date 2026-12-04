import { Handle, Position, type HandleProps } from '@xyflow/react';
import { cn } from '@/lib/cn';

export interface EngineeringHandleProps
  extends Omit<HandleProps, 'position' | 'type'> {
  direction: 'in' | 'out';
  /** Explicit side of the node; defaults to Left for 'in' and Right for 'out' */
  position?: Position;
  /** Zero-based index when rendering multiple ports on the same side */
  portIndex?: number;
  /** Total number of ports on this side */
  portTotal?: number;
  /** Tooltip label describing accepted/emitted resource */
  title?: string;
  className?: string;
}

const POSITION_OFFSET_CLASS: Record<Position, string> = {
  [Position.Left]: '!-left-[5px]',
  [Position.Right]: '!-right-[5px]',
  [Position.Top]: '!-top-[5px]',
  [Position.Bottom]: '!-bottom-[5px]',
};

export function EngineeringHandle({
  direction,
  position,
  portIndex = 0,
  portTotal = 1,
  title,
  className,
  style,
  ...props
}: EngineeringHandleProps) {
  const isInput = direction === 'in';
  const resolvedPosition = position ?? (isInput ? Position.Left : Position.Right);
  const offsetPercent =
    portTotal <= 1 ? 50 : ((portIndex + 1) / (portTotal + 1)) * 100;

  const isVerticalEdge =
    resolvedPosition === Position.Left || resolvedPosition === Position.Right;

  const axisStyle = isVerticalEdge
    ? { top: `${offsetPercent}%`, left: undefined }
    : { left: `${offsetPercent}%`, top: undefined };

  return (
    <Handle
      {...props}
      type={isInput ? 'target' : 'source'}
      position={resolvedPosition}
      title={title}
      style={{ ...axisStyle, ...style }}
      className={cn(
        '!z-20 !h-2 !w-2 !rounded-none !border-2 !bg-panel transition-transform duration-100 hover:scale-125',
        isInput ? '!border-sky' : '!border-teal',
        POSITION_OFFSET_CLASS[resolvedPosition],
        className,
      )}
    />
  );
}
