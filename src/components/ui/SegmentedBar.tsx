import { cn } from '@/lib/cn';
import type { SemanticTone } from '@/types';

const SEGMENT_TONE_CLASSES: Record<SemanticTone, string> = {
  teal: 'bg-teal',
  blue: 'bg-sky',
  orange: 'bg-amber',
  red: 'bg-danger',
  purple: 'bg-quantum',
  muted: 'bg-fg-muted',
};

export interface SegmentedBarProps {
  /** Normalized fill ratio in [0, 1] */
  value: number;
  /** Number of discrete segments (default: 10 per AGENTS.md) */
  segments?: number;
  tone?: SemanticTone;
  className?: string;
  ariaLabel?: string;
}

export function SegmentedBar({
  value,
  segments = 10,
  tone = 'teal',
  className,
  ariaLabel,
}: SegmentedBarProps) {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
  const activeCount = Math.round(clamped * segments);

  return (
    <div
      role="progressbar"
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped * 100)}
      className={cn('grid gap-[2px]', className)}
      style={{ gridTemplateColumns: `repeat(${segments}, minmax(0, 1fr))` }}
    >
      {Array.from({ length: segments }, (_, index) => {
        const isActive = index < activeCount;
        return (
          <div
            key={index}
            className={cn(
              'h-1 rounded-[2px] transition-colors duration-150',
              isActive ? SEGMENT_TONE_CLASSES[tone] : 'bg-cell',
            )}
          />
        );
      })}
    </div>
  );
}
