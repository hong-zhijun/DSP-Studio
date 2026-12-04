import type { BuildingId } from './buildings';
import type { ItemId } from './items';

export type RecipeId =
  | 'smelt_iron_ingot'
  | 'smelt_magnet'
  | 'smelt_copper_ingot'
  | 'smelt_stone_brick'
  | 'smelt_glass'
  | 'smelt_graphite'
  | 'craft_gear'
  | 'craft_magnetic_coil'
  | 'craft_circuit_board'
  | 'craft_electric_motor'
  | 'craft_electromagnetic_turbine'
  | 'craft_super_magnetic_ring'
  | 'craft_prism'
  | 'craft_photon_combiner'
  | 'craft_solar_sail'
  | 'refine_plasma'
  | 'refine_xray'
  | 'chem_sulfuric_acid'
  | 'chem_graphene'
  | 'matrix_blue'
  | 'matrix_red';

export interface RecipeSlot {
  itemId: ItemId;
  amount: number;
}

export type RecipeFacility =
  | 'arc_smelter'
  | 'assembler'
  | 'oil_refinery'
  | 'chemical_plant'
  | 'matrix_lab';

export interface RecipeDef {
  id: RecipeId;
  name: string;
  facility: RecipeFacility;
  durationSec: number;
  inputs: RecipeSlot[];
  outputs: RecipeSlot[];
  /** Whether this recipe can be hand-crafted in the Warehouse Replicator (DSP rules) */
  handCraftable?: boolean;
}

