import type { BeltTier } from './belts';
import type { BuildingId } from './buildings';
import { BUILDINGS_BY_ID } from './buildings';
import { BACKPACK_SLOT_LIMIT, BUILDING_BAG_SLOT_LIMIT } from './items';
import {
  getBeltRecipeId,
  getBuildingRecipeId,
  getSorterRecipeId,
  type RecipeId,
} from './recipes';
import type { SorterTier } from './sorters';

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
  | 'proliferator_tech_1'
  | 'planetary_exploration_1'
  | 'structure_matrix_tech'
  | 'planetary_logistics'
  | 'titanium_alloy_fluid'
  | 'proliferator_tech_2'
  | 'fractionation_storage'
  | 'interstellar_logistics'
  | 'deuterium_fusion'
  | 'information_matrix_tech'
  | 'proliferator_tech_3'
  | 'gas_giant_harvest'
  | 'plane_hyper_industry'
  | 'dyson_shell_rocket'
  | 'titanium_glass_casimir'
  | 'quantum_chemical_chip'
  | 'particle_collider_strange'
  | 'gravity_matrix_photon'
  | 'space_warper_systems'
  | 'self_evolving_lab_tech'
  | 'antimatter_artificial_star'
  | 'deep_space_expedition'
  | 'universe_matrix_tech'
  | 'mission_accomplished'
  | 'inf_vein_utilization'
  | 'inf_ray_transmission'
  | 'inf_logistics_carrier'
  | 'inf_research_speed';

export type TechTier = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;

export interface TechCost {
  em_matrix: number;
  energy_matrix: number;
  structure_matrix?: number;
  information_matrix?: number;
  gravity_matrix?: number;
  universe_matrix?: number;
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
  unlockSorterTier?: SorterTier;
  beltStackCap?: 1 | 2 | 4;
  unlockPlanetSlot?: 2 | 3 | 4 | 5 | 6;
  unlockPlanetSlots?: ReadonlyArray<2 | 3 | 4 | 5 | 6 | 7>;
  backpackSlotCap?: number;
  buildingBagSlotCap?: number;
  processorStackCap?: number;
  verticalStackCap?: number;
  miningBonusMultiplier?: number;
  logisticsBonusMultiplier?: number;
  unlockReceiverPhoton?: boolean;
  isVictoryTech?: boolean;
  isInfinite?: boolean;
}

