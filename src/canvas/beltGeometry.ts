import {
  getSmoothStepPath,
  Position,
  type Edge,
  type InternalNode,
  type Node,
} from '@xyflow/react';
import { getNodePorts, isVeinCouplingBuildingPair } from '@/data/ports';
import type {
  BeltWaypoint,
  EngineeringEdgeData,
  FactoryNodeData,
  NodeRotation,
} from '@/types';
import {
  BELT_TRACK_CLEARANCE_PX,
  CANVAS_GRID_SIZE,
  MIN_TUNNEL_SPAN,
  checkBeltPolylineHitsBuildings,
  getFactoryPortLaneOffsetPx,
  getNodeBounds,
  segmentsCrossOrOverlap,
  snapPointToBeltLane,
  snapPointToCanvasGrid,
} from './layoutCollision';
import { getRotationSpec, normalizeNodeRotation } from './rotation';

export const BELT_EDGE_BORDER_RADIUS = 4;
export const BELT_EDGE_OFFSET = 18;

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
}

const SVG_SEGMENT_RE =
  /([MLQ])\s*([-\d.]+)[,\s]+([-\d.]+)(?:[,\s]+([-\d.]+)[,\s]+([-\d.]+))?/g;

export interface BeltEdgeGeometry extends PolylineGeometry {
  svgPath: string;
  labelX: number;
  labelY: number;
}

export type BendFirstAxis = 'hv' | 'vh';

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