export const RECIPES_LIST: RecipeDef[] = [
  // 1. Arc Smelter (6) — vanilla DSP durations, all hand-craftable
  {
    id: 'smelt_iron_ingot',
    name: '铁块冶炼',
    facility: 'arc_smelter',
    durationSec: 1.0,
    inputs: [{ itemId: 'iron_ore', amount: 1 }],
    outputs: [{ itemId: 'iron_ingot', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'smelt_magnet',
    name: '磁铁烧结',
    facility: 'arc_smelter',
    durationSec: 1.5,
    inputs: [{ itemId: 'iron_ore', amount: 1 }],
    outputs: [{ itemId: 'magnet', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'smelt_copper_ingot',
    name: '铜块冶炼',
    facility: 'arc_smelter',
    durationSec: 1.0,
    inputs: [{ itemId: 'copper_ore', amount: 1 }],
    outputs: [{ itemId: 'copper_ingot', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'smelt_stone_brick',
    name: '石材烧制',
    facility: 'arc_smelter',
    durationSec: 1.0,
    inputs: [{ itemId: 'stone_ore', amount: 1 }],
    outputs: [{ itemId: 'stone_brick', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'smelt_glass',
    name: '玻璃熔炼',
    facility: 'arc_smelter',
    durationSec: 2.0,
    inputs: [{ itemId: 'stone_ore', amount: 2 }],
    outputs: [{ itemId: 'glass', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'smelt_graphite',
    name: '高能石墨',
    facility: 'arc_smelter',
    durationSec: 2.0,
    inputs: [{ itemId: 'coal_ore', amount: 2 }],
    outputs: [{ itemId: 'energetic_graphite', amount: 1 }],
    handCraftable: true,
  },

  // 2. Assembler Mk.I / Mk.II (9) — vanilla DSP durations, all hand-craftable
  {
    id: 'craft_gear',
    name: '齿轮加工',
    facility: 'assembler',
    durationSec: 1.0,
    inputs: [{ itemId: 'iron_ingot', amount: 1 }],
    outputs: [{ itemId: 'gear', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'craft_magnetic_coil',
    name: '磁线圈绕制',
    facility: 'assembler',
    durationSec: 1.0,
    inputs: [
      { itemId: 'magnet', amount: 2 },
      { itemId: 'copper_ingot', amount: 1 },
    ],
    outputs: [{ itemId: 'magnetic_coil', amount: 2 }],
    handCraftable: true,
  },
  {
    id: 'craft_circuit_board',
    name: '电路板装配',
    facility: 'assembler',
    durationSec: 1.0,
    inputs: [
      { itemId: 'iron_ingot', amount: 2 },
      { itemId: 'copper_ingot', amount: 1 },
    ],
    outputs: [{ itemId: 'circuit_board', amount: 2 }],
    handCraftable: true,
  },
  {
    id: 'craft_electric_motor',
    name: '电动机装配',
    facility: 'assembler',
    durationSec: 2.0,
    inputs: [
      { itemId: 'iron_ingot', amount: 2 },
      { itemId: 'gear', amount: 1 },
      { itemId: 'magnetic_coil', amount: 1 },
    ],
    outputs: [{ itemId: 'electric_motor', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'craft_electromagnetic_turbine',
    name: '电磁涡轮组装',
    facility: 'assembler',
    durationSec: 2.0,
    inputs: [
      { itemId: 'electric_motor', amount: 2 },
      { itemId: 'magnetic_coil', amount: 2 },
    ],
    outputs: [{ itemId: 'electromagnetic_turbine', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'craft_super_magnetic_ring',
    name: '超级磁场环',
    facility: 'assembler',
    durationSec: 3.0,
    inputs: [
      { itemId: 'electromagnetic_turbine', amount: 2 },
      { itemId: 'magnet', amount: 3 },
      { itemId: 'energetic_graphite', amount: 1 },
    ],
    outputs: [{ itemId: 'super_magnetic_ring', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'craft_prism',
    name: '棱镜研磨',
    facility: 'assembler',
    durationSec: 2.0,
    inputs: [{ itemId: 'glass', amount: 3 }],
    outputs: [{ itemId: 'prism', amount: 2 }],
    handCraftable: true,
  },
  {
    id: 'craft_photon_combiner',
    name: '光子合并器',
    facility: 'assembler',
    durationSec: 3.0,
    inputs: [
      { itemId: 'prism', amount: 2 },
      { itemId: 'circuit_board', amount: 1 },
    ],
    outputs: [{ itemId: 'photon_combiner', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'craft_solar_sail',
    name: '太阳帆组装',
    facility: 'assembler',
    durationSec: 4.0,
    inputs: [
      { itemId: 'graphene', amount: 1 },
      { itemId: 'photon_combiner', amount: 1 },
    ],
    outputs: [{ itemId: 'solar_sail', amount: 2 }],
    handCraftable: true,
  },

  // 3. Oil Refinery (2)
  {
    id: 'refine_plasma',
    name: '等离子精炼',
    facility: 'oil_refinery',
    durationSec: 4.0,
    inputs: [{ itemId: 'crude_oil', amount: 2 }],
    outputs: [
      { itemId: 'refined_oil', amount: 2 },
      { itemId: 'hydrogen', amount: 1 },
    ],
  },
  {
    id: 'refine_xray',
    name: 'X射线裂解',
    facility: 'oil_refinery',
    durationSec: 4.0,
    inputs: [
      { itemId: 'refined_oil', amount: 1 },
      { itemId: 'hydrogen', amount: 2 },
    ],
    outputs: [
      { itemId: 'hydrogen', amount: 3 },
      { itemId: 'energetic_graphite', amount: 1 },
    ],
  },

  // 4. Chemical Plant (2)
  {
    id: 'chem_sulfuric_acid',
    name: '硫酸合成',
    facility: 'chemical_plant',
    durationSec: 6.0,
    inputs: [
      { itemId: 'refined_oil', amount: 6 },
      { itemId: 'stone_ore', amount: 8 },
      { itemId: 'water', amount: 4 },
    ],
    outputs: [{ itemId: 'sulfuric_acid', amount: 4 }],
  },
  {
    id: 'chem_graphene',
    name: '石墨烯合成',
    facility: 'chemical_plant',
    durationSec: 3.0,
    inputs: [
      { itemId: 'sulfuric_acid', amount: 1 },
      { itemId: 'energetic_graphite', amount: 3 },
    ],
    outputs: [{ itemId: 'graphene', amount: 2 }],
  },

  // 5. Matrix Lab (2)
  {
    id: 'matrix_blue',
    name: '电磁矩阵 (蓝糖)',
    facility: 'matrix_lab',
    durationSec: 3.0,
    inputs: [
      { itemId: 'magnetic_coil', amount: 1 },
      { itemId: 'circuit_board', amount: 1 },
    ],
    outputs: [{ itemId: 'em_matrix', amount: 1 }],
  },
  {
    id: 'matrix_red',
    name: '能量矩阵 (红糖)',
    facility: 'matrix_lab',
    durationSec: 6.0,
    inputs: [
      { itemId: 'energetic_graphite', amount: 2 },
      { itemId: 'hydrogen', amount: 2 },
    ],
    outputs: [{ itemId: 'energy_matrix', amount: 1 }],
  },
];

export const RECIPES_BY_ID: Record<RecipeId, RecipeDef> = Object.fromEntries(
  RECIPES_LIST.map((r) => [r.id, r]),
) as Record<RecipeId, RecipeDef>;

export function getFacilityForBuilding(buildingId: BuildingId): RecipeFacility | null {
  switch (buildingId) {
    case 'arc_smelter':
      return 'arc_smelter';
    case 'assembler_mk1':
    case 'assembler_mk2':
      return 'assembler';
    case 'oil_refinery':
      return 'oil_refinery';
    case 'chemical_plant':
      return 'chemical_plant';
    case 'matrix_lab':
      return 'matrix_lab';
    default:
      return null;
  }
}

export function getRecipesForBuilding(buildingId: BuildingId): RecipeDef[] {
  const facility = getFacilityForBuilding(buildingId);
  if (!facility) return [];
  return RECIPES_LIST.filter((r) => r.facility === facility);
}

export function getDefaultRecipeForBuilding(buildingId: BuildingId): RecipeId | undefined {
  const list = getRecipesForBuilding(buildingId);
  return list[0]?.id;
}

export function getHandCraftDurationSec(recipe: RecipeDef): number {
  return Math.max(0.5, Number(recipe.durationSec.toFixed(1)));
}

export function getHandCraftRecipeForItem(itemId: ItemId): RecipeDef | undefined {
  return RECIPES_LIST.find(
    (r) =>
      r.handCraftable === true &&
      r.outputs.some((slot) => slot.itemId === itemId),
  );
}
