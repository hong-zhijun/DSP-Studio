import type { Edge, Node } from '@xyflow/react';
import { getNodePorts } from '@/data/ports';
import type { BuildingId } from '@/data/buildings';
import type { EngineeringEdgeData, FactoryNodeData, NodeRotation } from '@/types';
import { getBuildingSizeTier } from './components/EngineeringNodeShell';
import { normalizeNodeRotation } from './rotation';

/** Matches the 20px minor CAD grid on CanvasStage. */
export const CANVAS_GRID_SIZE = 20;

/** Centerline offset of each 20px grid cell (10, 30, 50, 70...). Every port & belt lane sits here. */
export const BELT_LANE_OFFSET = CANVAS_GRID_SIZE / 2;

/** Minimum center-to-center spacing between two separate surface conveyor belts (allows adjacent 20px lanes, blocks overlap/crossing). */
export const BELT_TRACK_CLEARANCE_PX = 9;

/** Compact 1x1 CAD grid cell footprint for seamless belt splices (junction & tunnel portal). */
export const COMPACT_BELT_NODE_SIZE = 20;

/** Minimum center-to-center span between paired tunnel entry & exit (2 grid cells). */
export const MIN_TUNNEL_SPAN = 40;

/** Default span when placing a brand-new tunnel pair (12 grid cells = 240px). */
export const DEFAULT_TUNNEL_SPAN = 240;

/** Standard safety clearance between two regular factory building cards (leaves room for 8px handles). */
export const BUILDING_CLEARANCE_PX = 10;

/** Tighter clearance when at least one side is a compact 20x20 belt splice (junction / tunnel portal). */
export const COMPACT_NODE_CLEARANCE_PX = 4;

/** Minimum gap between two underground tunnel segments (prevents crossing, touching, and collinear overlap). */
export const TUNNEL_SEGMENT_CLEARANCE_PX = 8;

/** Spray coater length along its belt (3 grid cells); its width is exactly one 20px belt lane. */
export const SPRAY_COATER_LENGTH = 60;

/** storage_mini footprint: 3x3 grid cells, one port centred on each flow side. */
export const STORAGE_MINI_SIZE = 60;

export interface Point2D {
  x: number;
  y: number;
}

export interface Rect2D {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TunnelSegment {
  edgeId: string;
  entryId: string;
  exitId: string;
  a: Point2D;
  b: Point2D;
}

export interface PlacementValidationResult {
  ok: boolean;
  collidingNodeIds: string[];
  crossingTunnelEdgeIds: string[];
  reason?: string;
}

export function snapToCanvasGrid(value: number, gridSize = CANVAS_GRID_SIZE): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value / gridSize) * gridSize;
}

export function snapPointToCanvasGrid(
  point: Point2D,
  gridSize = CANVAS_GRID_SIZE,
): Point2D {
  return {
    x: snapToCanvasGrid(point.x, gridSize),
    y: snapToCanvasGrid(point.y, gridSize),
  };
}

/** Snaps a coordinate onto the exact 20px grid-cell belt lane centerline (10, 30, 50, 70...). */
export function snapToBeltLane(
  value: number,
  gridSize = CANVAS_GRID_SIZE,
): number {
  if (!Number.isFinite(value)) return gridSize / 2;
  const half = gridSize / 2;
  return Math.round((value - half) / gridSize) * gridSize + half;
}

export function snapPointToBeltLane(
  point: Point2D,
  gridSize = CANVAS_GRID_SIZE,
): Point2D {
  return {
    x: snapToBeltLane(point.x, gridSize),
    y: snapToBeltLane(point.y, gridSize),
  };
}

/**
 * Exact pixel offset (always 20*m + 10) for each port along a standard FactoryNode edge,
 * guaranteeing every port across all building sizes aligns onto the global belt lane grid.
 */
export function getFactoryPortLaneOffsetPx(
  portIndex: number,
  portTotal: number,
  isVerticalEdge: boolean,
  nodeWidthPx: number,
): number {
  if (isVerticalEdge) {
    if (portTotal <= 1) return 50;
    if (portTotal === 2) return portIndex === 0 ? 30 : 70;
    if (portTotal === 3) return 30 + portIndex * 40;
    return 30 + portIndex * 20;
  }
  const step = portTotal <= 3 ? 40 : 20;
  const rawFirst = nodeWidthPx / 2 - ((portTotal - 1) * step) / 2;
  const first = Math.max(30, snapToBeltLane(rawFirst));
  return first + portIndex * step;
}

export function isCompactBeltNode(buildingId?: BuildingId): boolean {
  return (
    buildingId === 'belt_junction' ||
    buildingId === 'underground_tunnel' ||
    buildingId === 'spray_coater'
  );
}

/** Nodes drawn at an exact grid footprint, so layout never depends on DOM measurement. */
function hasFixedFootprint(buildingId?: BuildingId): boolean {
  return isCompactBeltNode(buildingId) || buildingId === 'storage_mini';
}

/** Footprint of fixed-size nodes (spray coaters swap axes when rotated). */
function getFixedNodeSize(data: Pick<FactoryNodeData, 'buildingId' | 'rotation'>): {
  width: number;
  height: number;
} {
  if (data.buildingId === 'storage_mini') {
    return { width: STORAGE_MINI_SIZE, height: STORAGE_MINI_SIZE };
  }
  if (data.buildingId === 'spray_coater') {
    const rotation = normalizeNodeRotation(data.rotation);
    return rotation === 90 || rotation === 270
      ? { width: COMPACT_BELT_NODE_SIZE, height: SPRAY_COATER_LENGTH }
      : { width: SPRAY_COATER_LENGTH, height: COMPACT_BELT_NODE_SIZE };
  }
  return { width: COMPACT_BELT_NODE_SIZE, height: COMPACT_BELT_NODE_SIZE };
}

export function estimateNodeSize(data: FactoryNodeData): {
  width: number;
  height: number;
} {
  if (hasFixedFootprint(data.buildingId)) {
    return getFixedNodeSize(data);
  }

  const tier = getBuildingSizeTier(data.buildingId);
  const ports = getNodePorts(data);
  const maxSidePorts = Math.max(ports.inputs.length, ports.outputs.length);

  let width: number;
  let baseHeight: number;
  switch (tier) {
    case 'xs':
      width = 180;
      baseHeight = 86;
      break;
    case 'sm':
      width = 200;
      baseHeight = 104;
      break;
    case 'md':
      width = 220;
      baseHeight = 114;
      break;
    case 'pod':
      width = 220;
      baseHeight = 122;
      break;
    case 'lg':
      width = 240;
      baseHeight = 142;
      break;
    case 'xl':
    default:
      width = 260;
      baseHeight = 156;
      break;
  }

  const portMinHeight =
    maxSidePorts >= 6
      ? 160
      : maxSidePorts === 5
        ? 140
        : maxSidePorts >= 3
          ? 140
          : 0;

  return {
    width,
    height: Math.max(baseHeight, portMinHeight),
  };
}

export function getNodeBounds(
  node: Pick<Node<FactoryNodeData>, 'position' | 'data' | 'measured'>,
  positionOverride?: Point2D,
): Rect2D {
  const pos = positionOverride ?? node.position;
  if (hasFixedFootprint(node.data.buildingId)) {
    return {
      x: pos.x,
      y: pos.y,
      ...getFixedNodeSize(node.data),
    };
  }
  const est = estimateNodeSize(node.data);
  const width =
    node.measured?.width && node.measured.width > 0
      ? node.measured.width
      : est.width;
  const height =
    node.measured?.height && node.measured.height > 0
      ? node.measured.height
      : est.height;
  return {
    x: pos.x,
    y: pos.y,
    width,
    height,
  };
}

