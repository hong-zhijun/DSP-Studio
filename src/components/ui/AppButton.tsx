import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

export type AppButtonVariant = 'default' | 'primary' | 'danger' | 'ghost';
export type AppButtonSize = 'xs' | 'sm' | 'md';

const VARIANT_CLASSES: Record<AppButtonVariant, string> = {
  default:
    'bg-cell border-strong text-fg-primary hover:bg-hover hover:border-teal',
  primary:
    'bg-teal-soft border-teal text-teal hover:bg-teal/20',
  danger:
    'bg-danger-soft border-danger text-danger hover:bg-danger/20',
  ghost:
    'bg-transparent border-transparent text-fg-secondary hover:bg-hover hover:text-fg-primary',
};

const SIZE_CLASSES: Record<AppButtonSize, string> = {
  xs: 'h-6 px-2 text-[10.5px] gap-1',
  sm: 'h-7 px-2.5 text-[11.5px] gap-1.5',
  md: 'h-8 px-3 text-[12px] gap-2',
};

export interface AppButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: AppButtonVariant;
  size?: AppButtonSize;
  active?: boolean;
}

export const AppButton = forwardRef<HTMLButtonElement, AppButtonProps>(
  function AppButton(
    {
      variant = 'default',
      size = 'sm',
      active = false,
      type = 'button',
      className,
      children,
      ...props
    },
    ref,
  ) {
    return (
      <button
        ref={ref}
        type={type}
        className={cn(
          'inline-flex items-center justify-center rounded-[3px] border font-mono font-medium transition-colors duration-100 select-none cursor-pointer',
          'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-teal',
          'disabled:pointer-events-none disabled:opacity-45',
          VARIANT_CLASSES[variant],
          SIZE_CLASSES[size],
          active && 'border-teal bg-teal-soft text-teal',
          className,
        )}
        {...props}
      >
        {children}
      </button>
    );
  },
);
