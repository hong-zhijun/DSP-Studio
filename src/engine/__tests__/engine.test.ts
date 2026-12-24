import { describe, expect, it } from 'vitest';
import {
  BELT_SPECS,
  computeBeltBuildCost,
  computeBeltSegmentsFromLength,
  computeBeltTransitionDelta,
} from '@/data/belts';
import {
  BUILDING_UPGRADE_CHAINS,
  BUILDINGS_BY_ID,
  BUILDINGS_LIST,
  computeBuildingTransitionDelta,
  getBuildingUpgradeChain,
  getNextBuildingTier,
  getPrevBuildingTier,
} from '@/data/buildings';
import {
  BACKPACK_SLOT_LIMIT,
  BUILDING_MATERIAL_IDS,
  ITEMS_BY_ID,
  ITEMS_LIST,
  MINABLE_SOLID_VEIN_IDS,
  PROLIFERATOR_SPECS,
  PUMPABLE_FLUID_VEIN_IDS,
  SOLID_ORE_IDS,
  STORAGE_MK2_SLOTS_PER_STACK,
  calcStorageCapacityMetrics,
  canSingleItemStorageAccept,
  getPrimaryStoredItemId,
  getSingleItemStorageAssignment,
  getStorageSlotsPerStack,
  isConstructionMaterial,
  isMinableSolidVein,
  isPumpableFluidVein,
  type ItemId,
} from '@/data/items';
import { getNodePorts, validateConnection } from '@/data/ports';
import {
  RECIPES_BY_ID,
  RECIPES_LIST,
  getFacilityForBuilding,
  planRecursiveHandCraft,
} from '@/data/recipes';
import {
  SORTER_SPECS,
  getEffectivePortSorterRatePerMin,
} from '@/data/sorters';
import {
  BLUE_GIANT_BOARD_ID,
  CRYO_BOARD_ID,
  DESERT_BOARD_ID,
  GAS_GIANT_BOARD_ID,
  ICE_GIANT_BOARD_ID,
  LAVA_ACID_BOARD_ID,
  SOLAR_SYSTEM_PLANETS,
  STARTER_BOARD_ID,
  createPlanetBoardGraph,
  createStarterPlanetWorkspace,
  ensureUnlockedPlanetBoards,
} from '@/data/starterPlanet';
import {
  MATRIX_ITEM_IDS,
  MAX_RESEARCH_QUEUE,
  TECH_BY_ID,
  TECH_TREE_LIST,
  buildEnqueuedResearchQueue,
  computeTechPrerequisiteChain,
  getBackpackSlotLimit,
  getEffectiveMiningMultiplier,
  getLogisticsBonusMultiplier,
  getLogisticsCarrierMultiplier,
  getMaxBeltStack,
  getMaxBeltTier,
  getMaxSorterTier,
  getMaxUnlockedPlanetSlot,
  getMiningBonusMultiplier,
  getRayTransmissionEfficiency,
  getRequiredTechMatrices,
  getResearchSpeedMultiplier,
  getTechCostForLevel,
  getUnlockedBuildings,
  getUnlockedPlanetSlots,
  getUnlockedRecipes,
  getVeinConsumptionRatio,
  isReceiverPhotonUnlocked,
  isVictoryUnlocked,
  normalizeResearchQueue,
  removeTechAndDependentsFromQueue,
  reorderResearchQueue,
  type TechId,
} from '@/data/techTree';
import type { BlueprintModuleSpec } from '@/types';
import { FixedTimestepEngine } from '../loop';
import type { EngineGraphSnapshot, EngineStateSnapshot } from '../protocol';

function createIronGearChainSnapshot(): EngineGraphSnapshot {
  return {
    activeBoardId: 'b1',
    nodes: [
      {
        id: 'pod',
        boardId: 'b1',
        buildingId: 'landing_pod',
        enabled: true,
        stackCount: 1,
      },
      {
        id: 'vein-fe',
        boardId: 'b1',
        buildingId: 'ore_vein',
        enabled: true,
        stackCount: 1,
        veinResource: 'iron_ore',
        veinPorts: 2,
      },
      {
        id: 'miner',
        boardId: 'b1',
        buildingId: 'miner_mk1',
        enabled: true,
        stackCount: 1,
      },
      {
        id: 'smelter',
        boardId: 'b1',
        buildingId: 'arc_smelter',
        enabled: true,
        stackCount: 1,
        recipeId: 'smelt_iron_ingot',
      },
      {
        id: 'assembler',
        boardId: 'b1',
        buildingId: 'assembler_mk1',
        enabled: true,
        stackCount: 1,
        recipeId: 'craft_gear',
      },
    ],
    edges: [
      {
        id: 'e-vein-miner',
        boardId: 'b1',
        source: 'vein-fe',
        sourceHandle: 'out-0',
        target: 'miner',
        targetHandle: 'in-0',
        beltTier: 1,
      },
      {
        id: 'e-miner-smelter',
        boardId: 'b1',
        source: 'miner',
        sourceHandle: 'out-0',
        target: 'smelter',
        targetHandle: 'in-0',
        beltTier: 1,
      },
      {
        id: 'e-smelter-asm',
        boardId: 'b1',
        source: 'smelter',
        sourceHandle: 'out-0',
        target: 'assembler',
        targetHandle: 'in-0',
        beltTier: 1,
      },
      {
        id: 'e-asm-pod',
        boardId: 'b1',
        source: 'assembler',
        sourceHandle: 'out-0',
        target: 'pod',
        targetHandle: 'in-0',
        beltTier: 1,
      },
    ],
  };
}

function makeEngineState(overrides: Partial<EngineStateSnapshot> = {}): EngineStateSnapshot {
  return {
    tickCount: 0,
    simTimeSec: 0,
    savedAtMs: 0,
    speed: 1,
    materials: {
      iron_ingot: 80,
      copper_ingot: 60,
      stone_brick: 40,
      gear: 30,
      magnetic_coil: 30,
      circuit_board: 30,
    },
    unlockedTechIds: ['basic_industry'],
    activeTechId: 'thermal_power',
    techProgress: {},
    solarSails: 0,
    nodeStates: {},
    ...overrides,
  };
}

describe('FixedTimestepEngine (DSP-Studio V1 Industrial Core)', () => {
  it('advances deterministically at 60Hz, respects speed multipliers, and settles offline delta', () => {
    const engine = new FixedTimestepEngine({ tickRateHz: 60, maxOfflineSteps: 120 });
    engine.initFromSnapshot(createIronGearChainSnapshot(), undefined, 0);

    expect(engine.advanceRealTime(100, () => 0)).toBe(0);
    expect(engine.getTickCount()).toBe(0);

    engine.setSpeed(2);
    expect(engine.advanceRealTime(50, () => 0)).toBe(6);
    expect(engine.getTickCount()).toBe(6);

    const offline = engine.settleOfflineDelta(10_000);
    expect(offline.ticksSimulated).toBe(120);
    expect(offline.clamped).toBe(true);
    expect(engine.getTickCount()).toBe(126);
  });

  it('simulates miner -> smelter -> assembler -> landing_pod and replenishes global building materials', () => {
    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(createIronGearChainSnapshot(), undefined, 1);

    const initialGears = engine.getMaterials().gear;
    // Simulate 40 seconds (2400 ticks)
    for (let i = 0; i < 2400; i++) {
      engine.stepOnce(1 / 60);
    }

    const telemetry = engine.getTelemetrySnapshot();
    expect(telemetry.nodes.miner.status).toBe('RUN');
    expect(telemetry.nodes.smelter.status).toBe('RUN');
    expect(telemetry.nodes.assembler.status).toBe('RUN');
    // Assembler Mk.I is 0.75x => 0.5x craft_gear (2s) produces ~22.5/min (~15 gears in 40s)
    expect(telemetry.nodes.assembler.throughputPerMin).toBeGreaterThan(19);
    expect(engine.getMaterials().gear).toBeGreaterThan(initialGears + 10);
    expect(telemetry.edges['e-smelter-asm'].itemId).toBe('iron_ingot');
    expect(telemetry.edges['e-asm-pod'].itemId).toBe('gear');
  });

  it('fills 3000-unit storage_mk1 at Mk.I Sorter 45/min pace (~66.7 min full) and relieves to 90/min with Mk.II Sorter', () => {
    const storageGraph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'pod', boardId: 'b1', buildingId: 'landing_pod', enabled: true, stackCount: 1 },
        { id: 'v-fe', boardId: 'b1', buildingId: 'ore_vein', enabled: true, stackCount: 1, veinResource: 'iron_ore', veinPorts: 1 },
        { id: 'miner', boardId: 'b1', buildingId: 'miner_mk1', enabled: true, stackCount: 1 },
        { id: 'str', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1, storageSyncMaterials: false },
      ],
      edges: [
        { id: 'e1', boardId: 'b1', source: 'v-fe', sourceHandle: 'out-0', target: 'miner', targetHandle: 'in-0', beltTier: 1, isVeinCoupling: true },
        { id: 'e2', boardId: 'b1', source: 'miner', sourceHandle: 'out-0', target: 'str', targetHandle: 'in-0', beltTier: 1, sorterTier: 1 },
      ],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(storageGraph, undefined, 1);

    // Run 60 seconds (3600 ticks): Mk.I Yellow Claw caps storage intake at 45/min (~45 iron_ore out of 3000 capacity)
    for (let i = 0; i < 3600; i++) {
      engine.stepOnce(1 / 60);
    }

    const telemetry = engine.getTelemetrySnapshot();
    const storedOre = telemetry.nodes.str.storageSummary?.find((s) => s.itemId === 'iron_ore')?.amount ?? 0;
    expect(telemetry.edges.e2.sorterCapPerMin).toBe(45);
    expect(telemetry.edges.e2.sorterBottlenecked).toBe(true);
    expect(telemetry.nodes.str.status).toBe('RUN');
    expect(storedOre).toBeGreaterThan(42);
    expect(storedOre).toBeLessThan(48);
    expect(telemetry.nodes.str.storageUsedSlots).toBe(1);
    expect(telemetry.nodes.str.storageSlotLimit).toBe(30);
    // Smooth fractional bufferRatio: 45 / 3000 = 0.015 (no premature slot-jump!)
    expect(telemetry.nodes.str.bufferRatio).toBeCloseTo(0.015, 2);

    // Upgrade storage claw to Mk.II Green Claw (90/min) -> relieves bottleneck to full 90/min miner rate
    engine.patchGraph(
      'b1',
      storageGraph.nodes,
      storageGraph.edges.map((e) => (e.id === 'e2' ? { ...e, sorterTier: 2 } : e)),
    );
    for (let i = 0; i < 1800; i++) {
      engine.stepOnce(1 / 60);
    }
    const upgradedTel = engine.getTelemetrySnapshot();
    expect(upgradedTel.edges.e2.flowRatePerMin).toBeGreaterThan(85);
    expect(upgradedTel.edges.e2.flowRatePerMin).toBeLessThan(95);
    expect(upgradedTel.nodes.miner.throughputPerMin).toBeGreaterThan(85);
    expect(upgradedTel.nodes.miner.throughputPerMin).toBeLessThan(95);
  });

  it('triggers dual-output backpressure BLOCKED on oil_refinery and resolves deadlock via priority splitter + thermal plant', () => {
    const allUnlocked: TechId[] = TECH_TREE_LIST.map((t) => t.id);

    // 1. Deadlock case: refined_oil drains into storage, but hydrogen has nowhere to go
    const deadlockGraph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'pod', boardId: 'b1', buildingId: 'landing_pod', enabled: true, stackCount: 1 },
        { id: 'v-oil', boardId: 'b1', buildingId: 'ore_vein', enabled: true, stackCount: 1, veinResource: 'crude_oil', veinPorts: 1, veinYieldRate: 45 },
        { id: 'ext', boardId: 'b1', buildingId: 'oil_extractor', enabled: true, stackCount: 1 },
        { id: 'ref', boardId: 'b1', buildingId: 'oil_refinery', enabled: true, stackCount: 1, recipeId: 'refine_plasma' },
        { id: 'str-oil', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 2, storageSyncMaterials: false },
      ],
      edges: [
        { id: 'e1', boardId: 'b1', source: 'v-oil', sourceHandle: 'out-0', target: 'ext', targetHandle: 'in-0', beltTier: 1 },
        { id: 'e2', boardId: 'b1', source: 'ext', sourceHandle: 'out-0', target: 'ref', targetHandle: 'in-0', beltTier: 1 },
        { id: 'e3', boardId: 'b1', source: 'ref', sourceHandle: 'out-0', target: 'str-oil', targetHandle: 'in-0', beltTier: 1 },
      ],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(deadlockGraph, makeEngineState({ unlockedTechIds: allUnlocked }), 1);

    // Run 110 seconds: refine_plasma (8s) outputs 7.5 hydrogen/min -> hydrogen buffer (cap 12) fills in ~96s -> BLOCKED
    for (let i = 0; i < 6600; i++) {
      engine.stepOnce(1 / 60);
    }
    const blockedTelemetry = engine.getTelemetrySnapshot();
    expect(blockedTelemetry.nodes.ref.status).toBe('BLOCKED');

    // 2. Unlock case: attach splitter (top_priority -> dead-end full buffer, overflow -> thermal_power_plant burning hydrogen!)
    const unlockedGraph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        ...deadlockGraph.nodes,
        { id: 'spl', boardId: 'b1', buildingId: 'splitter', enabled: true, stackCount: 1, splitterMode: 'top_priority' },
        { id: 'thm', boardId: 'b1', buildingId: 'thermal_power_plant', enabled: true, stackCount: 1 },
      ],
      edges: [
        ...deadlockGraph.edges,
        { id: 'e4', boardId: 'b1', source: 'ref', sourceHandle: 'out-1', target: 'spl', targetHandle: 'in-0', beltTier: 1 },
        { id: 'e5', boardId: 'b1', source: 'spl', sourceHandle: 'out-1', target: 'thm', targetHandle: 'in-0', beltTier: 1 },
      ],
    };

    engine.patchGraph(unlockedGraph.activeBoardId, unlockedGraph.nodes, unlockedGraph.edges);
    for (let i = 0; i < 600; i++) {
      engine.stepOnce(1 / 60);
    }

    const recovered = engine.getTelemetrySnapshot();
    expect(recovered.nodes.ref.status).toBe('RUN');
    expect(recovered.nodes.thm.status).toBe('RUN');
    expect(recovered.nodes.thm.powerKw).toBeGreaterThan(1000);
  });

  it('burns coal in thermal_power_plant and scales consumer speed proportionally during power brownout', () => {
    const brownoutGraph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        // Only 1 wind turbine (+300 kW), while 2 miners demand 840 kW -> satisfaction = 300/840 (~0.357)
        { id: 'wind', boardId: 'b1', buildingId: 'wind_turbine', enabled: true, stackCount: 1 },
        { id: 'v1', boardId: 'b1', buildingId: 'ore_vein', enabled: true, stackCount: 1, veinResource: 'coal_ore', veinPorts: 2 },
        { id: 'm1', boardId: 'b1', buildingId: 'miner_mk1', enabled: true, stackCount: 1 },
        { id: 'm2', boardId: 'b1', buildingId: 'miner_mk1', enabled: true, stackCount: 1 },
        { id: 'thm', boardId: 'b1', buildingId: 'thermal_power_plant', enabled: true, stackCount: 1 },
      ],
      edges: [
        { id: 'e1', boardId: 'b1', source: 'v1', sourceHandle: 'out-0', target: 'm1', targetHandle: 'in-0', beltTier: 1 },
        { id: 'e2', boardId: 'b1', source: 'v1', sourceHandle: 'out-1', target: 'm2', targetHandle: 'in-0', beltTier: 1 },
      ],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(brownoutGraph, undefined, 1);

    for (let i = 0; i < 120; i++) engine.stepOnce(1 / 60);
    const lowPower = engine.getTelemetrySnapshot();
    expect(lowPower.global.powerSatisfaction).toBeCloseTo(300 / 840, 2);
    expect(lowPower.nodes.m1.status).toBe('LOW_PWR');
    expect(lowPower.nodes.thm.status).toBe('STARVED');
    // 180/m * (300/840) ≈ 64.3/m during brownout
    expect(lowPower.nodes.m1.throughputPerMin).toBeLessThan(75);

    // Connect coal miner m1 to thermal power plant -> thermal plant fires up (+2160 kW), grid recovers to 100%!
    engine.patchGraph('b1', brownoutGraph.nodes, [
      ...brownoutGraph.edges,
      { id: 'e3', boardId: 'b1', source: 'm1', sourceHandle: 'out-0', target: 'thm', targetHandle: 'in-0', beltTier: 1 },
    ]);
    for (let i = 0; i < 300; i++) engine.stepOnce(1 / 60);
    const recovered = engine.getTelemetrySnapshot();
    expect(recovered.nodes.thm.status).toBe('RUN');
    expect(recovered.global.powerSatisfaction).toBe(1);
    expect(recovered.nodes.m1.status).toBe('RUN');
  });

  it('unlocks technology in matrix_lab research mode via belt-fed matrices and emits TECH_UNLOCKED notice', () => {
    const graph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'pod', boardId: 'b1', buildingId: 'landing_pod', enabled: true, stackCount: 1 },
        { id: 'str-blue', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1 },
        { id: 'lab-res', boardId: 'b1', buildingId: 'matrix_lab', enabled: true, stackCount: 2, labMode: 'research' },
      ],
      edges: [
        {
          id: 'e-blue-lab',
          boardId: 'b1',
          source: 'str-blue',
          sourceHandle: 'out-0',
          target: 'lab-res',
          targetHandle: 'in-0',
          beltTier: 1,
        },
      ],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(
      graph,
      makeEngineState({
        activeTechId: 'thermal_power', // costs 120 em_matrix (1.5x early-tier pacing)
        techProgress: {
          thermal_power: { em_matrix: 100, energy_matrix: 0 },
        },
        nodeStates: {
          'str-blue': {
            inputs: {},
            outputs: {},
            storage: { em_matrix: 60 },
          },
          'lab-res': {
            inputs: { 'in-0': { itemId: 'em_matrix', amount: 40 } },
            outputs: {},
          },
        },
      }),
      1,
    );

    // 2 layers consume 8/min = 2/15 per sec -> remaining 20 matrices takes 150s (9000 ticks)
    for (let i = 0; i < 9300; i++) {
      engine.stepOnce(1 / 60);
    }

    const notices = engine.drainTechUnlockNotices();
    expect(notices.some((n) => n.techId === 'thermal_power')).toBe(true);
    expect(engine.getUnlockedTechIds()).toContain('thermal_power');
  });

  it('launches solar sails via em_rail_ejector and harvests wireless power with ray_receiver', () => {
    const allUnlocked: TechId[] = TECH_TREE_LIST.map((t) => t.id);
    const graph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'pod', boardId: 'b1', buildingId: 'landing_pod', enabled: true, stackCount: 1 },
        { id: 'str', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1, storageSyncMaterials: false },
        { id: 'emr', boardId: 'b1', buildingId: 'em_rail_ejector', enabled: true, stackCount: 1 },
        { id: 'ray', boardId: 'b1', buildingId: 'ray_receiver', enabled: true, stackCount: 1 },
      ],
      edges: [
        { id: 'e-sail', boardId: 'b1', source: 'str', sourceHandle: 'out-0', target: 'emr', targetHandle: 'in-0', beltTier: 1 },
      ],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(
      graph,
      makeEngineState({
        unlockedTechIds: allUnlocked,
        nodeStates: {
          str: { inputs: {}, outputs: {}, storage: { solar_sail: 50 } },
        },
      }),
      1,
    );

    // Run 60s -> ejector fires ~10 sails (10/min at 0.5x pace) -> 10 * 36 kW = 360 kW orbit -> ray receiver outputs 80% (~288 kW)
    for (let i = 0; i < 3600; i++) {
      engine.stepOnce(1 / 60);
    }

    const telemetry = engine.getTelemetrySnapshot();
    expect(telemetry.nodes.emr.status).toBe('FIRING');
    expect(engine.getSolarSails()).toBeGreaterThan(8.5);
    expect(telemetry.global.dysonOrbitPowerKw).toBeGreaterThan(300);
    expect(telemetry.global.rayReceivedKw).toBeGreaterThan(240);
    expect(telemetry.nodes.ray.status).toBe('RUN');
  });

  it('executes packed blueprint_module internal subgraphs with real throughput & power rollup', () => {
    const bp: BlueprintModuleSpec = {
      templateId: 'tpl-gear-box',
      name: '铁矿直出齿轮盒',
      code: 'GRB',
      internalNodes: [
        {
          id: 'i-sml',
          position: { x: 0, y: 0 },
          data: {
            buildingId: 'arc_smelter',
            label: '熔炉',
            enabled: true,
            stackCount: 1,
            recipeId: 'smelt_iron_ingot',
          },
        },
        {
          id: 'i-asm',
          position: { x: 260, y: 0 },
          data: {
            buildingId: 'assembler_mk1',
            label: '制造台',
            enabled: true,
            stackCount: 1,
            recipeId: 'craft_gear',
          },
        },
      ],
      internalEdges: [
        {
          id: 'ie-1',
          source: 'i-sml',
          sourceHandle: 'out-0',
          target: 'i-asm',
          targetHandle: 'in-0',
          beltTier: 1,
        },
      ],
      inputPorts: [
        {
          handleId: 'in-0',
          label: '铁矿',
          internalNodeId: 'i-sml',
          internalHandleId: 'in-0',
          itemId: 'iron_ore',
        },
      ],
      outputPorts: [
        {
          handleId: 'out-0',
          label: '齿轮',
          internalNodeId: 'i-asm',
          internalHandleId: 'out-0',
          itemId: 'gear',
        },
      ],
      buildCost: { iron_ingot: 8 },
      totalBasePowerKw: -630,
    };

    const graph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'pod', boardId: 'b1', buildingId: 'landing_pod', enabled: true, stackCount: 1 },
        { id: 'v-fe', boardId: 'b1', buildingId: 'ore_vein', enabled: true, stackCount: 1, veinResource: 'iron_ore', veinPorts: 1 },
        { id: 'miner', boardId: 'b1', buildingId: 'miner_mk1', enabled: true, stackCount: 1 },
        { id: 'bp-1', boardId: 'b1', buildingId: 'blueprint_module', enabled: true, stackCount: 1, blueprint: bp },
      ],
      edges: [
        { id: 'e1', boardId: 'b1', source: 'v-fe', sourceHandle: 'out-0', target: 'miner', targetHandle: 'in-0', beltTier: 1 },
        { id: 'e2', boardId: 'b1', source: 'miner', sourceHandle: 'out-0', target: 'bp-1', targetHandle: 'in-0', beltTier: 1 },
        { id: 'e3', boardId: 'b1', source: 'bp-1', sourceHandle: 'out-0', target: 'pod', targetHandle: 'in-0', beltTier: 1 },
      ],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(graph, undefined, 1);
    const startGear = engine.getMaterials().gear;

    for (let i = 0; i < 2400; i++) engine.stepOnce(1 / 60);
    const telemetry = engine.getTelemetrySnapshot();
    expect(telemetry.nodes['bp-1'].status).toBe('RUN');
    expect(telemetry.nodes['bp-1'].powerKw).toBe(-630);
    expect(telemetry.nodes['bp-1'].throughputPerMin).toBeGreaterThan(18);
    expect(engine.getMaterials().gear).toBeGreaterThan(startGear + 10);
  });

  it('enforces single-port single-belt and vein-to-extractor connection rules', () => {
    const nodes = [
      { id: 'v-fe', data: { buildingId: 'ore_vein' as const, label: '铁矿', enabled: true, stackCount: 1, veinResource: 'iron_ore' as const, veinPorts: 1 } },
      { id: 'v-w', data: { buildingId: 'ore_vein' as const, label: '水源', enabled: true, stackCount: 1, veinResource: 'water' as const, veinPorts: 1 } },
      { id: 'm1', data: { buildingId: 'miner_mk1' as const, label: '矿机', enabled: true, stackCount: 1 } },
      { id: 's1', data: { buildingId: 'arc_smelter' as const, label: '熔炉', enabled: true, stackCount: 1, recipeId: 'smelt_iron_ingot' as const } },
    ];

    // Valid: iron vein -> miner_mk1
    expect(
      validateConnection(
        { source: 'v-fe', sourceHandle: 'out-0', target: 'm1', targetHandle: 'in-0' },
        nodes,
        [],
      ).valid,
    ).toBe(true);

    // Invalid: water vein -> miner_mk1
    expect(
      validateConnection(
        { source: 'v-w', sourceHandle: 'out-0', target: 'm1', targetHandle: 'in-0' },
        nodes,
        [],
      ).valid,
    ).toBe(false);

    // Invalid: iron vein -> smelter directly
    expect(
      validateConnection(
        { source: 'v-fe', sourceHandle: 'out-0', target: 's1', targetHandle: 'in-0' },
        nodes,
        [],
      ).valid,
    ).toBe(false);

    // Invalid: single-port single-belt violated when out-0 already occupied
    expect(
      validateConnection(
        { source: 'v-fe', sourceHandle: 'out-0', target: 'm1', targetHandle: 'in-0' },
        nodes,
        [{ id: 'e1', source: 'v-fe', sourceHandle: 'out-0', target: 'm1', targetHandle: 'in-0' }],
      ).valid,
    ).toBe(false);
  });

  it('supports expanded backpack 20-slot cap, storage_mk1 20-slot/layer & lock limit, hand-mining, craft queue, and storage <-> backpack transfers', () => {
    const graph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'str', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1, storageLimitRatio: 0.25 },
      ],
      edges: [],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(
      graph,
      makeEngineState({
        nodeStates: {
          str: { inputs: {}, outputs: {}, storage: { iron_ingot: 20, copper_ore: 10 } },
        },
      }),
      1,
    );

    // Backpack starts with 6 starter material slots used out of 20; storage contents stay separate until withdrawn
    const initial = engine.getTelemetrySnapshot();
    expect(initial.global.materials.iron_ingot).toBe(80);
    expect(initial.global.backpackUsedSlots).toBe(6);
    expect(initial.global.backpackSlotLimit).toBe(BACKPACK_SLOT_LIMIT);
    expect(BACKPACK_SLOT_LIMIT).toBe(20);
    expect(initial.nodes.str.storageUsedSlots).toBe(2);
    expect(initial.nodes.str.storageSlotLimit).toBe(30);
    expect(initial.nodes.str.storageAutoLimitSlots).toBe(8); // ceil(25% of 30 slots)

    // Withdraw 20 iron_ingot from storage_mk1 into Backpack (merges into existing iron_ingot stack -> still 6 slots!)
    expect(engine.transferStorageToBackpack('str', 'iron_ingot', 20)).toBe(20);
    expect(engine.getTelemetrySnapshot().global.materials.iron_ingot).toBe(100);
    expect(engine.getTelemetrySnapshot().global.backpackUsedSlots).toBe(6);

    // Deposit 50 iron_ingot from Backpack into storage_mk1
    expect(engine.transferBackpackToStorage('str', 'iron_ingot', 50)).toBe(50);
    expect(engine.getTelemetrySnapshot().global.materials.iron_ingot).toBe(50);

    // Hand-mining works for solid ores and rejects fluids
    expect(engine.handMine('iron_ore', 5)).toBe(true);
    expect(engine.handMine('crude_oil', 5)).toBe(false);
    expect(engine.getTelemetrySnapshot().global.warehouse.iron_ore).toBe(5);
    expect(engine.getTelemetrySnapshot().global.backpackUsedSlots).toBe(7);

    // Non-hand-craftable recipes (e.g. matrix_blue, refine_plasma) are rejected
    expect(engine.enqueueCraft('matrix_blue', 1)).toBe(false);
    expect(engine.enqueueCraft('refine_plasma', 1)).toBe(false);

    // Enqueue 3 iron ingots (smelt_iron_ingot: 1 iron_ore -> 1 iron_ingot, vanilla 1.0s each)
    expect(engine.enqueueCraft('smelt_iron_ingot', 3)).toBe(true);
    const afterEnqueue = engine.getTelemetrySnapshot().global;
    expect(afterEnqueue.warehouse.iron_ore).toBe(2); // 5 - 3 reserved
    expect(afterEnqueue.craftQueue.length).toBe(1);
    expect(afterEnqueue.craftQueue[0].totalCount).toBe(3);

    // Step 2.2 seconds (132 ticks): 1 unit completes (2.0s), 2 remaining
    for (let i = 0; i < 132; i++) engine.stepOnce(1 / 60);
    const mid = engine.getTelemetrySnapshot().global;
    expect(mid.materials.iron_ingot).toBe(51);
    expect(mid.craftQueue[0].completedCount).toBe(1);

    // Cancel remaining 2 units -> refunds 2 iron_ore back to Backpack
    expect(engine.cancelCraft(mid.craftQueue[0].id)).toBe(true);
    const afterCancel = engine.getTelemetrySnapshot().global;
    expect(afterCancel.craftQueue.length).toBe(0);
    expect(afterCancel.warehouse.iron_ore).toBe(4);
  });

  it('computes vanilla DSP belt costs, upgrade deltas, and proves Mk.I -> Mk.II throughput bottleneck relief', () => {
    expect(BELT_SPECS[1].ratePerMin).toBe(180);
    expect(BELT_SPECS[2].ratePerMin).toBe(360);
    expect(BELT_SPECS[3].ratePerMin).toBe(900);

    expect(computeBeltSegmentsFromLength(150)).toBe(1);
    expect(computeBeltSegmentsFromLength(320)).toBe(2);
    expect(computeBeltBuildCost(1, 2)).toEqual({ belt_mk1: 2 });

    // Manufactured belt upgrade Mk.I -> Mk.II consumes Mk.II belts and refunds Mk.I belts
    const up12 = computeBeltTransitionDelta(1, 2, 3);
    expect(up12.spend).toEqual({ belt_mk2: 3 });
    expect(up12.refund).toEqual({ belt_mk1: 3 });

    // Upgrade Mk.II -> Mk.III consumes Mk.III belts and refunds Mk.II belts
    const up23 = computeBeltTransitionDelta(2, 3, 2);
    expect(up23.spend).toEqual({ belt_mk3: 2 });
    expect(up23.refund).toEqual({ belt_mk2: 2 });

    // Downgrade Mk.III -> Mk.I consumes Mk.I belts and refunds Mk.III belts
    const down31 = computeBeltTransitionDelta(3, 1, 2);
    expect(down31.spend).toEqual({ belt_mk1: 2 });
    expect(down31.refund).toEqual({ belt_mk3: 2 });

    // Bottleneck verification: 3 miners (540/m) merged via splitters saturate Mk.I (360/m) and clear on Mk.II (720/m)
    const graph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'pod', boardId: 'b1', buildingId: 'landing_pod', enabled: true, stackCount: 1 },
        { id: 'v', boardId: 'b1', buildingId: 'ore_vein', enabled: true, stackCount: 1, veinResource: 'iron_ore', veinPorts: 3 },
        { id: 'm1', boardId: 'b1', buildingId: 'miner_mk1', enabled: true, stackCount: 1 },
        { id: 'm2', boardId: 'b1', buildingId: 'miner_mk1', enabled: true, stackCount: 1 },
        { id: 'm3', boardId: 'b1', buildingId: 'miner_mk1', enabled: true, stackCount: 1 },
        { id: 'sp1', boardId: 'b1', buildingId: 'splitter', enabled: true, stackCount: 1, splitterMode: 'top_priority' },
        { id: 'sp2', boardId: 'b1', buildingId: 'splitter', enabled: true, stackCount: 1, splitterMode: 'top_priority' },
        { id: 'str', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 4 },
      ],
      edges: [
        { id: 'v1', boardId: 'b1', source: 'v', sourceHandle: 'out-0', target: 'm1', targetHandle: 'in-0', beltTier: 1, isVeinCoupling: true },
        { id: 'v2', boardId: 'b1', source: 'v', sourceHandle: 'out-1', target: 'm2', targetHandle: 'in-0', beltTier: 1, isVeinCoupling: true },
        { id: 'v3', boardId: 'b1', source: 'v', sourceHandle: 'out-2', target: 'm3', targetHandle: 'in-0', beltTier: 1, isVeinCoupling: true },
        { id: 'b1', boardId: 'b1', source: 'm1', sourceHandle: 'out-0', target: 'sp1', targetHandle: 'in-0', beltTier: 2 },
        { id: 'b2', boardId: 'b1', source: 'm2', sourceHandle: 'out-0', target: 'sp1', targetHandle: 'in-1', beltTier: 2 },
        { id: 'b3', boardId: 'b1', source: 'sp1', sourceHandle: 'out-0', target: 'sp2', targetHandle: 'in-0', beltTier: 2 },
        { id: 'b4', boardId: 'b1', source: 'm3', sourceHandle: 'out-0', target: 'sp2', targetHandle: 'in-1', beltTier: 2 },
        { id: 'trunk', boardId: 'b1', source: 'sp2', sourceHandle: 'out-0', target: 'str', targetHandle: 'in-0', beltTier: 1, sorterTier: 4 },
      ],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(graph, undefined, 1);
    for (let i = 0; i < 600; i++) engine.stepOnce(1 / 60);

    const mk1Trunk = engine.getTelemetrySnapshot().edges.trunk;
    expect(mk1Trunk.flowRatePerMin).toBeGreaterThan(172);
    expect(mk1Trunk.flowRatePerMin).toBeLessThanOrEqual(181);
    expect(mk1Trunk.utilization).toBeGreaterThan(0.95);

    // Upgrade trunk edge to Mk.II (360/m) -> backed-up buffer drains, then settles to steady 270/m (75% util)
    engine.patchGraph(
      'b1',
      graph.nodes,
      graph.edges.map((e) => (e.id === 'trunk' ? { ...e, beltTier: 2 as const } : e)),
    );
    for (let i = 0; i < 2400; i++) engine.stepOnce(1 / 60);
    const mk2Trunk = engine.getTelemetrySnapshot().edges.trunk;
    expect(mk2Trunk.flowRatePerMin).toBeGreaterThan(260);
    expect(mk2Trunk.flowRatePerMin).toBeLessThan(285);
    expect(mk2Trunk.utilization).toBeCloseTo(270 / 360, 1);
  });

  it('relays cargo through paired underground_tunnel nodes and enforces underground port rules', () => {
    const validationNodes = [
      { id: 'tin', data: { buildingId: 'underground_tunnel' as const, label: '入地', enabled: true, stackCount: 1, tunnelRole: 'entry' as const } },
      { id: 'tout', data: { buildingId: 'underground_tunnel' as const, label: '出地', enabled: true, stackCount: 1, tunnelRole: 'exit' as const } },
      { id: 'sml', data: { buildingId: 'arc_smelter' as const, label: '熔炉', enabled: true, stackCount: 1, recipeId: 'smelt_iron_ingot' as const } },
    ];

    expect(
      validateConnection(
        { source: 'tin', sourceHandle: 'ug-out', target: 'tout', targetHandle: 'ug-in' },
        validationNodes,
        [],
      ).valid,
    ).toBe(true);
    expect(
      validateConnection(
        { source: 'tin', sourceHandle: 'ug-out', target: 'sml', targetHandle: 'in-0' },
        validationNodes,
        [],
      ).valid,
    ).toBe(false);

    const tunnelGraph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'pod', boardId: 'b1', buildingId: 'landing_pod', enabled: true, stackCount: 1 },
        { id: 'v', boardId: 'b1', buildingId: 'ore_vein', enabled: true, stackCount: 1, veinResource: 'iron_ore', veinPorts: 1 },
        { id: 'm', boardId: 'b1', buildingId: 'miner_mk1', enabled: true, stackCount: 1 },
        { id: 'tin', boardId: 'b1', buildingId: 'underground_tunnel', enabled: true, stackCount: 1, tunnelRole: 'entry' },
        { id: 'tout', boardId: 'b1', buildingId: 'underground_tunnel', enabled: true, stackCount: 1, tunnelRole: 'exit' },
        { id: 'str', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1 },
      ],
      edges: [
        { id: 'e0', boardId: 'b1', source: 'v', sourceHandle: 'out-0', target: 'm', targetHandle: 'in-0', beltTier: 1, isVeinCoupling: true },
        { id: 'e1', boardId: 'b1', source: 'm', sourceHandle: 'out-0', target: 'tin', targetHandle: 'in-0', beltTier: 1 },
        { id: 'e-ug', boardId: 'b1', source: 'tin', sourceHandle: 'ug-out', target: 'tout', targetHandle: 'ug-in', beltTier: 1, isUnderground: true },
        { id: 'e2', boardId: 'b1', source: 'tout', sourceHandle: 'out-0', target: 'str', targetHandle: 'in-0', beltTier: 1, sorterTier: 2 },
      ],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(tunnelGraph, undefined, 1);
    for (let i = 0; i < 600; i++) engine.stepOnce(1 / 60);

    const tel = engine.getTelemetrySnapshot();
    expect(tel.nodes.tin.status).toBe('SYNC');
    expect(tel.nodes.tout.status).toBe('SYNC');
    expect(tel.edges['e-ug'].itemId).toBe('iron_ore');
    expect(tel.edges['e-ug'].flowRatePerMin).toBeGreaterThan(82);
    const stored = tel.nodes.str.storageSummary?.find((s) => s.itemId === 'iron_ore')?.amount ?? 0;
    expect(stored).toBeGreaterThan(12);
  });

  it('merges multiple miners directly onto one main belt via belt_junction with vanilla straight-first priority', () => {
    const mergeGraph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'pod', boardId: 'b1', buildingId: 'landing_pod', enabled: true, stackCount: 1 },
        { id: 'v', boardId: 'b1', buildingId: 'ore_vein', enabled: true, stackCount: 1, veinResource: 'iron_ore', veinPorts: 2 },
        { id: 'm1', boardId: 'b1', buildingId: 'miner_mk1', enabled: true, stackCount: 1 },
        { id: 'm2', boardId: 'b1', buildingId: 'miner_mk1', enabled: true, stackCount: 1 },
        { id: 'jnc', boardId: 'b1', buildingId: 'belt_junction', enabled: true, stackCount: 1 },
        { id: 'str', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 2 },
      ],
      edges: [
        { id: 'v1', boardId: 'b1', source: 'v', sourceHandle: 'out-0', target: 'm1', targetHandle: 'in-0', beltTier: 1, isVeinCoupling: true },
        { id: 'v2', boardId: 'b1', source: 'v', sourceHandle: 'out-1', target: 'm2', targetHandle: 'in-0', beltTier: 1, isVeinCoupling: true },
        { id: 'e-main', boardId: 'b1', source: 'm1', sourceHandle: 'out-0', target: 'jnc', targetHandle: 'in-0', beltTier: 1 },
        { id: 'e-side', boardId: 'b1', source: 'm2', sourceHandle: 'out-0', target: 'jnc', targetHandle: 'in-1', beltTier: 1 },
        { id: 'e-out', boardId: 'b1', source: 'jnc', sourceHandle: 'out-0', target: 'str', targetHandle: 'in-0', beltTier: 1, sorterTier: 3 },
      ],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(mergeGraph, undefined, 1);
    for (let i = 0; i < 600; i++) engine.stepOnce(1 / 60);

    const tel = engine.getTelemetrySnapshot();
    expect(tel.nodes.jnc.status).toBe('SYNC');
    // 2 miners (90 + 90 = 180/m) saturate a single Mk.I yellow belt cleanly!
    expect(tel.edges['e-out'].flowRatePerMin).toBeGreaterThan(172);
    expect(tel.edges['e-out'].flowRatePerMin).toBeLessThanOrEqual(181);
  });

  it('does not run offline catch-up production when reopening a saved state after tab close', () => {
    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    const savedState = makeEngineState({
      tickCount: 500,
      simTimeSec: 8.33,
      savedAtMs: 1_000_000,
    });

    // Simulate reopening tab 10 minutes (600,000 ms) later
    const settlement = engine.initFromSnapshot(
      createIronGearChainSnapshot(),
      savedState,
      1,
      1_600_000,
    );

    expect(settlement).toBeNull();
    expect(engine.getTickCount()).toBe(500);
    expect(engine.getMaterials().gear).toBe(30);
  });

  it('enforces explicit storageOutFilter on storage_mk1 (ports, strict emission, recipe-switch block, and null fallback)', () => {
    // 1. Port contract & validateConnection rules
    const filteredStorageNode = {
      id: 'str-src',
      data: {
        buildingId: 'storage_mk1' as const,
        label: '出仓过滤仓',
        enabled: true,
        stackCount: 1,
        storageOutFilter: 'iron_ore' as const,
      },
    };
    const ports = getNodePorts(filteredStorageNode.data);
    const outPort = ports.outputs.find((p) => p.id === 'out-0');
    expect(outPort?.itemId).toBe('iron_ore');
    expect(outPort?.label).toContain('铁矿');

    const validationNodes = [
      filteredStorageNode,
      {
        id: 'sml-fe',
        data: {
          buildingId: 'arc_smelter' as const,
          label: '铁熔炉',
          enabled: true,
          stackCount: 1,
          recipeId: 'smelt_iron_ingot' as const,
        },
      },
      {
        id: 'sml-cu',
        data: {
          buildingId: 'arc_smelter' as const,
          label: '铜熔炉',
          enabled: true,
          stackCount: 1,
          recipeId: 'smelt_copper_ingot' as const,
        },
      },
      {
        id: 'spl',
        data: {
          buildingId: 'splitter' as const,
          label: '分流器',
          enabled: true,
          stackCount: 1,
        },
      },
    ];

    // Matching concrete target: allowed
    expect(
      validateConnection(
        { source: 'str-src', sourceHandle: 'out-0', target: 'sml-fe', targetHandle: 'in-0' },
        validationNodes,
        [],
      ).valid,
    ).toBe(true);
    // Generic target (splitter): allowed
    expect(
      validateConnection(
        { source: 'str-src', sourceHandle: 'out-0', target: 'spl', targetHandle: 'in-0' },
        validationNodes,
        [],
      ).valid,
    ).toBe(true);
    // Mismatched concrete target (copper smelter): rejected
    expect(
      validateConnection(
        { source: 'str-src', sourceHandle: 'out-0', target: 'sml-cu', targetHandle: 'in-0' },
        validationNodes,
        [],
      ).valid,
    ).toBe(false);

    // 2. Mixed storage feeding a generic downstream storage: strictly emits only iron_ore, never leaks copper_ore
    const genericGraph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'pod', boardId: 'b1', buildingId: 'landing_pod', enabled: true, stackCount: 1 },
        {
          id: 'src',
          boardId: 'b1',
          buildingId: 'storage_mk1',
          enabled: true,
          stackCount: 1,
          storageSyncMaterials: false,
          storageOutFilter: 'iron_ore',
        },
        {
          id: 'dst',
          boardId: 'b1',
          buildingId: 'storage_mk1',
          enabled: true,
          stackCount: 1,
          storageSyncMaterials: false,
        },
      ],
      edges: [
        {
          id: 'e-generic',
          boardId: 'b1',
          source: 'src',
          sourceHandle: 'out-0',
          target: 'dst',
          targetHandle: 'in-0',
          beltTier: 1,
        },
      ],
    };

    const genericEngine = new FixedTimestepEngine({ tickRateHz: 60 });
    genericEngine.initFromSnapshot(
      genericGraph,
      makeEngineState({
        nodeStates: {
          src: { inputs: {}, outputs: {}, storage: { iron_ore: 5, copper_ore: 20 } },
        },
      }),
      1,
    );

    // Run 8 seconds (480 ticks): Mk.I claw (45/m = 0.75/s) moves all 5 iron_ore, 20 copper_ore stay untouched
    for (let i = 0; i < 480; i++) genericEngine.stepOnce(1 / 60);

    const genericTel = genericEngine.getTelemetrySnapshot();
    const srcCopper =
      genericTel.nodes.src.storageSummary?.find((s) => s.itemId === 'copper_ore')?.amount ?? 0;
    const srcIron =
      genericTel.nodes.src.storageSummary?.find((s) => s.itemId === 'iron_ore')?.amount ?? 0;
    const dstIron =
      genericTel.nodes.dst.storageSummary?.find((s) => s.itemId === 'iron_ore')?.amount ?? 0;
    const dstCopper =
      genericTel.nodes.dst.storageSummary?.find((s) => s.itemId === 'copper_ore')?.amount ?? 0;

    expect(srcIron).toBe(0);
    expect(srcCopper).toBe(20);
    expect(dstIron).toBe(5);
    expect(dstCopper).toBe(0);
    expect(genericTel.edges['e-generic'].active).toBe(false);
    expect(genericTel.edges['e-generic'].blocked).toBe(false);

    // 3. Downstream recipe switches mid-run from smelt_iron_ingot -> smelt_copper_ingot:
    //    Strict filter must block the belt and never leak copper_ore; clearing filter to null restores auto-match!
    const recipeSwitchGraph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'pod', boardId: 'b1', buildingId: 'landing_pod', enabled: true, stackCount: 1 },
        {
          id: 'src',
          boardId: 'b1',
          buildingId: 'storage_mk1',
          enabled: true,
          stackCount: 1,
          storageSyncMaterials: false,
          storageOutFilter: 'iron_ore',
        },
        {
          id: 'sml',
          boardId: 'b1',
          buildingId: 'arc_smelter',
          enabled: true,
          stackCount: 1,
          recipeId: 'smelt_iron_ingot',
        },
      ],
      edges: [
        {
          id: 'e-feed',
          boardId: 'b1',
          source: 'src',
          sourceHandle: 'out-0',
          target: 'sml',
          targetHandle: 'in-0',
          beltTier: 1,
        },
      ],
    };

    const switchEngine = new FixedTimestepEngine({ tickRateHz: 60 });
    switchEngine.initFromSnapshot(
      recipeSwitchGraph,
      makeEngineState({
        nodeStates: {
          src: { inputs: {}, outputs: {}, storage: { iron_ore: 20, copper_ore: 20 } },
        },
      }),
      1,
    );

    // Feed a little iron_ore first
    for (let i = 0; i < 60; i++) switchEngine.stepOnce(1 / 60);
    const beforeSwitch = switchEngine.getTelemetrySnapshot();
    expect(beforeSwitch.nodes.src.storageSummary?.find((s) => s.itemId === 'copper_ore')?.amount).toBe(20);

    // Switch smelter recipe to smelt_copper_ingot (in-0 now wants copper_ore, rejects iron_ore)
    switchEngine.patchGraph(
      'b1',
      recipeSwitchGraph.nodes.map((n) =>
        n.id === 'sml' ? { ...n, recipeId: 'smelt_copper_ingot' as const } : n,
      ),
      recipeSwitchGraph.edges,
    );

    for (let i = 0; i < 120; i++) switchEngine.stepOnce(1 / 60);
    const blockedTel = switchEngine.getTelemetrySnapshot();
    expect(blockedTel.edges['e-feed'].active).toBe(false);
    expect(blockedTel.edges['e-feed'].blocked).toBe(true);
    expect(blockedTel.nodes.src.storageSummary?.find((s) => s.itemId === 'copper_ore')?.amount).toBe(20);

    // Clear storageOutFilter to null -> legacy auto-match fallback resumes and feeds copper_ore
    switchEngine.patchGraph(
      'b1',
      recipeSwitchGraph.nodes.map((n) => {
        if (n.id === 'sml') return { ...n, recipeId: 'smelt_copper_ingot' as const };
        if (n.id === 'src') return { ...n, storageOutFilter: null };
        return n;
      }),
      recipeSwitchGraph.edges,
    );

    for (let i = 0; i < 120; i++) switchEngine.stepOnce(1 / 60);
    const fallbackTel = switchEngine.getTelemetrySnapshot();
    expect(fallbackTel.edges['e-feed'].blocked).toBe(false);
    expect(fallbackTel.edges['e-feed'].itemId).toBe('copper_ore');
    expect(
      fallbackTel.nodes.src.storageSummary?.find((s) => s.itemId === 'copper_ore')?.amount ?? 20,
    ).toBeLessThan(20);
  });
});

