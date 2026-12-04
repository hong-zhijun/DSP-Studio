import type { BeltTier } from './belts';
import type { BuildingId } from './buildings';
import { BUILDINGS_BY_ID } from './buildings';
import { BACKPACK_SLOT_LIMIT } from './items';
import type { RecipeId } from './recipes';

export type TechId =
  | 'basic_industry'
  | 'thermal_power'
  | 'fluid_optics'
  | 'plasma_refining'
  | 'energy_matrix_tech'
  | 'vertical_logistics_1'
  | 'solar_photon'
  | 'chemical_tech'
  | 'graphene_mk2'
  | 'dyson_swarm_tech'
  | 'ray_receiver_tech'
  | 'hyper_logistics_2'
  | 'steel_thruster'
  | 'semiconductor_processor'
  | 'planetary_exploration_1'
  | 'structure_matrix_tech'
  | 'planetary_logistics'
  | 'titanium_alloy_fluid'
  | 'interstellar_logistics'
  | 'deuterium_fusion'
  | 'information_matrix_tech'
  | 'gas_giant_harvest'
  | 'plane_hyper_industry'
  | 'dyson_shell_rocket';

export type TechTier = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface TechCost {
  em_matrix: number;
  energy_matrix: number;
  structure_matrix?: number;
  information_matrix?: number;
}

export interface TechDef {
  id: TechId;
  order: number;
  tier: TechTier;
  name: string;
  code: string;
  description: string;
  prerequisites: TechId[];
  cost: TechCost;
  unlockBuildings: BuildingId[];
  unlockRecipes: RecipeId[];
  unlockBeltTier?: BeltTier;
  unlockPlanetSlot?: 2 | 3 | 4;
  backpackSlotCap?: number;
  processorStackCap?: number;
  verticalStackCap?: number;
  miningBonusMultiplier?: number;
}

