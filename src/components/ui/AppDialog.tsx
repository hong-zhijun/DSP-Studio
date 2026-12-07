import * as DialogPrimitive from '@radix-ui/react-dialog';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface AppDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Engineering header prefix (e.g. "STORAGE") */
  title: string;
  /** Subtitle after "//" (e.g. "存档管理与导入导出") */
  subtitle?: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  className?: string;
  bodyClassName?: string;
}

const DIALOG_WIDTHS = {
  sm: 'max-w-[400px]',
  md: 'max-w-[520px]',
  lg: 'max-w-[680px]',
  xl: 'max-w-[860px]',
  '2xl': 'max-w-[1220px]',
};

export function AppDialog({
  open,
  onOpenChange,
  title,
  subtitle,
  description,
  children,
  footer,
  size = 'md',
  className,
  bodyClassName,
}: AppDialogProps) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-overlay backdrop-blur-[2px]" />
        <DialogPrimitive.Content
          className={cn(
            'fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2',
            'rounded-[4px] border border-strong bg-panel text-fg-primary shadow-panel focus:outline-none',
            'flex max-h-[85vh] flex-col overflow-hidden',
            DIALOG_WIDTHS[size],
            className,
          )}
        >
          <header className="flex items-center justify-between gap-3 border-b border-subtle bg-header px-3.5 py-2.5">
            <div className="min-w-0">
              <DialogPrimitive.Title className="truncate text-[15px] font-bold tracking-wide text-fg-primary">
                <span>{title}</span>
                {subtitle ? (
                  <span className="ml-1.5 font-normal text-fg-secondary">
                    // {subtitle}
                  </span>
                ) : null}
              </DialogPrimitive.Title>
              {description ? (
                <DialogPrimitive.Description className="mt-0.5 text-[12.5px] text-fg-muted">
                  {description}
                </DialogPrimitive.Description>
              ) : (
                <DialogPrimitive.Description className="sr-only">
                  {title}
                </DialogPrimitive.Description>
              )}
            </div>
            <DialogPrimitive.Close
              aria-label="关闭对话框"
              className="shrink-0 rounded-[3px] border border-subtle bg-cell px-1.5 py-0.5 text-[10.5px] font-semibold text-fg-secondary transition-colors hover:border-teal hover:bg-hover hover:text-fg-primary cursor-pointer"
            >
              [ESC]
            </DialogPrimitive.Close>
          </header>

          <div className={cn('flex-1 overflow-y-auto p-3.5 text-[13px]', bodyClassName)}>
            {children}
          </div>

          {footer ? (
            <footer className="flex items-center justify-end gap-2 border-t border-subtle bg-header px-3.5 py-2.5">
              {footer}
            </footer>
          ) : null}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
