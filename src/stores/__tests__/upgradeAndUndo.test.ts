import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BUILDINGS_BY_ID,
  computeBuildingTransitionDelta,
} from '@/data/buildings';
import {
  BELT_SPECS,
  computeBeltBuildCost,
  computeBeltTransitionDelta,
} from '@/data/belts';
import {
  computeSorterBuildCost,
} from '@/data/sorters';
import type { ItemId } from '@/data/items';
import { INITIAL_UNLOCKED_TECHS, TECH_TREE_LIST, type TechId } from '@/data/techTree';
import type { EngineTelemetrySnapshot, NodeRuntimeMetrics } from '@/engine/protocol';
import { useAuthStore } from '@/stores/useAuthStore';
import {
  computeNodeTotalBuildCost,
  computeSaveSummary,
  useGraphStore,
} from '@/stores/useGraphStore';
import { useRuntimeStore } from '@/stores/useRuntimeStore';
import {
  adjustLogisticsWarpers,
  demolishBoardWithRefund,
  demolishNodeWithRefund,
  enqueueResearchTech,
  getBatchUpgradePreview,
  removeResearchQueueTech,
  reorderResearchQueueTech,
  sanitizeAndRecomputeBlueprint,
  setBackpackItemQuota,
  setNodeProliferatorMode,
  setSplitterInputPriority,
  tryBatchRotateNodes,
  tryBatchUpgradeSelectedBelts,
  tryBatchUpgradeSelectedBuildings,
  tryBatchUpgradeSelectedSorters,
  tryChangeNodeStackCount,
  tryConnectBelt,
  tryConvertEdgeToTunnel,
  tryCopySelectedNodes,
  tryDuplicateNode,
  tryPasteCopiedNodes,
  tryPlaceBlueprint,
  tryPlaceBuilding,
  tryRedoGraphAction,
  tryUndoGraphAction,
  tryUpdateNodeConfig,
  tryUpgradeEdgeBeltTier,
  tryUpgradeEdgeSorterTier,
  tryUpgradeNodeBuilding,
  updateDysonSphereConfig,
} from '@/services/factoryActions';
import {
  CURRENT_SCHEMA_VERSION,
  SAVE_APP_ID,
  migrateAndValidateEnvelope,
} from '@/services/persistence/schema';
import {
  BLUE_GIANT_BOARD_ID,
  LAVA_ACID_BOARD_ID,
  STARTER_BOARD_ID,
  createStarterPlanetWorkspace,
} from '@/data/starterPlanet';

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
    expect(tryPlaceBuilding('wind_turbine', { x: 1020, y: 120 })).toBe(true);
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
      .addBuildingNode('storage_mk1', { x: 2460, y: 200 });
    const smelterA = useGraphStore
      .getState()
      .addBuildingNode('arc_smelter', { x: 2160, y: 200 });
    const smelterB = useGraphStore
      .getState()
      .addBuildingNode('arc_smelter', { x: 2160, y: 360 });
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

    // Connect a belt to port #4 (in-3, only available on storage_mk2 6-in 6-out)
    expect(
      tryConnectBelt({
        source: smelterB.id,
        sourceHandle: 'out-0',
        target: storage.id,
        targetHandle: 'in-3',
      }),
    ).toBe(true);

    // Downgrade must be BLOCKED while in-3 is connected
    expect(tryUpgradeNodeBuilding(storage.id, 'storage_mk1')).toBe(false);
    expect(
      useGraphStore
        .getState()
        .graphs[activeBoardId].nodes.find((n) => n.id === storage.id)?.data.buildingId,
    ).toBe('storage_mk2');

    // Remove the in-3 belt
    const port4Edge = useGraphStore
      .getState()
      .graphs[activeBoardId].edges.find(
        (e) => e.target === storage.id && e.targetHandle === 'in-3',
      )!;
    useGraphStore.getState().deleteEdge(port4Edge.id);

    // Simulate runtime storageUsedSlots = 35 (> 30 * 1) -> downgrade must be BLOCKED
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

    // Reduce used slots to 15 (<= 30) -> downgrade succeeds and preserves out-0..2 filters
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
    expect(node.data.portOutFilters?.['out-0']).toBe('iron_ingot');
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

