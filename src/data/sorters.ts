import type { BuildingId, MaterialCost } from './buildings';
import type { ItemId } from './items';
import { isVeinCouplingBuildingPair } from './ports';
import type { BlueprintModuleSpec, LabMode, SemanticTone } from '@/types';

export type SorterTier = 1 | 2 | 3 | 4;

export interface SorterSpec {
  tier: SorterTier;
  code: string;
  shortLabel: string;
  name: string;
  /** Base 1-tile transfer rate (/min) before multi-input distance decay or Mk.IV stack scaling */
  ratePerMin: number;
  ratePerSec: number;
  /** Whether far belts (in-1, in-2+) suffer ÷2 / ÷3 travel-distance decay */
  hasDistanceDecay: boolean;
  /** Whether transfer rate scales with unlocked belt/pile cargo stack layers (Mk.IV Pile Sorter) */
  scalesWithStack: boolean;
  tone: SemanticTone;
  requiredTechId:
    | 'basic_industry'
    | 'vertical_logistics_1'
    | 'hyper_logistics_2'
    | 'proliferator_tech_2';
  /** Direct construction cost per mounted sorter endpoint */
  unitBuildCost: MaterialCost;
}

export const SORTER_SPECS: Record<SorterTier, SorterSpec> = {
  1: {
    tier: 1,
    code: '爪I',
    shortLabel: '黄爪 Mk.I',
    name: '分拣器 Mk.I (黄爪)',
    ratePerMin: 45,
    ratePerSec: 0.75,
    hasDistanceDecay: true,
    scalesWithStack: false,
    tone: 'orange',
    requiredTechId: 'basic_industry',
    unitBuildCost: { iron_ingot: 1, circuit_board: 1 },
  },
  2: {
    tier: 2,
    code: '爪II',
    shortLabel: '绿爪 Mk.II',
    name: '高速分拣器 Mk.II (绿爪)',
    ratePerMin: 90,
    ratePerSec: 1.5,
    hasDistanceDecay: true,
    scalesWithStack: false,
    tone: 'teal',
    requiredTechId: 'vertical_logistics_1',
    unitBuildCost: { iron_ingot: 1, circuit_board: 1, electric_motor: 1 },
  },
  3: {
    tier: 3,
    code: '爪III',
    shortLabel: '蓝爪 Mk.III',
    name: '极速分拣器 Mk.III (蓝爪)',
    ratePerMin: 180,
    ratePerSec: 3,
    hasDistanceDecay: false,
    scalesWithStack: false,
    tone: 'blue',
    requiredTechId: 'hyper_logistics_2',
    unitBuildCost: {
      iron_ingot: 1,
      circuit_board: 1,
      electric_motor: 1,
      electromagnetic_turbine: 1,
    },
  },
  4: {
    tier: 4,
    code: '爪IV',
    shortLabel: '集装爪 Mk.IV',
    name: '集装分拣器 Mk.IV',
    ratePerMin: 900,
    ratePerSec: 15,
    hasDistanceDecay: false,
    scalesWithStack: true,
    tone: 'purple',
    requiredTechId: 'proliferator_tech_2',
    unitBuildCost: {
      iron_ingot: 1,
      circuit_board: 1,
      electric_motor: 1,
      electromagnetic_turbine: 1,
      super_magnetic_ring: 1,
      processor: 1,
    },
  },
};

export const SORTER_TIER_LIST: SorterSpec[] = [
  SORTER_SPECS[1],
  SORTER_SPECS[2],
  SORTER_SPECS[3],
  SORTER_SPECS[4],
];

const SORTER_BOTH_PORTS_BUILDINGS = new Set<BuildingId>([
  'arc_smelter',
  'plane_smelter',
  'assembler_mk1',
  'assembler_mk2',
  'assembler_mk3',
  'oil_refinery',
  'chemical_plant',
  'chemical_plant_mk2',
  'particle_collider',
  'matrix_lab',
  'matrix_lab_mk2',
  'storage_mini',
  'storage_mk1',
  'storage_mk2',
]);

