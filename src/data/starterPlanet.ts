import type { Edge, Node, Viewport } from '@xyflow/react';
import { getEdgeSpatialIndex } from '@/canvas/beltGeometry';
import {
  estimateNodeSize,
  getNodeBounds,
  rectsOverlap,
  segmentIntersectsRect,
  type Rect2D,
} from '@/canvas/layoutCollision';
import { computeBeltBuildCost, computeBeltSegmentsFromLength } from '@/data/belts';
import type { BuildingId } from '@/data/buildings';
import { isMinableSolidVein } from '@/data/items';
import { isVeinCouplingBuildingPair } from '@/data/ports';
import { getUnlockedPlanetSlots, type TechId } from '@/data/techTree';
import type {
  CanvasBoard,
  EngineeringEdgeData,
  FactoryNodeData,
  PlanetKind,
  StarSystemId,
} from '@/types';

export const STARTER_BOARD_ID = 'board-mediterranean';
export const DESERT_BOARD_ID = 'board-desert';
export const CRYO_BOARD_ID = 'board-cryo';
export const GAS_GIANT_BOARD_ID = 'board-gas-giant';
export const LAVA_ACID_BOARD_ID = 'planet-5';
export const BLUE_GIANT_BOARD_ID = 'planet-6';
export const ICE_GIANT_BOARD_ID = 'planet-7';

export type PlanetSlot = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export type PlanetIconId =
  | 'mediterranean'
  | 'desert'
  | 'cryo'
  | 'gas_giant'
  | 'ice_giant'
  | 'lava_acid'
  | 'blue_giant_moon';

export interface SolarSystemPlanetTemplate {
  slot: PlanetSlot;
  id: string;
  iconId: PlanetIconId;
  code: string;
  name: string;
  planetKind: PlanetKind;
  solarMultiplier: number;
  starSystem: StarSystemId;
  description: string;
}

export const SOLAR_SYSTEM_PLANETS: readonly SolarSystemPlanetTemplate[] = [
  {
    slot: 1,
    id: STARTER_BOARD_ID,
    iconId: 'mediterranean',
    code: '01',
    name: '地中海母星',
    planetKind: 'terrestrial',
    solarMultiplier: 1.0,
    starSystem: 'home',
    description: '温和海洋行星：铁×2、铜×2、石×1、煤×1、水×1、原油×2（无硅无钛）。',
  },
  {
    slot: 2,
    id: DESERT_BOARD_ID,
    iconId: 'desert',
    code: '02',
    name: '风蚀荒漠星',
    planetKind: 'terrestrial',
    solarMultiplier: 1.3,
    starSystem: 'home',
    description: '强日照硅钛矿星 (1.3x 光照)：硅石×3、钛石×3、铁×1、铜×1、石×1（无水无油）。',
  },
  {
    slot: 3,
    id: CRYO_BOARD_ID,
    iconId: 'cryo',
    code: '03',
    name: '极寒珍奇星',
    planetKind: 'terrestrial',
    solarMultiplier: 0.85,
    starSystem: 'home',
    description: '冰封珍奇行星 (0.85x 光照)：可燃冰×2、金伯利矿×2、钛石×2、硅石×2、水×1。',
  },
  {
    slot: 4,
    id: GAS_GIANT_BOARD_ID,
    iconId: 'gas_giant',
    code: '04',
    name: '环带气态巨星',
    planetKind: 'gas_giant',
    solarMultiplier: 0.6,
    starSystem: 'home',
    description: '气态巨星赤道采集带：6 座赤道轨道锚点，仅允许部署免电轨道采集器开采氢与重氢。',
  },
  {
    slot: 5,
    id: LAVA_ACID_BOARD_ID,
    iconId: 'lava_acid',
    code: '05',
    name: '熔岩硫酸星',
    planetKind: 'lava_acid',
    solarMultiplier: 1.45,
    starSystem: 'volcanic',
    description: '外星系熔岩珍奇行星 (1.45x 光照)：硫酸海×2（抽水站直抽）、天然有机晶体、刺笋结晶、光栅石及铁/铜/钛/煤矿。',
  },
  {
    slot: 6,
    id: BLUE_GIANT_BOARD_ID,
    iconId: 'blue_giant_moon',
    code: '06',
    name: '蓝巨星极磁伴星',
    planetKind: 'blue_giant_moon',
    solarMultiplier: 1.8,
    starSystem: 'blue_giant',
    description: 'O 型蓝巨星深空伴星 (1.8x 光照，所属蓝巨星系戴森球 2.4x 光度)：单极磁石×2、分形硅石×2、金伯利、硅/钛/铁/铜矿。',
  },
  {
    slot: 7,
    id: ICE_GIANT_BOARD_ID,
    iconId: 'ice_giant',
    code: '07',
    name: '环带冰巨星',
    planetKind: 'ice_giant',
    solarMultiplier: 0.55,
    starSystem: 'home',
    description: '冰巨星赤道采集带：6 座赤道轨道锚点，仅允许部署免电轨道采集器开采可燃冰 (120/m) 与氢 (60/m)。',
  },
] as const;

export function getPlanetIconId(
  target?: {
    id?: string;
    planetSlot?: number;
    planetKind?: PlanetKind;
    iconId?: PlanetIconId;
  } | null,
): PlanetIconId {
  if (!target) return 'mediterranean';
  if (target.iconId) return target.iconId;
  const matched = SOLAR_SYSTEM_PLANETS.find(
    (p) =>
      (target.id !== undefined && p.id === target.id) ||
      (target.planetSlot !== undefined && p.slot === target.planetSlot),
  );
  if (matched) return matched.iconId;
  switch (target.planetKind) {
    case 'desert':
      return 'desert';
    case 'ice_giant_moon':
      return 'cryo';
    case 'gas_giant':
      return 'gas_giant';
    case 'ice_giant':
      return 'ice_giant';
    case 'lava_acid':
      return 'lava_acid';
    case 'blue_giant_moon':
      return 'blue_giant_moon';
    default:
      return 'mediterranean';
  }
}

export function getSolarSystemPlanetTemplate(
  slot: PlanetSlot,
): SolarSystemPlanetTemplate {
  return SOLAR_SYSTEM_PLANETS[slot - 1];
}

export function getSolarSystemPlanetById(
  boardId: string,
): SolarSystemPlanetTemplate | undefined {
  return SOLAR_SYSTEM_PLANETS.find((p) => p.id === boardId);
}

export function getStarSystemForBoard(
  boardId: string,
  boards?: readonly Pick<CanvasBoard, 'id' | 'starSystem'>[],
): StarSystemId {
  if (boards) {
    const found = boards.find((b) => b.id === boardId);
    if (found?.starSystem) {
      return found.starSystem;
    }
  }
  const tpl = getSolarSystemPlanetById(boardId);
  if (tpl) return tpl.starSystem;
  if (boardId === LAVA_ACID_BOARD_ID || boardId === 'planet-5') return 'volcanic';
  if (boardId === BLUE_GIANT_BOARD_ID || boardId === 'planet-6') return 'blue_giant';
  return 'home';
}

export const STARTER_DEFAULT_VIEWPORT: Viewport = { x: 40, y: 40, zoom: 0.5 };

