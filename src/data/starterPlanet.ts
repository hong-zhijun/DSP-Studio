import type { Edge, Node, Viewport } from '@xyflow/react';
import type { BuildingId } from '@/data/buildings';
import type { CanvasBoard, EngineeringEdgeData, FactoryNodeData } from '@/types';

export const STARTER_BOARD_ID = 'board-mediterranean';

export const STARTER_DEFAULT_VIEWPORT: Viewport = { x: 20, y: 20, zoom: 0.68 };

/**
 * Maximum rendered dimensions of FactoryNode (wide_complex = 266px, tower height = 150px).
 * Used to guarantee generous construction corridors (>= 320px horizontal / >= 185px vertical)
 * between every pair of terrain node bounding boxes.
 */
export const TERRAIN_NODE_BOX_WIDTH = 266;
export const TERRAIN_NODE_BOX_HEIGHT = 150;
export const MIN_TERRAIN_GAP_X = 320;
export const MIN_TERRAIN_GAP_Y = 185;

const MIN_ORIGIN_DX = TERRAIN_NODE_BOX_WIDTH + MIN_TERRAIN_GAP_X; // 586px
const MIN_ORIGIN_DY = TERRAIN_NODE_BOX_HEIGHT + MIN_TERRAIN_GAP_Y; // 335px

export function isFixedTerrainBuilding(buildingId: BuildingId): boolean {
  return buildingId === 'ore_vein' || buildingId === 'landing_pod';
}

export interface BoardGraphSnapshot {
  nodes: Node<FactoryNodeData>[];
  edges: Edge<EngineeringEdgeData>[];
  viewport?: Viewport;
}

export interface StarterWorkspaceData {
  boards: CanvasBoard[];
  activeBoardId: string;
  graphs: Record<string, BoardGraphSnapshot>;
}

interface TerrainNodeBlueprint {
  id: string;
  anchor: { x: number; y: number };
  jitterX: number;
  jitterY: number;
  data: FactoryNodeData;
}

/**
 * Natural 2D planetary exploration layout around central Icarus Landing Pod:
 * - Central basin: Icarus Landing Pod
 * - Near-west ridges: starter iron #01 & copper #01 with wide eastern build corridors
 * - North foothills: stone #01 & coal #01
 * - Mid-east plateau & south valley: secondary iron #02 & copper #02
 * - Southwest coast bay: water #01
 * - Southeast basin: crude oil #01 & #02
 */
