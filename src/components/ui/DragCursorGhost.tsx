import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/cn';
import type { SemanticTone } from '@/types';
import { StateTag } from './StateTag';

export interface DragCursorGhostProps {
  open: boolean;
  clientX: number | null;
  clientY: number | null;
  label: string;
  icon?: ReactNode;
  badgeText?: string;
  tone?: SemanticTone;
  className?: string;
}

const BORDER_BY_TONE: Record<SemanticTone, string> = {
  teal: 'border-teal border-l-teal',
  blue: 'border-sky border-l-sky',
  orange: 'border-amber border-l-amber',
  red: 'border-danger border-l-danger',
  purple: 'border-quantum border-l-quantum',
  muted: 'border-strong border-l-strong',
};

export function DragCursorGhost({
  open,
  clientX,
  clientY,
  label,
  icon,
  badgeText = 'DEPLOY',
  tone = 'teal',
  className,
}: DragCursorGhostProps) {
  if (
    !open ||
    clientX === null ||
    clientY === null ||
    typeof document === 'undefined'
  ) {
    return null;
  }

  return createPortal(
    <div
      aria-hidden="true"
      style={{
        transform: `translate3d(${Math.round(clientX + 14)}px, ${Math.round(clientY + 12)}px, 0)`,
      }}
      className={cn(
        'pointer-events-none fixed left-0 top-0 z-[95] flex items-center gap-2 rounded-[3px] border border-l-2 bg-panel px-2.5 py-1.5 font-mono text-[12px] font-semibold text-fg-primary shadow-panel select-none tabular-nums',
        BORDER_BY_TONE[tone],
        className,
      )}
    >
      {icon ? <span className="shrink-0">{icon}</span> : null}
      <span className="max-w-[210px] truncate">{label}</span>
      {badgeText ? <StateTag tone={tone}>{badgeText}</StateTag> : null}
    </div>,
    document.body,
  );
}