/**
 * Maximum rendered dimensions of FactoryNode (wide_complex = 266px, tower height = 150px).
 * Used to guarantee expansive factory plains (>= 760px horizontal / >= 500px vertical)
 * between every pair of terrain node bounding boxes.
 */
export const TERRAIN_NODE_BOX_WIDTH = 266;
export const TERRAIN_NODE_BOX_HEIGHT = 150;
export const MIN_TERRAIN_GAP_X = 760;
export const MIN_TERRAIN_GAP_Y = 500;

const MIN_ORIGIN_DX = TERRAIN_NODE_BOX_WIDTH + MIN_TERRAIN_GAP_X; // 1026px
const MIN_ORIGIN_DY = TERRAIN_NODE_BOX_HEIGHT + MIN_TERRAIN_GAP_Y; // 650px

export function isFixedTerrainBuilding(buildingId: BuildingId): boolean {
  return (
    buildingId === 'ore_vein' ||
    buildingId === 'magma_fissure' ||
    buildingId === 'landing_pod'
  );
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

/** Coal vein #02 added to the home planet and `[+]` expansion planets (backfilled onto legacy saves). */
const STARTER_COAL_01_ID = 'vein-coal-01';
const STARTER_COAL_02_ID = 'vein-coal-02';
const STARTER_COAL_02_ANCHOR = { x: 2860, y: 1980 };
const EXPANSION_COAL_01_SUFFIX = '-vein-coal-01';
const EXPANSION_COAL_02_SUFFIX = '-vein-coal-02';
const EXPANSION_COAL_02_ANCHOR = { x: 2960, y: 2000 };
/** Coal vein #01 on home / expansion / lava planets was widened from 2 to 3 ports. */
const COAL_VEIN_01_TARGET_PORTS = 3;

/**
 * Expansive irregular planetary frontier layout (~9200×6400):
 * Starter essentials (iron #01 & copper #01) stay relatively close to the initial landing zone,
 * while stone, coal, water, secondary iron/copper, and crude oil are scattered much farther out
 * (coal #02 sits at mid range so early thermal power + graphite are not starved by a single 2-port vein)
 * in asymmetric, non-circular geological pockets.
 */
const STARTER_TERRAIN_BLUEPRINTS: TerrainNodeBlueprint[] = [
  {
    id: 'vein-iron-01',
    anchor: { x: 520, y: 460 },
    jitterX: 140,
    jitterY: 110,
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
    anchor: { x: 1540, y: 880 },
    jitterX: 160,
    jitterY: 120,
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
    anchor: { x: 3560, y: 420 },
    jitterX: 320,
    jitterY: 220,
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
    anchor: { x: 1180, y: 3160 },
    jitterX: 320,
    jitterY: 240,
    data: {
      buildingId: 'ore_vein',
      label: '黑煤矿簇 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'coal_ore',
      veinPorts: 3,
    },
  },
  {
    id: 'vein-iron-02',
    anchor: { x: 6940, y: 1240 },
    jitterX: 380,
    jitterY: 280,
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
    anchor: { x: 5260, y: 4920 },
    jitterX: 380,
    jitterY: 280,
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
    anchor: { x: 4720, y: 2380 },
    jitterX: 360,
    jitterY: 260,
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
    anchor: { x: 8560, y: 3120 },
    jitterX: 400,
    jitterY: 300,
    data: {
      buildingId: 'ore_vein',
      label: '原油渗出点 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'crude_oil',
      veinPorts: 1,
      veinYieldRate: 150,
    },
  },
  {
    id: 'vein-oil-02',
    anchor: { x: 2540, y: 5980 },
    jitterX: 400,
    jitterY: 300,
    data: {
      buildingId: 'ore_vein',
      label: '原油渗出点 #02',
      enabled: true,
      stackCount: 1,
      veinResource: 'crude_oil',
      veinPorts: 1,
      veinYieldRate: 120,
    },
  },
  // Appended last so the seeded jitter of every earlier blueprint stays unchanged.
  {
    id: STARTER_COAL_02_ID,
    anchor: STARTER_COAL_02_ANCHOR,
    jitterX: 240,
    jitterY: 180,
    data: {
      buildingId: 'ore_vein',
      label: '黑煤矿簇 #02',
      enabled: true,
      stackCount: 1,
      veinResource: 'coal_ore',
      veinPorts: 2,
    },
  },
];

const DESERT_TERRAIN_BLUEPRINTS: TerrainNodeBlueprint[] = [
  {
    id: `${DESERT_BOARD_ID}-vein-iron-01`,
    anchor: { x: 540, y: 520 },
    jitterX: 140,
    jitterY: 110,
    data: {
      buildingId: 'ore_vein',
      label: '富铁矿簇 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'iron_ore',
      veinPorts: 2,
    },
  },
  {
    id: `${DESERT_BOARD_ID}-vein-copper-01`,
    anchor: { x: 1620, y: 780 },
    jitterX: 160,
    jitterY: 120,
    data: {
      buildingId: 'ore_vein',
      label: '红铜矿簇 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'copper_ore',
      veinPorts: 2,
    },
  },
  {
    id: `${DESERT_BOARD_ID}-vein-silicon-01`,
    anchor: { x: 3480, y: 1460 },
    jitterX: 320,
    jitterY: 240,
    data: {
      buildingId: 'ore_vein',
      label: '晶硅矿簇 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'silicon_ore',
      veinPorts: 3,
    },
  },
  {
    id: `${DESERT_BOARD_ID}-vein-titanium-01`,
    anchor: { x: 960, y: 2940 },
    jitterX: 320,
    jitterY: 240,
    data: {
      buildingId: 'ore_vein',
      label: '荒漠钛矿 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'titanium_ore',
      veinPorts: 3,
    },
  },
  {
    id: `${DESERT_BOARD_ID}-vein-stone-01`,
    anchor: { x: 5420, y: 560 },
    jitterX: 360,
    jitterY: 240,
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
    id: `${DESERT_BOARD_ID}-vein-silicon-02`,
    anchor: { x: 7640, y: 1880 },
    jitterX: 380,
    jitterY: 280,
    data: {
      buildingId: 'ore_vein',
      label: '晶硅矿簇 #02',
      enabled: true,
      stackCount: 1,
      veinResource: 'silicon_ore',
      veinPorts: 3,
    },
  },
  {
    id: `${DESERT_BOARD_ID}-vein-titanium-02`,
    anchor: { x: 4380, y: 4160 },
    jitterX: 380,
    jitterY: 280,
    data: {
      buildingId: 'ore_vein',
      label: '荒漠钛矿 #02',
      enabled: true,
      stackCount: 1,
      veinResource: 'titanium_ore',
      veinPorts: 3,
    },
  },
  {
    id: `${DESERT_BOARD_ID}-vein-silicon-03`,
    anchor: { x: 2180, y: 5720 },
    jitterX: 400,
    jitterY: 300,
    data: {
      buildingId: 'ore_vein',
      label: '晶硅矿簇 #03',
      enabled: true,
      stackCount: 1,
      veinResource: 'silicon_ore',
      veinPorts: 3,
    },
  },
  {
    id: `${DESERT_BOARD_ID}-vein-titanium-03`,
    anchor: { x: 8280, y: 5140 },
    jitterX: 400,
    jitterY: 300,
    data: {
      buildingId: 'ore_vein',
      label: '荒漠钛矿 #03',
      enabled: true,
      stackCount: 1,
      veinResource: 'titanium_ore',
      veinPorts: 3,
    },
  },
];

const CRYO_TERRAIN_BLUEPRINTS: TerrainNodeBlueprint[] = [
  {
    id: `${CRYO_BOARD_ID}-vein-silicon-01`,
    anchor: { x: 620, y: 580 },
    jitterX: 160,
    jitterY: 120,
    data: {
      buildingId: 'ore_vein',
      label: '冰原硅矿 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'silicon_ore',
      veinPorts: 3,
    },
  },
  {
    id: `${CRYO_BOARD_ID}-vein-titanium-01`,
    anchor: { x: 1740, y: 980 },
    jitterX: 180,
    jitterY: 140,
    data: {
      buildingId: 'ore_vein',
      label: '冰原钛矿 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'titanium_ore',
      veinPorts: 3,
    },
  },
  {
    id: `${CRYO_BOARD_ID}-vein-water-01`,
    anchor: { x: 3680, y: 480 },
    jitterX: 320,
    jitterY: 220,
    data: {
      buildingId: 'ore_vein',
      label: '冰下液态海 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'water',
      veinPorts: 2,
    },
  },
  {
    id: `${CRYO_BOARD_ID}-vein-fire-ice-01`,
    anchor: { x: 1240, y: 3180 },
    jitterX: 340,
    jitterY: 240,
    data: {
      buildingId: 'ore_vein',
      label: '极地可燃冰 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'fire_ice',
      veinPorts: 3,
    },
  },
  {
    id: `${CRYO_BOARD_ID}-vein-kimberlite-01`,
    anchor: { x: 5180, y: 2420 },
    jitterX: 360,
    jitterY: 260,
    data: {
      buildingId: 'ore_vein',
      label: '金伯利矿簇 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'kimberlite_ore',
      veinPorts: 3,
    },
  },
  {
    id: `${CRYO_BOARD_ID}-vein-titanium-02`,
    anchor: { x: 7420, y: 1120 },
    jitterX: 380,
    jitterY: 280,
    data: {
      buildingId: 'ore_vein',
      label: '冰原钛矿 #02',
      enabled: true,
      stackCount: 1,
      veinResource: 'titanium_ore',
      veinPorts: 3,
    },
  },
  {
    id: `${CRYO_BOARD_ID}-vein-fire-ice-02`,
    anchor: { x: 4680, y: 5060 },
    jitterX: 380,
    jitterY: 280,
    data: {
      buildingId: 'ore_vein',
      label: '极地可燃冰 #02',
      enabled: true,
      stackCount: 1,
      veinResource: 'fire_ice',
      veinPorts: 3,
    },
  },
  {
    id: `${CRYO_BOARD_ID}-vein-silicon-02`,
    anchor: { x: 8420, y: 3780 },
    jitterX: 400,
    jitterY: 300,
    data: {
      buildingId: 'ore_vein',
      label: '冰原硅矿 #02',
      enabled: true,
      stackCount: 1,
      veinResource: 'silicon_ore',
      veinPorts: 3,
    },
  },
  {
    id: `${CRYO_BOARD_ID}-vein-kimberlite-02`,
    anchor: { x: 2120, y: 5860 },
    jitterX: 400,
    jitterY: 300,
    data: {
      buildingId: 'ore_vein',
      label: '金伯利矿簇 #02',
      enabled: true,
      stackCount: 1,
      veinResource: 'kimberlite_ore',
      veinPorts: 3,
    },
  },
];

const GAS_GIANT_ORBIT_BLUEPRINTS: TerrainNodeBlueprint[] = [
  {
    id: `${GAS_GIANT_BOARD_ID}-orbit-01`,
    anchor: { x: 680, y: 740 },
    jitterX: 160,
    jitterY: 120,
    data: {
      buildingId: 'ore_vein',
      label: '赤道气巨轨道 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'deuterium',
      veinPorts: 1,
    },
  },
  {
    id: `${GAS_GIANT_BOARD_ID}-orbit-02`,
    anchor: { x: 2140, y: 1580 },
    jitterX: 260,
    jitterY: 180,
    data: {
      buildingId: 'ore_vein',
      label: '赤道气巨轨道 #02',
      enabled: true,
      stackCount: 1,
      veinResource: 'deuterium',
      veinPorts: 1,
    },
  },
  {
    id: `${GAS_GIANT_BOARD_ID}-orbit-03`,
    anchor: { x: 3920, y: 580 },
    jitterX: 300,
    jitterY: 200,
    data: {
      buildingId: 'ore_vein',
      label: '赤道气巨轨道 #03',
      enabled: true,
      stackCount: 1,
      veinResource: 'deuterium',
      veinPorts: 1,
    },
  },
  {
    id: `${GAS_GIANT_BOARD_ID}-orbit-04`,
    anchor: { x: 5460, y: 2340 },
    jitterX: 320,
    jitterY: 220,
    data: {
      buildingId: 'ore_vein',
      label: '赤道气巨轨道 #04',
      enabled: true,
      stackCount: 1,
      veinResource: 'deuterium',
      veinPorts: 1,
    },
  },
  {
    id: `${GAS_GIANT_BOARD_ID}-orbit-05`,
    anchor: { x: 7320, y: 1120 },
    jitterX: 340,
    jitterY: 240,
    data: {
      buildingId: 'ore_vein',
      label: '赤道气巨轨道 #05',
      enabled: true,
      stackCount: 1,
      veinResource: 'deuterium',
      veinPorts: 1,
    },
  },
  {
    id: `${GAS_GIANT_BOARD_ID}-orbit-06`,
    anchor: { x: 3240, y: 3420 },
    jitterX: 320,
    jitterY: 240,
    data: {
      buildingId: 'ore_vein',
      label: '赤道气巨轨道 #06',
      enabled: true,
      stackCount: 1,
      veinResource: 'deuterium',
      veinPorts: 1,
    },
  },
];

const LAVA_ACID_TERRAIN_BLUEPRINTS: TerrainNodeBlueprint[] = [
  {
    id: `${LAVA_ACID_BOARD_ID}-vein-iron-01`,
    anchor: { x: 560, y: 500 },
    jitterX: 140,
    jitterY: 110,
    data: {
      buildingId: 'ore_vein',
      label: '熔岩富铁矿 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'iron_ore',
      veinPorts: 3,
    },
  },
  {
    id: `${LAVA_ACID_BOARD_ID}-vein-copper-01`,
    anchor: { x: 1640, y: 940 },
    jitterX: 160,
    jitterY: 120,
    data: {
      buildingId: 'ore_vein',
      label: '熔岩红铜矿 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'copper_ore',
      veinPorts: 3,
    },
  },
  {
    id: `${LAVA_ACID_BOARD_ID}-vein-coal-01`,
    anchor: { x: 3420, y: 460 },
    jitterX: 300,
    jitterY: 220,
    data: {
      buildingId: 'ore_vein',
      label: '焦炭黑煤矿 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'coal_ore',
      veinPorts: 3,
    },
  },
  {
    id: `${LAVA_ACID_BOARD_ID}-vein-acid-01`,
    anchor: { x: 1360, y: 3080 },
    jitterX: 340,
    jitterY: 240,
    data: {
      buildingId: 'ore_vein',
      label: '硫酸海洋 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'sulfuric_acid',
      veinPorts: 3,
    },
  },
  {
    id: `${LAVA_ACID_BOARD_ID}-vein-titanium-01`,
    anchor: { x: 4880, y: 2060 },
    jitterX: 360,
    jitterY: 260,
    data: {
      buildingId: 'ore_vein',
      label: '火山钛矿簇 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'titanium_ore',
      veinPorts: 3,
    },
  },
  {
    id: `${LAVA_ACID_BOARD_ID}-vein-organic-01`,
    anchor: { x: 7180, y: 1180 },
    jitterX: 380,
    jitterY: 280,
    data: {
      buildingId: 'ore_vein',
      label: '天然有机晶体 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'organic_crystal',
      veinPorts: 3,
    },
  },
  {
    id: `${LAVA_ACID_BOARD_ID}-vein-spiniform-01`,
    anchor: { x: 4320, y: 4640 },
    jitterX: 380,
    jitterY: 280,
    data: {
      buildingId: 'ore_vein',
      label: '刺笋结晶簇 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'spiniform_stalagmite_crystal',
      veinPorts: 3,
    },
  },
  {
    id: `${LAVA_ACID_BOARD_ID}-vein-acid-02`,
    anchor: { x: 8340, y: 3620 },
    jitterX: 400,
    jitterY: 300,
    data: {
      buildingId: 'ore_vein',
      label: '硫酸海洋 #02',
      enabled: true,
      stackCount: 1,
      veinResource: 'sulfuric_acid',
      veinPorts: 3,
    },
  },
  {
    id: `${LAVA_ACID_BOARD_ID}-vein-grating-01`,
    anchor: { x: 2240, y: 5840 },
    jitterX: 400,
    jitterY: 300,
    data: {
      buildingId: 'ore_vein',
      label: '光栅石晶脉 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'optical_grating_crystal',
      veinPorts: 3,
    },
  },
  {
    id: `${LAVA_ACID_BOARD_ID}-magma-01`,
    anchor: { x: 2880, y: 2120 },
    jitterX: 160,
    jitterY: 120,
    data: {
      buildingId: 'magma_fissure',
      label: '岩浆裂缝 #01',
      enabled: true,
      stackCount: 1,
      geothermalStrength: 1.0,
    },
  },
  {
    id: `${LAVA_ACID_BOARD_ID}-magma-02`,
    anchor: { x: 6420, y: 3120 },
    jitterX: 180,
    jitterY: 140,
    data: {
      buildingId: 'magma_fissure',
      label: '岩浆裂缝 #02',
      enabled: true,
      stackCount: 1,
      geothermalStrength: 1.2,
    },
  },
  {
    id: `${LAVA_ACID_BOARD_ID}-magma-03`,
    anchor: { x: 6180, y: 5380 },
    jitterX: 180,
    jitterY: 140,
    data: {
      buildingId: 'magma_fissure',
      label: '岩浆裂缝 #03',
      enabled: true,
      stackCount: 1,
      geothermalStrength: 1.4,
    },
  },
];

const ICE_GIANT_ORBIT_BLUEPRINTS: TerrainNodeBlueprint[] = [
  {
    id: `${ICE_GIANT_BOARD_ID}-orbit-01`,
    anchor: { x: 680, y: 740 },
    jitterX: 160,
    jitterY: 120,
    data: {
      buildingId: 'ore_vein',
      label: '赤道冰巨轨道 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'fire_ice',
      veinPorts: 1,
    },
  },
  {
    id: `${ICE_GIANT_BOARD_ID}-orbit-02`,
    anchor: { x: 2140, y: 1580 },
    jitterX: 260,
    jitterY: 180,
    data: {
      buildingId: 'ore_vein',
      label: '赤道冰巨轨道 #02',
      enabled: true,
      stackCount: 1,
      veinResource: 'fire_ice',
      veinPorts: 1,
    },
  },
  {
    id: `${ICE_GIANT_BOARD_ID}-orbit-03`,
    anchor: { x: 3920, y: 580 },
    jitterX: 300,
    jitterY: 200,
    data: {
      buildingId: 'ore_vein',
      label: '赤道冰巨轨道 #03',
      enabled: true,
      stackCount: 1,
      veinResource: 'fire_ice',
      veinPorts: 1,
    },
  },
  {
    id: `${ICE_GIANT_BOARD_ID}-orbit-04`,
    anchor: { x: 5460, y: 2340 },
    jitterX: 320,
    jitterY: 220,
    data: {
      buildingId: 'ore_vein',
      label: '赤道冰巨轨道 #04',
      enabled: true,
      stackCount: 1,
      veinResource: 'fire_ice',
      veinPorts: 1,
    },
  },
  {
    id: `${ICE_GIANT_BOARD_ID}-orbit-05`,
    anchor: { x: 7320, y: 1120 },
    jitterX: 340,
    jitterY: 240,
    data: {
      buildingId: 'ore_vein',
      label: '赤道冰巨轨道 #05',
      enabled: true,
      stackCount: 1,
      veinResource: 'fire_ice',
      veinPorts: 1,
    },
  },
  {
    id: `${ICE_GIANT_BOARD_ID}-orbit-06`,
    anchor: { x: 3240, y: 3420 },
    jitterX: 320,
    jitterY: 240,
    data: {
      buildingId: 'ore_vein',
      label: '赤道冰巨轨道 #06',
      enabled: true,
      stackCount: 1,
      veinResource: 'fire_ice',
      veinPorts: 1,
    },
  },
];

const BLUE_GIANT_TERRAIN_BLUEPRINTS: TerrainNodeBlueprint[] = [
  {
    id: `${BLUE_GIANT_BOARD_ID}-vein-iron-01`,
    anchor: { x: 540, y: 480 },
    jitterX: 140,
    jitterY: 110,
    data: {
      buildingId: 'ore_vein',
      label: '蓝星富铁矿 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'iron_ore',
      veinPorts: 3,
    },
  },
  {
    id: `${BLUE_GIANT_BOARD_ID}-vein-copper-01`,
    anchor: { x: 1600, y: 900 },
    jitterX: 160,
    jitterY: 120,
    data: {
      buildingId: 'ore_vein',
      label: '蓝星红铜矿 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'copper_ore',
      veinPorts: 3,
    },
  },
  {
    id: `${BLUE_GIANT_BOARD_ID}-vein-silicon-01`,
    anchor: { x: 3580, y: 520 },
    jitterX: 320,
    jitterY: 220,
    data: {
      buildingId: 'ore_vein',
      label: '蓝星硅石矿 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'silicon_ore',
      veinPorts: 3,
    },
  },
  {
    id: `${BLUE_GIANT_BOARD_ID}-vein-titanium-01`,
    anchor: { x: 1220, y: 3140 },
    jitterX: 340,
    jitterY: 240,
    data: {
      buildingId: 'ore_vein',
      label: '蓝星钛石矿 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'titanium_ore',
      veinPorts: 3,
    },
  },
  {
    id: `${BLUE_GIANT_BOARD_ID}-vein-fractal-01`,
    anchor: { x: 5060, y: 2260 },
    jitterX: 360,
    jitterY: 260,
    data: {
      buildingId: 'ore_vein',
      label: '分形硅石簇 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'fractal_silicon',
      veinPorts: 3,
    },
  },
  {
    id: `${BLUE_GIANT_BOARD_ID}-vein-unipolar-01`,
    anchor: { x: 7340, y: 1140 },
    jitterX: 380,
    jitterY: 280,
    data: {
      buildingId: 'ore_vein',
      label: '单极磁石脉 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'unipolar_magnet',
      veinPorts: 3,
    },
  },
  {
    id: `${BLUE_GIANT_BOARD_ID}-vein-kimberlite-01`,
    anchor: { x: 4540, y: 4820 },
    jitterX: 380,
    jitterY: 280,
    data: {
      buildingId: 'ore_vein',
      label: '蓝星金伯利 #01',
      enabled: true,
      stackCount: 1,
      veinResource: 'kimberlite_ore',
      veinPorts: 3,
    },
  },
  {
    id: `${BLUE_GIANT_BOARD_ID}-vein-fractal-02`,
    anchor: { x: 8460, y: 3580 },
    jitterX: 400,
    jitterY: 300,
    data: {
      buildingId: 'ore_vein',
      label: '分形硅石簇 #02',
      enabled: true,
      stackCount: 1,
      veinResource: 'fractal_silicon',
      veinPorts: 3,
    },
  },
  {
    id: `${BLUE_GIANT_BOARD_ID}-vein-unipolar-02`,
    anchor: { x: 2380, y: 5920 },
    jitterX: 400,
    jitterY: 300,
    data: {
      buildingId: 'ore_vein',
      label: '单极磁石脉 #02',
      enabled: true,
      stackCount: 1,
      veinResource: 'unipolar_magnet',
      veinPorts: 3,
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

function snapToGrid(value: number, step = 20): number {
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
    for (let attempt = 0; attempt < 24; attempt++) {
      const offsetX = (rand() * 2 - 1) * bp.jitterX;
      const offsetY = (rand() * 2 - 1) * bp.jitterY;
      const candidate = {
        x: Math.max(80, snapToGrid(bp.anchor.x + offsetX)),
        y: Math.max(80, snapToGrid(bp.anchor.y + offsetY)),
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
 * Creates a CanvasBoard metadata record for one of the 6 fixed star-cluster planets.
 */
export function createPlanetBoard(
  slot: PlanetSlot,
  createdAt: number = Date.now(),
): CanvasBoard {
  const tpl = getSolarSystemPlanetTemplate(slot);
  return {
    id: tpl.id,
    code: tpl.code,
    name: tpl.name,
    createdAt,
    planetSlot: tpl.slot,
    planetKind: tpl.planetKind,
    solarMultiplier: tpl.solarMultiplier,
    starSystem: tpl.starSystem,
  };
}

function getDefaultSolidVeinReserveForSlot(slot: PlanetSlot): number {
  if (slot === 1) return 1_200_000;
  if (slot === 2 || slot === 3) return 4_000_000;
  return 6_000_000;
}

/**
 * Generates the terrain graph snapshot for one of the 7 fixed star-cluster planets.
 */
export function createPlanetBoardGraph(
  slot: PlanetSlot,
  seed?: number,
): BoardGraphSnapshot {
  const blueprints =
    slot === 1
      ? STARTER_TERRAIN_BLUEPRINTS
      : slot === 2
        ? DESERT_TERRAIN_BLUEPRINTS
        : slot === 3
          ? CRYO_TERRAIN_BLUEPRINTS
          : slot === 4
            ? GAS_GIANT_ORBIT_BLUEPRINTS
            : slot === 5
              ? LAVA_ACID_TERRAIN_BLUEPRINTS
              : slot === 6
                ? BLUE_GIANT_TERRAIN_BLUEPRINTS
                : ICE_GIANT_ORBIT_BLUEPRINTS;

  const isOrbitalGiant = slot === 4 || slot === 7;
  const defaultReserve = getDefaultSolidVeinReserveForSlot(slot);

  const layoutSeed =
    seed ?? (((Date.now() + slot * 7919) ^ 0x5f3759df) >>> 0);
  const positions = resolveOrganicPositions(blueprints, layoutSeed);

  const nodes: Node<FactoryNodeData>[] = blueprints.map((bp) => {
    const isSolidSurfaceVein =
      !isOrbitalGiant &&
      bp.data.buildingId === 'ore_vein' &&
      bp.data.veinResource !== undefined &&
      isMinableSolidVein(bp.data.veinResource);
    return {
      id: bp.id,
      type: 'factoryNode',
      draggable: false,
      position: positions[bp.id] ?? { ...bp.anchor },
      data: {
        ...bp.data,
        ...(isSolidSurfaceVein && bp.data.veinReserve === undefined
          ? { veinReserve: defaultReserve }
          : {}),
      },
    };
  });

  return {
    nodes,
    edges: [],
    viewport: { ...STARTER_DEFAULT_VIEWPORT },
  };
}

const LAVA_MAGMA_BLUEPRINTS = LAVA_ACID_TERRAIN_BLUEPRINTS.filter(
  (bp) => bp.data.buildingId === 'magma_fissure',
);

const ALL_PLANET_SLOTS: readonly PlanetSlot[] = [1, 2, 3, 4, 5, 6, 7];

/**
 * Ensures all fixed star-cluster planets unlocked by `unlockedTechIds` exist in
 * `boards` & `graphs` (and backfills V2/V5/V6 planet metadata & lava magma fissures onto legacy boards).
 */
export function ensureUnlockedPlanetBoards(
  boards: readonly CanvasBoard[],
  graphs: Record<string, BoardGraphSnapshot>,
  unlockedTechIds: readonly TechId[],
  seed?: number,
): {
  boards: CanvasBoard[];
  graphs: Record<string, BoardGraphSnapshot>;
  addedBoardIds: string[];
} {
  const unlockedSlots = getUnlockedPlanetSlots(unlockedTechIds);
  const now = Date.now();
  const nextBoards: CanvasBoard[] = boards.map((b) => {
    const tpl = getSolarSystemPlanetById(b.id);
    if (!tpl) return b;
    if (
      b.planetSlot === tpl.slot &&
      b.planetKind === tpl.planetKind &&
      b.solarMultiplier === tpl.solarMultiplier &&
      b.starSystem === tpl.starSystem
    ) {
      return b;
    }
    return {
      ...b,
      planetSlot: b.planetSlot ?? tpl.slot,
      planetKind: b.planetKind ?? tpl.planetKind,
      solarMultiplier: b.solarMultiplier ?? tpl.solarMultiplier,
      starSystem: b.starSystem ?? tpl.starSystem,
    };
  });
  const nextGraphs: Record<string, BoardGraphSnapshot> = { ...graphs };
  const addedBoardIds: string[] = [];

  for (const slot of ALL_PLANET_SLOTS) {
    if (!unlockedSlots.has(slot)) continue;
    const tpl = getSolarSystemPlanetTemplate(slot);
    const exists = nextBoards.some(
      (b) => b.planetSlot === slot || b.id === tpl.id,
    );
    if (!exists) {
      nextBoards.push(createPlanetBoard(slot, now + slot));
      nextGraphs[tpl.id] = createPlanetBoardGraph(
        slot,
        seed !== undefined ? seed + slot * 131 : undefined,
      );
      addedBoardIds.push(tpl.id);
    } else if (!nextGraphs[tpl.id] && nextBoards.some((b) => b.id === tpl.id)) {
      nextGraphs[tpl.id] = createPlanetBoardGraph(
        slot,
        seed !== undefined ? seed + slot * 131 : undefined,
      );
    }
  }

  // Backfill missing magma_fissure nodes onto existing legacy planet-5 (熔岩硫酸星) saves
  const lavaGraph = nextGraphs[LAVA_ACID_BOARD_ID];
  if (lavaGraph) {
    const existingIds = new Set(lavaGraph.nodes.map((n) => n.id));
    const missingFissures = LAVA_MAGMA_BLUEPRINTS.filter(
      (bp) => !existingIds.has(bp.id),
    );
    if (missingFissures.length > 0) {
      const existingPositions = lavaGraph.nodes.map((n) => n.position);
      const addedNodes: Node<FactoryNodeData>[] = missingFissures.map((bp) => {
        let pos = { x: snapToGrid(bp.anchor.x), y: snapToGrid(bp.anchor.y) };
        if (
          existingPositions.some(
            (p) => Math.abs(p.x - pos.x) < 300 && Math.abs(p.y - pos.y) < 180,
          )
        ) {
          for (let step = 1; step <= 20; step++) {
            const candidate = {
              x: snapToGrid(bp.anchor.x + step * 320),
              y: snapToGrid(bp.anchor.y),
            };
            if (
              !existingPositions.some(
                (p) =>
                  Math.abs(p.x - candidate.x) < 300 &&
                  Math.abs(p.y - candidate.y) < 180,
              )
            ) {
              pos = candidate;
              break;
            }
          }
        }
        existingPositions.push(pos);
        return {
          id: bp.id,
          type: 'factoryNode',
          draggable: false,
          position: pos,
          data: { ...bp.data },
        };
      });
      nextGraphs[LAVA_ACID_BOARD_ID] = {
        ...lavaGraph,
        nodes: [...lavaGraph.nodes, ...addedNodes],
      };
    }
  }

  return { boards: nextBoards, graphs: nextGraphs, addedBoardIds };
}

/**
 * Generates the authoritative starter planet:
 * `[01] 地中海母星`
 * Naturally scattered infinite terrain veins (iron x2, copper x2,
 * stone x1, coal x2, water x1, crude_oil x2), all position-locked (`draggable: false`).
 */
export function createStarterPlanetWorkspace(seed?: number): StarterWorkspaceData {
  const now = Date.now();
  const layoutSeed = seed ?? ((now ^ 0x5f3759df) >>> 0);
  const board = createPlanetBoard(1, now);
  const graph = createPlanetBoardGraph(1, layoutSeed);

  return {
    boards: [board],
    activeBoardId: board.id,
    graphs: {
      [board.id]: graph,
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
      anchor: { x: 540, y: 480 },
      jitterX: 150,
      jitterY: 110,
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
      anchor: { x: 1580, y: 920 },
      jitterX: 170,
      jitterY: 130,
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
      anchor: { x: 3720, y: 480 },
      jitterX: 320,
      jitterY: 220,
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
      anchor: { x: 1340, y: 3260 },
      jitterX: 340,
      jitterY: 240,
      data: {
        buildingId: 'ore_vein',
        label: '黑煤矿簇 #01',
        enabled: true,
        stackCount: 1,
        veinResource: 'coal_ore',
        veinPorts: 3,
      },
    },
    {
      id: `${boardId}-vein-iron-02`,
      anchor: { x: 6860, y: 1540 },
      jitterX: 380,
      jitterY: 280,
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
      anchor: { x: 4820, y: 4380 },
      jitterX: 380,
      jitterY: 280,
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
      anchor: { x: 8140, y: 3680 },
      jitterX: 400,
      jitterY: 300,
      data: {
        buildingId: 'ore_vein',
        label: '原油渗出点 #01',
        enabled: true,
        stackCount: 1,
        veinResource: 'crude_oil',
        veinPorts: 1,
        veinYieldRate: 120,
      },
    },
    // Appended last so the seeded jitter of every earlier blueprint stays unchanged.
    {
      id: `${boardId}${EXPANSION_COAL_02_SUFFIX}`,
      anchor: EXPANSION_COAL_02_ANCHOR,
      jitterX: 240,
      jitterY: 180,
      data: {
        buildingId: 'ore_vein',
        label: '黑煤矿簇 #02',
        enabled: true,
        stackCount: 1,
        veinResource: 'coal_ore',
        veinPorts: 2,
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
 * Free buffer a backfilled vein must keep around itself from every player building / surface belt
 * (and other terrain), so the player has a clean patch to lay miners & belts. On legacy saves we
 * would rather drop the vein farther away than squeeze it into an awkward gap inside a base.
 */
const BACKFILL_VEIN_FREE_ZONE_PX = 400;

/**
 * Finds a roomy CAD-grid spot near `anchor` for a vein backfilled onto an existing save.
 * Uses the canvas's own collision geometry: real building bounds (measured or estimated)
 * and resolved surface-belt polylines (incl. custom waypoints). Every candidate must keep a
 * `BACKFILL_VEIN_FREE_ZONE_PX` buffer from the whole layout; the full terrain corridor clearance
 * is preferred first. If no such spot exists nearby, the vein goes just outside the outer edge
 * of everything on the board (the side closest to `anchor`), never into a cramped gap.
 */
function findBackfillVeinPosition(
  anchor: { x: number; y: number },
  veinData: FactoryNodeData,
  nodes: readonly Node<FactoryNodeData>[],
  edges: readonly Edge<EngineeringEdgeData>[],
): { x: number; y: number } {
  const est = estimateNodeSize(veinData);
  const veinW = Math.max(est.width, TERRAIN_NODE_BOX_WIDTH);
  const veinH = Math.max(est.height, TERRAIN_NODE_BOX_HEIGHT);
  const zone = BACKFILL_VEIN_FREE_ZONE_PX;

  const terrainOrigins: Array<{ x: number; y: number }> = [];
  const obstacleRects: Rect2D[] = [];
  for (const n of nodes) {
    if (isFixedTerrainBuilding(n.data.buildingId)) terrainOrigins.push(n.position);
    obstacleRects.push(getNodeBounds(n));
  }
  const beltPolylines: Array<readonly { x: number; y: number }[]> = [];
  if (edges.length > 0) {
    for (const entry of getEdgeSpatialIndex(nodes, edges).entries) {
      // Underground tunnel legs run below the surface and never collide with terrain
      if (entry.isUnderground) continue;
      beltPolylines.push(entry.geom.points);
    }
  }

  const hasFreeZone = (c: { x: number; y: number }) => {
    const rect: Rect2D = { x: c.x, y: c.y, width: veinW, height: veinH };
    for (const r of obstacleRects) {
      if (rectsOverlap(rect, r, zone)) return false;
    }
    for (const pts of beltPolylines) {
      for (let i = 1; i < pts.length; i++) {
        if (segmentIntersectsRect(pts[i - 1], pts[i], rect, zone)) return false;
      }
    }
    return true;
  };

  const passes: Array<(c: { x: number; y: number }) => boolean> = [
    (c) => hasSufficientCorridorClearance(c, terrainOrigins) && hasFreeZone(c),
    hasFreeZone,
  ];
  const STEP = 200;
  const MAX_RING = 30;
  for (const pass of passes) {
    for (let ring = 0; ring <= MAX_RING; ring++) {
      for (let i = -ring; i <= ring; i++) {
        for (let j = -ring; j <= ring; j++) {
          if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue;
          const candidate = {
            x: Math.max(80, snapToGrid(anchor.x + i * STEP)),
            y: Math.max(80, snapToGrid(anchor.y + j * STEP)),
          };
          if (pass(candidate)) return candidate;
        }
      }
    }
  }

  // Densely built board: place the vein just past the outer edge of the whole layout,
  // on whichever side is closest to the intended anchor.
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const extend = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };
  for (const r of obstacleRects) {
    extend(r.x, r.y);
    extend(r.x + r.width, r.y + r.height);
  }
  for (const pts of beltPolylines) for (const p of pts) extend(p.x, p.y);
  if (!Number.isFinite(minX)) return { x: snapToGrid(anchor.x), y: snapToGrid(anchor.y) };

  const clampX = Math.min(Math.max(anchor.x, minX), maxX);
  const clampY = Math.min(Math.max(anchor.y, minY), maxY);
  const outside = [
    { x: maxX + zone + 20, y: clampY },
    { x: clampX, y: maxY + zone + 20 },
    { x: minX - zone - 20 - veinW, y: clampY },
    { x: clampX, y: minY - zone - 20 - veinH },
  ]
    .map((c) => ({ x: snapToGrid(c.x), y: snapToGrid(c.y) }))
    .filter((c) => c.x >= 80 && c.y >= 80 && hasFreeZone(c));
  outside.sort(
    (a, b) =>
      Math.hypot(a.x - anchor.x, a.y - anchor.y) - Math.hypot(b.x - anchor.x, b.y - anchor.y),
  );
  return outside[0] ?? { x: snapToGrid(maxX + zone + 20), y: Math.max(80, snapToGrid(clampY)) };
}

/**
 * Brings coal veins on existing saves up to the current terrain templates:
 * - coal vein #01 (home / `[+]` expansion / lava planets) widened to 3 ports
 *   (existing belts on out-0/out-1 stay attached);
 * - coal vein #02 added to home & expansion planets next to the player's layout.
 * Idempotent: returns the same graph reference when nothing needs backfilling.
 */
function backfillCoalVeins(graph: BoardGraphSnapshot): BoardGraphSnapshot {
  const existingIds = new Set(graph.nodes.map((n) => n.id));
  let changed = false;

  const nodes = graph.nodes.map((n) => {
    const isCoal01 =
      n.data.buildingId === 'ore_vein' &&
      n.data.veinResource === 'coal_ore' &&
      (n.id === STARTER_COAL_01_ID || n.id.endsWith(EXPANSION_COAL_01_SUFFIX));
    if (!isCoal01 || (n.data.veinPorts ?? 1) >= COAL_VEIN_01_TARGET_PORTS) return n;
    changed = true;
    return { ...n, data: { ...n.data, veinPorts: COAL_VEIN_01_TARGET_PORTS } };
  });

  const additions: Array<{ id: string; anchor: { x: number; y: number }; coal01: Node<FactoryNodeData> }> = [];
  for (const n of nodes) {
    if (n.data.buildingId !== 'ore_vein' || n.data.veinResource !== 'coal_ore') continue;
    if (n.id === STARTER_COAL_01_ID) {
      if (!existingIds.has(STARTER_COAL_02_ID)) {
        additions.push({ id: STARTER_COAL_02_ID, anchor: STARTER_COAL_02_ANCHOR, coal01: n });
      }
    } else if (n.id.endsWith(EXPANSION_COAL_01_SUFFIX)) {
      const prefix = n.id.slice(0, -EXPANSION_COAL_01_SUFFIX.length);
      // Lava planet keeps a single (now 3-port) coal vein; only home-like expansion planets get #02.
      if (prefix === LAVA_ACID_BOARD_ID) continue;
      const id = `${prefix}${EXPANSION_COAL_02_SUFFIX}`;
      if (!existingIds.has(id)) {
        additions.push({ id, anchor: EXPANSION_COAL_02_ANCHOR, coal01: n });
      }
    }
  }

  const finalNodes = [...nodes];
  for (const add of additions) {
    const data: FactoryNodeData = {
      buildingId: 'ore_vein',
      label: '黑煤矿簇 #02',
      enabled: true,
      stackCount: 1,
      veinResource: 'coal_ore',
      veinPorts: 2,
      ...(add.coal01.data.veinReserve !== undefined
        ? { veinReserve: add.coal01.data.veinReserve }
        : {}),
    };
    const pos = findBackfillVeinPosition(add.anchor, data, finalNodes, graph.edges);
    finalNodes.push({
      id: add.id,
      type: 'factoryNode',
      draggable: false,
      position: pos,
      data,
    });
    existingIds.add(add.id);
    changed = true;
  }

  return changed ? { ...graph, nodes: finalNodes } : graph;
}

/**
 * Enforces `draggable: false` on all fixed terrain nodes (`ore_vein`),
 * strips legacy `landing_pod` nodes (and edges touching them),
 * upgrades untouched legacy single-column starter boards to the organic 2D layout,
 * and backfills newer terrain-template veins (coal #02 / widened coal #01) onto old saves.
 */
export function normalizeTerrainBoardGraph(
  graph: BoardGraphSnapshot,
  seed?: number,
): BoardGraphSnapshot {
  return backfillCoalVeins(normalizeTerrainBoardGraphBase(graph, seed));
}

function normalizeTerrainBoardGraphBase(
  graph: BoardGraphSnapshot,
  seed?: number,
): BoardGraphSnapshot {
  const removedPodIds = new Set(
    graph.nodes
      .filter((n) => n.data.buildingId === 'landing_pod')
      .map((n) => n.id),
  );
  const filteredNodes =
    removedPodIds.size > 0
      ? graph.nodes.filter((n) => !removedPodIds.has(n.id))
      : graph.nodes;
  const podFilteredEdges =
    removedPodIds.size > 0
      ? graph.edges.filter(
          (e) => !removedPodIds.has(e.source) && !removedPodIds.has(e.target),
        )
      : graph.edges;

  // Preserve all valid 3-in/3-out storage_mk1 handles (in-0..in-2, out-0..out-2),
  // and only remap or drop out-of-range ghost handles from hypothetical older schemas.
  const storageNodeIds = new Set(
    filteredNodes
      .filter((n) => n.data.buildingId === 'storage_mk1')
      .map((n) => n.id),
  );
  const validStorageMk1InHandles = ['in-0', 'in-1', 'in-2'] as const;
  const validStorageMk1OutHandles = ['out-0', 'out-1', 'out-2'] as const;
  const validStorageMk1InSet = new Set<string>(validStorageMk1InHandles);
  const validStorageMk1OutSet = new Set<string>(validStorageMk1OutHandles);
  let storageEdgesMigrated = false;
  let normalizedEdges = podFilteredEdges;

  if (storageNodeIds.size > 0 && podFilteredEdges.length > 0) {
    const occupiedInByNode = new Map<string, Set<string>>();
    const occupiedOutByNode = new Map<string, Set<string>>();
    for (const e of podFilteredEdges) {
      if (storageNodeIds.has(e.target)) {
        const h = e.targetHandle ?? 'in-0';
        if (validStorageMk1InSet.has(h)) {
          let set = occupiedInByNode.get(e.target);
          if (!set) {
            set = new Set();
            occupiedInByNode.set(e.target, set);
          }
          set.add(h);
        }
      }
      if (storageNodeIds.has(e.source)) {
        const h = e.sourceHandle ?? 'out-0';
        if (validStorageMk1OutSet.has(h)) {
          let set = occupiedOutByNode.get(e.source);
          if (!set) {
            set = new Set();
            occupiedOutByNode.set(e.source, set);
          }
          set.add(h);
        }
      }
    }

    const nextEdges: Edge<EngineeringEdgeData>[] = [];
    for (const e of podFilteredEdges) {
      let nextEdge = e;

      if (
        storageNodeIds.has(e.target) &&
        e.targetHandle &&
        !validStorageMk1InSet.has(e.targetHandle)
      ) {
        storageEdgesMigrated = true;
        let occupied = occupiedInByNode.get(e.target);
        if (!occupied) {
          occupied = new Set();
          occupiedInByNode.set(e.target, occupied);
        }
        const freeHandle = validStorageMk1InHandles.find((h) => !occupied!.has(h));
        if (freeHandle) {
          occupied.add(freeHandle);
          nextEdge = { ...nextEdge, targetHandle: freeHandle };
        } else {
          continue;
        }
      }

      if (
        storageNodeIds.has(e.source) &&
        e.sourceHandle &&
        !validStorageMk1OutSet.has(e.sourceHandle)
      ) {
        storageEdgesMigrated = true;
        let occupied = occupiedOutByNode.get(e.source);
        if (!occupied) {
          occupied = new Set();
          occupiedOutByNode.set(e.source, occupied);
        }
        const freeHandle = validStorageMk1OutHandles.find((h) => !occupied!.has(h));
        if (freeHandle) {
          occupied.add(freeHandle);
          nextEdge = { ...nextEdge, sourceHandle: freeHandle };
        } else {
          continue;
        }
      }

      nextEdges.push(nextEdge);
    }

    if (storageEdgesMigrated) {
      normalizedEdges = nextEdges;
    }
  }

  const workingGraph: BoardGraphSnapshot =
    removedPodIds.size > 0 || storageEdgesMigrated
      ? { ...graph, nodes: filteredNodes, edges: normalizedEdges }
      : graph;

  const shouldMigrateLayout = isLegacySingleColumnStarterGraph(workingGraph);
  const migratedPositions = shouldMigrateLayout
    ? resolveOrganicPositions(
        STARTER_TERRAIN_BLUEPRINTS,
        seed ?? 0x20260410,
      )
    : null;

  let changed = shouldMigrateLayout || removedPodIds.size > 0 || storageEdgesMigrated;
  let fallbackIdx = 0;
  const fallbackAnchors = STARTER_TERRAIN_BLUEPRINTS.filter(
    (bp) => bp.data.buildingId === 'ore_vein',
  );

  const nextNodes = workingGraph.nodes.map((node) => {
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

    // Keep all fixed terrain nodes (ore_vein) snapped to the 20px CAD grid so their
    // output ports sit on exact 20n+10 belt lanes and align straight with extractors.
    if (isFixed) {
      const snappedX = snapToGrid(nextPos.x, 20);
      const snappedY = snapToGrid(nextPos.y, 20);
      if (snappedX !== nextPos.x || snappedY !== nextPos.y) {
        nextPos = { x: snappedX, y: snappedY };
      }
    }

    const needsDraggableLock = isFixed && node.draggable !== false;
    const posChanged =
      nextPos.x !== node.position.x || nextPos.y !== node.position.y;
    const needsYieldRebalance =
      node.data.buildingId === 'ore_vein' &&
      node.data.veinResource === 'crude_oil' &&
      typeof node.data.veinYieldRate === 'number' &&
      (node.data.veinYieldRate < 100 || node.data.veinYieldRate > 160);

    if (!needsDraggableLock && !posChanged && !needsYieldRebalance) {
      return node;
    }

    const oldYield = node.data.veinYieldRate ?? 36;
    const nextYield =
      oldYield > 160
        ? oldYield >= 170
          ? 150
          : 120
        : oldYield >= 85 || (oldYield <= 45 && oldYield >= 40)
          ? 150
          : 120;

    changed = true;
    return {
      ...node,
      position: nextPos,
      ...(isFixed ? { draggable: false } : {}),
      ...(needsYieldRebalance
        ? {
            data: {
              ...node.data,
              veinYieldRate: nextYield,
            },
          }
        : {}),
    };
  });

  // Backfill billing metadata & coupling flags on legacy edges so old saves
  // never owe retroactive materials and still get full fair refunds on demolish.
  const nodeById = new Map(nextNodes.map((n) => [n.id, n]));
  let edgesBackfilled = false;
  const finalEdges = workingGraph.edges.map((edge) => {
    const srcNode = nodeById.get(edge.source);
    const tgtNode = nodeById.get(edge.target);
    const isVein = isVeinCouplingBuildingPair(
      srcNode?.data.buildingId,
      tgtNode?.data.buildingId,
    );
    const isUnderground =
      edge.data?.isUnderground === true ||
      (edge.sourceHandle === 'ug-out' && edge.targetHandle === 'ug-in');

    const hasBilling =
      edge.data?.billedSegments !== undefined && edge.data?.paidCost !== undefined;
    const hasCouplingFlag = Boolean(edge.data?.isVeinCoupling) === isVein;
    const hasUndergroundFlag = Boolean(edge.data?.isUnderground) === isUnderground;

    if (hasBilling && hasCouplingFlag && hasUndergroundFlag) {
      return edge;
    }

    edgesBackfilled = true;
    const beltTier = edge.data?.beltTier ?? 1;
    if (isVein) {
      return {
        ...edge,
        data: {
          ...edge.data,
          beltTier,
          isVeinCoupling: true,
          isUnderground: false,
          billedSegments: 0,
          paidCost: {},
        },
      };
    }

    const approxDist =
      srcNode && tgtNode
        ? Math.abs(tgtNode.position.x - srcNode.position.x) +
          Math.abs(tgtNode.position.y - srcNode.position.y)
        : 160;
    const billedSegments =
      edge.data?.billedSegments ?? computeBeltSegmentsFromLength(approxDist);
    const paidCost =
      edge.data?.paidCost ?? computeBeltBuildCost(beltTier, billedSegments);

    return {
      ...edge,
      data: {
        ...edge.data,
        beltTier,
        isVeinCoupling: false,
        ...(isUnderground ? { isUnderground: true } : {}),
        billedSegments,
        paidCost,
      },
    };
  });

  if (!changed && !edgesBackfilled) {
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
    ...workingGraph,
    nodes: nextNodes,
    edges: finalEdges,
    viewport: nextViewport,
  };
}
