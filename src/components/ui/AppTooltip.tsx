import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { useState, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

export function AppTooltipProvider({ children }: { children: ReactNode }) {
  return (
    <TooltipPrimitive.Provider delayDuration={150} skipDelayDuration={80}>
      {children}
    </TooltipPrimitive.Provider>
  );
}

export interface AppTooltipProps {
  content: ReactNode | (() => ReactNode);
  children: ReactNode;
  side?: 'top' | 'right' | 'bottom' | 'left';
  align?: 'start' | 'center' | 'end';
  shortcut?: string;
  className?: string;
}

export function AppTooltip({
  content,
  children,
  side = 'top',
  align = 'center',
  shortcut,
  className,
}: AppTooltipProps) {
  const [open, setOpen] = useState(false);
  const hasContent =
    content !== null && content !== undefined && content !== false;
  const resolvedContent =
    hasContent && open
      ? typeof content === 'function'
        ? content()
        : content
      : null;
  const shouldShow =
    resolvedContent !== null &&
    resolvedContent !== undefined &&
    resolvedContent !== false;

  return (
    <TooltipPrimitive.Root
      open={hasContent ? open : false}
      onOpenChange={(next) => setOpen(hasContent ? next : false)}
    >
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      {open && shouldShow ? (
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Content
            side={side}
            align={align}
            sideOffset={6}
            className={cn(
              'z-[60] max-w-xs rounded-[3px] border border-strong bg-panel px-2.5 py-1.5 text-[12.5px] text-fg-primary shadow-panel',
              'flex items-center gap-2 font-mono leading-snug',
              className,
            )}
          >
            <div className="min-w-0 flex-1">{resolvedContent}</div>
            {shortcut ? (
              <kbd className="rounded-[2px] border border-subtle bg-base px-1 py-0.5 text-[10px] text-fg-muted">
                {shortcut}
              </kbd>
            ) : null}
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      ) : null}
    </TooltipPrimitive.Root>
  );
}
