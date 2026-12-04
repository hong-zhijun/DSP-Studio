import { describe, expect, it } from 'vitest';
import {
  createExpansionPlanetGraph,
  createStarterPlanetWorkspace,
  isFixedTerrainBuilding,
  normalizeTerrainBoardGraph,
} from '@/data/starterPlanet';
import {
  CURRENT_SCHEMA_VERSION,
  SAVE_APP_ID,
  createSaveEnvelope,
  migrateAndValidateEnvelope,
  type WorkspaceSavePayload,
} from '../schema';
import { parseImportedSaveJson, serializeSaveEnvelope } from '../storage';

function samplePayload(): WorkspaceSavePayload {
  return {
    boards: [
      { id: 'board-1', code: '01', name: '主拓扑画布', createdAt: 1000 },
    ],
    activeBoardId: 'board-1',
    graphs: {
      'board-1': {
        nodes: [],
        edges: [],
      },
    },
  };
}

describe('Persistence SaveEnvelope & Migration Pipeline', () => {
  it('round-trips a valid v1 SaveEnvelope through JSON serialization', () => {
    const envelope = createSaveEnvelope(samplePayload(), 123456);
    expect(envelope.app).toBe(SAVE_APP_ID);
    expect(envelope.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);

    const json = serializeSaveEnvelope(envelope);
    const parsed = parseImportedSaveJson(json);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.migratedFrom).toBeUndefined();
      expect(parsed.envelope.createdAt).toBe(123456);
      expect(parsed.envelope.payload.activeBoardId).toBe('board-1');
    }
  });

  it('migrates a legacy v0 envelope through the migration pipeline to v1', () => {
    const legacyRaw = {
      app: SAVE_APP_ID,
      schemaVersion: 0,
      createdAt: 5000,
      updatedAt: 6000,
      payload: {
        boards: [{ id: 'legacy-1', code: '01', name: 'Legacy', createdAt: 5000 }],
        graphs: {
          'legacy-1': { nodes: [], edges: [] },
        },
      },
    };

    const result = migrateAndValidateEnvelope(legacyRaw);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.migratedFrom).toBe(0);
      expect(result.envelope.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
      expect(result.envelope.payload.activeBoardId).toBe('legacy-1');
    }
  });

  it('upgrades legacy v1 mock node envelopes cleanly into the V1 starter planet', () => {
    const legacyMockV1 = {
      app: SAVE_APP_ID,
      schemaVersion: 1,
      createdAt: 7000,
      updatedAt: 8000,
      payload: {
        boards: [{ id: 'board-main', code: '01', name: 'Mock', createdAt: 7000 }],
        activeBoardId: 'board-main',
        graphs: {
          'board-main': {
            nodes: [
              {
                id: 'node-src-01',
                type: 'mockNode',
                position: { x: 0, y: 0 },
                data: { code: 'SRC', label: 'Mock', category: 'source' },
              },
            ],
            edges: [],
          },
        },
      },
    };

    const result = migrateAndValidateEnvelope(legacyMockV1);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.migratedFrom).toBe(1);
      expect(result.envelope.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
      expect(result.envelope.payload.boards[0]?.name).toBe('地中海母星');
    }
  });

  it('rejects unknown app identifiers and future schema versions', () => {
    const wrongApp = migrateAndValidateEnvelope({
      app: 'other-app',
      schemaVersion: 1,
      payload: samplePayload(),
    });
    expect(wrongApp.ok).toBe(false);

    const futureVersion = migrateAndValidateEnvelope({
      app: SAVE_APP_ID,
      schemaVersion: CURRENT_SCHEMA_VERSION + 1,
      payload: samplePayload(),
    });
    expect(futureVersion.ok).toBe(false);

    const brokenJson = parseImportedSaveJson('{not valid json');
    expect(brokenJson.ok).toBe(false);
  });

  it('generates position-locked irregular starter & expansion terrain and migrates legacy single-column saves', () => {
    const starter = createStarterPlanetWorkspace(20260410);
    const starterGraph = starter.graphs[starter.activeBoardId];
    expect(starterGraph.nodes.length).toBe(9);
    expect(starterGraph.nodes.every((n) => n.draggable === false)).toBe(true);
    expect(starterGraph.nodes.some((n) => n.data.buildingId === 'landing_pod')).toBe(false);

    const xs = starterGraph.nodes.map((n) => n.position.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(1000);

    // Every pair of terrain nodes must satisfy >= 320px X or >= 185px Y corridor clearance
    for (let i = 0; i < starterGraph.nodes.length; i++) {
      for (let j = i + 1; j < starterGraph.nodes.length; j++) {
        const dx = Math.abs(
          starterGraph.nodes[i].position.x - starterGraph.nodes[j].position.x,
        );
        const dy = Math.abs(
          starterGraph.nodes[i].position.y - starterGraph.nodes[j].position.y,
        );
        expect(dx >= 576 || dy >= 325).toBe(true);
      }
    }

    // Legacy single-column untouched save migrates to scattered 2D layout + locked veins + rebalanced oil yields
    const legacySingleCol = {
      nodes: [
        {
          id: 'pod-icarus',
          type: 'factoryNode',
          position: { x: 420, y: 40 },
          data: { buildingId: 'landing_pod' as const, label: '着陆舱', enabled: true, stackCount: 1 },
        },
        {
          id: 'vein-iron-01',
          type: 'factoryNode',
          position: { x: 40, y: 40 },
          data: { buildingId: 'ore_vein' as const, label: '铁矿1', enabled: true, stackCount: 1, veinResource: 'iron_ore' as const, veinPorts: 3 },
        },
        {
          id: 'vein-copper-01',
          type: 'factoryNode',
          position: { x: 40, y: 200 },
          data: { buildingId: 'ore_vein' as const, label: '铜矿1', enabled: true, stackCount: 1, veinResource: 'copper_ore' as const, veinPorts: 3 },
        },
        {
          id: 'vein-oil-01',
          type: 'factoryNode',
          position: { x: 40, y: 360 },
          data: { buildingId: 'ore_vein' as const, label: '原油1', enabled: true, stackCount: 1, veinResource: 'crude_oil' as const, veinPorts: 1, veinYieldRate: 240 },
        },
      ],
      edges: [],
    };

    const migrated = normalizeTerrainBoardGraph(legacySingleCol, 42);
    expect(migrated.nodes.some((n) => n.data.buildingId === 'landing_pod')).toBe(false);
    expect(migrated.nodes.every((n) => n.draggable === false)).toBe(true);
    const migVeinXs = migrated.nodes
      .filter((n) => n.data.buildingId === 'ore_vein')
      .map((n) => n.position.x);
    expect(Math.max(...migVeinXs) - Math.min(...migVeinXs)).toBeGreaterThan(500);
    const migOil = migrated.nodes.find((n) => n.id === 'vein-oil-01');
    expect(migOil?.data.veinYieldRate).toBe(180);

    // Expansion planet generates board-scoped locked irregular veins
    const exp = createExpansionPlanetGraph('board-exp-2', 2, 99);
    expect(exp.nodes.length).toBeGreaterThanOrEqual(6);
    expect(exp.nodes.every((n) => isFixedTerrainBuilding(n.data.buildingId) && n.draggable === false)).toBe(true);
    expect(exp.nodes.every((n) => n.id.startsWith('board-exp-2-'))).toBe(true);
  });

  it('migrates legacy 2-port storage_mk1 edges cleanly to 1-in/1-out handles', () => {
    const legacyStorageGraph = {
      nodes: [
        { id: 's1', type: 'factoryNode', position: { x: 0, y: 0 }, data: { buildingId: 'arc_smelter' as const, label: '熔炉1', enabled: true, stackCount: 1, recipeId: 'smelt_iron_ingot' as const } },
        { id: 's2', type: 'factoryNode', position: { x: 0, y: 180 }, data: { buildingId: 'arc_smelter' as const, label: '熔炉2', enabled: true, stackCount: 1, recipeId: 'smelt_iron_ingot' as const } },
        { id: 'strA', type: 'factoryNode', position: { x: 300, y: 0 }, data: { buildingId: 'storage_mk1' as const, label: '储物仓A', enabled: true, stackCount: 1 } },
        { id: 'strB', type: 'factoryNode', position: { x: 300, y: 200 }, data: { buildingId: 'storage_mk1' as const, label: '储物仓B', enabled: true, stackCount: 1 } },
        { id: 'a1', type: 'factoryNode', position: { x: 600, y: 0 }, data: { buildingId: 'assembler_mk1' as const, label: '制造台', enabled: true, stackCount: 1, recipeId: 'craft_gear' as const } },
      ],
      edges: [
        // strA has both in-0 and in-1 -> keeps in-0, drops redundant in-1
        { id: 'e1', source: 's1', sourceHandle: 'out-0', target: 'strA', targetHandle: 'in-0', data: { beltTier: 1 as const } },
        { id: 'e2', source: 's2', sourceHandle: 'out-0', target: 'strA', targetHandle: 'in-1', data: { beltTier: 1 as const } },
        // strB only has in-1 and out-1 -> remaps cleanly to in-0 and out-0
        { id: 'e3', source: 's2', sourceHandle: 'out-0', target: 'strB', targetHandle: 'in-1', data: { beltTier: 1 as const } },
        { id: 'e4', source: 'strB', sourceHandle: 'out-1', target: 'a1', targetHandle: 'in-0', data: { beltTier: 1 as const } },
      ],
    };

    const migrated = normalizeTerrainBoardGraph(legacyStorageGraph);
    expect(migrated.edges.map((e) => e.id)).toEqual(['e1', 'e3', 'e4']);
    expect(migrated.edges.find((e) => e.id === 'e3')?.targetHandle).toBe('in-0');
    expect(migrated.edges.find((e) => e.id === 'e4')?.sourceHandle).toBe('out-0');
    // Legacy belt edges receive automatic paidCost backfill so demolish refunds fairly
    const e1 = migrated.edges.find((e) => e.id === 'e1');
    expect(e1?.data?.billedSegments).toBeGreaterThanOrEqual(1);
    expect(e1?.data?.paidCost?.iron_ingot).toBeGreaterThanOrEqual(2);
  });

  it('round-trips engineState.researchQueue and preserves legacy activeTechId-only saves cleanly', () => {
    const withQueuePayload: WorkspaceSavePayload = {
      ...samplePayload(),
      engineState: {
        tickCount: 120,
        simTimeSec: 2,
        savedAtMs: 10000,
        speed: 1,
        materials: { iron_ingot: 50 },
        unlockedTechIds: ['basic_industry'],
        activeTechId: 'thermal_power',
        researchQueue: ['thermal_power', 'fluid_optics', 'plasma_refining'],
        techProgress: {},
        solarSails: 0,
        nodeStates: {},
      },
    };

    const envelope = createSaveEnvelope(withQueuePayload, 20000);
    const parsed = parseImportedSaveJson(serializeSaveEnvelope(envelope));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.envelope.payload.engineState?.researchQueue).toEqual([
        'thermal_power',
        'fluid_optics',
        'plasma_refining',
      ]);
      expect(parsed.envelope.payload.engineState?.activeTechId).toBe(
        'thermal_power',
      );
    }

    const legacyPayload: WorkspaceSavePayload = {
      ...samplePayload(),
      engineState: {
        tickCount: 60,
        simTimeSec: 1,
        savedAtMs: 9000,
        speed: 1,
        materials: { iron_ingot: 50 },
        unlockedTechIds: ['basic_industry'],
        activeTechId: 'fluid_optics',
        techProgress: {},
        solarSails: 0,
        nodeStates: {},
      },
    };
    const legacyParsed = parseImportedSaveJson(
      serializeSaveEnvelope(createSaveEnvelope(legacyPayload, 15000)),
    );
    expect(legacyParsed.ok).toBe(true);
    if (legacyParsed.ok) {
      expect(legacyParsed.envelope.payload.engineState?.researchQueue).toBeUndefined();
      expect(legacyParsed.envelope.payload.engineState?.activeTechId).toBe(
        'fluid_optics',
      );
    }
  });
});