export function getPairClearance(
  aBuildingId?: BuildingId,
  bBuildingId?: BuildingId,
): number {
  // Spray coaters occupy only their belt's own lane, so they may sit flush beside a card like a belt does.
  if (aBuildingId === 'spray_coater' || bBuildingId === 'spray_coater') {
    return 0;
  }
  if (isCompactBeltNode(aBuildingId) || isCompactBeltNode(bBuildingId)) {
    return COMPACT_NODE_CLEARANCE_PX;
  }
  return BUILDING_CLEARANCE_PX;
}

export function rectsOverlap(a: Rect2D, b: Rect2D, clearance = 0): boolean {
  return (
    a.x < b.x + b.width + clearance &&
    a.x + a.width + clearance > b.x &&
    a.y < b.y + b.height + clearance &&
    a.y + a.height + clearance > b.y
  );
}

/** Unit direction vector for node port flow orientation (0=right, 90=down, 180=left, 270=up). */
export function getRotationUnitVector(rotation?: number): Point2D {
  switch (normalizeNodeRotation(rotation)) {
    case 90:
      return { x: 0, y: 1 };
    case 180:
      return { x: -1, y: 0 };
    case 270:
      return { x: 0, y: -1 };
    case 0:
    default:
      return { x: 1, y: 0 };
  }
}

export function isTunnelPairAligned(
  entryPos: Point2D,
  exitPos: Point2D,
  rotation?: number,
): boolean {
  const dir = getRotationUnitVector(rotation);
  const dx = exitPos.x - entryPos.x;
  const dy = exitPos.y - entryPos.y;
  if (dir.x !== 0) {
    return dy === 0 && dx * dir.x >= MIN_TUNNEL_SPAN;
  }
  return dx === 0 && dy * dir.y >= MIN_TUNNEL_SPAN;
}

/**
 * Constrains a single dragged tunnel portal so it stays strictly coaxial with its partner
 * on the 20px CAD grid and preserves minimum tunnel span along its flow direction.
 */
export function constrainSingleTunnelPortalDrag(params: {
  rawPos: Point2D;
  role: 'entry' | 'exit';
  partnerPos: Point2D;
  rotation?: number;
}): Point2D {
  const dir = getRotationUnitVector(params.rotation);
  const snapped = snapPointToCanvasGrid(params.rawPos);
  const partner = snapPointToCanvasGrid(params.partnerPos);

  if (dir.x !== 0) {
    // Horizontal tunnel: lock Y to partner.y, constrain X relative to partner.x
    const y = partner.y;
    if (params.role === 'exit') {
      const signed = (snapped.x - partner.x) * dir.x;
      const clamped = Math.max(MIN_TUNNEL_SPAN, signed);
      return { x: partner.x + clamped * dir.x, y };
    }
    const signed = (partner.x - snapped.x) * dir.x;
    const clamped = Math.max(MIN_TUNNEL_SPAN, signed);
    return { x: partner.x - clamped * dir.x, y };
  }

  // Vertical tunnel: lock X to partner.x, constrain Y relative to partner.y
  const x = partner.x;
  if (params.role === 'exit') {
    const signed = (snapped.y - partner.y) * dir.y;
    const clamped = Math.max(MIN_TUNNEL_SPAN, signed);
    return { x, y: partner.y + clamped * dir.y };
  }
  const signed = (partner.y - snapped.y) * dir.y;
  const clamped = Math.max(MIN_TUNNEL_SPAN, signed);
  return { x, y: partner.y - clamped * dir.y };
}

function pointToSegmentDistSq(p: Point2D, a: Point2D, b: Point2D): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const lenSq = abx * abx + aby * aby;
  if (lenSq <= 1e-9) {
    const dx = p.x - a.x;
    const dy = p.y - a.y;
    return dx * dx + dy * dy;
  }
  const t = Math.max(
    0,
    Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / lenSq),
  );
  const cx = a.x + abx * t;
  const cy = a.y + aby * t;
  const dx = p.x - cx;
  const dy = p.y - cy;
  return dx * dx + dy * dy;
}

function orientation(a: Point2D, b: Point2D, c: Point2D): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function onSegment(a: Point2D, b: Point2D, p: Point2D): boolean {
  return (
    p.x >= Math.min(a.x, b.x) - 1e-6 &&
    p.x <= Math.max(a.x, b.x) + 1e-6 &&
    p.y >= Math.min(a.y, b.y) - 1e-6 &&
    p.y <= Math.max(a.y, b.y) + 1e-6
  );
}

/**
 * Exact 2D segment-segment intersection / proximity test.
 * Returns true if segments cross, touch at endpoints, overlap collinearly,
 * or come strictly closer than `clearance` pixels (prevents grazing underground tubes).
 */
export function segmentsCrossOrOverlap(
  a1: Point2D,
  a2: Point2D,
  b1: Point2D,
  b2: Point2D,
  clearance = TUNNEL_SEGMENT_CLEARANCE_PX,
): boolean {
  // Fast bounding-box rejection
  if (
    Math.max(a1.x, a2.x) + clearance < Math.min(b1.x, b2.x) ||
    Math.max(b1.x, b2.x) + clearance < Math.min(a1.x, a2.x) ||
    Math.max(a1.y, a2.y) + clearance < Math.min(b1.y, b2.y) ||
    Math.max(b1.y, b2.y) + clearance < Math.min(a1.y, a2.y)
  ) {
    return false;
  }

  const o1 = orientation(a1, a2, b1);
  const o2 = orientation(a1, a2, b2);
  const o3 = orientation(b1, b2, a1);
  const o4 = orientation(b1, b2, a2);

  // Proper crossing
  if (
    ((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) &&
    ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))
  ) {
    return true;
  }

  // Collinear / endpoint touching
  if (Math.abs(o1) < 1e-6 && onSegment(a1, a2, b1)) return true;
  if (Math.abs(o2) < 1e-6 && onSegment(a1, a2, b2)) return true;
  if (Math.abs(o3) < 1e-6 && onSegment(b1, b2, a1)) return true;
  if (Math.abs(o4) < 1e-6 && onSegment(b1, b2, a2)) return true;

  if (clearance <= 0) return false;

  const minDistSq = Math.min(
    pointToSegmentDistSq(a1, b1, b2),
    pointToSegmentDistSq(a2, b1, b2),
    pointToSegmentDistSq(b1, a1, a2),
    pointToSegmentDistSq(b2, a1, a2),
  );
  return minDistSq < clearance * clearance;
}

export function getPortalCenter(pos: Point2D): Point2D {
  return {
    x: pos.x + COMPACT_BELT_NODE_SIZE / 2,
    y: pos.y + COMPACT_BELT_NODE_SIZE / 2,
  };
}

const SPATIAL_CELL_SIZE = 256;
const SPATIAL_COORD_OFFSET = 524288;
const SPATIAL_ROW_STRIDE = 1048576;

export function packSpatialCellKey(cx: number, cy: number): number {
  return (cx + SPATIAL_COORD_OFFSET) * SPATIAL_ROW_STRIDE + (cy + SPATIAL_COORD_OFFSET);
}

export function toSpatialCellCoord(val: number): number {
  return Math.floor(val / SPATIAL_CELL_SIZE);
}

export interface IndexedNodeEntry {
  index: number;
  node: Node<FactoryNodeData>;
  bounds: Rect2D;
  isCompact: boolean;
}

