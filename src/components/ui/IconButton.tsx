import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { AppTooltip } from './AppTooltip';

export interface IconButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement> {
  tooltip?: ReactNode;
  tooltipSide?: 'top' | 'right' | 'bottom' | 'left';
  shortcut?: string;
  size?: 'xs' | 'sm' | 'md';
  variant?: 'default' | 'ghost' | 'primary' | 'danger';
  active?: boolean;
}

const ICON_SIZE_CLASSES = {
  xs: 'h-6 w-6',
  sm: 'h-7 w-7',
  md: 'h-8 w-8',
};

const ICON_VARIANT_CLASSES = {
  default:
    'bg-cell border-strong text-fg-secondary hover:bg-hover hover:text-fg-primary hover:border-teal',
  ghost:
    'bg-transparent border-transparent text-fg-secondary hover:bg-hover hover:text-fg-primary',
  primary: 'bg-teal-soft border-teal text-teal hover:bg-teal/20',
  danger: 'bg-danger-soft border-danger text-danger hover:bg-danger/20',
};

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  function IconButton(
    {
      tooltip,
      tooltipSide = 'bottom',
      shortcut,
      size = 'sm',
      variant = 'default',
      active = false,
      type = 'button',
      className,
      children,
      ...props
    },
    ref,
  ) {
    const button = (
      <button
        ref={ref}
        type={type}
        className={cn(
          'inline-flex shrink-0 items-center justify-center rounded-[3px] border transition-colors duration-100 cursor-pointer',
          'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-teal',
          'disabled:pointer-events-none disabled:opacity-45',
          ICON_SIZE_CLASSES[size],
          ICON_VARIANT_CLASSES[variant],
          active && 'border-teal bg-teal-soft text-teal',
          className,
        )}
        {...props}
      >
        {children}
      </button>
    );

    if (tooltip) {
      return (
        <AppTooltip content={tooltip} side={tooltipSide} shortcut={shortcut}>
          {button}
        </AppTooltip>
      );
    }

    return button;
  },
);