export const TECH_TREE_LIST: TechDef[] = [
  {
    id: 'basic_industry',
    order: 1,
    tier: 1,
    name: '基础工业与电磁学',
    code: 'T01',
    description: '初始科技：开放基础采矿、冶炼、组装、分流缓冲、地下隧道、风电、研究站、黄带 Mk.I (360/m) 与蓝糖合成。',
    prerequisites: [],
    cost: { em_matrix: 0, energy_matrix: 0 },
    unlockBuildings: [
      'miner_mk1',
      'arc_smelter',
      'assembler_mk1',
      'wind_turbine',
      'splitter',
      'underground_tunnel',
      'storage_mk1',
      'matrix_lab',
    ],
    unlockRecipes: [
      'smelt_iron_ingot',
      'smelt_magnet',
      'smelt_copper_ingot',
      'smelt_stone_brick',
      'smelt_graphite',
      'craft_gear',
      'craft_magnetic_coil',
      'craft_circuit_board',
      'matrix_blue',
    ],
    unlockBeltTier: 1,
    processorStackCap: 1,
    verticalStackCap: 2,
  },
  {
    id: 'thermal_power',
    order: 2,
    tier: 1,
    name: '火力发电',
    code: 'T02',
    description: '解锁火力发电厂，燃烧煤矿、高能石墨、精炼油或氢稳定供应大功率电力。',
    prerequisites: ['basic_industry'],
    cost: { em_matrix: 80, energy_matrix: 0 },
    unlockBuildings: ['thermal_power_plant'],
    unlockRecipes: [],
  },
  {
    id: 'fluid_optics',
    order: 3,
    tier: 1,
    name: '流体与光学',
    code: 'T03',
    description: '解锁抽水站及玻璃、棱镜光学组件配方。',
    prerequisites: ['basic_industry'],
    cost: { em_matrix: 160, energy_matrix: 0 },
    unlockBuildings: ['water_pump'],
    unlockRecipes: ['smelt_glass', 'craft_prism'],
  },
  {
    id: 'plasma_refining',
    order: 4,
    tier: 2,
    name: '等离子精炼',
    code: 'T04',
    description: '解锁原油萃取站、原油精炼厂及等离子精炼（精炼油 + 氢双产物）。',
    prerequisites: ['fluid_optics'],
    cost: { em_matrix: 240, energy_matrix: 0 },
    unlockBuildings: ['oil_extractor', 'oil_refinery'],
    unlockRecipes: ['refine_plasma'],
  },
  {
    id: 'energy_matrix_tech',
    order: 5,
    tier: 2,
    name: '能量矩阵',
    code: 'T05',
    description: '解锁能量矩阵（红糖）配方，迈入中阶化工与光能科技时代。',
    prerequisites: ['plasma_refining'],
    cost: { em_matrix: 360, energy_matrix: 0 },
    unlockBuildings: [],
    unlockRecipes: ['matrix_red'],
  },
  {
    id: 'vertical_logistics_1',
    order: 6,
    tier: 3,
    name: '高速物流与垂直建造 I',
    code: 'T06',
    description: '解锁绿带 Mk.II (720/m) 及升级核心「电动机」「电磁涡轮」；堆叠升至 4 层，加工阵列升至 ×3。',
    prerequisites: ['energy_matrix_tech'],
    cost: { em_matrix: 400, energy_matrix: 200 },
    unlockBuildings: [],
    unlockRecipes: ['craft_electric_motor', 'craft_electromagnetic_turbine'],
    unlockBeltTier: 2,
    processorStackCap: 3,
    verticalStackCap: 4,
  },
  {
    id: 'solar_photon',
    order: 7,
    tier: 3,
    name: '太阳能与光子合并',
    code: 'T07',
    description: '解锁太阳能板与光子合并器配方，为戴森云太阳帆做好光学准备。',
    prerequisites: ['fluid_optics', 'energy_matrix_tech'],
    cost: { em_matrix: 480, energy_matrix: 300 },
    unlockBuildings: ['solar_panel'],
    unlockRecipes: ['craft_photon_combiner'],
  },
  {
    id: 'chemical_tech',
    order: 8,
    tier: 3,
    name: '硫酸化工与裂解',
    code: 'T08',
    description: '解锁化工厂、硫酸合成与 X 射线裂解（精炼油与氢灵活转化）。',
    prerequisites: ['energy_matrix_tech'],
    cost: { em_matrix: 600, energy_matrix: 400 },
    unlockBuildings: ['chemical_plant'],
    unlockRecipes: ['chem_sulfuric_acid', 'refine_xray'],
  },
  {
    id: 'graphene_mk2',
    order: 9,
    tier: 3,
    name: '超强石墨烯与制造 Mk.II',
    code: 'T09',
    description: '解锁石墨烯合成与 1.00x 全速制造台 Mk.II。',
    prerequisites: ['chemical_tech'],
    cost: { em_matrix: 800, energy_matrix: 560 },
    unlockBuildings: ['assembler_mk2'],
    unlockRecipes: ['chem_graphene'],
  },
  {
    id: 'dyson_swarm_tech',
    order: 10,
    tier: 4,
    name: '太阳帆与轨道弹射',
    code: 'T10',
    description: '解锁太阳帆组装与电磁轨道弹射器，向恒星轨道发射太阳帆构建戴森云。',
    prerequisites: ['solar_photon', 'graphene_mk2'],
    cost: { em_matrix: 1000, energy_matrix: 720 },
    unlockBuildings: ['em_rail_ejector'],
    unlockRecipes: ['craft_solar_sail'],
  },
  {
    id: 'ray_receiver_tech',
    order: 11,
    tier: 4,
    name: '射线接收无线输电',
    code: 'T11',
    description: '解锁射线接收站，以 80% 效率从戴森云提取最高 +15.0 MW 无线能量。',
    prerequisites: ['dyson_swarm_tech'],
    cost: { em_matrix: 1280, energy_matrix: 960 },
    unlockBuildings: ['ray_receiver'],
    unlockRecipes: [],
  },
  {
    id: 'hyper_logistics_2',
    order: 12,
    tier: 4,
    name: '极速物流与集装阵列 II',
    code: 'T12',
    description: '解锁蓝带 Mk.III (1800/m) 及「超级磁场环」；堆叠升至 10 层，加工阵列升至 ×6，矿机采集 +25%。',
    prerequisites: ['vertical_logistics_1', 'graphene_mk2'],
    cost: { em_matrix: 1600, energy_matrix: 1200 },
    unlockBuildings: [],
    unlockRecipes: ['craft_super_magnetic_ring'],
    unlockBeltTier: 3,
    processorStackCap: 6,
    verticalStackCap: 10,
    miningBonusMultiplier: 1.25,
  },
  // V2 Techs (T13 ~ T24, Tier 5 ~ 7)
  {
    id: 'steel_thruster',
    order: 13,
    tier: 5,
    name: '高强度钢材与推进器',
    code: 'T13',
    description: '解锁钢材冶炼与推进器装配，奠定重型物流塔与无人机工业基础。',
    prerequisites: ['energy_matrix_tech'],
    cost: { em_matrix: 600, energy_matrix: 400 },
    unlockBuildings: [],
    unlockRecipes: ['smelt_steel', 'craft_thruster'],
  },
  {
    id: 'semiconductor_processor',
    order: 14,
    tier: 5,
    name: '半导体与中央处理器',
    code: 'T14',
    description: '解锁石矿提硅、高纯硅、晶格硅、微晶元件与处理器配方，迈向自动化算力时代。',
    prerequisites: ['energy_matrix_tech'],
    cost: { em_matrix: 800, energy_matrix: 600 },
    unlockBuildings: [],
    unlockRecipes: [
      'smelt_silicon_from_stone',
      'smelt_high_purity_silicon',
      'smelt_crystal_silicon',
      'craft_microcrystalline',
      'craft_processor',
    ],
  },
  {
    id: 'planetary_exploration_1',
    order: 15,
    tier: 5,
    name: '行星际探索 I · 荒漠星',
    code: 'T15',
    description: '解锁 [02] 风蚀荒漠星（富含硅石/钛石、1.3x 光照）与钛块冶炼。',
    prerequisites: ['steel_thruster', 'semiconductor_processor'],
    cost: { em_matrix: 1000, energy_matrix: 800 },
    unlockBuildings: [],
    unlockRecipes: ['smelt_titanium_ingot'],
    unlockPlanetSlot: 2,
  },
  {
    id: 'structure_matrix_tech',
    order: 16,
    tier: 5,
    name: '结构矩阵 (黄糖)',
    code: 'T16',
    description: '解锁金刚石、塑料、有机晶体及结构矩阵（黄糖）合成配方。',
    prerequisites: ['chemical_tech'],
    cost: { em_matrix: 1200, energy_matrix: 1000 },
    unlockBuildings: [],
    unlockRecipes: [
      'smelt_diamond',
      'chem_plastic',
      'chem_organic_crystal',
      'matrix_yellow',
    ],
  },
  {
    id: 'planetary_logistics',
    order: 17,
    tier: 6,
    name: '行星内物流系统',
    code: 'T17',
    description: '解锁行星内物流站 (PLS) 与物流运输机；全局背包扩容至 32 格。',
    prerequisites: [
      'planetary_exploration_1',
      'structure_matrix_tech',
      'hyper_logistics_2',
    ],
    cost: { em_matrix: 1200, energy_matrix: 800, structure_matrix: 400 },
    unlockBuildings: ['planetary_logistics_station'],
    unlockRecipes: ['craft_logistics_drone'],
    backpackSlotCap: 32,
  },
  {
    id: 'titanium_alloy_fluid',
    order: 18,
    tier: 6,
    name: '钛合金冶金与流体储罐',
    code: 'T18',
    description: '解锁钛合金、加力推进器与大容量垂直储液罐。',
    prerequisites: ['planetary_exploration_1', 'structure_matrix_tech'],
    cost: { em_matrix: 1400, energy_matrix: 1000, structure_matrix: 600 },
    unlockBuildings: ['fluid_tank'],
    unlockRecipes: ['smelt_titanium_alloy', 'craft_reinforced_thruster'],
  },
  {
    id: 'interstellar_logistics',
    order: 19,
    tier: 6,
    name: '星际物流与极寒珍奇星',
    code: 'T19',
    description: '解锁星际物流站 (ILS)、星际运输船、[03] 极寒珍奇星及可燃冰/金伯利珍奇配方。',
    prerequisites: ['planetary_logistics', 'titanium_alloy_fluid'],
    cost: { em_matrix: 1600, energy_matrix: 1200, structure_matrix: 900 },
    unlockBuildings: ['interstellar_logistics_station'],
    unlockRecipes: [
      'craft_logistics_vessel',
      'chem_fire_ice',
      'smelt_diamond_kimberlite',
    ],
    unlockPlanetSlot: 3,
  },
  {
    id: 'deuterium_fusion',
    order: 20,
    tier: 6,
    name: '重氢分馏、储能与微型聚变',
    code: 'T20',
    description: '解锁分馏塔、氘核燃料棒、微型聚变电站 (+15 MW)、蓄电器阵列与能量枢纽 (±45 MW)。',
    prerequisites: ['titanium_alloy_fluid', 'hyper_logistics_2'],
    cost: { em_matrix: 1800, energy_matrix: 1400, structure_matrix: 1200 },
    unlockBuildings: [
      'fractionator',
      'mini_fusion_plant',
      'accumulator_node',
      'energy_exchanger',
    ],
    unlockRecipes: ['craft_deuteron_fuel_rod', 'craft_accumulator'],
  },
  {
    id: 'information_matrix_tech',
    order: 21,
    tier: 6,
    name: '信息矩阵 (紫糖)',
    code: 'T21',
    description: '解锁碳纳米管、粒子宽带及信息矩阵（紫糖）合成配方。',
    prerequisites: ['graphene_mk2', 'titanium_alloy_fluid'],
    cost: { em_matrix: 2000, energy_matrix: 1600, structure_matrix: 1400 },
    unlockBuildings: [],
    unlockRecipes: [
      'chem_carbon_nanotube',
      'craft_particle_broadband',
      'matrix_purple',
    ],
  },
  {
    id: 'gas_giant_harvest',
    order: 22,
    tier: 7,
    name: '气态巨星轨道采集',
    code: 'T22',
    description: '解锁 [04] 环带气态巨星与轨道采集器，无限开采星际氢与重氢。',
    prerequisites: ['interstellar_logistics', 'information_matrix_tech'],
    cost: {
      em_matrix: 2200,
      energy_matrix: 1800,
      structure_matrix: 1400,
      information_matrix: 800,
    },
    unlockBuildings: ['orbital_collector'],
    unlockRecipes: [],
    unlockPlanetSlot: 4,
  },
  {
    id: 'plane_hyper_industry',
    order: 23,
    tier: 7,
    name: '位面超工业与极速集装 III',
    code: 'T23',
    description: '解锁大型采矿机、位面熔炉 (2.0x) 与制造台 Mk.III (1.5x)；背包升至 48 格，加工阵列 ×12，堆叠 15 层，采矿 1.5x。',
    prerequisites: ['information_matrix_tech', 'hyper_logistics_2'],
    cost: {
      em_matrix: 2600,
      energy_matrix: 2000,
      structure_matrix: 1800,
      information_matrix: 1200,
    },
    unlockBuildings: ['miner_mk2', 'plane_smelter', 'assembler_mk3'],
    unlockRecipes: [],
    backpackSlotCap: 48,
    processorStackCap: 12,
    verticalStackCap: 15,
    miningBonusMultiplier: 1.5,
  },
  {
    id: 'dyson_shell_rocket',
    order: 24,
    tier: 7,
    name: '垂直发射与永久戴森球壳',
    code: 'T24',
    description: '解锁框架材料、戴森球组件、小型运载火箭与垂直发射井，构筑永不衰减的恒星戴森壳。',
    prerequisites: [
      'dyson_swarm_tech',
      'deuterium_fusion',
      'information_matrix_tech',
    ],
    cost: {
      em_matrix: 3200,
      energy_matrix: 2600,
      structure_matrix: 2400,
      information_matrix: 1800,
    },
    unlockBuildings: ['vertical_launching_silo'],
    unlockRecipes: [
      'craft_frame_material',
      'craft_dyson_component',
      'craft_small_carrier_rocket',
    ],
  },
];

