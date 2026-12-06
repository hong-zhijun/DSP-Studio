import * as PopoverPrimitive from '@radix-ui/react-popover';
import { X } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface AppPopoverProps {
  trigger: ReactNode;
  children: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  side?: 'top' | 'right' | 'bottom' | 'left';
  align?: 'start' | 'center' | 'end';
  title?: string;
  className?: string;
}

export function AppPopover({
  trigger,
  children,
  open: controlledOpen,
  onOpenChange,
  side = 'bottom',
  align = 'end',
  title,
  className,
}: AppPopoverProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const isControlled = controlledOpen !== undefined;
  const isOpen = isControlled ? controlledOpen : internalOpen;

  const contentRef = useRef<HTMLDivElement | null>(null);
  const rawId = useId();
  const popoverId = rawId.replace(/[^a-zA-Z0-9_-]/g, '');

  const setOpen = useCallback(
    (next: boolean) => {
      if (!isControlled) setInternalOpen(next);
      onOpenChange?.(next);
    },
    [isControlled, onOpenChange],
  );

  // Capture-phase outside click dismissal: React Flow (d3-zoom / d3-drag) stops
  // pointer/mouse event propagation on panes & nodes, which blocks Radix's
  // bubble-phase DismissableLayer from noticing outside clicks on the canvas.
  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDownCapture = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (contentRef.current?.contains(target)) return;
      if (
        target instanceof Element &&
        target.closest(`[data-dsp-popover-trigger="${popoverId}"]`)
      ) {
        return;
      }
      setOpen(false);
    };

    const handleWheelCapture = (event: WheelEvent) => {
      const target = event.target as Node | null;
      if (!target || contentRef.current?.contains(target)) return;
      setOpen(false);
    };

    document.addEventListener('pointerdown', handlePointerDownCapture, true);
    document.addEventListener('wheel', handleWheelCapture, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDownCapture, true);
      document.removeEventListener('wheel', handleWheelCapture, true);
    };
  }, [isOpen, popoverId, setOpen]);

  return (
    <PopoverPrimitive.Root open={isOpen} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger asChild data-dsp-popover-trigger={popoverId}>
        {trigger}
      </PopoverPrimitive.Trigger>
      {isOpen ? (
        <PopoverPrimitive.Portal>
          <PopoverPrimitive.Content
            ref={contentRef}
            side={side}
            align={align}
            sideOffset={6}
            className={cn(
              'z-50 min-w-[220px] rounded-[4px] border border-strong bg-panel p-2.5 text-[13px] text-fg-primary shadow-panel focus:outline-none',
              className,
            )}
          >
            {title ? (
              <div className="mb-2 flex items-center justify-between gap-2 border-b border-subtle pb-1.5">
                <span className="truncate text-[12px] font-bold tracking-wider text-fg-secondary uppercase">
                  {title}
                </span>
                <PopoverPrimitive.Close
                  aria-label="关闭弹出层"
                  className="inline-flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded-[2px] text-fg-muted transition-colors hover:bg-hover hover:text-fg-primary"
                >
                  <X className="h-3 w-3" />
                </PopoverPrimitive.Close>
              </div>
            ) : null}
            {children}
          </PopoverPrimitive.Content>
        </PopoverPrimitive.Portal>
      ) : null}
    </PopoverPrimitive.Root>
  );
}