describe('FixedTimestepEngine (DSP-Studio V2 Interstellar & Dyson Shell)', () => {
  const allTechs: TechId[] = TECH_TREE_LIST.map((t) => t.id);

  it('defines complete V2/V3/V5/V6 + manufactured building data tables (126 items, 44 buildings, 120 recipes, 42 techs, 7 planets)', () => {
    expect(ITEMS_LIST.length).toBe(126);
    expect(BUILDING_MATERIAL_IDS.length).toBe(16);
    expect(SOLID_ORE_IDS).toEqual(
      expect.arrayContaining([
        'silicon_ore',
        'titanium_ore',
        'fire_ice',
        'kimberlite_ore',
        'fractal_silicon',
        'optical_grating_crystal',
        'spiniform_stalagmite_crystal',
        'unipolar_magnet',
      ]),
    );
    expect(MINABLE_SOLID_VEIN_IDS).toContain('organic_crystal');
    expect(PUMPABLE_FLUID_VEIN_IDS).toEqual(['water', 'sulfuric_acid']);

    // 21 V1 + 12 V2 + 5 V3 + 2 V5 + 3 V6 buildings/terrain = 43
    expect(BUILDINGS_LIST.length).toBe(44);
    expect(BUILDINGS_BY_ID.plane_smelter.speedMultiplier).toBe(2);
    expect(BUILDINGS_BY_ID.assembler_mk3.speedMultiplier).toBe(1.5);
    expect(BUILDINGS_BY_ID.chemical_plant_mk2.speedMultiplier).toBe(2);
    expect(BUILDINGS_BY_ID.matrix_lab_mk2.speedMultiplier).toBe(2);
    expect(getFacilityForBuilding('plane_smelter')).toBe('arc_smelter');
    expect(getFacilityForBuilding('assembler_mk3')).toBe('assembler');
    expect(getFacilityForBuilding('chemical_plant_mk2')).toBe('chemical_plant');
    expect(getFacilityForBuilding('particle_collider')).toBe('particle_collider');
    expect(getFacilityForBuilding('matrix_lab_mk2')).toBe('matrix_lab');

    // 75 industrial/matrix recipes + 44 manufactured building/belt/sorter recipes = 119
    expect(RECIPES_LIST.length).toBe(120);
    // 12 V1 + 12 V2 + 8 V3 + 10 V5 techs = 42
    expect(TECH_TREE_LIST.length).toBe(42);

    expect(getMaxUnlockedPlanetSlot(['basic_industry'])).toBe(1);
    expect(getMaxUnlockedPlanetSlot(['basic_industry', 'planetary_exploration_1'])).toBe(2);
    expect(getMaxUnlockedPlanetSlot(['basic_industry', 'interstellar_logistics'])).toBe(3);
    expect(getMaxUnlockedPlanetSlot(['basic_industry', 'gas_giant_harvest'])).toBe(4);
    expect(getMaxUnlockedPlanetSlot(['basic_industry', 'space_warper_systems'])).toBe(5);
    expect(getMaxUnlockedPlanetSlot(['basic_industry', 'deep_space_expedition'])).toBe(6);

    expect(getBackpackSlotLimit(['basic_industry'])).toBe(20);
    expect(getBackpackSlotLimit(['basic_industry', 'planetary_logistics'])).toBe(32);
    expect(getBackpackSlotLimit(['basic_industry', 'plane_hyper_industry'])).toBe(48);

    // Fixed 7-planet templates & progressive unlock generation
    expect(SOLAR_SYSTEM_PLANETS.length).toBe(7);
    const starter = createStarterPlanetWorkspace(2026);
    const expanded = ensureUnlockedPlanetBoards(
      starter.boards,
      starter.graphs,
      allTechs,
      2026,
    );
    expect(expanded.boards.length).toBe(7);
    expect(expanded.addedBoardIds).toEqual([
      DESERT_BOARD_ID,
      CRYO_BOARD_ID,
      GAS_GIANT_BOARD_ID,
      LAVA_ACID_BOARD_ID,
      BLUE_GIANT_BOARD_ID,
      ICE_GIANT_BOARD_ID,
    ]);

    const desertGraph = createPlanetBoardGraph(2, 100);
    const desertRes = desertGraph.nodes.map((n) => n.data.veinResource);
    expect(desertRes.filter((r) => r === 'silicon_ore').length).toBe(3);
    expect(desertRes.filter((r) => r === 'titanium_ore').length).toBe(3);
    expect(desertRes.includes('water')).toBe(false);
    expect(desertRes.includes('crude_oil')).toBe(false);

    const cryoGraph = createPlanetBoardGraph(3, 100);
    const cryoRes = cryoGraph.nodes.map((n) => n.data.veinResource);
    expect(cryoRes.filter((r) => r === 'fire_ice').length).toBe(2);
    expect(cryoRes.filter((r) => r === 'kimberlite_ore').length).toBe(2);
    expect(cryoRes.filter((r) => r === 'water').length).toBe(1);

    const gasGraph = createPlanetBoardGraph(4, 100);
    expect(gasGraph.nodes.length).toBe(6);
    expect(gasGraph.nodes.every((n) => n.data.veinResource === 'deuterium')).toBe(true);
  });

  it('validates V2 building ports (miner_mk2, orbital_collector, fluid_tank, fractionator, exchanger, 4-color lab)', () => {
    const nodes = [
      { id: 'v-ti', data: { buildingId: 'ore_vein' as const, label: '钛矿', enabled: true, stackCount: 1, veinResource: 'titanium_ore' as const, veinPorts: 1 } },
      { id: 'v-orb', data: { buildingId: 'ore_vein' as const, label: '气巨轨道', enabled: true, stackCount: 1, veinResource: 'deuterium' as const, veinPorts: 1 } },
      { id: 'mn2', data: { buildingId: 'miner_mk2' as const, label: '大型采矿机', enabled: true, stackCount: 1 } },
      { id: 'orb', data: { buildingId: 'orbital_collector' as const, label: '轨道采集器', enabled: true, stackCount: 1 } },
      { id: 'tnk', data: { buildingId: 'fluid_tank' as const, label: '储液罐', enabled: true, stackCount: 1 } },
      { id: 'sml', data: { buildingId: 'plane_smelter' as const, label: '位面熔炉', enabled: true, stackCount: 1, recipeId: 'smelt_titanium_ingot' as const } },
      { id: 'frc', data: { buildingId: 'fractionator' as const, label: '分馏塔', enabled: true, stackCount: 1 } },
      { id: 'exc', data: { buildingId: 'energy_exchanger' as const, label: '能量枢纽', enabled: true, stackCount: 1, exchangerMode: 'charge' as const } },
      { id: 'lab', data: { buildingId: 'matrix_lab' as const, label: '研究站', enabled: true, stackCount: 1, labMode: 'research' as const } },
    ];

    expect(validateConnection({ source: 'v-ti', sourceHandle: 'out-0', target: 'mn2', targetHandle: 'in-0' }, nodes, []).valid).toBe(true);
    expect(validateConnection({ source: 'v-orb', sourceHandle: 'out-0', target: 'mn2', targetHandle: 'in-0' }, nodes, []).valid).toBe(false);
    expect(validateConnection({ source: 'v-orb', sourceHandle: 'out-0', target: 'orb', targetHandle: 'in-0' }, nodes, []).valid).toBe(true);
    expect(validateConnection({ source: 'v-ti', sourceHandle: 'out-0', target: 'orb', targetHandle: 'in-0' }, nodes, []).valid).toBe(false);

    // Fluid tank accepts fluid (hydrogen from orbital_collector) and rejects solid (titanium_ingot from smelter)
    expect(validateConnection({ source: 'orb', sourceHandle: 'out-0', target: 'tnk', targetHandle: 'in-0' }, nodes, []).valid).toBe(true);
    expect(validateConnection({ source: 'sml', sourceHandle: 'out-0', target: 'tnk', targetHandle: 'in-0' }, nodes, []).valid).toBe(false);

    // Fractionator accepts hydrogen from orbital_collector out-0, rejects deuterium from out-1
    expect(validateConnection({ source: 'orb', sourceHandle: 'out-0', target: 'frc', targetHandle: 'in-0' }, nodes, []).valid).toBe(true);
    expect(validateConnection({ source: 'orb', sourceHandle: 'out-1', target: 'frc', targetHandle: 'in-0' }, nodes, []).valid).toBe(false);

    // Exchanger charge ports & 4-color lab ports
    const excPorts = getNodePorts(nodes[7].data);
    expect(excPorts.inputs[0].itemId).toBe('accumulator');
    expect(excPorts.outputs[0].itemId).toBe('accumulator_full');

    const labPorts = getNodePorts(nodes[8].data);
    expect(labPorts.inputs).toHaveLength(6);
    expect(labPorts.inputs.every((p) => p.kind === 'matrix' && p.itemId === undefined)).toBe(true);

    // Research lab accepts any matrix color on any input handle (in-0..in-5), rejects non-matrix items & fluids
    const labTestNodes = [
      ...nodes,
      { id: 'craft-red', data: { buildingId: 'matrix_lab' as const, label: '红糖制造', enabled: true, stackCount: 1, labMode: 'craft' as const, recipeId: 'matrix_red' as const } },
      { id: 'craft-white', data: { buildingId: 'matrix_lab' as const, label: '白糖制造', enabled: true, stackCount: 1, labMode: 'craft' as const, recipeId: 'matrix_white' as const } },
    ];
    expect(validateConnection({ source: 'craft-red', sourceHandle: 'out-0', target: 'lab', targetHandle: 'in-0' }, labTestNodes, []).valid).toBe(true);
    expect(validateConnection({ source: 'craft-white', sourceHandle: 'out-0', target: 'lab', targetHandle: 'in-0' }, labTestNodes, []).valid).toBe(true);
    expect(validateConnection({ source: 'craft-red', sourceHandle: 'out-0', target: 'lab', targetHandle: 'in-5' }, labTestNodes, []).valid).toBe(true);
    expect(validateConnection({ source: 'sml', sourceHandle: 'out-0', target: 'lab', targetHandle: 'in-0' }, labTestNodes, []).valid).toBe(false);
    expect(validateConnection({ source: 'orb', sourceHandle: 'out-0', target: 'lab', targetHandle: 'in-0' }, labTestNodes, []).valid).toBe(false);
  });

  it('simulates per-planet independent power grids, solar multipliers, and accumulator peak shaving', () => {
    const graph: EngineGraphSnapshot = {
      activeBoardId: STARTER_BOARD_ID,
      boards: [
        { id: STARTER_BOARD_ID, planetKind: 'terrestrial', solarMultiplier: 1.0 },
        { id: DESERT_BOARD_ID, planetKind: 'terrestrial', solarMultiplier: 1.3 },
      ],
      nodes: [
        // Starter planet: 1 wind (+300 kW) vs 1 miner (-420 kW) -> brownout, plus 1 accumulator
        { id: 'w1', boardId: STARTER_BOARD_ID, buildingId: 'wind_turbine', enabled: true, stackCount: 1 },
        { id: 'v1', boardId: STARTER_BOARD_ID, buildingId: 'ore_vein', enabled: true, stackCount: 1, veinResource: 'iron_ore', veinPorts: 1 },
        { id: 'm1', boardId: STARTER_BOARD_ID, buildingId: 'miner_mk1', enabled: true, stackCount: 1 },
        { id: 'str1', boardId: STARTER_BOARD_ID, buildingId: 'storage_mk1', enabled: true, stackCount: 1 },
        { id: 'acc1', boardId: STARTER_BOARD_ID, buildingId: 'accumulator_node', enabled: true, stackCount: 1 },

        // Desert planet: 2 solar panels (2 * 360 * 1.3 = 936 kW) vs 1 miner (-420 kW) -> surplus charges acc2!
        { id: 'sol2', boardId: DESERT_BOARD_ID, buildingId: 'solar_panel', enabled: true, stackCount: 2 },
        { id: 'v2', boardId: DESERT_BOARD_ID, buildingId: 'ore_vein', enabled: true, stackCount: 1, veinResource: 'titanium_ore', veinPorts: 1 },
        { id: 'm2', boardId: DESERT_BOARD_ID, buildingId: 'miner_mk1', enabled: true, stackCount: 1 },
        { id: 'str2', boardId: DESERT_BOARD_ID, buildingId: 'storage_mk1', enabled: true, stackCount: 1 },
        { id: 'acc2', boardId: DESERT_BOARD_ID, buildingId: 'accumulator_node', enabled: true, stackCount: 1 },
      ],
      edges: [
        { id: 'e1', boardId: STARTER_BOARD_ID, source: 'v1', sourceHandle: 'out-0', target: 'm1', targetHandle: 'in-0', beltTier: 1, isVeinCoupling: true },
        { id: 'e1-out', boardId: STARTER_BOARD_ID, source: 'm1', sourceHandle: 'out-0', target: 'str1', targetHandle: 'in-0', beltTier: 1, sorterTier: 3 },
        { id: 'e2', boardId: DESERT_BOARD_ID, source: 'v2', sourceHandle: 'out-0', target: 'm2', targetHandle: 'in-0', beltTier: 1, isVeinCoupling: true },
        { id: 'e2-out', boardId: DESERT_BOARD_ID, source: 'm2', sourceHandle: 'out-0', target: 'str2', targetHandle: 'in-0', beltTier: 1, sorterTier: 3 },
      ],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(
      graph,
      makeEngineState({
        unlockedTechIds: allTechs,
        nodeStates: {
          // Pre-charge acc1 with 1200 kJ so it can cover the 120 kW deficit on starter planet for 10 seconds
          acc1: { inputs: {}, outputs: {}, energyKj: 1200 },
        },
      }),
      1,
    );

    // Step 5 seconds (300 ticks): acc1 covers deficit on starter (eta=1), acc2 absorbs 516 kW surplus on desert
    for (let i = 0; i < 300; i++) engine.stepOnce(1 / 60);

    const mid = engine.getTelemetrySnapshot();
    expect(mid.global.boardsPower[STARTER_BOARD_ID].powerSatisfaction).toBe(1);
    expect(mid.global.boardsPower[STARTER_BOARD_ID].accumulatorNetKw).toBeCloseTo(120, 0);
    expect(mid.nodes.acc1.accumulatorEnergyKj).toBeCloseTo(600, -1);

    expect(mid.nodes.sol2.powerKw).toBeCloseTo(936, 0);
    expect(mid.global.boardsPower[DESERT_BOARD_ID].powerSatisfaction).toBe(1);
    expect(mid.global.boardsPower[DESERT_BOARD_ID].accumulatorNetKw).toBeCloseTo(-516, 0);
    expect(mid.nodes.acc2.accumulatorEnergyKj).toBeGreaterThan(2500);

    // Step another 10 seconds (600 ticks): acc1 depletes -> starter drops into brownout (300/420), desert stays 100%!
    for (let i = 0; i < 600; i++) engine.stepOnce(1 / 60);
    const afterDeplete = engine.getTelemetrySnapshot();
    expect(afterDeplete.global.boardsPower[STARTER_BOARD_ID].powerSatisfaction).toBeCloseTo(300 / 420, 2);
    expect(afterDeplete.nodes.m1.status).toBe('LOW_PWR');
    expect(afterDeplete.global.boardsPower[DESERT_BOARD_ID].powerSatisfaction).toBe(1);
    expect(afterDeplete.nodes.m2.status).toBe('RUN');
  });

  it('simulates energy_exchanger charge/discharge (±45 MW) and mini_fusion_plant (+15 MW)', () => {
    const graph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        // 3 fusion plants = +45 MW, feeding 1 charging exchanger (-45 MW)
        { id: 'fus1', boardId: 'b1', buildingId: 'mini_fusion_plant', enabled: true, stackCount: 1 },
        { id: 'fus2', boardId: 'b1', buildingId: 'mini_fusion_plant', enabled: true, stackCount: 1 },
        { id: 'fus3', boardId: 'b1', buildingId: 'mini_fusion_plant', enabled: true, stackCount: 1 },
        { id: 'exc-chg', boardId: 'b1', buildingId: 'energy_exchanger', enabled: true, stackCount: 1, exchangerMode: 'charge' },
        { id: 'str-full', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1 },
        // On second planet b2: 1 discharging exchanger (+45 MW) powering exact 45 MW active load (2 silos = 36 MW + 25 smelters = 9 MW)
        { id: 'exc-dis', boardId: 'b2', buildingId: 'energy_exchanger', enabled: true, stackCount: 1, exchangerMode: 'discharge' },
        { id: 'str-empty', boardId: 'b2', buildingId: 'storage_mk1', enabled: true, stackCount: 1 },
        { id: 'silo', boardId: 'b2', buildingId: 'vertical_launching_silo', enabled: true, stackCount: 2 },
        { id: 'sml-load', boardId: 'b2', buildingId: 'arc_smelter', enabled: true, stackCount: 25, recipeId: 'smelt_iron_ingot' },
      ],
      edges: [
        { id: 'e1', boardId: 'b1', source: 'exc-chg', sourceHandle: 'out-0', target: 'str-full', targetHandle: 'in-0', beltTier: 1 },
        { id: 'e2', boardId: 'b2', source: 'exc-dis', sourceHandle: 'out-0', target: 'str-empty', targetHandle: 'in-0', beltTier: 1 },
      ],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(
      graph,
      makeEngineState({
        unlockedTechIds: allTechs,
        nodeStates: {
          fus1: { inputs: { 'in-0': { itemId: 'deuteron_fuel_rod', amount: 10 } }, outputs: {} },
          fus2: { inputs: { 'in-0': { itemId: 'deuteron_fuel_rod', amount: 10 } }, outputs: {} },
          fus3: { inputs: { 'in-0': { itemId: 'deuteron_fuel_rod', amount: 10 } }, outputs: {} },
          'exc-chg': { inputs: { 'in-0': { itemId: 'accumulator', amount: 10 } }, outputs: {} },
          'exc-dis': { inputs: { 'in-0': { itemId: 'accumulator_full', amount: 10 } }, outputs: {} },
          silo: { inputs: { 'in-0': { itemId: 'small_carrier_rocket', amount: 20 } }, outputs: {} },
          'sml-load': { inputs: { 'in-0': { itemId: 'iron_ore', amount: 400 } }, outputs: {} },
        },
      }),
      1,
    );

    // Run 6 seconds (360 ticks): at 2s/accumulator, ~3 full accumulators produced on b1 and ~3 empty on b2
    for (let i = 0; i < 360; i++) engine.stepOnce(1 / 60);

    const tel = engine.getTelemetrySnapshot();
    expect(tel.nodes.fus1.powerKw).toBeCloseTo(15000, 0);
    expect(tel.nodes['exc-chg'].status).toBe('RUN');
    expect(tel.global.boardsPower.b1.powerSatisfaction).toBe(1);
    const chargedCount =
      (tel.nodes['str-full'].storageSummary?.find((s) => s.itemId === 'accumulator_full')?.amount ?? 0) +
      (tel.nodes['exc-chg'].outputBuffers[0]?.amount ?? 0);
    expect(chargedCount).toBeCloseTo(3, 0);

    expect(tel.nodes['exc-dis'].powerKw).toBeCloseTo(45000, 0);
    expect(tel.global.boardsPower.b2.powerSatisfaction).toBe(1);
    const dischargedCount =
      (tel.nodes['str-empty'].storageSummary?.find((s) => s.itemId === 'accumulator')?.amount ?? 0) +
      (tel.nodes['exc-dis'].outputBuffers[0]?.amount ?? 0);
    expect(dischargedCount).toBeCloseTo(3, 0);
  });

  it('converts hydrogen to deuterium in fractionator and bypasses cleanly when out-1 is full', () => {
    const graph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'pod', boardId: 'b1', buildingId: 'landing_pod', enabled: true, stackCount: 1 },
        { id: 'tnk-in', boardId: 'b1', buildingId: 'fluid_tank', enabled: true, stackCount: 1, portOutFilters: { 'out-0': 'hydrogen' } },
        { id: 'frc', boardId: 'b1', buildingId: 'fractionator', enabled: true, stackCount: 2 },
        { id: 'tnk-h2', boardId: 'b1', buildingId: 'fluid_tank', enabled: true, stackCount: 1 },
        { id: 'tnk-d2', boardId: 'b1', buildingId: 'fluid_tank', enabled: true, stackCount: 1 },
      ],
      edges: [
        { id: 'e-in', boardId: 'b1', source: 'tnk-in', sourceHandle: 'out-0', target: 'frc', targetHandle: 'in-0', beltTier: 2 },
        { id: 'e-h2', boardId: 'b1', source: 'frc', sourceHandle: 'out-0', target: 'tnk-h2', targetHandle: 'in-0', beltTier: 2 },
        { id: 'e-d2', boardId: 'b1', source: 'frc', sourceHandle: 'out-1', target: 'tnk-d2', targetHandle: 'in-0', beltTier: 1 },
      ],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(
      graph,
      makeEngineState({
        unlockedTechIds: allTechs,
        nodeStates: {
          'tnk-in': { inputs: {}, outputs: {}, storage: { hydrogen: 600 } },
        },
      }),
      1,
    );

    // Run 30 seconds (1800 ticks): Mk.II belt moves 180 H2 -> 2% converts (~3.6 D2), ~176.4 H2 loops to tnk-h2
    for (let i = 0; i < 1800; i++) engine.stepOnce(1 / 60);
    const tel = engine.getTelemetrySnapshot();
    const d2 = tel.nodes['tnk-d2'].storageSummary?.find((s) => s.itemId === 'deuterium')?.amount ?? 0;
    const h2Out = tel.nodes['tnk-h2'].storageSummary?.find((s) => s.itemId === 'hydrogen')?.amount ?? 0;
    expect(tel.nodes.frc.status).toBe('RUN');
    expect(d2).toBeGreaterThan(3.2);
    expect(d2).toBeLessThan(4.1);
    expect(h2Out).toBeGreaterThan(170);

    // Remove d2 output edge and fill out-1 to capacity -> fractionator must NOT block H2 main loop!
    engine.patchGraph(
      'b1',
      graph.nodes,
      graph.edges.filter((e) => e.id !== 'e-d2'),
    );
    const beforeH2 = h2Out;
    for (let i = 0; i < 1800; i++) engine.stepOnce(1 / 60);
    const afterBypass = engine.getTelemetrySnapshot();
    const afterH2 = afterBypass.nodes['tnk-h2'].storageSummary?.find((s) => s.itemId === 'hydrogen')?.amount ?? 0;
    expect(afterH2).toBeGreaterThan(beforeH2 + 75);
  });

  it('transports items via PLS drones, ILS vessels, and gas giant orbital_collector with vehicle loading', () => {
    const graph: EngineGraphSnapshot = {
      activeBoardId: STARTER_BOARD_ID,
      boards: [
        { id: STARTER_BOARD_ID, planetKind: 'terrestrial', solarMultiplier: 1.0 },
        { id: DESERT_BOARD_ID, planetKind: 'terrestrial', solarMultiplier: 1.3 },
        { id: GAS_GIANT_BOARD_ID, planetKind: 'gas_giant', solarMultiplier: 0.6 },
      ],
      nodes: [
        // Starter planet: power + PLS supply -> PLS demand (drones) + ILS remote demand (vessels)
        { id: 'fus-s', boardId: STARTER_BOARD_ID, buildingId: 'mini_fusion_plant', enabled: true, stackCount: 1 },
        { id: 'fus-s2', boardId: STARTER_BOARD_ID, buildingId: 'mini_fusion_plant', enabled: true, stackCount: 1 },
        {
          id: 'pls-sup',
          boardId: STARTER_BOARD_ID,
          buildingId: 'planetary_logistics_station',
          enabled: true,
          stackCount: 1,
          logisticsSlots: [{ itemId: 'iron_ingot', localMode: 'supply', maxQuota: 5000 }],
          droneCount: 0,
        },
        {
          id: 'pls-dem',
          boardId: STARTER_BOARD_ID,
          buildingId: 'planetary_logistics_station',
          enabled: true,
          stackCount: 1,
          logisticsSlots: [{ itemId: 'iron_ingot', localMode: 'demand', maxQuota: 5000 }],
          portOutFilters: { 'out-0': 'iron_ingot' },
        },
        { id: 'str-out', boardId: STARTER_BOARD_ID, buildingId: 'storage_mk1', enabled: true, stackCount: 1 },
        {
          id: 'ils-home',
          boardId: STARTER_BOARD_ID,
          buildingId: 'interstellar_logistics_station',
          enabled: true,
          stackCount: 1,
          logisticsSlots: [
            { itemId: 'titanium_ore', localMode: 'storage', remoteMode: 'demand', maxQuota: 10000 },
            { itemId: 'deuterium', localMode: 'storage', remoteMode: 'demand', maxQuota: 10000 },
          ],
          vesselCount: 0,
        },

        // Desert planet: ILS remote supply of titanium_ore
        { id: 'fus-d', boardId: DESERT_BOARD_ID, buildingId: 'mini_fusion_plant', enabled: true, stackCount: 1 },
        {
          id: 'ils-desert',
          boardId: DESERT_BOARD_ID,
          buildingId: 'interstellar_logistics_station',
          enabled: true,
          stackCount: 1,
          logisticsSlots: [
            { itemId: 'titanium_ore', localMode: 'storage', remoteMode: 'supply', maxQuota: 10000 },
          ],
        },

        // Gas Giant: orbital anchor + free orbital_collector supplying hydrogen & deuterium
        { id: 'orb-vein', boardId: GAS_GIANT_BOARD_ID, buildingId: 'ore_vein', enabled: true, stackCount: 1, veinResource: 'deuterium', veinPorts: 1 },
        { id: 'orb-col', boardId: GAS_GIANT_BOARD_ID, buildingId: 'orbital_collector', enabled: true, stackCount: 1 },
      ],
      edges: [
        { id: 'e-pls-out', boardId: STARTER_BOARD_ID, source: 'pls-dem', sourceHandle: 'out-0', target: 'str-out', targetHandle: 'in-0', beltTier: 1 },
        { id: 'e-orb', boardId: GAS_GIANT_BOARD_ID, source: 'orb-vein', sourceHandle: 'out-0', target: 'orb-col', targetHandle: 'in-0', beltTier: 1, isVeinCoupling: true },
      ],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(
      graph,
      makeEngineState({
        unlockedTechIds: allTechs,
        warehouse: {
          logistics_drone: 10,
          logistics_vessel: 4,
        },
        nodeStates: {
          'fus-s': { inputs: { 'in-0': { itemId: 'deuteron_fuel_rod', amount: 10 } }, outputs: {} },
          'fus-s2': { inputs: { 'in-0': { itemId: 'deuteron_fuel_rod', amount: 10 } }, outputs: {} },
          'fus-d': { inputs: { 'in-0': { itemId: 'deuteron_fuel_rod', amount: 10 } }, outputs: {} },
          'pls-sup': { inputs: {}, outputs: {}, storage: { iron_ingot: 500 } },
          'ils-desert': { inputs: {}, outputs: {}, storage: { titanium_ore: 500 } },
        },
      }),
      1,
    );

    // Load 5 drones into pls-sup and 2 vessels into ils-home from backpack
    expect(engine.setLogisticsVehicles('pls-sup', 'drone', 5)).toBe(5);
    expect(engine.setLogisticsVehicles('pls-sup', 'vessel', 2)).toBe(0); // PLS cannot hold vessels
    expect(engine.setLogisticsVehicles('ils-home', 'vessel', 2)).toBe(2);
    expect(engine.getBackpackTotals().logistics_drone).toBe(5);
    expect(engine.getBackpackTotals().logistics_vessel).toBe(2);

    // Run 30 seconds (1800 ticks)
    for (let i = 0; i < 1800; i++) engine.stepOnce(1 / 60);

    const tel = engine.getTelemetrySnapshot();
    // 5 drones * 12/min * 1.5x = 90/min -> ~45 iron_ingot moved in 30s and emitted out to str-out via portOutFilters
    const ironDelivered =
      (tel.nodes['str-out'].storageSummary?.find((s) => s.itemId === 'iron_ingot')?.amount ?? 0) +
      (tel.nodes['pls-dem'].logisticsStorage?.iron_ingot ?? 0);
    expect(ironDelivered).toBeGreaterThan(25);
    // PLS power scales dynamically above 500 kW standby while flying
    expect(Math.abs(tel.nodes['pls-sup'].powerKw)).toBeGreaterThan(1000);

    // Interstellar vessels moved titanium_ore from Desert and deuterium from Gas Giant Orbital Collector!
    expect(tel.nodes['ils-home'].logisticsStorage?.titanium_ore ?? 0).toBeGreaterThan(60);
    expect(tel.nodes['ils-home'].logisticsStorage?.deuterium ?? 0).toBeGreaterThan(8);

    // Flights telemetry includes both drone and vessel routes
    expect(tel.global.logisticsFlights.some((f) => f.kind === 'drone' && f.itemId === 'iron_ingot')).toBe(true);
    expect(
      tel.global.logisticsFlights.some(
        (f) =>
          f.kind === 'vessel' &&
          f.sourceBoardId === DESERT_BOARD_ID &&
          f.targetBoardId === STARTER_BOARD_ID &&
          f.itemId === 'titanium_ore',
      ),
    ).toBe(true);
    expect(
      tel.global.logisticsFlights.some(
        (f) =>
          f.kind === 'vessel' &&
          f.sourceNodeId === 'orb-col' &&
          f.targetNodeId === 'ils-home' &&
          f.itemId === 'deuterium',
      ),
    ).toBe(true);

    // Retrieve 2 drones back to backpack
    expect(engine.setLogisticsVehicles('pls-sup', 'drone', -2)).toBe(-2);
    expect(engine.getTelemetrySnapshot().nodes['pls-sup'].droneCount).toBe(3);
    expect(engine.getBackpackTotals().logistics_drone).toBe(7);
  });

  it('unlocks 4-color Tier-7 technology, launches rockets for permanent Dyson shell, persists V2 state, and tracks itemRates + backpack discard', () => {
    const preT23Techs: TechId[] = TECH_TREE_LIST.filter(
      (t) => t.tier <= 7 && t.id !== 'plane_hyper_industry',
    ).map((t) => t.id);

    const graph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'fus1', boardId: 'b1', buildingId: 'mini_fusion_plant', enabled: true, stackCount: 1 },
        { id: 'fus2', boardId: 'b1', buildingId: 'mini_fusion_plant', enabled: true, stackCount: 1 },
        { id: 'lab-res', boardId: 'b1', buildingId: 'matrix_lab', enabled: true, stackCount: 10, labMode: 'research' },
        { id: 'silo', boardId: 'b1', buildingId: 'vertical_launching_silo', enabled: true, stackCount: 1 },
      ],
      edges: [],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(
      graph,
      makeEngineState({
        unlockedTechIds: preT23Techs,
        activeTechId: 'plane_hyper_industry',
        // Almost complete 4-color tech: only 8 of each matrix remaining (32 total, 10-layer lab = 40/m -> 48s)
        techProgress: {
          plane_hyper_industry: {
            em_matrix: 24992,
            energy_matrix: 19992,
            structure_matrix: 16992,
            information_matrix: 11992,
          },
        },
        solarSails: 100,
        warehouse: {
          stone_ore: 50,
        },
        nodeStates: {
          fus1: { inputs: { 'in-0': { itemId: 'deuteron_fuel_rod', amount: 20 } }, outputs: {} },
          fus2: { inputs: { 'in-0': { itemId: 'deuteron_fuel_rod', amount: 20 } }, outputs: {} },
          'lab-res': {
            inputs: {
              'in-0': { itemId: 'em_matrix', amount: 20 },
              'in-1': { itemId: 'energy_matrix', amount: 20 },
              'in-2': { itemId: 'structure_matrix', amount: 20 },
              'in-3': { itemId: 'information_matrix', amount: 20 },
            },
            outputs: {},
          },
          silo: { inputs: { 'in-0': { itemId: 'small_carrier_rocket', amount: 10 } }, outputs: {} },
        },
      }),
      1,
    );

    // Before T23 unlock, backpack slot limit is 32 (from T17)
    expect(engine.getTelemetrySnapshot().global.backpackSlotLimit).toBe(32);

    // Discard 30 stone_ore from backpack
    expect(engine.discardBackpackItem('stone_ore', 30)).toBe(30);
    expect(engine.getBackpackTotals().stone_ore).toBe(20);

    // Run 60 seconds (3600 ticks):
    // - 10-layer research lab finishes 4-color T23 quickly -> backpack expands to 48!
    // - Silo launches 5 rockets (5/min, V5: +10 structure pts/rocket) -> dysonStructurePoints ~= 50 (capacity = 1000 cell sails)
    // - Dyson shell absorbs orbiting solar sails dynamically at 15 + 0.15 * struct/min -> ~18.75 permanent dysonCellSails!
    for (let i = 0; i < 3600; i++) engine.stepOnce(1 / 60);

    const notices = engine.drainTechUnlockNotices();
    expect(notices.some((n) => n.techId === 'plane_hyper_industry')).toBe(true);

    const tel = engine.getTelemetrySnapshot();
    expect(tel.global.backpackSlotLimit).toBe(48);
    expect(tel.nodes.silo.status).toBe('FIRING');
    expect(engine.getDysonStructurePoints()).toBeCloseTo(25, 0);
    expect(engine.getDysonCellSails()).toBeGreaterThan(8.2);
    expect(tel.global.dysonOrbitPowerKw).toBeGreaterThan(
      25 * 96 + 8 * 36,
    );
    // Live itemRates tracks small_carrier_rocket & demand-throttled deuteron_fuel_rod consumption
    // (18 MW silo + 0.24 MW standby lab = 18.24 MW on 30 MW fusion capacity -> 60.8% load -> ~1.22/min)
    expect(tel.global.itemRates.small_carrier_rocket?.consPerMin).toBeCloseTo(2.5, 1);
    expect(tel.global.boardItemRates.deuteron_fuel_rod?.consPerMin).toBeCloseTo(1.22, 1);

    // Verify permanent dysonCellSails never decay even if no rockets/sails are launched
    const saved = engine.exportStateSnapshot(123456);
    expect(saved.dysonStructurePoints).toBeGreaterThan(24);
    expect(saved.dysonCellSails).toBeGreaterThan(8.2);

    const restored = new FixedTimestepEngine({ tickRateHz: 60 });
    restored.initFromSnapshot(
      { activeBoardId: 'b1', nodes: [], edges: [] },
      {
        ...saved,
        solarSails: 0,
        dysonBySystem: saved.dysonBySystem
          ? {
              ...saved.dysonBySystem,
              home: {
                ...saved.dysonBySystem.home,
                solarSails: 0,
              },
            }
          : undefined,
      },
      1,
    );
    const cellBefore = restored.getDysonCellSails();
    for (let i = 0; i < 3600; i++) restored.stepOnce(1 / 60);
    expect(restored.getDysonCellSails()).toBeCloseTo(cellBefore, 5);
  });
});