export class NodeSpatialIndex {
  readonly nodeById = new Map<string, Node<FactoryNodeData>>();
  readonly entryById = new Map<string, IndexedNodeEntry>();
  readonly entries: IndexedNodeEntry[] = [];
  readonly trafficMonitors: IndexedNodeEntry[] = [];
  readonly matrixLabs: IndexedNodeEntry[] = [];
  private readonly grid = new Map<number, IndexedNodeEntry[]>();
  private seenStamp: Int32Array;
  private stamp = 0;
  private minX = Infinity;
  private minY = Infinity;
  private maxX = -Infinity;
  private maxY = -Infinity;
  private firstNode: Node<FactoryNodeData> | undefined;
  private lastNode: Node<FactoryNodeData> | undefined;

  constructor(nodes: readonly Node<FactoryNodeData>[]) {
    this.seenStamp = new Int32Array(Math.max(64, nodes.length * 2));
    this.firstNode = nodes[0];
    for (let i = 0; i < nodes.length; i++) {
      this.insertNode(nodes[i], i);
    }
    this.lastNode = nodes[nodes.length - 1];
  }

  get builtLength(): number {
    return this.entries.length;
  }

  matchesOrSync(nodes: readonly Node<FactoryNodeData>[]): boolean {
    const len = nodes.length;
    if (len === 0) return this.entries.length === 0;
    if (this.firstNode !== nodes[0]) return false;
    if (len === this.entries.length) {
      return (
        this.lastNode === nodes[len - 1] &&
        this.lastNode?.position.x === this.entries[len - 1].bounds.x &&
        this.lastNode?.position.y === this.entries[len - 1].bounds.y
      );
    }
    if (len > this.entries.length) {
      const prevIdx = this.entries.length - 1;
      if (prevIdx >= 0 && nodes[prevIdx] !== this.lastNode) {
        return false;
      }
      if (len > this.seenStamp.length) {
        const grown = new Int32Array(Math.max(len * 2, this.seenStamp.length * 2));
        grown.set(this.seenStamp);
        this.seenStamp = grown;
      }
      for (let i = this.entries.length; i < len; i++) {
        this.insertNode(nodes[i], i);
      }
      this.lastNode = nodes[len - 1];
      return true;
    }
    return false;
  }

