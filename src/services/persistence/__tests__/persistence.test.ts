import { afterEach, describe, expect, it, vi } from 'vitest';
import { getEdgeSpatialIndex } from '@/canvas/beltGeometry';
import { getNodeBounds, rectsOverlap, segmentIntersectsRect } from '@/canvas/layoutCollision';
import {
  SOLAR_SYSTEM_PLANETS,
  createExpansionPlanetGraph,
  createPlanetBoardGraph,
  createStarterPlanetWorkspace,
  getPlanetIconId,
  isFixedTerrainBuilding,
  normalizeTerrainBoardGraph,
  type PlanetSlot,
} from '@/data/starterPlanet';
import type { EngineEvent, EngineStateSnapshot } from '@/engine/protocol';
import { KEEPALIVE_MAX_BYTES, uploadMySaveKeepalive } from '@/services/api/savesApi';
import { EngineWorkerClient, engineClient } from '@/services/engineClient';
import { saveActiveCloudSlotNow } from '@/services/factoryActions';
import { useAuthStore, useGraphStore } from '@/stores';
import {
  CURRENT_SCHEMA_VERSION,
  SAVE_APP_ID,
  createSaveEnvelope,
  migrateAndValidateEnvelope,
  type WorkspaceSavePayload,
} from '../schema';
import {
  getActiveStorageKey,
  getActiveSyncMetaKey,
  parseImportedSaveJson,
  serializeSaveEnvelope,
  setActiveStorageUserId,
  shouldPreferLocalOverCloud,
  withCloudSyncLock,
} from '../storage';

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
    expect(starterGraph.nodes.length).toBe(10);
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
    expect(migOil?.data.veinYieldRate).toBe(150);

    // Existing 0.5x crude oil yields (90 / 60) migrate smoothly to 150 / 120 and stay idempotent
    const prevOilGraph = {
      nodes: [
        {
          id: 'vein-oil-01',
          type: 'factoryNode',
          position: { x: 8560, y: 3120 },
          draggable: false,
          data: { buildingId: 'ore_vein' as const, label: '原油1', enabled: true, stackCount: 1, veinResource: 'crude_oil' as const, veinPorts: 1, veinYieldRate: 90 },
        },
        {
          id: 'vein-oil-02',
          type: 'factoryNode',
          position: { x: 2540, y: 5980 },
          draggable: false,
          data: { buildingId: 'ore_vein' as const, label: '原油2', enabled: true, stackCount: 1, veinResource: 'crude_oil' as const, veinPorts: 1, veinYieldRate: 60 },
        },
      ],
      edges: [],
    };
    const rebalanced = normalizeTerrainBoardGraph(prevOilGraph, 42);
    expect(rebalanced.nodes.find((n) => n.id === 'vein-oil-01')?.data.veinYieldRate).toBe(150);
    expect(rebalanced.nodes.find((n) => n.id === 'vein-oil-02')?.data.veinYieldRate).toBe(120);
    expect(normalizeTerrainBoardGraph(rebalanced, 42)).toBe(rebalanced);

    // Expansion planet generates board-scoped locked irregular veins
    const exp = createExpansionPlanetGraph('board-exp-2', 2, 99);
    expect(exp.nodes.length).toBeGreaterThanOrEqual(6);
    expect(exp.nodes.every((n) => isFixedTerrainBuilding(n.data.buildingId) && n.draggable === false)).toBe(true);
    expect(exp.nodes.every((n) => n.id.startsWith('board-exp-2-'))).toBe(true);
  });

  it('backfills widened coal #01 and new coal #02 onto legacy saves without touching player belts', () => {
    const coalVein = (id: string, x: number, y: number) => ({
      id,
      type: 'factoryNode',
      position: { x, y },
      draggable: false,
      data: { buildingId: 'ore_vein' as const, label: '黑煤矿簇 #01', enabled: true, stackCount: 1, veinResource: 'coal_ore' as const, veinPorts: 2, veinReserve: 1_200_000 },
    });
    const miner = (id: string, x: number, y: number) => ({
      id,
      type: 'factoryNode',
      position: { x, y },
      data: { buildingId: 'miner_mk1' as const, label: '采矿机', enabled: true, stackCount: 1 },
    });
    const legacyHome = {
      nodes: [
        coalVein('vein-coal-01', 1180, 3160),
        miner('m1', 1500, 3100),
        miner('m2', 1500, 3300),
        // Player factory sitting right on the new coal #02 anchor
        miner('blocker', 2860, 1980),
        // A long belt with custom waypoints sweeping straight through the anchor area
        miner('belt-src', 1700, 2260),
        miner('belt-dst', 4300, 2260),
      ],
      edges: [
        { id: 'e1', source: 'vein-coal-01', sourceHandle: 'out-0', target: 'm1', targetHandle: 'in-0', data: { beltTier: 1 as const, isVeinCoupling: true, isUnderground: false, billedSegments: 0, paidCost: {} } },
        { id: 'e2', source: 'vein-coal-01', sourceHandle: 'out-1', target: 'm2', targetHandle: 'in-0', data: { beltTier: 1 as const, isVeinCoupling: true, isUnderground: false, billedSegments: 0, paidCost: {} } },
        { id: 'e3', source: 'belt-src', sourceHandle: 'out-0', target: 'belt-dst', targetHandle: 'in-0', data: { beltTier: 1 as const, isVeinCoupling: false, isUnderground: false, billedSegments: 20, paidCost: {}, waypoints: [{ x: 2010, y: 2050 }, { x: 3990, y: 2050 }] } },
      ],
    };

    const migrated = normalizeTerrainBoardGraph(legacyHome, 42);
    const coal01 = migrated.nodes.find((n) => n.id === 'vein-coal-01')!;
    expect(coal01.data.veinPorts).toBe(3);
    expect(coal01.position).toEqual({ x: 1180, y: 3160 });
    const coal02 = migrated.nodes.find((n) => n.id === 'vein-coal-02')!;
    expect(coal02).toBeDefined();
    expect(coal02.draggable).toBe(false);
    expect(coal02.data.veinResource).toBe('coal_ore');
    expect(coal02.data.veinPorts).toBe(2);
    expect(coal02.data.veinReserve).toBe(1_200_000);
    // Keeps a roomy 400px free zone from every building (real bounds) and surface belt (resolved polyline incl. waypoints)
    const coal02Rect = { ...getNodeBounds(coal02), width: Math.max(getNodeBounds(coal02).width, 266), height: Math.max(getNodeBounds(coal02).height, 150) };
    for (const other of migrated.nodes.filter((n) => n.id !== 'vein-coal-02')) {
      expect(rectsOverlap(coal02Rect, getNodeBounds(other), 399)).toBe(false);
    }
    const belts = getEdgeSpatialIndex(legacyHome.nodes, legacyHome.edges).entries;
    expect(belts.find((b) => b.edge.id === 'e3')!.geom.points.some((p) => p.y === 2050)).toBe(true);
    for (const belt of belts) {
      const pts = belt.geom.points;
      for (let i = 1; i < pts.length; i++) {
        expect(segmentIntersectsRect(pts[i - 1], pts[i], coal02Rect, 399)).toBe(false);
      }
    }
    expect(migrated.edges.map((e) => [e.id, e.sourceHandle])).toEqual([
      ['e1', 'out-0'],
      ['e2', 'out-1'],
      ['e3', 'out-0'],
    ]);
    // Idempotent on re-load
    expect(normalizeTerrainBoardGraph(migrated, 42)).toBe(migrated);

    // Densely built base around the anchor: the vein goes outside the whole layout instead of into a cramped gap
    const denseNodes = [coalVein('vein-coal-01', 200, 200)] as Array<ReturnType<typeof coalVein> | ReturnType<typeof miner>>;
    for (let c = 0; c < 26; c++) {
      for (let r = 0; r < 21; r++) {
        denseNodes.push(miner(`d-${c}-${r}`, 1000 + c * 240, 600 + r * 240));
      }
    }
    const dense = normalizeTerrainBoardGraph({ nodes: denseNodes, edges: [] }, 42);
    const denseCoal02 = dense.nodes.find((n) => n.id === 'vein-coal-02')!;
    const denseRect = { ...getNodeBounds(denseCoal02), width: 266, height: 150 };
    for (const other of dense.nodes.filter((n) => n.id !== 'vein-coal-02')) {
      expect(rectsOverlap(denseRect, getNodeBounds(other), 399)).toBe(false);
    }
    const insideX = denseRect.x + denseRect.width > 1000 && denseRect.x < 1000 + 25 * 240 + 220;
    const insideY = denseRect.y + denseRect.height > 600 && denseRect.y < 600 + 20 * 240 + 140;
    expect(insideX && insideY).toBe(false);

    // Expansion planets get board-scoped coal #02; lava planet only widens its single coal vein
    const legacyExpansion = { nodes: [coalVein('board-x-vein-coal-01', 1340, 3260)], edges: [] };
    const exp = normalizeTerrainBoardGraph(legacyExpansion, 42);
    expect(exp.nodes.find((n) => n.id === 'board-x-vein-coal-01')?.data.veinPorts).toBe(3);
    expect(exp.nodes.some((n) => n.id === 'board-x-vein-coal-02')).toBe(true);

    const legacyLava = { nodes: [coalVein('planet-5-vein-coal-01', 3420, 460)], edges: [] };
    const lava = normalizeTerrainBoardGraph(legacyLava, 42);
    expect(lava.nodes).toHaveLength(1);
    expect(lava.nodes[0].data.veinPorts).toBe(3);

    // Fresh templates already match, so normalizing is a no-op
    const fresh = createStarterPlanetWorkspace(7);
    const freshGraph = fresh.graphs[fresh.activeBoardId];
    expect(normalizeTerrainBoardGraph(freshGraph)).toBe(freshGraph);
    const freshExp = createExpansionPlanetGraph('board-exp-3', 3, 5);
    expect(normalizeTerrainBoardGraph(freshExp)).toBe(freshExp);
  });

  it('preserves all 3-in/3-out storage_mk1 edges and only cleans out-of-range ghost handles', () => {
    const storageGraph = {
      nodes: [
        { id: 's1', type: 'factoryNode', position: { x: 0, y: 0 }, data: { buildingId: 'arc_smelter' as const, label: '熔炉1', enabled: true, stackCount: 1, recipeId: 'smelt_iron_ingot' as const } },
        { id: 's2', type: 'factoryNode', position: { x: 0, y: 180 }, data: { buildingId: 'arc_smelter' as const, label: '熔炉2', enabled: true, stackCount: 1, recipeId: 'smelt_iron_ingot' as const } },
        { id: 's3', type: 'factoryNode', position: { x: 0, y: 360 }, data: { buildingId: 'arc_smelter' as const, label: '熔炉3', enabled: true, stackCount: 1, recipeId: 'smelt_iron_ingot' as const } },
        { id: 'strA', type: 'factoryNode', position: { x: 300, y: 0 }, data: { buildingId: 'storage_mk1' as const, label: '储物仓A', enabled: true, stackCount: 1 } },
        { id: 'strB', type: 'factoryNode', position: { x: 300, y: 200 }, data: { buildingId: 'storage_mk1' as const, label: '储物仓B', enabled: true, stackCount: 1 } },
        { id: 'a1', type: 'factoryNode', position: { x: 600, y: 0 }, data: { buildingId: 'assembler_mk1' as const, label: '制造台1', enabled: true, stackCount: 1, recipeId: 'craft_gear' as const } },
        { id: 'a2', type: 'factoryNode', position: { x: 600, y: 180 }, data: { buildingId: 'assembler_mk1' as const, label: '制造台2', enabled: true, stackCount: 1, recipeId: 'craft_gear' as const } },
        { id: 'a3', type: 'factoryNode', position: { x: 600, y: 360 }, data: { buildingId: 'assembler_mk1' as const, label: '制造台3', enabled: true, stackCount: 1, recipeId: 'craft_gear' as const } },
      ],
      edges: [
        // strA uses all 3 valid input ports (in-0, in-1, in-2) and all 3 valid output ports (out-0, out-1, out-2)
        { id: 'e1', source: 's1', sourceHandle: 'out-0', target: 'strA', targetHandle: 'in-0', data: { beltTier: 1 as const } },
        { id: 'e2', source: 's2', sourceHandle: 'out-0', target: 'strA', targetHandle: 'in-1', data: { beltTier: 1 as const } },
        { id: 'e3', source: 's3', sourceHandle: 'out-0', target: 'strA', targetHandle: 'in-2', data: { beltTier: 1 as const } },
        { id: 'e4', source: 'strA', sourceHandle: 'out-0', target: 'a1', targetHandle: 'in-0', data: { beltTier: 1 as const } },
        { id: 'e5', source: 'strA', sourceHandle: 'out-1', target: 'a2', targetHandle: 'in-0', data: { beltTier: 1 as const } },
        { id: 'e6', source: 'strA', sourceHandle: 'out-2', target: 'a3', targetHandle: 'in-0', data: { beltTier: 1 as const } },
        // Out-of-range ghost handle on strA (all 3 occupied) -> dropped; on strB (in-0 free) -> remapped to in-0
        { id: 'e7', source: 's1', sourceHandle: 'out-0', target: 'strA', targetHandle: 'in-5', data: { beltTier: 1 as const } },
        { id: 'e8', source: 's2', sourceHandle: 'out-0', target: 'strB', targetHandle: 'in-4', data: { beltTier: 1 as const } },
      ],
    };

    const migrated = normalizeTerrainBoardGraph(storageGraph);
    expect(migrated.edges.map((e) => e.id)).toEqual([
      'e1',
      'e2',
      'e3',
      'e4',
      'e5',
      'e6',
      'e8',
    ]);
    expect(migrated.edges.find((e) => e.id === 'e2')?.targetHandle).toBe('in-1');
    expect(migrated.edges.find((e) => e.id === 'e3')?.targetHandle).toBe('in-2');
    expect(migrated.edges.find((e) => e.id === 'e5')?.sourceHandle).toBe('out-1');
    expect(migrated.edges.find((e) => e.id === 'e6')?.sourceHandle).toBe('out-2');
    expect(migrated.edges.find((e) => e.id === 'e8')?.targetHandle).toBe('in-0');
    // Legacy belt edges receive automatic paidCost backfill so demolish refunds fairly
    const e1 = migrated.edges.find((e) => e.id === 'e1');
    expect(e1?.data?.billedSegments).toBeGreaterThanOrEqual(1);
    expect(e1?.data?.paidCost?.belt_mk1).toBeGreaterThanOrEqual(1);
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

  it('preserves engineState during v1 -> v2 migration for valid non-legacy factory boards', () => {
    const v1WithEngineState = {
      app: SAVE_APP_ID,
      schemaVersion: 1,
      createdAt: 1000,
      updatedAt: 2000,
      payload: {
        boards: [{ id: 'board-1', code: '01', name: '母星', createdAt: 1000 }],
        activeBoardId: 'board-1',
        graphs: {
          'board-1': {
            nodes: [
              {
                id: 'n1',
                type: 'factoryNode',
                position: { x: 100, y: 100 },
                data: {
                  buildingId: 'arc_smelter',
                  label: '电弧熔炉',
                  enabled: true,
                  stackCount: 2,
                  recipeId: 'smelt_iron_ingot',
                },
              },
            ],
            edges: [],
          },
        },
        engineState: {
          tickCount: 900,
          simTimeSec: 15,
          savedAtMs: 2000,
          speed: 1,
          materials: { iron_ingot: 320 },
          unlockedTechIds: ['basic_industry', 'thermal_power'],
          activeTechId: 'fluid_optics',
          researchQueue: ['fluid_optics'],
          techProgress: { fluid_optics: { em_matrix: 45, energy_matrix: 0 } },
          solarSails: 120,
          nodeStates: {},
        },
      },
    };

    const result = migrateAndValidateEnvelope(v1WithEngineState);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.migratedFrom).toBe(1);
      expect(result.envelope.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
      expect(result.envelope.payload.engineState).toBeDefined();
      expect(result.envelope.payload.engineState?.solarSails).toBe(120);
      expect(result.envelope.payload.engineState?.unlockedTechIds).toEqual([
        'basic_industry',
        'thermal_power',
      ]);
      expect(result.envelope.payload.engineState?.materials.iron_ingot).toBe(320);
    }
  });

  it('rejects corrupted payloads where graphs is an array, board ids are invalid, or nodes/edges are malformed', () => {
    const arrayGraphs = migrateAndValidateEnvelope({
      app: SAVE_APP_ID,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      payload: {
        boards: [{ id: 'board-1', code: '01', name: 'A', createdAt: 1 }],
        activeBoardId: 'board-1',
        graphs: [],
      },
    });
    expect(arrayGraphs.ok).toBe(false);

    const emptyBoardId = migrateAndValidateEnvelope({
      app: SAVE_APP_ID,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      payload: {
        boards: [{ id: '   ', code: '01', name: 'A', createdAt: 1 }],
        activeBoardId: 'board-1',
        graphs: { 'board-1': { nodes: [], edges: [] } },
      },
    });
    expect(emptyBoardId.ok).toBe(false);

    const malformedGraph = migrateAndValidateEnvelope({
      app: SAVE_APP_ID,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      payload: {
        boards: [{ id: 'board-1', code: '01', name: 'A', createdAt: 1 }],
        activeBoardId: 'board-1',
        graphs: { 'board-1': { nodes: 'not-an-array', edges: [] } },
      },
    });
    expect(malformedGraph.ok).toBe(false);

    const missingAllGraphs = migrateAndValidateEnvelope({
      app: SAVE_APP_ID,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      payload: {
        boards: [{ id: 'board-1', code: '01', name: 'A', createdAt: 1 }],
        activeBoardId: 'board-1',
        graphs: {},
      },
    });
    expect(missingAllGraphs.ok).toBe(false);
  });

  it('isolates IndexedDB storage keys and sync metadata keys by active user id', () => {
    setActiveStorageUserId(null);
    expect(getActiveStorageKey()).toBe('dsp-studio:workspace:v3');
    expect(getActiveSyncMetaKey()).toBe('dsp-studio:workspace:v3:sync-meta');

    setActiveStorageUserId(42);
    expect(getActiveStorageKey()).toBe('dsp-studio:workspace:v3:u:42');
    expect(getActiveSyncMetaKey()).toBe('dsp-studio:workspace:v3:sync-meta:u:42');

    setActiveStorageUserId('alice');
    expect(getActiveStorageKey()).toBe('dsp-studio:workspace:v3:u:alice');
    expect(getActiveSyncMetaKey()).toBe('dsp-studio:workspace:v3:sync-meta:u:alice');

    setActiveStorageUserId(null);
    expect(getActiveStorageKey()).toBe('dsp-studio:workspace:v3');
    expect(getActiveSyncMetaKey()).toBe('dsp-studio:workspace:v3:sync-meta');
  });

  it('prefers local IndexedDB over cloud only when unsynced local edits sit on top of the exact fetched cloud version', () => {
    const localEnv = {
      ...createSaveEnvelope(samplePayload(), 1000),
      updatedAt: 5000,
    };

    // Unsynced local edits built on top of cloud T=2000 -> recover local!
    expect(
      shouldPreferLocalOverCloud({
        localEnvelope: localEnv,
        localMeta: {
          baseCloudUpdatedAt: 2000,
          lastSyncedEnvelopeUpdatedAt: 4000,
          pendingCloudSync: true,
        },
        cloudUpdatedAt: 2000,
      }),
    ).toBe(true);

    // Already clean / synced -> prefer cloud
    expect(
      shouldPreferLocalOverCloud({
        localEnvelope: localEnv,
        localMeta: {
          baseCloudUpdatedAt: 2000,
          lastSyncedEnvelopeUpdatedAt: 5000,
          pendingCloudSync: false,
        },
        cloudUpdatedAt: 2000,
      }),
    ).toBe(false);

    // Cloud moved ahead (e.g. another device or keepalive landed) -> prefer cloud
    expect(
      shouldPreferLocalOverCloud({
        localEnvelope: localEnv,
        localMeta: {
          baseCloudUpdatedAt: 2000,
          lastSyncedEnvelopeUpdatedAt: 4000,
          pendingCloudSync: true,
        },
        cloudUpdatedAt: 2500,
      }),
    ).toBe(false);

    // Server rolled back to older backup -> prefer cloud
    expect(
      shouldPreferLocalOverCloud({
        localEnvelope: localEnv,
        localMeta: {
          baseCloudUpdatedAt: 2000,
          lastSyncedEnvelopeUpdatedAt: 4000,
          pendingCloudSync: true,
        },
        cloudUpdatedAt: 1500,
      }),
    ).toBe(false);

    // No known cloud baseline -> never overwrite cloud
    expect(
      shouldPreferLocalOverCloud({
        localEnvelope: localEnv,
        localMeta: {
          baseCloudUpdatedAt: null,
          lastSyncedEnvelopeUpdatedAt: null,
          pendingCloudSync: true,
        },
        cloudUpdatedAt: 2000,
      }),
    ).toBe(false);

    // Stale/corrupted local timestamp older than last confirmed sync -> prefer cloud
    expect(
      shouldPreferLocalOverCloud({
        localEnvelope: { ...localEnv, updatedAt: 3500 },
        localMeta: {
          baseCloudUpdatedAt: 2000,
          lastSyncedEnvelopeUpdatedAt: 4000,
          pendingCloudSync: true,
        },
        cloudUpdatedAt: 2000,
      }),
    ).toBe(false);
  });

  it('serializes overlapping cloud sync tasks strictly in order via withCloudSyncLock', async () => {
    const events: string[] = [];

    const first = withCloudSyncLock(async () => {
      events.push('start-1');
      await new Promise((r) => setTimeout(r, 25));
      events.push('end-1');
      return 1;
    });

    const failing = withCloudSyncLock(async () => {
      events.push('start-2');
      throw new Error('transient-502');
    });

    const third = withCloudSyncLock(async () => {
      events.push('start-3');
      events.push('end-3');
      return 3;
    });

    await expect(first).resolves.toBe(1);
    await expect(failing).rejects.toThrow('transient-502');
    await expect(third).resolves.toBe(3);
    expect(events).toEqual(['start-1', 'end-1', 'start-2', 'start-3', 'end-3']);
  });
});

