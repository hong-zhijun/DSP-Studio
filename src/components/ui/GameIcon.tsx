import { memo, useState } from 'react';
import { ITEMS_BY_ID, type ItemId } from '@/data/items';
import { cn } from '@/lib/cn';
import type { SemanticTone } from '@/types';

const knownFailedIconSrcs = new Set<string>();

export interface GameIconProps {
  kind: 'item' | 'building' | 'planet';
  id: string;
  size?: number;
  alt?: string;
  fallbackCode?: string;
  fallbackTone?: SemanticTone;
  className?: string;
}

const FALLBACK_TONE_CLASSES: Record<SemanticTone, string> = {
  teal: 'border-teal/60 bg-teal-soft text-teal',
  blue: 'border-sky/60 bg-sky-soft text-sky',
  orange: 'border-amber/60 bg-amber-soft text-amber',
  red: 'border-danger/60 bg-danger-soft text-danger',
  purple: 'border-quantum/60 bg-quantum-soft text-quantum',
  muted: 'border-strong bg-cell text-fg-secondary',
};

function deriveFallbackCode(id: string, fallbackCode?: string): string {
  if (fallbackCode && fallbackCode.trim().length > 0) {
    return fallbackCode.trim().slice(0, 3).toUpperCase();
  }
  const parts = id.split('_').filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1].slice(0, 2)).toUpperCase();
  }
  return id.slice(0, 3).toUpperCase();
}

export const GameIcon = memo(function GameIcon({
  kind,
  id,
  size = 20,
  alt,
  fallbackCode,
  fallbackTone = 'teal',
  className,
}: GameIconProps) {
  const effectiveKind =
    kind === 'item' && ITEMS_BY_ID[id as ItemId]?.iconKind === 'building'
      ? 'building'
      : kind;
  const src =
    effectiveKind === 'item'
      ? `/icons/items/${id}.png`
      : effectiveKind === 'building'
        ? `/icons/buildings/${id}.png`
        : `/icons/planets/${id}.png`;
  const [failedSrc, setFailedSrc] = useState<string | null>(() =>
    knownFailedIconSrcs.has(src) ? src : null,
  );
  const failed = failedSrc === src || knownFailedIconSrcs.has(src);

  const code = deriveFallbackCode(id, fallbackCode);
  const fontSize = size <= 16 ? 8 : size <= 22 ? 9 : 10;

  return (
    <span
      style={{ width: size, height: size }}
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[2px] select-none',
        failed && ['border font-mono font-bold leading-none', FALLBACK_TONE_CLASSES[fallbackTone]],
        className,
      )}
    >
      {failed ? (
        <span style={{ fontSize }} className="tracking-tighter">
          {code}
        </span>
      ) : (
        <img
          src={src}
          alt={alt ?? id}
          width={size}
          height={size}
          draggable={false}
          decoding="async"
          onError={() => {
            knownFailedIconSrcs.add(src);
            setFailedSrc(src);
          }}
          className="pointer-events-none h-full w-full aspect-square object-contain shrink-0"
        />
      )}
    </span>
  );
});