  private insertNode(node: Node<FactoryNodeData>, index: number): void {
    const bounds = getNodeBounds(node);
    const compact = isCompactBeltNode(node.data.buildingId);
    const entry: IndexedNodeEntry = {
      index,
      node,
      bounds,
      isCompact: compact,
    };
    this.entries.push(entry);
    this.nodeById.set(node.id, node);
    this.entryById.set(node.id, entry);
    if (node.data.buildingId === 'traffic_monitor') {
      this.trafficMonitors.push(entry);
    } else if (
      node.data.buildingId === 'matrix_lab' ||
      node.data.buildingId === 'matrix_lab_mk2'
    ) {
      this.matrixLabs.push(entry);
    }

    if (bounds.x < this.minX) this.minX = bounds.x;
    if (bounds.y < this.minY) this.minY = bounds.y;
    if (bounds.x + bounds.width > this.maxX) this.maxX = bounds.x + bounds.width;
    if (bounds.y + bounds.height > this.maxY) this.maxY = bounds.y + bounds.height;

    const minCx = toSpatialCellCoord(bounds.x);
    const maxCx = toSpatialCellCoord(bounds.x + bounds.width);
    const minCy = toSpatialCellCoord(bounds.y);
    const maxCy = toSpatialCellCoord(bounds.y + bounds.height);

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

  getBoardBounds(): Rect2D | null {
    if (this.entries.length === 0) return null;
    let bMinX = Infinity;
    let bMinY = Infinity;
    let bMaxX = -Infinity;
    let bMaxY = -Infinity;
    for (let i = 0; i < this.entries.length; i++) {
      const b = this.entries[i].bounds;
      if (b.x < bMinX) bMinX = b.x;
      if (b.y < bMinY) bMinY = b.y;
      if (b.x + b.width > bMaxX) bMaxX = b.x + b.width;
      if (b.y + b.height > bMaxY) bMaxY = b.y + b.height;
    }
    if (!Number.isFinite(bMinX)) return null;
    this.minX = bMinX;
    this.minY = bMinY;
    this.maxX = bMaxX;
    this.maxY = bMaxY;
    return {
      x: bMinX,
      y: bMinY,
      width: Math.max(1, bMaxX - bMinX),
      height: Math.max(1, bMaxY - bMinY),
    };
  }

  tryUpdateMovedNodes(
    prevNodes: readonly Node<FactoryNodeData>[],
    nextNodes: readonly Node<FactoryNodeData>[],
  ): boolean {
    const len = nextNodes.length;
    if (len !== prevNodes.length || len !== this.entries.length) return false;
    const maxDelta = Math.min(256, Math.max(32, len >> 2));
    const changedIndices: number[] = [];
    for (let i = 0; i < len; i++) {
      const prev = prevNodes[i];
      const next = nextNodes[i];
      if (prev === next) continue;
      if (
        prev.id !== next.id ||
        prev.data.buildingId !== next.data.buildingId
      ) {
        return false;
      }
      changedIndices.push(i);
      if (changedIndices.length > maxDelta) {
        return false;
      }
    }

    for (let k = 0; k < changedIndices.length; k++) {
      const idx = changedIndices[k];
      const entry = this.entries[idx];
      const nextNode = nextNodes[idx];
      const oldB = entry.bounds;
      const oldMinCx = toSpatialCellCoord(oldB.x);
      const oldMaxCx = toSpatialCellCoord(oldB.x + oldB.width);
      const oldMinCy = toSpatialCellCoord(oldB.y);
      const oldMaxCy = toSpatialCellCoord(oldB.y + oldB.height);
      for (let cx = oldMinCx; cx <= oldMaxCx; cx++) {
        for (let cy = oldMinCy; cy <= oldMaxCy; cy++) {
          const bucket = this.grid.get(packSpatialCellKey(cx, cy));
          if (!bucket) continue;
          const pos = bucket.indexOf(entry);
          if (pos !== -1) bucket.splice(pos, 1);
        }
      }

      const newB = getNodeBounds(nextNode);
      entry.node = nextNode;
      entry.bounds = newB;
      this.nodeById.set(nextNode.id, nextNode);

      if (newB.x < this.minX) this.minX = newB.x;
      if (newB.y < this.minY) this.minY = newB.y;
      if (newB.x + newB.width > this.maxX) this.maxX = newB.x + newB.width;
      if (newB.y + newB.height > this.maxY) this.maxY = newB.y + newB.height;

      const newMinCx = toSpatialCellCoord(newB.x);
      const newMaxCx = toSpatialCellCoord(newB.x + newB.width);
      const newMinCy = toSpatialCellCoord(newB.y);
      const newMaxCy = toSpatialCellCoord(newB.y + newB.height);
      for (let cx = newMinCx; cx <= newMaxCx; cx++) {
        for (let cy = newMinCy; cy <= newMaxCy; cy++) {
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

    this.firstNode = nextNodes[0];
    this.lastNode = nextNodes[len - 1];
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

  /**
   * Zero-allocation callback iterator over all nodes whose bounds overlap cells in [minX..maxX, minY..maxY].
   * Return `true` from `visitor` to stop early.
   */
  forEachInRect(
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    visitor: (entry: IndexedNodeEntry) => boolean | void,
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
        const b = entry.bounds;
        if (b.x + b.width >= minX && b.x <= maxX && b.y + b.height >= minY && b.y <= maxY) {
          if (visitor(entry) === true) return;
        }
      }
      return;
    }

    const singleCell = minCx === maxCx && minCy === maxCy;
    if (singleCell) {
      const bucket = this.grid.get(packSpatialCellKey(minCx, minCy));
      if (!bucket) return;
      for (let i = 0; i < bucket.length; i++) {
        const entry = bucket[i];
        const b = entry.bounds;
        if (b.x + b.width >= minX && b.x <= maxX && b.y + b.height >= minY && b.y <= maxY) {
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
          const b = entry.bounds;
          if (b.x + b.width >= minX && b.x <= maxX && b.y + b.height >= minY && b.y <= maxY) {
            if (visitor(entry) === true) return;
          }
        }
      }
    }
  }

  queryRect(minX: number, minY: number, maxX: number, maxY: number): IndexedNodeEntry[] {
    const out: IndexedNodeEntry[] = [];
    this.forEachInRect(minX, minY, maxX, maxY, (entry) => {
      out.push(entry);
    });
    return out;
  }

  hitTestPoint(x: number, y: number, pad = 0): IndexedNodeEntry | null {
    let hit: IndexedNodeEntry | null = null;
    this.forEachInRect(x - pad, y - pad, x + pad, y + pad, (entry) => {
      const b = entry.bounds;
      if (
        x >= b.x - pad &&
        x <= b.x + b.width + pad &&
        y >= b.y - pad &&
        y <= b.y + b.height + pad
      ) {
        // Prefer selected or higher-index (topmost) node; prefer compact splice when directly inside it
        if (
          !hit ||
          (entry.node.selected && !hit.node.selected) ||
          (entry.isCompact && !hit.isCompact) ||
          entry.index > hit.index
        ) {
          hit = entry;
        }
      }
    });
    return hit;
  }
}

const nodeSpatialIndexCache = new WeakMap<
  readonly Node<FactoryNodeData>[],
  NodeSpatialIndex
>();

let lastNodeSpatialEntry: {
  nodes: readonly Node<FactoryNodeData>[];
  index: NodeSpatialIndex;
} | null = null;

export function getNodeSpatialIndex(
  nodes: readonly Node<FactoryNodeData>[],
): NodeSpatialIndex {
  const cached = nodeSpatialIndexCache.get(nodes);
  if (cached && cached.matchesOrSync(nodes)) {
    lastNodeSpatialEntry = { nodes, index: cached };
    return cached;
  }
  if (
    lastNodeSpatialEntry &&
    nodes.length >= 64 &&
    lastNodeSpatialEntry.nodes.length === nodes.length &&
    lastNodeSpatialEntry.index.tryUpdateMovedNodes(
      lastNodeSpatialEntry.nodes,
      nodes,
    )
  ) {
    nodeSpatialIndexCache.delete(lastNodeSpatialEntry.nodes);
    nodeSpatialIndexCache.set(nodes, lastNodeSpatialEntry.index);
    lastNodeSpatialEntry = { nodes, index: lastNodeSpatialEntry.index };
    return lastNodeSpatialEntry.index;
  }
  const built = new NodeSpatialIndex(nodes);
  nodeSpatialIndexCache.set(nodes, built);
  lastNodeSpatialEntry = { nodes, index: built };
  return built;
}

const undergroundEdgesOnlyCache = new WeakMap<
  readonly Edge<EngineeringEdgeData>[],
  { edgesLen: number; ugEdges: Edge<EngineeringEdgeData>[] }
>();

function getUndergroundEdgesOnly(
  edges: readonly Edge<EngineeringEdgeData>[],
): Edge<EngineeringEdgeData>[] {
  const cached = undergroundEdgesOnlyCache.get(edges);
  if (cached && cached.edgesLen === edges.length) {
    return cached.ugEdges;
  }
  const ugEdges: Edge<EngineeringEdgeData>[] = [];
  for (let i = 0; i < edges.length; i++) {
    const edge = edges[i];
    if (
      edge.data?.isUnderground === true ||
      (edge.sourceHandle === 'ug-out' && edge.targetHandle === 'ug-in')
    ) {
      ugEdges.push(edge);
    }
  }
  undergroundEdgesOnlyCache.set(edges, { edgesLen: edges.length, ugEdges });
  return ugEdges;
}

const tunnelSegmentsCache = new WeakMap<
  readonly Edge<EngineeringEdgeData>[],
  {
    nodesRef: readonly Node<FactoryNodeData>[];
    nodesLen: number;
    edgesLen: number;
    segments: TunnelSegment[];
  }
>();

/**
 * Extracts all underground tunnel segments from a board's nodes and edges.
 */
export function extractTunnelSegments(
  nodes: readonly Node<FactoryNodeData>[],
  edges: readonly Edge<EngineeringEdgeData>[],
  positionOverrides?: ReadonlyMap<string, Point2D>,
): TunnelSegment[] {
  if (!positionOverrides || positionOverrides.size === 0) {
    const cached = tunnelSegmentsCache.get(edges);
    if (
      cached &&
      cached.nodesRef === nodes &&
      cached.nodesLen === nodes.length &&
      cached.edgesLen === edges.length
    ) {
      return cached.segments;
    }
  }

  const ugEdges = getUndergroundEdgesOnly(edges);
  if (ugEdges.length === 0) {
    const empty: TunnelSegment[] = [];
    if (!positionOverrides || positionOverrides.size === 0) {
      tunnelSegmentsCache.set(edges, {
        nodesRef: nodes,
        nodesLen: nodes.length,
        edgesLen: edges.length,
        segments: empty,
      });
    }
    return empty;
  }

  const nodeById = getNodeSpatialIndex(nodes).nodeById;
  const seenPairs = new Set<string>();
  const segments: TunnelSegment[] = [];

  for (let i = 0; i < ugEdges.length; i++) {
    const edge = ugEdges[i];
    const src = nodeById.get(edge.source);
    const tgt = nodeById.get(edge.target);
    if (!src || !tgt) continue;

    const pairKey = `${src.id}->${tgt.id}`;
    if (seenPairs.has(pairKey)) continue;
    seenPairs.add(pairKey);

    const aPos = positionOverrides?.get(src.id) ?? src.position;
    const bPos = positionOverrides?.get(tgt.id) ?? tgt.position;
    segments.push({
      edgeId: edge.id,
      entryId: src.id,
      exitId: tgt.id,
      a: getPortalCenter(aPos),
      b: getPortalCenter(bPos),
    });
  }

  if (!positionOverrides || positionOverrides.size === 0) {
    tunnelSegmentsCache.set(edges, {
      nodesRef: nodes,
      nodesLen: nodes.length,
      edgesLen: edges.length,
      segments,
    });
  }

  return segments;
}

/**
 * Validates whether placing or moving a subset of nodes causes:
 * 1. Any node-node bounding-box overlap (with clearance) against existing stationary nodes, OR
 * 2. Any underground tunnel crossing/overlapping another underground tunnel segment.
 *
 * Existing overlaps solely between two stationary nodes are ignored so legacy saves can be untangled.
 */
export function validateNodesPlacement(params: {
  allNodes: readonly Node<FactoryNodeData>[];
  allEdges: readonly Edge<EngineeringEdgeData>[];
  activeNodeIds: ReadonlySet<string>;
  positionOverrides?: ReadonlyMap<string, Point2D>;
  extraTunnelSegments?: readonly TunnelSegment[];
}): PlacementValidationResult {
  const { allNodes, allEdges, activeNodeIds, positionOverrides, extraTunnelSegments } = params;

  const collidingSet = new Set<string>();
  const crossingEdgeSet = new Set<string>();
  let hasNodeOverlap = false;

  const hasOverrides = Boolean(positionOverrides && positionOverrides.size > 0);
  const spatial = !hasOverrides ? getNodeSpatialIndex(allNodes) : null;

  const activeNodes: Node<FactoryNodeData>[] = [];
  if (spatial && activeNodeIds.size * 4 < allNodes.length) {
    for (const id of activeNodeIds) {
      const n = spatial.nodeById.get(id);
      if (n) activeNodes.push(n);
    }
  } else {
    for (let i = 0; i < allNodes.length; i++) {
      const n = allNodes[i];
      if (activeNodeIds.has(n.id)) activeNodes.push(n);
    }
  }

  // 1. Active vs stationary nodes (spatial-indexed O(K)) + active vs active
  if (spatial) {
    const activeBoxes = activeNodes.map((a) => spatial.entryById.get(a.id)?.bounds ?? getNodeBounds(a));
    for (let i = 0; i < activeNodes.length; i++) {
      const a = activeNodes[i];
      const boxA = activeBoxes[i];
      const maxPad = BUILDING_CLEARANCE_PX;
      spatial.forEachInRect(
        boxA.x - maxPad,
        boxA.y - maxPad,
        boxA.x + boxA.width + maxPad,
        boxA.y + boxA.height + maxPad,
        (entryB) => {
          const b = entryB.node;
          if (activeNodeIds.has(b.id)) return;
          const clearance = getPairClearance(a.data.buildingId, b.data.buildingId);
          if (rectsOverlap(boxA, entryB.bounds, clearance)) {
            collidingSet.add(a.id);
            collidingSet.add(b.id);
            hasNodeOverlap = true;
          }
        },
      );
    }

    if (activeNodes.length <= 64) {
      for (let i = 0; i < activeNodes.length; i++) {
        const a = activeNodes[i];
        const boxA = activeBoxes[i];
        for (let j = i + 1; j < activeNodes.length; j++) {
          const b = activeNodes[j];
          const boxB = activeBoxes[j];
          const clearance = getPairClearance(a.data.buildingId, b.data.buildingId);
          if (rectsOverlap(boxA, boxB, clearance)) {
            collidingSet.add(a.id);
            collidingSet.add(b.id);
            hasNodeOverlap = true;
          }
        }
      }
    } else {
      const activeSpatial = new NodeSpatialIndex(activeNodes);
      for (let i = 0; i < activeNodes.length; i++) {
        const a = activeNodes[i];
        const boxA = activeBoxes[i];
        activeSpatial.forEachInRect(
          boxA.x - BUILDING_CLEARANCE_PX,
          boxA.y - BUILDING_CLEARANCE_PX,
          boxA.x + boxA.width + BUILDING_CLEARANCE_PX,
          boxA.y + boxA.height + BUILDING_CLEARANCE_PX,
          (entryB) => {
            if (entryB.index <= i) return;
            const b = entryB.node;
            const clearance = getPairClearance(a.data.buildingId, b.data.buildingId);
            if (rectsOverlap(boxA, entryB.bounds, clearance)) {
              collidingSet.add(a.id);
              collidingSet.add(b.id);
              hasNodeOverlap = true;
            }
          },
        );
      }
    }
  } else {
    const otherNodes: Node<FactoryNodeData>[] = [];
    for (let i = 0; i < allNodes.length; i++) {
      if (!activeNodeIds.has(allNodes[i].id)) otherNodes.push(allNodes[i]);
    }
    for (let i = 0; i < activeNodes.length; i++) {
      const a = activeNodes[i];
      const boxA = getNodeBounds(a, positionOverrides?.get(a.id));
      for (let k = 0; k < otherNodes.length; k++) {
        const b = otherNodes[k];
        const boxB = getNodeBounds(b, positionOverrides?.get(b.id));
        const clearance = getPairClearance(a.data.buildingId, b.data.buildingId);
        if (rectsOverlap(boxA, boxB, clearance)) {
          collidingSet.add(a.id);
          collidingSet.add(b.id);
          hasNodeOverlap = true;
        }
      }
      for (let j = i + 1; j < activeNodes.length; j++) {
        const b = activeNodes[j];
        const boxB = getNodeBounds(b, positionOverrides?.get(b.id));
        const clearance = getPairClearance(a.data.buildingId, b.data.buildingId);
        if (rectsOverlap(boxA, boxB, clearance)) {
          collidingSet.add(a.id);
          collidingSet.add(b.id);
          hasNodeOverlap = true;
        }
      }
    }
  }

  // 2. Underground tunnel crossing check (only active tunnel segments vs other tunnel segments)
  const baseSegments = extractTunnelSegments(allNodes, allEdges, positionOverrides);
  const segments =
    extraTunnelSegments && extraTunnelSegments.length > 0
      ? [...baseSegments, ...extraTunnelSegments]
      : baseSegments;

  if (segments.length > 1) {
    const activeSegIndices: number[] = [];
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if (
        activeNodeIds.has(seg.entryId) ||
        activeNodeIds.has(seg.exitId) ||
        (extraTunnelSegments && i >= baseSegments.length)
      ) {
        activeSegIndices.push(i);
      }
    }

    for (let ai = 0; ai < activeSegIndices.length; ai++) {
      const idxA = activeSegIndices[ai];
      const segA = segments[idxA];
      for (let j = 0; j < segments.length; j++) {
        if (j === idxA) continue;
        const segB = segments[j];
        const bActive =
          activeNodeIds.has(segB.entryId) || activeNodeIds.has(segB.exitId);
        if (bActive && j < idxA) continue;

        if (segmentsCrossOrOverlap(segA.a, segA.b, segB.a, segB.b)) {
          crossingEdgeSet.add(segA.edgeId);
          crossingEdgeSet.add(segB.edgeId);
          collidingSet.add(segA.entryId);
          collidingSet.add(segA.exitId);
          if (bActive) {
            collidingSet.add(segB.entryId);
            collidingSet.add(segB.exitId);
          }
        }
      }
    }
  }

  if (collidingSet.size > 0 || crossingEdgeSet.size > 0) {
    const hasCrossing = crossingEdgeSet.size > 0;
    const reason =
      hasCrossing && hasNodeOverlap
        ? '位置与其他建筑重叠，且地下隧道发生交叉'
        : hasCrossing
          ? '地下隧道禁止与其他地下隧道交叉或重叠'
          : '目标位置已被其他建筑或设施占用，禁止叠放';

    return {
      ok: false,
      collidingNodeIds: Array.from(collidingSet),
      crossingTunnelEdgeIds: Array.from(crossingEdgeSet),
      reason,
    };
  }

  return {
    ok: true,
    collidingNodeIds: [],
    crossingTunnelEdgeIds: [],
  };
}

/**
 * Validates placing a brand-new single node at `position`.
 */
export function canPlaceSingleNodeAt(
  existingNodes: readonly Node<FactoryNodeData>[],
  data: FactoryNodeData,
  position: Point2D,
): { ok: boolean; snapped: Point2D; reason?: string } {
  const snapped = snapPointToCanvasGrid(position);
  const candidateBox = getNodeBounds(
    { position: snapped, data, measured: undefined },
    snapped,
  );

  const spatial = getNodeSpatialIndex(existingNodes);
  let hitLabel: string | undefined;
  spatial.forEachInRect(
    candidateBox.x - BUILDING_CLEARANCE_PX,
    candidateBox.y - BUILDING_CLEARANCE_PX,
    candidateBox.x + candidateBox.width + BUILDING_CLEARANCE_PX,
    candidateBox.y + candidateBox.height + BUILDING_CLEARANCE_PX,
    (entry) => {
      const clearance = getPairClearance(data.buildingId, entry.node.data.buildingId);
      if (rectsOverlap(candidateBox, entry.bounds, clearance)) {
        hitLabel = entry.node.data.label;
        return true;
      }
    },
  );

  if (hitLabel !== undefined) {
    return {
      ok: false,
      snapped,
      reason: `目标位置与 [${hitLabel}] 重叠，禁止叠放`,
    };
  }

  return { ok: true, snapped };
}

/**
 * Validates placing a brand-new coaxial underground tunnel pair (entry + exit) at `entryPos` / `exitPos`.
 */
export function canPlaceTunnelPairAt(params: {
  existingNodes: readonly Node<FactoryNodeData>[];
  existingEdges: readonly Edge<EngineeringEdgeData>[];
  entryPos: Point2D;
  exitPos: Point2D;
  rotation?: NodeRotation;
  ignoreNodeIds?: ReadonlySet<string>;
  ignoreEdgeIds?: ReadonlySet<string>;
}): {
  ok: boolean;
  entryPos: Point2D;
  exitPos: Point2D;
  reason?: string;
} {
  const entryPos = snapPointToCanvasGrid(params.entryPos);
  const exitPos = snapPointToCanvasGrid(params.exitPos);
  const rotation = normalizeNodeRotation(params.rotation);

  if (!isTunnelPairAligned(entryPos, exitPos, rotation)) {
    return {
      ok: false,
      entryPos,
      exitPos,
      reason: '隧道入地口与出地口必须沿水平或垂直方向对齐，且间距不少于 2 格',
    };
  }

  const entryBox: Rect2D = {
    x: entryPos.x,
    y: entryPos.y,
    width: COMPACT_BELT_NODE_SIZE,
    height: COMPACT_BELT_NODE_SIZE,
  };
  const exitBox: Rect2D = {
    x: exitPos.x,
    y: exitPos.y,
    width: COMPACT_BELT_NODE_SIZE,
    height: COMPACT_BELT_NODE_SIZE,
  };

  const spatial = getNodeSpatialIndex(params.existingNodes);
  let overlapLabel: string | undefined;
  const checkPortalOverlap = (box: Rect2D) => {
    spatial.forEachInRect(
      box.x - COMPACT_NODE_CLEARANCE_PX,
      box.y - COMPACT_NODE_CLEARANCE_PX,
      box.x + box.width + COMPACT_NODE_CLEARANCE_PX,
      box.y + box.height + COMPACT_NODE_CLEARANCE_PX,
      (entry) => {
        if (params.ignoreNodeIds?.has(entry.node.id)) return;
        const clearance = getPairClearance(
          'underground_tunnel',
          entry.node.data.buildingId,
        );
        if (rectsOverlap(box, entry.bounds, clearance)) {
          overlapLabel = entry.node.data.label;
          return true;
        }
      },
    );
  };
  checkPortalOverlap(entryBox);
  if (overlapLabel === undefined) {
    checkPortalOverlap(exitBox);
  }
  if (overlapLabel !== undefined) {
    return {
      ok: false,
      entryPos,
      exitPos,
      reason: `隧道口位置与 [${overlapLabel}] 重叠，禁止叠放`,
    };
  }

  const newA = getPortalCenter(entryPos);
  const newB = getPortalCenter(exitPos);
  const existingSegments = extractTunnelSegments(
    params.existingNodes,
    params.existingEdges,
  );
  for (const seg of existingSegments) {
    if (params.ignoreEdgeIds?.has(seg.edgeId)) continue;
    if (segmentsCrossOrOverlap(newA, newB, seg.a, seg.b)) {
      return {
        ok: false,
        entryPos,
        exitPos,
        reason: '地下隧道禁止与其他地下隧道交叉或重叠',
      };
    }
  }

  return { ok: true, entryPos, exitPos };
}

/**
 * Finds the nearest 20px-grid-aligned non-overlapping position for a single node
 * (used for click-add without explicit cursor coordinates and Ctrl+D duplication).
 */
export function findNearestFreeNodePosition(params: {
  existingNodes: readonly Node<FactoryNodeData>[];
  data: FactoryNodeData;
  preferredPos: Point2D;
  maxRings?: number;
}): Point2D | null {
  const origin = snapPointToCanvasGrid(params.preferredPos);
  const check = (pos: Point2D) =>
    canPlaceSingleNodeAt(params.existingNodes, params.data, pos).ok;

  if (check(origin)) return origin;

  const est = estimateNodeSize(params.data);
  const clearance = getPairClearance(params.data.buildingId, 'arc_smelter');
  const stepX = Math.max(
    CANVAS_GRID_SIZE,
    snapToCanvasGrid(est.width + clearance + CANVAS_GRID_SIZE),
  );
  const stepY = Math.max(
    CANVAS_GRID_SIZE,
    snapToCanvasGrid(est.height + clearance + CANVAS_GRID_SIZE),
  );

  // First try neat adjacent slots (right, below, left, above) for clean factory rows
  const immediateOffsets: Point2D[] = [
    { x: stepX, y: 0 },
    { x: 0, y: stepY },
    { x: -stepX, y: 0 },
    { x: 0, y: -stepY },
    { x: stepX, y: stepY },
    { x: -stepX, y: stepY },
  ];
  for (const off of immediateOffsets) {
    const cand = { x: origin.x + off.x, y: origin.y + off.y };
    if (check(cand)) return cand;
  }

  // Expanding grid rings around origin
  const maxRings = params.maxRings ?? 24;
  for (let ring = 1; ring <= maxRings; ring++) {
    const rPx = ring * CANVAS_GRID_SIZE * 2;
    for (let dx = -rPx; dx <= rPx; dx += CANVAS_GRID_SIZE * 2) {
      for (const dy of [-rPx, rPx]) {
        const cand = { x: origin.x + dx, y: origin.y + dy };
        if (check(cand)) return cand;
      }
    }
    for (let dy = -rPx + CANVAS_GRID_SIZE * 2; dy <= rPx - CANVAS_GRID_SIZE * 2; dy += CANVAS_GRID_SIZE * 2) {
      for (const dx of [-rPx, rPx]) {
        const cand = { x: origin.x + dx, y: origin.y + dy };
        if (check(cand)) return cand;
      }
    }
  }

  return null;
}

/**
 * Finds the nearest 20px-grid-aligned offset for pasting a rigid group of nodes & edges
 * without overlapping existing nodes or crossing existing underground tunnels.
 */
export function findNearestFreeGroupOffset(params: {
  existingNodes: readonly Node<FactoryNodeData>[];
  existingEdges: readonly Edge<EngineeringEdgeData>[];
  groupNodes: readonly Node<FactoryNodeData>[];
  groupEdges: readonly Edge<EngineeringEdgeData>[];
  preferredOffset: Point2D;
}): Point2D | null {
  if (params.groupNodes.length === 0) return { x: 0, y: 0 };

  const groupBoxes = params.groupNodes.map((n) => getNodeBounds(n));
  const minX = Math.min(...groupBoxes.map((b) => b.x));
  const minY = Math.min(...groupBoxes.map((b) => b.y));
  const maxX = Math.max(...groupBoxes.map((b) => b.x + b.width));
  const maxY = Math.max(...groupBoxes.map((b) => b.y + b.height));
  const groupW = maxX - minX;
  const groupH = maxY - minY;

  const existingTunnelSegs = extractTunnelSegments(
    params.existingNodes,
    params.existingEdges,
  );
  const groupTunnelSegs = extractTunnelSegments(
    params.groupNodes,
    params.groupEdges,
  );

  const existingSpatial = getNodeSpatialIndex(params.existingNodes);

  const isOffsetValid = (offset: Point2D): boolean => {
    const snappedOff = snapPointToCanvasGrid(offset);
    // Check node boxes against existing nodes via O(1) spatial hash grid
    for (let i = 0; i < params.groupNodes.length; i++) {
      const gn = params.groupNodes[i];
      const baseBox = groupBoxes[i];
      const shiftedPos = snapPointToCanvasGrid({
        x: gn.position.x + snappedOff.x,
        y: gn.position.y + snappedOff.y,
      });
      const shiftedBox: Rect2D = {
        x: shiftedPos.x,
        y: shiftedPos.y,
        width: baseBox.width,
        height: baseBox.height,
      };
      let hit = false;
      existingSpatial.forEachInRect(
        shiftedBox.x - BUILDING_CLEARANCE_PX,
        shiftedBox.y - BUILDING_CLEARANCE_PX,
        shiftedBox.x + shiftedBox.width + BUILDING_CLEARANCE_PX,
        shiftedBox.y + shiftedBox.height + BUILDING_CLEARANCE_PX,
        (entry) => {
          const clearance = getPairClearance(
            gn.data.buildingId,
            entry.node.data.buildingId,
          );
          if (rectsOverlap(shiftedBox, entry.bounds, clearance)) {
            hit = true;
            return true;
          }
        },
      );
      if (hit) return false;
    }

    // Check group tunnels against existing tunnels
    if (groupTunnelSegs.length > 0 && existingTunnelSegs.length > 0) {
      for (const gSeg of groupTunnelSegs) {
        const shiftedA = {
          x: gSeg.a.x + snappedOff.x,
          y: gSeg.a.y + snappedOff.y,
        };
        const shiftedB = {
          x: gSeg.b.x + snappedOff.x,
          y: gSeg.b.y + snappedOff.y,
        };
        for (const eSeg of existingTunnelSegs) {
          if (segmentsCrossOrOverlap(shiftedA, shiftedB, eSeg.a, eSeg.b)) {
            return false;
          }
        }
      }
    }
    return true;
  };

  const baseOff = snapPointToCanvasGrid(params.preferredOffset);
  if (isOffsetValid(baseOff)) return baseOff;

  const stepX = Math.max(CANVAS_GRID_SIZE * 2, snapToCanvasGrid(groupW + 40));
  const stepY = Math.max(CANVAS_GRID_SIZE * 2, snapToCanvasGrid(groupH + 40));

  const candidates: Point2D[] = [
    { x: stepX, y: 0 },
    { x: 0, y: stepY },
    { x: stepX, y: stepY },
    { x: -stepX, y: 0 },
    { x: 0, y: -stepY },
    { x: stepX * 2, y: 0 },
    { x: 0, y: stepY * 2 },
  ];

  for (const c of candidates) {
    if (isOffsetValid(c)) return c;
  }

  for (let ring = 1; ring <= 12; ring++) {
    for (let gx = -ring; gx <= ring; gx++) {
      for (let gy = -ring; gy <= ring; gy++) {
        if (Math.abs(gx) !== ring && Math.abs(gy) !== ring) continue;
        const cand = { x: gx * stepX, y: gy * stepY };
        if (isOffsetValid(cand)) return cand;
      }
    }
  }

  return null;
}

/**
 * Computes clean coaxial, 20px-grid-aligned entry & exit portal coordinates when converting
 * an existing surface belt edge between `srcNode` and `tgtNode` into an underground tunnel.
 */
export function computeConvertedTunnelPlacement(params: {
  srcNode: Node<FactoryNodeData>;
  tgtNode: Node<FactoryNodeData>;
  existingNodes: readonly Node<FactoryNodeData>[];
  existingEdges: readonly Edge<EngineeringEdgeData>[];
}): {
  ok: true;
  entryPos: Point2D;
  exitPos: Point2D;
  rotation: NodeRotation;
} | { ok: false; reason: string } {
  const srcBox = getNodeBounds(params.srcNode);
  const tgtBox = getNodeBounds(params.tgtNode);

  const srcCenter = {
    x: srcBox.x + srcBox.width / 2,
    y: srcBox.y + srcBox.height / 2,
  };
  const tgtCenter = {
    x: tgtBox.x + tgtBox.width / 2,
    y: tgtBox.y + tgtBox.height / 2,
  };

  const dx = tgtCenter.x - srcCenter.x;
  const dy = tgtCenter.y - srcCenter.y;
  const preferHorizontal = Math.abs(dx) >= Math.abs(dy);

  const tryAxis = (horizontal: boolean): {
    entryPos: Point2D;
    exitPos: Point2D;
    rotation: NodeRotation;
  } | null => {
    if (horizontal) {
      const goingRight = dx >= 0;
      const rotation: NodeRotation = goingRight ? 0 : 180;
      const midY = snapToCanvasGrid(
        (srcCenter.y + tgtCenter.y) / 2 - COMPACT_BELT_NODE_SIZE / 2,
      );

      // Compute clear gap between facing edges of src & tgt
      const gapStart = goingRight ? srcBox.x + srcBox.width : tgtBox.x + tgtBox.width;
      const gapEnd = goingRight ? tgtBox.x : srcBox.x;
      const clearLeft = snapToCanvasGrid(gapStart + 12);
      const clearRight = snapToCanvasGrid(gapEnd - COMPACT_BELT_NODE_SIZE - 12);

      // Candidate horizontal spans along midY and slight vertical offsets
      const yOffsets = [0, -20, 20, -40, 40, -60, 60];
      for (const yOff of yOffsets) {
        const y = midY + yOff;
        let entryX: number;
        let exitX: number;

        if (clearRight - clearLeft >= MIN_TUNNEL_SPAN) {
          // Sit neatly inside the gap between source & target
          const span = clearRight - clearLeft;
          const inset = span >= 120 ? snapToCanvasGrid(span * 0.15) : 0;
          const leftX = clearLeft + inset;
          const rightX = Math.max(leftX + MIN_TUNNEL_SPAN, clearRight - inset);
          entryX = goingRight ? leftX : rightX;
          exitX = goingRight ? rightX : leftX;
        } else {
          // Buildings are very close or vertically offset; place a clean 120px span centered on midpoint
          const midX = snapToCanvasGrid((srcCenter.x + tgtCenter.x) / 2);
          entryX = goingRight ? midX - 60 : midX + 60;
          exitX = goingRight ? midX + 60 : midX - 60;
        }

        const check = canPlaceTunnelPairAt({
          existingNodes: params.existingNodes,
          existingEdges: params.existingEdges,
          entryPos: { x: entryX, y },
          exitPos: { x: exitX, y },
          rotation,
        });
        if (check.ok) {
          return {
            entryPos: check.entryPos,
            exitPos: check.exitPos,
            rotation,
          };
        }
      }
      return null;
    }

    // Vertical axis
    const goingDown = dy >= 0;
    const rotation: NodeRotation = goingDown ? 90 : 270;
    const midX = snapToCanvasGrid(
      (srcCenter.x + tgtCenter.x) / 2 - COMPACT_BELT_NODE_SIZE / 2,
    );

    const gapStart = goingDown ? srcBox.y + srcBox.height : tgtBox.y + tgtBox.height;
    const gapEnd = goingDown ? tgtBox.y : srcBox.y;
    const clearTop = snapToCanvasGrid(gapStart + 12);
    const clearBottom = snapToCanvasGrid(gapEnd - COMPACT_BELT_NODE_SIZE - 12);

    const xOffsets = [0, -20, 20, -40, 40, -60, 60];
    for (const xOff of xOffsets) {
      const x = midX + xOff;
      let entryY: number;
      let exitY: number;

      if (clearBottom - clearTop >= MIN_TUNNEL_SPAN) {
        const span = clearBottom - clearTop;
        const inset = span >= 120 ? snapToCanvasGrid(span * 0.15) : 0;
        const topY = clearTop + inset;
        const bottomY = Math.max(topY + MIN_TUNNEL_SPAN, clearBottom - inset);
        entryY = goingDown ? topY : bottomY;
        exitY = goingDown ? bottomY : topY;
      } else {
        const midY = snapToCanvasGrid((srcCenter.y + tgtCenter.y) / 2);
        entryY = goingDown ? midY - 60 : midY + 60;
        exitY = goingDown ? midY + 60 : midY - 60;
      }

      const check = canPlaceTunnelPairAt({
        existingNodes: params.existingNodes,
        existingEdges: params.existingEdges,
        entryPos: { x, y: entryY },
        exitPos: { x, y: exitY },
        rotation,
      });
      if (check.ok) {
        return {
          entryPos: check.entryPos,
          exitPos: check.exitPos,
          rotation,
        };
      }
    }
    return null;
  };

  const primary = tryAxis(preferHorizontal);
  if (primary) return { ok: true, ...primary };

  const secondary = tryAxis(!preferHorizontal);
  if (secondary) return { ok: true, ...secondary };

  return {
    ok: false,
    reason: '两座建筑之间空间不足或与现有地下隧道冲突，请先拉开间距后再转为地下隧道',
  };
}

/**
 * Exact Liang-Barsky test for whether a 2D line segment [a, b] intersects a rectangle
 * expanded by `padding` pixels (negative padding shrinks inward).
 */
export function segmentIntersectsRect(
  a: Point2D,
  b: Point2D,
  rect: Rect2D,
  padding = 0,
): boolean {
  const minX = rect.x - padding;
  const maxX = rect.x + rect.width + padding;
  const minY = rect.y - padding;
  const maxY = rect.y + rect.height + padding;
  if (minX >= maxX || minY >= maxY) return false;

  const dx = b.x - a.x;
  const dy = b.y - a.y;

  let t0 = 0;
  let t1 = 1;

  const checks: ReadonlyArray<[number, number]> = [
    [-dx, a.x - minX],
    [dx, maxX - a.x],
    [-dy, a.y - minY],
    [dy, maxY - a.y],
  ];

  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }

  return t0 <= t1;
}

export interface BeltBuildingCollisionResult {
  ok: boolean;
  hitNodeIds: string[];
  reason?: string;
}

/** Clearance around intermediate (non-endpoint) building cards so surface belts never graze cards. */
export const BELT_BUILDING_CLEARANCE = 2;

/** Port weld-zone trim distance along outward normal for source/target endpoint segments. */
export const BELT_PORT_WELD_TRIM_PX = 14;

function trimSegmentEndsForBuilding(
  a: Point2D,
  b: Point2D,
  trimStart: number,
  trimEnd: number,
): [Point2D, Point2D] | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len <= trimStart + trimEnd + 0.5) return null;
  const ux = dx / len;
  const uy = dy / len;
  return [
    { x: a.x + ux * trimStart, y: a.y + uy * trimStart },
    { x: b.x - ux * trimEnd, y: b.y - uy * trimEnd },
  ];
}

