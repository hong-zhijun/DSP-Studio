import * as SwitchPrimitive from '@radix-ui/react-switch';
import { cn } from '@/lib/cn';

export interface AppSwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  label?: string;
  className?: string;
  ariaLabel?: string;
}

export function AppSwitch({
  checked,
  onCheckedChange,
  disabled = false,
  label,
  className,
  ariaLabel,
}: AppSwitchProps) {
  return (
    <label
      className={cn(
        'inline-flex items-center gap-2 text-[11.5px] text-fg-secondary select-none',
        disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer',
        className,
      )}
    >
      <SwitchPrimitive.Root
        checked={checked}
        onCheckedChange={onCheckedChange}
        disabled={disabled}
        aria-label={ariaLabel ?? label}
        className={cn(
          'relative inline-flex h-[18px] w-8 shrink-0 items-center rounded-[3px] border transition-colors cursor-pointer',
          'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-teal',
          checked
            ? 'border-teal bg-teal-soft'
            : 'border-strong bg-base',
        )}
      >
        <SwitchPrimitive.Thumb
          className={cn(
            'block h-3 w-3 rounded-[2px] transition-transform duration-150',
            checked
              ? 'translate-x-[15px] bg-teal'
              : 'translate-x-[2px] bg-fg-muted',
          )}
        />
      </SwitchPrimitive.Root>
      {label ? <span className="text-fg-primary">{label}</span> : null}
    </label>
  );
}
