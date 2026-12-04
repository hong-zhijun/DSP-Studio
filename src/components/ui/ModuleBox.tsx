import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface ModuleBoxProps {
  /** Engineering header in EN // 中文 format */
  title: string;
  /** Optional status slot aligned to top-right */
  status?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}

export function ModuleBox({
  title,
  status,
  children,
  className,
  bodyClassName,
}: ModuleBoxProps) {
  return (
    <section
      className={cn(
        'rounded-[4px] border border-subtle bg-header p-2.5',
        className,
      )}
    >
      <header className="mb-2 flex items-center justify-between gap-2 border-b border-subtle pb-1.5 text-[12px] font-bold tracking-wide text-fg-secondary">
        <span className="truncate">{title}</span>
        {status !== undefined ? (
          <div className="shrink-0 tabular-nums">{status}</div>
        ) : null}
      </header>
      <div className={cn('space-y-1.5', bodyClassName)}>{children}</div>
    </section>
  );
}
