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
import { SORTER_SPECS } from '@/data/sorters';
import { cn } from '@/lib/cn';
import { useEdgeRuntime } from '@/stores';
import type { EngineeringEdgeData, ProliferatorTier, SemanticTone } from '@/types';
import { BELT_EDGE_BORDER_RADIUS, BELT_EDGE_OFFSET } from '../beltGeometry';

const LABEL_TONE_TEXT: Record<SemanticTone, string> = {
  teal: 'text-teal border-teal/50',
  blue: 'text-sky border-sky/50',
  orange: 'text-amber border-amber/50',
  red: 'text-danger border-danger/60',
  purple: 'text-quantum border-quantum/50',
  muted: 'text-fg-muted border-subtle',
};

const SPRAY_LABEL_CLASS: Record<1 | 2 | 3, string> = {
  1: 'text-amber',
  2: 'text-teal',
  3: 'text-sky',
};

function formatSprayCode(level: ProliferatorTier): string {
  switch (level) {
    case 3:
      return 'Mk.III';
    case 2:
      return 'Mk.II';
    case 1:
      return 'Mk.I';
    default:
      return '';
  }
}

export const EngineeringEdge = memo(function EngineeringEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  sourceHandleId,
  targetHandleId,
  selected,
  data,
}: EdgeProps<Edge<EngineeringEdgeData>>) {
  const runtime = useEdgeRuntime(id);
  const beltTier = data?.beltTier ?? 1;
  const beltSpec = BELT_SPECS[beltTier];

  const isUnderground =
    data?.isUnderground === true ||
    (sourceHandleId === 'ug-out' && targetHandleId === 'ug-in');
  const isVeinCoupling = data?.isVeinCoupling === true;

  const [edgePath, labelX, labelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    borderRadius: BELT_EDGE_BORDER_RADIUS,
    offset: BELT_EDGE_OFFSET,
  });

  const utilization = runtime?.utilization ?? 0;
  const flowRate = runtime?.flowRatePerMin ?? 0;
  const capacityPerMin = runtime?.capacityPerMin ?? beltSpec.ratePerMin;
  const stackLayers = runtime?.stackLayers ?? 1;
  const sprayLevel: ProliferatorTier = runtime?.sprayLevel ?? 0;
  const isBlocked = Boolean(runtime?.blocked);
  const isSorterBottlenecked =
    !isBlocked && !isVeinCoupling && Boolean(runtime?.sorterBottlenecked);
  const isOverloaded = !isBlocked && !isVeinCoupling && utilization > 0.92;
  const isActive = Boolean(runtime?.active);
  const sorterCount = runtime?.sorterCount ?? data?.sorterCount ?? 0;
  const sorterTier = runtime?.sorterTier ?? data?.sorterTier ?? beltTier;
  const sorterSpec = SORTER_SPECS[sorterTier] ?? SORTER_SPECS[1];
  const sorterCapPerMin = runtime?.sorterCapPerMin ?? null;

  const carriedItemId = runtime?.itemId ?? data?.itemId ?? null;
  const carriedItem = carriedItemId ? ITEMS_BY_ID[carriedItemId] : null;

  // Underground & vein-coupling edges draw dashed engineering SVG lines.
  // Surface double-rail conveyor belts are drawn on the high-FPS Belt Canvas Layer;
  // here we keep a wide hit target + clean selection glow.
  let strokeColor = 'transparent';
  let strokeWidth = 2;
  let strokeDasharray: string | undefined;

  if (isUnderground) {
    strokeColor = selected
      ? 'var(--accent-teal)'
      : isBlocked
        ? 'var(--accent-red)'
        : isOverloaded
          ? 'var(--accent-orange)'
          : beltTier === 3
            ? 'var(--accent-blue)'
            : beltTier === 2
              ? 'var(--accent-teal)'
              : 'var(--accent-orange)';
    strokeWidth = selected ? 2.8 : 2.1;
    strokeDasharray = '7 5';
  } else if (isVeinCoupling) {
    strokeColor = selected
      ? 'var(--accent-teal)'
      : isBlocked
        ? 'var(--accent-red)'
        : 'var(--accent-blue)';
    strokeWidth = selected ? 2.5 : 1.8;
    strokeDasharray = '4 3';
  } else if (selected) {
    strokeColor = 'var(--accent-teal)';
    strokeWidth = 3.2;
  }

  const labelTone: SemanticTone = isBlocked
    ? 'red'
    : isOverloaded || isSorterBottlenecked
      ? 'orange'
      : !isActive
        ? 'muted'
        : (runtime?.itemTone ?? beltSpec.tone);

  // Keep canvas crisp: show label pill when selected, blocked, overloaded, sorter-bottlenecked, or underground
  const showLabel =
    selected || isBlocked || isOverloaded || isSorterBottlenecked || isUnderground;

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        interactionWidth={22}
        style={{
          stroke: strokeColor,
          strokeWidth,
          strokeDasharray,
          opacity: isUnderground && !selected ? 0.78 : isVeinCoupling && !selected ? 0.65 : 1,
          transition: 'stroke 120ms ease, opacity 120ms ease',
        }}
      />
      {showLabel ? (
        <EdgeLabelRenderer>
          <div
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            }}
            className={cn(
              'nodrag nopan pointer-events-none absolute flex items-center gap-1 rounded-[2px] border bg-panel/95 px-1.5 py-[1px] font-mono text-[10px] font-semibold leading-tight tabular-nums shadow-panel',
              selected && 'border-teal ring-1 ring-teal/35',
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
            {isUnderground ? (
              <span>{data?.label ?? '地下隧道'}</span>
            ) : isVeinCoupling ? (
              <span>矿脉耦合</span>
            ) : (
              <span>
                {beltSpec.code}
                {sorterCount > 0 ? `/${sorterSpec.code}` : ''}
              </span>
            )}
            <span>·</span>
            <span>
              {isBlocked
                ? 'BLOCKED'
                : isSorterBottlenecked && sorterCapPerMin !== null
                  ? `爪限 ${flowRate.toFixed(0)}/${sorterCapPerMin.toFixed(0)}/m`
                  : selected && !isVeinCoupling
                    ? `${flowRate.toFixed(0)} / ${capacityPerMin.toFixed(0)} /m`
                    : isOverloaded
                      ? `FULL ${flowRate.toFixed(0)}/${capacityPerMin.toFixed(0)}/m`
                      : `${flowRate.toFixed(0)}/m`}
            </span>
            {!isVeinCoupling && stackLayers > 1 ? (
              <>
                <span>·</span>
                <span className="text-sky">
                  ×{stackLayers}集装
                </span>
              </>
            ) : null}
            {!isVeinCoupling && sprayLevel !== 0 ? (
              <>
                <span>·</span>
                <span className={SPRAY_LABEL_CLASS[sprayLevel]}>
                  {formatSprayCode(sprayLevel)}喷涂
                </span>
              </>
            ) : null}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
});
