import { memo } from 'react';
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

function clampRatio(value: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
}

export const SegmentedBar = memo(
  function SegmentedBar({
    value,
    segments = 10,
    tone = 'teal',
    className,
    ariaLabel,
  }: SegmentedBarProps) {
    const clamped = clampRatio(value);
    const activeCount = Math.round(clamped * segments);

    return (
      <div
        role="progressbar"
        aria-label={ariaLabel}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round((activeCount / Math.max(1, segments)) * 100)}
        className={cn('grid gap-[2px]', className)}
        style={{ gridTemplateColumns: `repeat(${segments}, minmax(0, 1fr))` }}
      >
        {Array.from({ length: segments }, (_, index) => {
          const isActive = index < activeCount;
          return (
            <div
              key={index}
              className={cn(
                'h-1 rounded-[2px]',
                isActive ? SEGMENT_TONE_CLASSES[tone] : 'bg-cell',
              )}
            />
          );
        })}
      </div>
    );
  },
  (prev, next) => {
    const segsA = prev.segments ?? 10;
    const segsB = next.segments ?? 10;
    if (segsA !== segsB) return false;
    if ((prev.tone ?? 'teal') !== (next.tone ?? 'teal')) return false;
    if (prev.className !== next.className || prev.ariaLabel !== next.ariaLabel) {
      return false;
    }
    return (
      Math.round(clampRatio(prev.value) * segsA) ===
      Math.round(clampRatio(next.value) * segsB)
    );
  },
);
