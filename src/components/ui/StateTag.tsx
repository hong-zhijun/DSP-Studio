import { memo, type HTMLAttributes } from 'react';
import { cn } from '@/lib/cn';
import type { SemanticTone } from '@/types';

const TONE_STYLES: Record<SemanticTone, string> = {
  teal: 'bg-teal-soft text-teal border-teal/30',
  blue: 'bg-sky-soft text-sky border-sky/30',
  orange: 'bg-amber-soft text-amber border-amber/30',
  red: 'bg-danger-soft text-danger border-danger/30',
  purple: 'bg-quantum-soft text-quantum border-quantum/30',
  muted: 'bg-cell text-fg-muted border-subtle',
};

export interface StateTagProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: SemanticTone;
  bordered?: boolean;
}

export const StateTag = memo(function StateTag({
  tone = 'teal',
  bordered = false,
  className,
  children,
  ...props
}: StateTagProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center justify-center rounded-[2px] px-1.5 py-[1px] text-[11px] font-semibold leading-tight tracking-wider uppercase tabular-nums',
        TONE_STYLES[tone],
        bordered && 'border',
        className,
      )}
      {...props}
    >
      {children}
    </span>
  );
});
