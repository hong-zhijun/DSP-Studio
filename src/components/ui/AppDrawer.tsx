import * as DialogPrimitive from '@radix-ui/react-dialog';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface AppDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  subtitle?: string;
  side?: 'left' | 'right';
  widthClassName?: string;
  children: ReactNode;
  footer?: ReactNode;
}

export function AppDrawer({
  open,
  onOpenChange,
  title,
  subtitle,
  side = 'right',
  widthClassName = 'w-[420px] max-w-[92vw]',
  children,
  footer,
}: AppDrawerProps) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-overlay backdrop-blur-[2px]" />
        <DialogPrimitive.Content
          className={cn(
            'fixed top-0 bottom-0 z-50 flex flex-col bg-panel text-fg-primary shadow-panel focus:outline-none',
            side === 'right'
              ? 'right-0 border-l border-strong'
              : 'left-0 border-r border-strong',
            widthClassName,
          )}
        >
          <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-subtle bg-header px-3.5">
            <DialogPrimitive.Title className="truncate text-[14.5px] font-bold tracking-wide text-fg-primary">
              {title}
              {subtitle ? (
                <span className="ml-1.5 font-normal text-fg-secondary">
                  // {subtitle}
                </span>
              ) : null}
            </DialogPrimitive.Title>
            <DialogPrimitive.Description className="sr-only">
              {title}
            </DialogPrimitive.Description>
            <DialogPrimitive.Close
              aria-label="关闭抽屉"
              className="shrink-0 rounded-[3px] border border-subtle bg-cell px-1.5 py-0.5 text-[10px] font-semibold text-fg-secondary hover:border-teal hover:bg-hover hover:text-fg-primary cursor-pointer"
            >
              [ESC]
            </DialogPrimitive.Close>
          </header>

          <div className="flex-1 overflow-y-auto p-3.5 text-[13px]">
            {children}
          </div>

          {footer ? (
            <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-subtle bg-header px-3.5 py-2.5">
              {footer}
            </footer>
          ) : null}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
