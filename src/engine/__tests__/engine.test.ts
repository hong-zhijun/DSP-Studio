import { describe, expect, it } from 'vitest';
import { validateConnection } from '@/data/ports';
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
    // Assembler Mk.I is 0.75x => craft_gear (2s) produces ~22.5/min (~15 gears in 40s)
    expect(telemetry.nodes.assembler.throughputPerMin).toBeGreaterThan(18);
    expect(engine.getMaterials().gear).toBeGreaterThan(initialGears + 10);
    expect(telemetry.edges['e-smelter-asm'].itemId).toBe('iron_ingot');
    expect(telemetry.edges['e-asm-pod'].itemId).toBe('gear');
  });

  it('fills 2000-unit storage_mk1 steadily at 30/min without auto-draining by default', () => {
    const storageGraph: EngineGraphSnapshot = {
      activeBoardId: 'b1',
      nodes: [
        { id: 'pod', boardId: 'b1', buildingId: 'landing_pod', enabled: true, stackCount: 1 },
        { id: 'v-fe', boardId: 'b1', buildingId: 'ore_vein', enabled: true, stackCount: 1, veinResource: 'iron_ore', veinPorts: 1 },
        { id: 'miner', boardId: 'b1', buildingId: 'miner_mk1', enabled: true, stackCount: 1 },
        { id: 'str', boardId: 'b1', buildingId: 'storage_mk1', enabled: true, stackCount: 1, storageSyncMaterials: false },
      ],
      edges: [
        { id: 'e1', boardId: 'b1', source: 'v-fe', sourceHandle: 'out-0', target: 'miner', targetHandle: 'in-0', beltTier: 1 },
        { id: 'e2', boardId: 'b1', source: 'miner', sourceHandle: 'out-0', target: 'str', targetHandle: 'in-0', beltTier: 1 },
      ],
    };

    const engine = new FixedTimestepEngine({ tickRateHz: 60 });
    engine.initFromSnapshot(storageGraph, undefined, 1);

    // Run 60 seconds (3600 ticks): 30/min miner deposits ~30 iron_ore into 2000-cap storage (~1.5% full)
    for (let i = 0; i < 3600; i++) {
      engine.stepOnce(1 / 60);
    }

    const telemetry = engine.getTelemetrySnapshot();
    const storedOre = telemetry.nodes.str.storageSummary?.find((s) => s.itemId === 'iron_ore')?.amount ?? 0;
    expect(telemetry.nodes.miner.status).toBe('RUN');
    expect(telemetry.nodes.miner.throughputPerMin).toBeGreaterThan(25);
    expect(telemetry.nodes.miner.throughputPerMin).toBeLessThan(35);
    expect(telemetry.nodes.str.status).toBe('RUN');
    expect(storedOre).toBeGreaterThan(25);
    expect(storedOre).toBeLessThan(35);
    expect(telemetry.nodes.str.storageUsedSlots).toBe(1);
    expect(telemetry.nodes.str.storageSlotLimit).toBe(20);
    expect(telemetry.nodes.str.bufferRatio).toBeLessThanOrEqual(0.05);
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
    expect(lowPower.nodes.m1.throughputPerMin).toBeLessThan(15);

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
        activeTechId: 'thermal_power', // costs 40 em_matrix
        nodeStates: {
          'lab-res': {
            inputs: { 'in-0': { itemId: 'em_matrix', amount: 45 } },
            outputs: {},
          },
        },
      }),
      1,
    );

    // 2 layers consume 24/min = 0.4/sec -> 40 matrices takes 100s (6000 ticks)
    for (let i = 0; i < 6600; i++) {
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

    // Run 60s -> ejector fires ~10 sails (10/min) -> 10 * 36 kW = 360 kW orbit -> ray receiver outputs 80% (~288 kW)
    for (let i = 0; i < 3600; i++) {
      engine.stepOnce(1 / 60);
    }

    const telemetry = engine.getTelemetrySnapshot();
    expect(telemetry.nodes.emr.status).toBe('FIRING');
    expect(engine.getSolarSails()).toBeGreaterThan(8);
    expect(telemetry.global.dysonOrbitPowerKw).toBeGreaterThan(280);
    expect(telemetry.global.rayReceivedKw).toBeGreaterThan(220);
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

  it('supports backpack 12-slot cap, storage_mk1 20-slot/layer & lock limit, hand-mining, craft queue, and storage <-> backpack transfers', () => {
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

    // Backpack starts with 6 starter material slots used out of 12; storage contents stay separate until withdrawn
    const initial = engine.getTelemetrySnapshot();
    expect(initial.global.materials.iron_ingot).toBe(80);
    expect(initial.global.backpackUsedSlots).toBe(6);
    expect(initial.global.backpackSlotLimit).toBe(12);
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

    // Enqueue 3 iron ingots (smelt_iron_ingot: 1 iron_ore -> 1 iron_ingot, 0.8s each)
    expect(engine.enqueueCraft('smelt_iron_ingot', 3)).toBe(true);
    const afterEnqueue = engine.getTelemetrySnapshot().global;
    expect(afterEnqueue.warehouse.iron_ore).toBe(2); // 5 - 3 reserved
    expect(afterEnqueue.craftQueue.length).toBe(1);
    expect(afterEnqueue.craftQueue[0].totalCount).toBe(3);

    // Step 1 second (60 ticks): 1 unit completes (0.8s), 2 remaining
    for (let i = 0; i < 60; i++) engine.stepOnce(1 / 60);
    const mid = engine.getTelemetrySnapshot().global;
    expect(mid.materials.iron_ingot).toBe(51);
    expect(mid.craftQueue[0].completedCount).toBe(1);

    // Cancel remaining 2 units -> refunds 2 iron_ore back to Backpack
    expect(engine.cancelCraft(mid.craftQueue[0].id)).toBe(true);
    const afterCancel = engine.getTelemetrySnapshot().global;
    expect(afterCancel.craftQueue.length).toBe(0);
    expect(afterCancel.warehouse.iron_ore).toBe(4);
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
});
