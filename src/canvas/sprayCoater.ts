import type { Edge, Node } from '@xyflow/react';
import type {
  BeltWaypoint,
  BlueprintModuleSpec,
  EngineeringEdgeData,
  FactoryNodeData,
  NodeRotation,
} from '@/types';
import {
  buildBeltEdgeGeometry,
  getEdgeSpatialIndex,
  resolveNodeHandlePositionFromGraph,
  validateSurfaceBeltRoute,
  type ResolvedHandle,
} from './beltGeometry';
import {
  CANVAS_GRID_SIZE,
  COMPACT_BELT_NODE_SIZE,
  SPRAY_COATER_LENGTH,
  canPlaceSingleNodeAt,
  getFactoryPortLaneOffsetPx,
  snapPointToBeltLane,
  snapPointToCanvasGrid,
  type Point2D,
} from './layoutCollision';
import { getRotationSpec, normalizeNodeRotation } from './rotation';

type FactoryNode = Node<FactoryNodeData>;
type BeltEdge = Edge<EngineeringEdgeData>;

/** Dropping a coater within this distance of a belt centerline mounts it onto that belt. */
const BELT_SNAP_RADIUS_PX = 24;
/** Within this distance the drop is unmistakably aimed at the belt, so an unusable spot is rejected. */
const BELT_DIRECT_HIT_PX = 12;
/** How far along the belt the coater may slide from the drop point to find a usable straight run. */
const MAX_SLIDE_PX = 80;
/** Minimum belt left between the coater and a building port. */
const PORT_GAP_PX = 16;
/** Minimum belt left between the coater and a corner (corners sit on lane centers, half a cell off the grid). */
const CORNER_GAP_PX = 8;

export interface SprayCoaterBeltSlot {
  ok: true;
  edgeId: string;
  position: Point2D;
  rotation: NodeRotation;
  splitRatio: number;
  upWaypoints: BeltWaypoint[];
  downWaypoints: BeltWaypoint[];
}

export type SprayCoaterDropResult =
  | SprayCoaterBeltSlot
  | { ok: false; reason: string };

/**
 * Finds where a spray coater dropped at `center` mounts onto an existing surface belt.
 * Returns `null` when no belt is close enough (ordinary free placement applies).
 */
export function findSprayCoaterBeltSlot(params: {
  nodes: readonly FactoryNode[];
  edges: readonly BeltEdge[];
  center: Point2D;
}): SprayCoaterDropResult | null {
  const { nodes, edges, center } = params;
  const hit = getEdgeSpatialIndex(nodes, edges).hitTestPoint(
    center,
    BELT_SNAP_RADIUS_PX,
    (entry) => !entry.isUnderground && !entry.isVeinCoupling,
  );
  if (!hit) return null;

  const { edge, geom } = hit.entry;
  const last = geom.points.length - 1;
  // Auto-routed corners may sit off the lane grid; snapping both ends of a segment keeps it straight.
  const pts = geom.points.map((p, i) =>
    i === 0 || i === last ? p : snapPointToBeltLane(p),
  );
  const cornersMoved = pts.some(
    (p, i) => Math.abs(p.x - geom.points[i].x) > 3 || Math.abs(p.y - geom.points[i].y) > 3,
  );

  const candidates: Array<{
    segment: number;
    position: Point2D;
    rotation: NodeRotation;
    along: number;
    distance: number;
  }> = [];
  let traveled = 0;
  let totalLen = 0;
  for (let i = 0; i < last; i++) {
    totalLen += Math.abs(pts[i + 1].x - pts[i].x) + Math.abs(pts[i + 1].y - pts[i].y);
  }

  for (let i = 0; i < last; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const horizontal = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
    const from = horizontal ? a.x : a.y;
    const to = horizontal ? b.x : b.y;
    const segLen = Math.abs(to - from);
    const forward = to >= from;
    const laneRaw = horizontal ? a.y : a.x;
    const lane = horizontal ? snapPointToBeltLane(a).y : snapPointToBeltLane(a).x;
    const startGap = i === 0 ? PORT_GAP_PX : CORNER_GAP_PX;
    const endGap = i === last - 1 ? PORT_GAP_PX : CORNER_GAP_PX;
    const min = Math.min(from, to) + (forward ? startGap : endGap);
    const max =
      Math.max(from, to) - (forward ? endGap : startGap) - SPRAY_COATER_LENGTH;

    if (Math.abs(lane - laneRaw) <= 3) {
      const rotation: NodeRotation = horizontal ? (forward ? 0 : 180) : forward ? 90 : 270;
      for (
        let along = Math.ceil(min / CANVAS_GRID_SIZE) * CANVAS_GRID_SIZE;
        along <= max;
        along += CANVAS_GRID_SIZE
      ) {
        const mid = along + SPRAY_COATER_LENGTH / 2;
        const distance = Math.hypot(
          center.x - (horizontal ? mid : lane),
          center.y - (horizontal ? lane : mid),
        );
        if (distance > MAX_SLIDE_PX) continue;
        const across = lane - COMPACT_BELT_NODE_SIZE / 2;
        candidates.push({
          segment: i,
          position: horizontal ? { x: along, y: across } : { x: across, y: along },
          rotation,
          along: traveled + Math.abs(mid - from),
          distance,
        });
      }
    }
    traveled += segLen;
  }

  candidates.sort((x, y) => x.distance - y.distance);
  for (const c of candidates) {
    const data: FactoryNodeData = {
      buildingId: 'spray_coater',
      label: '',
      enabled: true,
      stackCount: 1,
      rotation: c.rotation,
    };
    if (!canPlaceSingleNodeAt(nodes, data, c.position).ok) continue;
    if (
      cornersMoved &&
      !validateSurfaceBeltRoute({
        points: pts,
        nodes,
        edges,
        sourceNodeId: edge.source,
        targetNodeId: edge.target,
        ignoreEdgeId: edge.id,
      }).ok
    ) {
      break;
    }
    return {
      ok: true,
      edgeId: edge.id,
      position: c.position,
      rotation: c.rotation,
      splitRatio: totalLen > 0 ? c.along / totalLen : 0.5,
      upWaypoints: pts.slice(1, c.segment + 1),
      downWaypoints: pts.slice(c.segment + 1, last),
    };
  }

  if (hit.projection.distance > BELT_DIRECT_HIT_PX) return null;
  return {
    ok: false,
    reason: '这里的传送带太短、正在拐弯或旁边有建筑挡住：喷涂机需要 3 格直线，且两端各留 1 格传送带',
  };
}

