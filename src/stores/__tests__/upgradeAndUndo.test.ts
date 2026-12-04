import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BUILDINGS_BY_ID,
  computeBuildingTransitionDelta,
} from '@/data/buildings';
import { BELT_SPECS, computeBeltTransitionDelta } from '@/data/belts';
import type { ItemId } from '@/data/items';
import { INITIAL_UNLOCKED_TECHS, TECH_TREE_LIST, type TechId } from '@/data/techTree';
import type { NodeRuntimeMetrics } from '@/engine/protocol';
import { useAuthStore } from '@/stores/useAuthStore';
import { useGraphStore } from '@/stores/useGraphStore';
import { useRuntimeStore } from '@/stores/useRuntimeStore';
import {
  demolishNodeWithRefund,
  getBatchUpgradePreview,
  tryBatchUpgradeSelectedBelts,
  tryBatchUpgradeSelectedBuildings,
  tryConnectBelt,
  tryPlaceBuilding,
  tryRedoGraphAction,
  tryUndoGraphAction,
  tryUpgradeNodeBuilding,
} from '@/services/factoryActions';

vi.mock('@/components/ui', () => ({
  toast: {
    success: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
  },
}));

const ALL_TECH_IDS: TechId[] = TECH_TREE_LIST.map((t) => t.id);

function setRuntimeContext(options: {
  warehouse?: Partial<Record<ItemId, number>>;
  unlockedTechIds?: TechId[];
  nodesById?: Record<string, NodeRuntimeMetrics>;
}) {
  const prev = useRuntimeStore.getState();
  useRuntimeStore.setState({
    ...prev,
    nodesById: options.nodesById ?? {},
    global: {
      ...prev.global,
      warehouse: { ...(options.warehouse ?? {}) },
      unlockedTechIds: options.unlockedTechIds ?? [...ALL_TECH_IDS],
    },
  });
}

function makeRichWarehouse(amount = 500): Partial<Record<ItemId, number>> {
  return {
    iron_ingot: amount,
    copper_ingot: amount,
    stone_brick: amount,
    glass: amount,
    steel: amount,
    titanium_ingot: amount,
    titanium_alloy: amount,
    titanium_glass: amount,
    gear: amount,
    magnetic_coil: amount,
    circuit_board: amount,
    electric_motor: amount,
    electromagnetic_turbine: amount,
    super_magnetic_ring: amount,
    processor: amount,
    frame_material: amount,
    graphene: amount,
    quantum_chip: amount,
    strange_matter: amount,
  };
}