describe('Security & Economy Fixes: Zero-Segment Belt, Tunnels, Vehicles, Blueprints & Atomic Actions', () => {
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
    useRuntimeStore.getState().resetRuntime();
    setRuntimeContext({ warehouse: makeRichWarehouse(500) });
  });

  it('prevents infinite material exploit on zero-billed-segment belts and syncs all 3 segments of a converted tunnel with single settlement', () => {
    const activeBoardId = useGraphStore.getState().activeBoardId;
    const smelter = useGraphStore
      .getState()
      .addBuildingNode('arc_smelter', { x: 400, y: 200 });
    const assembler = useGraphStore
      .getState()
      .addBuildingNode('assembler_mk1', { x: 800, y: 200 });

    // 1. Standalone zero-billed edge (e.g. from junction split): upgrade/downgrade must NOT mint or charge materials
    expect(
      useGraphStore.getState().onConnect(
        {
          source: smelter.id,
          sourceHandle: 'out-0',
          target: assembler.id,
          targetHandle: 'in-0',
        },
        { beltTier: 1, billedSegments: 0, paidCost: {} },
      ).ok,
    ).toBe(true);

    const zeroEdge = useGraphStore
      .getState()
      .graphs[activeBoardId].edges.find(
        (e) => e.source === smelter.id && e.target === assembler.id,
      )!;
    const whBeforeZero = { ...useRuntimeStore.getState().global.warehouse };

    expect(tryUpgradeEdgeBeltTier(zeroEdge.id, 3)).toBe(true);
    expect(useRuntimeStore.getState().global.warehouse).toEqual(whBeforeZero);
    const zeroUpgraded = useGraphStore
      .getState()
      .graphs[activeBoardId].edges.find((e) => e.id === zeroEdge.id)!;
    expect(zeroUpgraded.data?.beltTier).toBe(3);
    expect(zeroUpgraded.data?.paidCost).toEqual({});

    expect(tryUpgradeEdgeBeltTier(zeroEdge.id, 1)).toBe(true);
    expect(useRuntimeStore.getState().global.warehouse).toEqual(whBeforeZero);

    // 2. Converted underground tunnel: upgrading edgeIn (billedSegments=0) syncs edgeIn/edgeUg/edgeOut & bills edgeUg ONCE
    useGraphStore.getState().deleteEdge(zeroEdge.id);
    expect(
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
          paidCost: computeBeltBuildCost(1, 2),
        },
      ).ok,
    ).toBe(true);
    const paidEdge = useGraphStore
      .getState()
      .graphs[activeBoardId].edges.find(
        (e) => e.source === smelter.id && e.target === assembler.id,
      )!;
    expect(tryConvertEdgeToTunnel(paidEdge.id)).toBe(true);

    const edgesAfterTunnel = useGraphStore.getState().graphs[activeBoardId].edges;
    const edgeIn = edgesAfterTunnel.find((e) => e.source === smelter.id)!;
    const edgeUg = edgesAfterTunnel.find((e) => e.data?.isUnderground)!;
    const edgeOut = edgesAfterTunnel.find((e) => e.target === assembler.id)!;
    expect(edgeIn.data?.billedSegments).toBe(0);
    expect(edgeOut.data?.billedSegments).toBe(0);
    expect(edgeUg.data?.billedSegments).toBe(2);

    const whBeforeTunnelUp = { ...useRuntimeStore.getState().global.warehouse };
    const revBeforeTunnelUp = useGraphStore.getState().revision;
    expect(tryUpgradeEdgeBeltTier(edgeIn.id, 3)).toBe(true);
    // Atomic single revision bump for all 3 segments
    expect(useGraphStore.getState().revision).toBe(revBeforeTunnelUp + 1);

    const expectedDelta = computeBeltTransitionDelta(1, 3, 2);
    for (const [k, v] of Object.entries(expectedDelta.spend)) {
      expect(useRuntimeStore.getState().global.warehouse[k as ItemId]).toBe(
        (whBeforeTunnelUp[k as ItemId] ?? 0) - (v ?? 0),
      );
    }

    const syncedEdges = useGraphStore.getState().graphs[activeBoardId].edges;
    expect(syncedEdges.find((e) => e.id === edgeIn.id)?.data?.beltTier).toBe(3);
    expect(syncedEdges.find((e) => e.id === edgeUg.id)?.data?.beltTier).toBe(3);
    expect(syncedEdges.find((e) => e.id === edgeOut.id)?.data?.beltTier).toBe(3);
    expect(syncedEdges.find((e) => e.id === edgeIn.id)?.data?.paidCost).toEqual({});
    expect(syncedEdges.find((e) => e.id === edgeOut.id)?.data?.paidCost).toEqual({});
    expect(syncedEdges.find((e) => e.id === edgeUg.id)?.data?.paidCost).toEqual(
      computeBeltBuildCost(3, 2),
    );

    // Downgrade via edgeOut returns 100% exact materials
    expect(tryUpgradeEdgeBeltTier(edgeOut.id, 1)).toBe(true);
    expect(useRuntimeStore.getState().global.warehouse).toEqual(whBeforeTunnelUp);
  });

  it('excludes logistics drones/vessels from computeNodeTotalBuildCost to eliminate vehicle duplication/loss', () => {
    const ilsCost = computeNodeTotalBuildCost({
      buildingId: 'interstellar_logistics_station',
      label: 'ILS',
      enabled: true,
      stackCount: 1,
      droneCount: 50,
      vesselCount: 10,
    });
    expect(ilsCost.logistics_drone).toBeUndefined();
    expect(ilsCost.logistics_vessel).toBeUndefined();
    expect(ilsCost).toEqual(BUILDINGS_BY_ID.interstellar_logistics_station.buildCost);
  });

  it('sanitizes forged blueprints, recomputes true node + belt costs, rejects forbidden nodes/half tunnels, and enforces tech locks on placement/paste', () => {
    // 1. Forged zero buildCost + excessive stackCount + loaded drones + internal belt
    const forged = {
      name: 'Forged Free Factory',
      code: 'HACK',
      internalNodes: [
        {
          id: 'n1',
          position: { x: 0, y: 0 },
          data: {
            buildingId: 'arc_smelter',
            label: 'S1',
            enabled: true,
            stackCount: 999,
            recipeId: 'smelt_iron_ingot',
          },
        },
        {
          id: 'n2',
          position: { x: 320, y: 0 },
          data: {
            buildingId: 'planetary_logistics_station',
            label: 'PLS',
            enabled: true,
            stackCount: 1,
            droneCount: 50,
          },
        },
      ],
      internalEdges: [
        {
          id: 'e1',
          source: 'n1',
          sourceHandle: 'out-0',
          target: 'n2',
          targetHandle: 'in-0',
          beltTier: 3,
          billedSegments: 2,
          paidCost: {},
        },
      ],
      inputPorts: [],
      outputPorts: [],
      buildCost: {},
      totalBasePowerKw: 0,
    };

    const sanitized = sanitizeAndRecomputeBlueprint(forged);
    expect(sanitized.ok).toBe(true);
    if (sanitized.ok) {
      expect(sanitized.spec.internalNodes[0].data.stackCount).toBe(64);
      expect(sanitized.spec.internalNodes[1].data.droneCount).toBe(0);
      expect(sanitized.spec.internalEdges[0].paidCost).toEqual(
        computeBeltBuildCost(3, 2),
      );
      expect(sanitized.spec.buildCost.graphene).toBe(2);
      expect(sanitized.spec.buildCost.iron_ingot).toBeGreaterThan(200);
      expect(sanitized.spec.totalBasePowerKw).toBe(
        BUILDINGS_BY_ID.arc_smelter.powerKw * 64 +
          BUILDINGS_BY_ID.planetary_logistics_station.powerKw,
      );
    }

    // 2. Rejects forbidden buildings & unpaired half underground_tunnel
    expect(
      sanitizeAndRecomputeBlueprint({
        ...forged,
        internalNodes: [
          {
            id: 'v1',
            position: { x: 0, y: 0 },
            data: { buildingId: 'ore_vein', label: 'Vein', enabled: true, stackCount: 1 },
          },
        ],
        internalEdges: [],
      }).ok,
    ).toBe(false);

    expect(
      sanitizeAndRecomputeBlueprint({
        ...forged,
        internalNodes: [
          {
            id: 't1',
            position: { x: 0, y: 0 },
            data: {
              buildingId: 'underground_tunnel',
              label: 'Half Tunnel',
              enabled: true,
              stackCount: 1,
              tunnelRole: 'entry',
              tunnelPairId: 'missing-exit',
            },
          },
        ],
        internalEdges: [],
      }).ok,
    ).toBe(false);

    // 3. Tech lock check on tryPlaceBlueprint: starter tech blocks locked buildings & clamps beltTier/stackCount
    setRuntimeContext({
      warehouse: makeRichWarehouse(1000),
      unlockedTechIds: [...INITIAL_UNLOCKED_TECHS],
    });
    if (sanitized.ok) {
      // Contains planetary_logistics_station which is locked under INITIAL_UNLOCKED_TECHS
      expect(tryPlaceBlueprint(sanitized.spec)).toBe(false);
    }

    // Blueprint with only starter buildings but Mk.III belt and stackCount=6 -> clamped to Mk.I and stackCount=1
    const starterBp = sanitizeAndRecomputeBlueprint({
      name: 'Starter Pair',
      code: 'STP',
      internalNodes: [
        {
          id: 's1',
          position: { x: 0, y: 0 },
          data: {
            buildingId: 'arc_smelter',
            label: 'S1',
            enabled: true,
            stackCount: 6,
            recipeId: 'smelt_iron_ingot',
          },
        },
        {
          id: 'a1',
          position: { x: 200, y: 0 },
          data: {
            buildingId: 'assembler_mk1',
            label: 'A1',
            enabled: true,
            stackCount: 4,
            recipeId: 'craft_gear',
          },
        },
      ],
      internalEdges: [
        {
          id: 'ie1',
          source: 's1',
          target: 'a1',
          beltTier: 3,
          billedSegments: 2,
        },
      ],
      inputPorts: [],
      outputPorts: [],
      buildCost: {},
      totalBasePowerKw: 0,
    });
    expect(starterBp.ok).toBe(true);
    if (starterBp.ok) {
      expect(tryPlaceBlueprint(starterBp.spec)).toBe(true);
      const activeBoardId = useGraphStore.getState().activeBoardId;
      const placed = useGraphStore
        .getState()
        .graphs[activeBoardId].nodes.find(
          (n) => n.data.buildingId === 'blueprint_module',
        )!;
      expect(placed.data.blueprint?.internalNodes[0].data.stackCount).toBe(1);
      expect(placed.data.blueprint?.internalEdges[0].beltTier).toBe(1);
      expect(placed.data.blueprint?.buildCost.graphene).toBeUndefined();
    }

    // 4. Duplicate & Paste enforce recipe/photon tech locks
    const receiver = useGraphStore
      .getState()
      .addBuildingNode('ray_receiver', { x: 500, y: 300 });
    useGraphStore.getState().updateNodeData(receiver.id, { receiverMode: 'photon' });
    setRuntimeContext({
      warehouse: makeRichWarehouse(1000),
      unlockedTechIds: ['basic_industry', 'ray_receiver_tech'],
    });
    expect(tryDuplicateNode(receiver.id)).toBe(false);
    useGraphStore.getState().setSelectedNodeId(receiver.id);
    expect(tryCopySelectedNodes()).toBe(true);
    expect(tryPasteCopiedNodes()).toBe(false);
  });

  it('packs internal belt costs & port kinds and unpacks paired underground tunnels with fresh ids/codes', () => {
    const activeBoardId = useGraphStore.getState().activeBoardId;
    const smelter = useGraphStore
      .getState()
      .addBuildingNode('arc_smelter', { x: 200, y: 200 });
    const assembler = useGraphStore
      .getState()
      .addBuildingNode('assembler_mk1', { x: 600, y: 200 });
    useGraphStore.getState().onConnect(
      {
        source: smelter.id,
        sourceHandle: 'out-0',
        target: assembler.id,
        targetHandle: 'in-0',
      },
      { beltTier: 2, billedSegments: 2, paidCost: computeBeltBuildCost(2, 2) },
    );
    const edge = useGraphStore
      .getState()
      .graphs[activeBoardId].edges.find((e) => e.source === smelter.id)!;
    expect(tryConvertEdgeToTunnel(edge.id)).toBe(true);

    const nodesNow = useGraphStore.getState().graphs[activeBoardId].nodes;
    const tunEntry = nodesNow.find(
      (n) => n.data.buildingId === 'underground_tunnel' && n.data.tunnelRole === 'entry',
    )!;
    const tunExit = nodesNow.find(
      (n) => n.data.buildingId === 'underground_tunnel' && n.data.tunnelRole === 'exit',
    )!;

    // Packing half a tunnel must fail
    const halfPack = useGraphStore
      .getState()
      .packNodesToBlueprint([smelter.id, tunEntry.id], 'Half', 'HLF');
    expect(halfPack.ok).toBe(false);

    // Packing complete tunnel pair succeeds and preserves belt cost + port kinds
    const fullPack = useGraphStore
      .getState()
      .packNodesToBlueprint(
        [smelter.id, tunEntry.id, tunExit.id, assembler.id],
        'Full Tunnel Line',
        'FTL',
      );
    expect(fullPack.ok).toBe(true);
    if (fullPack.ok) {
      const spec = fullPack.node.data.blueprint!;
      expect(spec.buildCost.electromagnetic_turbine).toBe(2);
      expect(spec.inputPorts[0]?.kind).toBe('item');

      expect(useGraphStore.getState().unpackBlueprintNode(fullPack.node.id)).toBe(true);
      const afterUnpack = useGraphStore.getState().graphs[activeBoardId];
      const newEntry = afterUnpack.nodes.find(
        (n) => n.data.buildingId === 'underground_tunnel' && n.data.tunnelRole === 'entry',
      )!;
      const newExit = afterUnpack.nodes.find(
        (n) => n.data.buildingId === 'underground_tunnel' && n.data.tunnelRole === 'exit',
      )!;
      expect(newEntry.data.tunnelPairId).toBe(newExit.id);
      expect(newExit.data.tunnelPairId).toBe(newEntry.id);
      const restoredUg = afterUnpack.edges.find((e) => e.data?.isUnderground)!;
      expect(restoredUg.data?.billedSegments).toBe(2);
      expect(restoredUg.data?.paidCost).toEqual(computeBeltBuildCost(2, 2));
    }
  });

  it('refunds incompatible belts on tryUpdateNodeConfig, guards storage shrink capacity, refunds demolished boards, and aggregates galaxy power in computeSaveSummary', () => {
    const activeBoardId = useGraphStore.getState().activeBoardId;
    const smelter = useGraphStore
      .getState()
      .addBuildingNode('arc_smelter', { x: 200, y: 200 });
    const assembler = useGraphStore
      .getState()
      .addBuildingNode('assembler_mk1', { x: 500, y: 200 });

    const beltCost = computeBeltBuildCost(1, 2);
    useGraphStore.getState().onConnect(
      {
        source: smelter.id,
        sourceHandle: 'out-0',
        target: assembler.id,
        targetHandle: 'in-0',
      },
      { beltTier: 1, billedSegments: 2, paidCost: beltCost },
    );

    // Switching smelter from smelt_iron_ingot -> smelt_copper_ingot makes belt to craft_gear incompatible
    const whBeforeConfig = { ...useRuntimeStore.getState().global.warehouse };
    expect(tryUpdateNodeConfig(smelter.id, { recipeId: 'smelt_copper_ingot' })).toBe(true);
    expect(useGraphStore.getState().graphs[activeBoardId].edges).toHaveLength(0);
    expect(useRuntimeStore.getState().global.warehouse.iron_ingot).toBe(
      (whBeforeConfig.iron_ingot ?? 0) + (beltCost.iron_ingot ?? 0),
    );

    // Storage shrink guard when storageUsedSlots > target capacity
    const storage = useGraphStore
      .getState()
      .addBuildingNode('storage_mk1', { x: 800, y: 200 });
    useGraphStore.getState().updateNodeData(storage.id, { stackCount: 3 });
    setRuntimeContext({
      warehouse: makeRichWarehouse(500),
      nodesById: {
        [storage.id]: {
          nodeId: storage.id,
          status: 'RUN',
          bufferRatio: 0.8,
          loadRatio: 0,
          throughputPerMin: 0,
          powerKw: 0,
          inputBuffers: [],
          outputBuffers: [],
          storageUsedSlots: 65,
          storageSlotLimit: 90,
          activeTick: 1,
        },
      },
    });
    expect(tryChangeNodeStackCount(storage.id, 2)).toBe(false);
    expect(
      useGraphStore
        .getState()
        .graphs[activeBoardId].nodes.find((n) => n.id === storage.id)?.data.stackCount,
    ).toBe(3);

    // Board demolition refunds buildings on that board
    const expBoard = useGraphStore.getState().addBoard('测试星');
    useGraphStore.getState().addBuildingNode('wind_turbine', { x: 300, y: 300 });
    const whBeforeDemolishBoard = { ...useRuntimeStore.getState().global.warehouse };
    expect(demolishBoardWithRefund(expBoard.id)).toBe(true);
    expect(useRuntimeStore.getState().global.warehouse.iron_ingot).toBe(
      (whBeforeDemolishBoard.iron_ingot ?? 0) +
        (BUILDINGS_BY_ID.wind_turbine.buildCost.iron_ingot ?? 0),
    );

    // computeSaveSummary aggregates power across all planets in boardsPower
    const summary = computeSaveSummary(
      useGraphStore.getState().boards,
      useGraphStore.getState().graphs,
      {
        ...useRuntimeStore.getState().global,
        powerGenKw: 0,
        powerReqKw: 0,
        boardsPower: {
          'planet-starter': {
            boardId: 'planet-starter',
            powerGenKw: 12000,
            powerReqKw: 8000,
            powerSatisfaction: 1,
            accumulatorStoredKj: 0,
            accumulatorCapacityKj: 0,
            accumulatorNetKw: 0,
          },
          'planet-desert': {
            boardId: 'planet-desert',
            powerGenKw: 5000,
            powerReqKw: 3000,
            powerSatisfaction: 1,
            accumulatorStoredKj: 0,
            accumulatorCapacityKj: 0,
            accumulatorNetKw: 0,
          },
        },
      },
    );
    expect(summary.powerGenMW).toBe(17);
    expect(summary.powerReqMW).toBe(11);
  });

  it('applies optimistic research queue updates, stabilizes 20Hz telemetry array references, resets waveform on board switch, and performs atomic batch rotation + stale undo skipping', () => {
    // Initial/reset selectedNodeId must be null (no dangling pod-icarus)
    expect(useGraphStore.getState().selectedNodeId).toBeNull();

    // Optimistic V4 research queue updates
    setRuntimeContext({
      warehouse: makeRichWarehouse(200),
      unlockedTechIds: ['basic_industry'],
    });
    useRuntimeStore.getState().applyOptimisticResearchQueue([]);
    enqueueResearchTech('thermal_power', 'append');
    expect(useRuntimeStore.getState().global.researchQueue).toEqual(['thermal_power']);
    expect(useRuntimeStore.getState().global.activeTechId).toBe('thermal_power');
    enqueueResearchTech('fluid_optics', 'append');
    expect(useRuntimeStore.getState().global.researchQueue).toEqual([
      'thermal_power',
      'fluid_optics',
    ]);
    reorderResearchQueueTech('fluid_optics', 'top');
    expect(useRuntimeStore.getState().global.researchQueue[0]).toBe('fluid_optics');
    removeResearchQueueTech('fluid_optics');
    expect(useRuntimeStore.getState().global.researchQueue).toEqual(['thermal_power']);

    // 20Hz telemetry reference stability & waveform reset on board switch
    const baseGlobal = useRuntimeStore.getState().global;
    const makeTelemetry = (
      boardId: string,
      sample: number,
    ): EngineTelemetrySnapshot => ({
      tickCount: 1,
      simTimeSec: 1,
      tickRateHz: 60,
      lastTickDurationMs: 1,
      speed: 1,
      activeBoardId: boardId,
      nodes: {},
      edges: {},
      global: {
        ...baseGlobal,
        unlockedTechIds: ['basic_industry'],
        researchQueue: ['thermal_power'],
        waveformSample: sample,
        waveformGenRatio: 1,
      },
    });
    useRuntimeStore.getState().applyTelemetry(makeTelemetry('board-a', 0.7));
    const techsRef1 = useRuntimeStore.getState().global.unlockedTechIds;
    const queueRef1 = useRuntimeStore.getState().global.researchQueue;
    useRuntimeStore.getState().applyTelemetry(makeTelemetry('board-a', 0.8));
    expect(useRuntimeStore.getState().global.unlockedTechIds).toBe(techsRef1);
    expect(useRuntimeStore.getState().global.researchQueue).toBe(queueRef1);

    // Board switch resets old waveform samples
    useRuntimeStore.getState().applyTelemetry(makeTelemetry('board-b', 0.2));
    const wave = useRuntimeStore.getState().waveformHistory;
    expect(wave[wave.length - 1].load).toBe(0.2);
    expect(wave[wave.length - 2].load).toBe(0);

    // Atomic batch rotation bumps revision once & undo skips stale deleted-node snapshots
    const n1 = useGraphStore.getState().addBuildingNode('arc_smelter', { x: 200, y: 200 });
    const n2 = useGraphStore.getState().addBuildingNode('arc_smelter', { x: 400, y: 200 });
    const revBeforeRot = useGraphStore.getState().revision;
    expect(tryBatchRotateNodes([n1.id, n2.id], true)).toBe(2);
    expect(useGraphStore.getState().revision).toBe(revBeforeRot + 1);

    // Delete both rotated nodes -> undo snapshot now affects no surviving nodes and must return false
    useGraphStore.getState().deleteNodesBatch([n1.id, n2.id]);
    expect(tryUndoGraphAction()).toBe(false);
  });
});