/** Waypoints that keep a belt on its exact current path after the coater between `up` and `down` is removed. */
export function joinBeltPathWaypoints(
  nodeById: ReadonlyMap<string, FactoryNode>,
  up: BeltEdge,
  down: BeltEdge,
): BeltWaypoint[] {
  const path = [...getSurfaceBeltPoints(nodeById, up), ...getSurfaceBeltPoints(nodeById, down)];
  const out: BeltWaypoint[] = [];
  for (let i = 1; i < path.length - 1; i++) {
    const prev = out[out.length - 1] ?? path[0];
    const cur = path[i];
    const next = path[i + 1];
    const straight =
      (Math.abs(prev.x - cur.x) <= 1.5 && Math.abs(cur.x - next.x) <= 1.5) ||
      (Math.abs(prev.y - cur.y) <= 1.5 && Math.abs(cur.y - next.y) <= 1.5);
    if (!straight) out.push({ x: cur.x, y: cur.y });
  }
  return out;
}

function getSurfaceBeltPoints(
  nodeById: ReadonlyMap<string, FactoryNode>,
  edge: BeltEdge,
): Point2D[] {
  const src = nodeById.get(edge.source);
  const tgt = nodeById.get(edge.target);
  if (!src || !tgt) return [];
  return buildBeltEdgeGeometry(
    resolveNodeHandlePositionFromGraph(src, 'source', edge.sourceHandle),
    resolveNodeHandlePositionFromGraph(tgt, 'target', edge.targetHandle),
    edge.data?.waypoints,
  ).points;
}

// ---------------------------------------------------------------------------
// Legacy saves: 240px-wide coater cards -> 3x1 belt-mounted coaters
// ---------------------------------------------------------------------------

const LEGACY_WIDTH = 240;
const LEGACY_HEIGHT = 142;

function isLegacyCoater(data: FactoryNodeData): boolean {
  return data.buildingId === 'spray_coater' && data.coaterInline !== true;
}

function getLegacyHandle(node: FactoryNode, handleId: 'in-0' | 'in-1' | 'out-0'): ResolvedHandle {
  const spec = getRotationSpec(node.data.rotation);
  const { x, y } = snapPointToCanvasGrid(node.position);
  const height = node.measured?.height || LEGACY_HEIGHT;
  const isOut = handleId === 'out-0';
  const position = isOut ? spec.outputPosition : spec.inputPosition;
  const sideways = spec.rotation === 0 || spec.rotation === 180;
  const lane = getFactoryPortLaneOffsetPx(
    handleId === 'in-1' ? 1 : 0,
    isOut ? 1 : 2,
    sideways,
    LEGACY_WIDTH,
  );
  // Flow enters on the left/top edge for 0/90 and leaves there for 180/270
  const onNearEdge = isOut === (spec.rotation === 180 || spec.rotation === 270);
  return {
    x: sideways ? x + (onNearEdge ? 0 : LEGACY_WIDTH) : x + lane,
    y: sideways ? y + lane : y + (onNearEdge ? 0 : height),
    position,
    nodeBounds: { x, y, width: LEGACY_WIDTH, height },
  };
}

