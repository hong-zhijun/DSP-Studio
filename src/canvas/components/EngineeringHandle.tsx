import { Handle, Position, type HandleProps } from '@xyflow/react';
import { cn } from '@/lib/cn';

export interface EngineeringHandleProps
  extends Omit<HandleProps, 'position' | 'type'> {
  direction: 'in' | 'out';
  /** Zero-based index when rendering multiple ports on the same side */
  portIndex?: number;
  /** Total number of ports on this side */
  portTotal?: number;
  /** Tooltip label describing accepted/emitted resource */
  title?: string;
  className?: string;
}

export function EngineeringHandle({
  direction,
  portIndex = 0,
  portTotal = 1,
  title,
  className,
  style,
  ...props
}: EngineeringHandleProps) {
  const isInput = direction === 'in';
  const topPercent =
    portTotal <= 1 ? 50 : ((portIndex + 1) / (portTotal + 1)) * 100;

  return (
    <Handle
      {...props}
      type={isInput ? 'target' : 'source'}
      position={isInput ? Position.Left : Position.Right}
      title={title}
      style={{ top: `${topPercent}%`, ...style }}
      className={cn(
        '!z-20 !h-2 !w-2 !rounded-none !border-2 !bg-panel transition-transform duration-100 hover:scale-125',
        isInput ? '!border-sky !-left-[5px]' : '!border-teal !-right-[5px]',
        className,
      )}
    />
  );
}