const SORTER_INPUT_ONLY_BUILDINGS = new Set<BuildingId>([
  'landing_pod',
  'thermal_power_plant',
  'mini_fusion_plant',
  'artificial_star',
  'em_rail_ejector',
  'vertical_launching_silo',
]);

const MULTI_INPUT_DECAY_BUILDINGS = new Set<BuildingId>([
  'arc_smelter',
  'plane_smelter',
  'assembler_mk1',
  'assembler_mk2',
  'assembler_mk3',
  'oil_refinery',
  'chemical_plant',
  'chemical_plant_mk2',
  'particle_collider',
  'matrix_lab',
  'matrix_lab_mk2',
]);

/**
 * Returns true if the given building port requires a Sorter (claw) in vanilla DSP,
 * or false if it connects via a direct belt slot (miners, splitters, tanks, PLS/ILS, etc.).
 */
export function doesBuildingPortRequireSorter(
  buildingId: BuildingId | undefined,
  direction: 'in' | 'out',
): boolean {
  if (!buildingId) return false;
  if (SORTER_BOTH_PORTS_BUILDINGS.has(buildingId)) return true;
  if (direction === 'in' && SORTER_INPUT_ONLY_BUILDINGS.has(buildingId)) return true;
  return false;
}

/**
 * Resolves a node endpoint (including blueprint_module mapped ports) to the underlying
 * concrete buildingId, handleId, and labMode for sorter requirement & decay calculation.
 */
export function resolveEndpointSorterTarget(
  buildingId: BuildingId | undefined,
  handleId: string | null | undefined,
  direction: 'in' | 'out',
  blueprint?: BlueprintModuleSpec,
  labMode?: LabMode,
): {
  buildingId: BuildingId | undefined;
  handleId: string;
  labMode?: LabMode;
  requiresSorter: boolean;
} {
  const defaultHandle = handleId ?? (direction === 'out' ? 'out-0' : 'in-0');
  if (buildingId === 'blueprint_module' && blueprint) {
    const mappings = direction === 'out' ? blueprint.outputPorts : blueprint.inputPorts;
    const mapping =
      mappings.find((m) => m.handleId === defaultHandle) ?? mappings[0];
    if (mapping) {
      const internalNode = blueprint.internalNodes.find(
        (n) => n.id === mapping.internalNodeId,
      );
      if (internalNode) {
        const innerBuilding = internalNode.data.buildingId;
        return {
          buildingId: innerBuilding,
          handleId: mapping.internalHandleId,
          labMode: internalNode.data.labMode,
          requiresSorter: doesBuildingPortRequireSorter(innerBuilding, direction),
        };
      }
    }
    return {
      buildingId: undefined,
      handleId: defaultHandle,
      requiresSorter: false,
    };
  }

  return {
    buildingId,
    handleId: defaultHandle,
    labMode,
    requiresSorter: doesBuildingPortRequireSorter(buildingId, direction),
  };
}

export interface EdgeSorterEndpointSummary {
  srcNeedsSorter: boolean;
  tgtNeedsSorter: boolean;
  count: number;
}

/**
 * Counts how many Sorters (`0`, `1`, or `2`) an edge mounts across its source & target endpoints.
 */
export function countEdgeSorters(params: {
  sourceBuildingId?: BuildingId;
  targetBuildingId?: BuildingId;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  isVeinCoupling?: boolean;
  isUnderground?: boolean;
  sourceBlueprint?: BlueprintModuleSpec;
  targetBlueprint?: BlueprintModuleSpec;
}): EdgeSorterEndpointSummary {
  if (
    params.isVeinCoupling ||
    params.isUnderground ||
    isVeinCouplingBuildingPair(params.sourceBuildingId, params.targetBuildingId)
  ) {
    return { srcNeedsSorter: false, tgtNeedsSorter: false, count: 0 };
  }

  const src = resolveEndpointSorterTarget(
    params.sourceBuildingId,
    params.sourceHandle,
    'out',
    params.sourceBlueprint,
  );
  const tgt = resolveEndpointSorterTarget(
    params.targetBuildingId,
    params.targetHandle,
    'in',
    params.targetBlueprint,
  );

  return {
    srcNeedsSorter: src.requiresSorter,
    tgtNeedsSorter: tgt.requiresSorter,
    count: (src.requiresSorter ? 1 : 0) + (tgt.requiresSorter ? 1 : 0),
  };
}

