import { Minus, Plus } from 'lucide-react';
import { cn } from '@/lib/cn';

export interface NumberStepperProps {
  value: number;
  onChange: (next: number) => void;
  min?: number;
  max?: number;
  step?: number;
  prefix?: string;
  suffix?: string;
  disabled?: boolean;
  className?: string;
}

export function NumberStepper({
  value,
  onChange,
  min = 1,
  max = 64,
  step = 1,
  prefix = '×',
  suffix,
  disabled = false,
  className,
}: NumberStepperProps) {
  const clamp = (v: number) => Math.max(min, Math.min(max, v));

  const decrement = () => {
    if (disabled) return;
    onChange(clamp(value - step));
  };

  const increment = () => {
    if (disabled) return;
    onChange(clamp(value + step));
  };

  return (
    <div
      className={cn(
        'inline-flex h-7 items-center rounded-[3px] border border-strong bg-base overflow-hidden',
        disabled && 'opacity-50 pointer-events-none',
        className,
      )}
    >
      <button
        type="button"
        onClick={decrement}
        disabled={disabled || value <= min}
        aria-label="减少"
        className="flex h-full w-6 items-center justify-center border-r border-subtle bg-cell text-fg-secondary hover:bg-hover hover:text-fg-primary disabled:opacity-40 cursor-pointer"
      >
        <Minus className="h-3 w-3" />
      </button>
      <div className="flex min-w-[54px] items-center justify-center px-2 text-[11.5px] font-semibold text-fg-primary tabular-nums">
        {prefix ? <span className="mr-0.5 text-fg-muted">{prefix}</span> : null}
        <span>{value}</span>
        {suffix ? <span className="ml-0.5 text-fg-muted">{suffix}</span> : null}
      </div>
      <button
        type="button"
        onClick={increment}
        disabled={disabled || value >= max}
        aria-label="增加"
        className="flex h-full w-6 items-center justify-center border-l border-subtle bg-cell text-fg-secondary hover:bg-hover hover:text-fg-primary disabled:opacity-40 cursor-pointer"
      >
        <Plus className="h-3 w-3" />
      </button>
    </div>
  );
}