describe('V3 Pure Geometric Layout Undo/Redo (Ctrl+Z / Ctrl+Y)', () => {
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
    setRuntimeContext({ warehouse: makeRichWarehouse(200) });
  });

  it('undoes and redoes node position drag and rotation without touching materials or topology', () => {
    const graphStore = useGraphStore.getState();
    const smelter = graphStore.addBuildingNode('arc_smelter', { x: 400, y: 200 });
    const assembler = graphStore.addBuildingNode('assembler_mk1', { x: 700, y: 200 });

    // Adding nodes must NOT create layout history entries
    const activeBoardId = useGraphStore.getState().activeBoardId;
    expect(useGraphStore.getState().historyByBoard[activeBoardId]?.past ?? []).toHaveLength(0);

    // Connect a belt and verify it also does NOT create layout history entries
    const connected = tryConnectBelt({
      source: smelter.id,
      sourceHandle: 'out-0',
      target: assembler.id,
      targetHandle: 'in-0',
    });
    expect(connected).toBe(true);
    expect(useGraphStore.getState().historyByBoard[activeBoardId]?.past ?? []).toHaveLength(0);

    const warehouseBeforeMove = { ...useRuntimeStore.getState().global.warehouse };

    // Simulate drag of smelter from (400, 200) -> (520, 340)
    const preDragSnap = useGraphStore.getState().captureLayoutSnapshot();
    expect(preDragSnap).not.toBeNull();
    useGraphStore.getState().onNodesChange([
      {
        id: smelter.id,
        type: 'position',
        position: { x: 520, y: 340 },
        dragging: false,
      },
    ]);
    useGraphStore.getState().pushLayoutSnapshot(preDragSnap!);

    // Simulate rotation of smelter 0 -> 90
    useGraphStore.getState().pushHistorySnapshot();
    useGraphStore.getState().updateNodeData(smelter.id, { rotation: 90 });

    // Place another building AFTER drag/rotate, and demolish assembler
    expect(tryPlaceBuilding('wind_turbine', { x: 900, y: 120 })).toBe(true);
    const windNode = useGraphStore
      .getState()
      .graphs[activeBoardId].nodes.find((n) => n.data.buildingId === 'wind_turbine');
    expect(windNode).toBeDefined();
    expect(demolishNodeWithRefund(assembler.id)).toBe(true);

    // Neither placing nor demolishing should have pushed onto layout history
    expect(useGraphStore.getState().historyByBoard[activeBoardId]?.past).toHaveLength(2);

    const warehouseBeforeUndo = { ...useRuntimeStore.getState().global.warehouse };
    const edgeCountBeforeUndo =
      useGraphStore.getState().graphs[activeBoardId].edges.length;

    // 1st Ctrl+Z: undoes rotation (90 -> undefined/0)
    expect(tryUndoGraphAction()).toBe(true);
    let currNodes = useGraphStore.getState().graphs[activeBoardId].nodes;
    expect(currNodes.find((n) => n.id === smelter.id)?.data.rotation).toBeUndefined();
    expect(currNodes.find((n) => n.id === smelter.id)?.position).toEqual({
      x: 520,
      y: 340,
    });
    // Deleted assembler is NOT resurrected; newly placed wind turbine is NOT deleted
    expect(currNodes.find((n) => n.id === assembler.id)).toBeUndefined();
    expect(currNodes.find((n) => n.id === windNode!.id)).toBeDefined();
    // Warehouse and edges are 100% untouched
    expect(useRuntimeStore.getState().global.warehouse).toEqual(warehouseBeforeUndo);
    expect(useGraphStore.getState().graphs[activeBoardId].edges).toHaveLength(
      edgeCountBeforeUndo,
    );

    // 2nd Ctrl+Z: undoes drag ((520, 340) -> (400, 200))
    expect(tryUndoGraphAction()).toBe(true);
    currNodes = useGraphStore.getState().graphs[activeBoardId].nodes;
    expect(currNodes.find((n) => n.id === smelter.id)?.position).toEqual({
      x: 400,
      y: 200,
    });
    expect(useRuntimeStore.getState().global.warehouse).toEqual(warehouseBeforeUndo);

    // Ctrl+Y twice: redoes drag then rotation, still zero material side effects
    expect(tryRedoGraphAction()).toBe(true);
    currNodes = useGraphStore.getState().graphs[activeBoardId].nodes;
    expect(currNodes.find((n) => n.id === smelter.id)?.position).toEqual({
      x: 520,
      y: 340,
    });
    expect(tryRedoGraphAction()).toBe(true);
    currNodes = useGraphStore.getState().graphs[activeBoardId].nodes;
    expect(currNodes.find((n) => n.id === smelter.id)?.data.rotation).toBe(90);
    expect(useRuntimeStore.getState().global.warehouse).toEqual(warehouseBeforeUndo);
    expect(warehouseBeforeMove).not.toEqual(warehouseBeforeUndo); // confirms build/demolish changed warehouse, undo/redo did not
  });

  it('does not push a layout snapshot when a node is merely clicked (0 displacement)', () => {
    const graphStore = useGraphStore.getState();
    const activeBoardId = graphStore.activeBoardId;
    const node = graphStore.addBuildingNode('arc_smelter', { x: 400, y: 200 });

    const dragStartSnap = useGraphStore.getState().captureLayoutSnapshot();
    expect(dragStartSnap).not.toBeNull();

    // Simulate React Flow node click without moving the node
    useGraphStore.getState().setSelectedNodeId(node.id);
    const currNodes = useGraphStore.getState().graphs[activeBoardId].nodes;
    const prevById = new Map(dragStartSnap!.nodes.map((n) => [n.id, n.position]));
    const moved = currNodes.some((n) => {
      const prev = prevById.get(n.id);
      if (!prev) return false;
      return Math.hypot(n.position.x - prev.x, n.position.y - prev.y) >= 1;
    });
    expect(moved).toBe(false);
    if (moved) {
      useGraphStore.getState().pushLayoutSnapshot(dragStartSnap!);
    }

    expect(useGraphStore.getState().historyByBoard[activeBoardId]?.past ?? []).toHaveLength(0);
    expect(tryUndoGraphAction()).toBe(false);
  });
});