export const TECH_BY_ID: Record<TechId, TechDef> = Object.fromEntries(
  TECH_TREE_LIST.map((t) => [t.id, t]),
) as Record<TechId, TechDef>;

export const INITIAL_UNLOCKED_TECHS: TechId[] = ['basic_industry'];

export function getUnlockedBuildings(unlockedTechIds: readonly TechId[]): Set<BuildingId> {
  const set = new Set<BuildingId>([
    'ore_vein',
    'landing_pod',
    'blueprint_module',
    'belt_junction',
  ]);
  for (const techId of unlockedTechIds) {
    const tech = TECH_BY_ID[techId];
    if (!tech) continue;
    for (const b of tech.unlockBuildings) {
      set.add(b);
    }
  }
  return set;
}

export function getUnlockedRecipes(unlockedTechIds: readonly TechId[]): Set<RecipeId> {
  const set = new Set<RecipeId>();
  for (const techId of unlockedTechIds) {
    const tech = TECH_BY_ID[techId];
    if (!tech) continue;
    for (const r of tech.unlockRecipes) {
      set.add(r);
    }
  }
  return set;
}

export function getRequiredTechForBuilding(buildingId: BuildingId): TechDef | undefined {
  return TECH_TREE_LIST.find((t) => t.unlockBuildings.includes(buildingId));
}

