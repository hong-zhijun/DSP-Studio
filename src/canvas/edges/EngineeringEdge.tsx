import {
  BaseEdge,
  EdgeLabelRenderer,
  getSmoothStepPath,
  type Edge,
  type EdgeProps,
} from '@xyflow/react';
import { memo } from 'react';
import { GameIcon } from '@/components/ui';
import { BELT_SPECS } from '@/data/belts';
import { ITEMS_BY_ID } from '@/data/items';
import { cn } from '@/lib/cn';
import { useEdgeRuntime } from '@/stores';
import type { EngineeringEdgeData, SemanticTone } from '@/types';

const LABEL_TONE_TEXT: Record<SemanticTone, string> = {
  teal: 'text-teal border-teal/40',
  blue: 'text-sky border-sky/40',
  orange: 'text-amber border-amber/40',
  red: 'text-danger border-danger/40',
  purple: 'text-quantum border-quantum/40',
  muted: 'text-fg-muted border-subtle',
};

export const EngineeringEdge = memo(function EngineeringEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  selected,
  data,
}: EdgeProps<Edge<EngineeringEdgeData>>) {
  const runtime = useEdgeRuntime(id);
  const beltTier = data?.beltTier ?? 1;
  const beltSpec = BELT_SPECS[beltTier];

  const [edgePath, labelX, labelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    borderRadius: 4,
    offset: 18,
  });

  const utilization = runtime?.utilization ?? 0;
  const flowRate = runtime?.flowRatePerMin ?? 0;
  const isBlocked = Boolean(runtime?.blocked);
  const isOverloaded = !isBlocked && utilization > 0.92;
  const isActive = Boolean(runtime?.active);

  const carriedItemId = runtime?.itemId ?? data?.itemId ?? null;
  const carriedItem = carriedItemId ? ITEMS_BY_ID[carriedItemId] : null;

  let strokeColor = 'var(--wire-default)';
  if (selected) {
    strokeColor = 'var(--accent-teal)';
  } else if (isBlocked) {
    strokeColor = 'var(--accent-red)';
  } else if (isOverloaded) {
    strokeColor = 'var(--accent-orange)';
  } else if (beltTier === 3) {
    strokeColor = 'var(--accent-blue)';
  } else if (beltTier === 2) {
    strokeColor = 'var(--accent-teal)';
  }

  const labelTone: SemanticTone = isBlocked
    ? 'red'
    : isOverloaded
      ? 'orange'
      : !isActive
        ? 'muted'
        : (runtime?.itemTone ?? beltSpec.tone);

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        style={{
          stroke: strokeColor,
          strokeWidth: selected ? 2.6 : beltTier >= 2 ? 2.2 : 1.9,
          transition: 'stroke 120ms ease',
        }}
      />
      <EdgeLabelRenderer>
        <div
          style={{
            transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
          }}
          className={cn(
            'nodrag nopan pointer-events-none absolute flex items-center gap-1 rounded-[2px] border bg-panel/95 px-1.5 py-[1px] font-mono text-[10px] font-semibold leading-tight tabular-nums',
            selected && 'border-teal ring-1 ring-teal/30',
            LABEL_TONE_TEXT[labelTone],
          )}
        >
          {carriedItem ? (
            <GameIcon
              kind="item"
              id={carriedItem.id}
              size={12}
              fallbackCode={carriedItem.shortCode}
              fallbackTone={carriedItem.tone}
            />
          ) : null}
          <span>{beltSpec.code}</span>
          <span>·</span>
          <span>
            {isBlocked
              ? 'BLOCKED'
              : `${flowRate.toFixed(0)}/m`}
          </span>
        </div>
      </EdgeLabelRenderer>
    </>
  );
});