describe('FixedTimestepEngine (DSP-Studio V3 Endgame & Upgrade Chains)', () => {
  const allTechs: TechId[] = TECH_TREE_LIST.map((t) => t.id);

  it('supports storage_mk2 60-slot capacity, dual portOutFilters isolation, storageSyncMaterials, and backpack transfer', () => {
    expect(STORAGE_MK2_SLOTS_PER_STACK).toBe(60);
    expect(getStorageSlotsPerStack('storage_mk2')).toBe(60);
    expect(getStorageSlotsPerStack('fluid_tank')).toBe(50);
    expect(getStorageSlotsPerStack('storage_mk1')).toBe(30);
    expect(TECH_BY_ID.steel_thruster.unlockBuildings).toContain('storage_mk2');

    const ports = getNodePorts({
      buildingId: 'storage_mk2',
      label: '大型储物仓',
      enabled: true,
      stackCount: 1,
      portOutFilters: { 'out-0': 'iron_ingot', 'out-1': 'copper_ingot' },
    });
    expect(ports.inputs.map((p) => p.id)).toEqual([
      'in-0',
      'in-1',
      'in-2',
      'in-3',
      'in-4',
      'in-5',
    ]);
    expect(ports.outputs.map((p) => ({ id: p.id, itemId: p.itemId }))).toEqual([
      { id: 'out-0', itemId: 'iron_ingot' },
      { id: 'out-1', itemId: 'copper_ingot' },
      { id: 'out-2', itemId: undefined },
      { id: 'out-3', itemId: undefined },
      { id: 'out-4', itemId: undefined },
      { id: 'out-5', itemId: undefined },
    ]);

    const graph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'pwr', boardId: 'b1', buildingId: 'wind_turbine', enabled: true, stackCount: 1 },
        {
          id: 'st2',
          boardId: 'b1',
          buildingId: 'storage_mk2',
          enabled: true,
          stackCount: 1,
          portOutFilters: { 'out-0': 'iron_ingot', 'out-1': 'copper_ingot' },
        },
        { id: 'dst-fe', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1 },
        { id: 'dst-cu', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1 },
        {
          id: 'src-tgl',
          boardId: 'b1',
          buildingId: 'storage_mk1',
          enabled: true,
          stackCount: 1,
          storageOutFilter: 'titanium_glass',
        },
        {
          id: 'st2-sync',
          boardId: 'b1',
          buildingId: 'storage_mk2',
          enabled: true,
          stackCount: 1,
          storageSyncMaterials: true,
          botCount: 4,
        },
      ],
      edges: [
        { id: 'e-fe', boardId: 'b1', source: 'st2', sourceHandle: 'out-0', target: 'dst-fe', targetHandle: 'in-0', beltTier: 1, sorterTier: 3 },
        { id: 'e-cu', boardId: 'b1', source: 'st2', sourceHandle: 'out-1', target: 'dst-cu', targetHandle: 'in-0', beltTier: 1, sorterTier: 3 },
        { id: 'e-sync', boardId: 'b1', source: 'src-tgl', sourceHandle: 'out-0', target: 'st2-sync', targetHandle: 'in-0', beltTier: 1, sorterTier: 3 },
      ],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(
      graph,
      makeEngineState({
        unlockedTechIds: allTechs,
        nodeStates: {
          st2: { inputs: {}, outputs: {}, storage: { iron_ingot: 150, copper_ingot: 150 } },
          'src-tgl': { inputs: {}, outputs: {}, storage: { titanium_glass: 20 } },
        },
      }),
      1,
    );

    const initTel = engine.getTelemetrySnapshot();
    expect(initTel.nodes.st2.storageSlotLimit).toBe(60);
    expect(initTel.nodes.st2.storageUsedSlots).toBe(4); // 2 slots iron + 2 slots copper

    // Run 10 seconds (600 ticks)
    for (let i = 0; i < 600; i++) engine.stepOnce(1 / 60);

    const tel = engine.getTelemetrySnapshot();
    const feSummary = tel.nodes['dst-fe'].storageSummary ?? [];
    const cuSummary = tel.nodes['dst-cu'].storageSummary ?? [];
    // Dual outputs must never cross-contaminate
    expect(feSummary.find((s) => s.itemId === 'iron_ingot')?.amount ?? 0).toBeGreaterThan(25);
    expect(feSummary.find((s) => s.itemId === 'copper_ingot')).toBeUndefined();
    expect(cuSummary.find((s) => s.itemId === 'copper_ingot')?.amount ?? 0).toBeGreaterThan(25);
    expect(cuSummary.find((s) => s.itemId === 'iron_ingot')).toBeUndefined();

    // storageSyncMaterials routes incoming building material (titanium_glass) into backpack/materials
    expect(engine.getMaterials().titanium_glass).toBeGreaterThanOrEqual(19);

    // Backpack <-> storage_mk2 transfers work cleanly
    const taken = engine.transferStorageToBackpack('st2', 'iron_ingot', 25);
    expect(taken).toBe(25);
    const putBack = engine.transferBackpackToStorage('st2', 'iron_ingot', 10);
    expect(putBack).toBe(10);
  });

  it('runs chemical_plant_mk2 at 2.0x speed and triggers dual-output BLOCKED backpressure on particle_collider', () => {
    const graph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'sun', boardId: 'b1', buildingId: 'artificial_star', enabled: true, stackCount: 1 },
        { id: 'ch1', boardId: 'b1', buildingId: 'chemical_plant', enabled: true, stackCount: 1, recipeId: 'chem_graphene' },
        { id: 'ch2', boardId: 'b1', buildingId: 'chemical_plant_mk2', enabled: true, stackCount: 1, recipeId: 'chem_graphene' },
        { id: 'str-ch1', boardId: 'b1', buildingId: 'storage_mk2', enabled: true, stackCount: 1 },
        { id: 'str-ch2', boardId: 'b1', buildingId: 'storage_mk2', enabled: true, stackCount: 1 },
        { id: 'col', boardId: 'b1', buildingId: 'particle_collider', enabled: true, stackCount: 1, recipeId: 'collider_antimatter' },
        { id: 'src-cph', boardId: 'b1', buildingId: 'storage_mk2', enabled: true, stackCount: 1, portOutFilters: { 'out-0': 'critical_photon' } },
        { id: 'str-ant', boardId: 'b1', buildingId: 'storage_mk2', enabled: true, stackCount: 1 },
      ],
      edges: [
        { id: 'e-ch1-out', boardId: 'b1', source: 'ch1', sourceHandle: 'out-0', target: 'str-ch1', targetHandle: 'in-0', beltTier: 2 },
        { id: 'e-ch2-out', boardId: 'b1', source: 'ch2', sourceHandle: 'out-0', target: 'str-ch2', targetHandle: 'in-0', beltTier: 2 },
        { id: 'e-cph-col', boardId: 'b1', source: 'src-cph', sourceHandle: 'out-0', target: 'col', targetHandle: 'in-0', beltTier: 2 },
        { id: 'e-col-ant', boardId: 'b1', source: 'col', sourceHandle: 'out-0', target: 'str-ant', targetHandle: 'in-0', beltTier: 2 },
      ],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(
      graph,
      makeEngineState({
        unlockedTechIds: allTechs,
        nodeStates: {
          sun: { inputs: { 'in-0': { itemId: 'antimatter_fuel_rod', amount: 10 } }, outputs: {} },
          ch1: {
            inputs: {
              'in-0': { itemId: 'sulfuric_acid', amount: 12 },
              'in-1': { itemId: 'energetic_graphite', amount: 24 },
            },
            outputs: {},
          },
          ch2: {
            inputs: {
              'in-0': { itemId: 'sulfuric_acid', amount: 24 },
              'in-1': { itemId: 'energetic_graphite', amount: 48 },
            },
            outputs: {},
          },
          'src-cph': { inputs: {}, outputs: {}, storage: { critical_photon: 200 } },
        },
      }),
      1,
    );

    // Run 10 seconds (600 ticks): ch1 ~40/m graphene, ch2 ~80/m graphene (2.0x)
    // collider_antimatter: 2s -> 2 antimatter + 2 hydrogen => 60/min hydrogen; out-1 cap=16 fills in ~16s -> run 22s total
    for (let i = 0; i < 600; i++) engine.stepOnce(1 / 60);
    const mid = engine.getTelemetrySnapshot();
    expect(mid.nodes.ch1.status).toBe('RUN');
    expect(mid.nodes.ch2.status).toBe('RUN');
    expect(mid.nodes.ch2.powerKw).toBeCloseTo(-2160, 0);
    expect(mid.nodes.ch2.throughputPerMin).toBeGreaterThan(mid.nodes.ch1.throughputPerMin * 1.8);
    expect(mid.nodes.ch2.throughputPerMin).toBeCloseTo(40, -1);

    // Run another 30 seconds (1800 ticks): hydrogen out-1 on particle_collider hits capacity -> BLOCKED!
    for (let i = 0; i < 1800; i++) engine.stepOnce(1 / 60);
    const blocked = engine.getTelemetrySnapshot();
    expect(blocked.nodes.col.status).toBe('BLOCKED');

    // Attach fluid_tank to particle_collider out-1 to drain hydrogen -> recovers to RUN!
    engine.patchGraph(
      'b1',
      [
        ...graph.nodes,
        { id: 'tnk-h2', boardId: 'b1', buildingId: 'fluid_tank', enabled: true, stackCount: 1 },
      ],
      [
        ...graph.edges,
        { id: 'e-col-h2', boardId: 'b1', source: 'col', sourceHandle: 'out-1', target: 'tnk-h2', targetHandle: 'in-0', beltTier: 2 },
      ],
    );

    for (let i = 0; i < 300; i++) engine.stepOnce(1 / 60);
    const recovered = engine.getTelemetrySnapshot();
    expect(recovered.nodes.col.status).toBe('RUN');
    expect(recovered.nodes['tnk-h2'].storageSummary?.find((s) => s.itemId === 'hydrogen')?.amount ?? 0).toBeGreaterThan(6.5);
    expect(recovered.nodes['str-ant'].storageSummary?.find((s) => s.itemId === 'antimatter')?.amount ?? 0).toBeGreaterThan(12);
  });

  it('supports ray_receiver photon mode critical_photon generation and graviton_lens 2.0x boost without starving without lenses', () => {
    expect(isReceiverPhotonUnlocked(['basic_industry'])).toBe(false);
    expect(isReceiverPhotonUnlocked(['basic_industry', 'gravity_matrix_photon'])).toBe(true);

    // Verify ports for both modes
    const powerPorts = getNodePorts({
      buildingId: 'ray_receiver',
      label: '射线接收站',
      enabled: true,
      stackCount: 1,
      receiverMode: 'power',
    });
    expect(powerPorts.inputs[0]?.itemId).toBe('graviton_lens');
    expect(powerPorts.outputs).toHaveLength(0);

    const photonPorts = getNodePorts({
      buildingId: 'ray_receiver',
      label: '射线接收站',
      enabled: true,
      stackCount: 1,
      receiverMode: 'photon',
    });
    expect(photonPorts.inputs[0]?.itemId).toBe('graviton_lens');
    expect(photonPorts.outputs[0]?.itemId).toBe('critical_photon');

    const graph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'ray-p-base', boardId: 'b1', buildingId: 'ray_receiver', enabled: true, stackCount: 1, receiverMode: 'photon' },
        { id: 'ray-p-lens', boardId: 'b1', buildingId: 'ray_receiver', enabled: true, stackCount: 1, receiverMode: 'photon' },
        { id: 'ray-e-base', boardId: 'b1', buildingId: 'ray_receiver', enabled: true, stackCount: 1, receiverMode: 'power' },
        { id: 'ray-e-lens', boardId: 'b1', buildingId: 'ray_receiver', enabled: true, stackCount: 1, receiverMode: 'power' },
        { id: 'str-p-base', boardId: 'b1', buildingId: 'storage_mk2', enabled: true, stackCount: 1 },
        { id: 'str-p-lens', boardId: 'b1', buildingId: 'storage_mk2', enabled: true, stackCount: 1 },
      ],
      edges: [
        { id: 'e-pb', boardId: 'b1', source: 'ray-p-base', sourceHandle: 'out-0', target: 'str-p-base', targetHandle: 'in-0', beltTier: 1 },
        { id: 'e-pl', boardId: 'b1', source: 'ray-p-lens', sourceHandle: 'out-0', target: 'str-p-lens', targetHandle: 'in-0', beltTier: 1 },
      ],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(
      graph,
      makeEngineState({
        unlockedTechIds: allTechs,
        // 4000 structure points = 384 MW permanent Dyson power (ample for all 4 receivers: 60 + 120 + 18.75 + 37.5 = 236.25 MW)
        dysonStructurePoints: 4000,
        nodeStates: {
          'ray-p-lens': { inputs: { 'in-0': { itemId: 'graviton_lens', amount: 2 } }, outputs: {} },
          'ray-e-lens': { inputs: { 'in-0': { itemId: 'graviton_lens', amount: 2 } }, outputs: {} },
        },
      }),
      1,
    );

    // Run 60 seconds (3600 ticks)
    for (let i = 0; i < 3600; i++) engine.stepOnce(1 / 60);

    const tel = engine.getTelemetrySnapshot();
    // Base photon receiver works at 1x (3/min) with zero lenses and NEVER reports STARVED
    expect(tel.nodes['ray-p-base'].status).toBe('RUN');
    expect(tel.nodes['ray-p-base'].powerKw).toBe(0);
    expect(tel.nodes['ray-p-base'].throughputPerMin).toBeCloseTo(3, 0);
    const basePhotons =
      (tel.nodes['str-p-base'].storageSummary?.find((s) => s.itemId === 'critical_photon')?.amount ?? 0) +
      (tel.nodes['ray-p-base'].outputBuffers[0]?.amount ?? 0);
    expect(basePhotons).toBeCloseTo(3, 0);

    // Lens-boosted photon receiver produces 2.0x (6/min) and consumes ~0.05 lens/min
    expect(tel.nodes['ray-p-lens'].status).toBe('RUN');
    expect(tel.nodes['ray-p-lens'].powerKw).toBe(0);
    expect(tel.nodes['ray-p-lens'].throughputPerMin).toBeCloseTo(6, 0);
    const boostedPhotons =
      (tel.nodes['str-p-lens'].storageSummary?.find((s) => s.itemId === 'critical_photon')?.amount ?? 0) +
      (tel.nodes['ray-p-lens'].outputBuffers[0]?.amount ?? 0);
    expect(boostedPhotons).toBeCloseTo(6, 0);
    expect(
      engine.exportStateSnapshot().nodeStates['ray-p-lens']?.inputs['in-0']?.amount ?? 2,
    ).toBeCloseTo(1.95, 2);

    // Power mode: base +15 MW, lens-boosted +30 MW
    expect(tel.nodes['ray-e-base'].status).toBe('RUN');
    expect(tel.nodes['ray-e-base'].powerKw).toBeCloseTo(15000, 0);
    expect(tel.nodes['ray-e-lens'].status).toBe('RUN');
    expect(tel.nodes['ray-e-lens'].powerKw).toBeCloseTo(30000, 0);
    expect(tel.global.rayReceivedKw).toBeCloseTo(45000, 0);
  });

  it('generates +72.0 MW cleanly in artificial_star while burning 0.5/min antimatter_fuel_rod at full load', () => {
    const graph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'sun', boardId: 'b1', buildingId: 'artificial_star', enabled: true, stackCount: 1 },
        // 4 vertical launching silos = 4 * 18 MW = 72 MW exact active load
        { id: 'silo-load', boardId: 'b1', buildingId: 'vertical_launching_silo', enabled: true, stackCount: 4 },
      ],
      edges: [],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(
      graph,
      makeEngineState({
        unlockedTechIds: allTechs,
        nodeStates: {
          sun: { inputs: { 'in-0': { itemId: 'antimatter_fuel_rod', amount: 2 } }, outputs: {} },
          'silo-load': { inputs: { 'in-0': { itemId: 'small_carrier_rocket', amount: 100 } }, outputs: {} },
        },
      }),
      1,
    );

    // Run 60 seconds (3600 ticks): consumes 0.5 rod, outputs +72000 kW, satisfaction = 1.0
    for (let i = 0; i < 3600; i++) engine.stepOnce(1 / 60);
    const mid = engine.getTelemetrySnapshot();
    expect(mid.nodes.sun.status).toBe('RUN');
    expect(mid.nodes.sun.powerKw).toBeCloseTo(72000, 0);
    expect(mid.global.powerGenKw).toBeCloseTo(72000, 0);
    expect(mid.global.powerSatisfaction).toBe(1);
    expect(mid.nodes.sun.inputBuffers[0]?.amount).toBeCloseTo(1.5, 1);
    expect(mid.global.itemRates.antimatter_fuel_rod?.consPerMin).toBeCloseTo(0.5, 1);

    // Run another 190 seconds: remaining 1.5 fuel depletes -> STARVED and 0 kW
    for (let i = 0; i < 11400; i++) engine.stepOnce(1 / 60);
    const depleted = engine.getTelemetrySnapshot();
    expect(depleted.nodes.sun.status).toBe('STARVED');
    expect(depleted.nodes.sun.powerKw).toBe(0);
  });

  it('crafts green/white matrices in matrix_lab_mk2 (2.0x) and unlocks T38 mission_accomplished victory tech', () => {
    const preVictoryTechs: TechId[] = TECH_TREE_LIST.filter(
      (t) => t.id !== 'mission_accomplished',
    ).map((t) => t.id);

    expect(isVictoryUnlocked(preVictoryTechs)).toBe(false);
    expect(getLogisticsBonusMultiplier(preVictoryTechs)).toBe(1.5);
    expect(getMiningBonusMultiplier(preVictoryTechs)).toBe(2.0);
    expect(getBackpackSlotLimit(preVictoryTechs)).toBe(64);

    const graph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'sun', boardId: 'b1', buildingId: 'artificial_star', enabled: true, stackCount: 1 },
        { id: 'lab-grn', boardId: 'b1', buildingId: 'matrix_lab_mk2', enabled: true, stackCount: 1, labMode: 'craft', recipeId: 'matrix_green' },
        { id: 'lab-wht', boardId: 'b1', buildingId: 'matrix_lab_mk2', enabled: true, stackCount: 1, labMode: 'craft', recipeId: 'matrix_white' },
        { id: 'lab-res', boardId: 'b1', buildingId: 'matrix_lab_mk2', enabled: true, stackCount: 4, labMode: 'research' },
        { id: 'st2-wht', boardId: 'b1', buildingId: 'storage_mk2', enabled: true, stackCount: 1, portOutFilters: { 'out-0': 'universe_matrix' } },
      ],
      edges: [
        {
          id: 'e-wht-lab',
          boardId: 'b1',
          source: 'st2-wht',
          sourceHandle: 'out-0',
          target: 'lab-res',
          targetHandle: 'in-5',
          beltTier: 2,
        },
      ],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(
      graph,
      makeEngineState({
        unlockedTechIds: preVictoryTechs,
        activeTechId: 'mission_accomplished',
        techProgress: {
          mission_accomplished: {
            em_matrix: 0,
            energy_matrix: 0,
            universe_matrix: 49990,
          },
        },
        nodeStates: {
          sun: { inputs: { 'in-0': { itemId: 'antimatter_fuel_rod', amount: 10 } }, outputs: {} },
          'lab-grn': {
            inputs: {
              'in-0': { itemId: 'graviton_lens', amount: 15 },
              'in-1': { itemId: 'quantum_chip', amount: 15 },
            },
            outputs: {},
          },
          'lab-wht': {
            inputs: {
              'in-0': { itemId: 'em_matrix', amount: 15 },
              'in-1': { itemId: 'energy_matrix', amount: 15 },
              'in-2': { itemId: 'structure_matrix', amount: 15 },
              'in-3': { itemId: 'information_matrix', amount: 15 },
              'in-4': { itemId: 'gravity_matrix', amount: 15 },
              'in-5': { itemId: 'antimatter', amount: 15 },
            },
            outputs: {},
          },
          'st2-wht': { inputs: {}, outputs: {}, storage: { universe_matrix: 40 } },
        },
      }),
      1,
    );

    // 4-layer matrix_lab_mk2 researches at 4 * 4 * 2.0 = 32/min -> 10 white matrices takes 18.75s (1125 ticks)
    for (let i = 0; i < 1500; i++) engine.stepOnce(1 / 60);

    const notices = engine.drainTechUnlockNotices();
    expect(notices.some((n) => n.techId === 'mission_accomplished')).toBe(true);
    expect(isVictoryUnlocked(engine.getUnlockedTechIds())).toBe(true);
    expect(getMiningBonusMultiplier(engine.getUnlockedTechIds())).toBe(2.5);
    expect(getLogisticsBonusMultiplier(engine.getUnlockedTechIds())).toBe(2.0);

    const tel = engine.getTelemetrySnapshot();
    // matrix_green: 48s -> 2 green * 2.0x = 5.0/min
    expect(tel.global.greenRatePerMin).toBeCloseTo(5.0, 0);
    // matrix_white: 30s -> 1 white * 2.0x = 4.0/min
    expect(tel.global.whiteRatePerMin).toBeCloseTo(4.0, 0);
  });

  it('enforces BUILDING_UPGRADE_CHAINS (strictly excludes PLS & ILS) and computes exact material deltas', () => {
    expect(BUILDING_UPGRADE_CHAINS).toHaveLength(6);

    // PLS and ILS must NEVER be part of any upgrade chain
    expect(getBuildingUpgradeChain('planetary_logistics_station')).toBeNull();
    expect(getNextBuildingTier('planetary_logistics_station')).toBeNull();
    expect(getPrevBuildingTier('planetary_logistics_station')).toBeNull();
    expect(getBuildingUpgradeChain('interstellar_logistics_station')).toBeNull();
    expect(getNextBuildingTier('interstellar_logistics_station')).toBeNull();
    expect(getPrevBuildingTier('interstellar_logistics_station')).toBeNull();

    // Verify all 6 chains
    expect(getNextBuildingTier('miner_mk1')).toBe('miner_mk2');
    expect(getPrevBuildingTier('miner_mk2')).toBe('miner_mk1');
    expect(getNextBuildingTier('arc_smelter')).toBe('plane_smelter');
    expect(getNextBuildingTier('assembler_mk1')).toBe('assembler_mk2');
    expect(getNextBuildingTier('assembler_mk2')).toBe('assembler_mk3');
    expect(getNextBuildingTier('assembler_mk3')).toBeNull();
    expect(getNextBuildingTier('chemical_plant')).toBe('chemical_plant_mk2');
    expect(getNextBuildingTier('storage_mk1')).toBe('storage_mk2');
    expect(getNextBuildingTier('matrix_lab')).toBe('matrix_lab_mk2');

    // storage_mk1 -> storage_mk2 × 3 stacks swaps finished building items 1:1
    const upDelta = computeBuildingTransitionDelta('storage_mk1', 'storage_mk2', 3);
    expect(upDelta.spend).toEqual({ storage_mk2: 3 });
    expect(upDelta.refund).toEqual({ storage_mk1: 3 });

    // Downgrade swaps spend and refund exactly
    const downDelta = computeBuildingTransitionDelta('storage_mk2', 'storage_mk1', 3);
    expect(downDelta.spend).toEqual({ storage_mk1: 3 });
    expect(downDelta.refund).toEqual({ storage_mk2: 3 });

    // Same building -> zero delta
    expect(computeBuildingTransitionDelta('matrix_lab', 'matrix_lab', 5)).toEqual({
      spend: {},
      refund: {},
    });
  });
});