export const TECH_TREE_LIST: TechDef[] = [
  {
    id: 'basic_industry',
    order: 1,
    tier: 1,
    name: '基础工业与电磁学',
    code: 'T01',
    description: '初始科技：开放基础采矿、冶炼、组装、分流缓冲、地下隧道、风电、研究站、黄带 Mk.I (180/m)、黄爪 Mk.I (45/m) 与蓝糖合成。',
    prerequisites: [],
    cost: { em_matrix: 0, energy_matrix: 0 },
    unlockBuildings: [
      'miner_mk1',
      'arc_smelter',
      'assembler_mk1',
      'wind_turbine',
      'splitter',
      'underground_tunnel',
      'storage_mini',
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
    unlockSorterTier: 1,
    processorStackCap: 1,
    verticalStackCap: 2,
  },
  {
    id: 'thermal_power',
    order: 2,
    tier: 1,
    name: '火力发电',
    code: 'T02',
    description: '解锁火力发电厂与流速监测器，燃烧煤/石墨/油/氢稳定供电并实时监控产线吞吐速率。',
    prerequisites: ['basic_industry'],
    cost: { em_matrix: 120, energy_matrix: 0 },
    unlockBuildings: ['thermal_power_plant', 'traffic_monitor'],
    unlockRecipes: [],
  },
  {
    id: 'fluid_optics',
    order: 3,
    tier: 1,
    name: '流体与光学',
    code: 'T03',
    description: '解锁抽水站及玻璃、棱镜、电浆激发器光学电磁组件配方。',
    prerequisites: ['basic_industry'],
    cost: { em_matrix: 240, energy_matrix: 0 },
    unlockBuildings: ['water_pump'],
    unlockRecipes: ['smelt_glass', 'craft_prism', 'craft_plasma_exciter'],
  },
  {
    id: 'plasma_refining',
    order: 4,
    tier: 2,
    name: '等离子精炼',
    code: 'T04',
    description: '解锁原油萃取站、原油精炼厂及等离子精炼（精炼油 + 氢双产物）。',
    prerequisites: ['fluid_optics'],
    cost: { em_matrix: 400, energy_matrix: 0 },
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
    cost: { em_matrix: 600, energy_matrix: 0 },
    unlockBuildings: [],
    unlockRecipes: ['matrix_red'],
  },
  {
    id: 'vertical_logistics_1',
    order: 6,
    tier: 3,
    name: '高速物流与垂直建造 I',
    code: 'T06',
    description: '解锁绿带 Mk.II (360/m)、绿爪 Mk.II (90/m)、核心组件「电动机」「电磁涡轮」及「配送运输机」（装入储物仓即可按配额自动补给背包）；堆叠升至 4 层，加工阵列升至 ×3。',
    prerequisites: ['energy_matrix_tech'],
    cost: { em_matrix: 1200, energy_matrix: 600 },
    unlockBuildings: [],
    unlockRecipes: [
      'craft_engine',
      'craft_electric_motor',
      'craft_electromagnetic_turbine',
      'craft_logistics_bot',
    ],
    unlockBeltTier: 2,
    unlockSorterTier: 2,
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
    cost: { em_matrix: 1500, energy_matrix: 900 },
    unlockBuildings: ['solar_panel'],
    unlockRecipes: ['craft_photon_combiner'],
  },
  {
    id: 'chemical_tech',
    order: 8,
    tier: 3,
    name: '硫酸化工与裂解',
    code: 'T08',
    description: '解锁化工厂、硫酸合成、X 射线裂解与重整精炼（原油—精炼油—氢双向灵活平衡）。',
    prerequisites: ['energy_matrix_tech'],
    cost: { em_matrix: 2000, energy_matrix: 1200 },
    unlockBuildings: ['chemical_plant'],
    unlockRecipes: ['chem_sulfuric_acid', 'refine_xray', 'refine_reforming'],
  },
  {
    id: 'graphene_mk2',
    order: 9,
    tier: 3,
    name: '超强石墨烯与制造 Mk.II',
    code: 'T09',
    description: '解锁石墨烯合成与 1.00x 全速制造台 Mk.II。',
    prerequisites: ['chemical_tech'],
    cost: { em_matrix: 2600, energy_matrix: 1800 },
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
    cost: { em_matrix: 3500, energy_matrix: 2500 },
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
    cost: { em_matrix: 4500, energy_matrix: 3500 },
    unlockBuildings: ['ray_receiver'],
    unlockRecipes: [],
  },
  {
    id: 'hyper_logistics_2',
    order: 12,
    tier: 4,
    name: '极速物流与集装阵列 II',
    code: 'T12',
    description: '解锁蓝带 Mk.III (900/m)、蓝爪 Mk.III (180/m，免远带衰减) 及「超级磁场环」；堆叠升至 10 层，加工阵列升至 ×6，采矿机、抽水站、原油萃取站与轨道采集器产出效率 +25%。',
    prerequisites: ['vertical_logistics_1', 'graphene_mk2'],
    cost: { em_matrix: 5600, energy_matrix: 4400 },
    unlockBuildings: [],
    unlockRecipes: ['craft_super_magnetic_ring'],
    unlockBeltTier: 3,
    unlockSorterTier: 3,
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
    description: '解锁钢材冶炼、推进器装配与大型储物仓（60 格/层，2 进 2 出独立过滤），奠定重型仓储与物流工业基础。',
    prerequisites: ['energy_matrix_tech'],
    cost: { em_matrix: 3000, energy_matrix: 2200 },
    unlockBuildings: ['storage_mk2'],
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
    cost: { em_matrix: 3600, energy_matrix: 2800 },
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
    id: 'proliferator_tech_1',
    order: 15,
    tier: 5,
    name: '增产剂 Mk.I 与自动喷涂',
    code: 'T15',
    description: '解锁 [SPR] 喷涂机与增产剂 Mk.I（额外产出 +12.5% 或生产加速 +25%，支持自喷涂扩容）。',
    prerequisites: ['steel_thruster', 'chemical_tech'],
    cost: { em_matrix: 3200, energy_matrix: 2400 },
    unlockBuildings: ['spray_coater'],
    unlockRecipes: ['chem_proliferator_mk1'],
  },
  {
    id: 'planetary_exploration_1',
    order: 16,
    tier: 5,
    name: '行星际探索 I · 荒漠星',
    code: 'T16',
    description: '解锁 [02] 风蚀荒漠星（富含硅石/钛石、1.3x 光照）、钛块冶炼与氢燃料棒配方。',
    prerequisites: ['steel_thruster', 'semiconductor_processor'],
    cost: { em_matrix: 4800, energy_matrix: 3800 },
    unlockBuildings: [],
    unlockRecipes: ['smelt_titanium_ingot', 'craft_hydrogen_fuel_rod'],
    unlockPlanetSlot: 2,
  },
  {
    id: 'structure_matrix_tech',
    order: 17,
    tier: 5,
    name: '结构矩阵 (黄糖)',
    code: 'T17',
    description: '解锁金刚石、塑料、有机晶体及结构矩阵（黄糖）合成配方。',
    prerequisites: ['chemical_tech'],
    cost: { em_matrix: 6000, energy_matrix: 4800 },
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
    order: 18,
    tier: 6,
    name: '行星内物流系统',
    code: 'T18',
    description: '解锁行星内物流站 (PLS) 与物流运输机；全局背包扩容至 32 格。',
    prerequisites: [
      'planetary_exploration_1',
      'structure_matrix_tech',
      'hyper_logistics_2',
    ],
    cost: { em_matrix: 7500, energy_matrix: 5500, structure_matrix: 3000 },
    unlockBuildings: ['planetary_logistics_station'],
    unlockRecipes: ['craft_logistics_drone'],
    backpackSlotCap: 32,
    buildingBagSlotCap: 40,
  },
  {
    id: 'titanium_alloy_fluid',
    order: 19,
    tier: 6,
    name: '钛合金冶金与流体储罐',
    code: 'T19',
    description: '解锁钛合金、加力推进器与大容量垂直储液罐。',
    prerequisites: [
      'vertical_logistics_1',
      'planetary_exploration_1',
      'structure_matrix_tech',
    ],
    cost: { em_matrix: 8500, energy_matrix: 6500, structure_matrix: 4000 },
    unlockBuildings: ['fluid_tank'],
    unlockRecipes: ['smelt_titanium_alloy', 'craft_reinforced_thruster'],
  },
  {
    id: 'proliferator_tech_2',
    order: 20,
    tier: 6,
    name: '增产剂 Mk.II 与自动集装',
    code: 'T20',
    description: '解锁 [PIL] 自动集装机、集装分拣器 Mk.IV (900×集装/m，最高 3600/m) 与增产剂 Mk.II（+20% 额外产出 / +50% 加速）；传送带集装上限升至 2 层（蓝带 1800/m）。',
    prerequisites: [
      'proliferator_tech_1',
      'semiconductor_processor',
      'structure_matrix_tech',
      'hyper_logistics_2',
    ],
    cost: { em_matrix: 8000, energy_matrix: 6000, structure_matrix: 3500 },
    unlockBuildings: ['automatic_piler'],
    unlockRecipes: ['chem_proliferator_mk2'],
    unlockSorterTier: 4,
    beltStackCap: 2,
  },
  {
    id: 'fractionation_storage',
    order: 21,
    tier: 6,
    name: '重氢分馏与电网储能',
    code: 'T21',
    description: '提前于黄糖阶段解锁分馏塔、蓄电器组装、蓄电器阵列与能量枢纽 (±45 MW)。',
    prerequisites: ['titanium_alloy_fluid', 'hyper_logistics_2'],
    cost: { em_matrix: 9500, energy_matrix: 7500, structure_matrix: 5000 },
    unlockBuildings: ['fractionator', 'accumulator_node', 'energy_exchanger'],
    unlockRecipes: ['craft_accumulator'],
  },
  {
    id: 'interstellar_logistics',
    order: 22,
    tier: 6,
    name: '星际物流与极寒珍奇星',
    code: 'T22',
    description: '解锁星际物流站 (ILS)、星际运输船、[03] 极寒珍奇星及可燃冰/金伯利珍奇配方。',
    prerequisites: ['planetary_logistics', 'titanium_alloy_fluid'],
    cost: { em_matrix: 11000, energy_matrix: 8500, structure_matrix: 6000 },
    unlockBuildings: ['interstellar_logistics_station'],
    unlockRecipes: [
      'craft_logistics_vessel',
      'chem_fire_ice',
      'smelt_diamond_kimberlite',
    ],
    unlockPlanetSlot: 3,
  },
  {
    id: 'information_matrix_tech',
    order: 23,
    tier: 6,
    name: '信息矩阵 (紫糖)',
    code: 'T23',
    description: '解锁碳纳米管、框架材料、粒子宽带及信息矩阵（紫糖）合成配方。',
    prerequisites: ['graphene_mk2', 'titanium_alloy_fluid'],
    cost: { em_matrix: 14000, energy_matrix: 11000, structure_matrix: 9000 },
    unlockBuildings: [],
    unlockRecipes: [
      'chem_carbon_nanotube',
      'craft_frame_material',
      'craft_particle_broadband',
      'matrix_purple',
    ],
  },
  {
    id: 'deuterium_fusion',
    order: 24,
    tier: 6,
    name: '氘核燃料棒与微型聚变',
    code: 'T24',
    description: '解锁氘核燃料棒与微型聚变电站 (+15 MW/台，支持阵列并联)。',
    prerequisites: ['fractionation_storage', 'information_matrix_tech'],
    cost: { em_matrix: 12500, energy_matrix: 9500, structure_matrix: 7500 },
    unlockBuildings: ['mini_fusion_plant'],
    unlockRecipes: ['craft_deuteron_fuel_rod'],
  },
  {
    id: 'proliferator_tech_3',
    order: 25,
    tier: 7,
    name: '增产剂 Mk.III 与集装物流整合',
    code: 'T25',
    description: '解锁增产剂 Mk.III（+25% 额外产出 / +100% 生产加速）；传送带集装上限升至 4 层（蓝带 3600/m）。',
    prerequisites: ['proliferator_tech_2', 'information_matrix_tech'],
    cost: {
      em_matrix: 20000,
      energy_matrix: 16000,
      structure_matrix: 13000,
      information_matrix: 9000,
    },
    unlockBuildings: [],
    unlockRecipes: ['chem_proliferator_mk3'],
    beltStackCap: 4,
  },
  {
    id: 'gas_giant_harvest',
    order: 26,
    tier: 6,
    name: '气态巨星与冰巨星轨道采集',
    code: 'T26',
    description: '于黄糖阶段解锁 [04] 环带气态巨星、[07] 环带冰巨星与轨道采集器，无限开采星际氢、重氢与可燃冰。',
    prerequisites: ['interstellar_logistics'],
    cost: {
      em_matrix: 12000,
      energy_matrix: 9000,
      structure_matrix: 7000,
    },
    unlockBuildings: ['orbital_collector'],
    unlockRecipes: [],
    unlockPlanetSlot: 4,
    unlockPlanetSlots: [4, 7],
  },
  {
    id: 'plane_hyper_industry',
    order: 27,
    tier: 7,
    name: '位面超工业与极速集装 III',
    code: 'T27',
    description: '解锁大型采矿机、位面熔炉 (2.0x) 与制造台 Mk.III (1.5x)；背包升至 48 格，加工阵列 ×12，堆叠 15 层，采矿机、抽水站、原油萃取站与轨道采集器产出 1.5x。',
    prerequisites: ['information_matrix_tech', 'hyper_logistics_2'],
    cost: {
      em_matrix: 25000,
      energy_matrix: 20000,
      structure_matrix: 17000,
      information_matrix: 12000,
    },
    unlockBuildings: ['miner_mk2', 'plane_smelter', 'assembler_mk3'],
    unlockRecipes: [],
    backpackSlotCap: 48,
    buildingBagSlotCap: 56,
    processorStackCap: 12,
    verticalStackCap: 15,
    miningBonusMultiplier: 1.5,
  },
  {
    id: 'dyson_shell_rocket',
    order: 28,
    tier: 7,
    name: '垂直发射与永久戴森球壳',
    code: 'T28',
    description: '解锁戴森球组件、小型运载火箭与垂直发射井，构筑永不衰减的多层恒星戴森壳。',
    prerequisites: [
      'dyson_swarm_tech',
      'deuterium_fusion',
      'information_matrix_tech',
    ],
    cost: {
      em_matrix: 30000,
      energy_matrix: 25000,
      structure_matrix: 22000,
      information_matrix: 17000,
    },
    unlockBuildings: ['vertical_launching_silo'],
    unlockRecipes: [
      'craft_dyson_component',
      'craft_small_carrier_rocket',
    ],
  },
  // V3 & V5 Endgame Techs (T29 ~ T38, Tier 8 ~ 9)
  {
    id: 'titanium_glass_casimir',
    order: 29,
    tier: 8,
    name: '钛化玻璃与卡西米尔晶体',
    code: 'T29',
    description: '解锁钛化玻璃与卡西米尔晶体配方，开启量子光学与高阶材料加工链路。',
    prerequisites: ['titanium_alloy_fluid', 'information_matrix_tech'],
    cost: {
      em_matrix: 32000,
      energy_matrix: 26000,
      structure_matrix: 22000,
      information_matrix: 16000,
    },
    unlockBuildings: [],
    unlockRecipes: ['craft_titanium_glass', 'craft_casimir_crystal'],
  },
  {
    id: 'quantum_chemical_chip',
    order: 30,
    tier: 8,
    name: '位面过滤、量子芯片与量子化工',
    code: 'T30',
    description: '解锁量子化工厂 (2.0x) 及位面过滤器、量子芯片核心量子计算组件配方。',
    prerequisites: ['titanium_glass_casimir', 'plane_hyper_industry'],
    cost: {
      em_matrix: 36000,
      energy_matrix: 30000,
      structure_matrix: 26000,
      information_matrix: 20000,
    },
    unlockBuildings: ['chemical_plant_mk2'],
    unlockRecipes: ['craft_plane_filter', 'craft_quantum_chip'],
  },
  {
    id: 'particle_collider_strange',
    order: 31,
    tier: 8,
    name: '高能粒子对撞与奇异物质',
    code: 'T31',
    description: '解锁微型粒子对撞机及粒子容器、对撞制重氢、奇异物质合成配方。',
    prerequisites: ['deuterium_fusion', 'information_matrix_tech'],
    cost: {
      em_matrix: 40000,
      energy_matrix: 34000,
      structure_matrix: 30000,
      information_matrix: 24000,
    },
    unlockBuildings: ['particle_collider'],
    unlockRecipes: [
      'craft_particle_container',
      'collider_deuterium',
      'collider_strange_matter',
    ],
  },
  {
    id: 'gravity_matrix_photon',
    order: 32,
    tier: 8,
    name: '引力矩阵与狄拉克逆变',
    code: 'T32',
    description: '解锁引力透镜、引力矩阵（绿糖）并开放射线接收站临界光子生成模式与透镜翻倍催化。',
    prerequisites: [
      'ray_receiver_tech',
      'quantum_chemical_chip',
      'particle_collider_strange',
      'dyson_shell_rocket',
    ],
    cost: {
      em_matrix: 46000,
      energy_matrix: 38000,
      structure_matrix: 34000,
      information_matrix: 28000,
    },
    unlockBuildings: [],
    unlockRecipes: ['craft_graviton_lens', 'matrix_green'],
    unlockReceiverPhoton: true,
  },
  {
    id: 'space_warper_systems',
    order: 33,
    tier: 8,
    name: '空间翘曲与熔岩硫酸星系',
    code: 'T33',
    description: '解锁空间翘曲器双合成路线、地热发电站、[05] 熔岩硫酸星（外星系直抽硫酸/岩浆地热/有机晶体/刺笋/光栅石）及三大珍奇捷径配方。',
    prerequisites: ['gravity_matrix_photon', 'interstellar_logistics'],
    cost: {
      em_matrix: 50000,
      energy_matrix: 42000,
      structure_matrix: 38000,
      information_matrix: 32000,
      gravity_matrix: 15000,
    },
    unlockBuildings: ['geothermal_power_plant'],
    unlockRecipes: [
      'craft_space_warper_lens',
      'craft_space_warper_green',
      'craft_cnt_spiniform',
      'craft_casimir_grating',
      'craft_photon_combiner_grating',
    ],
    unlockPlanetSlot: 5,
  },
  {
    id: 'self_evolving_lab_tech',
    order: 34,
    tier: 9,
    name: '自演化算力矩阵与超限集装',
    code: 'T34',
    description: '解锁自演化研究站 (2.0x)；背包扩容至 64 格，加工阵列 ×16，垂直堆叠 20 层，采集效率 2.0x。',
    prerequisites: ['gravity_matrix_photon'],
    cost: {
      em_matrix: 48000,
      energy_matrix: 40000,
      structure_matrix: 36000,
      information_matrix: 30000,
      gravity_matrix: 16000,
    },
    unlockBuildings: ['matrix_lab_mk2'],
    unlockRecipes: [],
    backpackSlotCap: 64,
    buildingBagSlotCap: 76,
    processorStackCap: 16,
    verticalStackCap: 20,
    miningBonusMultiplier: 2.0,
  },
  {
    id: 'antimatter_artificial_star',
    order: 35,
    tier: 9,
    name: '质能对撞与人造恒星',
    code: 'T35',
    description: '解锁人造恒星 (+72 MW)、湮灭约束球及临界光子裂解反物质、反物质燃料棒终极能源产线。',
    prerequisites: ['gravity_matrix_photon'],
    cost: {
      em_matrix: 54000,
      energy_matrix: 46000,
      structure_matrix: 42000,
      information_matrix: 36000,
      gravity_matrix: 22000,
    },
    unlockBuildings: ['artificial_star'],
    unlockRecipes: [
      'craft_annihilation_sphere',
      'collider_antimatter',
      'craft_antimatter_fuel_rod',
    ],
  },
  {
    id: 'deep_space_expedition',
    order: 36,
    tier: 9,
    name: '蓝巨星深空远征与单极磁学',
    code: 'T36',
    description: '解锁 [06] 蓝巨星极磁伴星（单极磁石/分形硅石，激活 2.4x 蓝巨星戴森球光度锚点）及分形硅/单极磁终局捷径配方。',
    prerequisites: ['space_warper_systems', 'antimatter_artificial_star'],
    cost: {
      em_matrix: 60000,
      energy_matrix: 52000,
      structure_matrix: 48000,
      information_matrix: 42000,
      gravity_matrix: 28000,
    },
    unlockBuildings: [],
    unlockRecipes: [
      'craft_crystal_silicon_fractal',
      'craft_mag_container_unipolar',
    ],
    unlockPlanetSlot: 6,
  },
  {
    id: 'universe_matrix_tech',
    order: 37,
    tier: 9,
    name: '宇宙矩阵 (白糖)',
    code: 'T37',
    description: '解锁终极宇宙矩阵（白糖）六合一大成配方；行星无人机与星际运输船运力提升至 1.5x。',
    prerequisites: ['self_evolving_lab_tech', 'antimatter_artificial_star'],
    cost: {
      em_matrix: 66000,
      energy_matrix: 56000,
      structure_matrix: 52000,
      information_matrix: 46000,
      gravity_matrix: 32000,
    },
    unlockBuildings: [],
    unlockRecipes: ['matrix_white'],
    logisticsBonusMultiplier: 1.5,
  },
  {
    id: 'mission_accomplished',
    order: 38,
    tier: 9,
    name: '宇宙探索 · 任务完成！',
    code: 'T38',
    description: '上传 50000 枚宇宙矩阵点亮主脑终极任务通关！全局采集效率升至 2.5x，无人机与运输船运力升至 2.0x，并开放 Tier 10 无限科技。',
    prerequisites: ['universe_matrix_tech'],
    cost: {
      em_matrix: 0,
      energy_matrix: 0,
      universe_matrix: 50000,
    },
    unlockBuildings: [],
    unlockRecipes: [],
    miningBonusMultiplier: 2.5,
    logisticsBonusMultiplier: 2.0,
    isVictoryTech: true,
  },
  // Tier 10 Infinite Repeatable Techs (T39 ~ T42)
  {
    id: 'inf_vein_utilization',
    order: 39,
    tier: 10,
    name: '矿物利用（无限）',
    code: 'T39',
    description: '每级永久提升全星系采矿机、抽水站、原油萃取站与轨道采集器采集速率 +10%（可无限重复研究）。',
    prerequisites: ['mission_accomplished'],
    cost: { em_matrix: 0, energy_matrix: 0, universe_matrix: 8000 },
    unlockBuildings: [],
    unlockRecipes: [],
    isInfinite: true,
  },
  {
    id: 'inf_ray_transmission',
    order: 40,
    tier: 10,
    name: '射线传输效率（无限）',
    code: 'T40',
    description: '每级降低射线接收站无线传输损耗（效率 1 - 0.20 × 0.85^Lv，渐近趋近 100%）。',
    prerequisites: ['mission_accomplished'],
    cost: { em_matrix: 0, energy_matrix: 0, universe_matrix: 8000 },
    unlockBuildings: [],
    unlockRecipes: [],
    isInfinite: true,
  },
  {
    id: 'inf_logistics_carrier',
    order: 41,
    tier: 10,
    name: '物流载具扩容（无限）',
    code: 'T41',
    description: '每级永久提升物流运输机与星际运输船单趟运载量及调度吞吐上限 +20%。',
    prerequisites: ['mission_accomplished'],
    cost: { em_matrix: 0, energy_matrix: 0, universe_matrix: 10000 },
    unlockBuildings: [],
    unlockRecipes: [],
    isInfinite: true,
  },
  {
    id: 'inf_research_speed',
    order: 42,
    tier: 10,
    name: '量子科研算力（无限）',
    code: 'T42',
    description: '每级永久提升全部矩阵研究站科研上传速率 +25%。',
    prerequisites: ['mission_accomplished'],
    cost: { em_matrix: 0, energy_matrix: 0, universe_matrix: 10000 },
    unlockBuildings: [],
    unlockRecipes: [],
    isInfinite: true,
  },
];

export const TECH_BY_ID: Record<TechId, TechDef> = Object.fromEntries(
  TECH_TREE_LIST.map((t) => [t.id, t]),
) as Record<TechId, TechDef>;

export const INITIAL_UNLOCKED_TECHS: TechId[] = ['basic_industry'];

/** Base total matrix upload rate (/min per layer) for a 1.0x Matrix Lab in research mode */
export const RESEARCH_BASE_RATE_PER_MIN = 4;

interface DerivedTechSummary {
  len: number;
  last: TechId | undefined;
  buildings: Set<BuildingId>;
  recipes: Set<RecipeId>;
  maxBeltTier: BeltTier;
  maxSorterTier: SorterTier;
  maxBeltStack: 1 | 2 | 4;
}

const derivedTechCache = new WeakMap<readonly TechId[], DerivedTechSummary>();

function getDerivedTechSummary(
  unlockedTechIds: readonly TechId[],
): DerivedTechSummary {
  const len = unlockedTechIds.length;
  const last = len > 0 ? unlockedTechIds[len - 1] : undefined;
  const cached = derivedTechCache.get(unlockedTechIds);
  if (cached && cached.len === len && cached.last === last) {
    return cached;
  }

  const buildings = new Set<BuildingId>([
    'ore_vein',
    'magma_fissure',
    'landing_pod',
    'blueprint_module',
    'belt_junction',
  ]);
  const recipes = new Set<RecipeId>();
  let maxBeltTier: BeltTier = 1;
  let maxSorterTier: SorterTier = 1;
  let maxBeltStack: 1 | 2 | 4 = 1;

  for (let i = 0; i < len; i++) {
    const tech = TECH_BY_ID[unlockedTechIds[i]];
    if (!tech) continue;
    for (let b = 0; b < tech.unlockBuildings.length; b++) {
      buildings.add(tech.unlockBuildings[b]);
    }
    for (let r = 0; r < tech.unlockRecipes.length; r++) {
      recipes.add(tech.unlockRecipes[r]);
    }
    if (tech.unlockBeltTier && tech.unlockBeltTier > maxBeltTier) {
      maxBeltTier = tech.unlockBeltTier;
    }
    if (tech.unlockSorterTier && tech.unlockSorterTier > maxSorterTier) {
      maxSorterTier = tech.unlockSorterTier;
    }
    if (tech.beltStackCap && tech.beltStackCap > maxBeltStack) {
      maxBeltStack = tech.beltStackCap;
    }
  }

  // Automatically unlock building/belt/sorter assembly recipes whenever the corresponding
  // building, belt tier, or sorter tier is unlocked.
  for (const b of buildings) {
    const bRecipe = getBuildingRecipeId(b);
    if (bRecipe) {
      recipes.add(bRecipe);
    }
  }
  for (let t = 1; t <= maxBeltTier; t++) {
    recipes.add(getBeltRecipeId(t as BeltTier));
  }
  for (let t = 1; t <= maxSorterTier; t++) {
    recipes.add(getSorterRecipeId(t as SorterTier));
  }

  const summary: DerivedTechSummary = {
    len,
    last,
    buildings,
    recipes,
    maxBeltTier,
    maxSorterTier,
    maxBeltStack,
  };
  derivedTechCache.set(unlockedTechIds, summary);
  return summary;
}

const REQUIRED_TECH_BY_BUILDING = new Map<BuildingId, TechDef>();
const REQUIRED_TECH_BY_RECIPE = new Map<RecipeId, TechDef>();
for (const tech of TECH_TREE_LIST) {
  for (const b of tech.unlockBuildings) {
    if (!REQUIRED_TECH_BY_BUILDING.has(b)) {
      REQUIRED_TECH_BY_BUILDING.set(b, tech);
    }
    const bRecipe = getBuildingRecipeId(b);
    if (bRecipe && !REQUIRED_TECH_BY_RECIPE.has(bRecipe)) {
      REQUIRED_TECH_BY_RECIPE.set(bRecipe, tech);
    }
  }
  for (const r of tech.unlockRecipes) {
    if (!REQUIRED_TECH_BY_RECIPE.has(r)) {
      REQUIRED_TECH_BY_RECIPE.set(r, tech);
    }
  }
  if (tech.unlockBeltTier) {
    const beltRecipe = getBeltRecipeId(tech.unlockBeltTier);
    if (!REQUIRED_TECH_BY_RECIPE.has(beltRecipe)) {
      REQUIRED_TECH_BY_RECIPE.set(beltRecipe, tech);
    }
  }
  if (tech.unlockSorterTier) {
    const sorterRecipe = getSorterRecipeId(tech.unlockSorterTier);
    if (!REQUIRED_TECH_BY_RECIPE.has(sorterRecipe)) {
      REQUIRED_TECH_BY_RECIPE.set(sorterRecipe, tech);
    }
  }
}

export function getUnlockedBuildings(unlockedTechIds: readonly TechId[]): Set<BuildingId> {
  return getDerivedTechSummary(unlockedTechIds).buildings;
}

export function getUnlockedRecipes(unlockedTechIds: readonly TechId[]): Set<RecipeId> {
  return getDerivedTechSummary(unlockedTechIds).recipes;
}

export function getRequiredTechForBuilding(buildingId: BuildingId): TechDef | undefined {
  return REQUIRED_TECH_BY_BUILDING.get(buildingId);
}

export function getRequiredTechForRecipe(recipeId: RecipeId): TechDef | undefined {
  return REQUIRED_TECH_BY_RECIPE.get(recipeId);
}

export function getMaxBeltTier(unlockedTechIds: readonly TechId[]): BeltTier {
  return getDerivedTechSummary(unlockedTechIds).maxBeltTier;
}

export function getMaxSorterTier(unlockedTechIds: readonly TechId[]): SorterTier {
  return getDerivedTechSummary(unlockedTechIds).maxSorterTier;
}

export function getMaxBeltStack(unlockedTechIds: readonly TechId[]): 1 | 2 | 4 {
  return getDerivedTechSummary(unlockedTechIds).maxBeltStack;
}

export function getInfiniteTechLevel(
  infiniteTechLevels: Partial<Record<TechId, number>> | undefined,
  techId: TechId,
): number {
  const raw = infiniteTechLevels?.[techId];
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    return 0;
  }
  return Math.floor(raw);
}

