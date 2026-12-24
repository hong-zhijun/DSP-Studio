import {
  getSmoothStepPath,
  Position,
  type Edge,
  type InternalNode,
  type Node,
} from '@xyflow/react';
import {
  getNodePorts,
  isVeinCouplingBuildingPair,
  validateConnection,
} from '@/data/ports';
import type {
  BeltWaypoint,
  EngineeringEdgeData,
  FactoryNodeData,
  NodeRotation,
} from '@/types';
import {
  BELT_BUILDING_CLEARANCE,
  BELT_PORT_WELD_TRIM_PX,
  BELT_TRACK_CLEARANCE_PX,
  CANVAS_GRID_SIZE,
  MIN_TUNNEL_SPAN,
  checkBeltPolylineHitsBuildings,
  estimateNodeSize,
  getFactoryPortLaneOffsetPx,
  getNodeBounds,
  getNodeSpatialIndex,
  packSpatialCellKey,
  segmentIntersectsRect,
  segmentsCrossOrOverlap,
  snapPointToBeltLane,
  snapPointToCanvasGrid,
  snapToBeltLane,
  toSpatialCellCoord,
  type Rect2D,
} from './layoutCollision';
import { getRotationSpec, normalizeNodeRotation } from './rotation';

export const BELT_EDGE_BORDER_RADIUS = 4;
export const BELT_EDGE_OFFSET = 18;
export const MAGNETIC_PORT_SNAP_RADIUS_PX = 28;

export interface Point2D {
  x: number;
  y: number;
}

export interface PolylineSample {
  x: number;
  y: number;
  angle: number;
}

export interface PolylineGeometry {
  points: Point2D[];
  segLens: number[];
  totalLen: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface ResolvedHandle {
  x: number;
  y: number;
  position: Position;
  /** Optional owning node bounding box in flow coordinates for clean back-side detour routing. */
  nodeBounds?: Rect2D;
}

const SVG_SEGMENT_RE =
  /([MLQ])\s*([-\d.]+)[,\s]+([-\d.]+)(?:[,\s]+([-\d.]+)[,\s]+([-\d.]+))?/g;

export interface BeltEdgeGeometry extends PolylineGeometry {
  svgPath: string;
  labelX: number;
  labelY: number;
}

export type BendFirstAxis = 'hv' | 'vh';

export function getDefaultBendFirstForPosition(
  pos: Position,
): BendFirstAxis {
  return pos === Position.Top || pos === Position.Bottom ? 'vh' : 'hv';
}

export function waypointSignature(waypoints?: readonly BeltWaypoint[]): string {
  if (!waypoints || waypoints.length === 0) return '';
  let sig = '';
  for (let i = 0; i < waypoints.length; i++) {
    if (i > 0) sig += ';';
    sig += `${waypoints[i].x},${waypoints[i].y}`;
  }
  return sig;
}

function getHandleNormal(pos: Position): Point2D {
  switch (pos) {
    case Position.Top:
      return { x: 0, y: -1 };
    case Position.Bottom:
      return { x: 0, y: 1 };
    case Position.Left:
      return { x: -1, y: 0 };
    case Position.Right:
    default:
      return { x: 1, y: 0 };
  }
}

function simplifyOrthogonalPoints(raw: readonly Point2D[]): Point2D[] {
  const dedup: Point2D[] = [];
  for (const p of raw) {
    const prev = dedup[dedup.length - 1];
    if (!prev || Math.abs(prev.x - p.x) > 1.5 || Math.abs(prev.y - p.y) > 1.5) {
      dedup.push({ x: p.x, y: p.y });
    }
  }
  if (dedup.length <= 2) return dedup;

  const out: Point2D[] = [dedup[0]];
  for (let i = 1; i < dedup.length - 1; i++) {
    const prev = out[out.length - 1];
    const curr = dedup[i];
    const next = dedup[i + 1];
    const sameX = Math.abs(prev.x - curr.x) <= 1.5 && Math.abs(curr.x - next.x) <= 1.5;
    const sameY = Math.abs(prev.y - curr.y) <= 1.5 && Math.abs(curr.y - next.y) <= 1.5;
    if (sameX || sameY) continue;
    out.push(curr);
  }
  out.push(dedup[dedup.length - 1]);
  return out;
}

function appendOrthogonalStep(
  pts: Point2D[],
  target: Point2D,
  preferHorizontalFirst: boolean,
): void {
  const prev = pts[pts.length - 1];
  if (!prev) {
    pts.push({ x: target.x, y: target.y });
    return;
  }
  const dx = target.x - prev.x;
  const dy = target.y - prev.y;
  if (Math.abs(dx) <= 1.5 && Math.abs(dy) <= 1.5) return;
  if (Math.abs(dx) <= 1.5) {
    pts.push({ x: prev.x, y: target.y });
    return;
  }
  if (Math.abs(dy) <= 1.5) {
    pts.push({ x: target.x, y: prev.y });
    return;
  }
  if (preferHorizontalFirst) {
    pts.push({ x: target.x, y: prev.y });
  } else {
    pts.push({ x: prev.x, y: target.y });
  }
  pts.push({ x: target.x, y: target.y });
}

export function buildPolylineGeometryFromPoints(
  rawPoints: readonly Point2D[],
): PolylineGeometry {
  const pts =
    rawPoints.length >= 2
      ? simplifyOrthogonalPoints(rawPoints)
      : [...rawPoints];

  const segLens: number[] = [];
  let totalLen = 0;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
    if (i < pts.length - 1) {
      const d = Math.hypot(pts[i + 1].x - p.x, pts[i + 1].y - p.y);
      segLens.push(d);
      totalLen += d;
    }
  }

  return { points: pts, segLens, totalLen, minX, minY, maxX, maxY };
}

