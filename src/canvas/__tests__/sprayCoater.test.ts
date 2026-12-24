import type { Edge, Node } from '@xyflow/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildBeltEdgeGeometry,
  resolveNodeHandlePositionFromGraph,
  validateSurfaceBeltRoute,
  type Point2D,
} from '@/canvas/beltGeometry';
import { getNodeBounds, rectsOverlap } from '@/canvas/layoutCollision';
import { migrateLegacyCoatersInBlueprint } from '@/canvas/sprayCoater';
import { ITEMS_LIST, type ItemId } from '@/data/items';
import { validateConnection } from '@/data/ports';
import { TECH_TREE_LIST } from '@/data/techTree';
import {
  demolishNodeWithRefund,
  tryBatchRotateNodes,
  tryConnectBelt,
  tryPlaceBuilding,
  tryUpdateEdgeWaypoints,
} from '@/services/factoryActions';
import { useAuthStore } from '@/stores/useAuthStore';
import { useGraphStore } from '@/stores/useGraphStore';
import { useRuntimeStore } from '@/stores/useRuntimeStore';
import type {
  BlueprintModuleSpec,
  EngineeringEdgeData,
  FactoryNodeData,
  NodeRotation,
} from '@/types';

vi.mock('@/components/ui', () => ({
  toast: { success: vi.fn(), info: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));

type FNode = Node<FactoryNodeData>;
type BEdge = Edge<EngineeringEdgeData>;

const graph = () => {
  const s = useGraphStore.getState();
  return s.graphs[s.activeBoardId];
};
const nodeById = (id: string) => graph().nodes.find((n) => n.id === id)!;
const coaters = () => graph().nodes.filter((n) => n.data.buildingId === 'spray_coater');
const stock = (id: ItemId) => useRuntimeStore.getState().global.warehouse[id] ?? 0;

function beltPoints(nodes: readonly FNode[], edge: BEdge): Point2D[] {
  return buildBeltEdgeGeometry(
    resolveNodeHandlePositionFromGraph(
      nodes.find((n) => n.id === edge.source)!,
      'source',
      edge.sourceHandle,
    ),
    resolveNodeHandlePositionFromGraph(
      nodes.find((n) => n.id === edge.target)!,
      'target',
      edge.targetHandle,
    ),
    edge.data?.waypoints,
  ).points;
}

function place(buildingId: 'arc_smelter' | 'storage_mini' | 'storage_mk1', x: number, y: number): FNode {
  expect(tryPlaceBuilding(buildingId, { x, y })).toBe(true);
  return graph().nodes[graph().nodes.length - 1];
}

/** Places a coater whose center lands on `center`, like a palette drop. */
const dropCoater = (center: Point2D) =>
  tryPlaceBuilding('spray_coater', { x: center.x - 30, y: center.y - 10 });

/** Two storages `gap` px apart joined by one straight belt; returns the belt lane center. */
function straightLine(gap: number, y = 6000) {
  const a = place('storage_mk1', 6000, y);
  const b = place('storage_mk1', 6000 + 220 + gap, y);
  expect(
    tryConnectBelt({ source: a.id, sourceHandle: 'out-0', target: b.id, targetHandle: 'in-0' }),
  ).toBe(true);
  const edge = graph().edges[graph().edges.length - 1];
  return { a, b, edge, mid: { x: 6220 + gap / 2, y: beltPoints(graph().nodes, edge)[0].y } };
}

describe('Belt-mounted spray coater', () => {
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
        warehouse: Object.fromEntries(ITEMS_LIST.map((i) => [i.id, 500])),
        unlockedTechIds: TECH_TREE_LIST.map((t) => t.id),
      },
    });
  });

  it('mounts onto an existing 5-cell belt without moving buildings or touching belt materials', () => {
    const { a, b, edge, mid } = straightLine(100);
    const posBefore = [a.position, b.position];

    expect(dropCoater({ x: mid.x + 6, y: mid.y - 9 })).toBe(true);

    const [coater] = coaters();
    expect(coater.type).toBe('sprayCoater');
    expect(getNodeBounds(coater)).toEqual({ x: mid.x - 30, y: mid.y - 10, width: 60, height: 20 });
    expect([nodeById(a.id).position, nodeById(b.id).position]).toEqual(posBefore);
    const up = graph().edges.find((e) => e.target === coater.id)!;
    const down = graph().edges.find((e) => e.source === coater.id)!;
    expect(graph().edges.some((e) => e.id === edge.id)).toBe(false);
    expect([up.source, up.sourceHandle, up.targetHandle]).toEqual([a.id, 'out-0', 'in-0']);
    expect([down.target, down.sourceHandle, down.targetHandle]).toEqual([b.id, 'out-0', 'in-0']);
    expect(up.data!.billedSegments! + down.data!.billedSegments!).toBe(edge.data!.billedSegments);
  });

  it('keeps a hand-routed path exactly in place, and restores one belt on the same path when removed', () => {
    const { edge, mid } = straightLine(400);
    const wps = [
      { x: mid.x - 100, y: mid.y },
      { x: mid.x - 100, y: mid.y - 120 },
      { x: mid.x + 100, y: mid.y - 120 },
      { x: mid.x + 100, y: mid.y },
    ].map((p) => ({ x: Math.round((p.x - 10) / 20) * 20 + 10, y: p.y }));
    tryUpdateEdgeWaypoints(edge.id, wps);
    const routed = graph().edges.find((e) => e.id === edge.id)!;
    const before = beltPoints(graph().nodes, routed);
    expect(before.length).toBe(6);
    const steelBefore = stock('steel');
    const coaterItemBefore = stock('spray_coater');

    // Drop on the vertical leg
    expect(dropCoater({ x: wps[0].x, y: mid.y - 60 })).toBe(true);
    const [coater] = coaters();
    expect(coater.data.rotation).toBe(270);
    const bounds = getNodeBounds(coater);
    expect([bounds.width, bounds.height]).toEqual([20, 60]);
    const up = graph().edges.find((e) => e.target === coater.id)!;
    const down = graph().edges.find((e) => e.source === coater.id)!;
    expect(beltPoints(graph().nodes, up).slice(0, -1)).toEqual(before.slice(0, 2));
    expect(beltPoints(graph().nodes, down).slice(1)).toEqual(before.slice(2));

    expect(demolishNodeWithRefund(coater.id)).toBe(true);
    const healed = graph().edges.filter((e) => e.source === edge.source);
    expect(healed).toHaveLength(1);
    expect(healed[0].target).toBe(edge.target);
    expect(beltPoints(graph().nodes, healed[0])).toEqual(before);
    expect(healed[0].data!.billedSegments).toBe(routed.data!.billedSegments);
    expect(healed[0].data!.paidCost).toEqual(routed.data!.paidCost);
    expect(stock('steel')).toBe(steelBefore);
    expect(stock('spray_coater')).toBe(coaterItemBefore);
  });

  it('refuses a belt that is too short without spending anything or altering the belt', () => {
    const { edge, mid } = straightLine(80);
    const before = { ...useRuntimeStore.getState().global.warehouse };
    expect(dropCoater(mid)).toBe(false);
    expect(coaters()).toHaveLength(0);
    expect(graph().edges.some((e) => e.id === edge.id)).toBe(true);
    expect(useRuntimeStore.getState().global.warehouse).toEqual(before);
  });

  it('still places freely away from belts, and accepts proliferator from either side only', () => {
    expect(dropCoater({ x: 6030, y: 7010 })).toBe(true);
    const [coater] = coaters();
    const src = place('storage_mk1', 5600, 7100);
    const withFilter = (itemId: ItemId) =>
      graph().nodes.map((n) =>
        n.id === src.id ? { ...n, data: { ...n.data, portOutFilters: { 'out-0': itemId } } } : n,
      );
    for (const targetHandle of ['in-1', 'in-2']) {
      const link = { source: src.id, sourceHandle: 'out-0', target: coater.id, targetHandle };
      expect(validateConnection(link, withFilter('proliferator_mk1'), []).valid).toBe(true);
      expect(validateConnection(link, withFilter('iron_ore'), []).valid).toBe(false);
    }
  });

  it('pivots around its center when rotated', () => {
    expect(dropCoater({ x: 6030, y: 7010 })).toBe(true);
    const id = coaters()[0].id;
    for (const size of [[20, 60], [60, 20], [20, 60], [60, 20]]) {
      tryBatchRotateNodes([id], true);
      const b = getNodeBounds(nodeById(id));
      expect([b.width, b.height]).toEqual(size);
      expect([b.x + b.width / 2, b.y + b.height / 2]).toEqual([6030, 7010]);
    }
  });

  describe('legacy large-card saves', () => {
    const box = (id: string, x: number, y: number, rotation: NodeRotation): FNode => ({
      id,
      type: 'factoryNode',
      position: { x, y },
      data: { buildingId: 'storage_mk1', label: id, enabled: true, stackCount: 1, rotation },
    });
    const belt = (id: string, source: string, target: string, targetHandle = 'in-0'): BEdge => ({
      id,
      source,
      sourceHandle: 'out-0',
      target,
      targetHandle,
      data: { beltTier: 1, billedSegments: 4, paidCost: {} },
    });
    // Old card occupies (8000,8000)-(8240,8160); cargo source, reagent source and sink per orientation
    const layouts: Record<NodeRotation, [Point2D, Point2D, Point2D]> = {
      0: [{ x: 7600, y: 7900 }, { x: 7600, y: 8200 }, { x: 8420, y: 8020 }],
      180: [{ x: 8420, y: 7900 }, { x: 8420, y: 8200 }, { x: 7600, y: 8020 }],
      90: [{ x: 7860, y: 7660 }, { x: 8160, y: 7660 }, { x: 8000, y: 8360 }],
      270: [{ x: 7860, y: 8360 }, { x: 8160, y: 8360 }, { x: 8000, y: 7660 }],
    };

    it.each([0, 90, 180, 270] as const)(
      'shrinks in place at %i° with every belt still attached and nothing crossing',
      (rotation) => {
        const [cargo, reagent, sink] = layouts[rotation];
        const payload = useGraphStore.getState().toSavePayload();
        const boardId = payload.activeBoardId;
        payload.graphs[boardId] = {
          nodes: [
            box('cargo', cargo.x, cargo.y, rotation),
            box('reagent', reagent.x, reagent.y, rotation),
            box('sink', sink.x, sink.y, rotation),
            {
              id: 'spr',
              type: 'factoryNode',
              position: { x: 8000, y: 8000 },
              measured: { width: 240, height: 160 },
              data: {
                buildingId: 'spray_coater',
                label: '喷涂机 #01',
                enabled: true,
                stackCount: 1,
                rotation,
              },
            },
          ],
          edges: [
            belt('e-in', 'cargo', 'spr'),
            belt('e-prolif', 'reagent', 'spr', 'in-1'),
            belt('e-out', 'spr', 'sink'),
          ],
        };
        useGraphStore.getState().hydrateFromSave(payload);

        const { nodes, edges } = graph();
        const spr = nodes.find((n) => n.id === 'spr')!;
        expect(spr.type).toBe('sprayCoater');
        const b = getNodeBounds(spr);
        expect(rectsOverlap(b, { x: 8000, y: 8000, width: 240, height: 160 })).toBe(true);
        expect(b.x >= 8000 && b.x + b.width <= 8240 && b.y >= 8000 && b.y + b.height <= 8160).toBe(
          true,
        );
        for (const id of ['e-in', 'e-prolif', 'e-out']) {
          const e = edges.find((x) => x.id === id)!;
          const check = validateSurfaceBeltRoute({
            points: beltPoints(nodes, e),
            nodes,
            edges,
            sourceNodeId: e.source,
            targetNodeId: e.target,
            ignoreEdgeId: e.id,
          });
          expect(check, `${id} @${rotation}`).toMatchObject({ ok: true });
        }

        // Loading the migrated save again changes nothing
        const again = useGraphStore.getState().toSavePayload();
        useGraphStore.getState().hydrateFromSave(structuredClone(again));
        expect(graph().nodes.find((n) => n.id === 'spr')!.position).toEqual(spr.position);
        expect(graph().edges.map((e) => e.data?.waypoints)).toEqual(
          edges.map((e) => e.data?.waypoints),
        );
      },
    );

    it('migrates coaters packed inside blueprints once', () => {
      const spec: BlueprintModuleSpec = {
        templateId: 't',
        name: 'n',
        code: 'C',
        internalNodes: [
          {
            id: 'spr',
            position: { x: 0, y: 0 },
            data: { buildingId: 'spray_coater', label: 's', enabled: true, stackCount: 1 },
          },
          {
            id: 'sink',
            position: { x: 400, y: 20 },
            data: { buildingId: 'storage_mk1', label: 'b', enabled: true, stackCount: 1 },
          },
        ],
        internalEdges: [
          { id: 'e', source: 'spr', sourceHandle: 'out-0', target: 'sink', targetHandle: 'in-0', beltTier: 1, billedSegments: 3 },
        ],
        inputPorts: [],
        outputPorts: [],
        buildCost: {},
        totalBasePowerKw: 0,
      };
      const once = migrateLegacyCoatersInBlueprint(spec);
      expect(once.internalNodes[0].position).toEqual({ x: 80, y: 20 });
      expect(once.internalEdges[0]).toMatchObject({ billedSegments: 3 });
      expect(once.internalEdges[0].waypoints?.length).toBeGreaterThan(0);
      expect(migrateLegacyCoatersInBlueprint(once)).toBe(once);
    });
  });

  it('accepts a 3x3 mini storage one cell away on either side, joined by a straight one-cell belt', () => {
    const { mid } = straightLine(100);
    expect(dropCoater(mid)).toBe(true);
    const coater = coaters()[0];

    for (const [handle, rotation, y] of [
      ['in-1', 270, coater.position.y + 40],
      ['in-2', 90, coater.position.y - 80],
    ] as const) {
      const mini = place('storage_mini', coater.position.x, y);
      expect(mini.type).toBe('storageMini');
      expect(mini.data.boxLogisticsMode).toBe('demand');
      expect(getNodeBounds(mini)).toMatchObject({ width: 60, height: 60 });
      while (nodeById(mini.id).data.rotation !== rotation) tryBatchRotateNodes([mini.id], true);
      expect(
        tryConnectBelt({ source: mini.id, sourceHandle: 'out-0', target: coater.id, targetHandle: handle }),
      ).toBe(true);
      const edge = graph().edges[graph().edges.length - 1];
      const points = beltPoints(graph().nodes, edge);
      expect(points).toHaveLength(2);
      expect(points[0].x).toBe(points[1].x);
      expect(Math.abs(points[0].y - points[1].y)).toBe(20);
      if (handle === 'in-1') expect(demolishNodeWithRefund(mini.id)).toBe(true);
    }
  });
});
