import * as DialogPrimitive from '@radix-ui/react-dialog';
import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AlertTriangle } from 'lucide-react';
import { cn } from '@/lib/cn';
import { AppButton } from './AppButton';

export interface ConfirmOptions {
  title: string;
  subtitle?: string;
  message: ReactNode;
  confirmText?: string;
  cancelText?: string;
  tone?: 'warning' | 'danger';
}

export interface ConfirmDialogProps extends ConfirmOptions {
  open: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  subtitle,
  message,
  confirmText = '确认执行',
  cancelText = '取消',
  tone = 'warning',
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const isDanger = tone === 'danger';

  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onCancel();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-overlay backdrop-blur-[2px]" />
        <DialogPrimitive.Content
          className={cn(
            'fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] max-w-[420px] -translate-x-1/2 -translate-y-1/2',
            'rounded-[4px] border border-strong border-l-2 bg-panel text-fg-primary shadow-panel focus:outline-none overflow-hidden',
            isDanger ? 'border-l-danger' : 'border-l-amber',
          )}
        >
          <header className="flex items-center justify-between gap-2 border-b border-subtle bg-header px-3.5 py-2.5">
            <DialogPrimitive.Title className="flex items-center gap-2 truncate text-[13px] font-bold tracking-wide">
              <AlertTriangle
                className={cn(
                  'h-4 w-4 shrink-0',
                  isDanger ? 'text-danger' : 'text-amber',
                )}
              />
              <span className="truncate">
                {title}
                {subtitle ? (
                  <span className="ml-1.5 font-normal text-fg-secondary">
                    // {subtitle}
                  </span>
                ) : null}
              </span>
            </DialogPrimitive.Title>
            <DialogPrimitive.Close
              aria-label="关闭确认框"
              className="shrink-0 rounded-[3px] border border-subtle bg-cell px-1.5 py-0.5 text-[10px] font-semibold text-fg-secondary hover:border-teal hover:bg-hover hover:text-fg-primary cursor-pointer"
            >
              [ESC]
            </DialogPrimitive.Close>
          </header>

          <DialogPrimitive.Description asChild>
            <div className="p-3.5 text-[12px] leading-relaxed text-fg-secondary">
              {message}
            </div>
          </DialogPrimitive.Description>

          <footer className="flex items-center justify-end gap-2 border-t border-subtle bg-header px-3.5 py-2.5">
            <AppButton variant="default" size="sm" onClick={onCancel}>
              {cancelText}
            </AppButton>
            <AppButton
              variant={isDanger ? 'danger' : 'primary'}
              size="sm"
              onClick={onConfirm}
            >
              {confirmText}
            </AppButton>
          </footer>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmFn | null>(null);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<(ConfirmOptions & { open: boolean }) | null>(
    null,
  );
  const resolverRef = useRef<((result: boolean) => void) | null>(null);

  const confirm = useCallback<ConfirmFn>((options) => {
    return new Promise<boolean>((resolve) => {
      if (resolverRef.current) {
        resolverRef.current(false);
      }
      resolverRef.current = resolve;
      setState({ ...options, open: true });
    });
  }, []);

  const handleClose = useCallback((confirmed: boolean) => {
    setState((prev) => (prev ? { ...prev, open: false } : null));
    if (resolverRef.current) {
      resolverRef.current(confirmed);
      resolverRef.current = null;
    }
  }, []);

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {state ? (
        <ConfirmDialog
          open={state.open}
          title={state.title}
          subtitle={state.subtitle}
          message={state.message}
          confirmText={state.confirmText}
          cancelText={state.cancelText}
          tone={state.tone}
          onConfirm={() => handleClose(true)}
          onCancel={() => handleClose(false)}
        />
      ) : null}
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): ConfirmFn {
  const ctx = useContext(ConfirmContext);
  if (!ctx) {
    throw new Error('useConfirm() must be used inside <ConfirmProvider />');
  }
  return ctx;
}
