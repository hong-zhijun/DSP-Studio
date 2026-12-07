import {
  BaseEdge,
  EdgeLabelRenderer,
  useReactFlow,
  useStoreApi,
  type Edge,
  type EdgeProps,
} from '@xyflow/react';
import { memo, type PointerEvent as ReactPointerEvent } from 'react';
import { GameIcon } from '@/components/ui';
import { BELT_SPECS } from '@/data/belts';
import { ITEMS_BY_ID } from '@/data/items';
import { cn } from '@/lib/cn';
import { tryUpdateEdgeWaypoints } from '@/services/factoryActions';
import { useAuthStore, useEdgeRuntime, useGraphStore } from '@/stores';
import type {
  BeltWaypoint,
  EngineeringEdgeData,
  ProliferatorTier,
  SemanticTone,
} from '@/types';
import {
  buildBeltEdgeGeometry,
  resolveNodeHandlePositionFromGraph,
  validateSurfaceBeltRoute,
} from '../beltGeometry';
import {
  getNodeBounds,
  getNodeSpatialIndex,
  snapPointToBeltLane,
} from '../layoutCollision';
import { useCanvasInteractionStore } from '../useCanvasInteractionStore';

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
  source,
  target,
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
  const { screenToFlowPosition } = useReactFlow();
  const rfStoreApi = useStoreApi();
  const runtime = useEdgeRuntime(id);
  const isVisitor = useAuthStore((s) => s.visitorMode.active);
  const isDragConflicting = useCanvasInteractionStore((s) =>
    s.conflictingEdgeIds.has(id),
  );
  const edgeWpPreview = useCanvasInteractionStore((s) =>
    s.edgeWaypointPreview?.edgeId === id ? s.edgeWaypointPreview : null,
  );
  const beltTier = data?.beltTier ?? 1;
  const beltSpec = BELT_SPECS[beltTier];

  const isUnderground =
    data?.isUnderground === true ||
    (sourceHandleId === 'ug-out' && targetHandleId === 'ug-in');
  const isVeinCoupling = data?.isVeinCoupling === true;

  const activeWaypoints = edgeWpPreview
    ? edgeWpPreview.waypoints
    : data?.waypoints;

  // Read endpoint node bounding boxes so SVG hit/selection path matches back-side detour routing identically
  const rfLookup = rfStoreApi.getState().nodeLookup;
  const graphStateForBounds = useGraphStore.getState();
  const activeGraphForBounds =
    graphStateForBounds.graphs[graphStateForBounds.activeBoardId];
  const srcInt = rfLookup.get(source);
  const tgtInt = rfLookup.get(target);
  const nodeLookupMap =
    (!srcInt || !tgtInt) && activeGraphForBounds
      ? getNodeSpatialIndex(activeGraphForBounds.nodes).nodeById
      : null;
  const srcGraphNode = !srcInt ? nodeLookupMap?.get(source) : undefined;
  const tgtGraphNode = !tgtInt ? nodeLookupMap?.get(target) : undefined;
  const srcBounds = srcInt
    ? {
        x: srcInt.internals.positionAbsolute.x,
        y: srcInt.internals.positionAbsolute.y,
        width: srcInt.measured?.width ?? 220,
        height: srcInt.measured?.height ?? 110,
      }
    : srcGraphNode
      ? getNodeBounds(srcGraphNode)
      : undefined;
  const tgtBounds = tgtInt
    ? {
        x: tgtInt.internals.positionAbsolute.x,
        y: tgtInt.internals.positionAbsolute.y,
        width: tgtInt.measured?.width ?? 220,
        height: tgtInt.measured?.height ?? 110,
      }
    : tgtGraphNode
      ? getNodeBounds(tgtGraphNode)
      : undefined;

  const geom = buildBeltEdgeGeometry(
    { x: sourceX, y: sourceY, position: sourcePosition, nodeBounds: srcBounds },
    { x: targetX, y: targetY, position: targetPosition, nodeBounds: tgtBounds },
    !isUnderground && !isVeinCoupling ? activeWaypoints : undefined,
  );
  const { svgPath: edgePath, labelX, labelY } = geom;

  const utilization = runtime?.utilization ?? 0;
  const flowRate = runtime?.flowRatePerMin ?? 0;
  const capacityPerMin = runtime?.capacityPerMin ?? beltSpec.ratePerMin;
  const stackLayers = runtime?.stackLayers ?? 1;
  const sprayLevel: ProliferatorTier = runtime?.sprayLevel ?? 0;
  const isBlocked = Boolean(runtime?.blocked);
  const isMismatch = isBlocked && runtime?.blockedReason === 'mismatch';
  const expectedItem =
    isMismatch && runtime?.expectedItemId
      ? ITEMS_BY_ID[runtime.expectedItemId] ?? null
      : null;
  const isOverloaded = !isBlocked && !isVeinCoupling && utilization > 0.92;
  const isActive = Boolean(runtime?.active);

  const carriedItemId = runtime?.itemId ?? data?.itemId ?? null;
  const carriedItem = carriedItemId ? ITEMS_BY_ID[carriedItemId] : null;

  // Underground & vein-coupling edges draw dashed engineering SVG lines.
  // Surface double-rail conveyor belts are drawn on the high-FPS Belt Canvas Layer;
  // here we keep a wide hit target + clean selection glow.
  let strokeColor = 'transparent';
  let strokeWidth = 2;
  let strokeDasharray: string | undefined;

  if (isUnderground) {
    strokeColor = isDragConflicting
      ? 'var(--accent-red)'
      : selected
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
    strokeWidth = isDragConflicting ? 3.2 : selected ? 2.8 : 2.1;
    strokeDasharray = '7 5';
  } else if (isVeinCoupling) {
    strokeColor = selected
      ? 'var(--accent-teal)'
      : isBlocked
        ? 'var(--accent-red)'
        : 'var(--accent-blue)';
    strokeWidth = selected ? 2.5 : 1.8;
    strokeDasharray = '4 3';
  } else if (edgeWpPreview?.blocked || isDragConflicting) {
    strokeColor = 'var(--accent-red)';
    strokeWidth = 3.4;
  } else if (selected) {
    strokeColor = 'var(--accent-teal)';
    strokeWidth = 3.2;
  }

  const labelTone: SemanticTone = isBlocked
    ? 'red'
    : isOverloaded
      ? 'orange'
      : !isActive
        ? 'muted'
        : (runtime?.itemTone ?? beltSpec.tone);

  const showLabel =
    selected || isBlocked || isOverloaded || isUnderground;
  const canEditWaypoints =
    Boolean(selected) && !isVisitor && !isUnderground && !isVeinCoupling;

  const startWaypointHandleDrag = (
    event: ReactPointerEvent<HTMLButtonElement>,
    mode: 'move' | 'insert',
    index: number,
  ) => {
    if (event.button !== 0 || isVisitor) return;
    event.stopPropagation();
    event.preventDefault();

    const baseWaypoints: BeltWaypoint[] = activeWaypoints
      ? activeWaypoints.map((w) => ({ x: w.x, y: w.y }))
      : [];

    let latestWaypoints: BeltWaypoint[] = baseWaypoints;
    let latestBlocked = false;

    const evaluateAndPreview = (clientX: number, clientY: number) => {
      const snapped = snapPointToBeltLane(
        screenToFlowPosition({ x: clientX, y: clientY }),
      );
      const next = baseWaypoints.map((w) => ({ x: w.x, y: w.y }));
      if (mode === 'move') {
        next[index] = snapped;
      } else {
        next.splice(index, 0, snapped);
      }
      latestWaypoints = next;

      const graphState = useGraphStore.getState();
      const activeGraph = graphState.graphs[graphState.activeBoardId];
      if (!activeGraph) return;
      const nodeById = getNodeSpatialIndex(activeGraph.nodes).nodeById;
      const srcNode = nodeById.get(source);
      const tgtNode = nodeById.get(target);
      if (!srcNode || !tgtNode) return;

      const startH = resolveNodeHandlePositionFromGraph(
        srcNode,
        'source',
        sourceHandleId,
      );
      const endH = resolveNodeHandlePositionFromGraph(
        tgtNode,
        'target',
        targetHandleId,
      );
      const previewGeom = buildBeltEdgeGeometry(startH, endH, next);
      const routeCheck = validateSurfaceBeltRoute({
        points: previewGeom.points,
        nodes: activeGraph.nodes,
        edges: activeGraph.edges,
        sourceNodeId: source,
        targetNodeId: target,
        ignoreEdgeId: id,
      });

      latestBlocked = !routeCheck.ok;
      useCanvasInteractionStore
        .getState()
        .setEdgeWaypointPreview(
          { edgeId: id, waypoints: next, blocked: latestBlocked },
          routeCheck.hitNodeIds,
          routeCheck.hitEdgeIds,
          routeCheck.reason ?? null,
        );
    };

    evaluateAndPreview(event.clientX, event.clientY);

    const handleMove = (moveEvt: PointerEvent) => {
      evaluateAndPreview(moveEvt.clientX, moveEvt.clientY);
    };

    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
      useCanvasInteractionStore.getState().clearEdgeWaypointPreview();
      tryUpdateEdgeWaypoints(id, latestWaypoints);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
  };

  // Compute midpoint handles for inserting new bends on long straight segments
  const midpointHandles: Array<{ x: number; y: number; insertIndex: number }> = [];
  if (canEditWaypoints) {
    const wps = activeWaypoints ?? [];
    if (wps.length === 0) {
      // Auto-routed belt: offer midpoint bend handles along every straight segment >= 56px
      for (let i = 0; i < geom.points.length - 1; i++) {
        if ((geom.segLens[i] ?? 0) < 56) continue;
        const a = geom.points[i];
        const b = geom.points[i + 1];
        midpointHandles.push({
          x: (a.x + b.x) / 2,
          y: (a.y + b.y) / 2,
          insertIndex: 0,
        });
      }
    } else {
      // Custom-routed belt: midpoint between start->wp[0], wp[i]->wp[i+1], wp[last]->end
      const anchors = [
        { x: sourceX, y: sourceY },
        ...wps,
        { x: targetX, y: targetY },
      ];
      for (let i = 0; i < anchors.length - 1; i++) {
        const a = anchors[i];
        const b = anchors[i + 1];
        if (Math.hypot(b.x - a.x, b.y - a.y) < 56) continue;
        midpointHandles.push({
          x: (a.x + b.x) / 2,
          y: (a.y + b.y) / 2,
          insertIndex: i,
        });
      }
    }
  }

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
        }}
      />

      {canEditWaypoints ? (
        <EdgeLabelRenderer>
          {/* Hollow midpoint handles: drag to bend any segment */}
          {midpointHandles.map((mh, idx) => (
            <button
              key={`mid-${idx}`}
              type="button"
              title="拖动此手柄可为传送带新增拐点（对齐 20px 网格）"
              onPointerDown={(e) =>
                startWaypointHandleDrag(e, 'insert', mh.insertIndex)
              }
              onClick={(e) => e.stopPropagation()}
              style={{
                transform: `translate(-50%, -50%) translate(${mh.x}px, ${mh.y}px)`,
              }}
              className="nodrag nopan pointer-events-auto absolute z-30 h-[8px] w-[8px] cursor-grab rounded-[1px] border-[1.5px] border-teal bg-panel/95 transition-transform hover:scale-125 hover:bg-teal-soft active:cursor-grabbing"
            />
          ))}

          {/* Solid waypoint handles: drag to adjust, double-click to remove */}
          {(activeWaypoints ?? []).map((wp, idx) => (
            <button
              key={`wp-${idx}`}
              type="button"
              title="拖动调整拐点 · 双击删除该拐点"
              onPointerDown={(e) => startWaypointHandleDrag(e, 'move', idx)}
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => {
                e.stopPropagation();
                const remaining = (activeWaypoints ?? []).filter(
                  (_, i) => i !== idx,
                );
                tryUpdateEdgeWaypoints(
                  id,
                  remaining.length > 0 ? remaining : undefined,
                );
              }}
              style={{
                transform: `translate(-50%, -50%) translate(${wp.x}px, ${wp.y}px)`,
              }}
              className={cn(
                'nodrag nopan pointer-events-auto absolute z-30 h-[10px] w-[10px] cursor-grab rounded-[1px] border-[1.5px] shadow-panel transition-transform hover:scale-125 active:cursor-grabbing',
                edgeWpPreview?.blocked
                  ? 'border-panel bg-danger'
                  : 'border-panel bg-teal',
              )}
            />
          ))}
        </EdgeLabelRenderer>
      ) : null}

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
              <span>{beltSpec.code}</span>
            )}
            <span>·</span>
            <span>
              {isBlocked
                ? isMismatch
                  ? expectedItem
                    ? `错料(需${expectedItem.name})`
                    : '物料不匹配'
                  : 'BLOCKED'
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