describe('V5 Store Actions, Persistence Migration & Blueprint Sanitization', () => {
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
    useRuntimeStore.getState().resetRuntime();
    setRuntimeContext({
      warehouse: { ...makeRichWarehouse(500), space_warper: 100 },
      unlockedTechIds: TECH_TREE_LIST.filter((t) => !t.isInfinite).map((t) => t.id),
    });
  });

  it('executes V5 node actions (proliferatorMode, splitterInputPriority, adjustLogisticsWarpers, backpackQuota, dysonConfig) and infinite tech enqueueing', () => {
    const activeBoardId = useGraphStore.getState().activeBoardId;
    const smelter = useGraphStore.getState().addBuildingNode('arc_smelter', { x: 200, y: 200 });
    const splitter = useGraphStore.getState().addBuildingNode('splitter', { x: 400, y: 200 });
    const ils = useGraphStore
      .getState()
      .addBuildingNode('interstellar_logistics_station', { x: 650, y: 200 });

    // 1. setNodeProliferatorMode & setSplitterInputPriority
    setNodeProliferatorMode(smelter.id, 'speedup');
    setSplitterInputPriority(splitter.id, 'top_priority');
    const nodes = useGraphStore.getState().graphs[activeBoardId].nodes;
    expect(nodes.find((n) => n.id === smelter.id)?.data.proliferatorMode).toBe('speedup');
    expect(nodes.find((n) => n.id === splitter.id)?.data.splitterInputPriority).toBe('top_priority');

    // 2. adjustLogisticsWarpers loads and retrieves space_warper with optimistic updates
    setRuntimeContext({
      warehouse: { ...makeRichWarehouse(500), space_warper: 60 },
      unlockedTechIds: TECH_TREE_LIST.filter((t) => !t.isInfinite).map((t) => t.id),
      nodesById: {
        [ils.id]: {
          nodeId: ils.id,
          status: 'RUN',
          bufferRatio: 0,
          loadRatio: 0,
          throughputPerMin: 0,
          powerKw: -1000,
          inputBuffers: [],
          outputBuffers: [],
          warperCount: 0,
          activeTick: 1,
        },
      },
    });
    expect(adjustLogisticsWarpers(ils.id, 40)).toBe(true);
    expect(useRuntimeStore.getState().global.warehouse.space_warper).toBe(20);
    expect(useRuntimeStore.getState().nodesById[ils.id]?.warperCount).toBe(40);
    expect(adjustLogisticsWarpers(ils.id, 15)).toBe(true);
    expect(useRuntimeStore.getState().global.warehouse.space_warper).toBe(45);
    expect(useRuntimeStore.getState().nodesById[ils.id]?.warperCount).toBe(15);

    // 3. setBackpackItemQuota updates runtime optimistically and clears on null
    setBackpackItemQuota('iron_ingot', 120);
    expect(useRuntimeStore.getState().global.backpackQuotas.iron_ingot).toBe(120);
    setBackpackItemQuota('iron_ingot', null);
    expect(useRuntimeStore.getState().global.backpackQuotas.iron_ingot).toBeUndefined();

    // 4. updateDysonSphereConfig enforces deep_space_expedition lock on >1.0 luminosity, allows 2.4x once unlocked
    const customLayers = useRuntimeStore.getState().global.dysonLayers.map((l) =>
      l.layerIndex === 2 ? { ...l, enabled: true } : l,
    );
    setRuntimeContext({
      warehouse: makeRichWarehouse(200),
      unlockedTechIds: ['basic_industry'],
    });
    updateDysonSphereConfig(customLayers, 2.4);
    expect(useRuntimeStore.getState().global.dysonLuminosityMultiplier).toBe(1);
    expect(useRuntimeStore.getState().global.dysonLayers[1].enabled).toBe(true);

    setRuntimeContext({
      warehouse: makeRichWarehouse(200),
      unlockedTechIds: TECH_TREE_LIST.filter((t) => !t.isInfinite).map((t) => t.id),
    });
    updateDysonSphereConfig(customLayers, 2.4);
    expect(useRuntimeStore.getState().global.dysonLuminosityMultiplier).toBe(2.4);

    // 5. Tier 10 infinite tech enqueueing & computeSaveSummary totalUniverseMatrixUploaded
    useRuntimeStore.getState().applyOptimisticResearchQueue([]);
    enqueueResearchTech('inf_vein_utilization', 'append');
    expect(useRuntimeStore.getState().global.researchQueue).toEqual(['inf_vein_utilization']);

    const summary = computeSaveSummary(
      useGraphStore.getState().boards,
      useGraphStore.getState().graphs,
      {
        ...useRuntimeStore.getState().global,
        totalUniverseMatrixUploaded: 1234.8,
      },
    );
    expect(summary.totalUniverseMatrixUploaded).toBe(1234);

    // 6. Blueprint sanitization zeroes warperCount on ILS while preserving proliferatorMode / splitterInputPriority
    const bpRes = sanitizeAndRecomputeBlueprint({
      name: 'V5 Line',
      code: 'V5L',
      internalNodes: [
        {
          id: 'n1',
          position: { x: 0, y: 0 },
          data: {
            buildingId: 'interstellar_logistics_station',
            label: 'ILS',
            enabled: true,
            stackCount: 1,
            warperCount: 150,
          },
        },
        {
          id: 'n2',
          position: { x: 260, y: 0 },
          data: {
            buildingId: 'splitter',
            label: 'SPL',
            enabled: true,
            stackCount: 1,
            splitterInputPriority: 'bottom_priority',
          },
        },
        {
          id: 'n3',
          position: { x: 520, y: 0 },
          data: {
            buildingId: 'arc_smelter',
            label: 'SML',
            enabled: true,
            stackCount: 1,
            recipeId: 'smelt_iron_ingot',
            proliferatorMode: 'speedup',
          },
        },
      ],
      internalEdges: [],
      inputPorts: [],
      outputPorts: [],
      buildCost: {},
      totalBasePowerKw: 0,
    });
    expect(bpRes.ok).toBe(true);
    if (bpRes.ok) {
      expect(bpRes.spec.internalNodes[0].data.warperCount).toBe(0);
      expect(bpRes.spec.internalNodes[1].data.splitterInputPriority).toBe('bottom_priority');
      expect(bpRes.spec.internalNodes[2].data.proliferatorMode).toBe('speedup');
    }
  });

  it('losslessly migrates legacy V4 solar-system saves to V5 (backfills starSystem, planet-5/6, dysonLayers, infiniteTechLevels, backpackQuotas)', () => {
    const starter = createStarterPlanetWorkspace(2026);
    const legacyV4Envelope = {
      app: SAVE_APP_ID,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      createdAt: 1000,
      updatedAt: 2000,
      payload: {
        boards: starter.boards.map(({ starSystem: _drop, ...rest }) => rest),
        activeBoardId: STARTER_BOARD_ID,
        graphs: starter.graphs,
        engineState: {
          tickCount: 5000,
          simTimeSec: 83.3,
          savedAtMs: 2000,
          speed: 1,
          materials: { iron_ingot: 200 },
          unlockedTechIds: TECH_TREE_LIST.filter((t) => !t.isInfinite).map((t) => t.id),
          activeTechId: null,
          techProgress: {},
          solarSails: 300,
          dysonStructurePoints: 120,
          dysonCellSails: 450,
          nodeStates: {},
        },
      },
    };

    const parsed = migrateAndValidateEnvelope(legacyV4Envelope);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      const payload = parsed.envelope.payload;
      expect(payload.boards.find((b) => b.id === STARTER_BOARD_ID)?.starSystem).toBe('home');
      expect(payload.boards.find((b) => b.id === LAVA_ACID_BOARD_ID)?.starSystem).toBe('volcanic');
      expect(payload.boards.find((b) => b.id === BLUE_GIANT_BOARD_ID)?.starSystem).toBe('blue_giant');
      expect(payload.graphs[LAVA_ACID_BOARD_ID]).toBeDefined();
      expect(payload.graphs[BLUE_GIANT_BOARD_ID]).toBeDefined();
      expect(payload.engineState?.dysonLayers).toHaveLength(4);
      expect(payload.engineState?.dysonLayers?.[0].structurePoints).toBe(120);
      expect(payload.engineState?.dysonLayers?.[0].cellPoints).toBe(450);
      expect(payload.engineState?.dysonLuminosityMultiplier).toBe(1);
      expect(payload.engineState?.infiniteTechLevels).toEqual({});
      expect(payload.engineState?.backpackQuotas).toEqual({});
      expect(payload.engineState?.totalUniverseMatrixUploaded).toBe(0);
      // Legacy researchQueue undefined preserved!
      expect(payload.engineState?.researchQueue).toBeUndefined();
    }
  });

  it('bills endpoint sorters accurately on connect, upgrades/downgrades claws, splits sorters across tunnels, batch-upgrades node claws, and refunds 100% on demolish', () => {
    const activeBoardId = useGraphStore.getState().activeBoardId;
    const smelter = useGraphStore
      .getState()
      .addBuildingNode('arc_smelter', { x: 2200, y: 2000 });
    const assembler = useGraphStore
      .getState()
      .addBuildingNode('assembler_mk1', { x: 2560, y: 2000 });
    const spA = useGraphStore
      .getState()
      .addBuildingNode('splitter', { x: 2200, y: 2220 });
    const spB = useGraphStore
      .getState()
      .addBuildingNode('splitter', { x: 2560, y: 2220 });

    const whStart = { ...useRuntimeStore.getState().global.warehouse };

    // 1. Direct-belt splitter -> splitter mounts 0 sorters (zero circuit_board cost)
    expect(
      tryConnectBelt({
        source: spA.id,
        sourceHandle: 'out-0',
        target: spB.id,
        targetHandle: 'in-0',
      }),
    ).toBe(true);
    const directEdge = useGraphStore
      .getState()
      .graphs[activeBoardId].edges.find((e) => e.source === spA.id)!;
    expect(directEdge.data?.sorterCount).toBe(0);
    expect(directEdge.data?.sorterPaidCost).toEqual({});
    expect(useRuntimeStore.getState().global.warehouse.circuit_board).toBe(
      whStart.circuit_board,
    );

    // 2. Sorter-gated smelter -> assembler mounts 2 Mk.I sorters (2 iron_ingot + 2 circuit_board)
    const whBeforeClawBelt = { ...useRuntimeStore.getState().global.warehouse };
    expect(
      tryConnectBelt({
        source: smelter.id,
        sourceHandle: 'out-0',
        target: assembler.id,
        targetHandle: 'in-0',
      }),
    ).toBe(true);
    const clawEdge = useGraphStore
      .getState()
      .graphs[activeBoardId].edges.find((e) => e.source === smelter.id)!;
    expect(clawEdge.data?.sorterCount).toBe(2);
    expect(clawEdge.data?.sorterTier).toBe(1);
    expect(clawEdge.data?.sorterPaidCost).toEqual(computeSorterBuildCost(1, 2));
    expect(useRuntimeStore.getState().global.warehouse.circuit_board).toBe(
      (whBeforeClawBelt.circuit_board ?? 0) - 2,
    );

    // 3. Upgrade edge sorters Mk.I -> Mk.III -> Mk.I with exact net settlement
    expect(tryUpgradeEdgeSorterTier(clawEdge.id, 3)).toBe(true);
    expect(useRuntimeStore.getState().global.warehouse.electric_motor).toBe(
      (whBeforeClawBelt.electric_motor ?? 0) - 2,
    );
    expect(useRuntimeStore.getState().global.warehouse.electromagnetic_turbine).toBe(
      (whBeforeClawBelt.electromagnetic_turbine ?? 0) - 2,
    );
    expect(tryUpgradeEdgeSorterTier(clawEdge.id, 1)).toBe(true);
    expect(useRuntimeStore.getState().global.warehouse.electric_motor).toBe(
      whBeforeClawBelt.electric_motor,
    );

    // 4. Select assembler node -> batch-upgrade attached port sorters to max unlocked (Mk.IV)
    useGraphStore.getState().setSelectedNodeId(assembler.id);
    const preview = getBatchUpgradePreview();
    expect(preview.sorterEdgeCount).toBe(1);
    expect(preview.sorterUnitCount).toBe(2);
    expect(preview.sorterTargetTier).toBe(4);
    expect(tryBatchUpgradeSelectedSorters()).toBe(1);

    const upgradedClawEdge = useGraphStore
      .getState()
      .graphs[activeBoardId].edges.find((e) => e.id === clawEdge.id)!;
    expect(upgradedClawEdge.data?.sorterTier).toBe(4);
    expect(upgradedClawEdge.data?.sorterPaidCost).toEqual(computeSorterBuildCost(4, 2));

    // 5. Convert 2-sorter edge to underground tunnel -> splits 1 sorter onto edgeIn, 0 on edgeUg, 1 on edgeOut, and demolishing refunds 100%!
    expect(tryConvertEdgeToTunnel(clawEdge.id)).toBe(true);
    const edgesAfterTun = useGraphStore.getState().graphs[activeBoardId].edges;
    const tunEdgeUg = edgesAfterTun.find(
      (e) => e.data?.isUnderground && e.id !== directEdge.id,
    )!;
    const tunEdgeIn = edgesAfterTun.find((e) => e.source === smelter.id)!;
    const tunEdgeOut = edgesAfterTun.find((e) => e.target === assembler.id)!;
    expect(tunEdgeIn.data?.sorterCount).toBe(1);
    expect(tunEdgeUg.data?.sorterCount).toBe(0);
    expect(tunEdgeOut.data?.sorterCount).toBe(1);
    expect(tunEdgeIn.data?.sorterPaidCost).toEqual(computeSorterBuildCost(4, 1));
    expect(tunEdgeOut.data?.sorterPaidCost).toEqual(computeSorterBuildCost(4, 1));

    // Demolishing tunnel entry cascades exit + all 3 edges and restores exact pre-belt warehouse!
    expect(demolishNodeWithRefund(tunEdgeUg.source)).toBe(true);
    expect(useRuntimeStore.getState().global.warehouse).toEqual(whBeforeClawBelt);
  });

  it('renames the home planet board cleanly and includes homePlanetName in SaveSummary', () => {
    const revBefore = useGraphStore.getState().revision;
    expect(useGraphStore.getState().renameHomePlanet('  阿尔法新星  ')).toBe(true);

    const state = useGraphStore.getState();
    const homeBoard = state.boards.find((b) => b.id === STARTER_BOARD_ID);
    expect(homeBoard?.name).toBe('阿尔法新星');
    expect(state.revision).toBe(revBefore + 1);

    const summary = computeSaveSummary(
      state.boards,
      state.graphs,
      useRuntimeStore.getState().global,
    );
    expect(summary.homePlanetName).toBe('阿尔法新星');

    // Empty name is rejected without mutating board name
    expect(useGraphStore.getState().renameHomePlanet('   ')).toBe(false);
    expect(
      useGraphStore.getState().boards.find((b) => b.id === STARTER_BOARD_ID)?.name,
    ).toBe('阿尔法新星');
  });
});
