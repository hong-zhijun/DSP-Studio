import {
  getSmoothStepPath,
  Position,
  type InternalNode,
} from '@xyflow/react';
import { getNodePorts } from '@/data/ports';
import type { FactoryNodeData, NodeRotation } from '@/types';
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

  const width = nodeInternal.measured?.width ?? 220;
  const height = nodeInternal.measured?.height ?? 110;
  let offsetRatio = 0.5;
  if (nodeData?.buildingId) {
    const ports = getNodePorts(nodeData);
    const portList = kind === 'source' ? ports.outputs : ports.inputs;
    if (portList.length > 1) {
      const idx = handleId
        ? Math.max(
            0,
            portList.findIndex((p) => p.id === handleId),
          )
        : 0;
      offsetRatio = (idx + 1) / (portList.length + 1);
    }
  }
  return positionOnBoxEdge(
    abs.x,
    abs.y,
    width,
    height,
    fallbackPosition,
    offsetRatio,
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