export function getTechCostForLevel(
  techId: TechId,
  infiniteTechLevels?: Partial<Record<TechId, number>>,
): TechCost {
  const tech = TECH_BY_ID[techId];
  if (!tech) return { em_matrix: 0, energy_matrix: 0 };
  if (!tech.isInfinite) return tech.cost;
  const level = getInfiniteTechLevel(infiniteTechLevels, techId);
  const baseWhite = tech.cost.universe_matrix ?? 8000;
  return {
    em_matrix: 0,
    energy_matrix: 0,
    universe_matrix: Math.round((baseWhite * Math.pow(1.35, level)) / 100) * 100,
  };
}

export function getEffectiveMiningMultiplier(
  unlockedTechIds: readonly TechId[],
  infiniteTechLevels?: Partial<Record<TechId, number>>,
): number {
  const base = getMiningBonusMultiplier(unlockedTechIds);
  const level = getInfiniteTechLevel(infiniteTechLevels, 'inf_vein_utilization');
  return base * (1 + 0.1 * level);
}

/**
 * Vanilla DSP Vein Utilization reserve depletion factor: 0.94^level (-6% reserve consumption per level).
 */
export function getVeinConsumptionRatio(
  infiniteTechLevels?: Partial<Record<TechId, number>>,
): number {
  const level = getInfiniteTechLevel(infiniteTechLevels, 'inf_vein_utilization');
  return Math.pow(0.94, level);
}