const STARTER_TERRAIN_BLUEPRINTS: TerrainNodeBlueprint[] = [
  {
    id: 'pod-icarus',
    anchor: { x: 860, y: 470 },
    jitterX: 20,
    jitterY: 15,
    data: {
      buildingId: 'landing_pod',
      label: '伊卡洛斯着陆舱',
      enabled: true,
      stackCount: 1,
      notes: '母星核心能源 (+2.00 MW) 与工程建材回收入口',
    },
  },
  {
    id: 'vein-iron-01',
    anchor: { x: 100, y: 140 },
    jitterX: 20,
    jitterY: 15,
    data: {
      buildingId: 'ore_vein',
      label: '富铁矿簇 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'iron_ore',
      veinPorts: 3,
    },
  },
  {
    id: 'vein-copper-01',
    anchor: { x: 220, y: 590 },
    jitterX: 20,
    jitterY: 15,
    data: {
      buildingId: 'ore_vein',
      label: '红铜矿簇 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'copper_ore',
      veinPorts: 3,
    },
  },
  {
    id: 'vein-stone-01',
    anchor: { x: 740, y: 60 },
    jitterX: 20,
    jitterY: 15,
    data: {
      buildingId: 'ore_vein',
      label: '灰岩石矿簇 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'stone_ore',
      veinPorts: 2,
    },
  },
  {
    id: 'vein-coal-01',
    anchor: { x: 1480, y: 160 },
    jitterX: 20,
    jitterY: 15,
    data: {
      buildingId: 'ore_vein',
      label: '黑煤矿簇 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'coal_ore',
      veinPorts: 2,
    },
  },
  {
    id: 'vein-iron-02',
    anchor: { x: 1560, y: 550 },
    jitterX: 20,
    jitterY: 15,
    data: {
      buildingId: 'ore_vein',
      label: '富铁矿簇 #02',
      enabled: true,
      stackCount: 1,
      veinResource: 'iron_ore',
      veinPorts: 3,
    },
  },
  {
    id: 'vein-copper-02',
    anchor: { x: 820, y: 940 },
    jitterX: 20,
    jitterY: 15,
    data: {
      buildingId: 'ore_vein',
      label: '红铜矿簇 #02',
      enabled: true,
      stackCount: 1,
      veinResource: 'copper_ore',
      veinPorts: 2,
    },
  },
  {
    id: 'vein-water-01',
    anchor: { x: 80, y: 1040 },
    jitterX: 20,
    jitterY: 15,
    data: {
      buildingId: 'ore_vein',
      label: '海岸水源 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'water',
      veinPorts: 2,
    },
  },
  {
    id: 'vein-oil-01',
    anchor: { x: 1440, y: 980 },
    jitterX: 20,
    jitterY: 15,
    data: {
      buildingId: 'ore_vein',
      label: '原油渗出点 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'crude_oil',
      veinPorts: 1,
      veinYieldRate: 45,
    },
  },
  {
    id: 'vein-oil-02',
    anchor: { x: 1180, y: 1360 },
    jitterX: 20,
    jitterY: 15,
    data: {
      buildingId: 'ore_vein',
      label: '原油渗出点 #02',
      enabled: true,
      stackCount: 1,
      veinResource: 'crude_oil',
      veinPorts: 1,
      veinYieldRate: 30,
    },
  },
];

function createMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function snapToGrid(value: number, step = 10): number {
  return Math.round(value / step) * step;
}

function hasSufficientCorridorClearance(
  candidate: { x: number; y: number },
  placed: Array<{ x: number; y: number }>,
): boolean {
  for (const p of placed) {
    const dx = Math.abs(candidate.x - p.x);
    const dy = Math.abs(candidate.y - p.y);
    if (dx < MIN_ORIGIN_DX && dy < MIN_ORIGIN_DY) {
      return false;
    }
  }
  return true;
}

function resolveOrganicPositions(
  blueprints: TerrainNodeBlueprint[],
  seed: number,
): Record<string, { x: number; y: number }> {
  const rand = createMulberry32(seed);
  const placed: Array<{ x: number; y: number }> = [];
  const positions: Record<string, { x: number; y: number }> = {};

  for (const bp of blueprints) {
    let chosen = { ...bp.anchor };
    for (let attempt = 0; attempt < 8; attempt++) {
      const offsetX = (rand() * 2 - 1) * bp.jitterX;
      const offsetY = (rand() * 2 - 1) * bp.jitterY;
      const candidate = {
        x: Math.max(40, snapToGrid(bp.anchor.x + offsetX)),
        y: Math.max(40, snapToGrid(bp.anchor.y + offsetY)),
      };
      if (hasSufficientCorridorClearance(candidate, placed)) {
        chosen = candidate;
        break;
      }
    }
    placed.push(chosen);
    positions[bp.id] = chosen;
  }

  return positions;
}

/**
 * Generates the authoritative V1 starter planet:
 * `[01] 地中海母星`
 * Central landing pod + naturally scattered infinite terrain veins (iron x2, copper x2,
 * stone x1, coal x1, water x1, crude_oil x2), all position-locked (`draggable: false`).
 */
