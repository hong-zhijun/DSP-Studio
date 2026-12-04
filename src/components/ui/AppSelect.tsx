import * as SelectPrimitive from '@radix-ui/react-select';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/cn';

export interface AppSelectOption {
  value: string;
  label: string;
  code?: string;
  disabled?: boolean;
}

export interface AppSelectProps {
  value: string;
  onValueChange: (value: string) => void;
  options: AppSelectOption[];
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
}

export function AppSelect({
  value,
  onValueChange,
  options,
  placeholder = '选择参数...',
  disabled = false,
  className,
  ariaLabel,
}: AppSelectProps) {
  return (
    <SelectPrimitive.Root
      value={value}
      onValueChange={onValueChange}
      disabled={disabled}
    >
      <SelectPrimitive.Trigger
        aria-label={ariaLabel}
        className={cn(
          'inline-flex h-7 w-full items-center justify-between gap-2 rounded-[3px] border border-strong bg-cell px-2.5 text-[11.5px] text-fg-primary transition-colors cursor-pointer',
          'hover:bg-hover hover:border-teal focus:outline-none focus:ring-1 focus:ring-teal',
          'disabled:cursor-not-allowed disabled:opacity-50',
          className,
        )}
      >
        <SelectPrimitive.Value placeholder={placeholder} />
        <SelectPrimitive.Icon asChild>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>

      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={4}
          className={cn(
            'z-50 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-[4px] border border-strong bg-panel p-1 shadow-panel',
          )}
        >
          <SelectPrimitive.Viewport className="max-h-[min(300px,var(--radix-select-content-available-height))] space-y-0.5 overflow-y-auto">
            {options.map((opt) => (
              <SelectPrimitive.Item
                key={opt.value}
                value={opt.value}
                disabled={opt.disabled}
                className={cn(
                  'relative flex cursor-pointer select-none items-center justify-between gap-2 rounded-[3px] px-2 py-1.5 text-[11.5px] text-fg-primary outline-none',
                  'data-[highlighted]:bg-hover data-[highlighted]:text-teal',
                  'data-[state=checked]:bg-cell data-[state=checked]:text-teal',
                  'data-[disabled]:pointer-events-none data-[disabled]:opacity-45',
                )}
              >
                <div className="flex items-center gap-1.5 truncate">
                  <SelectPrimitive.ItemIndicator className="inline-flex w-3 items-center justify-center">
                    <Check className="h-3 w-3 text-teal" />
                  </SelectPrimitive.ItemIndicator>
                  <SelectPrimitive.ItemText>{opt.label}</SelectPrimitive.ItemText>
                </div>
                {opt.code ? (
                  <span className="rounded-[2px] border border-subtle bg-base px-1 text-[10px] text-fg-muted">
                    {opt.code}
                  </span>
                ) : null}
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}