describe('FixedTimestepEngine (DSP-Studio V4 Vanilla Sync Research & Queue)', () => {
  it('computes required matrices, prerequisite chains, queue normalization, cascading removal, and topological reorder', () => {
    expect(MAX_RESEARCH_QUEUE).toBe(16);
    expect(MATRIX_ITEM_IDS).toEqual([
      'em_matrix',
      'energy_matrix',
      'structure_matrix',
      'information_matrix',
      'gravity_matrix',
      'universe_matrix',
    ]);

    // Required matrices strictly ordered in-0..in-5 with cost > 0
    expect(getRequiredTechMatrices(TECH_BY_ID.vertical_logistics_1)).toEqual([
      { itemId: 'em_matrix', handleId: 'in-0', cost: 1200 },
      { itemId: 'energy_matrix', handleId: 'in-1', cost: 600 },
    ]);
    expect(getRequiredTechMatrices(TECH_BY_ID.mission_accomplished)).toEqual([
      { itemId: 'universe_matrix', handleId: 'in-5', cost: 50000 },
    ]);

    // Multi-tier prerequisite chain in topological + ascending order
    const chain = computeTechPrerequisiteChain('vertical_logistics_1', [
      'basic_industry',
    ]);
    expect(chain).toEqual([
      'fluid_optics',
      'plasma_refining',
      'energy_matrix_tech',
      'vertical_logistics_1',
    ]);
    expect(
      computeTechPrerequisiteChain('basic_industry', ['basic_industry']),
    ).toEqual([]);

    // normalizeResearchQueue removes invalid, unlocked, duplicates, and unsatisfied prereqs
    const normalized = normalizeResearchQueue(
      [
        'basic_industry',
        'plasma_refining', // prereq fluid_optics not yet in queue -> dropped!
        'fluid_optics',
        'fluid_optics', // duplicate -> dropped
        'plasma_refining', // now valid!
        'thermal_power',
      ],
      ['basic_industry'],
    );
    expect(normalized).toEqual([
      'fluid_optics',
      'plasma_refining',
      'thermal_power',
    ]);

    // buildEnqueuedResearchQueue append & prepend + truncation at MAX_RESEARCH_QUEUE
    const appended = buildEnqueuedResearchQueue(
      'energy_matrix_tech',
      ['thermal_power'],
      ['basic_industry'],
      'append',
    );
    expect(appended.nextQueue).toEqual([
      'thermal_power',
      'fluid_optics',
      'plasma_refining',
      'energy_matrix_tech',
    ]);
    expect(appended.addedTechIds).toEqual([
      'fluid_optics',
      'plasma_refining',
      'energy_matrix_tech',
    ]);
    expect(appended.truncated).toBe(false);

    const prepended = buildEnqueuedResearchQueue(
      'plasma_refining',
      ['thermal_power'],
      ['basic_industry'],
      'prepend',
    );
    expect(prepended.nextQueue).toEqual([
      'fluid_optics',
      'plasma_refining',
      'thermal_power',
    ]);

    const huge = buildEnqueuedResearchQueue(
      'mission_accomplished',
      [],
      ['basic_industry'],
      'append',
    );
    expect(huge.truncated).toBe(true);
    expect(huge.nextQueue.length).toBe(MAX_RESEARCH_QUEUE);
    expect(huge.nextQueue[0]).toBe('fluid_optics');

    // removeTechAndDependentsFromQueue cascades downstream queued dependents
    const removed = removeTechAndDependentsFromQueue(
      'fluid_optics',
      ['thermal_power', 'fluid_optics', 'plasma_refining', 'energy_matrix_tech'],
      ['basic_industry'],
    );
    expect(removed.nextQueue).toEqual(['thermal_power']);
    expect(removed.removedTechIds).toEqual([
      'fluid_optics',
      'plasma_refining',
      'energy_matrix_tech',
    ]);

    // reorderResearchQueue enforces topological order
    const base = ['thermal_power', 'fluid_optics', 'plasma_refining'] as TechId[];
    // Cannot move plasma_refining above its prerequisite fluid_optics
    expect(
      reorderResearchQueue('plasma_refining', base, ['basic_industry'], 'up'),
    ).toEqual({ nextQueue: base, moved: false });
    // Cannot move fluid_optics below its dependent plasma_refining
    expect(
      reorderResearchQueue('fluid_optics', base, ['basic_industry'], 'down'),
    ).toEqual({ nextQueue: base, moved: false });
    // Cannot top-move plasma_refining when its chain [fluid_optics, plasma_refining] is already at front
    expect(
      reorderResearchQueue(
        'plasma_refining',
        ['fluid_optics', 'plasma_refining'],
        ['basic_industry'],
        'top',
      ),
    ).toEqual({
      nextQueue: ['fluid_optics', 'plasma_refining'],
      moved: false,
    });
    // Can move independent fluid_optics up above thermal_power
    expect(
      reorderResearchQueue('fluid_optics', base, ['basic_industry'], 'up'),
    ).toEqual({
      nextQueue: ['fluid_optics', 'thermal_power', 'plasma_refining'],
      moved: true,
    });
    // Can top-move ready fluid_optics to index 0
    expect(
      reorderResearchQueue('fluid_optics', base, ['basic_industry'], 'top'),
    ).toEqual({
      nextQueue: ['fluid_optics', 'thermal_power', 'plasma_refining'],
      moved: true,
    });
  });

  it('consumes multi-color matrices strictly in cost ratio, halts all consumption when any required color is missing, and computes accurate required-slot bufferRatio', () => {
    const unlocked: TechId[] = [
      'basic_industry',
      'thermal_power',
      'fluid_optics',
      'plasma_refining',
      'energy_matrix_tech',
    ];

    // vertical_logistics_1 costs 400 em_matrix : 200 energy_matrix (exact 2:1 ratio)
    const graph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'pod', boardId: 'b1', buildingId: 'landing_pod', enabled: true, stackCount: 1 },
        { id: 'str-b', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1, storageOutFilter: 'em_matrix' },
        { id: 'str-r', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1, storageOutFilter: 'energy_matrix' },
        { id: 'lab', boardId: 'b1', buildingId: 'matrix_lab', enabled: true, stackCount: 1, labMode: 'research' },
      ],
      edges: [
        { id: 'e-b', boardId: 'b1', source: 'str-b', sourceHandle: 'out-0', target: 'lab', targetHandle: 'in-0', beltTier: 1 },
        { id: 'e-r', boardId: 'b1', source: 'str-r', sourceHandle: 'out-0', target: 'lab', targetHandle: 'in-1', beltTier: 1 },
      ],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(
      graph,
      makeEngineState({
        unlockedTechIds: unlocked,
        researchQueue: ['vertical_logistics_1'],
        activeTechId: 'vertical_logistics_1',
        // Almost done: 1190/1200 blue (10 left) and 595/600 red (5 left) -> exact 2:1 ratio (15 total)
        techProgress: {
          vertical_logistics_1: { em_matrix: 1190, energy_matrix: 595 },
        },
        nodeStates: {
          // Only blue matrices present; red storage & slot are EMPTY
          'str-b': { inputs: {}, outputs: {}, storage: { em_matrix: 50 } },
          'str-r': { inputs: {}, outputs: {}, storage: {} },
          lab: {
            inputs: { 'in-0': { itemId: 'em_matrix', amount: 20 } },
            outputs: {},
          },
        },
      }),
      1,
    );

    // Phase 1: Missing energy_matrix -> lab MUST be STARVED, report missingResearchMatrices: ['energy_matrix'], and consume 0 blue!
    for (let i = 0; i < 600; i++) engine.stepOnce(1 / 60);
    const starvedTel = engine.getTelemetrySnapshot();
    expect(starvedTel.nodes.lab.status).toBe('STARVED');
    expect(starvedTel.nodes.lab.missingResearchMatrices).toEqual(['energy_matrix']);
    expect(starvedTel.global.techProgress.vertical_logistics_1.em_matrix).toBe(1190);
    expect(starvedTel.global.techProgress.vertical_logistics_1.energy_matrix).toBe(595);
    // Required slots are in-0 (20/20 = 1.0) and in-1 (0/20 = 0.0) -> bufferRatio = 0.50 (not diluted by in-2..in-5!)
    expect(starvedTel.nodes.lab.bufferRatio).toBeCloseTo(0.5, 2);
    const blueInLab =
      starvedTel.nodes.lab.inputBuffers.find((b) => b.handleId === 'in-0')?.amount ?? 0;
    expect(blueInLab).toBe(20);

    // Phase 2: Deliver red matrices via belt to in-1 -> total 4/m shared in 2:1 ratio (2.67/m blue + 1.33/m red)!
    engine.initFromSnapshot(
      graph,
      makeEngineState({
        unlockedTechIds: unlocked,
        researchQueue: ['vertical_logistics_1'],
        activeTechId: 'vertical_logistics_1',
        techProgress: {
          vertical_logistics_1: { em_matrix: 1190, energy_matrix: 595 },
        },
        nodeStates: {
          'str-b': { inputs: {}, outputs: {}, storage: { em_matrix: 50 } },
          'str-r': { inputs: {}, outputs: {}, storage: { energy_matrix: 50 } },
          lab: {
            inputs: {
              'in-0': { itemId: 'em_matrix', amount: 20 },
              'in-1': { itemId: 'energy_matrix', amount: 20 },
            },
            outputs: {},
          },
        },
      }),
      1,
    );

    // After 90 seconds (5400 ticks): 1-layer lab consumes total 6 matrices -> exactly 4 blue (2.67/m) and 2 red (1.33/m)
    for (let i = 0; i < 5400; i++) engine.stepOnce(1 / 60);
    const midTel = engine.getTelemetrySnapshot();
    expect(midTel.nodes.lab.status).toBe('RUN');
    expect(midTel.nodes.lab.missingResearchMatrices).toBeUndefined();
    expect(midTel.global.techProgress.vertical_logistics_1.em_matrix).toBeCloseTo(1194, 1);
    expect(midTel.global.techProgress.vertical_logistics_1.energy_matrix).toBeCloseTo(597, 1);
    expect(midTel.global.itemRates.em_matrix?.consPerMin).toBeCloseTo(8 / 3, 0);
    expect(midTel.global.itemRates.energy_matrix?.consPerMin).toBeCloseTo(4 / 3, 0);

    // After another 140 seconds (8400 ticks): remaining 9 total matrices finish at 4/m (135s) and unlock!
    for (let i = 0; i < 8400; i++) engine.stepOnce(1 / 60);
    expect(engine.getUnlockedTechIds()).toContain('vertical_logistics_1');
    const doneTel = engine.getTelemetrySnapshot();
    expect(doneTel.global.techProgress.vertical_logistics_1.em_matrix).toBe(1200);
    expect(doneTel.global.techProgress.vertical_logistics_1.energy_matrix).toBe(600);
  });

  it('accepts any research matrix color on any matrix_lab research input handle (color-agnostic ports, including unfiltered PLS/storage)', () => {
    const unlocked: TechId[] = [
      'basic_industry',
      'fluid_optics',
      'plasma_refining',
      'energy_matrix_tech',
      'planetary_logistics',
    ];

    // Intentionally wire reversed/arbitrary handles:
    // - energy_matrix (red) into in-0
    // - em_matrix (blue) from an unfiltered PLS into in-5
    const graph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'pod', boardId: 'b1', buildingId: 'landing_pod', enabled: true, stackCount: 1 },
        { id: 'str-r', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1, storageOutFilter: 'energy_matrix' },
        {
          id: 'pls-b',
          boardId: 'b1',
          buildingId: 'planetary_logistics_station',
          enabled: true,
          stackCount: 1,
          logisticsSlots: [
            { itemId: 'em_matrix', localMode: 'storage', maxQuota: 1000 },
            { itemId: null, localMode: 'storage', maxQuota: 1000 },
            { itemId: null, localMode: 'storage', maxQuota: 1000 },
          ],
        },
        { id: 'lab', boardId: 'b1', buildingId: 'matrix_lab', enabled: true, stackCount: 2, labMode: 'research' },
      ],
      edges: [
        { id: 'e-r-in0', boardId: 'b1', source: 'str-r', sourceHandle: 'out-0', target: 'lab', targetHandle: 'in-0', beltTier: 2 },
        { id: 'e-b-in5', boardId: 'b1', source: 'pls-b', sourceHandle: 'out-0', target: 'lab', targetHandle: 'in-5', beltTier: 2 },
      ],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(
      graph,
      makeEngineState({
        unlockedTechIds: unlocked,
        researchQueue: ['vertical_logistics_1'],
        activeTechId: 'vertical_logistics_1',
        techProgress: {
          vertical_logistics_1: { em_matrix: 1195, energy_matrix: 597.5 },
        },
        nodeStates: {
          'str-r': { inputs: {}, outputs: {}, storage: { energy_matrix: 30 } },
          'pls-b': { inputs: {}, outputs: {}, storage: { em_matrix: 40 } },
        },
      }),
      1,
    );

    // 2-layer lab uploads 8/m total -> 7.5 remaining matrices (5 blue + 2.5 red) completes within ~57s (3600 ticks = 60s)
    for (let i = 0; i < 3600; i++) engine.stepOnce(1 / 60);
    expect(engine.getUnlockedTechIds()).toContain('vertical_logistics_1');
    const tel = engine.getTelemetrySnapshot();
    expect(tel.global.techProgress.vertical_logistics_1.em_matrix).toBe(1200);
    expect(tel.global.techProgress.vertical_logistics_1.energy_matrix).toBe(600);
  });

  it('strictly forbids wireless matrix pulling from unconnected storage_mk1, storage_mk2, or backpack warehouse', () => {
    const graph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'pod', boardId: 'b1', buildingId: 'landing_pod', enabled: true, stackCount: 1 },
        { id: 'str1', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1 },
        { id: 'str2', boardId: 'b1', buildingId: 'storage_mk2', enabled: true, stackCount: 1 },
        { id: 'lab', boardId: 'b1', buildingId: 'matrix_lab', enabled: true, stackCount: 2, labMode: 'research' },
      ],
      // Zero belt connections to lab!
      edges: [],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(
      graph,
      makeEngineState({
        unlockedTechIds: ['basic_industry'],
        researchQueue: ['thermal_power'],
        activeTechId: 'thermal_power',
        warehouse: { em_matrix: 200, energy_matrix: 100 },
        nodeStates: {
          str1: { inputs: {}, outputs: {}, storage: { em_matrix: 120 } },
          str2: { inputs: {}, outputs: {}, storage: { em_matrix: 180 } },
        },
      }),
      1,
    );

    for (let i = 0; i < 600; i++) engine.stepOnce(1 / 60);

    const tel = engine.getTelemetrySnapshot();
    expect(tel.nodes.lab.status).toBe('STARVED');
    expect(tel.nodes.lab.missingResearchMatrices).toEqual(['em_matrix']);
    expect(tel.global.techProgress.thermal_power?.em_matrix ?? 0).toBe(0);
    // All unconnected containers & backpack remain completely untouched
    expect(
      tel.nodes.str1.storageSummary?.find((s) => s.itemId === 'em_matrix')?.amount,
    ).toBe(120);
    expect(
      tel.nodes.str2.storageSummary?.find((s) => s.itemId === 'em_matrix')?.amount,
    ).toBe(180);
    expect(tel.global.warehouse.em_matrix).toBe(200);
  });

  it('supports research queue full lifecycle, seamless auto-advance on unlock, snapshot persistence, and legacy activeTechId fallback', () => {
    const graph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'pod', boardId: 'b1', buildingId: 'landing_pod', enabled: true, stackCount: 1 },
        { id: 'str-b', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1, storageOutFilter: 'em_matrix' },
        { id: 'lab', boardId: 'b1', buildingId: 'matrix_lab', enabled: true, stackCount: 2, labMode: 'research' },
      ],
      edges: [
        { id: 'e-b', boardId: 'b1', source: 'str-b', sourceHandle: 'out-0', target: 'lab', targetHandle: 'in-0', beltTier: 1 },
      ],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(
      graph,
      makeEngineState({
        unlockedTechIds: ['basic_industry'],
        activeTechId: 'thermal_power',
        // thermal_power almost complete: only 2 em_matrix remaining (118 / 120)
        techProgress: {
          thermal_power: { em_matrix: 118, energy_matrix: 0 },
        },
        nodeStates: {
          'str-b': { inputs: {}, outputs: {}, storage: { em_matrix: 100 } },
          lab: { inputs: { 'in-0': { itemId: 'em_matrix', amount: 40 } }, outputs: {} },
        },
      }),
      1,
    );

    // Legacy snapshot without researchQueue falls back to [activeTechId]
    expect(engine.getResearchQueue()).toEqual(['thermal_power']);
    expect(engine.getActiveTechId()).toBe('thermal_power');

    // Enqueue multi-tier plasma_refining -> automatically appends fluid_optics then plasma_refining
    const enq = engine.enqueueTech('plasma_refining', 'append');
    expect(enq.addedTechIds).toEqual(['fluid_optics', 'plasma_refining']);
    expect(engine.getResearchQueue()).toEqual([
      'thermal_power',
      'fluid_optics',
      'plasma_refining',
    ]);

    // Invalid reorder rejected
    expect(engine.reorderResearchQueue('plasma_refining', 'up').moved).toBe(false);

    // Run 20 seconds (1200 ticks):
    // 2-layer lab runs at 40/min -> finishes remaining 5 of thermal_power in 7.5s,
    // immediately unlocks thermal_power with nextTechId='fluid_optics', and keeps researching fluid_optics!
    for (let i = 0; i < 1200; i++) engine.stepOnce(1 / 60);

    const notices = engine.drainTechUnlockNotices();
    expect(notices).toHaveLength(1);
    expect(notices[0]).toEqual({
      techId: 'thermal_power',
      techName: '火力发电',
      nextTechId: 'fluid_optics',
      nextTechName: '流体与光学',
    });
    expect(engine.getUnlockedTechIds()).toContain('thermal_power');
    expect(engine.getActiveTechId()).toBe('fluid_optics');
    expect(engine.getResearchQueue()).toEqual(['fluid_optics', 'plasma_refining']);

    const tel = engine.getTelemetrySnapshot();
    expect(tel.global.researchQueue).toEqual(['fluid_optics', 'plasma_refining']);
    // ~5 seconds spent on fluid_optics at 8/min => ~0.67 em_matrix already researched!
    expect(tel.global.techProgress.fluid_optics.em_matrix).toBeGreaterThan(0.5);

    // Removing fluid_optics cascades removal of dependent plasma_refining
    const rem = engine.removeTechFromQueue('fluid_optics');
    expect(rem.removedTechIds).toEqual(['fluid_optics', 'plasma_refining']);
    expect(engine.getResearchQueue()).toEqual([]);
    expect(engine.getActiveTechId()).toBeNull();

    // Re-queue and verify exportStateSnapshot <-> initFromSnapshot round-trip
    engine.enqueueTech('energy_matrix_tech', 'append');
    expect(engine.getResearchQueue()).toEqual([
      'fluid_optics',
      'plasma_refining',
      'energy_matrix_tech',
    ]);
    const exported = engine.exportStateSnapshot(99999);
    expect(exported.researchQueue).toEqual([
      'fluid_optics',
      'plasma_refining',
      'energy_matrix_tech',
    ]);

    const restored = new FixedTimestepEngine({ tickRateHz: 60 });
    restored.initFromSnapshot(graph, exported, 1);
    expect(restored.getResearchQueue()).toEqual([
      'fluid_optics',
      'plasma_refining',
      'energy_matrix_tech',
    ]);
    expect(restored.getActiveTechId()).toBe('fluid_optics');

    // Legacy snapshot with activeTechId: null and no researchQueue restores empty queue
    const legacyNull = new FixedTimestepEngine({ tickRateHz: 60 });
    legacyNull.initFromSnapshot(
      graph,
      makeEngineState({ activeTechId: null }),
      1,
    );
    expect(legacyNull.getResearchQueue()).toEqual([]);
    expect(legacyNull.getActiveTechId()).toBeNull();
  });
});