/**
 * Shrinks legacy large-card coaters in place: the new body sits inside the old footprint on the cargo
 * lane, and every connected belt keeps its old route outside that footprint.
 */
export function migrateLegacySprayCoaters<G extends { nodes: FactoryNode[]; edges: BeltEdge[] }>(
  graph: G,
): G {
  const legacyById = new Map<string, FactoryNode>();
  for (const n of graph.nodes) {
    if (isLegacyCoater(n.data)) legacyById.set(n.id, n);
  }
  if (legacyById.size === 0) return graph;

  const centerById = new Map<string, Point2D>();
  const nodes = graph.nodes.map((n) => {
    if (!legacyById.has(n.id)) return n;
    const origin = snapPointToCanvasGrid(n.position);
    const main = getLegacyHandle(n, 'in-0');
    const rotation = normalizeNodeRotation(n.data.rotation);
    const sideways = rotation === 0 || rotation === 180;
    const center = sideways
      ? { x: origin.x + 110, y: main.y }
      : { x: main.x, y: origin.y + 70 };
    centerById.set(n.id, center);
    const { measured: _measured, width: _width, height: _height, ...rest } = n;
    return {
      ...rest,
      position: {
        x: center.x - (sideways ? SPRAY_COATER_LENGTH : COMPACT_BELT_NODE_SIZE) / 2,
        y: center.y - (sideways ? COMPACT_BELT_NODE_SIZE : SPRAY_COATER_LENGTH) / 2,
      },
      data: { ...n.data, coaterInline: true },
    };
  });

  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const edges = graph.edges.map((e) => {
    const legacySrc = legacyById.get(e.source);
    const legacyTgt = legacyById.get(e.target);
    const src = nodeById.get(e.source);
    const tgt = nodeById.get(e.target);
    if ((!legacySrc && !legacyTgt) || !src || !tgt) return e;

    const start = legacySrc
      ? getLegacyHandle(legacySrc, 'out-0')
      : resolveNodeHandlePositionFromGraph(src, 'source', e.sourceHandle);
    const isReagent = e.targetHandle === 'in-1';
    const end = legacyTgt
      ? getLegacyHandle(legacyTgt, isReagent ? 'in-1' : 'in-0')
      : resolveNodeHandlePositionFromGraph(tgt, 'target', e.targetHandle);
    const waypoints: BeltWaypoint[] =
      e.data?.waypoints && e.data.waypoints.length > 0
        ? [...e.data.waypoints]
        : buildBeltEdgeGeometry(start, end).points.slice(1, -1);

    if (legacySrc) {
      // Shift from the cargo lane back to the old output lane while still inside the old footprint
      const origin = snapPointToCanvasGrid(legacySrc.position);
      switch (normalizeNodeRotation(legacySrc.data.rotation)) {
        case 0:
          waypoints.unshift({ x: origin.x + 190, y: start.y });
          break;
        case 180:
          waypoints.unshift({ x: origin.x + 50, y: start.y });
          break;
        case 90:
          waypoints.unshift({ x: start.x, y: origin.y + 130 });
          break;
        case 270:
          waypoints.unshift({ x: start.x, y: origin.y + 10 });
          break;
      }
    }
    if (legacyTgt && isReagent) {
      const center = centerById.get(legacyTgt.id)!;
      const { rotation } = getRotationSpec(legacyTgt.data.rotation);
      waypoints.push(
        rotation === 0 || rotation === 180
          ? { x: center.x, y: end.y }
          : { x: end.x, y: center.y },
      );
    }
    if (waypoints.length === 0) return e;
    return { ...e, data: { ...e.data!, waypoints } };
  });

  return { ...graph, nodes, edges };
}

/** Applies the same legacy coater migration to a packed blueprint's internal layout. */
export function migrateLegacyCoatersInBlueprint(spec: BlueprintModuleSpec): BlueprintModuleSpec {
  if (!spec.internalNodes.some((n) => isLegacyCoater(n.data))) return spec;
  const migrated = migrateLegacySprayCoaters({
    nodes: spec.internalNodes.map((n): FactoryNode => ({ ...n })),
    edges: spec.internalEdges.map(
      (e): BeltEdge => ({
        id: e.id,
        source: e.source,
        sourceHandle: e.sourceHandle,
        target: e.target,
        targetHandle: e.targetHandle,
        data: { beltTier: e.beltTier, waypoints: e.waypoints },
      }),
    ),
  });
  return {
    ...spec,
    internalNodes: migrated.nodes.map((n) => ({ id: n.id, position: n.position, data: n.data })),
    internalEdges: spec.internalEdges.map((e, i) => {
      const waypoints = migrated.edges[i].data?.waypoints;
      return waypoints && waypoints.length > 0 ? { ...e, waypoints } : e;
    }),
  };
}
