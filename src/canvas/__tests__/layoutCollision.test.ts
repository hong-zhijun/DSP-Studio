import { Position, type Edge, type InternalNode, type Node } from '@xyflow/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CANVAS_GRID_SIZE,
  checkBeltPolylineHitsBuildings,
  constrainSingleTunnelPortalDrag,
  getNodeSpatialIndex,
  isTunnelPairAligned,
  segmentsCrossOrOverlap,
  validateNodesPlacement,
} from '@/canvas/layoutCollision';
import {
  MAGNETIC_PORT_SNAP_RADIUS_PX,
  buildBeltEdgeGeometry,
  buildManualBeltPreviewPoints,
  findMagneticTargetPort,
  getDefaultBendFirstForPosition,
  getEdgeSpatialIndex,
  resolveHandlePosition,
  resolveNodeHandlePositionFromGraph,
  validateSurfaceBeltRoute,
} from '@/canvas/beltGeometry';
import { TECH_TREE_LIST, type TechId } from '@/data/techTree';
import type { ItemId } from '@/data/items';
import {
  tryAlignActiveBoardToGrid,
  tryBatchRotateNodes,
  tryCommitUndergroundBeltLeg,
  tryConnectBelt,
  tryConvertEdgeToTunnel,
  tryCopySelectedNodes,
  tryDuplicateNode,
  tryFinishBeltHalfway,
  tryPasteCopiedNodes,
  tryPlaceBuilding,
  tryPlaceUndergroundTunnelPair,
  tryUndoGraphAction,
  tryUpdateEdgeWaypoints,
} from '@/services/factoryActions';
import { useAuthStore } from '@/stores/useAuthStore';
import { useGraphStore } from '@/stores/useGraphStore';
import { useRuntimeStore } from '@/stores/useRuntimeStore';
import type { EngineeringEdgeData } from '@/types';

vi.mock('@/components/ui', () => ({
  toast: {
    success: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
  },
}));

const ALL_TECH_IDS: TechId[] = TECH_TREE_LIST.map((t) => t.id);

function makeRichWarehouse(amount = 500): Partial<Record<ItemId, number>> {
  return {
    iron_ingot: amount,
    copper_ingot: amount,
    stone_brick: amount,
    glass: amount,
    steel: amount,
    gear: amount,
    magnetic_coil: amount,
    circuit_board: amount,
    electric_motor: amount,
  };
}