describe('Audit Hardening (Tech Tree DAG Closure & Engine Edge Cases)', () => {
  const allTechs: TechId[] = TECH_TREE_LIST.map((t) => t.id);

  function computeProducibleItems(unlockedTechIds: readonly TechId[]): Set<ItemId> {
    const unlockedBuildings = getUnlockedBuildings(unlockedTechIds);
    const unlockedRecipes = getUnlockedRecipes(unlockedTechIds);
    const unlockedSlots = getUnlockedPlanetSlots(unlockedTechIds);

    const producible = new Set<ItemId>();

    // Collect natural planet veins available across unlocked planet slots (set-based so slot 7 never unlocks 5/6)
    const planetVeins = new Set<ItemId>();
    for (const slot of unlockedSlots) {
      const graph = createPlanetBoardGraph(slot, 100);
      for (const n of graph.nodes) {
        if (n.data.buildingId === 'ore_vein' && n.data.veinResource) {
          planetVeins.add(n.data.veinResource);
        }
      }
    }

    const hasSolidMiner =
      unlockedBuildings.has('miner_mk1') || unlockedBuildings.has('miner_mk2');
    for (const veinItem of planetVeins) {
      if (isMinableSolidVein(veinItem) && hasSolidMiner) {
        producible.add(veinItem);
      } else if (isPumpableFluidVein(veinItem) && unlockedBuildings.has('water_pump')) {
        producible.add(veinItem);
      } else if (veinItem === 'crude_oil' && unlockedBuildings.has('oil_extractor')) {
        producible.add('crude_oil');
      } else if (veinItem === 'deuterium' && unlockedBuildings.has('orbital_collector')) {
        producible.add('hydrogen');
        producible.add('deuterium');
      }
      if (veinItem === 'fire_ice' && unlockedSlots.has(7) && unlockedBuildings.has('orbital_collector')) {
        producible.add('fire_ice');
        producible.add('hydrogen');
      }
    }

    // Fixed-point expansion over recipes, fractionator, exchanger, and ray_receiver photon mode
    let changed = true;
    while (changed) {
      changed = false;

      for (const recipeId of unlockedRecipes) {
        const recipe = RECIPES_BY_ID[recipeId];
        if (!recipe) continue;
        const hasFacility = Array.from(unlockedBuildings).some(
          (bId) => getFacilityForBuilding(bId) === recipe.facility,
        );
        if (!hasFacility) continue;
        if (recipe.inputs.every((slot) => producible.has(slot.itemId))) {
          for (const out of recipe.outputs) {
            if (!producible.has(out.itemId)) {
              producible.add(out.itemId);
              changed = true;
            }
          }
        }
      }

      if (unlockedBuildings.has('fractionator') && producible.has('hydrogen')) {
        if (!producible.has('deuterium')) {
          producible.add('deuterium');
          changed = true;
        }
      }

      if (unlockedBuildings.has('energy_exchanger') && producible.has('accumulator')) {
        if (!producible.has('accumulator_full')) {
          producible.add('accumulator_full');
          changed = true;
        }
      }

      const canBuildDysonPower =
        (unlockedBuildings.has('em_rail_ejector') && producible.has('solar_sail')) ||
        (unlockedBuildings.has('vertical_launching_silo') &&
          producible.has('small_carrier_rocket'));
      if (
        unlockedBuildings.has('ray_receiver') &&
        isReceiverPhotonUnlocked(unlockedTechIds) &&
        canBuildDysonPower
      ) {
        if (!producible.has('critical_photon')) {
          producible.add('critical_photon');
          changed = true;
        }
      }
    }

    return producible;
  }

  it('verifies all 42 technologies form a strict acyclic DAG with 100% producible buildCosts, recipe inputs, and research matrices', () => {
    expect(TECH_TREE_LIST).toHaveLength(42);

    // Explicit regression assertions on critical prerequisite fixes
    expect(TECH_BY_ID.gravity_matrix_photon.prerequisites).toContain('ray_receiver_tech');
    expect(TECH_BY_ID.titanium_alloy_fluid.prerequisites).toContain('vertical_logistics_1');
    expect(TECH_BY_ID.deuterium_fusion.prerequisites).toContain('information_matrix_tech');
    expect(TECH_BY_ID.information_matrix_tech.unlockRecipes).toContain('craft_frame_material');
    expect(TECH_BY_ID.dyson_shell_rocket.unlockRecipes).not.toContain('craft_frame_material');
    expect(TECH_BY_ID.gas_giant_harvest.tier).toBe(6);
    expect(TECH_BY_ID.gas_giant_harvest.prerequisites).toEqual(['interstellar_logistics']);
    expect(TECH_BY_ID.gas_giant_harvest.cost.information_matrix).toBeUndefined();

    // 1. Strict DAG cycle check (3-color DFS across all 32 nodes)
    const visitState = new Map<TechId, 0 | 1 | 2>();
    const dfs = (techId: TechId) => {
      const state = visitState.get(techId) ?? 0;
      if (state === 1) {
        throw new Error(`Cycle detected in tech tree involving ${techId}`);
      }
      if (state === 2) return;
      visitState.set(techId, 1);
      const def = TECH_BY_ID[techId];
      expect(def).toBeDefined();
      for (const req of def.prerequisites) {
        expect(TECH_BY_ID[req]).toBeDefined();
        dfs(req);
      }
      visitState.set(techId, 2);
    };
    for (const tech of TECH_TREE_LIST) {
      dfs(tech.id);
    }

    // 2. Full ancestor-closure producibility check for every tech T01..T32
    for (const tech of TECH_TREE_LIST) {
      const chain = computeTechPrerequisiteChain(tech.id, ['basic_industry']);
      const unlockedWithT: TechId[] =
        tech.id === 'basic_industry' ? ['basic_industry'] : ['basic_industry', ...chain];
      expect(unlockedWithT).toContain(tech.id);

      // Verify prerequisites needed to research T BEFORE unlocking T itself
      const unlockedBeforeT = unlockedWithT.filter((id) => id !== tech.id);
      const producibleBeforeT = computeProducibleItems(unlockedBeforeT);
      for (const matSpec of getRequiredTechMatrices(tech)) {
        expect(
          producibleBeforeT.has(matSpec.itemId),
          `${tech.code} (${tech.id}) requires ${matSpec.itemId} before unlock, which is not producible in its prerequisite closure`,
        ).toBe(true);
      }

      // Verify everything unlocked AT T (buildings, belts, recipes, photon mode) is producible
      const producibleWithT = computeProducibleItems(unlockedWithT);
      const unlockedBuildings = getUnlockedBuildings(unlockedWithT);
      const unlockedRecipes = getUnlockedRecipes(unlockedWithT);

      for (const bId of unlockedBuildings) {
        const bDef = BUILDINGS_BY_ID[bId];
        for (const [itemKey, qty] of Object.entries(bDef.buildCost)) {
          if (typeof qty === 'number' && qty > 0) {
            expect(
              producibleWithT.has(itemKey as ItemId),
              `${tech.code} (${tech.id}) unlocks building ${bId} whose buildCost item ${itemKey} is not producible`,
            ).toBe(true);
          }
        }
      }

      const maxBelt = getMaxBeltTier(unlockedWithT);
      for (let tier = 1; tier <= maxBelt; tier++) {
        const spec = BELT_SPECS[tier as 1 | 2 | 3];
        for (const [itemKey, qty] of Object.entries(spec.unitBuildCost)) {
          if (typeof qty === 'number' && qty > 0) {
            expect(
              producibleWithT.has(itemKey as ItemId),
              `${tech.code} (${tech.id}) unlocks belt Mk.${tier} whose cost item ${itemKey} is not producible`,
            ).toBe(true);
          }
        }
      }

      for (const rId of unlockedRecipes) {
        const recipe = RECIPES_BY_ID[rId];
        const hasFacility = Array.from(unlockedBuildings).some(
          (bId) => getFacilityForBuilding(bId) === recipe.facility,
        );
        expect(
          hasFacility,
          `${tech.code} (${tech.id}) unlocks recipe ${rId} without an unlocked ${recipe.facility} facility`,
        ).toBe(true);
        for (const input of recipe.inputs) {
          expect(
            producibleWithT.has(input.itemId),
            `${tech.code} (${tech.id}) unlocks recipe ${rId} whose input ${input.itemId} is not producible`,
          ).toBe(true);
        }
      }

      if (tech.unlockReceiverPhoton) {
        expect(unlockedBuildings.has('ray_receiver')).toBe(true);
        expect(producibleWithT.has('critical_photon')).toBe(true);
      }
    }
  });

  it('keeps logistics vehicles authoritative across patchGraph and refunds vehicles/buffers when refundRemovedNodes is true', () => {
    const graph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        {
          id: 'ils-1',
          boardId: 'b1',
          buildingId: 'interstellar_logistics_station',
          enabled: true,
          stackCount: 1,
          droneCount: 0,
          vesselCount: 0,
          logisticsSlots: [{ itemId: 'iron_ingot', localMode: 'storage', remoteMode: 'storage', maxQuota: 1000 }],
        },
        {
          id: 'sml-1',
          boardId: 'b1',
          buildingId: 'arc_smelter',
          enabled: true,
          stackCount: 1,
          recipeId: 'smelt_iron_ingot',
        },
      ],
      edges: [],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(
      graph,
      makeEngineState({
        unlockedTechIds: allTechs,
        warehouse: {
          logistics_drone: 10,
          logistics_vessel: 5,
        },
        nodeStates: {
          'ils-1': { inputs: {}, outputs: {}, storage: { titanium_alloy: 15 } },
          'sml-1': {
            inputs: { 'in-0': { itemId: 'iron_ore', amount: 10 } },
            outputs: { 'out-0': { itemId: 'iron_ingot', amount: 4 } },
          },
        },
      }),
      1,
    );

    expect(engine.setLogisticsVehicles('ils-1', 'drone', 6)).toBe(6);
    expect(engine.setLogisticsVehicles('ils-1', 'vessel', 3)).toBe(3);

    // Patching graph with stale droneCount=0 / vesselCount=0 must NOT clobber authoritative counts
    engine.patchGraph(
      'b1',
      graph.nodes.map((n) =>
        n.id === 'ils-1'
          ? { ...n, droneCount: 0, vesselCount: 0 }
          : n,
      ),
      [],
      undefined,
      true,
    );
    const afterStalePatch = engine.getTelemetrySnapshot();
    expect(afterStalePatch.nodes['ils-1'].droneCount).toBe(6);
    expect(afterStalePatch.nodes['ils-1'].vesselCount).toBe(3);

    // Switching smelter recipe with refundRemovedNodes=true returns un-inherited buffers to warehouse
    const ironIngotBeforeSwitch = engine.getBackpackTotals().iron_ingot ?? 0;
    engine.patchGraph(
      'b1',
      graph.nodes.map((n) =>
        n.id === 'sml-1' ? { ...n, recipeId: 'smelt_copper_ingot' as const } : n,
      ),
      [],
      undefined,
      true,
    );
    expect(engine.getBackpackTotals().iron_ore).toBe(10);
    expect(engine.getBackpackTotals().iron_ingot).toBe(ironIngotBeforeSwitch + 4);

    // Removing ils-1 with refundRemovedNodes=true recovers drones, vessels, and storage
    engine.patchGraph(
      'b1',
      graph.nodes.filter((n) => n.id !== 'ils-1'),
      [],
      undefined,
      true,
    );
    expect(engine.getBackpackTotals().logistics_drone).toBe(10);
    expect(engine.getBackpackTotals().logistics_vessel).toBe(5);
    expect(engine.getBackpackTotals().titanium_alloy).toBe(15);
  });

  it('defaults matrix_lab craft mode to matrix_blue when recipeId is omitted and rejects mismatched facility recipes', () => {
    const graph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'pod', boardId: 'b1', buildingId: 'landing_pod', enabled: true, stackCount: 1 },
        { id: 'lab-default', boardId: 'b1', buildingId: 'matrix_lab', enabled: true, stackCount: 1, labMode: 'craft' },
        { id: 'bad-smelter', boardId: 'b1', buildingId: 'arc_smelter', enabled: true, stackCount: 1, recipeId: 'craft_gear' },
      ],
      edges: [],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(
      graph,
      makeEngineState({
        unlockedTechIds: ['basic_industry'],
        nodeStates: {
          'lab-default': {
            inputs: {
              'in-0': { itemId: 'magnetic_coil', amount: 6 },
              'in-1': { itemId: 'circuit_board', amount: 6 },
            },
            outputs: {},
          },
          'bad-smelter': {
            inputs: { 'in-0': { itemId: 'iron_ingot', amount: 10 } },
            outputs: {},
          },
        },
      }),
      1,
    );

    for (let i = 0; i < 420; i++) engine.stepOnce(1 / 60);
    const tel = engine.getTelemetrySnapshot();
    expect(tel.nodes['lab-default'].status).toBe('RUN');
    expect(tel.nodes['lab-default'].outputBuffers[0]?.itemId).toBe('em_matrix');
    expect(tel.nodes['lab-default'].outputBuffers[0]?.amount ?? 0).toBeGreaterThan(1);
    expect(tel.nodes['bad-smelter'].status).toBe('IDLE');
    expect(tel.nodes['bad-smelter'].outputBuffers[0]?.amount ?? 0).toBe(0);
  });

  it('fixes ray_receiver low-power lens consumption, photon status, and lens-scaled bufferRatio', () => {
    const graph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'ray-photon', boardId: 'b1', buildingId: 'ray_receiver', enabled: true, stackCount: 1, receiverMode: 'photon' },
        { id: 'ray-power', boardId: 'b1', buildingId: 'ray_receiver', enabled: true, stackCount: 1, receiverMode: 'power' },
      ],
      edges: [],
    };

    // Case 1: zero Dyson orbit power -> no lens burn and IDLE
    const zeroEngine = new FixedTimestepEngine({ tickRateHz: 60 });
    zeroEngine.initFromSnapshot(
      graph,
      makeEngineState({
        unlockedTechIds: allTechs,
        solarSails: 0,
        dysonStructurePoints: 0,
        nodeStates: {
          'ray-photon': { inputs: { 'in-0': { itemId: 'graviton_lens', amount: 1 } }, outputs: {} },
          'ray-power': { inputs: { 'in-0': { itemId: 'graviton_lens', amount: 1 } }, outputs: {} },
        },
      }),
      1,
    );
    for (let i = 0; i < 600; i++) zeroEngine.stepOnce(1 / 60);
    const zeroTel = zeroEngine.getTelemetrySnapshot();
    expect(zeroTel.nodes['ray-photon'].status).toBe('IDLE');
    expect(zeroTel.nodes['ray-photon'].inputBuffers[0]?.amount).toBe(1);
    expect(zeroTel.nodes['ray-power'].status).toBe('IDLE');
    expect(zeroTel.nodes['ray-power'].inputBuffers[0]?.amount).toBe(1);

    // Case 2: very small Dyson power (4 sails = 144 kW -> ratio = 144 / 157500 ~= 0.00091 <= 0.001)
    // Must still burn lens synchronously and report RUN when producing photons!
    const lowEngine = new FixedTimestepEngine({ tickRateHz: 60 });
    lowEngine.initFromSnapshot(
      graph,
      makeEngineState({
        unlockedTechIds: allTechs,
        solarSails: 4,
        nodeStates: {
          'ray-photon': { inputs: { 'in-0': { itemId: 'graviton_lens', amount: 1 } }, outputs: {} },
          'ray-power': { inputs: { 'in-0': { itemId: 'graviton_lens', amount: 1 } }, outputs: {} },
        },
      }),
      1,
    );
    for (let i = 0; i < 3600; i++) lowEngine.stepOnce(1 / 60);
    const lowTel = lowEngine.getTelemetrySnapshot();
    const lowSaved = lowEngine.exportStateSnapshot(1000);
    expect(lowTel.nodes['ray-photon'].status).toBe('RUN');
    expect(
      lowSaved.nodeStates['ray-photon']?.outputs['out-0']?.amount ?? 0,
    ).toBeGreaterThan(0);
    expect(
      lowSaved.nodeStates['ray-photon']?.inputs['in-0']?.amount ?? 1,
    ).toBeCloseTo(0.95, 2);

    // Case 3: power mode with lens at half capacity (18.75 MW orbit -> 15 MW out out of 30 MW max) -> bufferRatio = 0.5
    const halfEngine = new FixedTimestepEngine({ tickRateHz: 60 });
    halfEngine.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          { id: 'ray-power', boardId: 'b1', buildingId: 'ray_receiver', enabled: true, stackCount: 1, receiverMode: 'power' },
        ],
        edges: [],
      },
      makeEngineState({
        unlockedTechIds: allTechs,
        // 195.3125 structure points * 96 kW = 18750 kW -> 80% = 15000 kW out
        dysonStructurePoints: 195.3125,
        nodeStates: {
          'ray-power': { inputs: { 'in-0': { itemId: 'graviton_lens', amount: 2 } }, outputs: {} },
        },
      }),
      1,
    );
    halfEngine.stepOnce(1 / 60);
    const halfTel = halfEngine.getTelemetrySnapshot();
    expect(halfTel.nodes['ray-power'].powerKw).toBeCloseTo(15000, -1);
    expect(halfTel.nodes['ray-power'].bufferRatio).toBeCloseTo(0.5, 2);
  });

  it('scales energy_exchanger charge power demand to actual chargeable headroom instead of spiking 45 MW', () => {
    const graph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'fus', boardId: 'b1', buildingId: 'mini_fusion_plant', enabled: true, stackCount: 1 }, // +15 MW
        { id: 'exc', boardId: 'b1', buildingId: 'energy_exchanger', enabled: true, stackCount: 1, exchangerMode: 'charge' },
      ],
      edges: [],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(
      graph,
      makeEngineState({
        unlockedTechIds: allTechs,
        nodeStates: {
          fus: { inputs: { 'in-0': { itemId: 'deuteron_fuel_rod', amount: 10 } }, outputs: {} },
          // Tiny leftover 0.001 accumulator => at dt=1/60s needs 0.001*90000/(1/60) = 5400 kW (< 15000 kW)
          exc: { inputs: { 'in-0': { itemId: 'accumulator', amount: 0.001 } }, outputs: {} },
        },
      }),
      1,
    );

    engine.stepOnce(1 / 60);
    const tel = engine.getTelemetrySnapshot();
    expect(Math.abs(tel.nodes.exc.powerKw)).toBeCloseTo(5400, 0);
    expect(tel.global.powerSatisfaction).toBe(1);
    expect(tel.nodes.exc.status).toBe('RUN');
  });

  it('respects logistics maxQuota: 0 and deduplicates repeated item slots in the same station', () => {
    const graph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'fus', boardId: 'b1', buildingId: 'mini_fusion_plant', enabled: true, stackCount: 1 },
        {
          id: 'pls-sup',
          boardId: 'b1',
          buildingId: 'planetary_logistics_station',
          enabled: true,
          stackCount: 1,
          droneCount: 5,
          logisticsSlots: [{ itemId: 'iron_ingot', localMode: 'supply', maxQuota: 5000 }],
        },
        {
          id: 'pls-zero',
          boardId: 'b1',
          buildingId: 'planetary_logistics_station',
          enabled: true,
          stackCount: 1,
          logisticsSlots: [
            { itemId: 'iron_ingot', localMode: 'demand', maxQuota: 0 },
            // Duplicate iron_ingot slot must be ignored rather than overriding quota 0
            { itemId: 'iron_ingot', localMode: 'demand', maxQuota: 5000 },
          ],
        },
      ],
      edges: [],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(
      graph,
      makeEngineState({
        unlockedTechIds: allTechs,
        nodeStates: {
          fus: { inputs: { 'in-0': { itemId: 'deuteron_fuel_rod', amount: 10 } }, outputs: {} },
          'pls-sup': { inputs: {}, outputs: {}, storage: { iron_ingot: 200 } },
        },
      }),
      1,
    );

    for (let i = 0; i < 180; i++) engine.stepOnce(1 / 60);
    const tel = engine.getTelemetrySnapshot();
    expect(tel.nodes['pls-zero'].logisticsStorage?.iron_ingot ?? 0).toBe(0);
    expect(tel.nodes['pls-sup'].logisticsStorage?.iron_ingot).toBe(200);
  });

  it('restores craftJobSeq monotonically, rejects non-positive craft counts, and accounts for pending craftQueue outputs in backpack cap', () => {
    const emptyGraph: EngineGraphSnapshot = { activeBoardId: 'b1', nodes: [], edges: [] };
    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(
      emptyGraph,
      makeEngineState({
        unlockedTechIds: ['basic_industry'],
        warehouse: {
          iron_ore: 20,
          copper_ore: 20,
        },
        craftQueue: [
          {
            id: 'craft-42',
            recipeId: 'smelt_iron_ingot',
            totalCount: 2,
            completedCount: 0,
            progressSec: 0,
            durationSec: 1,
          },
        ],
      }),
      1,
    );

    expect(engine.enqueueCraft('smelt_copper_ingot', 0)).toBe(false);
    expect(engine.enqueueCraft('smelt_copper_ingot', -3)).toBe(false);
    expect(engine.enqueueCraft('smelt_copper_ingot', Number.NaN)).toBe(false);

    expect(engine.enqueueCraft('smelt_copper_ingot', 1)).toBe(true);
    const queue = engine.getCraftQueue();
    expect(queue[1]?.id).toBe('craft-43');

    // Fill backpack to 19/20 slots; pending smelt_iron_ingot needs 1 slot (20/20), so enqueueing another distinct output item must fail
    const fullEngine = new FixedTimestepEngine({ tickRateHz: 60 });
    fullEngine.initFromSnapshot(
      emptyGraph,
      makeEngineState({
        unlockedTechIds: ['basic_industry'],
        materials: {
          iron_ingot: 0,
          copper_ingot: 0,
          stone_brick: 0,
          gear: 0,
          magnetic_coil: 0,
          circuit_board: 0,
        },
        warehouse: {
          iron_ore: 1000, // 10 slots
          copper_ore: 800, // 8 slots
          stone_ore: 100, // 1 slot -> total 19/20 slots
        },
      }),
      1,
    );
    expect(fullEngine.getBackpackUsedSlots()).toBe(19);
    // 1st craft consumes 1 iron_ore (still 10 slots) and will emit iron_ingot (+1 slot = 20/20)
    expect(fullEngine.enqueueCraft('smelt_iron_ingot', 1)).toBe(true);
    // 2nd distinct craft consumes 1 copper_ore (still 8 slots) and would emit copper_ingot (+1 slot = 21/20 -> rejected!)
    expect(fullEngine.enqueueCraft('smelt_copper_ingot', 1)).toBe(false);
  });

  it('covers all building and belt buildCost items in isConstructionMaterial and syncs them via storageSyncMaterials', () => {
    // Keep 16-item MaterialPool contract intact
    expect(BUILDING_MATERIAL_IDS).toHaveLength(16);

    for (const b of BUILDINGS_LIST) {
      for (const [itemId, qty] of Object.entries(b.buildCost)) {
        if (typeof qty === 'number' && qty > 0) {
          expect(
            isConstructionMaterial(itemId as ItemId),
            `Building ${b.id} cost item ${itemId} must satisfy isConstructionMaterial`,
          ).toBe(true);
        }
      }
    }
    for (const tier of [1, 2, 3] as const) {
      for (const [itemId, qty] of Object.entries(BELT_SPECS[tier].unitBuildCost)) {
        if (typeof qty === 'number' && qty > 0) {
          expect(
            isConstructionMaterial(itemId as ItemId),
            `Belt Mk.${tier} cost item ${itemId} must satisfy isConstructionMaterial`,
          ).toBe(true);
        }
      }
    }

    for (const tier of [1, 2, 3, 4] as const) {
      for (const [itemId, qty] of Object.entries(SORTER_SPECS[tier].unitBuildCost)) {
        if (typeof qty === 'number' && qty > 0) {
          expect(
            isConstructionMaterial(itemId as ItemId),
            `Sorter Mk.${tier} cost item ${itemId} must satisfy isConstructionMaterial`,
          ).toBe(true);
        }
      }
    }

    const graph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'pwr', boardId: 'b1', buildingId: 'wind_turbine', enabled: true, stackCount: 1 },
        { id: 'src', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1, storageOutFilter: 'frame_material' },
        { id: 'dst', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1, storageSyncMaterials: true, botCount: 6 },
      ],
      edges: [
        { id: 'e1', boardId: 'b1', source: 'src', sourceHandle: 'out-0', target: 'dst', targetHandle: 'in-0', beltTier: 1, sorterTier: 3 },
      ],
    };
    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(
      graph,
      makeEngineState({
        unlockedTechIds: allTechs,
        nodeStates: {
          src: { inputs: {}, outputs: {}, storage: { frame_material: 12 } },
        },
      }),
      1,
    );
    for (let i = 0; i < 300; i++) engine.stepOnce(1 / 60);
    expect(engine.getBackpackTotals().frame_material).toBeGreaterThanOrEqual(11);
  });

  it('hardens stepOnce guard, NaN/Infinity sanitization, extractor ore-switch clearing, splitter overflow, blueprint throughput dedupe, and unfiltered full-downstream belt blocking', () => {
    // 1. stepOnce guard + NaN/Infinity sanitization
    const sanitizeEngine = new FixedTimestepEngine({ tickRateHz: 60 });
    sanitizeEngine.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          { id: 'str', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: Number.NaN },
        ],
        edges: [],
      },
      makeEngineState({
        techProgress: {
          thermal_power: {
            em_matrix: Number.POSITIVE_INFINITY,
            energy_matrix: Number.NaN,
            structure_matrix: Number.POSITIVE_INFINITY,
          },
        },
        nodeStates: {
          str: {
            inputs: {},
            outputs: {},
            storage: { iron_ore: Number.POSITIVE_INFINITY, copper_ore: 5 },
          },
        },
      }),
      1,
    );
    sanitizeEngine.stepOnce(0);
    sanitizeEngine.stepOnce(-1);
    sanitizeEngine.stepOnce(Number.NaN);
    expect(sanitizeEngine.getTickCount()).toBe(0);
    const sanTel = sanitizeEngine.getTelemetrySnapshot();
    expect(sanTel.global.techProgress.thermal_power.em_matrix).toBe(0);
    expect(sanTel.global.techProgress.thermal_power.energy_matrix).toBe(0);
    expect(sanTel.global.techProgress.thermal_power.structure_matrix).toBeUndefined();
    expect(sanTel.nodes.str.storageSummary).toEqual([{ itemId: 'copper_ore', amount: 5 }]);

    // 2. Extractor ore-switch clears previous ore amount
    const extEngine = new FixedTimestepEngine({ tickRateHz: 60 });
    extEngine.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          { id: 'pod', boardId: 'b1', buildingId: 'landing_pod', enabled: true, stackCount: 1 },
          { id: 'v', boardId: 'b1', buildingId: 'ore_vein', enabled: true, stackCount: 1, veinResource: 'iron_ore', veinPorts: 1 },
          { id: 'm', boardId: 'b1', buildingId: 'miner_mk1', enabled: true, stackCount: 1 },
        ],
        edges: [
          { id: 'e', boardId: 'b1', source: 'v', sourceHandle: 'out-0', target: 'm', targetHandle: 'in-0', beltTier: 1, isVeinCoupling: true },
        ],
      },
      undefined,
      1,
    );
    for (let i = 0; i < 120; i++) extEngine.stepOnce(1 / 60);
    expect(extEngine.getTelemetrySnapshot().nodes.m.outputBuffers[0]?.itemId).toBe('iron_ore');
    expect(extEngine.getTelemetrySnapshot().nodes.m.outputBuffers[0]?.amount ?? 0).toBeGreaterThan(2);

    extEngine.patchGraph(
      'b1',
      [
        { id: 'pod', boardId: 'b1', buildingId: 'landing_pod', enabled: true, stackCount: 1 },
        { id: 'v', boardId: 'b1', buildingId: 'ore_vein', enabled: true, stackCount: 1, veinResource: 'copper_ore', veinPorts: 1 },
        { id: 'm', boardId: 'b1', buildingId: 'miner_mk1', enabled: true, stackCount: 1 },
      ],
      [
        { id: 'e', boardId: 'b1', source: 'v', sourceHandle: 'out-0', target: 'm', targetHandle: 'in-0', beltTier: 1, isVeinCoupling: true },
      ],
    );
    extEngine.stepOnce(1 / 60);
    const afterSwitchOut = extEngine.getTelemetrySnapshot().nodes.m.outputBuffers[0];
    expect(afterSwitchOut?.itemId).toBe('copper_ore');
    expect(afterSwitchOut?.amount ?? 99).toBeLessThan(1);

    // 3. Splitter top_priority does NOT dump into unconnected out-1 when out-0 is full
    const splEngine = new FixedTimestepEngine({ tickRateHz: 60 });
    splEngine.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          { id: 'spl', boardId: 'b1', buildingId: 'splitter', enabled: true, stackCount: 1, splitterMode: 'top_priority' },
          { id: 'dst', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1 },
        ],
        edges: [
          { id: 'e0', boardId: 'b1', source: 'spl', sourceHandle: 'out-0', target: 'dst', targetHandle: 'in-0', beltTier: 1 },
        ],
      },
      makeEngineState({
        nodeStates: {
          spl: {
            inputs: { 'in-0': { itemId: 'iron_ore', amount: 20 } },
            outputs: { 'out-0': { itemId: 'iron_ore', amount: 32 } },
          },
          dst: { inputs: {}, outputs: {}, storage: { iron_ore: 2000 } },
        },
      }),
      1,
    );
    splEngine.stepOnce(1 / 60);
    const splTel = splEngine.getTelemetrySnapshot();
    const out1 = splTel.nodes.spl.outputBuffers.find((b) => b.handleId === 'out-1');
    expect(out1?.amount ?? 0).toBe(0);

    // 4. Blueprint dual-output internal node deduplicates aggThroughput
    const dualBp: BlueprintModuleSpec = {
      templateId: 'tpl-ref',
      name: '精炼盒',
      code: 'REF',
      internalNodes: [
        {
          id: 'i-ref',
          position: { x: 0, y: 0 },
          data: {
            buildingId: 'oil_refinery',
            label: '精炼厂',
            enabled: true,
            stackCount: 1,
            recipeId: 'refine_plasma',
          },
        },
      ],
      internalEdges: [],
      inputPorts: [
        { handleId: 'in-0', label: '原油', internalNodeId: 'i-ref', internalHandleId: 'in-0', itemId: 'crude_oil' },
      ],
      outputPorts: [
        { handleId: 'out-0', label: '精炼油', internalNodeId: 'i-ref', internalHandleId: 'out-0', itemId: 'refined_oil' },
        { handleId: 'out-1', label: '氢', internalNodeId: 'i-ref', internalHandleId: 'out-1', itemId: 'hydrogen' },
      ],
      buildCost: { iron_ingot: 10 },
      totalBasePowerKw: -960,
    };
    const bpEngine = new FixedTimestepEngine({ tickRateHz: 60 });
    bpEngine.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          { id: 'pod', boardId: 'b1', buildingId: 'landing_pod', enabled: true, stackCount: 1 },
          { id: 'bp', boardId: 'b1', buildingId: 'blueprint_module', enabled: true, stackCount: 1, blueprint: dualBp },
          { id: 't1', boardId: 'b1', buildingId: 'fluid_tank', enabled: true, stackCount: 1 },
          { id: 't2', boardId: 'b1', buildingId: 'fluid_tank', enabled: true, stackCount: 1 },
        ],
        edges: [
          { id: 'e1', boardId: 'b1', source: 'bp', sourceHandle: 'out-0', target: 't1', targetHandle: 'in-0', beltTier: 1 },
          { id: 'e2', boardId: 'b1', source: 'bp', sourceHandle: 'out-1', target: 't2', targetHandle: 'in-0', beltTier: 1 },
        ],
      },
      makeEngineState({
        unlockedTechIds: allTechs,
        nodeStates: {
          'bp::i-ref': { inputs: { 'in-0': { itemId: 'crude_oil', amount: 16 } }, outputs: {} },
        },
      }),
      1,
    );
    for (let i = 0; i < 240; i++) bpEngine.stepOnce(1 / 60);
    // refine_plasma: 8s -> 2 refined_oil + 1 hydrogen = 22.5 items/min total (NOT 45/min double-counted!)
    expect(bpEngine.getTelemetrySnapshot().nodes.bp.throughputPerMin).toBeCloseTo(22.5, -1);

    // 5. Unfiltered storage_mk1 feeding a FULL downstream storage_mk1 marks belt blocked = true
    const blockEngine = new FixedTimestepEngine({ tickRateHz: 60 });
    blockEngine.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          { id: 'src', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1 },
          { id: 'dst', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1 },
        ],
        edges: [
          { id: 'e-blk', boardId: 'b1', source: 'src', sourceHandle: 'out-0', target: 'dst', targetHandle: 'in-0', beltTier: 1 },
        ],
      },
      makeEngineState({
        nodeStates: {
          src: { inputs: {}, outputs: {}, storage: { iron_ore: 50 } },
          dst: { inputs: {}, outputs: {}, storage: { iron_ore: 3000 } },
        },
      }),
      1,
    );
    blockEngine.stepOnce(1 / 60);
    const blkTel = blockEngine.getTelemetrySnapshot();
    expect(blkTel.edges['e-blk'].active).toBe(false);
    expect(blkTel.edges['e-blk'].blocked).toBe(true);
    expect(blkTel.edges['e-blk'].itemId).toBe('iron_ore');

    // 6. completeActiveTech immediately clears stale missingResearchMatrices on peer research labs
    const peerLabEngine = new FixedTimestepEngine({ tickRateHz: 60 });
    peerLabEngine.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          { id: 'pod', boardId: 'b1', buildingId: 'landing_pod', enabled: true, stackCount: 1 },
          { id: 'lab-starved', boardId: 'b1', buildingId: 'matrix_lab', enabled: true, stackCount: 1, labMode: 'research' },
          { id: 'lab-finisher', boardId: 'b1', buildingId: 'matrix_lab', enabled: true, stackCount: 2, labMode: 'research' },
        ],
        edges: [],
      },
      makeEngineState({
        unlockedTechIds: ['basic_industry'],
        researchQueue: ['thermal_power'],
        activeTechId: 'thermal_power',
        techProgress: { thermal_power: { em_matrix: 119.999, energy_matrix: 0 } },
        nodeStates: {
          'lab-finisher': {
            inputs: { 'in-0': { itemId: 'em_matrix', amount: 5 } },
            outputs: {},
          },
        },
      }),
      1,
    );
    // In a single tick, lab-starved sets missingMatrices=['em_matrix'] first, then lab-finisher completes thermal_power -> must clear lab-starved's missingMatrices!
    peerLabEngine.stepOnce(1 / 60);
    const peerTel = peerLabEngine.getTelemetrySnapshot();
    expect(peerLabEngine.getUnlockedTechIds()).toContain('thermal_power');
    expect(peerTel.nodes['lab-starved'].missingResearchMatrices).toBeUndefined();
  });
});