export function getRayTransmissionEfficiency(
  infiniteTechLevels?: Partial<Record<TechId, number>>,
): number {
  const level = getInfiniteTechLevel(infiniteTechLevels, 'inf_ray_transmission');
  return 1 - 0.2 * Math.pow(0.85, level);
}

export function getLogisticsCarrierMultiplier(
  infiniteTechLevels?: Partial<Record<TechId, number>>,
): number {
  const level = getInfiniteTechLevel(infiniteTechLevels, 'inf_logistics_carrier');
  return 1 + 0.2 * level;
}

export function getResearchSpeedMultiplier(
  infiniteTechLevels?: Partial<Record<TechId, number>>,
): number {
  const level = getInfiniteTechLevel(infiniteTechLevels, 'inf_research_speed');
  return 1 + 0.25 * level;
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

export function getLogisticsBonusMultiplier(
  unlockedTechIds: readonly TechId[],
): number {
  let bonus = 1;
  for (const techId of unlockedTechIds) {
    const m = TECH_BY_ID[techId]?.logisticsBonusMultiplier;
    if (m && m > bonus) {
      bonus = m;
    }
  }
  return bonus;
}

export function isReceiverPhotonUnlocked(
  unlockedTechIds: readonly TechId[],
): boolean {
  return unlockedTechIds.some((id) => TECH_BY_ID[id]?.unlockReceiverPhoton === true);
}

export function isVictoryUnlocked(
  unlockedTechIds: readonly TechId[],
): boolean {
  return unlockedTechIds.some((id) => TECH_BY_ID[id]?.isVictoryTech === true);
}

export type UnlockedPlanetSlot = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export function getUnlockedPlanetSlots(
  unlockedTechIds: readonly TechId[],
): Set<UnlockedPlanetSlot> {
  const slots = new Set<UnlockedPlanetSlot>([1]);
  for (const techId of unlockedTechIds) {
    const tech = TECH_BY_ID[techId];
    if (!tech) continue;
    if (tech.unlockPlanetSlot) {
      slots.add(tech.unlockPlanetSlot);
    }
    if (tech.unlockPlanetSlots) {
      for (const s of tech.unlockPlanetSlots) {
        slots.add(s);
      }
    }
  }
  return slots;
}

export function getMaxUnlockedPlanetSlot(
  unlockedTechIds: readonly TechId[],
): 1 | 2 | 3 | 4 | 5 | 6 {
  let maxSlot: 1 | 2 | 3 | 4 | 5 | 6 = 1;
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

export function getBuildingBagSlotLimit(
  unlockedTechIds: readonly TechId[],
): number {
  let cap = BUILDING_BAG_SLOT_LIMIT;
  for (const techId of unlockedTechIds) {
    const nextCap = TECH_BY_ID[techId]?.buildingBagSlotCap;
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
  if (!tech.isInfinite && unlocked.has(techId)) return false;
  return tech.prerequisites.every((req) => unlocked.has(req));
}

export const MAX_RESEARCH_QUEUE = 16;

export const MATRIX_ITEM_IDS = [
  'em_matrix',
  'energy_matrix',
  'structure_matrix',
  'information_matrix',
  'gravity_matrix',
  'universe_matrix',
] as const;

export type MatrixItemId = (typeof MATRIX_ITEM_IDS)[number];

export interface RequiredMatrixSpec {
  itemId: MatrixItemId;
  handleId: 'in-0' | 'in-1' | 'in-2' | 'in-3' | 'in-4' | 'in-5';
  cost: number;
}

const MATRIX_HANDLE_IDS = [
  'in-0',
  'in-1',
  'in-2',
  'in-3',
  'in-4',
  'in-5',
] as const;

export function getRequiredTechMatrices(
  tech: TechDef,
  infiniteTechLevels?: Partial<Record<TechId, number>>,
): RequiredMatrixSpec[] {
  const effectiveCost = tech.isInfinite
    ? getTechCostForLevel(tech.id, infiniteTechLevels)
    : tech.cost;
  const result: RequiredMatrixSpec[] = [];
  for (let i = 0; i < MATRIX_ITEM_IDS.length; i++) {
    const itemId = MATRIX_ITEM_IDS[i];
    const cost = effectiveCost[itemId] ?? 0;
    if (cost > 0) {
      result.push({
        itemId,
        handleId: MATRIX_HANDLE_IDS[i],
        cost,
      });
    }
  }
  return result;
}

export function computeTechPrerequisiteChain(
  targetTechId: TechId,
  unlockedTechIds: readonly TechId[],
): TechId[] {
  const targetTech = TECH_BY_ID[targetTechId];
  if (!targetTech) return [];

  const unlocked = new Set<TechId>(unlockedTechIds);
  if (!targetTech.isInfinite && unlocked.has(targetTechId)) return [];

  // Recursively collect all locked prerequisite ancestors plus targetTechId itself
  const needed = new Set<TechId>();
  const stack: TechId[] = [targetTechId];
  while (stack.length > 0) {
    const currentId = stack.pop()!;
    const def = TECH_BY_ID[currentId];
    if (!def) continue;
    if (needed.has(currentId)) continue;
    if (!def.isInfinite && unlocked.has(currentId)) continue;
    needed.add(currentId);
    for (const req of def.prerequisites) {
      const reqDef = TECH_BY_ID[req];
      if (!reqDef) continue;
      if ((reqDef.isInfinite || !unlocked.has(req)) && !needed.has(req)) {
        stack.push(req);
      }
    }
  }

  // Kahn topological sort with ascending tech.order tie-breaking
  const inDegree = new Map<TechId, number>();
  const dependents = new Map<TechId, TechId[]>();

  for (const id of needed) {
    const def = TECH_BY_ID[id];
    let deg = 0;
    for (const req of def.prerequisites) {
      if (needed.has(req)) {
        deg += 1;
        const list = dependents.get(req) ?? [];
        list.push(id);
        dependents.set(req, list);
      }
    }
    inDegree.set(id, deg);
  }

  const ready: TechId[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) ready.push(id);
  }

  const compareOrder = (a: TechId, b: TechId): number =>
    (TECH_BY_ID[a]?.order ?? 0) - (TECH_BY_ID[b]?.order ?? 0);

  ready.sort(compareOrder);

  const ordered: TechId[] = [];
  while (ready.length > 0) {
    const nextId = ready.shift()!;
    ordered.push(nextId);
    const children = dependents.get(nextId);
    if (!children) continue;
    let addedReady = false;
    for (const childId of children) {
      const nextDeg = (inDegree.get(childId) ?? 1) - 1;
      inDegree.set(childId, nextDeg);
      if (nextDeg === 0) {
        ready.push(childId);
        addedReady = true;
      }
    }
    if (addedReady) {
      ready.sort(compareOrder);
    }
  }

  return ordered;
}

export function normalizeResearchQueue(
  rawQueue: readonly TechId[],
  unlockedTechIds: readonly TechId[],
  maxLen = MAX_RESEARCH_QUEUE,
): TechId[] {
  const limit = Math.max(0, Math.floor(maxLen));
  if (limit === 0 || rawQueue.length === 0) return [];

  const unlocked = new Set<TechId>(unlockedTechIds);
  const accepted: TechId[] = [];
  const acceptedSet = new Set<TechId>();

  for (const techId of rawQueue) {
    if (accepted.length >= limit) break;
    const def = TECH_BY_ID[techId];
    if (!def) continue;
    if ((!def.isInfinite && unlocked.has(techId)) || acceptedSet.has(techId)) continue;
    const prereqsMet = def.prerequisites.every(
      (req) => unlocked.has(req) || acceptedSet.has(req),
    );
    if (!prereqsMet) continue;
    accepted.push(techId);
    acceptedSet.add(techId);
  }

  return accepted;
}

export function buildEnqueuedResearchQueue(
  targetTechId: TechId,
  currentQueue: readonly TechId[],
  unlockedTechIds: readonly TechId[],
  mode: 'append' | 'prepend' = 'append',
): { nextQueue: TechId[]; addedTechIds: TechId[]; truncated: boolean } {
  const baseQueue = normalizeResearchQueue(
    currentQueue,
    unlockedTechIds,
    MAX_RESEARCH_QUEUE,
  );
  const chain = computeTechPrerequisiteChain(targetTechId, unlockedTechIds);
  if (chain.length === 0) {
    return { nextQueue: baseQueue, addedTechIds: [], truncated: false };
  }

  const rawCandidate =
    mode === 'prepend' ? [...chain, ...baseQueue] : [...baseQueue, ...chain];

  // Dedupe keeping first occurrence, then validate full topological order before truncation
  const deduped: TechId[] = [];
  const seen = new Set<TechId>();
  for (const id of rawCandidate) {
    if (!seen.has(id)) {
      seen.add(id);
      deduped.push(id);
    }
  }

  const fullValid = normalizeResearchQueue(
    deduped,
    unlockedTechIds,
    Number.MAX_SAFE_INTEGER,
  );
  const truncated = fullValid.length > MAX_RESEARCH_QUEUE;
  const nextQueue = fullValid.slice(0, MAX_RESEARCH_QUEUE);

  const baseSet = new Set<TechId>(baseQueue);
  const addedTechIds = nextQueue.filter((id) => !baseSet.has(id));

  return { nextQueue, addedTechIds, truncated };
}

export function removeTechAndDependentsFromQueue(
  targetTechId: TechId,
  currentQueue: readonly TechId[],
  unlockedTechIds: readonly TechId[],
): { nextQueue: TechId[]; removedTechIds: TechId[] } {
  const baseQueue = normalizeResearchQueue(
    currentQueue,
    unlockedTechIds,
    MAX_RESEARCH_QUEUE,
  );
  if (!baseQueue.includes(targetTechId)) {
    return { nextQueue: baseQueue, removedTechIds: [] };
  }

  const withoutTarget = baseQueue.filter((id) => id !== targetTechId);
  const nextQueue = normalizeResearchQueue(
    withoutTarget,
    unlockedTechIds,
    MAX_RESEARCH_QUEUE,
  );
  const nextSet = new Set<TechId>(nextQueue);
  const removedTechIds = baseQueue.filter((id) => !nextSet.has(id));

  return { nextQueue, removedTechIds };
}

export function reorderResearchQueue(
  techId: TechId,
  currentQueue: readonly TechId[],
  unlockedTechIds: readonly TechId[],
  direction: 'up' | 'down' | 'top',
): { nextQueue: TechId[]; moved: boolean } {
  const baseQueue = normalizeResearchQueue(
    currentQueue,
    unlockedTechIds,
    MAX_RESEARCH_QUEUE,
  );
  const idx = baseQueue.indexOf(techId);
  if (idx === -1) {
    return { nextQueue: [...baseQueue], moved: false };
  }

  let candidate: TechId[];
  if (direction === 'up') {
    if (idx === 0) {
      return { nextQueue: [...baseQueue], moved: false };
    }
    candidate = [...baseQueue];
    [candidate[idx - 1], candidate[idx]] = [candidate[idx], candidate[idx - 1]];
  } else if (direction === 'down') {
    if (idx === baseQueue.length - 1) {
      return { nextQueue: [...baseQueue], moved: false };
    }
    candidate = [...baseQueue];
    [candidate[idx], candidate[idx + 1]] = [candidate[idx + 1], candidate[idx]];
  } else {
    if (canResearchTech(techId, unlockedTechIds)) {
      if (idx === 0) {
        return { nextQueue: [...baseQueue], moved: false };
      }
      candidate = [techId, ...baseQueue.filter((id) => id !== techId)];
    } else {
      candidate = buildEnqueuedResearchQueue(
        techId,
        baseQueue,
        unlockedTechIds,
        'prepend',
      ).nextQueue;
    }
  }

  // Verify topological validity & exact element preservation
  const validated = normalizeResearchQueue(
    candidate,
    unlockedTechIds,
    MAX_RESEARCH_QUEUE,
  );
  if (validated.length !== baseQueue.length) {
    return { nextQueue: [...baseQueue], moved: false };
  }

  const unchanged = validated.every((id, i) => id === baseQueue[i]);
  if (unchanged) {
    return { nextQueue: [...baseQueue], moved: false };
  }

  return { nextQueue: validated, moved: true };
}
