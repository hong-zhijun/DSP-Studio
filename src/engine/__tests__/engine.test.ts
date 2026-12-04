import { describe, expect, it } from 'vitest';
import {
  BELT_SPECS,
  computeBeltBuildCost,
  computeBeltSegmentsFromLength,
  computeBeltTransitionDelta,
} from '@/data/belts';
import { BACKPACK_SLOT_LIMIT } from '@/data/items';
import { getNodePorts, validateConnection } from '@/data/ports';
import { TECH_TREE_LIST, type TechId } from '@/data/techTree';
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
    // Assembler Mk.I is 0.75x => vanilla craft_gear (1s) produces ~45/min (~30 gears in 40s)
    expect(telemetry.nodes.assembler.throughputPerMin).toBeGreaterThan(38);
    expect(engine.getMaterials().gear).toBeGreaterThan(initialGears + 22);
    expect(telemetry.edges['e-smelter-asm'].itemId).toBe('iron_ingot');
    expect(telemetry.edges['e-asm-pod'].itemId).toBe('gear');
  });

  it('fills 2000-unit storage_mk1 steadily at vanilla 180/min (6 veins) without auto-draining by default', () => {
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
        { id: 'e2', boardId: 'b1', source: 'miner', sourceHandle: 'out-0', target: 'str', targetHandle: 'in-0', beltTier: 1 },
      ],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(storageGraph, undefined, 1);

    // Run 60 seconds (3600 ticks): 180/min miner deposits ~180 iron_ore into 20-slot storage (2 slots used)
    for (let i = 0; i < 3600; i++) {
      engine.stepOnce(1 / 60);
    }

    const telemetry = engine.getTelemetrySnapshot();
    const storedOre = telemetry.nodes.str.storageSummary?.find((s) => s.itemId === 'iron_ore')?.amount ?? 0;
    expect(telemetry.nodes.miner.status).toBe('RUN');
    expect(telemetry.nodes.miner.throughputPerMin).toBeGreaterThan(170);
    expect(telemetry.nodes.miner.throughputPerMin).toBeLessThan(190);
    expect(telemetry.nodes.str.status).toBe('RUN');
    expect(storedOre).toBeGreaterThan(170);
    expect(storedOre).toBeLessThan(190);
    expect(telemetry.nodes.str.storageUsedSlots).toBe(2);
    expect(telemetry.nodes.str.storageSlotLimit).toBe(20);
    expect(telemetry.nodes.str.bufferRatio).toBeCloseTo(0.1, 2);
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

  it('unlocks technology in matrix_lab research mode and emits TECH_UNLOCKED notice', () => {
    const graph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'pod', boardId: 'b1', buildingId: 'landing_pod', enabled: true, stackCount: 1 },
        { id: 'lab-res', boardId: 'b1', buildingId: 'matrix_lab', enabled: true, stackCount: 2, labMode: 'research' },
      ],
      edges: [],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(
      graph,
      makeEngineState({
        activeTechId: 'thermal_power', // costs 80 em_matrix (2x scaled for vanilla recipe speed)
        warehouse: { em_matrix: 90 },
        nodeStates: {
          'lab-res': {
            inputs: { 'in-0': { itemId: 'em_matrix', amount: 40 } },
            outputs: {},
          },
        },
      }),
      1,
    );

    // 2 layers consume 40/min = 2/3 per sec -> 80 matrices takes 120s (7200 ticks)
    for (let i = 0; i < 7500; i++) {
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

    // Run 60s -> ejector fires ~20 sails (20/min vanilla DSP) -> 20 * 36 kW = 720 kW orbit -> ray receiver outputs 80% (~576 kW)
    for (let i = 0; i < 3600; i++) {
      engine.stepOnce(1 / 60);
    }

    const telemetry = engine.getTelemetrySnapshot();
    expect(telemetry.nodes.emr.status).toBe('FIRING');
    expect(engine.getSolarSails()).toBeGreaterThan(17);
    expect(telemetry.global.dysonOrbitPowerKw).toBeGreaterThan(600);
    expect(telemetry.global.rayReceivedKw).toBeGreaterThan(480);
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
    expect(initial.nodes.str.storageSlotLimit).toBe(20);
    expect(initial.nodes.str.storageAutoLimitSlots).toBe(5); // 25% of 20 slots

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

    // Step 1.1 seconds (66 ticks): 1 unit completes (1.0s), 2 remaining
    for (let i = 0; i < 66; i++) engine.stepOnce(1 / 60);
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
    expect(BELT_SPECS[1].ratePerMin).toBe(360);
    expect(BELT_SPECS[2].ratePerMin).toBe(720);
    expect(BELT_SPECS[3].ratePerMin).toBe(1800);

    expect(computeBeltSegmentsFromLength(150)).toBe(1);
    expect(computeBeltSegmentsFromLength(320)).toBe(2);
    expect(computeBeltBuildCost(1, 2)).toEqual({ iron_ingot: 4, gear: 2 });

    // Vanilla upgrade Mk.I -> Mk.II costs 1 electromagnetic_turbine per batch
    const up12 = computeBeltTransitionDelta(1, 2, 3);
    expect(up12.spend).toEqual({ electromagnetic_turbine: 3 });
    expect(up12.refund).toEqual({});

    // Vanilla upgrade Mk.II -> Mk.III costs 1 super_magnetic_ring + 1 graphene per batch
    const up23 = computeBeltTransitionDelta(2, 3, 2);
    expect(up23.spend).toEqual({ super_magnetic_ring: 2, graphene: 2 });
    expect(up23.refund).toEqual({});

    // Downgrade Mk.III -> Mk.I refunds all upgrade materials
    const down31 = computeBeltTransitionDelta(3, 1, 2);
    expect(down31.spend).toEqual({});
    expect(down31.refund).toEqual({
      electromagnetic_turbine: 2,
      super_magnetic_ring: 2,
      graphene: 2,
    });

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
        { id: 'trunk', boardId: 'b1', source: 'sp2', sourceHandle: 'out-0', target: 'str', targetHandle: 'in-0', beltTier: 1 },
      ],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(graph, undefined, 1);
    for (let i = 0; i < 600; i++) engine.stepOnce(1 / 60);

    const mk1Trunk = engine.getTelemetrySnapshot().edges.trunk;
    expect(mk1Trunk.flowRatePerMin).toBeGreaterThan(350);
    expect(mk1Trunk.flowRatePerMin).toBeLessThanOrEqual(361);
    expect(mk1Trunk.utilization).toBeGreaterThan(0.95);

    // Upgrade trunk edge to Mk.II (720/m) -> backed-up buffer drains, then settles to steady 540/m (75% util)
    engine.patchGraph(
      'b1',
      graph.nodes,
      graph.edges.map((e) => (e.id === 'trunk' ? { ...e, beltTier: 2 as const } : e)),
    );
    for (let i = 0; i < 2400; i++) engine.stepOnce(1 / 60);
    const mk2Trunk = engine.getTelemetrySnapshot().edges.trunk;
    expect(mk2Trunk.flowRatePerMin).toBeGreaterThan(520);
    expect(mk2Trunk.flowRatePerMin).toBeLessThan(560);
    expect(mk2Trunk.utilization).toBeCloseTo(540 / 720, 1);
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
        { id: 'e2', boardId: 'b1', source: 'tout', sourceHandle: 'out-0', target: 'str', targetHandle: 'in-0', beltTier: 1 },
      ],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(tunnelGraph, undefined, 1);
    for (let i = 0; i < 600; i++) engine.stepOnce(1 / 60);

    const tel = engine.getTelemetrySnapshot();
    expect(tel.nodes.tin.status).toBe('SYNC');
    expect(tel.nodes.tout.status).toBe('SYNC');
    expect(tel.edges['e-ug'].itemId).toBe('iron_ore');
    expect(tel.edges['e-ug'].flowRatePerMin).toBeGreaterThan(165);
    const stored = tel.nodes.str.storageSummary?.find((s) => s.itemId === 'iron_ore')?.amount ?? 0;
    expect(stored).toBeGreaterThan(25);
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
        { id: 'e-out', boardId: 'b1', source: 'jnc', sourceHandle: 'out-0', target: 'str', targetHandle: 'in-0', beltTier: 1 },
      ],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(mergeGraph, undefined, 1);
    for (let i = 0; i < 600; i++) engine.stepOnce(1 / 60);

    const tel = engine.getTelemetrySnapshot();
    expect(tel.nodes.jnc.status).toBe('SYNC');
    // 2 miners (180 + 180 = 360/m) saturate a single Mk.I yellow belt cleanly!
    expect(tel.edges['e-out'].flowRatePerMin).toBeGreaterThan(345);
    expect(tel.edges['e-out'].flowRatePerMin).toBeLessThanOrEqual(361);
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

    // Run 5 seconds (300 ticks): Mk.I belt moves 30 items max -> all 5 iron_ore move, 20 copper_ore stay untouched
    for (let i = 0; i < 300; i++) genericEngine.stepOnce(1 / 60);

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