describe('Keepalive payload guard & EngineWorkerClient sessionEpoch', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('skips keepalive upload when serialized UTF-8 payload exceeds 60 KiB and sends small saves safely', () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const summary = {
      powerGenMW: 10,
      powerReqMW: 5,
      solarSails: 0,
      dysonPowerMW: 0,
      blueRate: 0,
      redRate: 0,
      techUnlocked: 1,
      nodeCount: 1,
      boardCount: 1,
    };

    const smallEnvelope = createSaveEnvelope(samplePayload(), 1000);
    expect(uploadMySaveKeepalive(smallEnvelope, summary)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const hugePayload = samplePayload();
    hugePayload.graphs['board-1'].nodes = [
      {
        id: 'huge',
        type: 'factoryNode',
        position: { x: 0, y: 0 },
        data: {
          buildingId: 'arc_smelter',
          label: 'X'.repeat(KEEPALIVE_MAX_BYTES + 1024),
          enabled: true,
          stackCount: 1,
        },
      },
    ];
    const hugeEnvelope = createSaveEnvelope(hugePayload, 1000);
    expect(uploadMySaveKeepalive(hugeEnvelope, summary)).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('enforces monotonic sessionEpoch, drops stale worker events, tracks lastKnownEngineState, and resolves pending saves on dispose', async () => {
    const posted: unknown[] = [];
    const workerRef: {
      onmessage: ((ev: MessageEvent<EngineEvent>) => void) | null;
    } = { onmessage: null };
    const terminateSpy = vi.fn();

    class MockWorker {
      set onmessage(fn: ((ev: MessageEvent<EngineEvent>) => void) | null) {
        workerRef.onmessage = fn;
      }
      onerror: ((err: ErrorEvent) => void) | null = null;
      postMessage(msg: unknown) {
        posted.push(msg);
      }
      terminate() {
        terminateSpy();
      }
    }

    vi.stubGlobal('Worker', MockWorker);

    const client = new EngineWorkerClient();
    const received: EngineEvent[] = [];
    client.subscribe((ev) => received.push(ev));
    client.start();

    const stateA: EngineStateSnapshot = {
      tickCount: 100,
      simTimeSec: 2,
      savedAtMs: 1000,
      speed: 1,
      materials: { iron_ingot: 50 },
      unlockedTechIds: ['basic_industry'],
      activeTechId: null,
      techProgress: {},
      solarSails: 10,
      nodeStates: {},
    };

    client.send({
      type: 'INIT_SNAPSHOT',
      snapshot: { activeBoardId: 'b1', nodes: [], edges: [] },
      engineState: stateA,
      speed: 1,
    });
    expect(client.getCurrentEpoch()).toBe(1);
    expect(client.getLastKnownEngineState()).toEqual(stateA);
    expect((posted[0] as { epoch?: number }).epoch).toBe(1);

    client.send({
      type: 'PATCH_GRAPH',
      activeBoardId: 'b1',
      nodes: [],
      edges: [],
      refundRemovedNodes: true,
    });
    expect((posted[1] as { epoch?: number }).epoch).toBe(1);

    // Advance to epoch 2 without engineState -> cache resets to null
    client.send({
      type: 'INIT_SNAPSHOT',
      snapshot: { activeBoardId: 'b1', nodes: [], edges: [] },
      speed: 1,
    });
    expect(client.getCurrentEpoch()).toBe(2);
    expect(client.getLastKnownEngineState()).toBeNull();

    // Stale epoch 1 TECH_UNLOCKED must be dropped
    workerRef.onmessage?.({
      data: {
        type: 'TECH_UNLOCKED',
        epoch: 1,
        notice: { techId: 'thermal_power', techName: '火力发电' },
      },
    } as MessageEvent<EngineEvent>);
    expect(received).toHaveLength(0);

    // Current epoch 2 SAVE_PAYLOAD_READY updates lastKnownEngineState & resolves pending request
    const savePromise = client.requestSavePayload(5000);
    const reqMsg = posted[posted.length - 1] as { requestId: string };
    workerRef.onmessage?.({
      data: {
        type: 'SAVE_PAYLOAD_READY',
        requestId: reqMsg.requestId,
        epoch: 2,
        payload: { ...stateA, tickCount: 222 },
      },
    } as MessageEvent<EngineEvent>);
    const resolved = await savePromise;
    expect(resolved?.tickCount).toBe(222);
    expect(client.getLastKnownEngineState()?.tickCount).toBe(222);

    // Pending save request must immediately resolve to null on dispose()
    const danglingPromise = client.requestSavePayload(60_000);
    client.dispose();
    await expect(danglingPromise).resolves.toBeNull();
    expect(terminateSpy).toHaveBeenCalledTimes(1);
    expect(client.getLastKnownEngineState()).toBeNull();
  });
});

describe('Planet icon mapping & starter scatter layout', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('assigns distinct icon ids to all 7 solar system planets', () => {
    expect(SOLAR_SYSTEM_PLANETS).toHaveLength(7);
    const iconIds = SOLAR_SYSTEM_PLANETS.map((p) => getPlanetIconId(p));
    expect(new Set(iconIds).size).toBe(7);
    expect(getPlanetIconId({ id: 'board-mediterranean' })).toBe('mediterranean');
    expect(getPlanetIconId({ id: 'board-desert' })).toBe('desert');
    expect(getPlanetIconId({ id: 'board-cryo' })).toBe('cryo');
    expect(getPlanetIconId({ id: 'board-gas-giant' })).toBe('gas_giant');
    expect(getPlanetIconId({ id: 'planet-5' })).toBe('lava_acid');
    expect(getPlanetIconId({ id: 'planet-6' })).toBe('blue_giant_moon');
    expect(getPlanetIconId({ id: 'planet-7' })).toBe('ice_giant');
  });

  it('places starter iron/copper #01 near the landing zone and scatters other resources far & irregularly across all 7 planets', () => {
    const starter = createStarterPlanetWorkspace(20261205);
    const nodes = starter.graphs[starter.activeBoardId].nodes;

    const iron01 = nodes.find((n) => n.id === 'vein-iron-01')!;
    const copper01 = nodes.find((n) => n.id === 'vein-copper-01')!;
    const originDist = (n: { position: { x: number; y: number } }) =>
      Math.hypot(n.position.x - 520, n.position.y - 460);

    const maxStarterEssentialDist = Math.max(originDist(iron01), originDist(copper01));
    const distantNodes = nodes.filter(
      (n) => n.id !== 'vein-iron-01' && n.id !== 'vein-copper-01',
    );
    for (const n of distantNodes) {
      expect(originDist(n)).toBeGreaterThan(maxStarterEssentialDist);
    }

    const xs = nodes.map((n) => n.position.x);
    const ys = nodes.map((n) => n.position.y);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(6500);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(4500);

    for (const slot of [1, 2, 3, 4, 5, 6, 7] as PlanetSlot[]) {
      const g = createPlanetBoardGraph(slot, 20261205 + slot);
      expect(g.nodes.length).toBeGreaterThanOrEqual(6);
      for (let i = 0; i < g.nodes.length; i++) {
        for (let j = i + 1; j < g.nodes.length; j++) {
          const dx = Math.abs(g.nodes[i].position.x - g.nodes[j].position.x);
          const dy = Math.abs(g.nodes[i].position.y - g.nodes[j].position.y);
          expect(dx >= 760 || dy >= 500).toBe(true);
        }
      }
    }
  });
});

