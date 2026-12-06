import { memo, type ReactNode } from 'react';
import { cn } from '@/lib/cn';
import type { SemanticTone } from '@/types';

const VALUE_TONE_CLASSES: Record<SemanticTone | 'default', string> = {
  default: 'text-fg-primary',
  teal: 'text-teal',
  blue: 'text-sky',
  orange: 'text-amber',
  red: 'text-danger',
  purple: 'text-quantum',
  muted: 'text-fg-muted',
};

export interface KvRowProps {
  label: ReactNode;
  value: ReactNode;
  tone?: SemanticTone | 'default';
  className?: string;
}

export const KvRow = memo(function KvRow({
  label,
  value,
  tone = 'default',
  className,
}: KvRowProps) {
  return (
    <div
      className={cn(
        'flex items-center justify-between gap-2 text-[12.5px] leading-snug',
        className,
      )}
    >
      <span className="truncate text-fg-secondary">{label}</span>
      <span
        className={cn(
          'shrink-0 font-semibold tabular-nums',
          VALUE_TONE_CLASSES[tone],
        )}
      >
        {value}
      </span>
    </div>
  );
});