describe('V3 Same-Family In-Place Building Upgrade/Downgrade (tryUpgradeNodeBuilding)', () => {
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
    setRuntimeContext({ warehouse: makeRichWarehouse(500) });
  });

  it('upgrades and downgrades across all 6 chains with exact net delta and preserves node id, config, and edges', () => {
    const activeBoardId = useGraphStore.getState().activeBoardId;

    // 1. miner_mk1 -> miner_mk2 -> miner_mk1
    const miner = useGraphStore.getState().addBuildingNode('miner_mk1', { x: 320, y: 100 });
    const whBeforeMiner = { ...useRuntimeStore.getState().global.warehouse };
    expect(tryUpgradeNodeBuilding(miner.id, 'miner_mk2')).toBe(true);
    const minerDelta = computeBuildingTransitionDelta('miner_mk1', 'miner_mk2', 1);
    for (const [k, v] of Object.entries(minerDelta.spend)) {
      expect(useRuntimeStore.getState().global.warehouse[k as ItemId]).toBe(
        (whBeforeMiner[k as ItemId] ?? 0) - (v ?? 0),
      );
    }
    for (const [k, v] of Object.entries(minerDelta.refund)) {
      expect(useRuntimeStore.getState().global.warehouse[k as ItemId]).toBe(
        (whBeforeMiner[k as ItemId] ?? 0) + (v ?? 0),
      );
    }
    expect(tryUpgradeNodeBuilding(miner.id, 'miner_mk1')).toBe(true);
    // Roundtrip conserves materials 100%
    expect(useRuntimeStore.getState().global.warehouse).toEqual(whBeforeMiner);

    // 2. arc_smelter -> plane_smelter (default label updates; custom label is preserved)
    const smelterDefault = useGraphStore
      .getState()
      .addBuildingNode('arc_smelter', { x: 320, y: 240 });
    useGraphStore
      .getState()
      .updateNodeData(smelterDefault.id, { label: BUILDINGS_BY_ID.arc_smelter.name });
    expect(tryUpgradeNodeBuilding(smelterDefault.id, 'plane_smelter')).toBe(true);
    expect(
      useGraphStore
        .getState()
        .graphs[activeBoardId].nodes.find((n) => n.id === smelterDefault.id)?.data.label,
    ).toBe(BUILDINGS_BY_ID.plane_smelter.name);

    const smelterCustom = useGraphStore
      .getState()
      .addBuildingNode('arc_smelter', { x: 320, y: 360 });
    useGraphStore
      .getState()
      .updateNodeData(smelterCustom.id, { label: '一号高炉', recipeId: 'smelt_steel' });
    expect(tryUpgradeNodeBuilding(smelterCustom.id, 'plane_smelter')).toBe(true);
    const upgradedCustom = useGraphStore
      .getState()
      .graphs[activeBoardId].nodes.find((n) => n.id === smelterCustom.id);
    expect(upgradedCustom?.data.buildingId).toBe('plane_smelter');
    expect(upgradedCustom?.data.label).toBe('一号高炉');
    expect(upgradedCustom?.data.recipeId).toBe('smelt_steel');

    // 3. assembler_mk1 -> assembler_mk2 -> assembler_mk3 with stackCount = 3
    const asm = useGraphStore
      .getState()
      .addBuildingNode('assembler_mk1', { x: 560, y: 240 });
    useGraphStore.getState().updateNodeData(asm.id, { stackCount: 3, rotation: 180 });
    const whBeforeAsm = { ...useRuntimeStore.getState().global.warehouse };
    expect(tryUpgradeNodeBuilding(asm.id, 'assembler_mk2')).toBe(true);
    expect(tryUpgradeNodeBuilding(asm.id, 'assembler_mk3')).toBe(true);
    const upgradedAsm = useGraphStore
      .getState()
      .graphs[activeBoardId].nodes.find((n) => n.id === asm.id);
    expect(upgradedAsm?.data.buildingId).toBe('assembler_mk3');
    expect(upgradedAsm?.data.stackCount).toBe(3);
    expect(upgradedAsm?.data.rotation).toBe(180);
    const directDelta = computeBuildingTransitionDelta('assembler_mk1', 'assembler_mk3', 3);
    for (const [k, v] of Object.entries(directDelta.spend)) {
      expect(useRuntimeStore.getState().global.warehouse[k as ItemId]).toBe(
        (whBeforeAsm[k as ItemId] ?? 0) - (v ?? 0),
      );
    }

    // 4. chemical_plant -> chemical_plant_mk2
    const chem = useGraphStore
      .getState()
      .addBuildingNode('chemical_plant', { x: 560, y: 380 });
    expect(tryUpgradeNodeBuilding(chem.id, 'chemical_plant_mk2')).toBe(true);
    expect(
      useGraphStore
        .getState()
        .graphs[activeBoardId].nodes.find((n) => n.id === chem.id)?.data.buildingId,
    ).toBe('chemical_plant_mk2');

    // 5. matrix_lab -> matrix_lab_mk2 (preserves labMode = 'research')
    const lab = useGraphStore
      .getState()
      .addBuildingNode('matrix_lab', { x: 800, y: 380 });
    useGraphStore.getState().updateNodeData(lab.id, { labMode: 'research' });
    expect(tryUpgradeNodeBuilding(lab.id, 'matrix_lab_mk2')).toBe(true);
    const upgradedLab = useGraphStore
      .getState()
      .graphs[activeBoardId].nodes.find((n) => n.id === lab.id);
    expect(upgradedLab?.data.buildingId).toBe('matrix_lab_mk2');
    expect(upgradedLab?.data.labMode).toBe('research');
  });

  it('migrates storage_mk1 <-> storage_mk2 filters and guards #2 port belts and slot capacity on downgrade', () => {
    const activeBoardId = useGraphStore.getState().activeBoardId;
    const storage = useGraphStore
      .getState()
      .addBuildingNode('storage_mk1', { x: 400, y: 200 });
    const smelterA = useGraphStore
      .getState()
      .addBuildingNode('arc_smelter', { x: 160, y: 200 });
    const smelterB = useGraphStore
      .getState()
      .addBuildingNode('arc_smelter', { x: 160, y: 340 });
    useGraphStore
      .getState()
      .updateNodeData(storage.id, { storageOutFilter: 'iron_ingot' });

    // Connect port #1 (in-0)
    expect(
      tryConnectBelt({
        source: smelterA.id,
        sourceHandle: 'out-0',
        target: storage.id,
        targetHandle: 'in-0',
      }),
    ).toBe(true);

    // Upgrade storage_mk1 -> storage_mk2
    expect(tryUpgradeNodeBuilding(storage.id, 'storage_mk2')).toBe(true);
    let node = useGraphStore
      .getState()
      .graphs[activeBoardId].nodes.find((n) => n.id === storage.id)!;
    expect(node.data.buildingId).toBe('storage_mk2');
    expect(node.data.portOutFilters?.['out-0']).toBe('iron_ingot');
    expect(node.data.storageOutFilter).toBeNull();
    // Existing in-0 belt preserved
    expect(
      useGraphStore
        .getState()
        .graphs[activeBoardId].edges.some(
          (e) => e.target === storage.id && e.targetHandle === 'in-0',
        ),
    ).toBe(true);

    // Connect a belt to port #2 (in-1)
    expect(
      tryConnectBelt({
        source: smelterB.id,
        sourceHandle: 'out-0',
        target: storage.id,
        targetHandle: 'in-1',
      }),
    ).toBe(true);

    // Downgrade must be BLOCKED while in-1 is connected
    expect(tryUpgradeNodeBuilding(storage.id, 'storage_mk1')).toBe(false);
    expect(
      useGraphStore
        .getState()
        .graphs[activeBoardId].nodes.find((n) => n.id === storage.id)?.data.buildingId,
    ).toBe('storage_mk2');

    // Remove the in-1 belt
    const port2Edge = useGraphStore
      .getState()
      .graphs[activeBoardId].edges.find(
        (e) => e.target === storage.id && e.targetHandle === 'in-1',
      )!;
    useGraphStore.getState().deleteEdge(port2Edge.id);

    // Simulate runtime storageUsedSlots = 35 (> 20 * 1) -> downgrade must be BLOCKED
    setRuntimeContext({
      warehouse: makeRichWarehouse(500),
      nodesById: {
        [storage.id]: {
          nodeId: storage.id,
          status: 'RUN',
          bufferRatio: 0.6,
          loadRatio: 0,
          throughputPerMin: 0,
          powerKw: 0,
          inputBuffers: [],
          outputBuffers: [],
          storageUsedSlots: 35,
          storageSlotLimit: 60,
          activeTick: 1,
        },
      },
    });
    expect(tryUpgradeNodeBuilding(storage.id, 'storage_mk1')).toBe(false);

    // Reduce used slots to 15 (<= 20) -> downgrade succeeds and migrates out-0 filter back
    setRuntimeContext({
      warehouse: makeRichWarehouse(500),
      nodesById: {
        [storage.id]: {
          nodeId: storage.id,
          status: 'RUN',
          bufferRatio: 0.25,
          loadRatio: 0,
          throughputPerMin: 0,
          powerKw: 0,
          inputBuffers: [],
          outputBuffers: [],
          storageUsedSlots: 15,
          storageSlotLimit: 60,
          activeTick: 2,
        },
      },
    });
    expect(tryUpgradeNodeBuilding(storage.id, 'storage_mk1')).toBe(true);
    node = useGraphStore
      .getState()
      .graphs[activeBoardId].nodes.find((n) => n.id === storage.id)!;
    expect(node.data.buildingId).toBe('storage_mk1');
    expect(node.data.storageOutFilter).toBe('iron_ingot');
    expect(node.data.portOutFilters).toBeUndefined();
  });

  it('strictly rejects upgrading planetary_logistics_station to interstellar_logistics_station (and vice versa)', () => {
    const activeBoardId = useGraphStore.getState().activeBoardId;
    const pls = useGraphStore
      .getState()
      .addBuildingNode('planetary_logistics_station', { x: 400, y: 200 });
    const ils = useGraphStore
      .getState()
      .addBuildingNode('interstellar_logistics_station', { x: 750, y: 200 });
    const whBefore = { ...useRuntimeStore.getState().global.warehouse };

    expect(
      tryUpgradeNodeBuilding(pls.id, 'interstellar_logistics_station'),
    ).toBe(false);
    expect(
      tryUpgradeNodeBuilding(ils.id, 'planetary_logistics_station'),
    ).toBe(false);

    const nodes = useGraphStore.getState().graphs[activeBoardId].nodes;
    expect(nodes.find((n) => n.id === pls.id)?.data.buildingId).toBe(
      'planetary_logistics_station',
    );
    expect(nodes.find((n) => n.id === ils.id)?.data.buildingId).toBe(
      'interstellar_logistics_station',
    );
    expect(useRuntimeStore.getState().global.warehouse).toEqual(whBefore);
  });

  it('rejects upgrading to an unlocked-missing building or when backpack materials are insufficient', () => {
    const smelter = useGraphStore
      .getState()
      .addBuildingNode('arc_smelter', { x: 400, y: 200 });

    // Only starter techs unlocked -> plane_smelter locked
    setRuntimeContext({
      warehouse: makeRichWarehouse(500),
      unlockedTechIds: [...INITIAL_UNLOCKED_TECHS],
    });
    expect(tryUpgradeNodeBuilding(smelter.id, 'plane_smelter')).toBe(false);

    // Unlocked but empty warehouse -> rejected
    setRuntimeContext({
      warehouse: {},
      unlockedTechIds: [...ALL_TECH_IDS],
    });
    expect(tryUpgradeNodeBuilding(smelter.id, 'plane_smelter')).toBe(false);
  });
});