export function buildRoundedPolylineSvgPath(
  points: readonly Point2D[],
  radius = BELT_EDGE_BORDER_RADIUS,
): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  if (points.length === 2 || radius <= 0) {
    return points
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x} ${p.y}`)
      .join(' ');
  }

  const cmds: string[] = [`M ${points[0].x} ${points[0].y}`];
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const next = points[i + 1];

    const v1x = prev.x - curr.x;
    const v1y = prev.y - curr.y;
    const len1 = Math.hypot(v1x, v1y);
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const len2 = Math.hypot(v2x, v2y);

    if (len1 < 0.5 || len2 < 0.5) {
      cmds.push(`L ${curr.x} ${curr.y}`);
      continue;
    }

    const r = Math.min(radius, len1 / 2, len2 / 2);
    const p1x = curr.x + (v1x / len1) * r;
    const p1y = curr.y + (v1y / len1) * r;
    const p2x = curr.x + (v2x / len2) * r;
    const p2y = curr.y + (v2y / len2) * r;

    cmds.push(`L ${p1x} ${p1y}`);
    cmds.push(`Q ${curr.x} ${curr.y} ${p2x} ${p2y}`);
  }
  const last = points[points.length - 1];
  cmds.push(`L ${last.x} ${last.y}`);
  return cmds.join(' ');
}

function clearBeltLaneLess(edge: number, minClear = 8): number {
  let lane = snapToBeltLane(edge - minClear);
  while (lane > edge - minClear) {
    lane -= CANVAS_GRID_SIZE;
  }
  return lane;
}

function clearBeltLaneGreater(edge: number, minClear = 8): number {
  let lane = snapToBeltLane(edge + minClear);
  while (lane < edge + minClear) {
    lane += CANVAS_GRID_SIZE;
  }
  return lane;
}

export function getHandleOutPoint(handle: ResolvedHandle): Point2D {
  const box = handle.nodeBounds;
  if (box) {
    switch (handle.position) {
      case Position.Left:
        return { x: clearBeltLaneLess(box.x, 8), y: handle.y };
      case Position.Right:
        return { x: clearBeltLaneGreater(box.x + box.width, 8), y: handle.y };
      case Position.Top:
        return { x: handle.x, y: clearBeltLaneLess(box.y, 8) };
      case Position.Bottom:
        return { x: handle.x, y: clearBeltLaneGreater(box.y + box.height, 8) };
    }
  }
  const n = getHandleNormal(handle.position);
  return {
    x: handle.x + n.x * CANVAS_GRID_SIZE,
    y: handle.y + n.y * CANVAS_GRID_SIZE,
  };
}

function pointStrictlyInsideBox(p: Point2D, box: Rect2D, inset = 2): boolean {
  return (
    p.x > box.x + inset &&
    p.x < box.x + box.width - inset &&
    p.y > box.y + inset &&
    p.y < box.y + box.height - inset
  );
}

function polylineHitsBox(
  points: readonly Point2D[],
  box: Rect2D,
  role: 'source' | 'target' | 'obstacle',
  padding = -2,
): boolean {
  const segCount = points.length - 1;
  for (let i = 0; i < segCount; i++) {
    const a = points[i];
    const b = points[i + 1];
    const trimStart = role === 'source' && i === 0 ? BELT_PORT_WELD_TRIM_PX : 0;
    const trimEnd =
      role === 'target' && i === segCount - 1 ? BELT_PORT_WELD_TRIM_PX : 0;
    if (trimStart > 0 || trimEnd > 0) {
      const trimmed = trimSegmentEnds(a, b, trimStart, trimEnd);
      if (!trimmed) {
        if (
          (trimStart > 0 && pointStrictlyInsideBox(b, box, 2)) ||
          (trimEnd > 0 && pointStrictlyInsideBox(a, box, 2))
        ) {
          return true;
        }
        continue;
      }
      if (segmentIntersectsRect(trimmed[0], trimmed[1], box, padding)) {
        return true;
      }
      continue;
    }
    if (segmentIntersectsRect(a, b, box, padding)) {
      return true;
    }
  }
  return false;
}

function segmentsHitBox(
  points: readonly Point2D[],
  box: Rect2D,
  padding = 2,
): boolean {
  for (let i = 0; i < points.length - 1; i++) {
    if (segmentIntersectsRect(points[i], points[i + 1], box, padding)) {
      return true;
    }
  }
  return false;
}

function polylineLengthAndBends(points: readonly Point2D[]): {
  length: number;
  bends: number;
} {
  let length = 0;
  for (let i = 0; i < points.length - 1; i++) {
    length += Math.hypot(
      points[i + 1].x - points[i].x,
      points[i + 1].y - points[i].y,
    );
  }
  return { length, bends: Math.max(0, points.length - 2) };
}

/**
 * Routes orthogonally between `from` and `to` while avoiding `box` (used when entering
 * a target port or leaving a source port from the back/side of a building card).
 */
function routeOrthogonalAroundSingleBox(
  from: Point2D,
  to: Point2D,
  box: Rect2D,
  preferHorizFirst: boolean,
): Point2D[] {
  const candidates: Point2D[][] = [];

  // 1. Direct L-bends (try preferred axis first)
  const makeL = (horizFirst: boolean): Point2D[] => {
    const out: Point2D[] = [{ x: from.x, y: from.y }];
    appendOrthogonalStep(out, to, horizFirst);
    return simplifyOrthogonalPoints(out);
  };
  candidates.push(makeL(preferHorizFirst));
  candidates.push(makeL(!preferHorizFirst));

  // 2. Detour above / below box (horizontal corridors)
  const aboveY = clearBeltLaneLess(box.y, 8);
  const belowY = clearBeltLaneGreater(box.y + box.height, 8);
  for (const laneY of [aboveY, belowY]) {
    candidates.push(
      simplifyOrthogonalPoints([
        from,
        { x: from.x, y: laneY },
        { x: to.x, y: laneY },
        to,
      ]),
    );
  }

  // 3. Detour left / right of box (vertical corridors)
  const leftX = clearBeltLaneLess(box.x, 8);
  const rightX = clearBeltLaneGreater(box.x + box.width, 8);
  for (const laneX of [leftX, rightX]) {
    candidates.push(
      simplifyOrthogonalPoints([
        from,
        { x: laneX, y: from.y },
        { x: laneX, y: to.y },
        to,
      ]),
    );
  }

  // 4. 3-bend wrap around corner if from and to are on opposite sides
  for (const laneY of [aboveY, belowY]) {
    for (const laneX of [leftX, rightX]) {
      candidates.push(
        simplifyOrthogonalPoints([
          from,
          { x: from.x, y: laneY },
          { x: laneX, y: laneY },
          { x: laneX, y: to.y },
          to,
        ]),
      );
      candidates.push(
        simplifyOrthogonalPoints([
          from,
          { x: laneX, y: from.y },
          { x: laneX, y: laneY },
          { x: to.x, y: laneY },
          to,
        ]),
      );
    }
  }

  let best: Point2D[] | null = null;
  let bestScore = Infinity;
  for (const cand of candidates) {
    if (segmentsHitBox(cand, box, BELT_BUILDING_CLEARANCE)) continue;
    const { length, bends } = polylineLengthAndBends(cand);
    const score = length + bends * 12;
    if (score < bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  return best ?? candidates[0];
}

/**
 * Computes a clean orthogonal auto-routed belt polyline between `start` and `end`
 * that detours around `start.nodeBounds` and `end.nodeBounds` along 20n+10 belt lanes
 * whenever a direct smoothstep route would cut across the source or target building card.
 */
export function buildAutoOrthogonalBeltPoints(
  start: ResolvedHandle,
  end: ResolvedHandle,
): Point2D[] | null {
  const startBox = start.nodeBounds;
  const endBox = end.nodeBounds;
  if (!startBox && !endBox) return null;

  const startOut = getHandleOutPoint(start);
  const endOut = getHandleOutPoint(end);

  const boxes: Rect2D[] = [];
  if (startBox) boxes.push(startBox);
  if (endBox) boxes.push(endBox);

  const minX = Math.min(...boxes.map((b) => b.x));
  const maxX = Math.max(...boxes.map((b) => b.x + b.width));
  const minY = Math.min(...boxes.map((b) => b.y));
  const maxY = Math.max(...boxes.map((b) => b.y + b.height));

  const yCorridors: number[] = [
    clearBeltLaneLess(minY, 8),
    clearBeltLaneGreater(maxY, 8),
  ];
  const xCorridors: number[] = [
    clearBeltLaneLess(minX, 8),
    clearBeltLaneGreater(maxX, 8),
  ];

  // Add per-box skirts and any clear vertical/horizontal gap lane between startBox and endBox
  if (startBox && endBox) {
    yCorridors.push(
      clearBeltLaneLess(startBox.y, 8),
      clearBeltLaneGreater(startBox.y + startBox.height, 8),
      clearBeltLaneLess(endBox.y, 8),
      clearBeltLaneGreater(endBox.y + endBox.height, 8),
    );
    xCorridors.push(
      clearBeltLaneLess(startBox.x, 8),
      clearBeltLaneGreater(startBox.x + startBox.width, 8),
      clearBeltLaneLess(endBox.x, 8),
      clearBeltLaneGreater(endBox.x + endBox.width, 8),
    );

    const upperBottom = Math.min(
      startBox.y + startBox.height,
      endBox.y + endBox.height,
    );
    const lowerTop = Math.max(startBox.y, endBox.y);
    if (lowerTop - upperBottom >= 12) {
      yCorridors.push(snapToBeltLane((upperBottom + lowerTop) / 2));
    }

    const leftRight = Math.min(
      startBox.x + startBox.width,
      endBox.x + endBox.width,
    );
    const rightLeft = Math.max(startBox.x, endBox.x);
    if (rightLeft - leftRight >= 12) {
      xCorridors.push(snapToBeltLane((leftRight + rightLeft) / 2));
    }
  }

  const uniqY = Array.from(new Set(yCorridors));
  const uniqX = Array.from(new Set(xCorridors));

  const candidates: Point2D[][] = [];
  const pushCand = (mid: readonly Point2D[]) => {
    candidates.push(
      simplifyOrthogonalPoints([
        { x: start.x, y: start.y },
        startOut,
        ...mid,
        endOut,
        { x: end.x, y: end.y },
      ]),
    );
  };

  // Direct L-paths between startOut and endOut
  pushCand([{ x: endOut.x, y: startOut.y }]);
  pushCand([{ x: startOut.x, y: endOut.y }]);

  // 2-bend U/Z corridors
  for (const ly of uniqY) {
    pushCand([
      { x: startOut.x, y: ly },
      { x: endOut.x, y: ly },
    ]);
  }
  for (const lx of uniqX) {
    pushCand([
      { x: lx, y: startOut.y },
      { x: lx, y: endOut.y },
    ]);
  }

  // 3-bend wrap paths for orthogonal/backside combinations
  const outerY = [clearBeltLaneLess(minY, 8), clearBeltLaneGreater(maxY, 8)];
  const outerX = [clearBeltLaneLess(minX, 8), clearBeltLaneGreater(maxX, 8)];
  for (const ly of outerY) {
    for (const lx of outerX) {
      pushCand([
        { x: startOut.x, y: ly },
        { x: lx, y: ly },
        { x: lx, y: endOut.y },
      ]);
      pushCand([
        { x: lx, y: startOut.y },
        { x: lx, y: ly },
        { x: endOut.x, y: ly },
      ]);
    }
  }

  const evalWithPadding = (boxPadding: number): Point2D[] | null => {
    let best: Point2D[] | null = null;
    let bestScore = Infinity;
    for (const cand of candidates) {
      if (startBox && polylineHitsBox(cand, startBox, 'source', boxPadding)) {
        continue;
      }
      if (endBox && polylineHitsBox(cand, endBox, 'target', boxPadding)) {
        continue;
      }
      const { length, bends } = polylineLengthAndBends(cand);
      const score = length + bends * 14;
      if (score < bestScore) {
        bestScore = score;
        best = cand;
      }
    }
    return best;
  };

  // Prefer routes with >= +2px clearance from both buildings; fall back to -2px endpoint clearance
  return evalWithPadding(BELT_BUILDING_CLEARANCE) ?? evalWithPadding(-2);
}

export function buildCustomOrthogonalPoints(
  start: ResolvedHandle,
  end: ResolvedHandle,
  waypoints: readonly BeltWaypoint[],
): Point2D[] {
  const pts: Point2D[] = [{ x: start.x, y: start.y }];

  // Step 1: exit start handle cleanly along its outward normal (detouring around source box if needed)
  const sNorm = getHandleNormal(start.position);
  const startHoriz = sNorm.x !== 0;
  const firstWp = waypoints[0];
  const firstDot =
    (firstWp.x - start.x) * sNorm.x + (firstWp.y - start.y) * sNorm.y;
  if (firstDot < 10) {
    const stubOut = getHandleOutPoint(start);
    pts.push(stubOut);
    if (start.nodeBounds) {
      const routed = routeOrthogonalAroundSingleBox(
        stubOut,
        firstWp,
        start.nodeBounds,
        !startHoriz,
      );
      for (let i = 1; i < routed.length; i++) {
        pts.push(routed[i]);
      }
    } else {
      appendOrthogonalStep(pts, firstWp, !startHoriz);
    }
  } else {
    appendOrthogonalStep(pts, firstWp, startHoriz);
  }

  // Step 2: walk consecutive user waypoints orthogonally
  for (let i = 1; i < waypoints.length; i++) {
    const prev = pts[pts.length - 1];
    const prevPrev = pts.length >= 2 ? pts[pts.length - 2] : null;
    const incomingHoriz = prevPrev
      ? Math.abs(prev.x - prevPrev.x) >= Math.abs(prev.y - prevPrev.y)
      : startHoriz;
    appendOrthogonalStep(pts, waypoints[i], !incomingHoriz);
  }

  // Step 3: enter target handle cleanly along its inward normal (detouring around target box if approaching from behind/side)
  const eNorm = getHandleNormal(end.position);
  const endHoriz = eNorm.x !== 0;
  const lastPt = pts[pts.length - 1];
  const endDot =
    (lastPt.x - end.x) * eNorm.x + (lastPt.y - end.y) * eNorm.y;
  if (endDot < 10) {
    const stubIn = getHandleOutPoint(end);
    if (end.nodeBounds) {
      const routed = routeOrthogonalAroundSingleBox(
        lastPt,
        stubIn,
        end.nodeBounds,
        endHoriz,
      );
      for (let i = 1; i < routed.length; i++) {
        pts.push(routed[i]);
      }
    } else {
      appendOrthogonalStep(pts, stubIn, endHoriz);
    }
    pts.push({ x: end.x, y: end.y });
  } else {
    // Approach end along its port axis (horizontal into Left/Right, vertical into Top/Bottom)
    const directTrial = simplifyOrthogonalPoints([
      lastPt,
      !endHoriz ? { x: end.x, y: lastPt.y } : { x: lastPt.x, y: end.y },
      { x: end.x, y: end.y },
    ]);
    if (
      end.nodeBounds &&
      polylineHitsBox(directTrial, end.nodeBounds, 'target', -2)
    ) {
      const stubIn = getHandleOutPoint(end);
      const routed = routeOrthogonalAroundSingleBox(
        lastPt,
        stubIn,
        end.nodeBounds,
        !endHoriz,
      );
      for (let i = 1; i < routed.length; i++) {
        pts.push(routed[i]);
      }
      pts.push({ x: end.x, y: end.y });
    } else {
      appendOrthogonalStep(pts, { x: end.x, y: end.y }, !endHoriz);
    }
  }

  return simplifyOrthogonalPoints(pts);
}

/**
 * Unified belt edge geometry builder used by EngineeringEdge, ParticleFlowOverlay,
 * collision checks, and T-junction splicing.
 */
const beltEdgeGeometryCache = new Map<string, BeltEdgeGeometry>();
const MAX_BELT_GEOMETRY_CACHE = 32768;

function formatBoundsCacheKey(b?: Rect2D): string {
  if (!b) return '';
  return `${b.x},${b.y},${b.width},${b.height}`;
}

function computeBeltEdgeGeometryUncached(
  start: ResolvedHandle,
  end: ResolvedHandle,
  waypoints?: readonly BeltWaypoint[],
): BeltEdgeGeometry {
  if (!waypoints || waypoints.length === 0) {
    // Emit a razor-straight 2-point line when facing ports lie on the same belt lane (eliminates 1px subpixel kinks)
    const isStraightHoriz =
      Math.abs(start.y - end.y) <= 2 &&
      ((start.position === Position.Right &&
        end.position === Position.Left &&
        end.x > start.x) ||
        (start.position === Position.Left &&
          end.position === Position.Right &&
          end.x < start.x));
    const isStraightVert =
      Math.abs(start.x - end.x) <= 2 &&
      ((start.position === Position.Bottom &&
        end.position === Position.Top &&
        end.y > start.y) ||
        (start.position === Position.Top &&
          end.position === Position.Bottom &&
          end.y < start.y));

    if (isStraightHoriz) {
      const y = (start.y + end.y) / 2;
      const pts: Point2D[] = [
        { x: start.x, y },
        { x: end.x, y },
      ];
      const geom = buildPolylineGeometryFromPoints(pts);
      return {
        ...geom,
        svgPath: `M ${start.x} ${y} L ${end.x} ${y}`,
        labelX: (start.x + end.x) / 2,
        labelY: y,
      };
    }

    if (isStraightVert) {
      const x = (start.x + end.x) / 2;
      const pts: Point2D[] = [
        { x, y: start.y },
        { x, y: end.y },
      ];
      const geom = buildPolylineGeometryFromPoints(pts);
      return {
        ...geom,
        svgPath: `M ${x} ${start.y} L ${x} ${end.y}`,
        labelX: x,
        labelY: (start.y + end.y) / 2,
      };
    }

    const [svgPath, labelX, labelY] = getSmoothStepPath({
      sourceX: start.x,
      sourceY: start.y,
      sourcePosition: start.position,
      targetX: end.x,
      targetY: end.y,
      targetPosition: end.position,
      borderRadius: BELT_EDGE_BORDER_RADIUS,
      offset: BELT_EDGE_OFFSET,
    });
    const geom = buildSmoothStepGeometry(start, end);

    // If the default smoothstep path cuts across source or target building card (e.g. backside/side approach),
    // automatically detour cleanly along 20n+10 belt lanes outside the building envelope.
    const hitsStartBox =
      start.nodeBounds !== undefined &&
      polylineHitsBox(geom.points, start.nodeBounds, 'source', -2);
    const hitsEndBox =
      end.nodeBounds !== undefined &&
      polylineHitsBox(geom.points, end.nodeBounds, 'target', -2);
    if (hitsStartBox || hitsEndBox) {
      const detourPts = buildAutoOrthogonalBeltPoints(start, end);
      if (detourPts && detourPts.length >= 2) {
        const detourGeom = buildPolylineGeometryFromPoints(detourPts);
        const detourSvg = buildRoundedPolylineSvgPath(
          detourGeom.points,
          BELT_EDGE_BORDER_RADIUS,
        );
        const mid = sampleGeometryAtDistance(
          detourGeom,
          detourGeom.totalLen * 0.5,
        );
        return {
          ...detourGeom,
          svgPath: detourSvg,
          labelX: mid.x,
          labelY: mid.y,
        };
      }
    }

    return {
      ...geom,
      svgPath,
      labelX,
      labelY,
    };
  }

  const pts = buildCustomOrthogonalPoints(start, end, waypoints);
  const geom = buildPolylineGeometryFromPoints(pts);
  const svgPath = buildRoundedPolylineSvgPath(
    geom.points,
    BELT_EDGE_BORDER_RADIUS,
  );
  const mid = sampleGeometryAtDistance(geom, geom.totalLen * 0.5);
  return {
    ...geom,
    svgPath,
    labelX: mid.x,
    labelY: mid.y,
  };
}

export function buildBeltEdgeGeometry(
  start: ResolvedHandle,
  end: ResolvedHandle,
  waypoints?: readonly BeltWaypoint[],
): BeltEdgeGeometry {
  const wpSig = waypointSignature(waypoints);
  const key = `${start.x},${start.y},${start.position},${formatBoundsCacheKey(start.nodeBounds)}|${end.x},${end.y},${end.position},${formatBoundsCacheKey(end.nodeBounds)}|${wpSig}`;
  const cached = beltEdgeGeometryCache.get(key);
  if (cached) return cached;

  if (beltEdgeGeometryCache.size >= MAX_BELT_GEOMETRY_CACHE) {
    // Evict oldest ~25% entries to preserve warm working set without full thrash
    let count = 0;
    const evictTarget = MAX_BELT_GEOMETRY_CACHE >> 2;
    for (const k of beltEdgeGeometryCache.keys()) {
      beltEdgeGeometryCache.delete(k);
      count += 1;
      if (count >= evictTarget) break;
    }
  }

  const computed = computeBeltEdgeGeometryUncached(start, end, waypoints);
  beltEdgeGeometryCache.set(key, computed);
  return computed;
}

/**
 * Builds the live orthogonal preview polyline while manually laying a conveyor belt
 * from `start` through `committedWaypoints` to the snapped cursor point.
 */
export function buildManualBeltPreviewPoints(params: {
  start: ResolvedHandle;
  committedWaypoints: readonly BeltWaypoint[];
  cursorSnapped: Point2D;
  bendFirst: BendFirstAxis;
}): Point2D[] {
  const { start, committedWaypoints, cursorSnapped, bendFirst } = params;
  const pts: Point2D[] = [{ x: start.x, y: start.y }];
  const sNorm = getHandleNormal(start.position);
  const startHoriz = sNorm.x !== 0;

  if (committedWaypoints.length === 0) {
    const dot =
      (cursorSnapped.x - start.x) * sNorm.x +
      (cursorSnapped.y - start.y) * sNorm.y;
    const wantsHorizFirst = bendFirst === 'hv';
    const sameAxisAsExit = wantsHorizFirst === startHoriz;

    if (dot < 10) {
      const stubOut = getHandleOutPoint(start);
      pts.push(stubOut);
      if (start.nodeBounds) {
        const routed = routeOrthogonalAroundSingleBox(
          stubOut,
          cursorSnapped,
          start.nodeBounds,
          !startHoriz,
        );
        for (let i = 1; i < routed.length; i++) {
          pts.push(routed[i]);
        }
      } else {
        appendOrthogonalStep(pts, cursorSnapped, !startHoriz);
      }
    } else if (sameAxisAsExit) {
      appendOrthogonalStep(pts, cursorSnapped, startHoriz);
    } else {
      // User switched bend axis perpendicular to the port face:
      // exit past the building card along the port normal first so the belt never scrapes
      // along or cuts inside the source card (e.g. Position.Bottom on tall storage nodes).
      const stubOut = getHandleOutPoint(start);
      const stubDot =
        (stubOut.x - start.x) * sNorm.x + (stubOut.y - start.y) * sNorm.y;
      const exitPt: Point2D =
        stubDot <= dot
          ? stubOut
          : {
              x: startHoriz ? cursorSnapped.x : start.x,
              y: startHoriz ? start.y : cursorSnapped.y,
            };
      pts.push(exitPt);
      if (start.nodeBounds) {
        const directTrial = simplifyOrthogonalPoints([
          ...pts,
          wantsHorizFirst
            ? { x: cursorSnapped.x, y: exitPt.y }
            : { x: exitPt.x, y: cursorSnapped.y },
          cursorSnapped,
        ]);
        if (polylineHitsBox(directTrial, start.nodeBounds, 'source', -2)) {
          const routed = routeOrthogonalAroundSingleBox(
            stubOut,
            cursorSnapped,
            start.nodeBounds,
            !startHoriz,
          );
          const safePts: Point2D[] = [{ x: start.x, y: start.y }, stubOut];
          for (let i = 1; i < routed.length; i++) {
            safePts.push(routed[i]);
          }
          return simplifyOrthogonalPoints(safePts);
        }
      }
      appendOrthogonalStep(pts, cursorSnapped, wantsHorizFirst);
    }
    return simplifyOrthogonalPoints(pts);
  }

  // Build committed prefix first
  const firstWp = committedWaypoints[0];
  const firstDot =
    (firstWp.x - start.x) * sNorm.x + (firstWp.y - start.y) * sNorm.y;
  if (firstDot < 10) {
    const stubOut = getHandleOutPoint(start);
    pts.push(stubOut);
    if (start.nodeBounds) {
      const routed = routeOrthogonalAroundSingleBox(
        stubOut,
        firstWp,
        start.nodeBounds,
        !startHoriz,
      );
      for (let i = 1; i < routed.length; i++) {
        pts.push(routed[i]);
      }
    } else {
      appendOrthogonalStep(pts, firstWp, !startHoriz);
    }
  } else {
    appendOrthogonalStep(pts, firstWp, startHoriz);
  }

  for (let i = 1; i < committedWaypoints.length; i++) {
    const prev = pts[pts.length - 1];
    const prevPrev = pts.length >= 2 ? pts[pts.length - 2] : null;
    const incomingHoriz = prevPrev
      ? Math.abs(prev.x - prevPrev.x) >= Math.abs(prev.y - prevPrev.y)
      : startHoriz;
    appendOrthogonalStep(pts, committedWaypoints[i], !incomingHoriz);
  }

  // Append live L-segment to cursor using user's chosen bendFirst axis
  appendOrthogonalStep(pts, cursorSnapped, bendFirst === 'hv');
  return simplifyOrthogonalPoints(pts);
}

/**
 * Headless handle position resolver using graph node data & bounding box estimates
 * (works in factoryActions, stores, and unit tests without React Flow DOM internals).
 */
export function resolveNodeHandlePositionFromGraph(
  node: Pick<Node<FactoryNodeData>, 'position' | 'data' | 'measured'>,
  kind: 'source' | 'target',
  handleId?: string | null,
): ResolvedHandle {
  const bounds = getNodeBounds(node);
  const rotation = normalizeNodeRotation(node.data.rotation);
  const rotSpec = getRotationSpec(rotation);
  const fallbackPosition =
    kind === 'source' ? rotSpec.outputPosition : rotSpec.inputPosition;

  if (node.data.buildingId === 'belt_junction') {
    const pos = getJunctionSidePosition(rotation, handleId, kind);
    return positionOnBoxEdge(bounds.x, bounds.y, bounds.width, bounds.height, pos, 0.5);
  }

  if (node.data.buildingId === 'spray_coater') {
    const pos = getSprayCoaterSidePosition(rotation, handleId, kind);
    return positionOnBoxEdge(bounds.x, bounds.y, bounds.width, bounds.height, pos, 0.5);
  }

  if (
    node.data.buildingId === 'underground_tunnel' ||
    node.data.buildingId === 'storage_mini'
  ) {
    return positionOnBoxEdge(
      bounds.x,
      bounds.y,
      bounds.width,
      bounds.height,
      fallbackPosition,
      0.5,
    );
  }

  const ports = getNodePorts(node.data);
  const portList = kind === 'source' ? ports.outputs : ports.inputs;
  const idx = handleId
    ? Math.max(
        0,
        portList.findIndex((p) => p.id === handleId),
      )
    : 0;
  const isVerticalEdge =
    fallbackPosition === Position.Left || fallbackPosition === Position.Right;
  const laneOffsetPx = getFactoryPortLaneOffsetPx(
    idx,
    Math.max(1, portList.length),
    isVerticalEdge,
    bounds.width,
  );

  switch (fallbackPosition) {
    case Position.Top:
      return {
        x: bounds.x + laneOffsetPx,
        y: bounds.y,
        position: fallbackPosition,
        nodeBounds: bounds,
      };
    case Position.Right:
      return {
        x: bounds.x + bounds.width,
        y: bounds.y + laneOffsetPx,
        position: fallbackPosition,
        nodeBounds: bounds,
      };
    case Position.Bottom:
      return {
        x: bounds.x + laneOffsetPx,
        y: bounds.y + bounds.height,
        position: fallbackPosition,
        nodeBounds: bounds,
      };
    case Position.Left:
    default:
      return {
        x: bounds.x,
        y: bounds.y + laneOffsetPx,
        position: fallbackPosition,
        nodeBounds: bounds,
      };
  }
}

function trimSegmentEnds(
  a: Point2D,
  b: Point2D,
  trimStart: number,
  trimEnd: number,
): [Point2D, Point2D] | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len <= trimStart + trimEnd + 1) return null;
  const ux = dx / len;
  const uy = dy / len;
  return [
    { x: a.x + ux * trimStart, y: a.y + uy * trimStart },
    { x: b.x - ux * trimEnd, y: b.y - uy * trimEnd },
  ];
}

export interface BeltSurfaceCollisionResult {
  ok: boolean;
  hitEdgeIds: string[];
  reason?: string;
}

/**
 * Checks whether a surface conveyor belt polyline crosses or overlaps any existing
 * surface conveyor belt on the same board.
 *
 * - Adjacent 20px belt lanes (center spacing 20px >= 9px) are allowed for parallel buses.
 * - Overlapping the same lane or X-crossing another surface belt is strictly forbidden
 *   (underground tunnels & vein coupling lines are exempt so tunnels can cross surface belts).
 */
export interface EdgeTopologyIndex {
  readonly edgeById: Map<string, Edge<EngineeringEdgeData>>;
  /** Bitmask per nodeId: 1 = has incoming target edge, 2 = has outgoing source edge */
  readonly connectedMaskByNodeId: Map<string, number>;
}

const edgeTopologyCache = new WeakMap<
  readonly Edge<EngineeringEdgeData>[],
  { len: number; index: EdgeTopologyIndex }
>();

export function getEdgeTopologyIndex(
  edges: readonly Edge<EngineeringEdgeData>[],
): EdgeTopologyIndex {
  const cached = edgeTopologyCache.get(edges);
  if (cached && cached.len === edges.length) {
    return cached.index;
  }
  const edgeById = new Map<string, Edge<EngineeringEdgeData>>();
  const connectedMaskByNodeId = new Map<string, number>();
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    edgeById.set(e.id, e);
    connectedMaskByNodeId.set(
      e.target,
      (connectedMaskByNodeId.get(e.target) ?? 0) | 1,
    );
    connectedMaskByNodeId.set(
      e.source,
      (connectedMaskByNodeId.get(e.source) ?? 0) | 2,
    );
  }
  const index: EdgeTopologyIndex = { edgeById, connectedMaskByNodeId };
  edgeTopologyCache.set(edges, { len: edges.length, index });
  return index;
}

export interface IndexedEdgeEntry {
  index: number;
  edge: Edge<EngineeringEdgeData>;
  srcNode: Node<FactoryNodeData>;
  tgtNode: Node<FactoryNodeData>;
  geom: BeltEdgeGeometry;
  isUnderground: boolean;
  isVeinCoupling: boolean;
}

export class EdgeSpatialIndex {
  readonly entries: IndexedEdgeEntry[] = [];
  readonly entryById = new Map<string, IndexedEdgeEntry>();
  private readonly edgeIndicesByNodeId = new Map<string, number[]>();
  private readonly grid = new Map<number, IndexedEdgeEntry[]>();
  private readonly seenStamp: Int32Array;
  private stamp = 0;
  private minX = Infinity;
  private minY = Infinity;
  private maxX = -Infinity;
  private maxY = -Infinity;

  constructor(
    nodes: readonly Node<FactoryNodeData>[],
    edges: readonly Edge<EngineeringEdgeData>[],
  ) {
    this.seenStamp = new Int32Array(Math.max(64, edges.length + 16));
    const nodeSpatial = getNodeSpatialIndex(nodes);
    const nodeById = nodeSpatial.nodeById;

    for (let i = 0; i < edges.length; i++) {
      const edge = edges[i];
      const srcNode = nodeById.get(edge.source);
      const tgtNode = nodeById.get(edge.target);
      if (!srcNode || !tgtNode) continue;

      const isUnderground =
        edge.data?.isUnderground === true ||
        (edge.sourceHandle === 'ug-out' && edge.targetHandle === 'ug-in');
      const isVeinCoupling =
        edge.data?.isVeinCoupling === true ||
        isVeinCouplingBuildingPair(srcNode.data.buildingId, tgtNode.data.buildingId);

      const start = resolveNodeHandlePositionFromGraph(
        srcNode,
        'source',
        edge.sourceHandle,
      );
      const end = resolveNodeHandlePositionFromGraph(
        tgtNode,
        'target',
        edge.targetHandle,
      );
      const geom = buildBeltEdgeGeometry(
        start,
        end,
        !isUnderground && !isVeinCoupling ? edge.data?.waypoints : undefined,
      );

      const entryIdx = this.entries.length;
      const entry: IndexedEdgeEntry = {
        index: entryIdx,
        edge,
        srcNode,
        tgtNode,
        geom,
        isUnderground,
        isVeinCoupling,
      };
      this.entries.push(entry);
      this.entryById.set(edge.id, entry);

      let srcAdj = this.edgeIndicesByNodeId.get(edge.source);
      if (!srcAdj) {
        srcAdj = [];
        this.edgeIndicesByNodeId.set(edge.source, srcAdj);
      }
      srcAdj.push(entryIdx);
      if (edge.target !== edge.source) {
        let tgtAdj = this.edgeIndicesByNodeId.get(edge.target);
        if (!tgtAdj) {
          tgtAdj = [];
          this.edgeIndicesByNodeId.set(edge.target, tgtAdj);
        }
        tgtAdj.push(entryIdx);
      }

      this.insertEntryIntoGrid(entry);
    }
  }

  private insertEntryIntoGrid(entry: IndexedEdgeEntry): void {
    const geom = entry.geom;
    if (geom.minX < this.minX) this.minX = geom.minX;
    if (geom.minY < this.minY) this.minY = geom.minY;
    if (geom.maxX > this.maxX) this.maxX = geom.maxX;
    if (geom.maxY > this.maxY) this.maxY = geom.maxY;

    const minCx = toSpatialCellCoord(geom.minX);
    const maxCx = toSpatialCellCoord(geom.maxX);
    const minCy = toSpatialCellCoord(geom.minY);
    const maxCy = toSpatialCellCoord(geom.maxY);

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        const key = packSpatialCellKey(cx, cy);
        let bucket = this.grid.get(key);
        if (!bucket) {
          bucket = [];
          this.grid.set(key, bucket);
        }
        bucket.push(entry);
      }
    }
  }

  private removeEntryFromGrid(entry: IndexedEdgeEntry): void {
    const geom = entry.geom;
    const minCx = toSpatialCellCoord(geom.minX);
    const maxCx = toSpatialCellCoord(geom.maxX);
    const minCy = toSpatialCellCoord(geom.minY);
    const maxCy = toSpatialCellCoord(geom.maxY);

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        const bucket = this.grid.get(packSpatialCellKey(cx, cy));
        if (!bucket) continue;
        const pos = bucket.indexOf(entry);
        if (pos !== -1) bucket.splice(pos, 1);
      }
    }
  }

  tryUpdateMovedNodes(
    prevNodes: readonly Node<FactoryNodeData>[],
    nextNodes: readonly Node<FactoryNodeData>[],
  ): boolean {
    const len = nextNodes.length;
    if (len !== prevNodes.length) return false;
    const maxMovedNodes = Math.min(256, Math.max(32, len >> 2));
    const affectedEdgeIndices = new Set<number>();
    let movedCount = 0;

    for (let i = 0; i < len; i++) {
      const prev = prevNodes[i];
      const next = nextNodes[i];
      if (prev === next) continue;
      if (prev.id !== next.id || prev.data.buildingId !== next.data.buildingId) {
        return false;
      }
      movedCount += 1;
      if (movedCount > maxMovedNodes) return false;
      const adj = this.edgeIndicesByNodeId.get(next.id);
      if (adj) {
        for (let k = 0; k < adj.length; k++) {
          affectedEdgeIndices.add(adj[k]);
        }
      }
    }

    if (affectedEdgeIndices.size === 0) return true;
    const maxAffectedEdges = Math.min(
      512,
      Math.max(64, this.entries.length >> 2),
    );
    if (affectedEdgeIndices.size > maxAffectedEdges) return false;

    const nodeById = getNodeSpatialIndex(nextNodes).nodeById;
    for (const entryIdx of affectedEdgeIndices) {
      const entry = this.entries[entryIdx];
      const srcNode = nodeById.get(entry.edge.source);
      const tgtNode = nodeById.get(entry.edge.target);
      if (!srcNode || !tgtNode) return false;

      this.removeEntryFromGrid(entry);
      const start = resolveNodeHandlePositionFromGraph(
        srcNode,
        'source',
        entry.edge.sourceHandle,
      );
      const end = resolveNodeHandlePositionFromGraph(
        tgtNode,
        'target',
        entry.edge.targetHandle,
      );
      entry.srcNode = srcNode;
      entry.tgtNode = tgtNode;
      entry.geom = buildBeltEdgeGeometry(
        start,
        end,
        !entry.isUnderground && !entry.isVeinCoupling
          ? entry.edge.data?.waypoints
          : undefined,
      );
      this.insertEntryIntoGrid(entry);
    }

    return true;
  }

  private nextStamp(): number {
    this.stamp += 1;
    if (this.stamp >= 0x7ffffff0) {
      this.seenStamp.fill(0);
      this.stamp = 1;
    }
    return this.stamp;
  }

  forEachInRect(
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    visitor: (entry: IndexedEdgeEntry) => boolean | void,
  ): void {
    if (this.entries.length === 0) return;
    if (!Number.isFinite(minX) || !Number.isFinite(maxX) || !Number.isFinite(minY) || !Number.isFinite(maxY)) {
      for (let i = 0; i < this.entries.length; i++) {
        if (visitor(this.entries[i]) === true) return;
      }
      return;
    }

    const clampedMinX = Math.max(minX, this.minX - 64);
    const clampedMaxX = Math.min(maxX, this.maxX + 64);
    const clampedMinY = Math.max(minY, this.minY - 64);
    const clampedMaxY = Math.min(maxY, this.maxY + 64);
    if (clampedMinX > clampedMaxX || clampedMinY > clampedMaxY) return;

    const minCx = toSpatialCellCoord(clampedMinX);
    const maxCx = toSpatialCellCoord(clampedMaxX);
    const minCy = toSpatialCellCoord(clampedMinY);
    const maxCy = toSpatialCellCoord(clampedMaxY);

    const cellSpan = (maxCx - minCx + 1) * (maxCy - minCy + 1);
    if (cellSpan > this.entries.length * 2) {
      for (let i = 0; i < this.entries.length; i++) {
        const entry = this.entries[i];
        const g = entry.geom;
        if (g.maxX >= minX && g.minX <= maxX && g.maxY >= minY && g.minY <= maxY) {
          if (visitor(entry) === true) return;
        }
      }
      return;
    }

    if (minCx === maxCx && minCy === maxCy) {
      const bucket = this.grid.get(packSpatialCellKey(minCx, minCy));
      if (!bucket) return;
      for (let i = 0; i < bucket.length; i++) {
        const entry = bucket[i];
        const g = entry.geom;
        if (g.maxX >= minX && g.minX <= maxX && g.maxY >= minY && g.minY <= maxY) {
          if (visitor(entry) === true) return;
        }
      }
      return;
    }

    const s = this.nextStamp();
    const seen = this.seenStamp;
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        const bucket = this.grid.get(packSpatialCellKey(cx, cy));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const entry = bucket[i];
          if (seen[entry.index] === s) continue;
          seen[entry.index] = s;
          const g = entry.geom;
          if (g.maxX >= minX && g.minX <= maxX && g.maxY >= minY && g.minY <= maxY) {
            if (visitor(entry) === true) return;
          }
        }
      }
    }
  }

  hitTestPoint(
    target: Point2D,
    radiusPx: number,
    predicate?: (entry: IndexedEdgeEntry) => boolean,
  ): { entry: IndexedEdgeEntry; projection: PolylineProjection } | null {
    let best: { entry: IndexedEdgeEntry; projection: PolylineProjection } | null = null;
    this.forEachInRect(
      target.x - radiusPx,
      target.y - radiusPx,
      target.x + radiusPx,
      target.y + radiusPx,
      (entry) => {
        if (predicate && !predicate(entry)) return;
        const proj = projectPointOntoPolyline(entry.geom, target);
        if (
          proj.distance <= radiusPx &&
          (!best || proj.distance < best.projection.distance)
        ) {
          best = { entry, projection: proj };
        }
      },
    );
    return best;
  }
}

const edgeSpatialCache = new WeakMap<
  readonly Edge<EngineeringEdgeData>[],
  {
    nodesRef: readonly Node<FactoryNodeData>[];
    nodesLen: number;
    edgesLen: number;
    index: EdgeSpatialIndex;
  }
>();

export function getEdgeSpatialIndex(
  nodes: readonly Node<FactoryNodeData>[],
  edges: readonly Edge<EngineeringEdgeData>[],
): EdgeSpatialIndex {
  const cached = edgeSpatialCache.get(edges);
  if (cached && cached.edgesLen === edges.length) {
    if (cached.nodesRef === nodes && cached.nodesLen === nodes.length) {
      return cached.index;
    }
    if (
      nodes.length >= 64 &&
      cached.nodesLen === nodes.length &&
      cached.index.tryUpdateMovedNodes(cached.nodesRef, nodes)
    ) {
      cached.nodesRef = nodes;
      return cached.index;
    }
  }
  const index = new EdgeSpatialIndex(nodes, edges);
  edgeSpatialCache.set(edges, {
    nodesRef: nodes,
    nodesLen: nodes.length,
    edgesLen: edges.length,
    index,
  });
  return index;
}

export function checkBeltPolylineHitsSurfaceBelts(params: {
  points: readonly Point2D[];
  nodes: readonly Node<FactoryNodeData>[];
  edges: readonly Edge<EngineeringEdgeData>[];
  sourceNodeId?: string;
  targetNodeId?: string;
  ignoreEdgeId?: string;
}): BeltSurfaceCollisionResult {
  const { points, nodes, edges, sourceNodeId, targetNodeId, ignoreEdgeId } = params;
  if (points.length < 2 || edges.length === 0) {
    return { ok: true, hitEdgeIds: [] };
  }

  let polyMinX = Infinity;
  let polyMinY = Infinity;
  let polyMaxX = -Infinity;
  let polyMaxY = -Infinity;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (p.x < polyMinX) polyMinX = p.x;
    if (p.y < polyMinY) polyMinY = p.y;
    if (p.x > polyMaxX) polyMaxX = p.x;
    if (p.y > polyMaxY) polyMaxY = p.y;
  }

  const nodeById = getNodeSpatialIndex(nodes).nodeById;
  const edgeSpatial = getEdgeSpatialIndex(nodes, edges);
  const hitEdgeIds: string[] = [];

  const srcIsJunction =
    sourceNodeId !== undefined &&
    nodeById.get(sourceNodeId)?.data.buildingId === 'belt_junction';
  const tgtIsJunction =
    targetNodeId !== undefined &&
    nodeById.get(targetNodeId)?.data.buildingId === 'belt_junction';

  edgeSpatial.forEachInRect(
    polyMinX - BELT_TRACK_CLEARANCE_PX - 2,
    polyMinY - BELT_TRACK_CLEARANCE_PX - 2,
    polyMaxX + BELT_TRACK_CLEARANCE_PX + 2,
    polyMaxY + BELT_TRACK_CLEARANCE_PX + 2,
    (entry) => {
      const edge = entry.edge;
      if (edge.id === ignoreEdgeId || entry.isUnderground || entry.isVeinCoupling) {
        return;
      }

      const otherPts = entry.geom.points;
      if (otherPts.length < 2) return;

      const sharedStartJunction =
        srcIsJunction &&
        (edge.source === sourceNodeId || edge.target === sourceNodeId);
      const sharedEndJunction =
        tgtIsJunction &&
        (edge.source === targetNodeId || edge.target === targetNodeId);

      let hit = false;
      for (let i = 0; i < points.length - 1 && !hit; i++) {
        const trimAStart = i === 0 && sharedStartJunction ? 14 : 0;
        const trimAEnd = i === points.length - 2 && sharedEndJunction ? 14 : 0;
        const segA = trimSegmentEnds(points[i], points[i + 1], trimAStart, trimAEnd);
        if (!segA) continue;

        for (let j = 0; j < otherPts.length - 1; j++) {
          const trimBStart =
            j === 0 &&
            ((sharedStartJunction && edge.source === sourceNodeId) ||
              (sharedEndJunction && edge.source === targetNodeId))
              ? 14
              : 0;
          const trimBEnd =
            j === otherPts.length - 2 &&
            ((sharedStartJunction && edge.target === sourceNodeId) ||
              (sharedEndJunction && edge.target === targetNodeId))
              ? 14
              : 0;
          const segB = trimSegmentEnds(
            otherPts[j],
            otherPts[j + 1],
            trimBStart,
            trimBEnd,
          );
          if (!segB) continue;

          if (
            segmentsCrossOrOverlap(
              segA[0],
              segA[1],
              segB[0],
              segB[1],
              BELT_TRACK_CLEARANCE_PX,
            )
          ) {
            hit = true;
            break;
          }
        }
      }

      if (hit) {
        hitEdgeIds.push(edge.id);
      }
    },
  );

  if (hitEdgeIds.length > 0) {
    return {
      ok: false,
      hitEdgeIds,
      reason: '传送带禁止与已有传送带交叉或叠放，请绕行或使用地下隧道跨线',
    };
  }

  return { ok: true, hitEdgeIds: [] };
}

export interface SurfaceBeltValidationResult {
  ok: boolean;
  hitNodeIds: string[];
  hitEdgeIds: string[];
  reason?: string;
}

/**
 * Combined surface belt collision check: forbids BOTH passing through building cards
 * AND crossing/stacking on top of existing surface conveyor belts.
 */
export function validateSurfaceBeltRoute(params: {
  points: readonly Point2D[];
  nodes: readonly Node<FactoryNodeData>[];
  edges: readonly Edge<EngineeringEdgeData>[];
  sourceNodeId?: string;
  targetNodeId?: string;
  ignoreEdgeId?: string;
}): SurfaceBeltValidationResult {
  const bldg = checkBeltPolylineHitsBuildings({
    points: params.points,
    nodes: params.nodes,
    sourceNodeId: params.sourceNodeId,
    targetNodeId: params.targetNodeId,
  });
  const belt = checkBeltPolylineHitsSurfaceBelts({
    points: params.points,
    nodes: params.nodes,
    edges: params.edges,
    sourceNodeId: params.sourceNodeId,
    targetNodeId: params.targetNodeId,
    ignoreEdgeId: params.ignoreEdgeId,
  });

  if (bldg.ok && belt.ok) {
    return { ok: true, hitNodeIds: [], hitEdgeIds: [] };
  }

  const reason =
    !bldg.ok && !belt.ok
      ? '传送带压过建筑卡片且与已有传送带重叠/交叉，请绕行或使用地下隧道'
      : !bldg.ok
        ? bldg.reason
        : belt.reason;

  return {
    ok: false,
    hitNodeIds: bldg.hitNodeIds,
    hitEdgeIds: belt.hitEdgeIds,
    reason,
  };
}

export interface UndergroundLegGeometry {
  entryCenter: Point2D;
  exitCenter: Point2D;
  entryPos: Point2D;
  exitPos: Point2D;
  rotation: NodeRotation;
  spanPx: number;
  prefixWaypoints: BeltWaypoint[];
}

export function beltLaneCenterToCompactNodePos(laneCenter: Point2D): Point2D {
  return snapPointToCanvasGrid({
    x: laneCenter.x - CANVAS_GRID_SIZE / 2,
    y: laneCenter.y - CANVAS_GRID_SIZE / 2,
  });
}

/**
 * Computes exact coaxial 20px-grid tunnel entry/exit portals and ground prefix waypoints
 * while laying an underground leg in manual belt routing mode (toggled by R).
 */
export function computeUndergroundLegGeometry(params: {
  startHandle: ResolvedHandle;
  committedWaypoints: readonly BeltWaypoint[];
  cursorLanePos: Point2D;
}): UndergroundLegGeometry {
  const { startHandle, committedWaypoints, cursorLanePos } = params;
  const sNorm = getHandleNormal(startHandle.position);

  const entryCenter: Point2D =
    committedWaypoints.length > 0
      ? snapPointToBeltLane(committedWaypoints[committedWaypoints.length - 1])
      : snapPointToBeltLane({
          x: startHandle.x + sNorm.x * CANVAS_GRID_SIZE,
          y: startHandle.y + sNorm.y * CANVAS_GRID_SIZE,
        });

  const dx = cursorLanePos.x - entryCenter.x;
  const dy = cursorLanePos.y - entryCenter.y;

  let rotation: NodeRotation;
  let exitCenter: Point2D;
  let spanPx: number;

  if (Math.abs(dx) >= Math.abs(dy)) {
    const dirX = dx === 0 ? (sNorm.x !== 0 ? sNorm.x : 1) : dx > 0 ? 1 : -1;
    rotation = dirX > 0 ? 0 : 180;
    spanPx = Math.max(
      MIN_TUNNEL_SPAN,
      Math.round(Math.abs(dx) / CANVAS_GRID_SIZE) * CANVAS_GRID_SIZE,
    );
    exitCenter = snapPointToBeltLane({
      x: entryCenter.x + dirX * spanPx,
      y: entryCenter.y,
    });
  } else {
    const dirY = dy > 0 ? 1 : -1;
    rotation = dirY > 0 ? 90 : 270;
    spanPx = Math.max(
      MIN_TUNNEL_SPAN,
      Math.round(Math.abs(dy) / CANVAS_GRID_SIZE) * CANVAS_GRID_SIZE,
    );
    exitCenter = snapPointToBeltLane({
      x: entryCenter.x,
      y: entryCenter.y + dirY * spanPx,
    });
  }

  return {
    entryCenter,
    exitCenter,
    entryPos: beltLaneCenterToCompactNodePos(entryCenter),
    exitPos: beltLaneCenterToCompactNodePos(exitCenter),
    rotation,
    spanPx,
    prefixWaypoints:
      committedWaypoints.length > 0 ? committedWaypoints.slice(0, -1) : [],
  };
}

/**
 * Infers a clean 4-way NodeRotation (0/90/180/270) from the final segment of a polyline.
 */
export function inferTerminalRotationFromPoints(
  points: readonly Point2D[],
  fallbackHandlePos: Position,
): NodeRotation {
  if (points.length >= 2) {
    const prev = points[points.length - 2];
    const last = points[points.length - 1];
    const dx = last.x - prev.x;
    const dy = last.y - prev.y;
    if (Math.abs(dx) >= Math.abs(dy) && Math.abs(dx) > 0.5) {
      return dx >= 0 ? 0 : 180;
    }
    if (Math.abs(dy) > 0.5) {
      return dy >= 0 ? 90 : 270;
    }
  }
  switch (fallbackHandlePos) {
    case Position.Bottom:
      return 90;
    case Position.Left:
      return 180;
    case Position.Top:
      return 270;
    case Position.Right:
    default:
      return 0;
  }
}

export function buildSmoothStepGeometry(
  start: ResolvedHandle,
  end: ResolvedHandle,
): PolylineGeometry {
  const [svgPath] = getSmoothStepPath({
    sourceX: start.x,
    sourceY: start.y,
    sourcePosition: start.position,
    targetX: end.x,
    targetY: end.y,
    targetPosition: end.position,
    borderRadius: BELT_EDGE_BORDER_RADIUS,
    offset: BELT_EDGE_OFFSET,
  });

  const points: Point2D[] = [];
  SVG_SEGMENT_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = SVG_SEGMENT_RE.exec(svgPath)) !== null) {
    const cmd = match[1];
    const x = Number(cmd === 'Q' && match[4] !== undefined ? match[4] : match[2]);
    const y = Number(cmd === 'Q' && match[5] !== undefined ? match[5] : match[3]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const prev = points[points.length - 1];
    if (!prev || Math.abs(prev.x - x) > 0.01 || Math.abs(prev.y - y) > 0.01) {
      points.push({ x, y });
    }
  }

  const pts =
    points.length >= 2
      ? points
      : [
          { x: start.x, y: start.y },
          { x: end.x, y: end.y },
        ];

  const segLens: number[] = [];
  let totalLen = 0;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
    if (i < pts.length - 1) {
      const d = Math.hypot(pts[i + 1].x - p.x, pts[i + 1].y - p.y);
      segLens.push(d);
      totalLen += d;
    }
  }

  return { points: pts, segLens, totalLen, minX, minY, maxX, maxY };
}

export function sampleGeometryAtDistance(
  geom: PolylineGeometry,
  dist: number,
): PolylineSample {
  const { points, segLens } = geom;
  let rem = Math.max(0, dist);

  for (let i = 0; i < segLens.length; i++) {
    const len = segLens[i];
    if (rem <= len || i === segLens.length - 1) {
      const dx = points[i + 1].x - points[i].x;
      const dy = points[i + 1].y - points[i].y;
      const ratio = len <= 0.001 ? 0 : Math.min(1, rem / len);
      return {
        x: points[i].x + dx * ratio,
        y: points[i].y + dy * ratio,
        angle: Math.atan2(dy, dx),
      };
    }
    rem -= len;
  }
  return { x: points[0].x, y: points[0].y, angle: 0 };
}

function getJunctionSidePosition(
  rotation: NodeRotation,
  handleId?: string | null,
  kind: 'source' | 'target' = 'target',
): Position {
  const spec = getRotationSpec(rotation);
  if (kind === 'source' || handleId === 'out-0') {
    return spec.outputPosition;
  }
  if (handleId === 'in-1') {
    switch (rotation) {
      case 90:
        return Position.Right;
      case 180:
        return Position.Bottom;
      case 270:
        return Position.Left;
      case 0:
      default:
        return Position.Top;
    }
  }
  if (handleId === 'in-2') {
    switch (rotation) {
      case 90:
        return Position.Left;
      case 180:
        return Position.Top;
      case 270:
        return Position.Right;
      case 0:
      default:
        return Position.Bottom;
    }
  }
  return spec.inputPosition;
}

/**
 * Spray coater ports: cargo flows straight through along `rotation`; proliferator enters from either long side.
 * `in-1` is the bottom/right side and `in-2` the top/left side regardless of flow direction.
 */
export function getSprayCoaterSidePosition(
  rotation: NodeRotation,
  handleId?: string | null,
  kind: 'source' | 'target' = 'target',
): Position {
  const spec = getRotationSpec(rotation);
  if (kind === 'source' || handleId === 'out-0') return spec.outputPosition;
  const isVerticalFlow = rotation === 90 || rotation === 270;
  if (handleId === 'in-1') return isVerticalFlow ? Position.Right : Position.Bottom;
  if (handleId === 'in-2') return isVerticalFlow ? Position.Left : Position.Top;
  return spec.inputPosition;
}

function positionOnBoxEdge(
  absX: number,
  absY: number,
  width: number,
  height: number,
  pos: Position,
  offsetRatio: number,
): ResolvedHandle {
  const nodeBounds: Rect2D = { x: absX, y: absY, width, height };
  switch (pos) {
    case Position.Top:
      return {
        x: absX + width * offsetRatio,
        y: absY,
        position: pos,
        nodeBounds,
      };
    case Position.Right:
      return {
        x: absX + width,
        y: absY + height * offsetRatio,
        position: pos,
        nodeBounds,
      };
    case Position.Bottom:
      return {
        x: absX + width * offsetRatio,
        y: absY + height,
        position: pos,
        nodeBounds,
      };
    case Position.Left:
    default:
      return {
        x: absX,
        y: absY + height * offsetRatio,
        position: pos,
        nodeBounds,
      };
  }
}

export function resolveHandlePosition(
  nodeInternal: InternalNode,
  kind: 'source' | 'target',
  handleId?: string | null,
): ResolvedHandle {
  const abs = nodeInternal.internals.positionAbsolute;
  const nodeData = nodeInternal.data as FactoryNodeData | undefined;
  const rotation = normalizeNodeRotation(nodeData?.rotation);
  const rotSpec = getRotationSpec(rotation);
  const fallbackPosition =
    kind === 'source' ? rotSpec.outputPosition : rotSpec.inputPosition;
  const estSize = nodeData?.buildingId
    ? estimateNodeSize(nodeData)
    : { width: 220, height: 110 };
  if (
    nodeData?.buildingId === 'spray_coater' ||
    nodeData?.buildingId === 'storage_mini'
  ) {
    // Fixed grid footprint: skip DOM handle bounds so ports stay on the exact belt lane during rotation
    return positionOnBoxEdge(
      abs.x,
      abs.y,
      estSize.width,
      estSize.height,
      nodeData.buildingId === 'spray_coater'
        ? getSprayCoaterSidePosition(rotation, handleId, kind)
        : fallbackPosition,
      0.5,
    );
  }
  const resolvedW =
    nodeData?.buildingId === 'belt_junction' ||
    nodeData?.buildingId === 'underground_tunnel'
      ? (nodeInternal.measured?.width ?? 20)
      : (nodeInternal.measured?.width ?? estSize.width);
  const resolvedH =
    nodeData?.buildingId === 'belt_junction' ||
    nodeData?.buildingId === 'underground_tunnel'
      ? (nodeInternal.measured?.height ?? 20)
      : (nodeInternal.measured?.height ?? estSize.height);
  const nodeBounds: Rect2D = {
    x: abs.x,
    y: abs.y,
    width: resolvedW,
    height: resolvedH,
  };

  const list = nodeInternal.internals.handleBounds?.[kind];
  if (list && list.length > 0) {
    const matched =
      (handleId ? list.find((h) => h.id === handleId) : undefined) ?? list[0];
    const pos = matched.position ?? fallbackPosition;
    const hx = abs.x + matched.x;
    const hy = abs.y + matched.y;
    const isCompact =
      nodeData?.buildingId === 'belt_junction' ||
      nodeData?.buildingId === 'underground_tunnel';
    switch (pos) {
      case Position.Top:
        return {
          x: hx + matched.width / 2,
          y: isCompact ? hy : Math.min(hy, nodeBounds.y),
          position: pos,
          nodeBounds,
        };
      case Position.Right:
        return {
          x: isCompact
            ? hx + matched.width
            : Math.max(hx + matched.width, nodeBounds.x + nodeBounds.width),
          y: hy + matched.height / 2,
          position: pos,
          nodeBounds,
        };
      case Position.Bottom:
        return {
          x: hx + matched.width / 2,
          y: isCompact
            ? hy + matched.height
            : Math.max(hy + matched.height, nodeBounds.y + nodeBounds.height),
          position: pos,
          nodeBounds,
        };
      case Position.Left:
      default:
        return {
          x: isCompact ? hx : Math.min(hx, nodeBounds.x),
          y: hy + matched.height / 2,
          position: pos,
          nodeBounds,
        };
    }
  }

  if (nodeData?.buildingId === 'belt_junction') {
    const pos = getJunctionSidePosition(rotation, handleId, kind);
    return positionOnBoxEdge(abs.x, abs.y, resolvedW, resolvedH, pos, 0.5);
  }

  if (nodeData?.buildingId === 'underground_tunnel') {
    return positionOnBoxEdge(
      abs.x,
      abs.y,
      resolvedW,
      resolvedH,
      fallbackPosition,
      0.5,
    );
  }

  if (nodeData?.buildingId) {
    const ports = getNodePorts(nodeData);
    const portList = kind === 'source' ? ports.outputs : ports.inputs;
    const idx = handleId
      ? Math.max(
          0,
          portList.findIndex((p) => p.id === handleId),
        )
      : 0;
    const isVerticalEdge =
      fallbackPosition === Position.Left || fallbackPosition === Position.Right;
    const laneOffsetPx = getFactoryPortLaneOffsetPx(
      idx,
      Math.max(1, portList.length),
      isVerticalEdge,
      resolvedW,
    );
    switch (fallbackPosition) {
      case Position.Top:
        return {
          x: abs.x + laneOffsetPx,
          y: abs.y,
          position: fallbackPosition,
          nodeBounds,
        };
      case Position.Right:
        return {
          x: abs.x + resolvedW,
          y: abs.y + laneOffsetPx,
          position: fallbackPosition,
          nodeBounds,
        };
      case Position.Bottom:
        return {
          x: abs.x + laneOffsetPx,
          y: abs.y + resolvedH,
          position: fallbackPosition,
          nodeBounds,
        };
      case Position.Left:
      default:
        return {
          x: abs.x,
          y: abs.y + laneOffsetPx,
          position: fallbackPosition,
          nodeBounds,
        };
    }
  }
  return positionOnBoxEdge(
    abs.x,
    abs.y,
    resolvedW,
    resolvedH,
    fallbackPosition,
    0.5,
  );
}

export interface PolylineProjection {
  point: Point2D;
  distance: number;
  splitRatio: number;
  rotation: NodeRotation;
  segmentDx: number;
  segmentDy: number;
}

/**
 * Projects a world-space point onto the closest segment of an orthogonal belt polyline.
 */
export function projectPointOntoPolyline(
  geom: PolylineGeometry,
  target: Point2D,
): PolylineProjection {
  let bestDist = Infinity;
  let bestPoint: Point2D = geom.points[0];
  let bestAlong = 0;
  let bestDx = 1;
  let bestDy = 0;

  let accum = 0;
  for (let i = 0; i < geom.points.length - 1; i++) {
    const a = geom.points[i];
    const b = geom.points[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    const t =
      lenSq <= 0.0001
        ? 0
        : Math.max(0, Math.min(1, ((target.x - a.x) * dx + (target.y - a.y) * dy) / lenSq));
    const px = a.x + dx * t;
    const py = a.y + dy * t;
    const dist = Math.hypot(target.x - px, target.y - py);
    if (dist < bestDist) {
      bestDist = dist;
      bestPoint = { x: px, y: py };
      bestAlong = accum + Math.sqrt(lenSq) * t;
      bestDx = dx;
      bestDy = dy;
    }
    accum += geom.segLens[i] ?? 0;
  }

  let rotation: NodeRotation = 0;
  if (Math.abs(bestDx) >= Math.abs(bestDy)) {
    rotation = bestDx >= 0 ? 0 : 180;
  } else {
    rotation = bestDy >= 0 ? 90 : 270;
  }

  return {
    point: bestPoint,
    distance: bestDist,
    splitRatio: geom.totalLen > 0.001 ? bestAlong / geom.totalLen : 0.5,
    rotation,
    segmentDx: bestDx,
    segmentDy: bestDy,
  };
}

/**
 * Picks which perpendicular side port (`in-1` vs `in-2`) of a T-junction faces
 * the incoming side-branch source node cleanly without awkward wrap-around.
 */
export function pickJunctionSideHandle(
  rotation: NodeRotation,
  junctionPoint: Point2D,
  branchSourcePoint: Point2D,
): 'in-1' | 'in-2' {
  const dx = branchSourcePoint.x - junctionPoint.x;
  const dy = branchSourcePoint.y - junctionPoint.y;
  switch (rotation) {
    case 0: // L->R: in-1 is Top (dy < 0), in-2 is Bottom (dy >= 0)
      return dy < 0 ? 'in-1' : 'in-2';
    case 90: // T->B: in-1 is Right (dx >= 0), in-2 is Left (dx < 0)
      return dx >= 0 ? 'in-1' : 'in-2';
    case 180: // R->L: in-1 is Bottom (dy >= 0), in-2 is Top (dy < 0)
      return dy >= 0 ? 'in-1' : 'in-2';
    case 270: // B->T: in-1 is Left (dx < 0), in-2 is Right (dx >= 0)
      return dx < 0 ? 'in-1' : 'in-2';
  }
}

export interface MagneticTargetPortMatch {
  nodeId: string;
  handleId: string;
  buildingLabel: string;
  portLabel: string;
  x: number;
  y: number;
  position: Position;
  nodeBounds?: Rect2D;
  distance: number;
  valid: boolean;
  invalidReason: string | null;
}

/**
 * Finds the best target input handle within `radiusPx` (default 28px) of `rawFlowPos`
 * across FactoryNode, BeltJunctionNode, and TunnelPortalNode inputs, validating
 * occupancy & material/vein compatibility via `validateConnection`.
 */
export function findMagneticTargetPort(params: {
  rawFlowPos: Point2D;
  sourceNodeId: string;
  sourceHandle: string;
  nodes: readonly Node<FactoryNodeData>[];
  edges: readonly Edge<EngineeringEdgeData>[];
  nodeLookup?: ReadonlyMap<string, InternalNode>;
  radiusPx?: number;
}): MagneticTargetPortMatch | null {
  const {
    rawFlowPos,
    sourceNodeId,
    sourceHandle,
    nodes,
    edges,
    nodeLookup,
    radiusPx = MAGNETIC_PORT_SNAP_RADIUS_PX,
  } = params;

  const isSourceUnderground = sourceHandle === 'ug-out';
  let bestValid = null as MagneticTargetPortMatch | null;
  let bestInvalid = null as MagneticTargetPortMatch | null;

  const expand = radiusPx + 24;
  const nodeSpatial = getNodeSpatialIndex(nodes);
  nodeSpatial.forEachInRect(
    rawFlowPos.x - expand,
    rawFlowPos.y - expand,
    rawFlowPos.x + expand,
    rawFlowPos.y + expand,
    (entry) => {
      const node = entry.node;
      if (node.id === sourceNodeId) return;

      const internal = nodeLookup?.get(node.id);
      const bounds = internal
        ? {
            x: internal.internals.positionAbsolute.x,
            y: internal.internals.positionAbsolute.y,
            width: internal.measured?.width ?? entry.bounds.width,
            height: internal.measured?.height ?? entry.bounds.height,
          }
        : entry.bounds;

      if (
        rawFlowPos.x < bounds.x - expand ||
        rawFlowPos.x > bounds.x + bounds.width + expand ||
        rawFlowPos.y < bounds.y - expand ||
        rawFlowPos.y > bounds.y + bounds.height + expand
      ) {
        return;
      }

      const inputPorts = getNodePorts(node.data).inputs;
      if (inputPorts.length === 0) return;

      for (let pIdx = 0; pIdx < inputPorts.length; pIdx++) {
        const port = inputPorts[pIdx];
        if (!isSourceUnderground && port.kind === 'underground') continue;

        const resolved = internal
          ? resolveHandlePosition(internal, 'target', port.id)
          : resolveNodeHandlePositionFromGraph(node, 'target', port.id);
        const distance = Math.hypot(
          rawFlowPos.x - resolved.x,
          rawFlowPos.y - resolved.y,
        );
        if (distance > radiusPx) continue;

        const check = validateConnection(
          {
            source: sourceNodeId,
            sourceHandle,
            target: node.id,
            targetHandle: port.id,
          },
          nodes,
          edges,
        );

        const candidate: MagneticTargetPortMatch = {
          nodeId: node.id,
          handleId: port.id,
          buildingLabel: node.data.label,
          portLabel: port.label,
          x: resolved.x,
          y: resolved.y,
          position: resolved.position,
          nodeBounds: resolved.nodeBounds ?? bounds,
          distance,
          valid: check.valid,
          invalidReason: check.valid ? null : (check.reason ?? '端口不兼容'),
        };

        if (candidate.valid) {
          if (!bestValid || candidate.distance < bestValid.distance) {
            bestValid = candidate;
          }
        } else {
          if (!bestInvalid || candidate.distance < bestInvalid.distance) {
            bestInvalid = candidate;
          }
        }
      }
    },
  );

  // Prefer a valid port within snap radius unless cursor is directly centered on an invalid port (<= 7px)
  if (bestValid && bestInvalid) {
    if (bestInvalid.distance <= 7 && bestInvalid.distance < bestValid.distance) {
      return bestInvalid;
    }
    return bestValid;
  }
  return bestValid ?? bestInvalid;
}