describe('FixedTimestepEngine (DSP-Studio V5 Industrial Depth & Endgame)', () => {
  const allNonInfiniteTechs: TechId[] = TECH_TREE_LIST.filter(
    (t) => !t.isInfinite,
  ).map((t) => t.id);

  it('simulates spray_coater self-spraying (Mk.III -> 75 charges), empty-spray passthrough, extra (+25%) vs speedup (+100%), speedupOnly enforcement, 2.5x power, and sprayed graviton lens 3.0x', () => {
    // 1. Self-spraying Mk.III proliferator yields 75 charges (60 * 1.25) & empty spray passes through without blocking
    const selfSprayGraph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'star', boardId: 'b1', buildingId: 'artificial_star', enabled: true, stackCount: 1 },
        { id: 'coater', boardId: 'b1', buildingId: 'spray_coater', enabled: true, stackCount: 1 },
        { id: 'dst', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1 },
      ],
      edges: [
        { id: 'e-out', boardId: 'b1', source: 'coater', sourceHandle: 'out-0', target: 'dst', targetHandle: 'in-0', beltTier: 3, sorterTier: 4 },
      ],
    };
    const coaterEngine = new FixedTimestepEngine({ tickRateHz: 60 });
    coaterEngine.initFromSnapshot(
      selfSprayGraph,
      makeEngineState({
        unlockedTechIds: allNonInfiniteTechs,
        nodeStates: {
          star: { inputs: { 'in-0': { itemId: 'antimatter_fuel_rod', amount: 10 } }, outputs: {} },
          // Load 1 pre-sprayed Mk.III bottle (4 sprayPoints) into in-1
          coater: {
            inputs: {
              'in-1': { itemId: 'proliferator_mk3', amount: 1, sprayPoints: 4 },
              'in-0': { itemId: 'iron_ore', amount: 10 },
            },
            outputs: {},
          },
        },
      }),
      1,
    );
    coaterEngine.stepOnce(1 / 60);
    const cTel1 = coaterEngine.getTelemetrySnapshot();
    // Loaded 1 sprayed Mk.III bottle => 75 charges, then sprayed 10 iron_ore => 65 charges left!
    expect(cTel1.nodes.coater.proliferatorTier).toBe(3);
    expect(cTel1.nodes.coater.proliferatorCharges).toBeCloseTo(65, 0);
    expect(cTel1.nodes.coater.outputBuffers[0]?.sprayLevel).toBe(3);

    // The opposite side port (in-2) feeds the same charge pool
    const sidePortEngine = new FixedTimestepEngine({ tickRateHz: 60 });
    sidePortEngine.initFromSnapshot(
      selfSprayGraph,
      makeEngineState({
        unlockedTechIds: allNonInfiniteTechs,
        nodeStates: {
          star: { inputs: { 'in-0': { itemId: 'antimatter_fuel_rod', amount: 10 } }, outputs: {} },
          coater: {
            inputs: {
              'in-2': { itemId: 'proliferator_mk3', amount: 1 },
              'in-0': { itemId: 'iron_ore', amount: 10 },
            },
            outputs: {},
          },
        },
      }),
      1,
    );
    sidePortEngine.stepOnce(1 / 60);
    expect(sidePortEngine.getTelemetrySnapshot().nodes.coater.proliferatorCharges).toBeCloseTo(50, 0);

    // Empty spray coater passes cargo freely without blocking
    const emptyCoaterEngine = new FixedTimestepEngine({ tickRateHz: 60 });
    emptyCoaterEngine.initFromSnapshot(
      selfSprayGraph,
      makeEngineState({
        unlockedTechIds: allNonInfiniteTechs,
        nodeStates: {
          star: { inputs: { 'in-0': { itemId: 'antimatter_fuel_rod', amount: 10 } }, outputs: {} },
          coater: {
            inputs: { 'in-0': { itemId: 'iron_ore', amount: 10 } },
            outputs: {},
          },
        },
      }),
      1,
    );
    for (let i = 0; i < 60; i++) emptyCoaterEngine.stepOnce(1 / 60);
    const emptyTel = emptyCoaterEngine.getTelemetrySnapshot();
    expect(emptyTel.nodes.coater.status).not.toBe('BLOCKED');
    expect(
      emptyTel.nodes.dst.storageSummary?.find((s) => s.itemId === 'iron_ore')?.amount ?? 0,
    ).toBeGreaterThanOrEqual(9.5);

    // 2. Extra output (+25% yield) vs Speedup (+100% speed) & 2.5x power on arc_smelter
    const mkSmelterEngine = (mode: 'extra' | 'speedup', withSpray: boolean) => {
      const eng = new FixedTimestepEngine({ tickRateHz: 60 });
      eng.initFromSnapshot(
        {
          activeBoardId: 'b1',
          nodes: [
            { id: 'star', boardId: 'b1', buildingId: 'artificial_star', enabled: true, stackCount: 1 },
            { id: 'src', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1, storageOutFilter: 'iron_ore' },
            { id: 'sml', boardId: 'b1', buildingId: 'arc_smelter', enabled: true, stackCount: 1, recipeId: 'smelt_iron_ingot', proliferatorMode: mode },
            { id: 'dst', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1 },
          ],
          edges: [
            { id: 'e1', boardId: 'b1', source: 'src', sourceHandle: 'out-0', target: 'sml', targetHandle: 'in-0', beltTier: 3 },
            { id: 'e2', boardId: 'b1', source: 'sml', sourceHandle: 'out-0', target: 'dst', targetHandle: 'in-0', beltTier: 3 },
          ],
        },
        makeEngineState({
          unlockedTechIds: allNonInfiniteTechs,
          nodeStates: {
            star: { inputs: { 'in-0': { itemId: 'antimatter_fuel_rod', amount: 10 } }, outputs: {} },
            src: {
              inputs: {},
              outputs: {},
              storage: { iron_ore: 200 },
              ...(withSpray ? { storageSprayPoints: { iron_ore: 800 } } : {}),
            },
          },
        }),
        1,
      );
      for (let i = 0; i < 600; i++) eng.stepOnce(1 / 60); // 10 seconds
      return eng.getTelemetrySnapshot();
    };

    const baseTel = mkSmelterEngine('extra', false);
    const extraTel = mkSmelterEngine('extra', true);
    const speedTel = mkSmelterEngine('speedup', true);

    const baseOut = baseTel.nodes.dst.storageSummary?.find((s) => s.itemId === 'iron_ingot')?.amount ?? 0;
    const extraOut = extraTel.nodes.dst.storageSummary?.find((s) => s.itemId === 'iron_ingot')?.amount ?? 0;
    const speedOut = speedTel.nodes.dst.storageSummary?.find((s) => s.itemId === 'iron_ingot')?.amount ?? 0;
    // Base ~10 ingots in 10s, Extra ~12.5 (+25%), Speedup ~20 (+100%)
    expect(extraOut / baseOut).toBeCloseTo(1.25, 1);
    expect(speedOut / baseOut).toBeCloseTo(2.0, 1);
    expect(baseTel.nodes.sml.powerKw).toBeCloseTo(-360, 0);
    expect(extraTel.nodes.sml.powerKw).toBeCloseTo(-360 * PROLIFERATOR_SPECS[3].powerMultiplier, 0);
    expect(speedTel.nodes.sml.powerKw).toBeCloseTo(-360 * PROLIFERATOR_SPECS[3].powerMultiplier, 0);

    // 3. speedupOnly recipes (craft_space_warper_green) force speedup even when node.proliferatorMode === 'extra'
    expect(RECIPES_BY_ID.collider_antimatter.speedupOnly).toBe(true);
    expect(RECIPES_BY_ID.craft_space_warper_green.speedupOnly).toBe(true);
    const warperEng = new FixedTimestepEngine({ tickRateHz: 60 });
    warperEng.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          { id: 'star', boardId: 'b1', buildingId: 'artificial_star', enabled: true, stackCount: 1 },
          { id: 'asm', boardId: 'b1', buildingId: 'assembler_mk2', enabled: true, stackCount: 1, recipeId: 'craft_space_warper_green', proliferatorMode: 'extra' },
          { id: 'dst', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1 },
        ],
        edges: [
          { id: 'e1', boardId: 'b1', source: 'asm', sourceHandle: 'out-0', target: 'dst', targetHandle: 'in-0', beltTier: 3 },
        ],
      },
      makeEngineState({
        unlockedTechIds: allNonInfiniteTechs,
        nodeStates: {
          star: { inputs: { 'in-0': { itemId: 'antimatter_fuel_rod', amount: 10 } }, outputs: {} },
          // Exactly 1 sprayed green matrix (4 pts) -> if speedupOnly works, yields 8 warpers (NOT 10!) in half time (5s instead of 10s)
          asm: { inputs: { 'in-0': { itemId: 'gravity_matrix', amount: 1, sprayPoints: 4 } }, outputs: {} },
        },
      }),
      1,
    );
    for (let i = 0; i < 720; i++) warperEng.stepOnce(1 / 60); // 12s (> 10s sped up, < 20s base)
    const warpCount =
      warperEng.getTelemetrySnapshot().nodes.dst.storageSummary?.find((s) => s.itemId === 'space_warper')?.amount ?? 0;
    expect(warpCount).toBeCloseTo(8, 0);

    // 4. Sprayed Mk.III graviton lens in ray_receiver boosts power 3.0x (2 + 4 * 0.25) -> 18 MW per stack
    const recEng = new FixedTimestepEngine({ tickRateHz: 60 });
    recEng.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          { id: 'rec', boardId: 'b1', buildingId: 'ray_receiver', enabled: true, stackCount: 1, receiverMode: 'power' },
        ],
        edges: [],
      },
      makeEngineState({
        unlockedTechIds: allNonInfiniteTechs,
        // 5000 * 96 kW = 480 MW > 240 MW draw of 4.0x photon receiver
        dysonStructurePoints: 5000,
        nodeStates: {
          rec: { inputs: { 'in-0': { itemId: 'graviton_lens', amount: 5, sprayPoints: 20 } }, outputs: {} },
        },
      }),
      1,
    );
    recEng.stepOnce(1 / 60);
    // Base 15000 kW (15 MW) * 4.0x sprayed Mk.III graviton lens (2 * (1 + 1.0)) = 60000 kW
    expect(recEng.getTelemetrySnapshot().nodes.rec.powerKw).toBeCloseTo(60000, 0);
  });

  it('unlocks belt stacking via proliferator_tech_2/3 and boosts Mk.III throughput up to 3600/min with automatic_piler', () => {
    expect(getMaxBeltStack(['basic_industry'])).toBe(1);
    expect(getMaxBeltStack(['basic_industry', 'proliferator_tech_2'])).toBe(2);
    expect(getMaxBeltStack(['basic_industry', 'proliferator_tech_3'])).toBe(4);

    const pilerGraph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'star', boardId: 'b1', buildingId: 'artificial_star', enabled: true, stackCount: 1 },
        { id: 'src1', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1, storageOutFilter: 'iron_ingot' },
        { id: 'src2', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1, storageOutFilter: 'iron_ingot' },
        { id: 'piler', boardId: 'b1', buildingId: 'automatic_piler', enabled: true, stackCount: 1 },
        { id: 'dst', boardId: 'b1', buildingId: 'storage_mk2', enabled: true, stackCount: 4 },
      ],
      edges: [
        { id: 'e-in0', boardId: 'b1', source: 'src1', sourceHandle: 'out-0', target: 'piler', targetHandle: 'in-0', beltTier: 3, sorterTier: 4 },
        { id: 'e-in1', boardId: 'b1', source: 'src2', sourceHandle: 'out-0', target: 'piler', targetHandle: 'in-1', beltTier: 3, sorterTier: 4 },
        { id: 'e-out', boardId: 'b1', source: 'piler', sourceHandle: 'out-0', target: 'dst', targetHandle: 'in-0', beltTier: 3, sorterTier: 4 },
      ],
    };

    const eng = new FixedTimestepEngine({ tickRateHz: 60 });
    eng.initFromSnapshot(
      pilerGraph,
      makeEngineState({
        unlockedTechIds: allNonInfiniteTechs,
        nodeStates: {
          star: { inputs: { 'in-0': { itemId: 'antimatter_fuel_rod', amount: 10 } }, outputs: {} },
          src1: { inputs: {}, outputs: {}, storage: { iron_ingot: 2000 } },
          src2: { inputs: {}, outputs: {}, storage: { iron_ingot: 2000 } },
        },
      }),
      1,
    );
    for (let i = 0; i < 600; i++) eng.stepOnce(1 / 60); // 10 seconds
    const tel = eng.getTelemetrySnapshot();
    expect(tel.global.maxBeltStack).toBe(4);
    expect(tel.edges['e-out'].stackLayers).toBe(4);
    expect(tel.edges['e-out'].capacityPerMin).toBe(3600);
    // Two Mk.III inputs feeding 900+900 = 1800/min -> single piled Mk.III output carries ~1800/min (> 900 base cap!)
    expect(tel.edges['e-out'].flowRatePerMin).toBeGreaterThan(1500);
  });

  it('drops idle/starved/blocked consumers to 5% standby power and restores 100% power when working', () => {
    const eng = new FixedTimestepEngine({ tickRateHz: 60 });
    eng.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          { id: 'pod', boardId: 'b1', buildingId: 'landing_pod', enabled: true, stackCount: 1 },
          { id: 'idleSml', boardId: 'b1', buildingId: 'arc_smelter', enabled: true, stackCount: 1, recipeId: 'smelt_iron_ingot' },
          { id: 'workSml', boardId: 'b1', buildingId: 'arc_smelter', enabled: true, stackCount: 1, recipeId: 'smelt_iron_ingot' },
        ],
        edges: [],
      },
      makeEngineState({
        nodeStates: {
          workSml: { inputs: { 'in-0': { itemId: 'iron_ore', amount: 10 } }, outputs: {} },
        },
      }),
      1,
    );
    eng.stepOnce(1 / 60);
    const tel = eng.getTelemetrySnapshot();
    // Starved smelter drops to 5% of -360 kW = -18 kW with standby: true
    expect(tel.nodes.idleSml.status).toBe('STARVED');
    expect(tel.nodes.idleSml.standby).toBe(true);
    expect(tel.nodes.idleSml.powerKw).toBeCloseTo(-18, 1);
    // Working smelter draws full -360 kW with standby falsy
    expect(tel.nodes.workSml.status).toBe('RUN');
    expect(tel.nodes.workSml.standby).toBeUndefined();
    expect(tel.nodes.workSml.powerKw).toBeCloseTo(-360, 1);
  });

  it('routes Dyson rockets across multi-layer shells, scales dynamic sail absorption (15 + 0.15*struct), and applies 2.4x blue giant luminosity', () => {
    const eng = new FixedTimestepEngine({ tickRateHz: 60 });
    eng.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          { id: 'star', boardId: 'b1', buildingId: 'artificial_star', enabled: true, stackCount: 1 },
          { id: 'silo', boardId: 'b1', buildingId: 'vertical_launching_silo', enabled: true, stackCount: 2 },
        ],
        edges: [],
      },
      makeEngineState({
        unlockedTechIds: allNonInfiniteTechs,
        solarSails: 500,
        dysonLayers: [
          { layerIndex: 1, enabled: true, orbitRadiusAu: 1.0, inclinationDeg: 0, targetStructurePoints: 100, structurePoints: 90, cellPoints: 0 },
          { layerIndex: 2, enabled: true, orbitRadiusAu: 1.4, inclinationDeg: 30, targetStructurePoints: 200, structurePoints: 0, cellPoints: 0 },
        ],
        nodeStates: {
          star: { inputs: { 'in-0': { itemId: 'antimatter_fuel_rod', amount: 10 } }, outputs: {} },
          silo: { inputs: { 'in-0': { itemId: 'small_carrier_rocket', amount: 20 } }, outputs: {} },
        },
      }),
      1,
    );

    // 2 stacked silos fire at 5 rockets/min -> in 36s launches 3 rockets (+30 structure pts)
    // Layer 1 finishes 90->100, then Layer 2 receives the remaining ~20 structure pts
    for (let i = 0; i < 2160; i++) eng.stepOnce(1 / 60);
    const tel1 = eng.getTelemetrySnapshot();
    expect(tel1.global.dysonLayers[0].structurePoints).toBeGreaterThanOrEqual(100);
    expect(tel1.global.dysonLayers[1].structurePoints).toBeGreaterThan(10);
    const expectedAbsorb = 7.5 + 0.075 * tel1.global.dysonStructurePoints;
    expect(tel1.global.dysonAbsorbRatePerMin).toBeCloseTo(expectedAbsorb, 0);

    const orbitPowerBase = tel1.global.dysonOrbitPowerKw;
    eng.updateDysonConfig(tel1.global.dysonLayers, 2.4);
    eng.stepOnce(1 / 60);
    const tel2 = eng.getTelemetrySnapshot();
    expect(tel2.global.dysonLuminosityMultiplier).toBe(2.4);
    expect(tel2.global.dysonOrbitPowerKw / orbitPowerBase).toBeCloseTo(2.4, 1);
  });

  it('enforces four-way splitter input priority (top_priority / bottom_priority / balanced) to prevent return-loop deadlocks', () => {
    const runSplitter = (priority: 'balanced' | 'top_priority' | 'bottom_priority') => {
      const eng = new FixedTimestepEngine({ tickRateHz: 60 });
      eng.initFromSnapshot(
        {
          activeBoardId: 'b1',
          nodes: [
            { id: 'spl', boardId: 'b1', buildingId: 'splitter', enabled: true, stackCount: 1, splitterMode: 'even', splitterInputPriority: priority },
            { id: 'dst', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1 },
          ],
          edges: [
            { id: 'e-out', boardId: 'b1', source: 'spl', sourceHandle: 'out-0', target: 'dst', targetHandle: 'in-0', beltTier: 1 },
          ],
        },
        makeEngineState({
          nodeStates: {
            spl: {
              inputs: {
                'in-0': { itemId: 'refined_oil', amount: 20 },
                'in-1': { itemId: 'refined_oil', amount: 20 },
              },
              outputs: {
                // Constrain out-0 headroom to 10 (cap 32 - 22 = 10)
                'out-0': { itemId: 'refined_oil', amount: 22 },
              },
            },
          },
        }),
        1,
      );
      eng.stepOnce(1 / 60);
      const st = eng.exportStateSnapshot().nodeStates.spl;
      return {
        in0Left: st?.inputs['in-0']?.amount ?? 0,
        in1Left: st?.inputs['in-1']?.amount ?? 0,
      };
    };

    const topRes = runSplitter('top_priority');
    expect(topRes.in0Left).toBeLessThan(topRes.in1Left);
    expect(topRes.in1Left).toBeCloseTo(20, 1);

    const botRes = runSplitter('bottom_priority');
    expect(botRes.in1Left).toBeLessThan(botRes.in0Left);
    expect(botRes.in0Left).toBeCloseTo(20, 1);

    const balRes = runSplitter('balanced');
    expect(Math.abs(balRes.in0Left - balRes.in1Left)).toBeLessThan(0.5);
  });

  it('runs refine_reforming, calibrated thermal fuel burn rates (HFR 1.5/m, crude 20/m, refined 18/m), and stacked generators', () => {
    expect(ITEMS_BY_ID.hydrogen_fuel_rod.fuelBurnRatePerMin).toBe(1.5);
    expect(ITEMS_BY_ID.crude_oil.fuelBurnRatePerMin).toBe(20);
    expect(ITEMS_BY_ID.refined_oil.fuelBurnRatePerMin).toBe(18);
    expect(BUILDINGS_BY_ID.thermal_power_plant.stackKind).toBe('generator');
    expect(BUILDINGS_BY_ID.mini_fusion_plant.stackKind).toBe('generator');
    expect(BUILDINGS_BY_ID.artificial_star.stackKind).toBe('generator');

    const eng = new FixedTimestepEngine({ tickRateHz: 60 });
    eng.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          { id: 'therm', boardId: 'b1', buildingId: 'thermal_power_plant', enabled: true, stackCount: 2 },
          // Exact 4320 kW load: 2x oil_refinery (1920 kW) + 2x em_rail_ejector (2400 kW)
          { id: 'ref', boardId: 'b1', buildingId: 'oil_refinery', enabled: true, stackCount: 2, recipeId: 'refine_reforming' },
          { id: 'ej-load', boardId: 'b1', buildingId: 'em_rail_ejector', enabled: true, stackCount: 2 },
          { id: 'dst', boardId: 'b1', buildingId: 'fluid_tank', enabled: true, stackCount: 1 },
        ],
        edges: [
          { id: 'e-out', boardId: 'b1', source: 'ref', sourceHandle: 'out-0', target: 'dst', targetHandle: 'in-0', beltTier: 2 },
        ],
      },
      makeEngineState({
        unlockedTechIds: allNonInfiniteTechs,
        nodeStates: {
          therm: { inputs: { 'in-0': { itemId: 'hydrogen_fuel_rod', amount: 20 } }, outputs: {} },
          'ej-load': { inputs: { 'in-0': { itemId: 'solar_sail', amount: 200 } }, outputs: {} },
          ref: {
            inputs: {
              'in-0': { itemId: 'refined_oil', amount: 10 },
              'in-1': { itemId: 'hydrogen', amount: 10 },
              'in-2': { itemId: 'coal_ore', amount: 10 },
            },
            outputs: {},
          },
        },
      }),
      1,
    );
    for (let i = 0; i < 600; i++) eng.stepOnce(1 / 60); // 10 seconds
    const tel = eng.getTelemetrySnapshot();
    // 2x stacked thermal power plant -> 2 * 2160 = 4320 kW, burning 2 * 1.5 = 3 HFR/min
    expect(tel.nodes.therm.powerKw).toBeCloseTo(4320, 0);
    expect(tel.global.itemRates.hydrogen_fuel_rod?.consPerMin).toBeCloseTo(3, 0);
    // refine_reforming: 8s cycle yields 3 refined_oil -> 10s => ~3.75 refined_oil produced
    expect(
      tel.nodes.dst.storageSummary?.find((s) => s.itemId === 'refined_oil')?.amount ?? 0,
    ).toBeGreaterThan(3);
  });

  it('supports lava_acid sulfuric_acid pumping, same-system free ILS vs cross-system space_warper consumption, warpStarved, and warper refund', () => {
    // 1. Natural sulfuric_acid vein pumps cleanly via water_pump
    const pumpEng = new FixedTimestepEngine({ tickRateHz: 60 });
    pumpEng.initFromSnapshot(
      {
        activeBoardId: LAVA_ACID_BOARD_ID,
        boards: [{ id: LAVA_ACID_BOARD_ID, planetKind: 'lava_acid', solarMultiplier: 1.45, starSystem: 'volcanic' }],
        nodes: [
          { id: 'solar', boardId: LAVA_ACID_BOARD_ID, buildingId: 'solar_panel', enabled: true, stackCount: 2 },
          { id: 'vein', boardId: LAVA_ACID_BOARD_ID, buildingId: 'ore_vein', enabled: true, stackCount: 1, veinResource: 'sulfuric_acid', veinPorts: 1 },
          { id: 'pump', boardId: LAVA_ACID_BOARD_ID, buildingId: 'water_pump', enabled: true, stackCount: 1 },
        ],
        edges: [
          { id: 'e-v', boardId: LAVA_ACID_BOARD_ID, source: 'vein', sourceHandle: 'out-0', target: 'pump', targetHandle: 'in-0', beltTier: 1, isVeinCoupling: true },
        ],
      },
      makeEngineState({ unlockedTechIds: allNonInfiniteTechs }),
      1,
    );
    for (let i = 0; i < 120; i++) pumpEng.stepOnce(1 / 60);
    expect(pumpEng.getTelemetrySnapshot().nodes.pump.outputBuffers[0]?.itemId).toBe('sulfuric_acid');
    expect(pumpEng.getTelemetrySnapshot().nodes.pump.outputBuffers[0]?.amount ?? 0).toBeGreaterThan(1);

    // 2. Same-system ILS ('home' -> 'home') needs 0 warpers; cross-system ('home' -> 'volcanic') blocks when < 2 warpers and consumes warpers when loaded
    const ilsGraph: EngineGraphSnapshot = {
      activeBoardId: STARTER_BOARD_ID,
      boards: [
        { id: STARTER_BOARD_ID, planetKind: 'terrestrial', solarMultiplier: 1, starSystem: 'home' },
        { id: DESERT_BOARD_ID, planetKind: 'desert', solarMultiplier: 1.3, starSystem: 'home' },
        { id: LAVA_ACID_BOARD_ID, planetKind: 'lava_acid', solarMultiplier: 1.45, starSystem: 'volcanic' },
      ],
      nodes: [
        { id: 'star-h', boardId: STARTER_BOARD_ID, buildingId: 'artificial_star', enabled: true, stackCount: 1 },
        { id: 'star-d', boardId: DESERT_BOARD_ID, buildingId: 'artificial_star', enabled: true, stackCount: 1 },
        { id: 'star-v', boardId: LAVA_ACID_BOARD_ID, buildingId: 'artificial_star', enabled: true, stackCount: 1 },
        {
          id: 'ils-home',
          boardId: STARTER_BOARD_ID,
          buildingId: 'interstellar_logistics_station',
          enabled: true,
          stackCount: 1,
          vesselCount: 5,
          warperCount: 0,
          logisticsSlots: [
            { itemId: 'iron_ingot', localMode: 'storage', remoteMode: 'supply', maxQuota: 5000 },
            { itemId: 'sulfuric_acid', localMode: 'storage', remoteMode: 'demand', maxQuota: 5000 },
          ],
        },
        {
          id: 'ils-desert',
          boardId: DESERT_BOARD_ID,
          buildingId: 'interstellar_logistics_station',
          enabled: true,
          stackCount: 1,
          vesselCount: 5,
          warperCount: 0,
          logisticsSlots: [
            { itemId: 'iron_ingot', localMode: 'storage', remoteMode: 'demand', maxQuota: 5000 },
          ],
        },
        {
          id: 'ils-volc',
          boardId: LAVA_ACID_BOARD_ID,
          buildingId: 'interstellar_logistics_station',
          enabled: true,
          stackCount: 1,
          vesselCount: 5,
          warperCount: 0,
          logisticsSlots: [
            { itemId: 'sulfuric_acid', localMode: 'storage', remoteMode: 'supply', maxQuota: 5000 },
          ],
        },
      ],
      edges: [],
    };

    const ilsEng = new FixedTimestepEngine({ tickRateHz: 60 });
    ilsEng.initFromSnapshot(
      ilsGraph,
      makeEngineState({
        unlockedTechIds: allNonInfiniteTechs,
        warehouse: { space_warper: 50 },
        nodeStates: {
          'star-h': { inputs: { 'in-0': { itemId: 'antimatter_fuel_rod', amount: 10 } }, outputs: {} },
          'star-d': { inputs: { 'in-0': { itemId: 'antimatter_fuel_rod', amount: 10 } }, outputs: {} },
          'star-v': { inputs: { 'in-0': { itemId: 'antimatter_fuel_rod', amount: 10 } }, outputs: {} },
          'ils-home': { inputs: {}, outputs: {}, storage: { iron_ingot: 1000 }, vesselCount: 5, warperCount: 0 },
          'ils-desert': { inputs: {}, outputs: {}, storage: {}, vesselCount: 5, warperCount: 0 },
          'ils-volc': { inputs: {}, outputs: {}, storage: { sulfuric_acid: 1000 }, vesselCount: 5, warperCount: 0 },
        },
      }),
      1,
    );

    for (let i = 0; i < 600; i++) ilsEng.stepOnce(1 / 60);
    const telNoWarp = ilsEng.getTelemetrySnapshot();
    // Same-system transfer succeeded without warpers
    expect(telNoWarp.nodes['ils-desert'].logisticsStorage?.iron_ingot ?? 0).toBeGreaterThan(50);
    // Cross-system transfer blocked with warpStarved = true
    expect(telNoWarp.nodes['ils-home'].logisticsStorage?.sulfuric_acid ?? 0).toBe(0);
    expect(telNoWarp.nodes['ils-home'].warpStarved || telNoWarp.nodes['ils-volc'].warpStarved).toBe(true);

    // Load 20 warpers into ils-volc from backpack
    expect(ilsEng.setLogisticsVehicles('ils-volc', 'warper', 20)).toBe(20);
    expect(ilsEng.getBackpackTotals().space_warper).toBe(30);

    for (let i = 0; i < 1200; i++) ilsEng.stepOnce(1 / 60); // 20s -> > 200 units transferred -> consumes warpers
    const telWithWarp = ilsEng.getTelemetrySnapshot();
    expect(telWithWarp.nodes['ils-home'].logisticsStorage?.sulfuric_acid ?? 0).toBeGreaterThan(200);
    expect(telWithWarp.nodes['ils-volc'].warperCount ?? 20).toBeLessThan(20);
    expect(telWithWarp.nodes['ils-volc'].warpStarved).toBeUndefined();

    // Demolishing ils-volc via patchGraph refunds remaining warpers to backpack
    const warpersLeft = telWithWarp.nodes['ils-volc'].warperCount ?? 0;
    const backpackBefore = ilsEng.getBackpackTotals().space_warper ?? 0;
    ilsEng.patchGraph(
      STARTER_BOARD_ID,
      ilsGraph.nodes.filter((n) => n.id !== 'ils-volc'),
      [],
      ilsGraph.boards,
      true,
    );
    expect(ilsEng.getBackpackTotals().space_warper).toBeCloseTo(backpackBefore + warpersLeft, 0);
  });

  it('enforces mounted logistics_bot requirement and per-item backpackQuotas on storage delivery', () => {
    const graph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'pwr', boardId: 'b1', buildingId: 'wind_turbine', enabled: true, stackCount: 1 },
        { id: 'src', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1, storageOutFilter: 'iron_ingot' },
        { id: 'dst', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1, storageSyncMaterials: true, botCount: 0 },
      ],
      edges: [
        { id: 'e1', boardId: 'b1', source: 'src', sourceHandle: 'out-0', target: 'dst', targetHandle: 'in-0', beltTier: 2 },
      ],
    };
    const eng = new FixedTimestepEngine({ tickRateHz: 60 });
    eng.initFromSnapshot(
      graph,
      makeEngineState({
        warehouse: { iron_ingot: 10, logistics_bot: 6 },
        backpackQuotas: { iron_ingot: 25 },
        nodeStates: {
          src: { inputs: {}, outputs: {}, storage: { iron_ingot: 100 } },
        },
      }),
      1,
    );

    // Without mounted logistics bots, storageSyncMaterials must NOT deliver to backpack
    for (let i = 0; i < 300; i++) eng.stepOnce(1 / 60);
    expect(eng.getBackpackTotals().iron_ingot).toBe(10);
    expect(eng.getTelemetrySnapshot().nodes.dst.botCount).toBe(0);

    // Mount 5 logistics bots from backpack -> storage
    expect(eng.setLogisticsVehicles('dst', 'bot', 5)).toBe(5);
    expect(eng.getBackpackTotals().logistics_bot).toBe(1);
    expect(eng.getTelemetrySnapshot().nodes.dst.botCount).toBe(5);

    for (let i = 0; i < 600; i++) eng.stepOnce(1 / 60);
    // Sync must stop cleanly at quota = 25!
    expect(eng.getBackpackTotals().iron_ingot).toBe(25);
    expect(eng.getTelemetrySnapshot().global.backpackQuotas.iron_ingot).toBe(25);

    // Raising quota to 40 resumes syncing up to 40
    eng.setBackpackQuota('iron_ingot', 40);
    for (let i = 0; i < 600; i++) eng.stepOnce(1 / 60);
    expect(eng.getBackpackTotals().iron_ingot).toBe(40);

    // Unloading 2 bots returns them to backpack; demolishing storage refunds remaining 3 bots
    expect(eng.setLogisticsVehicles('dst', 'bot', -2)).toBe(-2);
    expect(eng.getBackpackTotals().logistics_bot).toBe(3);
    eng.patchGraph('b1', [graph.nodes[0], graph.nodes[1]], [], undefined, true);
    expect(eng.getBackpackTotals().logistics_bot).toBe(6);
  });

  it('supports repeatable Tier 10 infinite techs with scaling white matrix costs, totalUniverseMatrixUploaded, bonuses, and full V5 snapshot round-trip', () => {
    // Check helper math (base 8000 * 1.35^level rounded to 100 => 8000, 10800, 14600)
    expect(getTechCostForLevel('inf_vein_utilization', {}).universe_matrix).toBe(8000);
    expect(
      getTechCostForLevel('inf_vein_utilization', { inf_vein_utilization: 1 }).universe_matrix,
    ).toBe(10800);
    expect(
      getTechCostForLevel('inf_vein_utilization', { inf_vein_utilization: 2 }).universe_matrix,
    ).toBe(14600);
    expect(getEffectiveMiningMultiplier(allNonInfiniteTechs, { inf_vein_utilization: 3 })).toBeCloseTo(
      getMiningBonusMultiplier(allNonInfiniteTechs) * 1.3,
      4,
    );
    expect(getRayTransmissionEfficiency({ inf_ray_transmission: 2 })).toBeCloseTo(
      1 - 0.2 * Math.pow(0.85, 2),
      4,
    );
    expect(getLogisticsCarrierMultiplier({ inf_logistics_carrier: 2 })).toBeCloseTo(1.4, 4);
    expect(getLogisticsBonusMultiplier(allNonInfiniteTechs)).toBeGreaterThanOrEqual(2);
    expect(getResearchSpeedMultiplier({ inf_research_speed: 3 })).toBeCloseTo(1.75, 4);

    const eng = new FixedTimestepEngine({ tickRateHz: 60 });
    eng.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          { id: 'star', boardId: 'b1', buildingId: 'artificial_star', enabled: true, stackCount: 1 },
          { id: 'src', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1, storageOutFilter: 'universe_matrix' },
          { id: 'lab', boardId: 'b1', buildingId: 'matrix_lab_mk2', enabled: true, stackCount: 10, labMode: 'research' },
        ],
        edges: [
          { id: 'e1', boardId: 'b1', source: 'src', sourceHandle: 'out-0', target: 'lab', targetHandle: 'in-5', beltTier: 3 },
        ],
      },
      makeEngineState({
        unlockedTechIds: allNonInfiniteTechs,
        researchQueue: ['inf_vein_utilization'],
        activeTechId: 'inf_vein_utilization',
        techProgress: {
          inf_vein_utilization: { em_matrix: 0, energy_matrix: 0, universe_matrix: 7995 },
        },
        nodeStates: {
          star: { inputs: { 'in-0': { itemId: 'antimatter_fuel_rod', amount: 10 } }, outputs: {} },
          src: { inputs: {}, outputs: {}, storage: { universe_matrix: 100 } },
        },
      }),
      1,
    );

    for (let i = 0; i < 600; i++) eng.stepOnce(1 / 60);
    const notices = eng.drainTechUnlockNotices();
    const infNotice = notices.find((n) => n.techId === 'inf_vein_utilization');
    expect(infNotice).toBeDefined();
    expect(infNotice?.infiniteLevel).toBe(1);

    const tel = eng.getTelemetrySnapshot();
    expect(tel.global.infiniteTechLevels.inf_vein_utilization).toBe(1);
    expect(tel.global.totalUniverseMatrixUploaded).toBeGreaterThanOrEqual(5);
    // Infinite tech is NOT added to unlockedTechIds so it remains repeatedly queueable
    expect(tel.global.unlockedTechIds).not.toContain('inf_vein_utilization');

    // Re-queueing for Lv.2 works and requires 800 universe_matrix
    eng.enqueueTech('inf_vein_utilization', 'append');
    expect(eng.getTelemetrySnapshot().global.researchQueue).toEqual(['inf_vein_utilization']);

    // Snapshot round-trip preserves all V5 fields
    const saved = eng.exportStateSnapshot(99999);
    expect(saved.infiniteTechLevels?.inf_vein_utilization).toBe(1);
    expect(saved.totalUniverseMatrixUploaded).toBeGreaterThanOrEqual(5);
    expect(saved.dysonLayers).toHaveLength(4);

    const restored = new FixedTimestepEngine({ tickRateHz: 60 });
    restored.initFromSnapshot({ activeBoardId: 'b1', nodes: [], edges: [] }, saved, 1);
    const rTel = restored.getTelemetrySnapshot();
    expect(rTel.global.infiniteTechLevels.inf_vein_utilization).toBe(1);
    expect(rTel.global.totalUniverseMatrixUploaded).toBeGreaterThanOrEqual(5);
  });

  it('enforces 4-tier Sorter distance decay (÷1/÷2/÷3), direct-belt exemptions, physical belt transit delay, snapshot persistence, and in-flight cargo refund', () => {
    // 1. Tech unlock progression for Sorters
    expect(getMaxSorterTier(['basic_industry'])).toBe(1);
    expect(getMaxSorterTier(['basic_industry', 'vertical_logistics_1'])).toBe(2);
    expect(getMaxSorterTier(['basic_industry', 'hyper_logistics_2'])).toBe(3);
    expect(getMaxSorterTier(['basic_industry', 'proliferator_tech_2'])).toBe(4);

    // 2. Port distance decay math & direct-belt exemptions
    expect(getEffectivePortSorterRatePerMin(1, 'assembler_mk1', 'in', 'in-0')).toBe(45);
    expect(getEffectivePortSorterRatePerMin(1, 'assembler_mk1', 'in', 'in-1')).toBe(22.5);
    expect(getEffectivePortSorterRatePerMin(1, 'assembler_mk1', 'in', 'in-2')).toBe(15);
    expect(getEffectivePortSorterRatePerMin(2, 'assembler_mk2', 'in', 'in-0')).toBe(90);
    expect(getEffectivePortSorterRatePerMin(2, 'assembler_mk2', 'in', 'in-1')).toBe(45);
    expect(getEffectivePortSorterRatePerMin(2, 'assembler_mk2', 'in', 'in-2')).toBe(30);
    // Mk.III & Mk.IV ignore multi-input distance decay
    expect(getEffectivePortSorterRatePerMin(3, 'assembler_mk3', 'in', 'in-2')).toBe(180);
    expect(getEffectivePortSorterRatePerMin(4, 'assembler_mk3', 'in', 'in-2', undefined, 4)).toBe(3600);
    // Research mode labs do not decay far matrix channels
    expect(getEffectivePortSorterRatePerMin(1, 'matrix_lab', 'in', 'in-5', 'research')).toBe(45);
    // Direct-belt buildings never require sorters
    expect(getEffectivePortSorterRatePerMin(1, 'miner_mk1', 'out', 'out-0')).toBe(Number.POSITIVE_INFINITY);
    expect(getEffectivePortSorterRatePerMin(1, 'splitter', 'in', 'in-0')).toBe(Number.POSITIVE_INFINITY);
    expect(getEffectivePortSorterRatePerMin(1, 'planetary_logistics_station', 'out', 'out-0')).toBe(Number.POSITIVE_INFINITY);
    expect(getEffectivePortSorterRatePerMin(1, 'fluid_tank', 'in', 'in-0')).toBe(Number.POSITIVE_INFINITY);

    // 3. Live 3-input distance decay on craft_super_magnetic_ring (in-2 energetic_graphite capped at 30/m on Mk.I)
    const decayGraph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'star', boardId: 'b1', buildingId: 'artificial_star', enabled: true, stackCount: 1 },
        { id: 'pls', boardId: 'b1', buildingId: 'planetary_logistics_station', enabled: true, stackCount: 1, portOutFilters: { 'out-0': 'electromagnetic_turbine', 'out-1': 'magnet', 'out-2': 'energetic_graphite' } },
        { id: 'asm', boardId: 'b1', buildingId: 'assembler_mk3', enabled: true, stackCount: 6, recipeId: 'craft_super_magnetic_ring' },
      ],
      edges: [
        { id: 'e0', boardId: 'b1', source: 'pls', sourceHandle: 'out-0', target: 'asm', targetHandle: 'in-0', beltTier: 3, sorterTier: 3 },
        { id: 'e1', boardId: 'b1', source: 'pls', sourceHandle: 'out-1', target: 'asm', targetHandle: 'in-1', beltTier: 3, sorterTier: 3 },
        { id: 'e2', boardId: 'b1', source: 'pls', sourceHandle: 'out-2', target: 'asm', targetHandle: 'in-2', beltTier: 3, sorterTier: 1 },
      ],
    };
    const decayEng = new FixedTimestepEngine({ tickRateHz: 60 });
    decayEng.initFromSnapshot(
      decayGraph,
      makeEngineState({
        unlockedTechIds: allNonInfiniteTechs,
        nodeStates: {
          star: { inputs: { 'in-0': { itemId: 'antimatter_fuel_rod', amount: 10 } }, outputs: {} },
          pls: {
            inputs: {},
            outputs: {},
            storage: { electromagnetic_turbine: 1000, magnet: 1000, energetic_graphite: 1000 },
          },
        },
      }),
      1,
    );
    for (let i = 0; i < 600; i++) decayEng.stepOnce(1 / 60);
    const dTel1 = decayEng.getTelemetrySnapshot();
    expect(dTel1.edges.e2.sorterCapPerMin).toBe(15);
    expect(dTel1.edges.e2.flowRatePerMin).toBeCloseTo(15, 0);
    expect(dTel1.edges.e2.sorterBottlenecked).toBe(true);

    // 4. Physical Belt Transit Delay (8 segments on Mk.I belt = 8.0s transit time) + Snapshot Round-Trip + In-Flight Refund
    const transitGraph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'v', boardId: 'b1', buildingId: 'ore_vein', enabled: true, stackCount: 1, veinResource: 'iron_ore', veinPorts: 1 },
        { id: 'm', boardId: 'b1', buildingId: 'miner_mk1', enabled: true, stackCount: 1 },
        { id: 'w', boardId: 'b1', buildingId: 'wind_turbine', enabled: true, stackCount: 1 },
        { id: 'w2', boardId: 'b1', buildingId: 'wind_turbine', enabled: true, stackCount: 1 },
        { id: 'dst', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1 },
      ],
      edges: [
        { id: 'ev', boardId: 'b1', source: 'v', sourceHandle: 'out-0', target: 'm', targetHandle: 'in-0', beltTier: 1, isVeinCoupling: true },
        { id: 'eb', boardId: 'b1', source: 'm', sourceHandle: 'out-0', target: 'dst', targetHandle: 'in-0', beltTier: 1, sorterTier: 2, billedSegments: 8 },
      ],
    };
    const transitEng = new FixedTimestepEngine({ tickRateHz: 60 });
    transitEng.initFromSnapshot(transitGraph, undefined, 1);

    // Step 4.0s (240 ticks < 8.0s transit time): cargo is halfway down belt, 0 delivered to dst!
    for (let i = 0; i < 240; i++) transitEng.stepOnce(1 / 60);
    const midTransit = transitEng.getTelemetrySnapshot();
    expect(midTransit.edges.eb.fillProgress).toBeGreaterThan(0.45);
    expect(midTransit.edges.eb.fillProgress).toBeLessThan(0.55);
    expect(midTransit.edges.eb.inFlightAmount).toBeGreaterThan(5);
    expect(midTransit.nodes.dst.storageSummary ?? []).toHaveLength(0);

    // Export & restore mid-transit snapshot -> preserves leadProgress & inFlightAmount
    const midSaved = transitEng.exportStateSnapshot(5000);
    expect(midSaved.edgeStates?.eb).toBeDefined();
    const transitRestored = new FixedTimestepEngine({ tickRateHz: 60 });
    transitRestored.initFromSnapshot(transitGraph, midSaved, 1);

    // Step another 6.0s (360 ticks -> total 10.0s > 8.0s): leading front arrives at dst!
    for (let i = 0; i < 360; i++) transitRestored.stepOnce(1 / 60);
    const arrivedTel = transitRestored.getTelemetrySnapshot();
    expect(arrivedTel.edges.eb.fillProgress).toBe(1);
    const arrivedOre = arrivedTel.nodes.dst.storageSummary?.find((s) => s.itemId === 'iron_ore')?.amount ?? 0;
    expect(arrivedOre).toBeGreaterThan(2.5);

    // Demolish belt with refundRemovedNodes = true -> in-flight ore on belt refunded to backpack!
    const inFlightBeforeRemove = Math.floor(arrivedTel.edges.eb.inFlightAmount ?? 0);
    const oreInBackpackBefore = transitRestored.getBackpackTotals().iron_ore ?? 0;
    expect(inFlightBeforeRemove).toBeGreaterThanOrEqual(2);
    transitRestored.patchGraph(
      'b1',
      transitGraph.nodes,
      transitGraph.edges.filter((e) => e.id !== 'eb'),
      undefined,
      true,
    );
    expect(transitRestored.getBackpackTotals().iron_ore ?? 0).toBe(
      oreInBackpackBefore + inFlightBeforeRemove,
    );
  });

  it('computes total stored count and scaled item capacity across stacked storage containers', () => {
    // 1. Empty 2-layer storage_mk1 (60 slots) -> 6000 baseline capacity (100/slot)
    const empty2Layer = calcStorageCapacityMetrics([], 60, 60, null);
    expect(empty2Layer.totalStored).toBe(0);
    expect(empty2Layer.maxItemCapacity).toBe(6000);
    expect(empty2Layer.autoLimitItemCapacity).toBe(6000);
    expect(empty2Layer.isEstimated).toBe(false);

    // 2. 4-layer storage_mk2 (240 slots) holding 200/slot circuit_board with 50% auto-limit (120 slots)
    const mk2Stacked = calcStorageCapacityMetrics(
      [{ itemId: 'circuit_board', amount: 1500 }],
      240,
      120,
      'circuit_board',
    );
    expect(mk2Stacked.totalStored).toBe(1500);
    expect(mk2Stacked.maxItemCapacity).toBe(48000);
    expect(mk2Stacked.autoLimitItemCapacity).toBe(24000);
    expect(mk2Stacked.isEstimated).toBe(false);

    // 3. Mixed stack sizes (200/slot circuit_board + 100/slot iron_ingot) -> estimated cap never below stored
    const mixed = calcStorageCapacityMetrics(
      [
        { itemId: 'circuit_board', amount: 200 }, // 1 slot = 200
        { itemId: 'iron_ingot', amount: 150 }, // 2 slots = 200
      ],
      30,
      30,
      'iron_ingot',
    );
    expect(mixed.totalStored).toBe(350);
    expect(mixed.maxItemCapacity).toBe(200 + 200 + 27 * 100);
    expect(mixed.isEstimated).toBe(true);
  });

  it('supports 3-in/3-out independent filters on storage_mk1 and 6-in/6-out independent filters on storage_mk2', () => {
    const mk1Ports = getNodePorts({
      buildingId: 'storage_mk1',
      label: '小仓',
      enabled: true,
      stackCount: 1,
      portOutFilters: {
        'out-0': 'iron_ingot',
        'out-1': 'copper_ingot',
        'out-2': 'stone_brick',
      },
    });
    expect(mk1Ports.inputs.map((p) => p.id)).toEqual(['in-0', 'in-1', 'in-2']);
    expect(mk1Ports.outputs.map((p) => p.id)).toEqual(['out-0', 'out-1', 'out-2']);
    expect(mk1Ports.outputs.map((p) => p.itemId)).toEqual([
      'iron_ingot',
      'copper_ingot',
      'stone_brick',
    ]);

    const mk2Ports = getNodePorts({
      buildingId: 'storage_mk2',
      label: '大仓',
      enabled: true,
      stackCount: 1,
      portOutFilters: {
        'out-0': 'iron_ingot',
        'out-5': 'gear',
      },
    });
    expect(mk2Ports.inputs.map((p) => p.id)).toEqual([
      'in-0',
      'in-1',
      'in-2',
      'in-3',
      'in-4',
      'in-5',
    ]);
    expect(mk2Ports.outputs.map((p) => p.id)).toEqual([
      'out-0',
      'out-1',
      'out-2',
      'out-3',
      'out-4',
      'out-5',
    ]);
    expect(mk2Ports.outputs[0].itemId).toBe('iron_ingot');
    expect(mk2Ports.outputs[5].itemId).toBe('gear');

    // Simulate multi-port independent emission from storage_mk1 (out-0..2) into 3 separate sinks
    const graph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'pod', boardId: 'b1', buildingId: 'landing_pod', enabled: true, stackCount: 1 },
        {
          id: 'mk1',
          boardId: 'b1',
          buildingId: 'storage_mk1',
          enabled: true,
          stackCount: 1,
          portOutFilters: {
            'out-0': 'iron_ingot',
            'out-1': 'copper_ingot',
            'out-2': 'stone_brick',
          },
        },
        { id: 'dst0', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1 },
        { id: 'dst1', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1 },
        { id: 'dst2', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1 },
      ],
      edges: [
        { id: 'e0', boardId: 'b1', source: 'mk1', sourceHandle: 'out-0', target: 'dst0', targetHandle: 'in-0', beltTier: 2 },
        { id: 'e1', boardId: 'b1', source: 'mk1', sourceHandle: 'out-1', target: 'dst1', targetHandle: 'in-1', beltTier: 2 },
        { id: 'e2', boardId: 'b1', source: 'mk1', sourceHandle: 'out-2', target: 'dst2', targetHandle: 'in-2', beltTier: 2 },
      ],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(
      graph,
      makeEngineState({
        nodeStates: {
          mk1: {
            inputs: {},
            outputs: {},
            storage: { iron_ingot: 20, copper_ingot: 20, stone_brick: 20 },
          },
        },
      }),
      1,
    );
    for (let i = 0; i < 960; i++) engine.stepOnce(1 / 60);
    const tel = engine.getTelemetrySnapshot();
    expect(tel.nodes.dst0.storageSummary).toEqual([{ itemId: 'iron_ingot', amount: 20 }]);
    expect(tel.nodes.dst1.storageSummary).toEqual([{ itemId: 'copper_ingot', amount: 20 }]);
    expect(tel.nodes.dst2.storageSummary).toEqual([{ itemId: 'stone_brick', amount: 20 }]);
  });
});