function pointStrictlyInsideRect(
  p: Point2D,
  rect: Rect2D,
  inset = BELT_BUILDING_CLEARANCE,
): boolean {
  return (
    p.x > rect.x + inset &&
    p.x < rect.x + rect.width - inset &&
    p.y > rect.y + inset &&
    p.y < rect.y + rect.height - inset
  );
}

/**
 * Checks whether any segment of a surface conveyor belt polyline passes through
 * or overlaps any building card on the canvas.
 *
 * - Regular buildings (non-endpoint) are forbidden with a small +2px clearance so belts never graze cards.
 * - Source/target endpoint nodes trim a 14px port weld-zone from the first/last segment so normal
 *   outward/inward port connections of ANY length never false-positive, while segments that cut back
 *   through the endpoint building interior still trigger a collision.
 * - Compact 20x20 belt splices (`belt_junction` / `underground_tunnel`) are ignored at endpoints.
 */
export function checkBeltPolylineHitsBuildings(params: {
  points: readonly Point2D[];
  nodes: readonly Node<FactoryNodeData>[];
  sourceNodeId?: string;
  targetNodeId?: string;
}): BeltBuildingCollisionResult {
  const { points, nodes, sourceNodeId, targetNodeId } = params;
  if (points.length < 2 || nodes.length === 0) {
    return { ok: true, hitNodeIds: [] };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }

  const hitIds: string[] = [];
  let firstHitLabel: string | null = null;
  const segCount = points.length - 1;
  const spatial = getNodeSpatialIndex(nodes);

  spatial.forEachInRect(
    minX - BELT_BUILDING_CLEARANCE - 2,
    minY - BELT_BUILDING_CLEARANCE - 2,
    maxX + BELT_BUILDING_CLEARANCE + 2,
    maxY + BELT_BUILDING_CLEARANCE + 2,
    (entry) => {
      const node = entry.node;
      const isSource = node.id === sourceNodeId;
      const isTarget = node.id === targetNodeId;
      const compact = entry.isCompact;

      if (
        (isSource || isTarget) &&
        compact &&
        node.data.buildingId !== 'spray_coater'
      ) {
        return;
      }

      const box = entry.bounds;
      const padding =
        isSource || isTarget ? -2 : compact ? -2 : BELT_BUILDING_CLEARANCE;

      let hit = false;
      for (let i = 0; i < segCount; i++) {
        const segA = points[i];
        const segB = points[i + 1];
        const trimStart = isSource && i === 0 ? BELT_PORT_WELD_TRIM_PX : 0;
        const trimEnd =
          isTarget && i === segCount - 1 ? BELT_PORT_WELD_TRIM_PX : 0;

        if (trimStart > 0 || trimEnd > 0) {
          const trimmed = trimSegmentEndsForBuilding(segA, segB, trimStart, trimEnd);
          if (!trimmed) {
            if (
              (trimStart > 0 && pointStrictlyInsideRect(segB, box, 2)) ||
              (trimEnd > 0 && pointStrictlyInsideRect(segA, box, 2))
            ) {
              hit = true;
              break;
            }
            continue;
          }
          if (segmentIntersectsRect(trimmed[0], trimmed[1], box, padding)) {
            hit = true;
            break;
          }
          continue;
        }

        if (segmentIntersectsRect(segA, segB, box, padding)) {
          hit = true;
          break;
        }
      }

      if (hit) {
        hitIds.push(node.id);
        if (!firstHitLabel) {
          firstHitLabel = node.data.label;
        }
      }
    },
  );

  if (hitIds.length > 0) {
    return {
      ok: false,
      hitNodeIds: hitIds,
      reason: `传送带禁止压过建筑 [${firstHitLabel ?? '设施'}]，请绕行或使用地下隧道跨线`,
    };
  }

  return { ok: true, hitNodeIds: [] };
}