export function getRequiredTechForRecipe(recipeId: RecipeId): TechDef | undefined {
  return TECH_TREE_LIST.find((t) => t.unlockRecipes.includes(recipeId));
}

export function getMaxBeltTier(unlockedTechIds: readonly TechId[]): BeltTier {
  let maxTier: BeltTier = 1;
  for (const techId of unlockedTechIds) {
    const tier = TECH_BY_ID[techId]?.unlockBeltTier;
    if (tier && tier > maxTier) {
      maxTier = tier;
    }
  }
  return maxTier;
}

export function getMaxStackCount(
  buildingId: BuildingId,
  unlockedTechIds: readonly TechId[],
): number {
  const def = BUILDINGS_BY_ID[buildingId];
  if (!def || def.stackKind === 'none') return 1;

  let processorCap = 1;
  let verticalCap = 2;
  for (const techId of unlockedTechIds) {
    const tech = TECH_BY_ID[techId];
    if (!tech) continue;
    if (tech.processorStackCap && tech.processorStackCap > processorCap) {
      processorCap = tech.processorStackCap;
    }
    if (tech.verticalStackCap && tech.verticalStackCap > verticalCap) {
      verticalCap = tech.verticalStackCap;
    }
  }

  if (def.stackKind === 'vertical') return verticalCap;
  return processorCap;
}

