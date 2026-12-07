import { HelpCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { AppPopover } from './AppPopover';

export interface HelpHintProps {
  /** Popover header label (e.g. "增产喷涂规则") */
  title?: string;
  /** Concise explanation shown only when the user clicks the `?` icon */
  content: ReactNode;
  side?: 'top' | 'right' | 'bottom' | 'left';
  align?: 'start' | 'center' | 'end';
  ariaLabel?: string;
  className?: string;
  popoverClassName?: string;
}

/**
 * Compact engineering `?` help button backed by AppPopover.
 * Keeps dense inspector/dialog surfaces free of verbose inline paragraphs.
 */
export function HelpHint({
  title,
  content,
  side = 'top',
  align = 'end',
  ariaLabel = '查看说明',
  className,
  popoverClassName,
}: HelpHintProps) {
  return (
    <AppPopover
      title={title}
      side={side}
      align={align}
      className={cn('max-w-[300px] text-[11.5px] leading-relaxed text-fg-secondary', popoverClassName)}
      trigger={
        <button
          type="button"
          aria-label={ariaLabel}
          onClick={(e) => e.stopPropagation()}
          className={cn(
            'inline-flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded-[2px] text-fg-muted transition-colors hover:bg-hover hover:text-sky focus:outline-none',
            className,
          )}
        >
          <HelpCircle className="h-3.5 w-3.5" />
        </button>
      }
    >
      {typeof content === 'string' ? <p className="leading-relaxed">{content}</p> : content}
    </AppPopover>
  );
}