export function createStarterPlanetWorkspace(seed?: number): StarterWorkspaceData {
  const now = Date.now();
  const layoutSeed = seed ?? ((now ^ 0x5f3759df) >>> 0);
  const positions = resolveOrganicPositions(STARTER_TERRAIN_BLUEPRINTS, layoutSeed);

  const board: CanvasBoard = {
    id: STARTER_BOARD_ID,
    code: '01',
    name: '地中海母星',
    createdAt: now,
  };

  const nodes: Node<FactoryNodeData>[] = STARTER_TERRAIN_BLUEPRINTS.map((bp) => ({
    id: bp.id,
    type: 'factoryNode',
    draggable: false,
    position: positions[bp.id] ?? { ...bp.anchor },
    data: { ...bp.data },
  }));

  return {
    boards: [board],
    activeBoardId: board.id,
    graphs: {
      [board.id]: {
        nodes,
        edges: [],
        viewport: { ...STARTER_DEFAULT_VIEWPORT },
      },
    },
  };
}

/**
 * Generates natural irregular ore veins for newly created expansion planets (`[+]`).
 * Uses board-scoped node IDs so multi-planet engine snapshots never collide.
 */
export function createExpansionPlanetGraph(
  boardId: string,
  boardIndex: number,
  seed?: number,
): BoardGraphSnapshot {
  const layoutSeed =
    seed ?? (((Date.now() + boardIndex * 7919) ^ 0x9e3779b9) >>> 0);

  const expansionBlueprints: TerrainNodeBlueprint[] = [
    {
      id: `${boardId}-vein-iron-01`,
      anchor: { x: 140, y: 150 },
      jitterX: 25,
      jitterY: 20,
      data: {
        buildingId: 'ore_vein',
        label: '富铁矿簇 #01',
        enabled: true,
        stackCount: 1,
        veinResource: 'iron_ore',
        veinPorts: 3,
      },
    },
    {
      id: `${boardId}-vein-copper-01`,
      anchor: { x: 820, y: 110 },
      jitterX: 25,
      jitterY: 20,
      data: {
        buildingId: 'ore_vein',
        label: '红铜矿簇 #01',
        enabled: true,
        stackCount: 1,
        veinResource: 'copper_ore',
        veinPorts: 3,
      },
    },
    {
      id: `${boardId}-vein-stone-01`,
      anchor: { x: 240, y: 560 },
      jitterX: 25,
      jitterY: 20,
      data: {
        buildingId: 'ore_vein',
        label: '灰岩石矿簇 #01',
        enabled: true,
        stackCount: 1,
        veinResource: 'stone_ore',
        veinPorts: 2,
      },
    },
    {
      id: `${boardId}-vein-coal-01`,
      anchor: { x: 940, y: 520 },
      jitterX: 25,
      jitterY: 20,
      data: {
        buildingId: 'ore_vein',
        label: '黑煤矿簇 #01',
        enabled: true,
        stackCount: 1,
        veinResource: 'coal_ore',
        veinPorts: 2,
      },
    },
    {
      id: `${boardId}-vein-iron-02`,
      anchor: { x: 1560, y: 260 },
      jitterX: 25,
      jitterY: 20,
      data: {
        buildingId: 'ore_vein',
        label: '富铁矿簇 #02',
        enabled: true,
        stackCount: 1,
        veinResource: 'iron_ore',
        veinPorts: 3,
      },
    },
    {
      id: `${boardId}-vein-water-01`,
      anchor: { x: 120, y: 970 },
      jitterX: 25,
      jitterY: 20,
      data: {
        buildingId: 'ore_vein',
        label: '海岸水源 #01',
        enabled: true,
        stackCount: 1,
        veinResource: 'water',
        veinPorts: 2,
      },
    },
    {
      id: `${boardId}-vein-oil-01`,
      anchor: { x: 1460, y: 840 },
      jitterX: 25,
      jitterY: 20,
      data: {
        buildingId: 'ore_vein',
        label: '原油渗出点 #01',
        enabled: true,
        stackCount: 1,
        veinResource: 'crude_oil',
        veinPorts: 1,
        veinYieldRate: 36,
      },
    },
  ];

  const positions = resolveOrganicPositions(expansionBlueprints, layoutSeed);
  const nodes: Node<FactoryNodeData>[] = expansionBlueprints.map((bp) => ({
    id: bp.id,
    type: 'factoryNode',
    draggable: false,
    position: positions[bp.id] ?? { ...bp.anchor },
    data: { ...bp.data },
  }));

  return {
    nodes,
    edges: [],
    viewport: { ...STARTER_DEFAULT_VIEWPORT },
  };
}