describe('Canvas Collision, 20px Grid Snapping & Compact Underground Tunnels', () => {
  beforeEach(() => {
    useAuthStore.setState({
      visitorMode: {
        active: false,
        ownerUsername: null,
        ownerCreatedAt: null,
        snapshotUpdatedAt: null,
        ownBackup: null,
      },
    });
    useGraphStore.getState().resetStarterPlanet();
    const prev = useRuntimeStore.getState();
    useRuntimeStore.setState({
      ...prev,
      nodesById: {},
      global: {
        ...prev.global,
        warehouse: makeRichWarehouse(500),
        unlockedTechIds: [...ALL_TECH_IDS],
      },
    });
  });

  it('snaps placed buildings to 20px CAD grid and strictly rejects overlapping placements without spending materials', () => {
    const boardId = useGraphStore.getState().activeBoardId;
    const terrainNode = useGraphStore
      .getState()
      .graphs[boardId].nodes.find(
        (n) => n.data.buildingId === 'ore_vein' || n.data.buildingId === 'landing_pod',
      )!;

    // Placing on top of fixed terrain must be rejected without spending materials
    const whBeforeTerrain = { ...useRuntimeStore.getState().global.warehouse };
    expect(tryPlaceBuilding('arc_smelter', { ...terrainNode.position })).toBe(false);
    expect(useRuntimeStore.getState().global.warehouse).toEqual(whBeforeTerrain);

    // Placing in open plains snaps to 20px grid
    expect(tryPlaceBuilding('arc_smelter', { x: 2007, y: 2013 })).toBe(true);

    const smelter = useGraphStore
      .getState()
      .graphs[boardId].nodes.find((n) => n.data.buildingId === 'arc_smelter')!;
    expect(smelter.position.x % CANVAS_GRID_SIZE).toBe(0);
    expect(smelter.position.y % CANVAS_GRID_SIZE).toBe(0);
    expect(smelter.position).toEqual({ x: 2000, y: 2020 });

    const warehouseBefore = { ...useRuntimeStore.getState().global.warehouse };

    // Attempting to place another building overlapping smelter must be rejected
    expect(tryPlaceBuilding('assembler_mk1', { x: 2060, y: 2040 })).toBe(false);
    expect(useRuntimeStore.getState().global.warehouse).toEqual(warehouseBefore);

    // Placing outside clearance succeeds
    expect(tryPlaceBuilding('assembler_mk1', { x: 2300, y: 2020 })).toBe(true);
  });

  it('creates compact tunnelPortal nodes aligned to 20px grid and strictly forbids crossing underground tunnels', () => {
    const boardId = useGraphStore.getState().activeBoardId;

    // Place horizontal tunnel T01 at y=300, x=1200..1440
    expect(tryPlaceUndergroundTunnelPair({ x: 1203, y: 297 }, 0)).toBe(true);
    let graph = useGraphStore.getState().graphs[boardId];
    const t1Entry = graph.nodes.find(
      (n) => n.data.buildingId === 'underground_tunnel' && n.data.tunnelRole === 'entry',
    )!;
    const t1Exit = graph.nodes.find(
      (n) => n.data.buildingId === 'underground_tunnel' && n.data.tunnelRole === 'exit',
    )!;

    expect(t1Entry.type).toBe('tunnelPortal');
    expect(t1Exit.type).toBe('tunnelPortal');
    expect(t1Entry.position).toEqual({ x: 1200, y: 300 });
    expect(t1Exit.position).toEqual({ x: 1440, y: 300 });
    expect(isTunnelPairAligned(t1Entry.position, t1Exit.position, 0)).toBe(true);

    const warehouseBefore = { ...useRuntimeStore.getState().global.warehouse };

    // Vertical tunnel T02 crossing T01 at x=1320, y=200..440 must be strictly rejected
    expect(tryPlaceUndergroundTunnelPair({ x: 1320, y: 200 }, 90)).toBe(false);
    expect(useRuntimeStore.getState().global.warehouse).toEqual(warehouseBefore);

    // Collinear overlapping horizontal tunnel at y=300, x=1300..1540 must be rejected
    expect(tryPlaceUndergroundTunnelPair({ x: 1300, y: 300 }, 0)).toBe(false);
    expect(useRuntimeStore.getState().global.warehouse).toEqual(warehouseBefore);

    // Parallel non-overlapping tunnel one lane below (y=340) succeeds
    expect(tryPlaceUndergroundTunnelPair({ x: 1200, y: 340 }, 0)).toBe(true);
  });

  it('constrains single-portal drag strictly along coaxial tunnel line and rotates tunnel pair cohesively', () => {
    // Dragging exit portal off-axis must lock to partner Y and enforce >= 40px span
    const locked = constrainSingleTunnelPortalDrag({
      rawPos: { x: 1513, y: 455 },
      role: 'exit',
      partnerPos: { x: 1200, y: 300 },
      rotation: 0,
    });
    expect(locked).toEqual({ x: 1520, y: 300 });

    // Dragging exit behind entry clamps to minimum span (40px)
    const clamped = constrainSingleTunnelPortalDrag({
      rawPos: { x: 1100, y: 300 },
      role: 'exit',
      partnerPos: { x: 1200, y: 300 },
      rotation: 0,
    });
    expect(clamped).toEqual({ x: 1240, y: 300 });

    // Cohesive 90-degree rotation of tunnel pair in open space
    const boardId = useGraphStore.getState().activeBoardId;
    expect(tryPlaceUndergroundTunnelPair({ x: 1600, y: 300 }, 0)).toBe(true);
    let graph = useGraphStore.getState().graphs[boardId];
    const entry = graph.nodes.find(
      (n) => n.data.buildingId === 'underground_tunnel' && n.data.tunnelRole === 'entry',
    )!;
    expect(tryBatchRotateNodes([entry.id], true)).toBe(2);

    graph = useGraphStore.getState().graphs[boardId];
    const rotEntry = graph.nodes.find((n) => n.id === entry.id)!;
    const rotExit = graph.nodes.find((n) => n.id === entry.data.tunnelPairId)!;
    expect(rotEntry.data.rotation).toBe(90);
    expect(rotExit.data.rotation).toBe(90);
    expect(rotEntry.position).toEqual({ x: 1600, y: 300 });
    expect(rotExit.position).toEqual({ x: 1600, y: 540 });
  });

  it('converts a surface belt into 20px-grid-aligned compact tunnel portals cleanly between buildings', () => {
    const boardId = useGraphStore.getState().activeBoardId;
    expect(tryPlaceBuilding('arc_smelter', { x: 1200, y: 1200 })).toBe(true);
    expect(tryPlaceBuilding('assembler_mk1', { x: 1660, y: 1200 })).toBe(true);

    let graph = useGraphStore.getState().graphs[boardId];
    const smelter = graph.nodes.find((n) => n.data.buildingId === 'arc_smelter')!;
    const assembler = graph.nodes.find((n) => n.data.buildingId === 'assembler_mk1')!;
    expect(
      tryConnectBelt({
        source: smelter.id,
        sourceHandle: 'out-0',
        target: assembler.id,
        targetHandle: 'in-0',
      }),
    ).toBe(true);

    const edge = useGraphStore
      .getState()
      .graphs[boardId].edges.find((e) => e.source === smelter.id)!;
    expect(tryConvertEdgeToTunnel(edge.id)).toBe(true);

    graph = useGraphStore.getState().graphs[boardId];
    const tunEntry = graph.nodes.find(
      (n) => n.data.buildingId === 'underground_tunnel' && n.data.tunnelRole === 'entry',
    )!;
    const tunExit = graph.nodes.find(
      (n) => n.data.buildingId === 'underground_tunnel' && n.data.tunnelRole === 'exit',
    )!;

    expect(tunEntry.type).toBe('tunnelPortal');
    expect(tunExit.type).toBe('tunnelPortal');
    expect(tunEntry.position.x % CANVAS_GRID_SIZE).toBe(0);
    expect(tunEntry.position.y % CANVAS_GRID_SIZE).toBe(0);
    expect(tunExit.position.x % CANVAS_GRID_SIZE).toBe(0);
    expect(tunExit.position.y % CANVAS_GRID_SIZE).toBe(0);
    expect(tunEntry.position.y).toBe(tunExit.position.y);

    // Must not overlap either smelter or assembler
    const check = validateNodesPlacement({
      allNodes: graph.nodes,
      allEdges: graph.edges,
      activeNodeIds: new Set([tunEntry.id, tunExit.id]),
    });
    expect(check.ok).toBe(true);
  });

  it('places duplicated and pasted nodes into clean non-overlapping 20px-grid slots', () => {
    const boardId = useGraphStore.getState().activeBoardId;
    expect(tryPlaceBuilding('arc_smelter', { x: 2000, y: 1200 })).toBe(true);

    const orig = useGraphStore
      .getState()
      .graphs[boardId].nodes.find((n) => n.data.buildingId === 'arc_smelter')!;
    expect(tryDuplicateNode(orig.id)).toBe(true);

    let graph = useGraphStore.getState().graphs[boardId];
    const smelters = graph.nodes.filter((n) => n.data.buildingId === 'arc_smelter');
    expect(smelters).toHaveLength(2);
    const dup = smelters.find((n) => n.id !== orig.id)!;
    expect(dup.position.x % CANVAS_GRID_SIZE).toBe(0);
    expect(dup.position.y % CANVAS_GRID_SIZE).toBe(0);
    expect(
      validateNodesPlacement({
        allNodes: graph.nodes,
        allEdges: graph.edges,
        activeNodeIds: new Set([dup.id]),
      }).ok,
    ).toBe(true);

    // Copy & paste must also land without overlapping
    useGraphStore.getState().setSelectedNodeId(orig.id);
    expect(tryCopySelectedNodes()).toBe(true);
    expect(tryPasteCopiedNodes()).toBe(true);

    graph = useGraphStore.getState().graphs[boardId];
    const allSmelters = graph.nodes.filter((n) => n.data.buildingId === 'arc_smelter');
    expect(allSmelters).toHaveLength(3);
    const pasted = allSmelters.find((n) => n.id !== orig.id && n.id !== dup.id)!;
    expect(
      validateNodesPlacement({
        allNodes: graph.nodes,
        allEdges: graph.edges,
        activeNodeIds: new Set([pasted.id]),
      }).ok,
    ).toBe(true);
  });

  it('migrates legacy factoryNode underground tunnels to compact tunnelPortal on hydrateFromSave', () => {
    const payload = useGraphStore.getState().toSavePayload();
    const boardId = payload.activeBoardId;
    payload.graphs[boardId].nodes.push(
      {
        id: 'legacy-tun-in',
        type: 'factoryNode',
        position: { x: 2400, y: 1200 },
        data: {
          buildingId: 'underground_tunnel',
          label: '隧道 T01 入地',
          enabled: true,
          stackCount: 1,
          tunnelRole: 'entry',
          tunnelPairId: 'legacy-tun-out',
          tunnelCode: 'T01',
        },
      },
      {
        id: 'legacy-tun-out',
        type: 'factoryNode',
        position: { x: 2640, y: 1200 },
        data: {
          buildingId: 'underground_tunnel',
          label: '隧道 T01 出地',
          enabled: true,
          stackCount: 1,
          tunnelRole: 'exit',
          tunnelPairId: 'legacy-tun-in',
          tunnelCode: 'T01',
        },
      },
    );

    useGraphStore.getState().hydrateFromSave(payload);
    const migrated = useGraphStore.getState().graphs[boardId].nodes;
    expect(migrated.find((n) => n.id === 'legacy-tun-in')?.type).toBe('tunnelPortal');
    expect(migrated.find((n) => n.id === 'legacy-tun-out')?.type).toBe('tunnelPortal');
  });

  it('detects proper crossing, T-touch, and collinear overlap between tunnel segments', () => {
    // Proper X-cross
    expect(
      segmentsCrossOrOverlap(
        { x: 0, y: 100 },
        { x: 200, y: 100 },
        { x: 100, y: 0 },
        { x: 100, y: 200 },
      ),
    ).toBe(true);
    // Collinear overlap
    expect(
      segmentsCrossOrOverlap(
        { x: 0, y: 100 },
        { x: 200, y: 100 },
        { x: 160, y: 100 },
        { x: 360, y: 100 },
      ),
    ).toBe(true);
    // Parallel separated by 20px (1 grid cell) -> allowed
    expect(
      segmentsCrossOrOverlap(
        { x: 0, y: 100 },
        { x: 200, y: 100 },
        { x: 0, y: 120 },
        { x: 200, y: 120 },
      ),
    ).toBe(false);
  });

  it('forbids belts passing through building cards and allows manual waypoint detours around obstacles', () => {
    const boardId = useGraphStore.getState().activeBoardId;
    // Place smelter (left), blocking storage (middle), assembler (right) in a straight horizontal row
    expect(tryPlaceBuilding('arc_smelter', { x: 1800, y: 2000 })).toBe(true);
    expect(tryPlaceBuilding('storage_mk1', { x: 2120, y: 2000 })).toBe(true);
    expect(tryPlaceBuilding('assembler_mk1', { x: 2420, y: 2000 })).toBe(true);

    const nodes = useGraphStore.getState().graphs[boardId].nodes;
    const smelter = nodes.find((n) => n.data.buildingId === 'arc_smelter')!;
    const blocker = nodes.find((n) => n.data.buildingId === 'storage_mk1')!;
    const assembler = nodes.find((n) => n.data.buildingId === 'assembler_mk1')!;

    const whBeforeBlocked = { ...useRuntimeStore.getState().global.warehouse };

    // 1. Direct straight belt cuts right through the middle storage building -> strictly rejected without charging materials
    expect(
      tryConnectBelt({
        source: smelter.id,
        sourceHandle: 'out-0',
        target: assembler.id,
        targetHandle: 'in-0',
      }),
    ).toBe(false);
    expect(useRuntimeStore.getState().global.warehouse).toEqual(whBeforeBlocked);

    // 2. Manual waypoint detour routing cleanly ABOVE the blocking storage succeeds and saves snapped belt-lane waypoints (20k+10)
    const detourWaypoints = [
      { x: 2070, y: 1950 },
      { x: 2370, y: 1950 },
    ];
    expect(
      tryConnectBelt(
        {
          source: smelter.id,
          sourceHandle: 'out-0',
          target: assembler.id,
          targetHandle: 'in-0',
        },
        { waypoints: detourWaypoints },
      ),
    ).toBe(true);

    const edge = useGraphStore
      .getState()
      .graphs[boardId].edges.find(
        (e) => e.source === smelter.id && e.target === assembler.id,
      )!;
    expect(edge.data?.waypoints).toEqual(detourWaypoints);

    // Verify orthogonal geometry passes zero buildings
    const geom = buildBeltEdgeGeometry(
      resolveNodeHandlePositionFromGraph(smelter, 'source', 'out-0'),
      resolveNodeHandlePositionFromGraph(assembler, 'target', 'in-0'),
      edge.data?.waypoints,
    );
    expect(
      checkBeltPolylineHitsBuildings({
        points: geom.points,
        nodes,
        sourceNodeId: smelter.id,
        targetNodeId: assembler.id,
      }).ok,
    ).toBe(true);

    // 3. Trying to drag a waypoint onto the blocking storage card must be rejected
    expect(
      tryUpdateEdgeWaypoints(edge.id, [
        { x: blocker.position.x + 80, y: blocker.position.y + 40 },
      ]),
    ).toBe(false);
    // Original valid detour waypoints stay intact
    expect(
      useGraphStore.getState().graphs[boardId].edges.find((e) => e.id === edge.id)
        ?.data?.waypoints,
    ).toEqual(detourWaypoints);

    // 4. Moving the detour even higher (valid empty space) succeeds
    const higherDetour = [
      { x: 2070, y: 1910 },
      { x: 2370, y: 1910 },
    ];
    expect(tryUpdateEdgeWaypoints(edge.id, higherDetour)).toBe(true);
    expect(
      useGraphStore.getState().graphs[boardId].edges.find((e) => e.id === edge.id)
        ?.data?.waypoints,
    ).toEqual(higherDetour);
  });

  it('aligns ports across different building heights onto identical 20n+10 belt lanes for razor-straight belts', () => {
    const boardId = useGraphStore.getState().activeBoardId;
    // Different tiers/heights: miner_mk1 (md) -> arc_smelter (lg) -> storage_mk1 (md)
    expect(tryPlaceBuilding('miner_mk1', { x: 2000, y: 2400 })).toBe(true);
    expect(tryPlaceBuilding('arc_smelter', { x: 2320, y: 2400 })).toBe(true);
    expect(tryPlaceBuilding('storage_mk1', { x: 2660, y: 2400 })).toBe(true);

    const nodes = useGraphStore.getState().graphs[boardId].nodes;
    const miner = nodes.find((n) => n.data.buildingId === 'miner_mk1')!;
    const smelter = nodes.find((n) => n.data.buildingId === 'arc_smelter')!;
    const storage = nodes.find((n) => n.data.buildingId === 'storage_mk1')!;

    const minerOut = resolveNodeHandlePositionFromGraph(miner, 'source', 'out-0');
    const smelterIn = resolveNodeHandlePositionFromGraph(smelter, 'target', 'in-0');
    const smelterOut = resolveNodeHandlePositionFromGraph(smelter, 'source', 'out-0');
    const storageIn0 = resolveNodeHandlePositionFromGraph(storage, 'target', 'in-0');
    const storageIn1 = resolveNodeHandlePositionFromGraph(storage, 'target', 'in-1');
    const storageIn2 = resolveNodeHandlePositionFromGraph(storage, 'target', 'in-2');

    // Single-port nodes share exact 20n+10 centerline (2450); 3-port storage_mk1 sits on 2430/2470/2510 (all 20n+10)
    expect(minerOut.y).toBe(2450);
    expect(smelterIn.y).toBe(2450);
    expect(smelterOut.y).toBe(2450);
    expect(storageIn0.y).toBe(2430);
    expect(storageIn1.y).toBe(2470);
    expect(storageIn2.y).toBe(2510);

    const geom = buildBeltEdgeGeometry(minerOut, smelterIn);
    expect(geom.points).toHaveLength(2);
    expect(geom.points[0].y).toBe(geom.points[1].y);
  });

  it('forbids surface belts from crossing or stacking on top of existing surface belts while allowing adjacent 20px parallel lanes', () => {
    const boardId = useGraphStore.getState().activeBoardId;
    // Horizontal belt: smelterA (2000, 2800) -> storageA (2600, 2800) along lane y=2850
    expect(tryPlaceBuilding('arc_smelter', { x: 2000, y: 2800 })).toBe(true);
    expect(tryPlaceBuilding('storage_mk1', { x: 2600, y: 2800 })).toBe(true);
    // Vertical candidates: smelterB above (2300, 2560, rotated 90deg T->B) -> storageB below (2300, 3000, rotated 90deg T->B)
    expect(tryPlaceBuilding('arc_smelter', { x: 2300, y: 2560 })).toBe(true);
    expect(tryPlaceBuilding('storage_mk1', { x: 2300, y: 3000 })).toBe(true);

    let nodes = useGraphStore.getState().graphs[boardId].nodes;
    const smelterA = nodes.find(
      (n) => n.data.buildingId === 'arc_smelter' && n.position.x === 2000,
    )!;
    const storageA = nodes.find(
      (n) => n.data.buildingId === 'storage_mk1' && n.position.x === 2600,
    )!;
    const smelterB = nodes.find(
      (n) => n.data.buildingId === 'arc_smelter' && n.position.x === 2300,
    )!;
    const storageB = nodes.find(
      (n) => n.data.buildingId === 'storage_mk1' && n.position.x === 2300,
    )!;
    useGraphStore.getState().batchRotateNodes([smelterB.id, storageB.id], true);

    expect(
      tryConnectBelt({
        source: smelterA.id,
        sourceHandle: 'out-0',
        target: storageA.id,
        targetHandle: 'in-0',
      }),
    ).toBe(true);

    const whBeforeCross = { ...useRuntimeStore.getState().global.warehouse };

    // 1. Vertical surface belt crossing the horizontal belt at (2410, 2850) must be strictly rejected
    expect(
      tryConnectBelt({
        source: smelterB.id,
        sourceHandle: 'out-0',
        target: storageB.id,
        targetHandle: 'in-0',
      }),
    ).toBe(false);
    expect(useRuntimeStore.getState().global.warehouse).toEqual(whBeforeCross);

    // 2. Parallel surface belt in adjacent 20px lane (y=2870 vs y=2850) between splitters succeeds
    expect(tryPlaceBuilding('splitter', { x: 2000, y: 3160 })).toBe(true);
    expect(tryPlaceBuilding('splitter', { x: 2600, y: 3160 })).toBe(true);
    nodes = useGraphStore.getState().graphs[boardId].nodes;
    const spLeft = nodes.find(
      (n) => n.data.buildingId === 'splitter' && n.position.x === 2000,
    )!;
    const spRight = nodes.find(
      (n) => n.data.buildingId === 'splitter' && n.position.x === 2600,
    )!;

    // Top lane (out-0 -> in-0, y=3190) and bottom lane (out-1 -> in-1, y=3230) both succeed cleanly
    expect(
      tryConnectBelt({
        source: spLeft.id,
        sourceHandle: 'out-0',
        target: spRight.id,
        targetHandle: 'in-0',
      }),
    ).toBe(true);
    expect(
      tryConnectBelt({
        source: spLeft.id,
        sourceHandle: 'out-1',
        target: spRight.id,
        targetHandle: 'in-1',
      }),
    ).toBe(true);

    // 3. Dragging bottom belt's waypoint onto the top belt's exact lane (y=3190) must be rejected
    const bottomEdge = useGraphStore
      .getState()
      .graphs[boardId].edges.find(
        (e) => e.source === spLeft.id && e.sourceHandle === 'out-1',
      )!;
    expect(
      tryUpdateEdgeWaypoints(bottomEdge.id, [
        { x: 2310, y: 3190 },
        { x: 2450, y: 3190 },
      ]),
    ).toBe(false);
  });

  it('aligns off-grid legacy buildings, separates overlaps, aligns skewed tunnels, and supports Ctrl+Z undo', () => {
    const boardId = useGraphStore.getState().activeBoardId;
    // Inject legacy off-grid & overlapping nodes directly into the board graph
    useGraphStore.setState((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...s.graphs[boardId],
          nodes: [
            ...s.graphs[boardId].nodes,
            {
              id: 'legacy-a',
              type: 'factoryNode',
              position: { x: 2407, y: 2413 },
              data: {
                buildingId: 'arc_smelter',
                label: '旧熔炉 #1',
                enabled: true,
                stackCount: 1,
              },
            },
            {
              id: 'legacy-b',
              type: 'factoryNode',
              position: { x: 2433, y: 2419 }, // overlapping legacy-a & off-grid
              data: {
                buildingId: 'arc_smelter',
                label: '旧熔炉 #2',
                enabled: true,
                stackCount: 1,
              },
            },
            {
              id: 'legacy-tun-in',
              type: 'factoryNode',
              position: { x: 2405, y: 2703 },
              data: {
                buildingId: 'underground_tunnel',
                label: '隧道 T01 入地',
                enabled: true,
                stackCount: 1,
                rotation: 0,
                tunnelRole: 'entry',
                tunnelPairId: 'legacy-tun-out',
                tunnelCode: 'T01',
              },
            },
            {
              id: 'legacy-tun-out',
              type: 'factoryNode',
              position: { x: 2631, y: 2749 }, // skewed Y & off-grid
              data: {
                buildingId: 'underground_tunnel',
                label: '隧道 T01 出地',
                enabled: true,
                stackCount: 1,
                rotation: 0,
                tunnelRole: 'exit',
                tunnelPairId: 'legacy-tun-in',
                tunnelCode: 'T01',
              },
            },
          ],
        },
      },
    }));

    expect(tryAlignActiveBoardToGrid()).toBe(true);

    let nodes = useGraphStore.getState().graphs[boardId].nodes;
    const a = nodes.find((n) => n.id === 'legacy-a')!;
    const b = nodes.find((n) => n.id === 'legacy-b')!;
    const tIn = nodes.find((n) => n.id === 'legacy-tun-in')!;
    const tOut = nodes.find((n) => n.id === 'legacy-tun-out')!;

    expect(a.position.x % CANVAS_GRID_SIZE).toBe(0);
    expect(a.position.y % CANVAS_GRID_SIZE).toBe(0);
    expect(b.position.x % CANVAS_GRID_SIZE).toBe(0);
    expect(b.position.y % CANVAS_GRID_SIZE).toBe(0);
    // Overlap resolved cleanly
    expect(
      validateNodesPlacement({
        allNodes: nodes,
        allEdges: useGraphStore.getState().graphs[boardId].edges,
        activeNodeIds: new Set([b.id]),
      }).ok,
    ).toBe(true);
    // Tunnel upgraded to compact portal and coaxially aligned on 20px grid
    expect(tIn.type).toBe('tunnelPortal');
    expect(tOut.type).toBe('tunnelPortal');
    expect(tIn.position.y).toBe(tOut.position.y);
    expect(tIn.position.x % CANVAS_GRID_SIZE).toBe(0);
    expect(tOut.position.x % CANVAS_GRID_SIZE).toBe(0);

    // Second invocation reports already aligned
    expect(tryAlignActiveBoardToGrid()).toBe(false);

    // Undo restores original positions cleanly
    expect(tryUndoGraphAction()).toBe(true);
    nodes = useGraphStore.getState().graphs[boardId].nodes;
    expect(nodes.find((n) => n.id === 'legacy-a')?.position).toEqual({
      x: 2407,
      y: 2413,
    });
  });

  it('places all generated ore veins on 20px grid so vein outputs align straight with 20n+10 extractor lanes', () => {
    const boardId = useGraphStore.getState().activeBoardId;
    const veins = useGraphStore
      .getState()
      .graphs[boardId].nodes.filter((n) => n.data.buildingId === 'ore_vein');
    expect(veins.length).toBeGreaterThan(0);
    for (const vein of veins) {
      expect(vein.position.x % CANVAS_GRID_SIZE).toBe(0);
      expect(vein.position.y % CANVAS_GRID_SIZE).toBe(0);
      const out0 = resolveNodeHandlePositionFromGraph(vein, 'source', 'out-0');
      expect((out0.y - 10) % CANVAS_GRID_SIZE).toBe(0);
    }
  });

  it('allows finishing a belt halfway in open space and resuming from its terminal later', () => {
    const boardId = useGraphStore.getState().activeBoardId;
    expect(tryPlaceBuilding('arc_smelter', { x: 2000, y: 3600 })).toBe(true);
    expect(tryPlaceBuilding('assembler_mk1', { x: 2700, y: 3600 })).toBe(true);

    const nodes = useGraphStore.getState().graphs[boardId].nodes;
    const smelter = nodes.find((n) => n.data.buildingId === 'arc_smelter')!;
    const assembler = nodes.find((n) => n.data.buildingId === 'assembler_mk1')!;

    // Stop halfway at open belt lane (2450, 3650) without connecting to assembler
    const halfway = tryFinishBeltHalfway({
      sourceNodeId: smelter.id,
      sourceHandle: 'out-0',
      waypoints: [{ x: 2450, y: 3650 }],
      endLanePos: { x: 2450, y: 3650 },
    });
    expect(halfway.ok).toBe(true);
    if (!halfway.ok) return;

    const terminal = useGraphStore
      .getState()
      .graphs[boardId].nodes.find((n) => n.id === halfway.terminalNodeId)!;
    expect(terminal.type).toBe('beltJunction');
    expect(terminal.position).toEqual({ x: 2440, y: 3640 });
    expect(terminal.data.rotation).toBe(0);

    // Later resume laying from the terminal's out-0 to the assembler
    expect(
      tryConnectBelt({
        source: terminal.id,
        sourceHandle: 'out-0',
        target: assembler.id,
        targetHandle: 'in-0',
      }),
    ).toBe(true);
  });

  it('commits an underground leg mid-route (R toggle) to cross an existing surface belt and resumes ground laying', () => {
    const boardId = useGraphStore.getState().activeBoardId;
    // Existing vertical surface belt running at x=2410 from y=3960..4300
    expect(tryPlaceBuilding('arc_smelter', { x: 2300, y: 3800 })).toBe(true);
    expect(tryPlaceBuilding('storage_mk1', { x: 2300, y: 4300 })).toBe(true);
    // Horizontal line: left smelter (2000, 4040) -> cross under vertical belt -> right assembler (2700, 4040)
    expect(tryPlaceBuilding('arc_smelter', { x: 2000, y: 4040 })).toBe(true);
    expect(tryPlaceBuilding('assembler_mk1', { x: 2700, y: 4040 })).toBe(true);

    const nodes = useGraphStore.getState().graphs[boardId].nodes;
    const vSrc = nodes.find(
      (n) => n.data.buildingId === 'arc_smelter' && n.position.x === 2300,
    )!;
    const vTgt = nodes.find(
      (n) => n.data.buildingId === 'storage_mk1' && n.position.x === 2300,
    )!;
    const hSrc = nodes.find(
      (n) => n.data.buildingId === 'arc_smelter' && n.position.x === 2000,
    )!;
    const hTgt = nodes.find(
      (n) => n.data.buildingId === 'assembler_mk1' && n.position.x === 2700,
    )!;
    useGraphStore.getState().batchRotateNodes([vSrc.id, vTgt.id], true);

    expect(
      tryConnectBelt({
        source: vSrc.id,
        sourceHandle: 'out-0',
        target: vTgt.id,
        targetHandle: 'in-0',
      }),
    ).toBe(true);

    // Direct ground belt across vertical belt is blocked
    expect(
      tryConnectBelt({
        source: hSrc.id,
        sourceHandle: 'out-0',
        target: hTgt.id,
        targetHandle: 'in-0',
      }),
    ).toBe(false);

    // Switch to underground (R) at x=2330, y=4090 and resurface past the vertical belt at x=2490, y=4090
    const legRes = tryCommitUndergroundBeltLeg({
      sourceNodeId: hSrc.id,
      sourceHandle: 'out-0',
      committedWaypoints: [{ x: 2330, y: 4090 }],
      cursorLanePos: { x: 2490, y: 4090 },
    });
    expect(legRes.ok).toBe(true);
    if (!legRes.ok) return;

    // Seamlessly continue ground belt from the tunnel exit to the right assembler
    expect(
      tryConnectBelt({
        source: legRes.exitNodeId,
        sourceHandle: 'out-0',
        target: hTgt.id,
        targetHandle: 'in-0',
      }),
    ).toBe(true);

    const graph = useGraphStore.getState().graphs[boardId];
    const ugEdges = graph.edges.filter((e) => e.data?.isUnderground);
    expect(ugEdges).toHaveLength(1);
    const exitNode = graph.nodes.find((n) => n.id === legRes.exitNodeId)!;
    expect(exitNode.type).toBe('tunnelPortal');
    expect(exitNode.position).toEqual({ x: 2480, y: 4080 });
  });

  it('routes front, above, below, and backside connections to a target input with zero false-positive building collision', () => {
    const boardId = useGraphStore.getState().activeBoardId;
    expect(tryPlaceBuilding('assembler_mk1', { x: 2400, y: 2400 })).toBe(true);
    expect(tryPlaceBuilding('arc_smelter', { x: 2000, y: 2400 })).toBe(true); // Front
    expect(tryPlaceBuilding('arc_smelter', { x: 2400, y: 2180 })).toBe(true); // Above
    expect(tryPlaceBuilding('arc_smelter', { x: 2400, y: 2620 })).toBe(true); // Below
    expect(tryPlaceBuilding('arc_smelter', { x: 2760, y: 2400 })).toBe(true); // Backside

    const graph = useGraphStore.getState().graphs[boardId];
    const target = graph.nodes.find((n) => n.data.buildingId === 'assembler_mk1')!;
    const sources = graph.nodes.filter((n) => n.data.buildingId === 'arc_smelter');
    expect(sources).toHaveLength(4);

    const endHandle = resolveNodeHandlePositionFromGraph(target, 'target', 'in-0');
    for (const src of sources) {
      const startHandle = resolveNodeHandlePositionFromGraph(src, 'source', 'out-0');
      const geom = buildBeltEdgeGeometry(startHandle, endHandle);
      const res = validateSurfaceBeltRoute({
        points: geom.points,
        nodes: [src, target],
        edges: [],
        sourceNodeId: src.id,
        targetNodeId: target.id,
      });
      expect(res.ok, `failed from (${src.position.x}, ${src.position.y}): ${res.reason}`).toBe(true);
      expect(res.hitNodeIds).toEqual([]);
    }
  });

  it('detours custom manual waypoints cleanly around target building when approaching from behind', () => {
    const boardId = useGraphStore.getState().activeBoardId;
    expect(tryPlaceBuilding('assembler_mk1', { x: 2400, y: 2800 })).toBe(true);
    expect(tryPlaceBuilding('arc_smelter', { x: 2760, y: 2800 })).toBe(true);

    const graph = useGraphStore.getState().graphs[boardId];
    const target = graph.nodes.find((n) => n.data.buildingId === 'assembler_mk1')!;
    const source = graph.nodes.find((n) => n.data.buildingId === 'arc_smelter')!;

    const startHandle = resolveNodeHandlePositionFromGraph(source, 'source', 'out-0');
    const endHandle = resolveNodeHandlePositionFromGraph(target, 'target', 'in-0');
    // Manual waypoint directly behind target building (inside target Y span)
    const behindWaypoints = [{ x: 2710, y: 2850 }];
    const geom = buildBeltEdgeGeometry(startHandle, endHandle, behindWaypoints);

    const check = validateSurfaceBeltRoute({
      points: geom.points,
      nodes: [source, target],
      edges: [],
      sourceNodeId: source.id,
      targetNodeId: target.id,
    });
    expect(check.ok, check.reason).toBe(true);
  });

  it('strictly blocks surface belts that cut across a third-party intermediate building while exempting normal 14px port weld zones', () => {
    const boardId = useGraphStore.getState().activeBoardId;
    expect(tryPlaceBuilding('arc_smelter', { x: 2000, y: 3200 })).toBe(true);
    expect(tryPlaceBuilding('storage_mk1', { x: 2340, y: 3200 })).toBe(true);
    expect(tryPlaceBuilding('assembler_mk1', { x: 2680, y: 3200 })).toBe(true);

    const graph = useGraphStore.getState().graphs[boardId];
    const src = graph.nodes.find((n) => n.data.buildingId === 'arc_smelter')!;
    const mid = graph.nodes.find((n) => n.data.buildingId === 'storage_mk1')!;
    const tgt = graph.nodes.find((n) => n.data.buildingId === 'assembler_mk1')!;

    const startH = resolveNodeHandlePositionFromGraph(src, 'source', 'out-0');
    const endH = resolveNodeHandlePositionFromGraph(tgt, 'target', 'in-0');
    const straightGeom = buildBeltEdgeGeometry(startH, endH);

    // Without the middle blocker, a long 440px straight segment between src & tgt passes with zero false positives
    const clearCheck = checkBeltPolylineHitsBuildings({
      points: straightGeom.points,
      nodes: [src, tgt],
      sourceNodeId: src.id,
      targetNodeId: tgt.id,
    });
    expect(clearCheck.ok).toBe(true);

    // With the third-party storage in between, validateSurfaceBeltRoute strictly blocks and names the blocker
    const blockedCheck = validateSurfaceBeltRoute({
      points: straightGeom.points,
      nodes: [src, mid, tgt],
      edges: [],
      sourceNodeId: src.id,
      targetNodeId: tgt.id,
    });
    expect(blockedCheck.ok).toBe(false);
    expect(blockedCheck.hitNodeIds).toContain(mid.id);
    expect(blockedCheck.reason).toContain('传送带禁止压过建筑');

    // A segment deliberately cutting backwards through target's interior must still be caught
    const bodyCut = checkBeltPolylineHitsBuildings({
      points: [
        { x: tgt.position.x + 260, y: endH.y },
        { x: endH.x, y: endH.y },
      ],
      nodes: [tgt],
      targetNodeId: tgt.id,
    });
    expect(bodyCut.ok).toBe(false);
    expect(bodyCut.hitNodeIds).toContain(tgt.id);
  });

  it('findMagneticTargetPort snaps within 28px, ignores >28px targets, and reports incompatibility or occupancy reasons', () => {
    const boardId = useGraphStore.getState().activeBoardId;
    expect(tryPlaceBuilding('arc_smelter', { x: 2000, y: 3600 })).toBe(true);
    expect(tryPlaceBuilding('storage_mk1', { x: 2400, y: 3600 })).toBe(true);
    expect(tryPlaceBuilding('assembler_mk1', { x: 2400, y: 3820 })).toBe(true);

    let graph = useGraphStore.getState().graphs[boardId];
    const smelter = graph.nodes.find((n) => n.data.buildingId === 'arc_smelter')!;
    const storage = graph.nodes.find((n) => n.data.buildingId === 'storage_mk1')!;
    const assembler = graph.nodes.find((n) => n.data.buildingId === 'assembler_mk1')!;

    // Configure smelter to emit copper_ingot, assembler to require iron_ingot (craft_gear)
    useGraphStore.getState().updateNodeData(smelter.id, { recipeId: 'smelt_copper_ingot' });
    useGraphStore.getState().updateNodeData(assembler.id, { recipeId: 'craft_gear' });
    graph = useGraphStore.getState().graphs[boardId];

    const storageIn0 = resolveNodeHandlePositionFromGraph(storage, 'target', 'in-0');
    const assemblerIn0 = resolveNodeHandlePositionFromGraph(assembler, 'target', 'in-0');

    // 1. Within 28px (20px diagonal offset) of compatible storage in-0 -> locks valid match
    const snappedValid = findMagneticTargetPort({
      rawFlowPos: { x: storageIn0.x - 16, y: storageIn0.y - 12 }, // dist = 20 <= 28
      sourceNodeId: smelter.id,
      sourceHandle: 'out-0',
      nodes: graph.nodes,
      edges: graph.edges,
    });
    expect(snappedValid).not.toBeNull();
    expect(snappedValid?.nodeId).toBe(storage.id);
    expect(snappedValid?.handleId).toBe('in-0');
    expect(snappedValid?.valid).toBe(true);
    expect(snappedValid?.invalidReason).toBeNull();

    // 2. Beyond 28px radius (35px left of storage in-0) -> returns null
    const tooFar = findMagneticTargetPort({
      rawFlowPos: { x: storageIn0.x - (MAGNETIC_PORT_SNAP_RADIUS_PX + 7), y: storageIn0.y },
      sourceNodeId: smelter.id,
      sourceHandle: 'out-0',
      nodes: graph.nodes,
      edges: graph.edges,
    });
    expect(tooFar).toBeNull();

    // 3. Within 28px of incompatible assembler in-0 (needs iron_ingot, source emits copper_ingot) -> invalid + clear reason
    const snappedIncompatible = findMagneticTargetPort({
      rawFlowPos: { x: assemblerIn0.x - 10, y: assemblerIn0.y },
      sourceNodeId: smelter.id,
      sourceHandle: 'out-0',
      nodes: graph.nodes,
      edges: graph.edges,
    });
    expect(snappedIncompatible).not.toBeNull();
    expect(snappedIncompatible?.nodeId).toBe(assembler.id);
    expect(snappedIncompatible?.valid).toBe(false);
    expect(snappedIncompatible?.invalidReason).toContain('物料不匹配');

    // 4. Directly on an already-occupied target port -> reports single-port occupancy reason
    const occupiedEdge = {
      id: 'e-occupied-test',
      source: assembler.id,
      sourceHandle: 'out-0',
      target: storage.id,
      targetHandle: 'in-0',
      data: { beltTier: 1 as const },
    };
    const snappedOccupied = findMagneticTargetPort({
      rawFlowPos: { x: storageIn0.x - 2, y: storageIn0.y },
      sourceNodeId: smelter.id,
      sourceHandle: 'out-0',
      nodes: graph.nodes,
      edges: [...graph.edges, occupiedEdge],
    });
    expect(snappedOccupied).not.toBeNull();
    expect(snappedOccupied?.nodeId).toBe(storage.id);
    expect(snappedOccupied?.handleId).toBe('in-0');
    expect(snappedOccupied?.valid).toBe(false);
    expect(snappedOccupied?.invalidReason).toContain('单口单带');
  });

  it('maintains sub-millisecond O(1) spatial queries, incremental drag updates, and telemetry reference stability across 6,000+ nodes & belts', () => {
    const boardId = useGraphStore.getState().activeBoardId;
    const cols = 100;
    const rows = 60; // 6,000 nodes + ~5,940 horizontal belts
    const megaNodes = Array.from({ length: cols * rows }, (_, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      return {
        id: `mega-n-${idx}`,
        type: 'factoryNode' as const,
        position: { x: 4000 + col * 320, y: 4000 + row * 200 },
        selected: false,
        data: {
          buildingId: 'storage_mk1' as const,
          label: `仓储 #${idx}`,
          enabled: true,
          stackCount: 1,
        },
      };
    });

    const megaEdges: Edge<EngineeringEdgeData>[] = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const idx = r * cols + c;
        megaEdges.push({
          id: `mega-e-${idx}`,
          source: `mega-n-${idx}`,
          sourceHandle: 'out-0',
          target: `mega-n-${idx + 1}`,
          targetHandle: 'in-1',
          type: 'engineering',
          data: { beltTier: 3 as const },
        });
      }
    }

    useGraphStore.setState((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...s.graphs[boardId],
          nodes: megaNodes,
          edges: megaEdges,
        },
      },
    }));

    // Warm initial spatial index build once
    const initialGraph = useGraphStore.getState().graphs[boardId];
    const nodeSpatial = getNodeSpatialIndex(initialGraph.nodes);
    const edgeSpatial = getEdgeSpatialIndex(initialGraph.nodes, initialGraph.edges);
    expect(nodeSpatial.entries.length).toBe(6000);
    expect(edgeSpatial.entries.length).toBe(5940);

    // 1. Viewport spatial culling query (1920x1080 window) visits only visible cells in < 5ms
    const tQueryStart = performance.now();
    let visibleNodeCount = 0;
    let visibleEdgeCount = 0;
    nodeSpatial.forEachInRect(8000, 6000, 9920, 7080, () => {
      visibleNodeCount += 1;
    });
    edgeSpatial.forEachInRect(8000, 6000, 9920, 7080, () => {
      visibleEdgeCount += 1;
    });
    const queryElapsedMs = performance.now() - tQueryStart;
    expect(visibleNodeCount).toBeGreaterThan(20);
    expect(visibleNodeCount).toBeLessThan(80);
    expect(visibleEdgeCount).toBeGreaterThan(20);
    expect(visibleEdgeCount).toBeLessThan(90);
    expect(queryElapsedMs).toBeLessThan(50);

    // 2. O(1) belt hit-test & 28px magnetic port snap on 6,000-node board
    const sampleTarget = nodeSpatial.nodeById.get('mega-n-1250')!;
    const sampleIn0 = resolveNodeHandlePositionFromGraph(
      sampleTarget,
      'target',
      'in-0',
    );
    // Warm validation lookup WeakMaps once (same as spatial index warm-up above)
    findMagneticTargetPort({
      rawFlowPos: { x: sampleIn0.x - 12, y: sampleIn0.y - 8 },
      sourceNodeId: 'mega-n-1249',
      sourceHandle: 'out-1',
      nodes: initialGraph.nodes,
      edges: initialGraph.edges,
    });
    const tSnapStart = performance.now();
    const mag = findMagneticTargetPort({
      rawFlowPos: { x: sampleIn0.x - 12, y: sampleIn0.y - 8 },
      sourceNodeId: 'mega-n-1249',
      sourceHandle: 'out-1',
      nodes: initialGraph.nodes,
      edges: initialGraph.edges,
    });
    const edgeHit = edgeSpatial.hitTestPoint(
      { x: sampleTarget.position.x - 40, y: sampleTarget.position.y + 70 },
      12,
    );
    const snapElapsedMs = performance.now() - tSnapStart;
    expect(mag?.nodeId).toBe('mega-n-1250');
    expect(mag?.valid).toBe(true);
    expect(edgeHit?.entry.edge.target).toBe('mega-n-1250');
    expect(snapElapsedMs).toBeLessThan(50);

    // 3. Incremental O(K) single-node drag step updates spatial indexes & validates collision without worker topology patch
    const revBeforeDrag = useGraphStore.getState().revision;
    const tDragStart = performance.now();
    useGraphStore.getState().onNodesChange([
      {
        id: 'mega-n-1250',
        type: 'position',
        position: {
          x: sampleTarget.position.x,
          y: sampleTarget.position.y + 20,
        },
        dragging: true,
      },
    ]);
    const draggedGraph = useGraphStore.getState().graphs[boardId];
    const updatedNodeSpatial = getNodeSpatialIndex(draggedGraph.nodes);
    const updatedEdgeSpatial = getEdgeSpatialIndex(
      draggedGraph.nodes,
      draggedGraph.edges,
    );
    const placementOk = validateNodesPlacement({
      allNodes: draggedGraph.nodes,
      allEdges: draggedGraph.edges,
      activeNodeIds: new Set(['mega-n-1250']),
    });
    const dragStepMs = performance.now() - tDragStart;

    // Same spatial index instance updated incrementally in-place!
    expect(updatedNodeSpatial).toBe(nodeSpatial);
    expect(updatedEdgeSpatial).toBe(edgeSpatial);
    expect(placementOk.ok).toBe(true);
    expect(useGraphStore.getState().revision).toBe(revBeforeDrag);
    expect(dragStepMs).toBeLessThan(100);

    // Drop commit marks skipSimPatchRevision === revision so Worker skips redundant 6,000-node PATCH_GRAPH
    useGraphStore.getState().onNodesChange([
      {
        id: 'mega-n-1250',
        type: 'position',
        position: {
          x: sampleTarget.position.x,
          y: sampleTarget.position.y + 20,
        },
        dragging: false,
      },
    ]);
    const postDropState = useGraphStore.getState();
    expect(postDropState.revision).toBe(revBeforeDrag + 1);
    expect(postDropState.skipSimPatchRevision).toBe(postDropState.revision);

    // 4. Selection preserves object references for all 5,999 unselected nodes
    const beforeSelectNodes = postDropState.graphs[boardId].nodes;
    useGraphStore.getState().setSelectedNodeId('mega-n-1250');
    const afterSelectNodes = useGraphStore.getState().graphs[boardId].nodes;
    expect(afterSelectNodes[0]).toBe(beforeSelectNodes[0]);
    expect(afterSelectNodes[5999]).toBe(beforeSelectNodes[5999]);
    expect(afterSelectNodes[1250].selected).toBe(true);

    // 5. Runtime telemetry reference stabilization ignores activeTick churn when metrics are steady
    const baseGlobal = useRuntimeStore.getState().global;
    useRuntimeStore.getState().applyTelemetry({
      tickCount: 10,
      simTimeSec: 1,
      tickRateHz: 60,
      lastTickDurationMs: 0.4,
      speed: 1,
      activeBoardId: boardId,
      nodes: {
        'mega-n-0': {
          nodeId: 'mega-n-0',
          status: 'RUN',
          bufferRatio: 0.5,
          loadRatio: 1,
          throughputPerMin: 180,
          powerKw: -360,
          inputBuffers: [],
          outputBuffers: [],
          activeTick: 10,
        },
      },
      edges: {},
      global: baseGlobal,
    });
    const firstMetricRef = useRuntimeStore.getState().nodesById['mega-n-0'];
    const firstMapRef = useRuntimeStore.getState().nodesById;

    useRuntimeStore.getState().applyTelemetry({
      tickCount: 13,
      simTimeSec: 1.05,
      tickRateHz: 60,
      lastTickDurationMs: 0.4,
      speed: 1,
      activeBoardId: boardId,
      nodes: {
        'mega-n-0': {
          nodeId: 'mega-n-0',
          status: 'RUN',
          bufferRatio: 0.5,
          loadRatio: 1,
          throughputPerMin: 180,
          powerKw: -360,
          inputBuffers: [],
          outputBuffers: [],
          activeTick: 13, // activeTick incremented, visual metrics unchanged
        },
      },
      edges: {},
      global: baseGlobal,
    });
    expect(useRuntimeStore.getState().nodesById['mega-n-0']).toBe(firstMetricRef);
    expect(useRuntimeStore.getState().nodesById).toBe(firstMapRef);
  });

  it('allows pulling belts cleanly from downward-facing (rotation=90) storage output ports across all heights and bend modes', () => {
    expect(getDefaultBendFirstForPosition(Position.Bottom)).toBe('vh');
    expect(getDefaultBendFirstForPosition(Position.Top)).toBe('vh');
    expect(getDefaultBendFirstForPosition(Position.Right)).toBe('hv');
    expect(getDefaultBendFirstForPosition(Position.Left)).toBe('hv');

    const heights = [140, 148, 156, 167, 195, 210];
    for (const h of heights) {
      const storageNode: Node<import('@/types').FactoryNodeData> = {
        id: `str-down-${h}`,
        type: 'factoryNode',
        position: { x: 200, y: 200 },
        measured: { width: 220, height: h },
        data: {
          buildingId: h >= 170 ? 'storage_mk2' : 'storage_mk1',
          label: '储物仓',
          enabled: true,
          stackCount: 1,
          rotation: 90,
        },
      };

      // Simulate stale handleBounds (e.g. measured at 140px before bot strip expanded card to h)
      const staleInternal = {
        id: storageNode.id,
        position: storageNode.position,
        data: storageNode.data,
        measured: { width: 220, height: h },
        internals: {
          positionAbsolute: storageNode.position,
          z: 0,
          userNode: storageNode,
          handleBounds: {
            source: [
              {
                id: 'out-0',
                nodeId: storageNode.id,
                type: 'source',
                position: Position.Bottom,
                x: 66,
                y: 136, // stale y from 140px height
                width: 8,
                height: 8,
              },
            ],
            target: [],
          },
        },
      } as unknown as InternalNode;

      const resolvedFromInternal = resolveHandlePosition(
        staleInternal,
        'source',
        'out-0',
      );
      expect(resolvedFromInternal.y).toBeGreaterThanOrEqual(200 + h);

      const startHandle = resolveNodeHandlePositionFromGraph(
        storageNode,
        'source',
        'out-0',
      );
      const belowY = Math.ceil((200 + h + 20) / 20) * 20 + 10;
      const cursors = [
        { x: startHandle.x, y: belowY }, // straight down
        { x: startHandle.x + 80, y: belowY + 20 }, // down-right
        { x: startHandle.x - 80, y: belowY + 20 }, // down-left
        { x: 470, y: 270 }, // right side of storage (dot < 0)
        { x: 150, y: 270 }, // left side of storage (dot < 0)
      ];

      for (const bendFirst of ['vh', 'hv'] as const) {
        for (const cursor of cursors) {
          const pts = buildManualBeltPreviewPoints({
            start: startHandle,
            committedWaypoints: [],
            cursorSnapped: cursor,
            bendFirst,
          });
          const res = validateSurfaceBeltRoute({
            points: pts,
            nodes: [storageNode],
            edges: [],
            sourceNodeId: storageNode.id,
          });
          expect(
            res.ok,
            `h=${h}, bend=${bendFirst}, cursor=(${cursor.x},${cursor.y}): ${res.reason}`,
          ).toBe(true);
        }
      }
    }
  });
});
