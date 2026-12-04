import { Toaster, toast as sonnerToast } from 'sonner';
import { cn } from '@/lib/cn';

type ToastTone = 'info' | 'success' | 'warning' | 'error';

const TONE_ACCENT_BAR: Record<ToastTone, string> = {
  info: 'border-l-sky',
  success: 'border-l-teal',
  warning: 'border-l-amber',
  error: 'border-l-danger',
};

const TONE_BADGE: Record<ToastTone, { text: string; className: string }> = {
  info: { text: 'INFO', className: 'bg-sky-soft text-sky' },
  success: { text: 'OK', className: 'bg-teal-soft text-teal' },
  warning: { text: 'WARN', className: 'bg-amber-soft text-amber' },
  error: { text: 'ERR', className: 'bg-danger-soft text-danger' },
};

export interface ToastOptions {
  description?: string;
  duration?: number;
}

function showEngineeringToast(
  tone: ToastTone,
  title: string,
  options?: ToastOptions,
) {
  const badge = TONE_BADGE[tone];
  return sonnerToast.custom(
    (id) => (
      <div
        role="status"
        className={cn(
          'flex w-[320px] items-start justify-between gap-2 rounded-[4px] border border-strong border-l-2 bg-panel px-3 py-2.5 font-mono text-[11.5px] text-fg-primary shadow-panel',
          TONE_ACCENT_BAR[tone],
        )}
      >
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-center gap-1.5">
            <span
              className={cn(
                'rounded-[2px] px-1 py-[1px] text-[9.5px] font-bold tracking-wider',
                badge.className,
              )}
            >
              {badge.text}
            </span>
            <span className="truncate font-semibold text-fg-primary">
              {title}
            </span>
          </div>
          {options?.description ? (
            <p className="text-[11px] leading-snug text-fg-secondary">
              {options.description}
            </p>
          ) : null}
        </div>
        <button
          type="button"
          onClick={() => sonnerToast.dismiss(id)}
          aria-label="关闭通知"
          className="shrink-0 rounded-[2px] px-1 text-[10px] text-fg-muted hover:bg-hover hover:text-fg-primary cursor-pointer"
        >
          [×]
        </button>
      </div>
    ),
    {
      duration: options?.duration ?? 3200,
    },
  );
}

export const toast = {
  info: (title: string, options?: ToastOptions) =>
    showEngineeringToast('info', title, options),
  success: (title: string, options?: ToastOptions) =>
    showEngineeringToast('success', title, options),
  warning: (title: string, options?: ToastOptions) =>
    showEngineeringToast('warning', title, options),
  error: (title: string, options?: ToastOptions) =>
    showEngineeringToast('error', title, options),
  dismiss: (id?: string | number) => sonnerToast.dismiss(id),
};

export function AppToaster() {
  return (
    <Toaster
      position="bottom-right"
      gap={8}
      visibleToasts={4}
      toastOptions={{
        unstyled: true,
      }}
    />
  );
}