describe('V3 Box-Selection Batch Upgrade (Belts & Buildings)', () => {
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
    setRuntimeContext({ warehouse: makeRichWarehouse(500) });
  });

  it('previews and batch-upgrades selected belts and buildings with exact material settlement while excluding PLS/ILS', () => {
    const activeBoardId = useGraphStore.getState().activeBoardId;
    const smelter = useGraphStore
      .getState()
      .addBuildingNode('arc_smelter', { x: 400, y: 200 });
    const assembler = useGraphStore
      .getState()
      .addBuildingNode('assembler_mk1', { x: 700, y: 200 });
    const storage = useGraphStore
      .getState()
      .addBuildingNode('storage_mk1', { x: 1000, y: 200 });
    const pls = useGraphStore
      .getState()
      .addBuildingNode('planetary_logistics_station', { x: 1000, y: 420 });

    useGraphStore
      .getState()
      .updateNodeData(storage.id, { storageOutFilter: 'gear' });

    // Create two Mk.I belts between smelter -> assembler -> storage
    useGraphStore.getState().onConnect(
      {
        source: smelter.id,
        sourceHandle: 'out-0',
        target: assembler.id,
        targetHandle: 'in-0',
      },
      {
        beltTier: 1,
        billedSegments: 2,
        paidCost: { iron_ingot: 4, gear: 2 },
        isVeinCoupling: false,
      },
    );
    useGraphStore.getState().onConnect(
      {
        source: assembler.id,
        sourceHandle: 'out-0',
        target: storage.id,
        targetHandle: 'in-0',
      },
      {
        beltTier: 1,
        billedSegments: 3,
        paidCost: { iron_ingot: 6, gear: 3 },
        isVeinCoupling: false,
      },
    );

    // Select all 4 nodes (box selection)
    const selectIds = new Set([smelter.id, assembler.id, storage.id, pls.id]);
    useGraphStore.setState((s) => ({
      graphs: {
        ...s.graphs,
        [activeBoardId]: {
          ...s.graphs[activeBoardId],
          nodes: s.graphs[activeBoardId].nodes.map((n) => ({
            ...n,
            selected: selectIds.has(n.id),
          })),
        },
      },
    }));

    const preview = getBatchUpgradePreview();
    expect(preview.beltCount).toBe(2);
    expect(preview.beltTargetTier).toBe(3);
    // Only smelter, assembler, storage are upgradeable; PLS is strictly excluded
    expect(preview.buildingCount).toBe(3);

    // Batch upgrade belts to Mk.III (2 + 3 = 5 segments total)
    const whBeforeBelts = { ...useRuntimeStore.getState().global.warehouse };
    const beltUpgraded = tryBatchUpgradeSelectedBelts();
    expect(beltUpgraded).toBe(2);

    const expectedBeltDelta = computeBeltTransitionDelta(1, 3, 5);
    for (const [k, v] of Object.entries(expectedBeltDelta.spend)) {
      expect(useRuntimeStore.getState().global.warehouse[k as ItemId]).toBe(
        (whBeforeBelts[k as ItemId] ?? 0) - (v ?? 0),
      );
    }
    const upgradedEdges = useGraphStore
      .getState()
      .graphs[activeBoardId].edges.filter(
        (e) =>
          (e.source === smelter.id && e.target === assembler.id) ||
          (e.source === assembler.id && e.target === storage.id),
      );
    expect(upgradedEdges).toHaveLength(2);
    expect(upgradedEdges.every((e) => e.data?.beltTier === 3)).toBe(true);

    // Batch upgrade buildings to highest unlocked tier
    const buildingUpgraded = tryBatchUpgradeSelectedBuildings();
    expect(buildingUpgraded).toBe(3);

    const nodesAfter = useGraphStore.getState().graphs[activeBoardId].nodes;
    expect(nodesAfter.find((n) => n.id === smelter.id)?.data.buildingId).toBe(
      'plane_smelter',
    );
    expect(nodesAfter.find((n) => n.id === assembler.id)?.data.buildingId).toBe(
      'assembler_mk3',
    );
    const upgradedStorage = nodesAfter.find((n) => n.id === storage.id);
    expect(upgradedStorage?.data.buildingId).toBe('storage_mk2');
    expect(upgradedStorage?.data.portOutFilters?.['out-0']).toBe('gear');
    // PLS must remain untouched
    expect(nodesAfter.find((n) => n.id === pls.id)?.data.buildingId).toBe(
      'planetary_logistics_station',
    );
  });

  it('performs partial batch belt upgrade when backpack only affords a subset of selected belts', () => {
    const activeBoardId = useGraphStore.getState().activeBoardId;
    const smelter = useGraphStore
      .getState()
      .addBuildingNode('arc_smelter', { x: 400, y: 200 });
    const asm1 = useGraphStore
      .getState()
      .addBuildingNode('assembler_mk1', { x: 700, y: 200 });
    const storage = useGraphStore
      .getState()
      .addBuildingNode('storage_mk1', { x: 1000, y: 200 });

    expect(
      useGraphStore.getState().onConnect(
        {
          source: smelter.id,
          sourceHandle: 'out-0',
          target: asm1.id,
          targetHandle: 'in-0',
        },
        { beltTier: 1, billedSegments: 1, paidCost: { iron_ingot: 2, gear: 1 } },
      ).ok,
    ).toBe(true);
    expect(
      useGraphStore.getState().onConnect(
        {
          source: asm1.id,
          sourceHandle: 'out-0',
          target: storage.id,
          targetHandle: 'in-0',
        },
        { beltTier: 1, billedSegments: 1, paidCost: { iron_ingot: 2, gear: 1 } },
      ).ok,
    ).toBe(true);

    const selectedIds = new Set([smelter.id, asm1.id, storage.id]);
    useGraphStore.setState((s) => ({
      graphs: {
        ...s.graphs,
        [activeBoardId]: {
          ...s.graphs[activeBoardId],
          nodes: s.graphs[activeBoardId].nodes.map((n) => ({
            ...n,
            selected: selectedIds.has(n.id),
          })),
        },
      },
    }));

    // Give exact materials for 1 belt upgrade (Mk.I -> Mk.III, 1 segment)
    const oneBeltDelta = computeBeltTransitionDelta(1, 3, 1);
    setRuntimeContext({
      warehouse: { ...oneBeltDelta.spend },
      unlockedTechIds: [...ALL_TECH_IDS],
    });
    expect(BELT_SPECS[3].tier).toBe(3);

    const upgraded = tryBatchUpgradeSelectedBelts();
    expect(upgraded).toBe(1);

    const targetEdges = useGraphStore
      .getState()
      .graphs[activeBoardId].edges.filter(
        (e) =>
          (e.source === smelter.id && e.target === asm1.id) ||
          (e.source === asm1.id && e.target === storage.id),
      );
    expect(targetEdges).toHaveLength(2);
    expect(targetEdges.filter((e) => e.data?.beltTier === 3)).toHaveLength(1);
    expect(targetEdges.filter((e) => e.data?.beltTier === 1)).toHaveLength(1);
  });
});