describe('Active cloud save slot auto-create & overwrite', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    engineClient.setLastKnownEngineState(null);
    useAuthStore.setState({
      status: 'unauthenticated',
      user: null,
      cloudSyncStatus: 'idle',
      lastCloudSyncedAt: null,
      activeSaveSlotId: null,
      activeSaveSlotName: null,
      preferNewSlotOnNextSave: false,
    });
  });

  it('auto-creates a save slot when none exists, overwrites it on subsequent saves, and recovers from 404 or reset', async () => {
    useGraphStore.getState().resetStarterPlanet();
    useAuthStore.setState({
      status: 'authenticated',
      user: {
        id: 7,
        username: 'tester',
        displayName: '测试员',
        createdAt: 1000,
      },
      cloudSyncStatus: 'idle',
      lastCloudSyncedAt: null,
      activeSaveSlotId: null,
      activeSaveSlotName: null,
      preferNewSlotOnNextSave: false,
    });

    const cachedState: EngineStateSnapshot = {
      tickCount: 60,
      simTimeSec: 1,
      savedAtMs: 1000,
      speed: 1,
      materials: { iron_ingot: 20 },
      unlockedTechIds: ['basic_industry'],
      activeTechId: null,
      techProgress: {},
      solarSails: 0,
      nodeStates: {},
    };
    engineClient.setLastKnownEngineState(cachedState);
    vi.spyOn(engineClient, 'requestSavePayload').mockResolvedValue(cachedState);

    let nextSlotId = 10;
    const serverSlots: Array<{
      id: number;
      name: string;
      schemaVersion: number;
      summary: Record<string, unknown>;
      createdAt: number;
      updatedAt: number;
    }> = [];
    const requests: string[] = [];

    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      requests.push(`${method} ${url}`);

      const jsonRes = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { 'Content-Type': 'application/json' },
        });

      if (method === 'PUT' && url === '/api/saves/me') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        return jsonRes({
          save: {
            schemaVersion: body.schemaVersion,
            envelope: body.envelope,
            summary: body.summary,
            updatedAt: 2000,
          },
        });
      }

      if (method === 'GET' && url === '/api/saves/slots') {
        return jsonRes({
          slots: [...serverSlots].sort((a, b) => b.updatedAt - a.updatedAt),
          maxSlots: 20,
        });
      }

      if (method === 'POST' && url === '/api/saves/slots') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        const created = {
          id: ++nextSlotId,
          name: String(body.name),
          schemaVersion: body.schemaVersion,
          summary: body.summary ?? {},
          createdAt: 3000 + nextSlotId,
          updatedAt: 3000 + nextSlotId,
        };
        serverSlots.push(created);
        return jsonRes({ slot: created }, 201);
      }

      const putMatch = method === 'PUT' ? /^\/api\/saves\/slots\/(\d+)$/.exec(url) : null;
      if (putMatch) {
        const slotId = Number(putMatch[1]);
        const target = serverSlots.find((s) => s.id === slotId);
        if (!target) {
          return jsonRes({ error: '未找到该存档。' }, 404);
        }
        const body = JSON.parse(String(init?.body ?? '{}'));
        target.updatedAt += 100;
        target.summary = body.summary ?? {};
        return jsonRes({ slot: { ...target } });
      }

      return jsonRes({ error: `Unexpected ${method} ${url}` }, 500);
    });
    vi.stubGlobal('fetch', fetchMock);

    // 1. No existing slots -> automatically creates slot #11 and binds it
    const first = await saveActiveCloudSlotNow(true);
    expect(first).not.toBeNull();
    expect(first?.id).toBe(11);
    expect(first?.name).toContain('自动存档');
    expect(useAuthStore.getState().activeSaveSlotId).toBe(11);
    expect(serverSlots).toHaveLength(1);

    // 2. Second save directly overwrites slot #11 without fetching slots or creating duplicates
    requests.length = 0;
    const second = await saveActiveCloudSlotNow(true);
    expect(second?.id).toBe(11);
    expect(serverSlots).toHaveLength(1);
    expect(requests).toEqual(['PUT /api/saves/me', 'PUT /api/saves/slots/11']);

    // 3. After reset (preferNewSlotOnNextSave = true), next save creates a fresh slot #12 preserving #11
    useAuthStore.getState().markPreferNewSlotOnNextSave(true);
    const third = await saveActiveCloudSlotNow(true);
    expect(third?.id).toBe(12);
    expect(serverSlots).toHaveLength(2);
    expect(useAuthStore.getState().activeSaveSlotId).toBe(12);

    // 4. If bound slot #12 is deleted elsewhere (404), seamlessly falls back to remaining slot #11
    serverSlots.splice(
      serverSlots.findIndex((s) => s.id === 12),
      1,
    );
    const fourth = await saveActiveCloudSlotNow(true);
    expect(fourth?.id).toBe(11);
    expect(useAuthStore.getState().activeSaveSlotId).toBe(11);
  });

  it('migrates v2 raw-material edge/blueprint costs to v3 manufactured items and seeds starter buildings once', () => {
    const legacyV2 = {
      app: SAVE_APP_ID,
      schemaVersion: 2,
      createdAt: 10000,
      updatedAt: 20000,
      payload: {
        boards: [{ id: 'board-1', code: '01', name: '母星', createdAt: 10000 }],
        activeBoardId: 'board-1',
        graphs: {
          'board-1': {
            nodes: [
              {
                id: 'n1',
                type: 'factoryNode',
                position: { x: 0, y: 0 },
                data: { buildingId: 'arc_smelter', label: 'S1', enabled: true, stackCount: 2 },
              },
            ],
            edges: [
              {
                id: 'e1',
                source: 'n1',
                sourceHandle: 'out-0',
                target: 'n2',
                targetHandle: 'in-0',
                data: {
                  beltTier: 2,
                  billedSegments: 3,
                  paidCost: { iron_ingot: 6, gear: 3, electromagnetic_turbine: 3 },
                  sorterTier: 2,
                  sorterCount: 2,
                  sorterPaidCost: { iron_ingot: 2, circuit_board: 2, electric_motor: 2 },
                },
              },
            ],
          },
        },
        savedBlueprints: [
          {
            templateId: 'bp-1',
            name: 'Smelt Line',
            code: 'SML',
            internalNodes: [
              {
                id: 'in1',
                position: { x: 0, y: 0 },
                data: { buildingId: 'arc_smelter', label: 'S1', enabled: true, stackCount: 2 },
              },
            ],
            internalEdges: [
              {
                id: 'ie1',
                source: 'in1',
                target: 'in2',
                beltTier: 2,
                billedSegments: 4,
                paidCost: { iron_ingot: 8, gear: 4, electromagnetic_turbine: 4 },
                sorterTier: 1,
                sorterCount: 1,
                sorterPaidCost: { iron_ingot: 1, circuit_board: 1 },
              },
            ],
            inputPorts: [],
            outputPorts: [],
            buildCost: { iron_ingot: 25, stone_brick: 8 },
            totalBasePowerKw: -720,
          },
        ],
        engineState: {
          tickCount: 600,
          simTimeSec: 10,
          savedAtMs: 20000,
          speed: 1,
          materials: { iron_ingot: 100 },
          warehouse: { iron_ingot: 100 },
          unlockedTechIds: ['basic_industry'],
          activeTechId: null,
          techProgress: {},
          solarSails: 0,
          nodeStates: {},
          edgeStates: {},
        },
      },
    };

    const migrated = migrateAndValidateEnvelope(legacyV2);
    expect(migrated.ok).toBe(true);
    if (!migrated.ok) return;

    expect(migrated.migratedFrom).toBe(2);
    expect(migrated.envelope.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);

    const edge = migrated.envelope.payload.graphs['board-1'].edges[0];
    expect(edge.data?.paidCost).toEqual({ belt_mk2: 3 });
    expect(edge.data?.sorterPaidCost).toEqual({ sorter_mk2: 2 });

    const bp = migrated.envelope.payload.savedBlueprints?.[0];
    expect(bp?.buildCost).toEqual({
      arc_smelter: 2,
      belt_mk2: 4,
      sorter_mk1: 1,
    });

    // Starter buildings seeded once into empty legacy building bag
    expect(migrated.envelope.payload.engineState?.warehouse?.belt_mk1).toBeGreaterThan(0);
    expect(migrated.envelope.payload.engineState?.warehouse?.miner_mk1).toBeGreaterThan(0);

    // Re-importing a v3 save whose building bag was emptied must NOT re-seed starter buildings
    const emptiedV3 = {
      ...migrated.envelope,
      payload: {
        ...migrated.envelope.payload,
        engineState: {
          ...migrated.envelope.payload.engineState!,
          warehouse: { iron_ingot: 100 },
        },
      },
    };
    const reParsed = migrateAndValidateEnvelope(emptiedV3);
    expect(reParsed.ok).toBe(true);
    if (reParsed.ok) {
      expect(reParsed.envelope.payload.engineState?.warehouse?.belt_mk1).toBeUndefined();
    }
  });
});