export function buildCustomOrthogonalPoints(
  start: ResolvedHandle,
  end: ResolvedHandle,
  waypoints: readonly BeltWaypoint[],
): Point2D[] {
  const pts: Point2D[] = [{ x: start.x, y: start.y }];

  // Step 1: exit start handle cleanly along its outward normal
  const sNorm = getHandleNormal(start.position);
  const startHoriz = sNorm.x !== 0;
  const firstWp = waypoints[0];
  const firstDot =
    (firstWp.x - start.x) * sNorm.x + (firstWp.y - start.y) * sNorm.y;
  if (firstDot < 10) {
    const stubOut = {
      x: start.x + sNorm.x * BELT_EDGE_OFFSET,
      y: start.y + sNorm.y * BELT_EDGE_OFFSET,
    };
    pts.push(stubOut);
    appendOrthogonalStep(pts, firstWp, !startHoriz);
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

  // Step 3: enter target handle cleanly along its inward normal
  const eNorm = getHandleNormal(end.position);
  const endHoriz = eNorm.x !== 0;
  const lastPt = pts[pts.length - 1];
  const endDot =
    (lastPt.x - end.x) * eNorm.x + (lastPt.y - end.y) * eNorm.y;
  if (endDot < 10) {
    const stubIn = {
      x: end.x + eNorm.x * BELT_EDGE_OFFSET,
      y: end.y + eNorm.y * BELT_EDGE_OFFSET,
    };
    appendOrthogonalStep(pts, stubIn, endHoriz);
    pts.push({ x: end.x, y: end.y });
  } else {
    // Approach end along its port axis (horizontal into Left/Right, vertical into Top/Bottom)
    appendOrthogonalStep(pts, { x: end.x, y: end.y }, !endHoriz);
  }

  return simplifyOrthogonalPoints(pts);
}

/**
 * Unified belt edge geometry builder used by EngineeringEdge, ParticleFlowOverlay,
 * collision checks, and T-junction splicing.
 */
export function buildBeltEdgeGeometry(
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
    if (dot < 10) {
      const stubOut = {
        x: start.x + sNorm.x * BELT_EDGE_OFFSET,
        y: start.y + sNorm.y * BELT_EDGE_OFFSET,
      };
      pts.push(stubOut);
      appendOrthogonalStep(pts, cursorSnapped, bendFirst === 'hv');
    } else {
      appendOrthogonalStep(pts, cursorSnapped, bendFirst === 'hv');
    }
    return simplifyOrthogonalPoints(pts);
  }

  // Build committed prefix first
  const firstWp = committedWaypoints[0];
  const firstDot =
    (firstWp.x - start.x) * sNorm.x + (firstWp.y - start.y) * sNorm.y;
  if (firstDot < 10) {
    const stubOut = {
      x: start.x + sNorm.x * BELT_EDGE_OFFSET,
      y: start.y + sNorm.y * BELT_EDGE_OFFSET,
    };
    pts.push(stubOut);
    appendOrthogonalStep(pts, firstWp, !startHoriz);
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

  if (node.data.buildingId === 'underground_tunnel') {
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
      return { x: bounds.x + laneOffsetPx, y: bounds.y, position: fallbackPosition };
    case Position.Right:
      return {
        x: bounds.x + bounds.width,
        y: bounds.y + laneOffsetPx,
        position: fallbackPosition,
      };
    case Position.Bottom:
      return {
        x: bounds.x + laneOffsetPx,
        y: bounds.y + bounds.height,
        position: fallbackPosition,
      };
    case Position.Left:
    default:
      return {
        x: bounds.x,
        y: bounds.y + laneOffsetPx,
        position: fallbackPosition,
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

  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const hitEdgeIds: string[] = [];

  for (const edge of edges) {
    if (edge.id === ignoreEdgeId) continue;
    const isUnderground =
      edge.data?.isUnderground === true ||
      (edge.sourceHandle === 'ug-out' && edge.targetHandle === 'ug-in');
    if (isUnderground) continue;

    const srcNode = nodeById.get(edge.source);
    const tgtNode = nodeById.get(edge.target);
    if (!srcNode || !tgtNode) continue;

    const isVein =
      edge.data?.isVeinCoupling === true ||
      isVeinCouplingBuildingPair(
        srcNode.data.buildingId,
        tgtNode.data.buildingId,
      );
    if (isVein) continue;

    const otherGeom = buildBeltEdgeGeometry(
      resolveNodeHandlePositionFromGraph(srcNode, 'source', edge.sourceHandle),
      resolveNodeHandlePositionFromGraph(tgtNode, 'target', edge.targetHandle),
      edge.data?.waypoints,
    );
    const otherPts = otherGeom.points;
    if (otherPts.length < 2) continue;

    // If both edges meet at the same 20x20 belt_junction, allow a small 14px weld zone at that end
    const sharedStartJunction =
      sourceNodeId !== undefined &&
      (edge.source === sourceNodeId || edge.target === sourceNodeId) &&
      nodeById.get(sourceNodeId)?.data.buildingId === 'belt_junction';
    const sharedEndJunction =
      targetNodeId !== undefined &&
      (edge.source === targetNodeId || edge.target === targetNodeId) &&
      nodeById.get(targetNodeId)?.data.buildingId === 'belt_junction';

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
  }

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

function positionOnBoxEdge(
  absX: number,
  absY: number,
  width: number,
  height: number,
  pos: Position,
  offsetRatio: number,
): ResolvedHandle {
  switch (pos) {
    case Position.Top:
      return { x: absX + width * offsetRatio, y: absY, position: pos };
    case Position.Right:
      return { x: absX + width, y: absY + height * offsetRatio, position: pos };
    case Position.Bottom:
      return { x: absX + width * offsetRatio, y: absY + height, position: pos };
    case Position.Left:
    default:
      return { x: absX, y: absY + height * offsetRatio, position: pos };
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
  const list = nodeInternal.internals.handleBounds?.[kind];
  if (list && list.length > 0) {
    const matched =
      (handleId ? list.find((h) => h.id === handleId) : undefined) ?? list[0];
    const pos = matched.position ?? fallbackPosition;
    const hx = abs.x + matched.x;
    const hy = abs.y + matched.y;
    switch (pos) {
      case Position.Top:
        return { x: hx + matched.width / 2, y: hy, position: pos };
      case Position.Right:
        return { x: hx + matched.width, y: hy + matched.height / 2, position: pos };
      case Position.Bottom:
        return { x: hx + matched.width / 2, y: hy + matched.height, position: pos };
      case Position.Left:
      default:
        return { x: hx, y: hy + matched.height / 2, position: pos };
    }
  }

  if (nodeData?.buildingId === 'belt_junction') {
    const width = nodeInternal.measured?.width ?? 20;
    const height = nodeInternal.measured?.height ?? 20;
    const pos = getJunctionSidePosition(rotation, handleId, kind);
    return positionOnBoxEdge(abs.x, abs.y, width, height, pos, 0.5);
  }

  if (nodeData?.buildingId === 'underground_tunnel') {
    const width = nodeInternal.measured?.width ?? 20;
    const height = nodeInternal.measured?.height ?? 20;
    return positionOnBoxEdge(abs.x, abs.y, width, height, fallbackPosition, 0.5);
  }

  const width = nodeInternal.measured?.width ?? 220;
  const height = nodeInternal.measured?.height ?? 110;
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
      width,
    );
    switch (fallbackPosition) {
      case Position.Top:
        return { x: abs.x + laneOffsetPx, y: abs.y, position: fallbackPosition };
      case Position.Right:
        return {
          x: abs.x + width,
          y: abs.y + laneOffsetPx,
          position: fallbackPosition,
        };
      case Position.Bottom:
        return {
          x: abs.x + laneOffsetPx,
          y: abs.y + height,
          position: fallbackPosition,
        };
      case Position.Left:
      default:
        return {
          x: abs.x,
          y: abs.y + laneOffsetPx,
          position: fallbackPosition,
        };
    }
  }
  return positionOnBoxEdge(
    abs.x,
    abs.y,
    width,
    height,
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