export function getMiningBonusMultiplier(unlockedTechIds: readonly TechId[]): number {
  let bonus = 1;
  for (const techId of unlockedTechIds) {
    const m = TECH_BY_ID[techId]?.miningBonusMultiplier;
    if (m && m > bonus) {
      bonus = m;
    }
  }
  return bonus;
}

export function getMaxUnlockedPlanetSlot(
  unlockedTechIds: readonly TechId[],
): 1 | 2 | 3 | 4 {
  let maxSlot: 1 | 2 | 3 | 4 = 1;
  for (const techId of unlockedTechIds) {
    const slot = TECH_BY_ID[techId]?.unlockPlanetSlot;
    if (slot && slot > maxSlot) {
      maxSlot = slot;
    }
  }
  return maxSlot;
}

export function getBackpackSlotLimit(
  unlockedTechIds: readonly TechId[],
): number {
  let cap = BACKPACK_SLOT_LIMIT;
  for (const techId of unlockedTechIds) {
    const nextCap = TECH_BY_ID[techId]?.backpackSlotCap;
    if (nextCap && nextCap > cap) {
      cap = nextCap;
    }
  }
  return cap;
}

export function canResearchTech(
  techId: TechId,
  unlockedTechIds: readonly TechId[],
): boolean {
  const tech = TECH_BY_ID[techId];
  if (!tech) return false;
  const unlocked = new Set(unlockedTechIds);
  if (unlocked.has(techId)) return false;
  return tech.prerequisites.every((req) => unlocked.has(req));
}