describe('FixedTimestepEngine (DSP-Studio V6 Vanilla Parity)', () => {
  const allNonInfiniteTechs: TechId[] = TECH_TREE_LIST.filter((t) => !t.isInfinite).map(
    (t) => t.id,
  );

  it('registers V6 items, buildings, recipes, tech mounts, set-based planet slots, and vein consumption ratio', () => {
    // 3 new items & construction material registry
    expect(ITEMS_BY_ID.engine.shortCode).toBe('ENG');
    expect(ITEMS_BY_ID.plasma_exciter.shortCode).toBe('PEX');
    expect(ITEMS_BY_ID.annihilation_constraint_sphere.shortCode).toBe('ACS');
    expect(isConstructionMaterial('engine')).toBe(true);
    expect(isConstructionMaterial('plasma_exciter')).toBe(true);
    expect(isConstructionMaterial('annihilation_constraint_sphere')).toBe(true);
    expect(isConstructionMaterial('accumulator_full')).toBe(true);
    expect(isConstructionMaterial('photon_combiner')).toBe(true);

    // 3 new buildings & updated buildCost
    expect(BUILDINGS_BY_ID.magma_fissure.placeable).toBe(false);
    expect(BUILDINGS_BY_ID.magma_fissure.destructible).toBe(false);
    expect(BUILDINGS_BY_ID.geothermal_power_plant.powerKw).toBe(4800);
    expect(BUILDINGS_BY_ID.geothermal_power_plant.stackKind).toBe('generator');
    expect(BUILDINGS_BY_ID.traffic_monitor.powerKw).toBe(0);
    expect(BUILDINGS_BY_ID.water_pump.buildCost?.plasma_exciter).toBe(2);
    expect(BUILDINGS_BY_ID.oil_extractor.buildCost?.plasma_exciter).toBe(4);
    expect(BUILDINGS_BY_ID.oil_refinery.buildCost?.plasma_exciter).toBe(6);
    expect(BUILDINGS_BY_ID.em_rail_ejector.buildCost?.plasma_exciter).toBe(6);
    expect(BUILDINGS_BY_ID.ray_receiver.buildCost?.plasma_exciter).toBe(6);
    expect(BUILDINGS_BY_ID.planetary_logistics_station.buildCost?.plasma_exciter).toBe(12);
    expect(BUILDINGS_BY_ID.interstellar_logistics_station.buildCost?.plasma_exciter).toBe(20);
    expect(BUILDINGS_BY_ID.artificial_star.buildCost?.annihilation_constraint_sphere).toBe(8);

    // 3 new recipes & calibrated logistics_bot recipe
    expect(RECIPES_BY_ID.craft_engine.outputs).toEqual([{ itemId: 'engine', amount: 1 }]);
    expect(RECIPES_BY_ID.craft_plasma_exciter.outputs).toEqual([
      { itemId: 'plasma_exciter', amount: 1 },
    ]);
    expect(RECIPES_BY_ID.craft_annihilation_sphere.outputs).toEqual([
      { itemId: 'annihilation_constraint_sphere', amount: 1 },
    ]);
    expect(RECIPES_BY_ID.craft_logistics_bot.inputs).toEqual([
      { itemId: 'iron_ingot', amount: 2 },
      { itemId: 'engine', amount: 1 },
      { itemId: 'circuit_board', amount: 2 },
    ]);

    // Tech tree mounts & set-based planet slots (unlocking slot 7 must NEVER unlock 5 or 6!)
    expect(TECH_BY_ID.thermal_power.unlockBuildings).toContain('traffic_monitor');
    expect(TECH_BY_ID.fluid_optics.unlockRecipes).toContain('craft_plasma_exciter');
    expect(TECH_BY_ID.vertical_logistics_1.unlockRecipes).toContain('craft_engine');
    expect(TECH_BY_ID.space_warper_systems.unlockBuildings).toContain('geothermal_power_plant');
    expect(TECH_BY_ID.antimatter_artificial_star.unlockRecipes).toContain(
      'craft_annihilation_sphere',
    );
    const gasSlots = getUnlockedPlanetSlots(['basic_industry', 'gas_giant_harvest']);
    expect(Array.from(gasSlots).sort((a, b) => a - b)).toEqual([1, 4, 7]);
    expect(gasSlots.has(5)).toBe(false);
    expect(gasSlots.has(6)).toBe(false);

    // Infinite vein utilization ratio (0.94^Lv)
    expect(getVeinConsumptionRatio({})).toBe(1);
    expect(getVeinConsumptionRatio({ inf_vein_utilization: 1 })).toBeCloseTo(0.94, 6);
    expect(getVeinConsumptionRatio({ inf_vein_utilization: 10 })).toBeCloseTo(0.94 ** 10, 6);
  });

  it('settles 4-tier power grid: geothermal clean power, exchanger discharge priority, fuel throttling, and accumulator surplus', () => {
    // 1. Geothermal coupling rules & magma strength multiplier
    const geoValidationNodes = [
      { id: 'mf', data: { buildingId: 'magma_fissure' as const, label: 'MF', enabled: true, stackCount: 1 } },
      { id: 'fe', data: { buildingId: 'ore_vein' as const, label: 'FE', enabled: true, stackCount: 1, veinResource: 'iron_ore' as const } },
      { id: 'geo', data: { buildingId: 'geothermal_power_plant' as const, label: 'GEO', enabled: true, stackCount: 1 } },
    ];
    expect(
      validateConnection(
        { source: 'mf', sourceHandle: 'out-0', target: 'geo', targetHandle: 'in-0' },
        geoValidationNodes,
        [],
      ).valid,
    ).toBe(true);
    expect(
      validateConnection(
        { source: 'fe', sourceHandle: 'out-0', target: 'geo', targetHandle: 'in-0' },
        geoValidationNodes,
        [],
      ).valid,
    ).toBe(false);

    const geoEng = new FixedTimestepEngine({ tickRateHz: 60 });
    geoEng.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          { id: 'mf', boardId: 'b1', buildingId: 'magma_fissure', enabled: true, stackCount: 1, geothermalStrength: 1.2 },
          { id: 'geo-ok', boardId: 'b1', buildingId: 'geothermal_power_plant', enabled: true, stackCount: 1 },
          { id: 'geo-dry', boardId: 'b1', buildingId: 'geothermal_power_plant', enabled: true, stackCount: 1 },
        ],
        edges: [
          { id: 'e-geo', boardId: 'b1', source: 'mf', sourceHandle: 'out-0', target: 'geo-ok', targetHandle: 'in-0', beltTier: 1, isVeinCoupling: true },
        ],
      },
      makeEngineState({ unlockedTechIds: allNonInfiniteTechs }),
      1,
    );
    geoEng.stepOnce(1 / 60);
    const geoTel = geoEng.getTelemetrySnapshot();
    expect(geoTel.nodes['geo-ok'].status).toBe('RUN');
    expect(geoTel.nodes['geo-ok'].powerKw).toBeCloseTo(4800 * 1.2, 0);
    expect(geoTel.nodes['geo-dry'].status).toBe('STARVED');
    expect(geoTel.nodes['geo-dry'].powerKw).toBe(0);

    // 2. Exchanger discharge priority over fuel plants + zero fuel burn when D2 === 0
    const prioEng = new FixedTimestepEngine({ tickRateHz: 60 });
    prioEng.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          { id: 'exc-dis', boardId: 'b1', buildingId: 'energy_exchanger', enabled: true, stackCount: 1, exchangerMode: 'discharge' },
          { id: 'therm', boardId: 'b1', buildingId: 'thermal_power_plant', enabled: true, stackCount: 2 },
          { id: 'silo', boardId: 'b1', buildingId: 'vertical_launching_silo', enabled: true, stackCount: 1 },
        ],
        edges: [],
      },
      makeEngineState({
        unlockedTechIds: allNonInfiniteTechs,
        nodeStates: {
          'exc-dis': { inputs: { 'in-0': { itemId: 'accumulator_full', amount: 10 } }, outputs: {} },
          therm: { inputs: { 'in-0': { itemId: 'hydrogen_fuel_rod', amount: 10 } }, outputs: {} },
          silo: { inputs: { 'in-0': { itemId: 'small_carrier_rocket', amount: 20 } }, outputs: {} },
        },
      }),
      1,
    );
    for (let i = 0; i < 600; i++) prioEng.stepOnce(1 / 60); // 10s
    const prioTel = prioEng.getTelemetrySnapshot();
    // 18 MW silo covered entirely by 45 MW discharging exchanger (40% load) -> thermal loadRatio === 0 & burns 0 fuel!
    expect(prioTel.nodes['exc-dis'].powerKw).toBeCloseTo(45000, 0);
    expect(prioTel.nodes['exc-dis'].loadRatio).toBeCloseTo(18000 / 45000, 2);
    expect(prioTel.nodes.therm.loadRatio).toBe(0);
    expect(prioTel.nodes.therm.inputBuffers[0]?.amount).toBeCloseTo(10, 5);

    // 3. Idle discharging exchanger does NOT burn accumulators or charge an accumulator_node for free
    const idleExcEng = new FixedTimestepEngine({ tickRateHz: 60 });
    idleExcEng.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          { id: 'exc-dis', boardId: 'b1', buildingId: 'energy_exchanger', enabled: true, stackCount: 1, exchangerMode: 'discharge' },
          { id: 'acc', boardId: 'b1', buildingId: 'accumulator_node', enabled: true, stackCount: 1 },
        ],
        edges: [],
      },
      makeEngineState({
        unlockedTechIds: allNonInfiniteTechs,
        nodeStates: {
          'exc-dis': { inputs: { 'in-0': { itemId: 'accumulator_full', amount: 5 } }, outputs: {} },
          acc: { inputs: {}, outputs: {}, energyKj: 0 },
        },
      }),
      1,
    );
    for (let i = 0; i < 300; i++) idleExcEng.stepOnce(1 / 60);
    const idleExcTel = idleExcEng.getTelemetrySnapshot();
    const idleExcState = idleExcEng.exportStateSnapshot();
    expect(idleExcTel.nodes['exc-dis'].inputBuffers[0]?.amount).toBeCloseTo(5, 5);
    expect(idleExcState.nodeStates.acc?.energyKj ?? 0).toBe(0);

    // 4. Fuel throttling at 50% load vs 0% load
    const throttleEng = new FixedTimestepEngine({ tickRateHz: 60 });
    throttleEng.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          // 1x thermal = 2160 kW; 3x arc_smelter = 1080 kW (exact 50% load)
          { id: 'therm', boardId: 'b1', buildingId: 'thermal_power_plant', enabled: true, stackCount: 1 },
          { id: 'sml', boardId: 'b1', buildingId: 'arc_smelter', enabled: true, stackCount: 3, recipeId: 'smelt_iron_ingot' },
        ],
        edges: [],
      },
      makeEngineState({
        unlockedTechIds: allNonInfiniteTechs,
        nodeStates: {
          therm: { inputs: { 'in-0': { itemId: 'hydrogen_fuel_rod', amount: 10 } }, outputs: {} },
          sml: { inputs: { 'in-0': { itemId: 'iron_ore', amount: 200 } }, outputs: {} },
        },
      }),
      1,
    );
    for (let i = 0; i < 600; i++) throttleEng.stepOnce(1 / 60); // 10s
    const thrTel = throttleEng.getTelemetrySnapshot();
    const thrState = throttleEng.exportStateSnapshot();
    expect(thrTel.nodes.therm.loadRatio).toBeCloseTo(0.5, 2);
    expect(thrTel.nodes.therm.powerKw).toBeCloseTo(2160, 0);
    // HFR full load = 1.5/min -> 50% load = 0.75/min -> 0.125 burned in 10s
    expect(thrState.nodeStates.therm?.inputs['in-0']?.amount).toBeCloseTo(10 - 0.125, 3);
  });

  it('applies vanilla proliferator rules on thermal, fusion, artificial_star, energy_exchanger, and ray_receiver', () => {
    // 1. Energy exchanger Mk.III sprayed accumulators: 90 MW charge/discharge & preserves sprayPoints!
    const excEng = new FixedTimestepEngine({ tickRateHz: 60 });
    excEng.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          // b1: 2x artificial_star = 144 MW powering 1x charging exchanger at 90 MW (Mk.III sprayed empty acc)
          { id: 'star-b1', boardId: 'b1', buildingId: 'artificial_star', enabled: true, stackCount: 2 },
          { id: 'exc-chg', boardId: 'b1', buildingId: 'energy_exchanger', enabled: true, stackCount: 1, exchangerMode: 'charge' },
          // b2: 1x discharging exchanger (Mk.III sprayed full acc -> 90 MW cap) powering 5x silo (90 MW exact)
          { id: 'exc-dis', boardId: 'b2', buildingId: 'energy_exchanger', enabled: true, stackCount: 1, exchangerMode: 'discharge' },
          { id: 'silo-b2', boardId: 'b2', buildingId: 'vertical_launching_silo', enabled: true, stackCount: 5 },
        ],
        edges: [],
      },
      makeEngineState({
        unlockedTechIds: allNonInfiniteTechs,
        nodeStates: {
          'star-b1': { inputs: { 'in-0': { itemId: 'antimatter_fuel_rod', amount: 20 } }, outputs: {} },
          'exc-chg': { inputs: { 'in-0': { itemId: 'accumulator', amount: 10, sprayPoints: 40 } }, outputs: {} },
          'exc-dis': { inputs: { 'in-0': { itemId: 'accumulator_full', amount: 10, sprayPoints: 40 } }, outputs: {} },
          'silo-b2': { inputs: { 'in-0': { itemId: 'small_carrier_rocket', amount: 100 } }, outputs: {} },
        },
      }),
      1,
    );
    for (let i = 0; i < 120; i++) excEng.stepOnce(1 / 60); // 2s -> 2 accumulators at 2x speed!
    const excTel = excEng.getTelemetrySnapshot();
    const excState = excEng.exportStateSnapshot();
    expect(excTel.nodes['exc-chg'].powerKw).toBeCloseTo(-90000, 0);
    expect(excTel.nodes['exc-dis'].powerKw).toBeCloseTo(90000, 0);
    // Output accumulators preserve Mk.III sprayPoints (4 pts per item)
    const chgOut = excState.nodeStates['exc-chg']?.outputs['out-0'];
    const disOut = excState.nodeStates['exc-dis']?.outputs['out-0'];
    expect(chgOut?.amount ?? 0).toBeCloseTo(2, 1);
    expect((chgOut?.sprayPoints ?? 0) / (chgOut?.amount ?? 1)).toBeCloseTo(4, 1);
    expect(disOut?.amount ?? 0).toBeCloseTo(2, 1);
    expect((disOut?.sprayPoints ?? 0) / (disOut?.amount ?? 1)).toBeCloseTo(4, 1);

    // 2. Thermal (+25% power, same burn), Fusion (+25% power, same burn), Artificial Star (+100% power, 2x burn)
    const fuelEng = new FixedTimestepEngine({ tickRateHz: 60 });
    fuelEng.initFromSnapshot(
      {
        activeBoardId: 'b-th',
        nodes: [
          // b-th: Mk.III thermal = 2700 kW; load = 3x em_rail_ejector (3600 kW > 2700 kW, never blocks)
          { id: 'th', boardId: 'b-th', buildingId: 'thermal_power_plant', enabled: true, stackCount: 1 },
          { id: 'ej-th', boardId: 'b-th', buildingId: 'em_rail_ejector', enabled: true, stackCount: 3 },
          // b-fu: Mk.III fusion = 18750 kW; load = 2x silo (36000 kW > 18750 kW, full load)
          { id: 'fu', boardId: 'b-fu', buildingId: 'mini_fusion_plant', enabled: true, stackCount: 1 },
          { id: 'silo-fu', boardId: 'b-fu', buildingId: 'vertical_launching_silo', enabled: true, stackCount: 2 },
          // b-st: Mk.III star = 144000 kW; load = 8x silo (144000 kW exact)
          { id: 'st', boardId: 'b-st', buildingId: 'artificial_star', enabled: true, stackCount: 1 },
          { id: 'silo-st', boardId: 'b-st', buildingId: 'vertical_launching_silo', enabled: true, stackCount: 8 },
        ],
        edges: [],
      },
      makeEngineState({
        unlockedTechIds: allNonInfiniteTechs,
        nodeStates: {
          th: { inputs: { 'in-0': { itemId: 'hydrogen_fuel_rod', amount: 10, sprayPoints: 40 } }, outputs: {} },
          'ej-th': { inputs: { 'in-0': { itemId: 'solar_sail', amount: 200 } }, outputs: {} },
          fu: { inputs: { 'in-0': { itemId: 'deuteron_fuel_rod', amount: 10, sprayPoints: 40 } }, outputs: {} },
          'silo-fu': { inputs: { 'in-0': { itemId: 'small_carrier_rocket', amount: 100 } }, outputs: {} },
          st: { inputs: { 'in-0': { itemId: 'antimatter_fuel_rod', amount: 10, sprayPoints: 40 } }, outputs: {} },
          'silo-st': { inputs: { 'in-0': { itemId: 'small_carrier_rocket', amount: 200 } }, outputs: {} },
        },
      }),
      1,
    );
    for (let i = 0; i < 600; i++) fuelEng.stepOnce(1 / 60); // 10s
    const fuelTel = fuelEng.getTelemetrySnapshot();
    const fuelState = fuelEng.exportStateSnapshot();
    expect(fuelTel.nodes.th.powerKw).toBeCloseTo(2700, 0);
    // Thermal still burns 1.5/min = 0.25 in 10s (extra +25% power without extra burn)
    expect(fuelState.nodeStates.th?.inputs['in-0']?.amount).toBeCloseTo(10 - 0.25, 3);
    expect(fuelTel.nodes.fu.powerKw).toBeCloseTo(18750, 0);
    // Fusion still burns 1.0/min = 0.1667 in 10s
    expect(fuelState.nodeStates.fu?.inputs['in-0']?.amount).toBeCloseTo(10 - 1 / 6, 3);
    expect(fuelTel.nodes.st.powerKw).toBeCloseTo(144000, 0);
    // Artificial star burns 2x (1.0/min = 0.1667 in 10s instead of 0.5/min)
    expect(fuelState.nodeStates.st?.inputs['in-0']?.amount).toBeCloseTo(10 - 1 / 6, 3);

    // 3. Ray receiver photon mode with Mk.III sprayed graviton lens -> 4.0x (12.0 photons/min)
    const rayEng = new FixedTimestepEngine({ tickRateHz: 60 });
    rayEng.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          { id: 'rec', boardId: 'b1', buildingId: 'ray_receiver', enabled: true, stackCount: 1, receiverMode: 'photon' },
        ],
        edges: [],
      },
      makeEngineState({
        unlockedTechIds: allNonInfiniteTechs,
        // 5000 * 96 kW = 480 MW > 240 MW draw of 4.0x photon receiver
        dysonStructurePoints: 5000,
        nodeStates: {
          rec: { inputs: { 'in-0': { itemId: 'graviton_lens', amount: 5, sprayPoints: 20 } }, outputs: {} },
        },
      }),
      1,
    );
    for (let i = 0; i < 600; i++) rayEng.stepOnce(1 / 60); // 10s -> 2.0 photons
    const rayTel = rayEng.getTelemetrySnapshot();
    expect(rayTel.nodes.rec.throughputPerMin).toBeCloseTo(12, 0);
    expect(rayTel.nodes.rec.outputBuffers[0]?.amount).toBeCloseTo(2, 1);
  });

  it('executes recursive hand-craft queues from raw ores and conserves all items on mid-batch cancel', () => {
    const unlocked = getUnlockedRecipes(allNonInfiniteTechs);
    // Plan 1x craft_electric_motor using ONLY iron_ore + copper_ore!
    // Needs: iron_ingot x2 + gear x1 (1 iron_ingot) + magnetic_coil x1 (2 magnet + 1 copper_ingot; recipe yields 2)
    // Raw ores: 3 iron_ore (ingots) + 2 iron_ore (magnets) = 5 iron_ore, 1 copper_ore
    const plan = planRecursiveHandCraft(
      'craft_electric_motor',
      1,
      { iron_ore: 10, copper_ore: 10 },
      unlocked,
    );
    expect(plan.ok).toBe(true);
    expect(plan.leafInputs.iron_ore).toBe(5);
    expect(plan.leafInputs.copper_ore).toBe(1);
    expect(plan.steps.length).toBeGreaterThanOrEqual(4);
    expect(plan.steps[plan.steps.length - 1].recipeId).toBe('craft_electric_motor');

    const emptyMaterials = {
      iron_ingot: 0,
      copper_ingot: 0,
      stone_brick: 0,
      gear: 0,
      magnetic_coil: 0,
      circuit_board: 0,
    };
    const eng = new FixedTimestepEngine({ tickRateHz: 60 });
    eng.initFromSnapshot(
      { activeBoardId: 'b1', nodes: [], edges: [] },
      makeEngineState({
        unlockedTechIds: allNonInfiniteTechs,
        materials: emptyMaterials,
        warehouse: { iron_ore: 10, copper_ore: 10 },
      }),
      1,
    );

    const enq = eng.enqueueCraft('craft_electric_motor', 1);
    expect(enq).toBe(true);
    expect(eng.getBackpackTotals().iron_ore).toBe(5);
    expect(eng.getBackpackTotals().copper_ore).toBe(9);
    const queueBefore = eng.getTelemetrySnapshot().global.craftQueue;
    expect(queueBefore.length).toBe(plan.steps.length);
    const batchId = queueBefore[0].batchId;
    expect(batchId).toBeTruthy();

    // Run until all jobs complete (~20s)
    for (let i = 0; i < 1800; i++) eng.stepOnce(1 / 60);
    const totals = eng.getBackpackTotals();
    expect(eng.getTelemetrySnapshot().global.craftQueue.length).toBe(0);
    expect(totals.electric_motor).toBe(1);
    // Surplus 1 magnetic_coil (from batch of 2 where motor needed 1) deposited cleanly to warehouse!
    expect(totals.magnetic_coil).toBe(1);
    expect(totals.iron_ore).toBe(5);
    expect(totals.copper_ore).toBe(9);

    // Mid-batch cancel conservation check: craft 1x logistics_bot from raw ores, let first step complete, then cancel
    const cancelEng = new FixedTimestepEngine({ tickRateHz: 60 });
    cancelEng.initFromSnapshot(
      { activeBoardId: 'b1', nodes: [], edges: [] },
      makeEngineState({
        unlockedTechIds: allNonInfiniteTechs,
        materials: emptyMaterials,
        warehouse: { iron_ore: 20, copper_ore: 20 },
      }),
      1,
    );
    const enqBot = cancelEng.enqueueCraft('craft_logistics_bot', 1);
    expect(enqBot).toBe(true);
    // Run 3.5s so at least 1 prerequisite step finishes and transfers intermediates to downstream reservedInputs
    for (let i = 0; i < 210; i++) cancelEng.stepOnce(1 / 60);
    const activeQueue = cancelEng.getTelemetrySnapshot().global.craftQueue;
    expect(activeQueue.length).toBeGreaterThan(0);
    expect(cancelEng.cancelCraft(activeQueue[0].id)).toBe(true);
    expect(cancelEng.getTelemetrySnapshot().global.craftQueue.length).toBe(0);

    // Total iron & copper atom conservation across warehouse items (1 iron_ingot = 1 Fe, 1 magnet = 1 Fe, 1 copper_ingot = 1 Cu, 2 magnetic_coil = 2 Fe + 1 Cu, 2 circuit_board = 2 Fe + 1 Cu, 1 engine = 1 Fe + 2.5 Cu -> wait: 1 magnetic_coil = 1 Fe + 0.5 Cu)
    const afterCancel = cancelEng.getBackpackTotals();
    const feAtoms =
      (afterCancel.iron_ore ?? 0) +
      (afterCancel.iron_ingot ?? 0) +
      (afterCancel.magnet ?? 0) +
      (afterCancel.magnetic_coil ?? 0) * 1 +
      (afterCancel.circuit_board ?? 0) * 1 +
      (afterCancel.engine ?? 0) * 1;
    const cuAtoms =
      (afterCancel.copper_ore ?? 0) +
      (afterCancel.copper_ingot ?? 0) +
      (afterCancel.magnetic_coil ?? 0) * 0.5 +
      (afterCancel.circuit_board ?? 0) * 0.5 +
      (afterCancel.engine ?? 0) * 2.5;
    expect(feAtoms).toBeCloseTo(20, 5);
    expect(cuAtoms).toBeCloseTo(20, 5);
  });

  it('passes cargo losslessly through traffic_monitor (0 kW, stack & spray preserved) and surfaces boardAlerts', () => {
    const eng = new FixedTimestepEngine({ tickRateHz: 60 });
    eng.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          { id: 'pod', boardId: 'b1', buildingId: 'landing_pod', enabled: true, stackCount: 1 },
          { id: 'src', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1, portOutFilters: { 'out-0': 'iron_ingot' } },
          {
            id: 'mon-below',
            boardId: 'b1',
            buildingId: 'traffic_monitor',
            enabled: true,
            stackCount: 1,
            monitorTargetRate: 1200, // higher than actual Mk.II 720/min -> alarm!
            monitorCondition: 'below',
          },
          { id: 'dst', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1 },
        ],
        edges: [
          { id: 'e-in', boardId: 'b1', source: 'src', sourceHandle: 'out-0', target: 'mon-below', targetHandle: 'in-0', beltTier: 1, sorterTier: 2 },
          { id: 'e-out', boardId: 'b1', source: 'mon-below', sourceHandle: 'out-0', target: 'dst', targetHandle: 'in-0', beltTier: 1, sorterTier: 2 },
        ],
      },
      makeEngineState({
        unlockedTechIds: allNonInfiniteTechs,
        nodeStates: {
          src: {
            inputs: {},
            outputs: {},
            storage: { iron_ingot: 2000 },
            storageSprayPoints: { iron_ingot: 8000 }, // Mk.III sprayed
          },
        },
      }),
      1,
    );

    for (let i = 0; i < 300; i++) eng.stepOnce(1 / 60); // 5s
    const tel = eng.getTelemetrySnapshot();
    expect(tel.nodes['mon-below'].powerKw).toBe(0);
    expect(tel.nodes['mon-below'].monitorAlarm).toBe(true);
    expect(tel.global.boardAlerts.b1?.monitorAlarmCount).toBe(1);
    expect(tel.global.boardAlerts.b1?.lowPower).toBe(false);
    // Cargo arrived in dst preserving sprayPoints
    const st = eng.exportStateSnapshot().nodeStates.dst;
    const dstAmt = st?.storage?.iron_ingot ?? 0;
    const dstSpray = st?.storageSprayPoints?.iron_ingot ?? 0;
    expect(dstAmt).toBeGreaterThan(5);
    expect(dstSpray / dstAmt).toBeCloseTo(4, 1);

    // Blocked condition alarm when downstream is completely full
    const blkEng = new FixedTimestepEngine({ tickRateHz: 60 });
    blkEng.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          { id: 'mon-blk', boardId: 'b1', buildingId: 'traffic_monitor', enabled: true, stackCount: 1, monitorTargetRate: 60, monitorCondition: 'blocked' },
        ],
        edges: [],
      },
      makeEngineState({
        unlockedTechIds: allNonInfiniteTechs,
        nodeStates: {
          'mon-blk': {
            inputs: { 'in-0': { itemId: 'iron_ingot', amount: 30 } },
            outputs: { 'out-0': { itemId: 'iron_ingot', amount: 120 } }, // full output (clamped to cap)
          },
        },
      }),
      1,
    );
    for (let i = 0; i < 60; i++) blkEng.stepOnce(1 / 60);
    const blkTel = blkEng.getTelemetrySnapshot();
    expect(blkTel.nodes['mon-blk'].monitorAlarm).toBe(true);
    expect(blkTel.global.boardAlerts.b1?.monitorAlarmCount).toBe(1);
  });

  it('supports storageRecycleOverflow and same-planet box-to-box bot logistics preserving sprayPoints', () => {
    const eng = new FixedTimestepEngine({ tickRateHz: 60 });
    eng.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          { id: 'pod', boardId: 'b1', buildingId: 'landing_pod', enabled: true, stackCount: 1 },
          {
            id: 'box-rec',
            boardId: 'b1',
            buildingId: 'storage_mk1',
            enabled: true,
            stackCount: 1,
            storageSyncMaterials: true,
            storageRecycleOverflow: true,
          },
          {
            id: 'box-empty-unfiltered',
            boardId: 'b1',
            buildingId: 'storage_mk1',
            enabled: true,
            stackCount: 1,
            storageSyncMaterials: true,
            storageRecycleOverflow: true,
          },
          {
            id: 'box-filtered-empty',
            boardId: 'b1',
            buildingId: 'storage_mk1',
            enabled: true,
            stackCount: 1,
            storageOutFilter: 'stone_brick',
            storageRecycleOverflow: true,
          },
          {
            id: 'box-sup',
            boardId: 'b1',
            buildingId: 'storage_mk1',
            enabled: true,
            stackCount: 1,
            boxLogisticsMode: 'supply',
            boxLogisticsItem: 'circuit_board',
          },
          {
            id: 'box-dem',
            boardId: 'b1',
            buildingId: 'storage_mk1',
            enabled: true,
            stackCount: 1,
            boxLogisticsMode: 'demand',
            boxLogisticsItem: 'circuit_board',
          },
        ],
        edges: [],
      },
      makeEngineState({
        unlockedTechIds: allNonInfiniteTechs,
        warehouse: { iron_ingot: 120, copper_ingot: 90, stone_brick: 80 }, // iron 70 excess, copper 70 excess (no matching box!), stone_brick 30 excess (matches filtered box)
        backpackQuotas: { iron_ingot: 50, copper_ingot: 20, stone_brick: 50 },
        nodeStates: {
          'box-rec': { inputs: {}, outputs: {}, storage: { iron_ingot: 10 }, botCount: 5 },
          'box-empty-unfiltered': { inputs: {}, outputs: {}, storage: {}, botCount: 5 },
          'box-filtered-empty': { inputs: {}, outputs: {}, storage: {}, botCount: 5 },
          'box-sup': {
            inputs: {},
            outputs: {},
            storage: { circuit_board: 40 },
            storageSprayPoints: { circuit_board: 160 }, // Mk.III sprayed
            botCount: 5,
          },
          'box-dem': { inputs: {}, outputs: {}, storage: {}, botCount: 5 },
        },
      }),
      1,
    );

    let sawBotFlight = false;
    // 5 bots @ 30/min = 150/min = 2.5/s -> 70 overflow needs 28s; run 35s (2100 ticks)
    for (let i = 0; i < 2100; i++) {
      eng.stepOnce(1 / 60);
      if (eng.getTelemetrySnapshot().global.logisticsFlights.some((f) => f.kind === 'bot')) {
        sawBotFlight = true;
      }
    }

    const tel = eng.getTelemetrySnapshot();
    const state = eng.exportStateSnapshot();
    expect(sawBotFlight).toBe(true);
    // Overflow recycled from backpack (120 -> 50) into box-rec (10 + 70 = 80)
    expect(eng.getBackpackTotals().iron_ingot).toBe(50);
    expect(state.nodeStates['box-rec']?.storage?.iron_ingot).toBe(80);
    // Unmatched construction material (copper_ingot) MUST NOT contaminate box-rec or empty unfiltered box
    expect(eng.getBackpackTotals().copper_ingot).toBe(90);
    expect(state.nodeStates['box-rec']?.storage?.copper_ingot ?? 0).toBe(0);
    expect(state.nodeStates['box-empty-unfiltered']?.storage?.copper_ingot ?? 0).toBe(0);
    expect(state.nodeStates['box-empty-unfiltered']?.storage?.iron_ingot ?? 0).toBe(0);
    // Empty box with explicit storageOutFilter recycles only its filtered item (stone_brick 80 -> 50)
    expect(eng.getBackpackTotals().stone_brick).toBe(50);
    expect(state.nodeStates['box-filtered-empty']?.storage?.stone_brick).toBe(30);
    expect(state.nodeStates['box-filtered-empty']?.storage?.copper_ingot ?? 0).toBe(0);
    // Box-to-box bot transferred circuit_board preserving Mk.III sprayPoints
    const demAmt = state.nodeStates['box-dem']?.storage?.circuit_board ?? 0;
    const demSpray = state.nodeStates['box-dem']?.storageSprayPoints?.circuit_board ?? 0;
    expect(demAmt).toBeGreaterThan(0);
    expect(demSpray / demAmt).toBeCloseTo(4, 1);
    expect(tel.nodes['box-dem'].storageSummary?.find((s) => s.itemId === 'circuit_board')?.amount).toBe(
      demAmt,
    );
  });

  it('storage_mini takes proliferator by box delivery with no bots of its own and feeds a spray coater', () => {
    const base = { boardId: 'b1', enabled: true, stackCount: 1 } as const;
    const eng = new FixedTimestepEngine({ tickRateHz: 60 });
    eng.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          { ...base, id: 'pod', buildingId: 'landing_pod' },
          {
            ...base,
            id: 'sup',
            buildingId: 'storage_mk1',
            boxLogisticsMode: 'supply',
            boxLogisticsItem: 'proliferator_mk1',
          },
          {
            ...base,
            id: 'mini',
            buildingId: 'storage_mini',
            boxLogisticsMode: 'demand',
            boxLogisticsItem: 'proliferator_mk1',
          },
          { ...base, id: 'coater', buildingId: 'spray_coater' },
        ],
        edges: [
          { id: 'e', boardId: 'b1', source: 'mini', sourceHandle: 'out-0', target: 'coater', targetHandle: 'in-1', beltTier: 1 },
        ],
      },
      makeEngineState({
        unlockedTechIds: allNonInfiniteTechs,
        warehouse: { iron_ingot: 50, proliferator_mk1: 2000 },
        nodeStates: {
          sup: { inputs: {}, outputs: {}, storage: { proliferator_mk1: 1000 }, botCount: 5 },
        },
      }),
      1,
    );
    for (let i = 0; i < 1800; i++) eng.stepOnce(1 / 60);

    const tel = eng.getTelemetrySnapshot();
    expect(tel.nodes.coater.proliferatorTier).toBe(1);
    expect(tel.nodes.coater.proliferatorCharges).toBeGreaterThan(0);
    expect(tel.nodes.mini.storageSummary?.[0]?.itemId).toBe('proliferator_mk1');

    // Holds one item only, and never more than 4 slots of it
    expect(eng.transferBackpackToStorage('mini', 'iron_ingot', 10)).toBe(0);
    eng.transferBackpackToStorage('mini', 'proliferator_mk1', 2000);
    for (let i = 0; i < 120; i++) eng.stepOnce(1 / 60);
    const cap = 4 * ITEMS_BY_ID.proliferator_mk1.stackSize;
    const held = eng.exportStateSnapshot().nodeStates.mini?.storage?.proliferator_mk1 ?? 0;
    expect(held).toBeGreaterThan(cap - 5);
    expect(held).toBeLessThanOrEqual(cap + 0.01);
  });

  it('single-item storage locks to its first item, or to the assigned one after the old stock leaves', () => {
    expect(canSingleItemStorageAccept({}, null, 'gear')).toBe(true);
    expect(canSingleItemStorageAccept({ gear: 0.4 }, null, 'iron_ingot')).toBe(false);
    expect(canSingleItemStorageAccept({ gear: 5 }, null, 'gear')).toBe(true);
    expect(canSingleItemStorageAccept({}, 'gear', 'iron_ingot')).toBe(false);
    expect(canSingleItemStorageAccept({ iron_ingot: 5 }, 'gear', 'gear')).toBe(false);
    expect(canSingleItemStorageAccept({ iron_ingot: 0.4 }, 'gear', 'gear')).toBe(true);
    // Switching delivery off releases the reservation
    expect(
      getSingleItemStorageAssignment({ boxLogisticsMode: 'demand', boxLogisticsItem: 'gear' }),
    ).toBe('gear');
    expect(
      getSingleItemStorageAssignment({ boxLogisticsMode: 'none', boxLogisticsItem: 'gear' }),
    ).toBeNull();
  });

  it('extractEdgeToBackpack extracts all belt cargo, clears mismatch deadlock, and respects backpack headroom', () => {
    const eng = new FixedTimestepEngine({ tickRateHz: 60 });
    eng.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          { id: 'pod', boardId: 'b1', buildingId: 'landing_pod', enabled: true, stackCount: 1 },
          { id: 'src', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1 },
          {
            id: 'asm',
            boardId: 'b1',
            buildingId: 'assembler_mk1',
            enabled: true,
            stackCount: 1,
            recipeId: 'craft_gear', // expects iron_ingot
          },
        ],
        edges: [
          {
            id: 'e-jammed',
            boardId: 'b1',
            source: 'src',
            sourceHandle: 'out-0',
            target: 'asm',
            targetHandle: 'in-0',
            beltTier: 1,
            billedSegments: 6,
          },
        ],
      },
      makeEngineState({
        unlockedTechIds: allNonInfiniteTechs,
        warehouse: { copper_ingot: 10 },
        nodeStates: {
          src: { inputs: {}, outputs: {}, storage: {} },
        },
        edgeStates: {
          'e-jammed': {
            inFlightItemId: 'copper_ingot',
            inFlightAmount: 14.6,
            inFlightSprayPoints: 29.2,
            leadProgress: 1,
          },
        },
      }),
      1,
    );

    // Run 10 ticks -> mismatch deadlock on e-jammed
    for (let i = 0; i < 10; i++) eng.stepOnce(1 / 60);
    const jammedTel = eng.getTelemetrySnapshot();
    expect(jammedTel.edges['e-jammed'].blocked).toBe(true);
    expect(jammedTel.edges['e-jammed'].blockedReason).toBe('mismatch');
    expect(jammedTel.edges['e-jammed'].inFlightAmount).toBeCloseTo(14.6, 1);

    // One-click extract: moves 14 whole copper_ingot to backpack and clears the belt completely
    const res = eng.extractEdgeToBackpack('e-jammed');
    expect(res).toEqual({ itemId: 'copper_ingot', moved: 14, cleared: true });
    expect(eng.getBackpackTotals().copper_ingot).toBe(24);

    const clearedTel = eng.getTelemetrySnapshot();
    expect(clearedTel.edges['e-jammed'].inFlightAmount).toBeUndefined();
    expect(clearedTel.edges['e-jammed'].blocked).toBe(false);
    expect(clearedTel.edges['e-jammed'].itemId).toBeNull();

    // Partial extraction when backpack only has limited headroom (basic_industry = 20 slots; 19 filler slots + 1 copper_ingot slot with 5 headroom)
    const copperStack = ITEMS_BY_ID.copper_ingot.stackSize;
    const fullWh: Record<string, number> = {
      copper_ingot: copperStack - 5,
    };
    const fillerItems = [
      'iron_ore',
      'copper_ore',
      'stone_ore',
      'coal_ore',
      'silicon_ore',
      'titanium_ore',
      'iron_ingot',
      'magnet',
      'stone_brick',
      'glass',
      'energetic_graphite',
      'steel',
      'high_purity_silicon',
      'crystal_silicon',
      'titanium_ingot',
      'diamond',
      'titanium_alloy',
      'gear',
      'magnetic_coil',
    ] as const;
    for (const fid of fillerItems) {
      fullWh[fid] = 1;
    }

    const engPartial = new FixedTimestepEngine({ tickRateHz: 60 });
    engPartial.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          { id: 'pod', boardId: 'b1', buildingId: 'landing_pod', enabled: true, stackCount: 1 },
          { id: 'src', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1 },
          { id: 'dst', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1 },
        ],
        edges: [
          {
            id: 'e-part',
            boardId: 'b1',
            source: 'src',
            sourceHandle: 'out-0',
            target: 'dst',
            targetHandle: 'in-0',
            beltTier: 1,
            billedSegments: 6,
          },
        ],
      },
      makeEngineState({
        unlockedTechIds: ['basic_industry'],
        warehouse: fullWh,
        edgeStates: {
          'e-part': {
            inFlightItemId: 'copper_ingot',
            inFlightAmount: 12.4,
            inFlightSprayPoints: 24.8,
            leadProgress: 0.5,
          },
        },
      }),
      1,
    );

    const partialRes = engPartial.extractEdgeToBackpack('e-part');
    expect(partialRes).toEqual({ itemId: 'copper_ingot', moved: 5, cleared: false });
    expect(engPartial.getBackpackTotals().copper_ingot).toBe(copperStack);
    expect(engPartial.getTelemetrySnapshot().edges['e-part'].inFlightAmount).toBeCloseTo(7.4, 1);

    // Backpack now has 0 headroom for copper_ingot -> next extract moves 0 and preserves remaining cargo
    const blockedRes = engPartial.extractEdgeToBackpack('e-part');
    expect(blockedRes).toEqual({ itemId: 'copper_ingot', moved: 0, cleared: false });
    expect(engPartial.getTelemetrySnapshot().edges['e-part'].inFlightAmount).toBeCloseTo(7.4, 1);
  });

  it('supports miner_mk2 overclock (x^2 power), minerDirectSupply drone pickup, PLS minLoadPercent, and ILS collectFromOrbital', () => {
    // 1. miner_mk2 overclock 200% (360/m, -4800 kW) & 300% (540/m, -10800 kW) + standby (-60 kW)
    const runOverclock = (ratio: number, blocked = false) => {
      const eng = new FixedTimestepEngine({ tickRateHz: 60 });
      eng.initFromSnapshot(
        {
          activeBoardId: 'b1',
          nodes: [
            { id: 'star', boardId: 'b1', buildingId: 'artificial_star', enabled: true, stackCount: 1 },
            { id: 'vein', boardId: 'b1', buildingId: 'ore_vein', enabled: true, stackCount: 1, veinResource: 'iron_ore', veinPorts: 1, veinReserve: 500_000 },
            { id: 'm2', boardId: 'b1', buildingId: 'miner_mk2', enabled: true, stackCount: 1, minerOverclockRatio: ratio },
          ],
          edges: [
            { id: 'e-v', boardId: 'b1', source: 'vein', sourceHandle: 'out-0', target: 'm2', targetHandle: 'in-0', beltTier: 1, isVeinCoupling: true },
          ],
        },
        makeEngineState({
          unlockedTechIds: ['basic_industry'],
          nodeStates: {
            star: { inputs: { 'in-0': { itemId: 'antimatter_fuel_rod', amount: 10 } }, outputs: {} },
            ...(blocked
              ? { m2: { inputs: {}, outputs: { 'out-0': { itemId: 'iron_ore', amount: 100 } }, storage: { iron_ore: 500 } } }
              : {}),
          },
        }),
        1,
      );
      for (let i = 0; i < 180; i++) eng.stepOnce(1 / 60); // 3s for EMA convergence (well within 500-cap direct pool)
      return eng.getTelemetrySnapshot().nodes.m2;
    };

    const oc2 = runOverclock(2);
    expect(oc2.throughputPerMin).toBeCloseTo(360, 0);
    expect(oc2.powerKw).toBeCloseTo(-4800, 0);

    const oc3 = runOverclock(3);
    expect(oc3.throughputPerMin).toBeCloseTo(540, 0);
    expect(oc3.powerKw).toBeCloseTo(-10800, 0);

    const oc3Standby = runOverclock(3, true);
    expect(oc3Standby.status).toBe('BLOCKED');
    expect(oc3Standby.powerKw).toBeCloseTo(-60, 1);

    // 2. minerDirectSupply internal 500-cap pool picked up by same-board PLS drones
    const dirEng = new FixedTimestepEngine({ tickRateHz: 60 });
    dirEng.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          { id: 'star', boardId: 'b1', buildingId: 'artificial_star', enabled: true, stackCount: 1 },
          { id: 'vein', boardId: 'b1', buildingId: 'ore_vein', enabled: true, stackCount: 1, veinResource: 'iron_ore', veinPorts: 1, veinReserve: 500_000 },
          { id: 'm2', boardId: 'b1', buildingId: 'miner_mk2', enabled: true, stackCount: 1, minerDirectSupply: true, minerOverclockRatio: 2 },
          {
            id: 'pls',
            boardId: 'b1',
            buildingId: 'planetary_logistics_station',
            enabled: true,
            stackCount: 1,
            logisticsSlots: [{ itemId: 'iron_ore', localMode: 'demand', maxQuota: 1000 }],
          },
        ],
        edges: [
          { id: 'e-v', boardId: 'b1', source: 'vein', sourceHandle: 'out-0', target: 'm2', targetHandle: 'in-0', beltTier: 1, isVeinCoupling: true },
        ],
      },
      makeEngineState({
        unlockedTechIds: allNonInfiniteTechs,
        nodeStates: {
          star: { inputs: { 'in-0': { itemId: 'antimatter_fuel_rod', amount: 10 } }, outputs: {} },
          pls: { inputs: {}, outputs: {}, storage: {}, droneCount: 10 },
        },
      }),
      1,
    );
    for (let i = 0; i < 1200; i++) dirEng.stepOnce(1 / 60); // 20s (fills out-0 then supplies 500-cap drone pool)
    const plsIron = dirEng.exportStateSnapshot().nodeStates.pls?.storage?.iron_ore ?? 0;
    expect(plsIron).toBeGreaterThan(20);

    // 3. PLS minLoadPercent: 100 blocks dispatch below full drone load, dispatches once full
    const minLoadEng = new FixedTimestepEngine({ tickRateHz: 60 });
    minLoadEng.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          { id: 'star', boardId: 'b1', buildingId: 'artificial_star', enabled: true, stackCount: 1 },
          {
            id: 'pls-sup',
            boardId: 'b1',
            buildingId: 'planetary_logistics_station',
            enabled: true,
            stackCount: 1,
            minLoadPercent: 100,
            logisticsSlots: [{ itemId: 'iron_ingot', localMode: 'supply', maxQuota: 1000 }],
          },
          {
            id: 'pls-dem',
            boardId: 'b1',
            buildingId: 'planetary_logistics_station',
            enabled: true,
            stackCount: 1,
            minLoadPercent: 100,
            logisticsSlots: [{ itemId: 'iron_ingot', localMode: 'demand', maxQuota: 1000 }],
          },
        ],
        edges: [],
      },
      makeEngineState({
        unlockedTechIds: ['basic_industry', 'planetary_logistics'], // base drone cap = 50
        nodeStates: {
          star: { inputs: { 'in-0': { itemId: 'antimatter_fuel_rod', amount: 10 } }, outputs: {} },
          'pls-sup': { inputs: {}, outputs: {}, storage: { iron_ingot: 20 }, droneCount: 5 },
          'pls-dem': { inputs: {}, outputs: {}, storage: {}, droneCount: 5 },
        },
      }),
      1,
    );
    for (let i = 0; i < 300; i++) minLoadEng.stepOnce(1 / 60);
    // 20 < 50 (100% of drone capacity) -> must NOT dispatch!
    expect(minLoadEng.exportStateSnapshot().nodeStates['pls-dem']?.storage?.iron_ingot ?? 0).toBe(0);

    // 4. ILS collectFromOrbital: false skips orbital_collector, true collects from it
    const runOrbitalCollect = (collectFromOrbital: boolean) => {
      const eng = new FixedTimestepEngine({ tickRateHz: 60 });
      eng.initFromSnapshot(
        {
          activeBoardId: STARTER_BOARD_ID,
          boards: [
            { id: STARTER_BOARD_ID, planetKind: 'terrestrial', solarMultiplier: 1, starSystem: 'home' },
            { id: GAS_GIANT_BOARD_ID, planetKind: 'gas_giant', solarMultiplier: 0.7, starSystem: 'home' },
          ],
          nodes: [
            { id: 'star', boardId: STARTER_BOARD_ID, buildingId: 'artificial_star', enabled: true, stackCount: 1 },
            { id: 'vein-h2', boardId: GAS_GIANT_BOARD_ID, buildingId: 'ore_vein', enabled: true, stackCount: 1, veinResource: 'deuterium', veinPorts: 1 },
            { id: 'orb', boardId: GAS_GIANT_BOARD_ID, buildingId: 'orbital_collector', enabled: true, stackCount: 1 },
            {
              id: 'ils',
              boardId: STARTER_BOARD_ID,
              buildingId: 'interstellar_logistics_station',
              enabled: true,
              stackCount: 1,
              collectFromOrbital,
              logisticsSlots: [{ itemId: 'hydrogen', localMode: 'storage', remoteMode: 'demand', maxQuota: 2000 }],
            },
          ],
          edges: [
            { id: 'e-orb', boardId: GAS_GIANT_BOARD_ID, source: 'vein-h2', sourceHandle: 'out-0', target: 'orb', targetHandle: 'in-0', beltTier: 1, isVeinCoupling: true },
          ],
        },
        makeEngineState({
          unlockedTechIds: allNonInfiniteTechs,
          nodeStates: {
            star: { inputs: { 'in-0': { itemId: 'antimatter_fuel_rod', amount: 10 } }, outputs: {} },
            orb: { inputs: {}, outputs: {}, storage: { hydrogen: 500, deuterium: 100 } },
            ils: { inputs: {}, outputs: {}, storage: {}, vesselCount: 5 },
          },
        }),
        1,
      );
      for (let i = 0; i < 900; i++) eng.stepOnce(1 / 60); // 15s
      return eng.exportStateSnapshot().nodeStates.ils?.storage?.hydrogen ?? 0;
    };
    expect(runOrbitalCollect(false)).toBe(0);
    expect(runOrbitalCollect(true)).toBeGreaterThan(0);
  });

  it('supports [07] Ice Giant orbital_collector, legacy lava magma backfill, and per-star-system dysonBySystem isolation', () => {
    // 1. Ice giant orbital_collector ports & production (fire_ice 120/m + hydrogen 60/m)
    const icePorts = getNodePorts({
      buildingId: 'orbital_collector',
      label: 'ORB',
      enabled: true,
      stackCount: 1,
      veinResource: 'fire_ice',
    });
    expect(icePorts.outputs.map((p) => p.itemId)).toEqual(['fire_ice', 'hydrogen']);

    const iceEng = new FixedTimestepEngine({ tickRateHz: 60 });
    iceEng.initFromSnapshot(
      {
        activeBoardId: ICE_GIANT_BOARD_ID,
        boards: [
          { id: ICE_GIANT_BOARD_ID, planetKind: 'ice_giant', solarMultiplier: 0.55, starSystem: 'home' },
          { id: STARTER_BOARD_ID, planetKind: 'terrestrial', solarMultiplier: 1, starSystem: 'home' },
        ],
        nodes: [
          { id: 'vein-fi', boardId: ICE_GIANT_BOARD_ID, buildingId: 'ore_vein', enabled: true, stackCount: 1, veinResource: 'fire_ice', veinPorts: 1 },
          { id: 'orb-ice', boardId: ICE_GIANT_BOARD_ID, buildingId: 'orbital_collector', enabled: true, stackCount: 1, veinResource: 'fire_ice' },
          { id: 'star', boardId: STARTER_BOARD_ID, buildingId: 'artificial_star', enabled: true, stackCount: 1 },
          {
            id: 'ils',
            boardId: STARTER_BOARD_ID,
            buildingId: 'interstellar_logistics_station',
            enabled: true,
            stackCount: 1,
            collectFromOrbital: true,
            logisticsSlots: [{ itemId: 'fire_ice', localMode: 'storage', remoteMode: 'demand', maxQuota: 1000 }],
          },
        ],
        edges: [
          { id: 'e-fi', boardId: ICE_GIANT_BOARD_ID, source: 'vein-fi', sourceHandle: 'out-0', target: 'orb-ice', targetHandle: 'in-0', beltTier: 1, isVeinCoupling: true },
        ],
      },
      makeEngineState({
        unlockedTechIds: allNonInfiniteTechs,
        nodeStates: {
          star: { inputs: { 'in-0': { itemId: 'antimatter_fuel_rod', amount: 10 } }, outputs: {} },
          ils: { inputs: {}, outputs: {}, storage: {}, vesselCount: 5 },
        },
      }),
      1,
    );
    for (let i = 0; i < 1800; i++) iceEng.stepOnce(1 / 60); // 30s -> 60 fire_ice & 30 hydrogen
    const iceState = iceEng.exportStateSnapshot();
    const totalFireIce =
      (iceState.nodeStates['orb-ice']?.storage?.fire_ice ?? 0) +
      (iceState.nodeStates.ils?.storage?.fire_ice ?? 0);
    expect(totalFireIce).toBeGreaterThan(50);
    expect(iceState.nodeStates['orb-ice']?.storage?.hydrogen ?? 0).toBeGreaterThan(25);

    // 2. Legacy planet-5 save without magma_fissure gets 3 magma fissures backfilled automatically
    const starter = createStarterPlanetWorkspace(2026);
    const full = ensureUnlockedPlanetBoards(starter.boards, starter.graphs, allNonInfiniteTechs, 2026);
    const legacyLavaGraph = {
      ...full.graphs[LAVA_ACID_BOARD_ID],
      nodes: full.graphs[LAVA_ACID_BOARD_ID].nodes.filter(
        (n) => n.data.buildingId !== 'magma_fissure',
      ),
    };
    const backfilled = ensureUnlockedPlanetBoards(
      full.boards,
      { ...full.graphs, [LAVA_ACID_BOARD_ID]: legacyLavaGraph },
      allNonInfiniteTechs,
      2026,
    );
    const magmas = backfilled.graphs[LAVA_ACID_BOARD_ID].nodes.filter(
      (n) => n.data.buildingId === 'magma_fissure',
    );
    expect(magmas.length).toBe(3);
    expect(magmas.map((m) => m.data.geothermalStrength)).toEqual([1.0, 1.2, 1.4]);

    // 3. Per-star-system dysonBySystem isolation (home 1.0x vs volcanic 1.35x vs blue_giant 2.4x)
    const dysonEng = new FixedTimestepEngine({ tickRateHz: 60 });
    dysonEng.initFromSnapshot(
      {
        activeBoardId: BLUE_GIANT_BOARD_ID,
        boards: [
          { id: STARTER_BOARD_ID, planetKind: 'terrestrial', solarMultiplier: 1, starSystem: 'home' },
          { id: LAVA_ACID_BOARD_ID, planetKind: 'lava_acid', solarMultiplier: 1.45, starSystem: 'volcanic' },
          { id: BLUE_GIANT_BOARD_ID, planetKind: 'blue_giant_moon', solarMultiplier: 1.85, starSystem: 'blue_giant' },
        ],
        nodes: [
          { id: 'star-bg', boardId: BLUE_GIANT_BOARD_ID, buildingId: 'artificial_star', enabled: true, stackCount: 1 },
          { id: 'silo-bg', boardId: BLUE_GIANT_BOARD_ID, buildingId: 'vertical_launching_silo', enabled: true, stackCount: 2 },
          { id: 'rec-home', boardId: STARTER_BOARD_ID, buildingId: 'ray_receiver', enabled: true, stackCount: 1, receiverMode: 'power' },
          { id: 'rec-bg', boardId: BLUE_GIANT_BOARD_ID, buildingId: 'ray_receiver', enabled: true, stackCount: 1, receiverMode: 'power' },
        ],
        edges: [],
      },
      makeEngineState({
        unlockedTechIds: allNonInfiniteTechs,
        nodeStates: {
          'star-bg': { inputs: { 'in-0': { itemId: 'antimatter_fuel_rod', amount: 10 } }, outputs: {} },
          'silo-bg': { inputs: { 'in-0': { itemId: 'small_carrier_rocket', amount: 20 } }, outputs: {} },
        },
      }),
      1,
    );
    for (let i = 0; i < 720; i++) dysonEng.stepOnce(1 / 60); // 12s -> 1 rocket on blue_giant only
    const dysonTel = dysonEng.getTelemetrySnapshot();
    expect(dysonTel.global.dysonBySystem.blue_giant.luminosityMultiplier).toBe(2.4);
    expect(dysonTel.global.dysonBySystem.volcanic.luminosityMultiplier).toBe(1.35);
    expect(dysonTel.global.dysonBySystem.home.luminosityMultiplier).toBe(1.0);
    expect(dysonTel.global.dysonBySystem.blue_giant.structurePoints).toBeGreaterThan(5);
    expect(dysonTel.global.dysonBySystem.home.structurePoints).toBe(0);
    // Home receiver gets 0 kW (no cross-star leakage), blue giant receiver harvests its own Dyson shell!
    expect(dysonTel.nodes['rec-home'].powerKw).toBe(0);
    expect(dysonTel.nodes['rec-bg'].powerKw).toBeGreaterThan(0);
  });

  it('enforces finite solid vein depletion with inf_vein_utilization, crude_oil half-life decay, and snapshot persistence', () => {
    // 1. Solid vein depletion -> HALT + miner STARVED + depletedVeinCount: 1
    const depEng = new FixedTimestepEngine({ tickRateHz: 60 });
    depEng.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          { id: 'pod', boardId: 'b1', buildingId: 'landing_pod', enabled: true, stackCount: 1 },
          { id: 'vein', boardId: 'b1', buildingId: 'ore_vein', enabled: true, stackCount: 1, veinResource: 'iron_ore', veinPorts: 1, veinReserve: 5 },
          { id: 'm1', boardId: 'b1', buildingId: 'miner_mk1', enabled: true, stackCount: 1 },
        ],
        edges: [
          { id: 'e-v', boardId: 'b1', source: 'vein', sourceHandle: 'out-0', target: 'm1', targetHandle: 'in-0', beltTier: 1, isVeinCoupling: true },
        ],
      },
      makeEngineState({ unlockedTechIds: ['basic_industry'] }),
      1,
    );
    // miner_mk1 mines 60/min (1/sec) -> 5 reserve depletes in 5s (300 ticks); step 360 ticks
    for (let i = 0; i < 360; i++) depEng.stepOnce(1 / 60);
    const depTel = depEng.getTelemetrySnapshot();
    expect(depTel.nodes.vein.veinRemaining).toBe(0);
    expect(depTel.nodes.vein.status).toBe('HALT');
    expect(depTel.nodes.m1.status).toBe('STARVED');
    expect(depTel.global.boardAlerts.b1?.depletedVeinCount).toBe(1);

    // 2. inf_vein_utilization Lv 10 consumes 0.94^10 (~53.86%) reserve per mined ore
    const utilEng = new FixedTimestepEngine({ tickRateHz: 60 });
    utilEng.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          { id: 'pod', boardId: 'b1', buildingId: 'landing_pod', enabled: true, stackCount: 1 },
          { id: 'vein', boardId: 'b1', buildingId: 'ore_vein', enabled: true, stackCount: 1, veinResource: 'iron_ore', veinPorts: 1, veinReserve: 1000 },
          { id: 'm1', boardId: 'b1', buildingId: 'miner_mk1', enabled: true, stackCount: 1 },
          { id: 'dst', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1 },
        ],
        edges: [
          { id: 'e-v', boardId: 'b1', source: 'vein', sourceHandle: 'out-0', target: 'm1', targetHandle: 'in-0', beltTier: 1, isVeinCoupling: true },
          { id: 'e-o', boardId: 'b1', source: 'm1', sourceHandle: 'out-0', target: 'dst', targetHandle: 'in-0', beltTier: 3, sorterTier: 4 },
        ],
      },
      makeEngineState({
        unlockedTechIds: allNonInfiniteTechs,
        infiniteTechLevels: { inf_vein_utilization: 10 },
      }),
      1,
    );
    for (let i = 0; i < 300; i++) utilEng.stepOnce(1 / 60); // 5s
    const utilState = utilEng.exportStateSnapshot();
    const minedOre =
      (utilState.nodeStates.dst?.storage?.iron_ore ?? 0) +
      (utilState.nodeStates.m1?.outputs['out-0']?.amount ?? 0);
    const consumedReserve = 1000 - (utilState.nodeStates.vein?.veinRemaining ?? 1000);
    expect(minedOre).toBeGreaterThan(10);
    expect(consumedReserve / minedOre).toBeCloseTo(0.94 ** 10, 2);

    // 3. Crude oil half-life decay (80,000 halves yield, floored at 6/min) + persistence round-trip
    const oilGraph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'pod', boardId: 'b1', buildingId: 'landing_pod', enabled: true, stackCount: 1 },
        { id: 'oil-v', boardId: 'b1', buildingId: 'ore_vein', enabled: true, stackCount: 1, veinResource: 'crude_oil', veinPorts: 1 },
        { id: 'ext', boardId: 'b1', buildingId: 'oil_extractor', enabled: true, stackCount: 1 },
      ],
      edges: [
        { id: 'e-oil', boardId: 'b1', source: 'oil-v', sourceHandle: 'out-0', target: 'ext', targetHandle: 'in-0', beltTier: 1, isVeinCoupling: true },
      ],
    };
    const oilHalfEng = new FixedTimestepEngine({ tickRateHz: 60 });
    oilHalfEng.initFromSnapshot(
      oilGraph,
      makeEngineState({
        unlockedTechIds: ['basic_industry', 'plasma_refining'],
        nodeStates: {
          'oil-v': { inputs: {}, outputs: {}, veinExtracted: 80_000 },
        },
      }),
      1,
    );
    // Default crude_oil initial yield is 75/min -> after 80,000 extracted (1 half-life), effective yield is 37.5/min
    for (let i = 0; i < 180; i++) oilHalfEng.stepOnce(1 / 60);
    expect(oilHalfEng.getTelemetrySnapshot().nodes['oil-v'].veinEffectiveYield).toBeCloseTo(37.5, 1);
    expect(oilHalfEng.getTelemetrySnapshot().nodes.ext.throughputPerMin).toBeCloseTo(37.5, 0);

    const oilFloorEng = new FixedTimestepEngine({ tickRateHz: 60 });
    oilFloorEng.initFromSnapshot(
      oilGraph,
      makeEngineState({
        unlockedTechIds: ['basic_industry', 'plasma_refining'],
        nodeStates: {
          'oil-v': { inputs: {}, outputs: {}, veinExtracted: 800_000 },
        },
      }),
      1,
    );
    for (let i = 0; i < 180; i++) oilFloorEng.stepOnce(1 / 60);
    expect(oilFloorEng.getTelemetrySnapshot().nodes['oil-v'].veinEffectiveYield).toBeCloseTo(6, 1);
    expect(oilFloorEng.getTelemetrySnapshot().nodes.ext.throughputPerMin).toBeCloseTo(6, 0);

    // Persistence round-trip of veinRemaining & veinExtracted
    const savedUtil = utilEng.exportStateSnapshot();
    const restoredUtil = new FixedTimestepEngine({ tickRateHz: 60 });
    restoredUtil.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          { id: 'vein', boardId: 'b1', buildingId: 'ore_vein', enabled: true, stackCount: 1, veinResource: 'iron_ore', veinPorts: 1, veinReserve: 1000 },
        ],
        edges: [],
      },
      savedUtil,
      1,
    );
    expect(restoredUtil.exportStateSnapshot().nodeStates.vein?.veinRemaining).toBeCloseTo(
      savedUtil.nodeStates.vein?.veinRemaining ?? 0,
      4,
    );
  });

  it('infers upstream items through underground tunnels during validation and distinguishes mismatch vs full blocked edges', () => {
    // 1. Upstream item inference through underground tunnel in validateConnection
    const nodes = [
      { id: 'asm', data: { buildingId: 'assembler_mk1' as const, label: '磁线圈厂', enabled: true, stackCount: 1, recipeId: 'craft_magnetic_coil' as const } },
      { id: 'box', data: { buildingId: 'storage_mk1' as const, label: '无过滤箱', enabled: true, stackCount: 1 } },
      { id: 't-in', data: { buildingId: 'underground_tunnel' as const, label: 'T01↓', enabled: true, stackCount: 1, tunnelRole: 'entry' as const } },
      { id: 't-out', data: { buildingId: 'underground_tunnel' as const, label: 'T01↑', enabled: true, stackCount: 1, tunnelRole: 'exit' as const } },
      { id: 't2-in', data: { buildingId: 'underground_tunnel' as const, label: 'T02↓', enabled: true, stackCount: 1, tunnelRole: 'entry' as const } },
      { id: 't2-out', data: { buildingId: 'underground_tunnel' as const, label: 'T02↑', enabled: true, stackCount: 1, tunnelRole: 'exit' as const } },
      { id: 'lab', data: { buildingId: 'matrix_lab' as const, label: '研究站', enabled: true, stackCount: 1, labMode: 'craft' as const, recipeId: 'matrix_blue' as const } },
    ];
    const edges = [
      { id: 'e1', source: 'asm', sourceHandle: 'out-0', target: 't-in', targetHandle: 'in-0' },
      { id: 'e2', source: 't-in', sourceHandle: 'ug-out', target: 't-out', targetHandle: 'ug-in' },
      { id: 'e3', source: 'box', sourceHandle: 'out-0', target: 't2-in', targetHandle: 'in-0' },
      { id: 'e4', source: 't2-in', sourceHandle: 'ug-out', target: 't2-out', targetHandle: 'ug-in' },
    ];

    // Tunnel carrying magnetic_coil: accepted on matrix_blue in-0 (magnetic_coil), rejected on in-1 (circuit_board)
    expect(
      validateConnection(
        { source: 't-out', sourceHandle: 'out-0', target: 'lab', targetHandle: 'in-0' },
        nodes,
        edges,
      ).valid,
    ).toBe(true);
    const mismatchConn = validateConnection(
      { source: 't-out', sourceHandle: 'out-0', target: 'lab', targetHandle: 'in-1' },
      nodes,
      edges,
    );
    expect(mismatchConn.valid).toBe(false);
    expect(mismatchConn.reason).toContain('电路板');
    expect(mismatchConn.reason).toContain('磁线圈');

    // Tunnel from unfiltered storage box: unknown item at connect time, stays allowed
    expect(
      validateConnection(
        { source: 't2-out', sourceHandle: 'out-0', target: 'lab', targetHandle: 'in-1' },
        nodes,
        edges,
      ).valid,
    ).toBe(true);

    // 2. Runtime blockedReason: 'mismatch' (with expectedItemId) vs 'full'
    const eng = new FixedTimestepEngine({ tickRateHz: 60 });
    eng.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          { id: 'box-coil', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1, storageOutFilter: 'magnetic_coil' },
          { id: 't-in', boardId: 'b1', buildingId: 'underground_tunnel', enabled: true, stackCount: 1, tunnelRole: 'entry' },
          { id: 't-out', boardId: 'b1', buildingId: 'underground_tunnel', enabled: true, stackCount: 1, tunnelRole: 'exit' },
          { id: 'lab-mismatch', boardId: 'b1', buildingId: 'matrix_lab', enabled: true, stackCount: 1, labMode: 'craft', recipeId: 'matrix_blue' },
          { id: 'box-full-src', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1, storageOutFilter: 'magnetic_coil' },
          { id: 'lab-full', boardId: 'b1', buildingId: 'matrix_lab', enabled: true, stackCount: 1, labMode: 'craft', recipeId: 'matrix_blue' },
        ],
        edges: [
          { id: 'e-in', boardId: 'b1', source: 'box-coil', sourceHandle: 'out-0', target: 't-in', targetHandle: 'in-0', beltTier: 1, billedSegments: 1 },
          { id: 'e-ug', boardId: 'b1', source: 't-in', sourceHandle: 'ug-out', target: 't-out', targetHandle: 'ug-in', beltTier: 1, billedSegments: 1, isUnderground: true },
          { id: 'e-mismatch', boardId: 'b1', source: 't-out', sourceHandle: 'out-0', target: 'lab-mismatch', targetHandle: 'in-1', beltTier: 1, billedSegments: 1 },
          { id: 'e-full', boardId: 'b1', source: 'box-full-src', sourceHandle: 'out-0', target: 'lab-full', targetHandle: 'in-0', beltTier: 1, billedSegments: 1 },
        ],
      },
      makeEngineState({
        nodeStates: {
          'box-coil': { inputs: {}, outputs: {}, storage: { magnetic_coil: 50 } },
          'box-full-src': { inputs: {}, outputs: {}, storage: { magnetic_coil: 100 } },
          'lab-full': { inputs: { 'in-0': { itemId: 'magnetic_coil', amount: 12 } }, outputs: {} },
        },
      }),
      1,
    );

    for (let i = 0; i < 600; i++) eng.stepOnce(1 / 60);
    const tel = eng.getTelemetrySnapshot();

    expect(tel.edges['e-mismatch'].blocked).toBe(true);
    expect(tel.edges['e-mismatch'].blockedReason).toBe('mismatch');
    expect(tel.edges['e-mismatch'].expectedItemId).toBe('circuit_board');
    expect(tel.edges['e-mismatch'].itemId).toBe('magnetic_coil');

    expect(tel.edges['e-full'].blocked).toBe(true);
    expect(tel.edges['e-full'].blockedReason).toBe('full');
    expect(tel.edges['e-full'].expectedItemId).toBeUndefined();
  });

  it('clears sub-unit fractional dust when withdrawing all whole units of item A so storage icon switches to remaining item B', () => {
    const eng = new FixedTimestepEngine({ tickRateHz: 60 });
    eng.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          { id: 'box', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1 },
        ],
        edges: [],
      },
      makeEngineState({
        warehouse: {},
        nodeStates: {
          box: {
            inputs: {},
            outputs: {},
            // Item A inserted first with fractional residue (10.4), Item B inserted second (50)
            storage: { iron_ore: 10.4, copper_ore: 50 },
          },
        },
      }),
      1,
    );

    // Before withdrawal, storageSummary is sorted descending so larger stack (copper_ore) leads
    const beforeTel = eng.getTelemetrySnapshot();
    expect(beforeTel.nodes.box.storageSummary?.[0]?.itemId).toBe('copper_ore');
    expect(getPrimaryStoredItemId(beforeTel.nodes.box.storageSummary)).toBe('copper_ore');

    // Withdraw all 10 whole units of iron_ore -> fractional 0.4 dust must be purged cleanly
    const moved = eng.transferStorageToBackpack('box', 'iron_ore', 10);
    expect(moved).toBe(10);

    const afterTel = eng.getTelemetrySnapshot();
    expect(afterTel.nodes.box.storageSummary).toEqual([
      { itemId: 'copper_ore', amount: 50 },
    ]);
    expect(afterTel.nodes.box.storageUsedSlots).toBe(1);
    expect(getPrimaryStoredItemId(afterTel.nodes.box.storageSummary)).toBe('copper_ore');

    // Also verify getPrimaryStoredItemId ignores sub-unit dust even when unsorted
    expect(
      getPrimaryStoredItemId([
        { itemId: 'iron_ore', amount: 0.4 },
        { itemId: 'copper_ore', amount: 12 },
      ]),
    ).toBe('copper_ore');
    expect(getPrimaryStoredItemId([{ itemId: 'iron_ore', amount: 0.4 }])).toBeNull();
  });

  it('manufactures buildings & belts in assemblers, isolates building bag slots from material backpack, and replenishes buildings via storage bots', () => {
    const allTechIds: TechId[] = TECH_TREE_LIST.map((t) => t.id);

    // 1. Building bag slots are completely isolated from material backpack slots
    const eng = new FixedTimestepEngine();
    eng.initFromSnapshot(
      {
        activeBoardId: 'b1',
        nodes: [
          { id: 'pwr', boardId: 'b1', buildingId: 'mini_fusion_plant', enabled: true, stackCount: 1 },
          { id: 'src-iron', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1 },
          { id: 'src-gear', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1 },
          {
            id: 'asm-belt',
            boardId: 'b1',
            buildingId: 'assembler_mk2',
            enabled: true,
            stackCount: 1,
            recipeId: 'build_belt_mk1',
          },
          {
            id: 'mall-box',
            boardId: 'b1',
            buildingId: 'storage_mk1',
            enabled: true,
            stackCount: 1,
            storageSyncMaterials: true,
            botCount: 5,
          },
        ],
        edges: [
          {
            id: 'e-fe',
            boardId: 'b1',
            source: 'src-iron',
            sourceHandle: 'out-0',
            target: 'asm-belt',
            targetHandle: 'in-0',
            beltTier: 2,
            sorterTier: 3,
          },
          {
            id: 'e-gear',
            boardId: 'b1',
            source: 'src-gear',
            sourceHandle: 'out-0',
            target: 'asm-belt',
            targetHandle: 'in-1',
            beltTier: 2,
            sorterTier: 3,
          },
          {
            id: 'e-out',
            boardId: 'b1',
            source: 'asm-belt',
            sourceHandle: 'out-0',
            target: 'mall-box',
            targetHandle: 'in-0',
            beltTier: 2,
            sorterTier: 3,
          },
        ],
      },
      {
        tickCount: 0,
        simTimeSec: 0,
        savedAtMs: 0,
        speed: 1,
        materials: { iron_ingot: 50 },
        warehouse: {
          iron_ingot: 50,
          belt_mk1: 10,
          assembler_mk1: 2,
        },
        backpackQuotas: {
          belt_mk1: 25,
        },
        unlockedTechIds: allTechIds,
        activeTechId: null,
        techProgress: {},
        solarSails: 0,
        nodeStates: {
          pwr: {
            inputs: { 'in-0': { itemId: 'deuteron_fuel_rod', amount: 20 } },
            outputs: {},
          },
          'src-iron': {
            inputs: {},
            outputs: {},
            storage: { iron_ingot: 400 },
          },
          'src-gear': {
            inputs: {},
            outputs: {},
            storage: { gear: 200 },
          },
        },
        edgeStates: {},
      },
      1,
    );

    const before = eng.getTelemetrySnapshot();
    // Only iron_ingot occupies material backpack (1 slot); belt_mk1 & assembler_mk1 occupy building bag (2 slots)
    expect(before.global.backpackUsedSlots).toBe(1);
    expect(before.global.buildingBagUsedSlots).toBe(2);
    expect(before.global.buildingBagSlotLimit).toBe(76);

    // Run 30s: assembler manufactures belt_mk1 -> mall-box -> bots automatically top up player's belt_mk1 to quota (25)
    for (let i = 0; i < 60 * 30; i++) {
      eng.stepOnce(1 / 60);
    }
    const after = eng.getTelemetrySnapshot();
    expect(Math.floor(after.global.warehouse.belt_mk1 ?? 0)).toBe(25);
    expect(after.global.backpackUsedSlots).toBe(1);

    // 2. Recursive hand-crafting of upgraded building (assembler_mk2 expands assembler_mk1 prerequisite)
    const craftEng = new FixedTimestepEngine();
    craftEng.initFromSnapshot(
      { activeBoardId: 'b1', nodes: [], edges: [] },
      {
        tickCount: 0,
        simTimeSec: 0,
        savedAtMs: 0,
        speed: 1,
        materials: {},
        warehouse: {
          iron_ingot: 20,
          gear: 16,
          circuit_board: 10,
          magnetic_coil: 10,
        },
        unlockedTechIds: allTechIds,
        activeTechId: null,
        techProgress: {},
        solarSails: 0,
        nodeStates: {},
        edgeStates: {},
      },
      1,
    );
    expect(craftEng.enqueueCraft('build_assembler_mk2', 1)).toBe(true);
    for (let i = 0; i < 60 * 10; i++) {
      craftEng.stepOnce(1 / 60);
    }
    const afterCraft = craftEng.getTelemetrySnapshot();
    expect(afterCraft.global.warehouse.assembler_mk2).toBe(1);
    expect(afterCraft.global.buildingBagUsedSlots).toBe(1);
  });
});