export function parsePortIndex(handleId: string | null | undefined): number {
  if (!handleId) return 0;
  const match = /-(\d+)$/.exec(handleId);
  if (!match) return 0;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

/**
 * Computes the effective Sorter transfer rate (/min) for a specific building port,
 * modeling DSP's multi-input belt distance decay (÷1, ÷2, ÷3 on Mk.I & Mk.II)
 * and Pile Sorter Mk.IV cargo stack scaling (900 × stackLayers, up to 3600/m).
 * Returns `Infinity` if the port is a direct-belt connection requiring no Sorter.
 */
export function getEffectivePortSorterRatePerMin(
  tier: SorterTier,
  buildingId: BuildingId | undefined,
  direction: 'in' | 'out',
  handleId?: string | null,
  labMode?: LabMode,
  stackLayers: 1 | 2 | 4 = 1,
): number {
  if (!doesBuildingPortRequireSorter(buildingId, direction)) {
    return Number.POSITIVE_INFINITY;
  }

  const spec = SORTER_SPECS[tier] ?? SORTER_SPECS[1];
  let rate = spec.ratePerMin;

  if (spec.scalesWithStack) {
    rate *= Math.max(1, stackLayers);
  }

  if (
    direction === 'in' &&
    spec.hasDistanceDecay &&
    buildingId &&
    MULTI_INPUT_DECAY_BUILDINGS.has(buildingId) &&
    !(
      (buildingId === 'matrix_lab' || buildingId === 'matrix_lab_mk2') &&
      labMode === 'research'
    )
  ) {
    const portIdx = parsePortIndex(handleId);
    const distanceTiles = Math.min(3, portIdx + 1); // in-0 -> 1, in-1 -> 2, in-2+ -> 3
    rate = rate / distanceTiles;
  }

  return rate;
}

export function getSorterItemId(tier: SorterTier): ItemId {
  switch (tier) {
    case 2:
      return 'sorter_mk2';
    case 3:
      return 'sorter_mk3';
    case 4:
      return 'sorter_mk4';
    default:
      return 'sorter_mk1';
  }
}

export function computeSorterRawMaterialCost(
  tier: SorterTier,
  sorterCount: number,
): MaterialCost {
  const count = Math.max(0, Math.floor(sorterCount || 0));
  if (count <= 0) return {};
  const unit = SORTER_SPECS[tier]?.unitBuildCost ?? SORTER_SPECS[1].unitBuildCost;
  const out: MaterialCost = {};
  for (const [k, v] of Object.entries(unit)) {
    if (typeof v === 'number' && v > 0) {
      out[k as ItemId] = v * count;
    }
  }
  return out;
}

/**
 * Placement cost (in finished sorter items) for mounting `sorterCount` sorter endpoints.
 */
export function computeSorterBuildCost(
  tier: SorterTier,
  sorterCount: number,
): MaterialCost {
  const count = Math.max(0, Math.floor(sorterCount || 0));
  if (count <= 0) return {};
  return { [getSorterItemId(tier)]: count };
}

export function computeSorterTransitionDelta(
  fromTier: SorterTier,
  toTier: SorterTier,
  sorterCount: number,
): { spend: MaterialCost; refund: MaterialCost } {
  const spend: MaterialCost = {};
  const refund: MaterialCost = {};
  const count = Math.max(0, Math.floor(sorterCount || 0));
  if (count <= 0 || fromTier === toTier) {
    return { spend, refund };
  }

  const fromCost = computeSorterBuildCost(fromTier, count);
  const toCost = computeSorterBuildCost(toTier, count);
  const keys = new Set<ItemId>([
    ...(Object.keys(fromCost) as ItemId[]),
    ...(Object.keys(toCost) as ItemId[]),
  ]);

  for (const key of keys) {
    const diff = (toCost[key] ?? 0) - (fromCost[key] ?? 0);
    if (diff > 0) spend[key] = diff;
    else if (diff < 0) refund[key] = Math.abs(diff);
  }

  return { spend, refund };
}