/**
 * Detects an untouched legacy board where all ore veins are still lined up
 * in the old single vertical column (e.g. x === 40) with zero edges and only
 * default terrain nodes, so existing accounts smoothly upgrade to the natural
 * irregular 2D scatter layout.
 */
export function isLegacySingleColumnStarterGraph(
  graph: BoardGraphSnapshot,
): boolean {
  if (graph.edges.length > 0 || graph.nodes.length < 3) {
    return false;
  }

  const allTerrain = graph.nodes.every((n) =>
    isFixedTerrainBuilding(n.data.buildingId),
  );
  if (!allTerrain) {
    return false;
  }

  const veins = graph.nodes.filter((n) => n.data.buildingId === 'ore_vein');
  if (veins.length < 3) {
    return false;
  }

  const xs = veins.map((v) => v.position.x);
  const spreadX = Math.max(...xs) - Math.min(...xs);
  return spreadX <= 8;
}

/**
 * Enforces `draggable: false` on all fixed terrain nodes (`ore_vein`, `landing_pod`)
 * and upgrades untouched legacy single-column starter boards to the organic 2D layout.
 */
export function normalizeTerrainBoardGraph(
  graph: BoardGraphSnapshot,
  seed?: number,
): BoardGraphSnapshot {
  const shouldMigrateLayout = isLegacySingleColumnStarterGraph(graph);
  const migratedPositions = shouldMigrateLayout
    ? resolveOrganicPositions(
        STARTER_TERRAIN_BLUEPRINTS,
        seed ?? 0x20260410,
      )
    : null;

  let changed = shouldMigrateLayout;
  let fallbackIdx = 0;
  const fallbackAnchors = STARTER_TERRAIN_BLUEPRINTS.filter(
    (bp) => bp.data.buildingId === 'ore_vein',
  );

  const nextNodes = graph.nodes.map((node) => {
    const isFixed = isFixedTerrainBuilding(node.data.buildingId);
    let nextPos = node.position;

    if (migratedPositions) {
      const mapped = migratedPositions[node.id];
      if (mapped) {
        nextPos = mapped;
      } else if (node.data.buildingId === 'ore_vein') {
        const fb = fallbackAnchors[fallbackIdx % fallbackAnchors.length];
        fallbackIdx += 1;
        nextPos = migratedPositions[fb.id] ?? fb.anchor;
      }
    }

    const needsDraggableLock = isFixed && node.draggable !== false;
    const posChanged =
      nextPos.x !== node.position.x || nextPos.y !== node.position.y;
    const needsYieldRebalance =
      node.data.buildingId === 'ore_vein' &&
      node.data.veinResource === 'crude_oil' &&
      typeof node.data.veinYieldRate === 'number' &&
      node.data.veinYieldRate > 60;

    if (!needsDraggableLock && !posChanged && !needsYieldRebalance) {
      return node;
    }

    changed = true;
    return {
      ...node,
      position: nextPos,
      ...(isFixed ? { draggable: false } : {}),
      ...(needsYieldRebalance
        ? {
            data: {
              ...node.data,
              veinYieldRate: (node.data.veinYieldRate ?? 0) >= 200 ? 45 : 30,
            },
          }
        : {}),
    };
  });

  if (!changed) {
    return graph;
  }

  const nextViewport =
    shouldMigrateLayout &&
    (!graph.viewport ||
      (graph.viewport.x === 40 &&
        graph.viewport.y === 20 &&
        graph.viewport.zoom === 0.85))
      ? { ...STARTER_DEFAULT_VIEWPORT }
      : graph.viewport;

  return {
    ...graph,
    nodes: nextNodes,
    viewport: nextViewport,
  };
}
