import type { ProliferatorTier, SemanticTone } from '@/types';
import type { BuildingId } from './buildings';

export type { ProliferatorTier };

export type ItemId =
  | 'iron_ore'
  | 'copper_ore'
  | 'stone_ore'
  | 'coal_ore'
  | 'silicon_ore'
  | 'titanium_ore'
  | 'fire_ice'
  | 'kimberlite_ore'
  | 'fractal_silicon'
  | 'optical_grating_crystal'
  | 'spiniform_stalagmite_crystal'
  | 'unipolar_magnet'
  | 'water'
  | 'crude_oil'
  | 'iron_ingot'
  | 'copper_ingot'
  | 'magnet'
  | 'stone_brick'
  | 'glass'
  | 'energetic_graphite'
  | 'steel'
  | 'high_purity_silicon'
  | 'crystal_silicon'
  | 'titanium_ingot'
  | 'diamond'
  | 'titanium_alloy'
  | 'refined_oil'
  | 'hydrogen'
  | 'deuterium'
  | 'gear'
  | 'magnetic_coil'
  | 'circuit_board'
  | 'engine'
  | 'plasma_exciter'
  | 'electric_motor'
  | 'electromagnetic_turbine'
  | 'super_magnetic_ring'
  | 'annihilation_constraint_sphere'
  | 'prism'
  | 'photon_combiner'
  | 'microcrystalline'
  | 'processor'
  | 'particle_broadband'
  | 'frame_material'
  | 'thruster'
  | 'reinforced_thruster'
  | 'logistics_bot'
  | 'logistics_drone'
  | 'logistics_vessel'
  | 'accumulator'
  | 'accumulator_full'
  | 'hydrogen_fuel_rod'
  | 'sulfuric_acid'
  | 'graphene'
  | 'plastic'
  | 'organic_crystal'
  | 'carbon_nanotube'
  | 'proliferator_mk1'
  | 'proliferator_mk2'
  | 'proliferator_mk3'
  | 'em_matrix'
  | 'energy_matrix'
  | 'structure_matrix'
  | 'information_matrix'
  | 'solar_sail'
  | 'deuteron_fuel_rod'
  | 'dyson_component'
  | 'small_carrier_rocket'
  | 'titanium_glass'
  | 'casimir_crystal'
  | 'plane_filter'
  | 'quantum_chip'
  | 'particle_container'
  | 'strange_matter'
  | 'graviton_lens'
  | 'space_warper'
  | 'gravity_matrix'
  | 'critical_photon'
  | 'antimatter'
  | 'antimatter_fuel_rod'
  | 'universe_matrix'
  // Manufactured buildings, belts & sorters (stored in dedicated building bag)
  | 'belt_mk1'
  | 'belt_mk2'
  | 'belt_mk3'
  | 'sorter_mk1'
  | 'sorter_mk2'
  | 'sorter_mk3'
  | 'sorter_mk4'
  | 'miner_mk1'
  | 'miner_mk2'
  | 'water_pump'
  | 'oil_extractor'
  | 'orbital_collector'
  | 'arc_smelter'
  | 'plane_smelter'
  | 'assembler_mk1'
  | 'assembler_mk2'
  | 'assembler_mk3'
  | 'oil_refinery'
  | 'chemical_plant'
  | 'chemical_plant_mk2'
  | 'particle_collider'
  | 'fractionator'
  | 'splitter'
  | 'spray_coater'
  | 'automatic_piler'
  | 'traffic_monitor'
  | 'underground_tunnel'
  | 'storage_mini'
  | 'storage_mk1'
  | 'storage_mk2'
  | 'fluid_tank'
  | 'planetary_logistics_station'
  | 'interstellar_logistics_station'
  | 'wind_turbine'
  | 'solar_panel'
  | 'geothermal_power_plant'
  | 'thermal_power_plant'
  | 'energy_exchanger'
  | 'mini_fusion_plant'
  | 'artificial_star'
  | 'matrix_lab'
  | 'matrix_lab_mk2'
  | 'em_rail_ejector'
  | 'ray_receiver'
  | 'vertical_launching_silo';

export type ItemCategory =
  | 'raw'
  | 'smelt'
  | 'fluid'
  | 'component'
  | 'chemical'
  | 'endgame'
  | 'building';

export type ItemState = 'solid' | 'fluid';

export interface ItemDef {
  id: ItemId;
  name: string;
  shortCode: string;
  category: ItemCategory;
  state: ItemState;
  tone: SemanticTone;
  /** Max items per inventory slot (DSP-style stack size: 100 or 200) */
  stackSize: number;
  /** Icon folder hint when rendered via GameIcon (defaults to 'item') */
  iconKind?: 'item' | 'building';
  /** Fuel consumption rate (/min) inside thermal_power_plant (+2.16 MW) */
  fuelBurnRatePerMin?: number;
  /** Proliferator spray tier (1..3) for proliferator_mk1..mk3 */
  proliferatorTier?: 1 | 2 | 3;
  /** Whether this item belongs to the core engineering building materials */
  isBuildingMaterial?: boolean;
}

export const BACKPACK_SLOT_LIMIT = 20;
export const BUILDING_BAG_SLOT_LIMIT = 24;
export const STORAGE_MINI_SLOTS = 4;
export const STORAGE_SLOTS_PER_STACK = 30;
export const STORAGE_MK2_SLOTS_PER_STACK = 60;
export const FLUID_TANK_SLOTS_PER_STACK = 50;

export function getStorageSlotsPerStack(buildingId: BuildingId): number {
  if (buildingId === 'storage_mini') return STORAGE_MINI_SLOTS;
  if (buildingId === 'storage_mk2') return STORAGE_MK2_SLOTS_PER_STACK;
  if (buildingId === 'fluid_tank') return FLUID_TANK_SLOTS_PER_STACK;
  return STORAGE_SLOTS_PER_STACK;
}

export const ITEMS_LIST: ItemDef[] = [
  // Raw resources
  {
    id: 'iron_ore',
    name: '铁矿',
    shortCode: 'FE',
    category: 'raw',
    state: 'solid',
    tone: 'blue',
    stackSize: 100,
  },
  {
    id: 'copper_ore',
    name: '铜矿',
    shortCode: 'CU',
    category: 'raw',
    state: 'solid',
    tone: 'orange',
    stackSize: 100,
  },
  {
    id: 'stone_ore',
    name: '石矿',
    shortCode: 'ST',
    category: 'raw',
    state: 'solid',
    tone: 'muted',
    stackSize: 100,
  },
  {
    id: 'coal_ore',
    name: '煤矿',
    shortCode: 'CO',
    category: 'raw',
    state: 'solid',
    tone: 'muted',
    stackSize: 100,
    fuelBurnRatePerMin: 30,
  },
  {
    id: 'silicon_ore',
    name: '硅石',
    shortCode: 'SI',
    category: 'raw',
    state: 'solid',
    tone: 'teal',
    stackSize: 100,
  },
  {
    id: 'titanium_ore',
    name: '钛石',
    shortCode: 'TI',
    category: 'raw',
    state: 'solid',
    tone: 'blue',
    stackSize: 100,
  },
  {
    id: 'fire_ice',
    name: '可燃冰',
    shortCode: 'ICE',
    category: 'raw',
    state: 'solid',
    tone: 'blue',
    stackSize: 100,
  },
  {
    id: 'kimberlite_ore',
    name: '金伯利矿石',
    shortCode: 'KMB',
    category: 'raw',
    state: 'solid',
    tone: 'purple',
    stackSize: 100,
  },
  {
    id: 'fractal_silicon',
    name: '分形硅石',
    shortCode: 'FSI',
    category: 'raw',
    state: 'solid',
    tone: 'teal',
    stackSize: 100,
  },
  {
    id: 'optical_grating_crystal',
    name: '光栅石',
    shortCode: 'OGC',
    category: 'raw',
    state: 'solid',
    tone: 'purple',
    stackSize: 100,
  },
  {
    id: 'spiniform_stalagmite_crystal',
    name: '刺笋结晶',
    shortCode: 'SSC',
    category: 'raw',
    state: 'solid',
    tone: 'teal',
    stackSize: 100,
  },
  {
    id: 'unipolar_magnet',
    name: '单极磁石',
    shortCode: 'UPM',
    category: 'raw',
    state: 'solid',
    tone: 'purple',
    stackSize: 100,
  },
  {
    id: 'water',
    name: '水',
    shortCode: 'H2O',
    category: 'raw',
    state: 'fluid',
    tone: 'blue',
    stackSize: 100,
  },
  {
    id: 'crude_oil',
    name: '原油',
    shortCode: 'OIL',
    category: 'raw',
    state: 'fluid',
    tone: 'orange',
    stackSize: 100,
    fuelBurnRatePerMin: 20,
  },

  // Primary smelting
  {
    id: 'iron_ingot',
    name: '铁块',
    shortCode: 'ING',
    category: 'smelt',
    state: 'solid',
    tone: 'blue',
    stackSize: 100,
    isBuildingMaterial: true,
  },
  {
    id: 'copper_ingot',
    name: '铜块',
    shortCode: 'CUI',
    category: 'smelt',
    state: 'solid',
    tone: 'orange',
    stackSize: 100,
    isBuildingMaterial: true,
  },
  {
    id: 'magnet',
    name: '磁铁',
    shortCode: 'MAG',
    category: 'smelt',
    state: 'solid',
    tone: 'teal',
    stackSize: 100,
  },
  {
    id: 'stone_brick',
    name: '石材',
    shortCode: 'BRK',
    category: 'smelt',
    state: 'solid',
    tone: 'muted',
    stackSize: 100,
    isBuildingMaterial: true,
  },
  {
    id: 'glass',
    name: '玻璃',
    shortCode: 'GLS',
    category: 'smelt',
    state: 'solid',
    tone: 'blue',
    stackSize: 100,
  },
  {
    id: 'energetic_graphite',
    name: '高能石墨',
    shortCode: 'GRP',
    category: 'smelt',
    state: 'solid',
    tone: 'orange',
    stackSize: 100,
    fuelBurnRatePerMin: 12,
  },
  {
    id: 'steel',
    name: '钢材',
    shortCode: 'STL',
    category: 'smelt',
    state: 'solid',
    tone: 'muted',
    stackSize: 100,
    isBuildingMaterial: true,
  },
  {
    id: 'high_purity_silicon',
    name: '高纯硅块',
    shortCode: 'HPS',
    category: 'smelt',
    state: 'solid',
    tone: 'teal',
    stackSize: 100,
    isBuildingMaterial: true,
  },
  {
    id: 'crystal_silicon',
    name: '晶格硅',
    shortCode: 'CSI',
    category: 'smelt',
    state: 'solid',
    tone: 'teal',
    stackSize: 100,
  },
  {
    id: 'titanium_ingot',
    name: '钛块',
    shortCode: 'TII',
    category: 'smelt',
    state: 'solid',
    tone: 'blue',
    stackSize: 100,
    isBuildingMaterial: true,
  },
  {
    id: 'diamond',
    name: '金刚石',
    shortCode: 'DIA',
    category: 'smelt',
    state: 'solid',
    tone: 'blue',
    stackSize: 100,
  },
  {
    id: 'titanium_alloy',
    name: '钛合金',
    shortCode: 'TAL',
    category: 'smelt',
    state: 'solid',
    tone: 'purple',
    stackSize: 100,
    isBuildingMaterial: true,
  },

  // Refined fluids
  {
    id: 'refined_oil',
    name: '精炼油',
    shortCode: 'REF',
    category: 'fluid',
    state: 'fluid',
    tone: 'orange',
    stackSize: 100,
    fuelBurnRatePerMin: 18,
  },
  {
    id: 'hydrogen',
    name: '氢',
    shortCode: 'H2',
    category: 'fluid',
    state: 'fluid',
    tone: 'blue',
    stackSize: 100,
    fuelBurnRatePerMin: 9,
  },
  {
    id: 'deuterium',
    name: '重氢',
    shortCode: 'D2',
    category: 'fluid',
    state: 'fluid',
    tone: 'purple',
    stackSize: 100,
  },

  // Industrial components
  {
    id: 'gear',
    name: '齿轮',
    shortCode: 'GER',
    category: 'component',
    state: 'solid',
    tone: 'teal',
    stackSize: 100,
    isBuildingMaterial: true,
  },
  {
    id: 'magnetic_coil',
    name: '磁线圈',
    shortCode: 'COL',
    category: 'component',
    state: 'solid',
    tone: 'orange',
    stackSize: 100,
    isBuildingMaterial: true,
  },
  {
    id: 'circuit_board',
    name: '电路板',
    shortCode: 'PCB',
    category: 'component',
    state: 'solid',
    tone: 'teal',
    stackSize: 200,
    isBuildingMaterial: true,
  },
  {
    id: 'engine',
    name: '引擎',
    shortCode: 'ENG',
    category: 'component',
    state: 'solid',
    tone: 'orange',
    stackSize: 100,
  },
  {
    id: 'plasma_exciter',
    name: '电浆激发器',
    shortCode: 'PEX',
    category: 'component',
    state: 'solid',
    tone: 'blue',
    stackSize: 100,
  },
  {
    id: 'electric_motor',
    name: '电动机',
    shortCode: 'MTR',
    category: 'component',
    state: 'solid',
    tone: 'orange',
    stackSize: 100,
  },
  {
    id: 'electromagnetic_turbine',
    name: '电磁涡轮',
    shortCode: 'TRB',
    category: 'component',
    state: 'solid',
    tone: 'teal',
    stackSize: 100,
  },
  {
    id: 'super_magnetic_ring',
    name: '超级磁场环',
    shortCode: 'SMR',
    category: 'component',
    state: 'solid',
    tone: 'blue',
    stackSize: 100,
    isBuildingMaterial: true,
  },
  {
    id: 'annihilation_constraint_sphere',
    name: '湮灭约束球',
    shortCode: 'ACS',
    category: 'component',
    state: 'solid',
    tone: 'purple',
    stackSize: 50,
  },
  {
    id: 'prism',
    name: '棱镜',
    shortCode: 'PRM',
    category: 'component',
    state: 'solid',
    tone: 'blue',
    stackSize: 100,
  },
  {
    id: 'photon_combiner',
    name: '光子合并器',
    shortCode: 'PHT',
    category: 'component',
    state: 'solid',
    tone: 'purple',
    stackSize: 100,
  },
  {
    id: 'microcrystalline',
    name: '微晶元件',
    shortCode: 'MCR',
    category: 'component',
    state: 'solid',
    tone: 'teal',
    stackSize: 200,
  },
  {
    id: 'processor',
    name: '处理器',
    shortCode: 'CPU',
    category: 'component',
    state: 'solid',
    tone: 'purple',
    stackSize: 200,
    isBuildingMaterial: true,
  },
  {
    id: 'particle_broadband',
    name: '粒子宽带',
    shortCode: 'PBB',
    category: 'component',
    state: 'solid',
    tone: 'purple',
    stackSize: 100,
  },
  {
    id: 'frame_material',
    name: '框架材料',
    shortCode: 'FRM',
    category: 'component',
    state: 'solid',
    tone: 'blue',
    stackSize: 100,
  },
  {
    id: 'thruster',
    name: '推进器',
    shortCode: 'THR',
    category: 'component',
    state: 'solid',
    tone: 'orange',
    stackSize: 100,
  },
  {
    id: 'reinforced_thruster',
    name: '加力推进器',
    shortCode: 'RTH',
    category: 'component',
    state: 'solid',
    tone: 'blue',
    stackSize: 100,
  },
  {
    id: 'logistics_bot',
    name: '配送运输机',
    shortCode: 'BOT',
    category: 'component',
    state: 'solid',
    tone: 'teal',
    stackSize: 100,
  },
  {
    id: 'logistics_drone',
    name: '物流运输机',
    shortCode: 'DRN',
    category: 'component',
    state: 'solid',
    tone: 'teal',
    stackSize: 100,
  },
  {
    id: 'logistics_vessel',
    name: '星际物流运输船',
    shortCode: 'VSL',
    category: 'component',
    state: 'solid',
    tone: 'purple',
    stackSize: 50,
  },
  {
    id: 'accumulator',
    name: '蓄电器',
    shortCode: 'ACC',
    category: 'component',
    state: 'solid',
    tone: 'muted',
    stackSize: 50,
    isBuildingMaterial: true,
  },
  {
    id: 'accumulator_full',
    name: '满蓄电器',
    shortCode: 'ACF',
    category: 'component',
    state: 'solid',
    tone: 'teal',
    stackSize: 50,
  },
  {
    id: 'hydrogen_fuel_rod',
    name: '氢燃料棒',
    shortCode: 'HFR',
    category: 'component',
    state: 'solid',
    tone: 'blue',
    stackSize: 100,
    fuelBurnRatePerMin: 1.5,
  },

  // Chemicals
  {
    id: 'sulfuric_acid',
    name: '硫酸',
    shortCode: 'ACD',
    category: 'chemical',
    state: 'fluid',
    tone: 'orange',
    stackSize: 100,
  },
  {
    id: 'graphene',
    name: '石墨烯',
    shortCode: 'GPH',
    category: 'chemical',
    state: 'solid',
    tone: 'teal',
    stackSize: 100,
  },
  {
    id: 'plastic',
    name: '塑料',
    shortCode: 'PLS',
    category: 'chemical',
    state: 'solid',
    tone: 'muted',
    stackSize: 100,
  },
  {
    id: 'organic_crystal',
    name: '有机晶体',
    shortCode: 'ORG',
    category: 'chemical',
    state: 'solid',
    tone: 'orange',
    stackSize: 100,
  },
  {
    id: 'carbon_nanotube',
    name: '碳纳米管',
    shortCode: 'CNT',
    category: 'chemical',
    state: 'solid',
    tone: 'teal',
    stackSize: 100,
  },
  {
    id: 'proliferator_mk1',
    name: '增产剂 Mk.I',
    shortCode: 'PR1',
    category: 'chemical',
    state: 'solid',
    tone: 'orange',
    stackSize: 200,
    proliferatorTier: 1,
  },
  {
    id: 'proliferator_mk2',
    name: '增产剂 Mk.II',
    shortCode: 'PR2',
    category: 'chemical',
    state: 'solid',
    tone: 'teal',
    stackSize: 200,
    proliferatorTier: 2,
  },
  {
    id: 'proliferator_mk3',
    name: '增产剂 Mk.III',
    shortCode: 'PR3',
    category: 'chemical',
    state: 'solid',
    tone: 'blue',
    stackSize: 200,
    proliferatorTier: 3,
  },

  // Research & Endgame
  {
    id: 'em_matrix',
    name: '电磁矩阵',
    shortCode: 'BLU',
    category: 'endgame',
    state: 'solid',
    tone: 'blue',
    stackSize: 200,
  },
  {
    id: 'energy_matrix',
    name: '能量矩阵',
    shortCode: 'RED',
    category: 'endgame',
    state: 'solid',
    tone: 'red',
    stackSize: 200,
  },
  {
    id: 'structure_matrix',
    name: '结构矩阵',
    shortCode: 'YLW',
    category: 'endgame',
    state: 'solid',
    tone: 'orange',
    stackSize: 200,
  },
  {
    id: 'information_matrix',
    name: '信息矩阵',
    shortCode: 'PRP',
    category: 'endgame',
    state: 'solid',
    tone: 'purple',
    stackSize: 200,
  },
  {
    id: 'solar_sail',
    name: '太阳帆',
    shortCode: 'SAL',
    category: 'endgame',
    state: 'solid',
    tone: 'orange',
    stackSize: 100,
  },
  {
    id: 'deuteron_fuel_rod',
    name: '氘核燃料棒',
    shortCode: 'DFR',
    category: 'endgame',
    state: 'solid',
    tone: 'blue',
    stackSize: 100,
  },
  {
    id: 'dyson_component',
    name: '戴森球组件',
    shortCode: 'DSC',
    category: 'endgame',
    state: 'solid',
    tone: 'purple',
    stackSize: 100,
  },
  {
    id: 'small_carrier_rocket',
    name: '小型运载火箭',
    shortCode: 'RKT',
    category: 'endgame',
    state: 'solid',
    tone: 'orange',
    stackSize: 50,
  },

  // V3 Quantum & High-tier Components (7)
  {
    id: 'titanium_glass',
    name: '钛化玻璃',
    shortCode: 'TGL',
    category: 'component',
    state: 'solid',
    tone: 'blue',
    stackSize: 100,
    isBuildingMaterial: true,
  },
  {
    id: 'casimir_crystal',
    name: '卡西米尔晶体',
    shortCode: 'CAS',
    category: 'component',
    state: 'solid',
    tone: 'purple',
    stackSize: 100,
  },
  {
    id: 'plane_filter',
    name: '位面过滤器',
    shortCode: 'PFL',
    category: 'component',
    state: 'solid',
    tone: 'teal',
    stackSize: 100,
  },
  {
    id: 'quantum_chip',
    name: '量子芯片',
    shortCode: 'QCP',
    category: 'component',
    state: 'solid',
    tone: 'purple',
    stackSize: 200,
    isBuildingMaterial: true,
  },
  {
    id: 'particle_container',
    name: '粒子容器',
    shortCode: 'PCT',
    category: 'component',
    state: 'solid',
    tone: 'orange',
    stackSize: 100,
  },
  {
    id: 'strange_matter',
    name: '奇异物质',
    shortCode: 'STRM',
    category: 'component',
    state: 'solid',
    tone: 'teal',
    stackSize: 100,
    isBuildingMaterial: true,
  },
  {
    id: 'graviton_lens',
    name: '引力透镜',
    shortCode: 'LEN',
    category: 'component',
    state: 'solid',
    tone: 'teal',
    stackSize: 100,
  },
  {
    id: 'space_warper',
    name: '空间翘曲器',
    shortCode: 'WRP',
    category: 'endgame',
    state: 'solid',
    tone: 'purple',
    stackSize: 200,
  },

  // V3 High-energy Mass-energy & Six-color Endgame (5)
  {
    id: 'gravity_matrix',
    name: '引力矩阵',
    shortCode: 'GRN',
    category: 'endgame',
    state: 'solid',
    tone: 'teal',
    stackSize: 200,
  },
  {
    id: 'critical_photon',
    name: '临界光子',
    shortCode: 'CPH',
    category: 'endgame',
    state: 'solid',
    tone: 'orange',
    stackSize: 100,
  },
  {
    id: 'antimatter',
    name: '反物质',
    shortCode: 'ANT',
    category: 'endgame',
    state: 'solid',
    tone: 'red',
    stackSize: 100,
  },
  {
    id: 'antimatter_fuel_rod',
    name: '反物质燃料棒',
    shortCode: 'AFR',
    category: 'endgame',
    state: 'solid',
    tone: 'red',
    stackSize: 50,
  },
  {
    id: 'universe_matrix',
    name: '宇宙矩阵',
    shortCode: 'WHT',
    category: 'endgame',
    state: 'solid',
    tone: 'blue',
    stackSize: 200,
  },

  // Manufactured Buildings, Belts & Sorters (dedicated building bag)
  {
    id: 'belt_mk1',
    name: '黄带 Mk.I',
    shortCode: 'B1',
    category: 'building',
    state: 'solid',
    tone: 'orange',
    stackSize: 300,
    iconKind: 'building',
  },
  {
    id: 'belt_mk2',
    name: '绿带 Mk.II',
    shortCode: 'B2',
    category: 'building',
    state: 'solid',
    tone: 'teal',
    stackSize: 300,
    iconKind: 'building',
  },
  {
    id: 'belt_mk3',
    name: '蓝带 Mk.III',
    shortCode: 'B3',
    category: 'building',
    state: 'solid',
    tone: 'blue',
    stackSize: 300,
    iconKind: 'building',
  },
  {
    id: 'sorter_mk1',
    name: '分拣器 Mk.I',
    shortCode: '爪I',
    category: 'building',
    state: 'solid',
    tone: 'orange',
    stackSize: 100,
    iconKind: 'building',
  },
  {
    id: 'sorter_mk2',
    name: '高速分拣器 Mk.II',
    shortCode: '爪II',
    category: 'building',
    state: 'solid',
    tone: 'teal',
    stackSize: 100,
    iconKind: 'building',
  },
  {
    id: 'sorter_mk3',
    name: '极速分拣器 Mk.III',
    shortCode: '爪III',
    category: 'building',
    state: 'solid',
    tone: 'blue',
    stackSize: 100,
    iconKind: 'building',
  },
  {
    id: 'sorter_mk4',
    name: '集装分拣器 Mk.IV',
    shortCode: '爪IV',
    category: 'building',
    state: 'solid',
    tone: 'purple',
    stackSize: 100,
    iconKind: 'building',
  },
  {
    id: 'miner_mk1',
    name: '采矿机 Mk.I',
    shortCode: 'MIN',
    category: 'building',
    state: 'solid',
    tone: 'blue',
    stackSize: 50,
    iconKind: 'building',
  },
  {
    id: 'miner_mk2',
    name: '大型采矿机',
    shortCode: 'MN2',
    category: 'building',
    state: 'solid',
    tone: 'blue',
    stackSize: 20,
    iconKind: 'building',
  },
  {
    id: 'water_pump',
    name: '抽水站',
    shortCode: 'PMP',
    category: 'building',
    state: 'solid',
    tone: 'blue',
    stackSize: 30,
    iconKind: 'building',
  },
  {
    id: 'oil_extractor',
    name: '原油萃取站',
    shortCode: 'OIL',
    category: 'building',
    state: 'solid',
    tone: 'orange',
    stackSize: 20,
    iconKind: 'building',
  },
  {
    id: 'orbital_collector',
    name: '轨道采集器',
    shortCode: 'ORB',
    category: 'building',
    state: 'solid',
    tone: 'purple',
    stackSize: 10,
    iconKind: 'building',
  },
  {
    id: 'arc_smelter',
    name: '电弧熔炉',
    shortCode: 'SML',
    category: 'building',
    state: 'solid',
    tone: 'orange',
    stackSize: 50,
    iconKind: 'building',
  },
  {
    id: 'plane_smelter',
    name: '位面熔炉',
    shortCode: 'PSM',
    category: 'building',
    state: 'solid',
    tone: 'purple',
    stackSize: 30,
    iconKind: 'building',
  },
  {
    id: 'assembler_mk1',
    name: '制造台 Mk.I',
    shortCode: 'AS1',
    category: 'building',
    state: 'solid',
    tone: 'teal',
    stackSize: 50,
    iconKind: 'building',
  },
  {
    id: 'assembler_mk2',
    name: '制造台 Mk.II',
    shortCode: 'AS2',
    category: 'building',
    state: 'solid',
    tone: 'blue',
    stackSize: 50,
    iconKind: 'building',
  },
  {
    id: 'assembler_mk3',
    name: '制造台 Mk.III',
    shortCode: 'AS3',
    category: 'building',
    state: 'solid',
    tone: 'purple',
    stackSize: 50,
    iconKind: 'building',
  },
  {
    id: 'oil_refinery',
    name: '原油精炼厂',
    shortCode: 'REF',
    category: 'building',
    state: 'solid',
    tone: 'orange',
    stackSize: 30,
    iconKind: 'building',
  },
  {
    id: 'chemical_plant',
    name: '化工厂',
    shortCode: 'CHM',
    category: 'building',
    state: 'solid',
    tone: 'purple',
    stackSize: 30,
    iconKind: 'building',
  },
  {
    id: 'chemical_plant_mk2',
    name: '量子化工厂',
    shortCode: 'CH2',
    category: 'building',
    state: 'solid',
    tone: 'purple',
    stackSize: 30,
    iconKind: 'building',
  },
  {
    id: 'particle_collider',
    name: '微型粒子对撞机',
    shortCode: 'COL',
    category: 'building',
    state: 'solid',
    tone: 'purple',
    stackSize: 20,
    iconKind: 'building',
  },
  {
    id: 'fractionator',
    name: '分馏塔',
    shortCode: 'FRC',
    category: 'building',
    state: 'solid',
    tone: 'teal',
    stackSize: 30,
    iconKind: 'building',
  },
  {
    id: 'splitter',
    name: '四向分流器',
    shortCode: 'SPL',
    category: 'building',
    state: 'solid',
    tone: 'blue',
    stackSize: 50,
    iconKind: 'building',
  },
  {
    id: 'spray_coater',
    name: '喷涂机',
    shortCode: 'SPR',
    category: 'building',
    state: 'solid',
    tone: 'purple',
    stackSize: 50,
    iconKind: 'building',
  },
  {
    id: 'automatic_piler',
    name: '自动集装机',
    shortCode: 'PIL',
    category: 'building',
    state: 'solid',
    tone: 'teal',
    stackSize: 50,
    iconKind: 'building',
  },
  {
    id: 'traffic_monitor',
    name: '流速监测器',
    shortCode: 'MON',
    category: 'building',
    state: 'solid',
    tone: 'orange',
    stackSize: 50,
    iconKind: 'building',
  },
  {
    id: 'underground_tunnel',
    name: '地下隧道',
    shortCode: 'TUN',
    category: 'building',
    state: 'solid',
    tone: 'blue',
    stackSize: 50,
    iconKind: 'building',
  },
  {
    id: 'storage_mini',
    name: '小储仓',
    shortCode: 'STS',
    category: 'building',
    state: 'solid',
    tone: 'blue',
    stackSize: 50,
    iconKind: 'building',
  },
  {
    id: 'storage_mk1',
    name: '储物仓 / 缓冲罐',
    shortCode: 'STR',
    category: 'building',
    state: 'solid',
    tone: 'blue',
    stackSize: 50,
    iconKind: 'building',
  },
  {
    id: 'storage_mk2',
    name: '大型储物仓',
    shortCode: 'ST2',
    category: 'building',
    state: 'solid',
    tone: 'teal',
    stackSize: 30,
    iconKind: 'building',
  },
  {
    id: 'fluid_tank',
    name: '储液罐',
    shortCode: 'TNK',
    category: 'building',
    state: 'solid',
    tone: 'blue',
    stackSize: 30,
    iconKind: 'building',
  },
  {
    id: 'planetary_logistics_station',
    name: '行星内物流站',
    shortCode: 'PLS',
    category: 'building',
    state: 'solid',
    tone: 'teal',
    stackSize: 10,
    iconKind: 'building',
  },
  {
    id: 'interstellar_logistics_station',
    name: '星际物流站',
    shortCode: 'ILS',
    category: 'building',
    state: 'solid',
    tone: 'purple',
    stackSize: 10,
    iconKind: 'building',
  },
  {
    id: 'wind_turbine',
    name: '风力涡轮机',
    shortCode: 'WND',
    category: 'building',
    state: 'solid',
    tone: 'teal',
    stackSize: 50,
    iconKind: 'building',
  },
  {
    id: 'solar_panel',
    name: '太阳能板',
    shortCode: 'SOL',
    category: 'building',
    state: 'solid',
    tone: 'blue',
    stackSize: 50,
    iconKind: 'building',
  },
  {
    id: 'geothermal_power_plant',
    name: '地热发电站',
    shortCode: 'GEO',
    category: 'building',
    state: 'solid',
    tone: 'orange',
    stackSize: 20,
    iconKind: 'building',
  },
  {
    id: 'thermal_power_plant',
    name: '火力发电厂',
    shortCode: 'THM',
    category: 'building',
    state: 'solid',
    tone: 'orange',
    stackSize: 30,
    iconKind: 'building',
  },
  {
    id: 'energy_exchanger',
    name: '能量枢纽',
    shortCode: 'EXC',
    category: 'building',
    state: 'solid',
    tone: 'purple',
    stackSize: 10,
    iconKind: 'building',
  },
  {
    id: 'mini_fusion_plant',
    name: '微型聚变发电站',
    shortCode: 'FUS',
    category: 'building',
    state: 'solid',
    tone: 'teal',
    stackSize: 20,
    iconKind: 'building',
  },
  {
    id: 'artificial_star',
    name: '人造恒星',
    shortCode: 'SUN',
    category: 'building',
    state: 'solid',
    tone: 'red',
    stackSize: 10,
    iconKind: 'building',
  },
  {
    id: 'matrix_lab',
    name: '矩阵研究站',
    shortCode: 'LAB',
    category: 'building',
    state: 'solid',
    tone: 'blue',
    stackSize: 50,
    iconKind: 'building',
  },
  {
    id: 'matrix_lab_mk2',
    name: '自演化研究站',
    shortCode: 'LB2',
    category: 'building',
    state: 'solid',
    tone: 'purple',
    stackSize: 30,
    iconKind: 'building',
  },
  {
    id: 'em_rail_ejector',
    name: '电磁轨道弹射器',
    shortCode: 'EMR',
    category: 'building',
    state: 'solid',
    tone: 'orange',
    stackSize: 20,
    iconKind: 'building',
  },
  {
    id: 'ray_receiver',
    name: '射线接收站',
    shortCode: 'RAY',
    category: 'building',
    state: 'solid',
    tone: 'purple',
    stackSize: 20,
    iconKind: 'building',
  },
  {
    id: 'vertical_launching_silo',
    name: '垂直发射井',
    shortCode: 'SLO',
    category: 'building',
    state: 'solid',
    tone: 'orange',
    stackSize: 10,
    iconKind: 'building',
  },
];

export const ITEMS_BY_ID: Record<ItemId, ItemDef> = Object.fromEntries(
  ITEMS_LIST.map((item) => [item.id, item]),
) as Record<ItemId, ItemDef>;

export const BUILDING_MATERIAL_IDS = [
  'iron_ingot',
  'copper_ingot',
  'stone_brick',
  'gear',
  'magnetic_coil',
  'circuit_board',
  'steel',
  'high_purity_silicon',
  'titanium_ingot',
  'titanium_alloy',
  'processor',
  'super_magnetic_ring',
  'accumulator',
  'titanium_glass',
  'quantum_chip',
  'strange_matter',
] as const;

export type BuildingMaterialId = (typeof BUILDING_MATERIAL_IDS)[number];

export type MaterialPool = Record<BuildingMaterialId, number>;

export const STARTER_MATERIALS: MaterialPool = {
  iron_ingot: 64,
  copper_ingot: 32,
  stone_brick: 24,
  gear: 20,
  magnetic_coil: 22,
  circuit_board: 18,
  steel: 0,
  high_purity_silicon: 0,
  titanium_ingot: 0,
  titanium_alloy: 0,
  processor: 0,
  super_magnetic_ring: 0,
  accumulator: 0,
  titanium_glass: 0,
  quantum_chip: 0,
  strange_matter: 0,
};

/** Starter finished buildings & logistics gear placed in the dedicated building bag */
export const STARTER_BUILDINGS: Partial<Record<ItemId, number>> = {
  belt_mk1: 40,
  sorter_mk1: 20,
  miner_mk1: 2,
  arc_smelter: 4,
  assembler_mk1: 3,
  wind_turbine: 4,
  storage_mk1: 2,
  matrix_lab: 1,
};

export const THERMAL_FUEL_IDS: ItemId[] = [
  'coal_ore',
  'energetic_graphite',
  'crude_oil',
  'refined_oil',
  'hydrogen',
  'hydrogen_fuel_rod',
];

export const SOLID_ORE_IDS: ItemId[] = [
  'iron_ore',
  'copper_ore',
  'stone_ore',
  'coal_ore',
  'silicon_ore',
  'titanium_ore',
  'fire_ice',
  'kimberlite_ore',
  'fractal_silicon',
  'optical_grating_crystal',
  'spiniform_stalagmite_crystal',
  'unipolar_magnet',
];

export const MINABLE_SOLID_VEIN_IDS: readonly ItemId[] = [
  ...SOLID_ORE_IDS,
  'organic_crystal',
] as const;

export const PUMPABLE_FLUID_VEIN_IDS: readonly ItemId[] = [
  'water',
  'sulfuric_acid',
] as const;

const MINABLE_SOLID_VEIN_SET = new Set<ItemId>(MINABLE_SOLID_VEIN_IDS);
const PUMPABLE_FLUID_VEIN_SET = new Set<ItemId>(PUMPABLE_FLUID_VEIN_IDS);

export function isMinableSolidVein(itemId: ItemId): boolean {
  return MINABLE_SOLID_VEIN_SET.has(itemId);
}

export function isPumpableFluidVein(itemId: ItemId): boolean {
  return PUMPABLE_FLUID_VEIN_SET.has(itemId);
}

export interface ProliferatorSpec {
  tier: 1 | 2 | 3;
  itemId: ItemId;
  points: number;
  baseCharges: number;
  extraBonus: number;
  speedBonus: number;
  powerMultiplier: number;
}

export const PROLIFERATOR_SPECS: Record<1 | 2 | 3, ProliferatorSpec> = {
  1: {
    tier: 1,
    itemId: 'proliferator_mk1',
    points: 1,
    baseCharges: 12,
    extraBonus: 0.125,
    speedBonus: 0.25,
    powerMultiplier: 1.3,
  },
  2: {
    tier: 2,
    itemId: 'proliferator_mk2',
    points: 2,
    baseCharges: 24,
    extraBonus: 0.2,
    speedBonus: 0.5,
    powerMultiplier: 1.7,
  },
  3: {
    tier: 3,
    itemId: 'proliferator_mk3',
    points: 4,
    baseCharges: 60,
    extraBonus: 0.25,
    speedBonus: 1.0,
    powerMultiplier: 2.5,
  },
};

export function getProliferatorTierForItem(
  itemId?: ItemId | null,
): 1 | 2 | 3 | null {
  if (!itemId) return null;
  return ITEMS_BY_ID[itemId]?.proliferatorTier ?? null;
}

export function sprayPointsToTier(avgPoints: number): ProliferatorTier {
  if (!Number.isFinite(avgPoints)) return 0;
  if (avgPoints >= 3.5) return 3;
  if (avgPoints >= 1.75) return 2;
  if (avgPoints >= 0.75) return 1;
  return 0;
}

export function tierToSprayPoints(tier: ProliferatorTier): number {
  switch (tier) {
    case 3:
      return 4;
    case 2:
      return 2;
    case 1:
      return 1;
    default:
      return 0;
  }
}

export function isFluidItem(itemId: ItemId): boolean {
  return ITEMS_BY_ID[itemId]?.state === 'fluid';
}

export function isBuildingMaterial(itemId: ItemId): itemId is BuildingMaterialId {
  return Boolean(ITEMS_BY_ID[itemId]?.isBuildingMaterial);
}

export function isBuildingItem(itemId: ItemId): boolean {
  return ITEMS_BY_ID[itemId]?.category === 'building';
}

export function isLogisticsCarrierItem(itemId: ItemId): boolean {
  return (
    itemId === 'logistics_bot' ||
    itemId === 'logistics_drone' ||
    itemId === 'logistics_vessel'
  );
}

/**
 * Additional non-MaterialPool components consumed in building or belt buildCost
 * (kept separate from BUILDING_MATERIAL_IDS to preserve the 16-item MaterialPool contract).
 */
export const EXTRA_CONSTRUCTION_MATERIAL_IDS: readonly ItemId[] = [
  'glass',
  'engine',
  'plasma_exciter',
  'annihilation_constraint_sphere',
  'accumulator_full',
  'photon_combiner',
  'electric_motor',
  'electromagnetic_turbine',
  'graphene',
  'carbon_nanotube',
  'reinforced_thruster',
  'frame_material',
] as const;

const EXTRA_CONSTRUCTION_MATERIAL_SET = new Set<ItemId>(
  EXTRA_CONSTRUCTION_MATERIAL_IDS,
);

export function isConstructionMaterial(itemId: ItemId): boolean {
  return isBuildingMaterial(itemId) || EXTRA_CONSTRUCTION_MATERIAL_SET.has(itemId);
}

export function isThermalFuel(itemId: ItemId): boolean {
  return ITEMS_BY_ID[itemId]?.fuelBurnRatePerMin !== undefined;
}

export const RESEARCH_MATRIX_IDS: readonly ItemId[] = [
  'em_matrix',
  'energy_matrix',
  'structure_matrix',
  'information_matrix',
  'gravity_matrix',
  'universe_matrix',
] as const;

const RESEARCH_MATRIX_SET = new Set<ItemId>(RESEARCH_MATRIX_IDS);

export function isResearchMatrix(itemId: ItemId): boolean {
  return RESEARCH_MATRIX_SET.has(itemId);
}

export function getItemStackSize(itemId: ItemId): number {
  return ITEMS_BY_ID[itemId]?.stackSize ?? 100;
}

export function calcItemSlots(itemId: ItemId, amount: number): number {
  if (!Number.isFinite(amount) || amount <= 0.0001) return 0;
  return Math.ceil(amount / getItemStackSize(itemId));
}

export function calcInventoryUsedSlots(
  inventory: Partial<Record<ItemId, number>>,
): number {
  let slots = 0;
  for (const [id, qty] of Object.entries(inventory)) {
    if (typeof qty === 'number' && qty > 0.0001) {
      slots += calcItemSlots(id as ItemId, qty);
    }
  }
  return slots;
}

export function calcMaterialBackpackUsedSlots(
  inventory: Partial<Record<ItemId, number>>,
): number {
  let slots = 0;
  for (const [id, qty] of Object.entries(inventory)) {
    if (
      typeof qty === 'number' &&
      qty > 0.0001 &&
      !isBuildingItem(id as ItemId)
    ) {
      slots += calcItemSlots(id as ItemId, qty);
    }
  }
  return slots;
}

export function calcBuildingBagUsedSlots(
  inventory: Partial<Record<ItemId, number>>,
): number {
  let slots = 0;
  for (const [id, qty] of Object.entries(inventory)) {
    if (
      typeof qty === 'number' &&
      qty > 0.0001 &&
      isBuildingItem(id as ItemId)
    ) {
      slots += calcItemSlots(id as ItemId, qty);
    }
  }
  return slots;
}

/**
 * Maximum additional units of `itemId` that can fit within `slotLimit` slots,
 * taking into account both remaining space in the current partial stack and empty slots.
 */
export function calcSlotHeadroom(
  inventory: Partial<Record<ItemId, number>>,
  itemId: ItemId,
  slotLimit: number,
): number {
  const stackSize = getItemStackSize(itemId);
  const current = Math.max(0, inventory[itemId] ?? 0);
  const usedSlots = calcInventoryUsedSlots(inventory);

  let partialSpace = 0;
  if (current > 0.0001) {
    const itemSlots = Math.ceil(current / stackSize);
    partialSpace = Math.max(0, itemSlots * stackSize - current);
  }

  const freeSlots = Math.max(0, slotLimit - usedSlots);
  return partialSpace + freeSlots * stackSize;
}

/**
 * Partitioned player-inventory headroom:
 * - Material items (`!isBuildingItem`) consume `materialSlotLimit`.
 * - Building/belt/sorter items (`isBuildingItem`) consume `buildingSlotLimit`.
 */
export function calcPartitionedSlotHeadroom(
  inventory: Partial<Record<ItemId, number>>,
  itemId: ItemId,
  materialSlotLimit: number,
  buildingSlotLimit: number,
): number {
  const isBld = isBuildingItem(itemId);
  const slotLimit = isBld ? buildingSlotLimit : materialSlotLimit;
  const stackSize = getItemStackSize(itemId);
  const current = Math.max(0, inventory[itemId] ?? 0);
  const usedSlots = isBld
    ? calcBuildingBagUsedSlots(inventory)
    : calcMaterialBackpackUsedSlots(inventory);

  let partialSpace = 0;
  if (current > 0.0001) {
    const itemSlots = Math.ceil(current / stackSize);
    partialSpace = Math.max(0, itemSlots * stackSize - current);
  }

  const freeSlots = Math.max(0, slotLimit - usedSlots);
  return partialSpace + freeSlots * stackSize;
}

/**
 * Single-item storage (storage_mini) intake rule: only `assignedItemId` (see {@link getSingleItemStorageAssignment}) when one is set, otherwise
 * whichever item is already inside. Any other stored item must leave first; once an item is assigned,
 * sub-unit belt residue of the previous one no longer blocks intake.
 */
export function canSingleItemStorageAccept(
  storage: Partial<Record<ItemId, number>>,
  assignedItemId: ItemId | null | undefined,
  itemId: ItemId,
): boolean {
  if (assignedItemId && assignedItemId !== itemId) return false;
  const residueLimit = assignedItemId ? 1 : 1e-5;
  for (const [storedId, amount] of Object.entries(storage)) {
    if (storedId !== itemId && typeof amount === 'number' && amount >= residueLimit) {
      return false;
    }
  }
  return true;
}

/** The item a storage_mini is reserved for: its box-to-box delivery item while delivery is on. */
export function getSingleItemStorageAssignment(
  config:
    | { boxLogisticsMode?: string; boxLogisticsItem?: ItemId | null }
    | undefined,
): ItemId | null {
  return (config?.boxLogisticsMode ?? 'none') === 'none'
    ? null
    : (config?.boxLogisticsItem ?? null);
}

export interface StorageCapacityMetrics {
  /** Total item count currently stored across all items in the container */
  totalStored: number;
  /** Exact or estimated maximum item count across all slots */
  maxItemCapacity: number;
  /** Exact or estimated auto-intake item cap under slot lock */
  autoLimitItemCapacity: number;
  /** True when the container mixes items with differing stack sizes */
  isEstimated: boolean;
  /** Reference per-slot stack size used for empty slots */
  refStackSize: number;
}

/**
 * Picks the primary item displayed on a storage container's card/inspector:
 * chooses the item with the largest amount among entries with at least 1 whole unit
 * (matching StorageContentsDialog / StorageTransferDialog), ignoring sub-unit fractional
 * dust left over from continuous per-tick belt simulation.
 */
export function getPrimaryStoredItemId(
  storageSummary: ReadonlyArray<{ itemId: ItemId; amount: number }> | undefined,
): ItemId | null {
  if (!storageSummary || storageSummary.length === 0) return null;
  let bestId: ItemId | null = null;
  let bestAmt = 0;
  for (const entry of storageSummary) {
    if (Math.floor(entry.amount) > 0 && entry.amount > bestAmt) {
      bestAmt = entry.amount;
      bestId = entry.itemId;
    }
  }
  return bestId;
}

/**
 * Computes total stored item count and total/auto-limit item capacity for a slot-based
 * container (storage_mini, storage_mk1, storage_mk2, fluid_tank) taking vertical stackCount into account.
 */
export function calcStorageCapacityMetrics(
  storageSummary: ReadonlyArray<{ itemId: ItemId; amount: number }> | undefined,
  slotLimit: number,
  autoLimitSlots = slotLimit,
  referenceItemId?: ItemId | null,
): StorageCapacityMetrics {
  const safeLimit = Math.max(0, Math.floor(slotLimit));
  const safeAutoLimit = Math.max(
    0,
    Math.min(safeLimit, Math.floor(autoLimitSlots)),
  );
  const entries = (storageSummary ?? []).filter((e) => e.amount > 0.0001);

  let totalStored = 0;
  let usedSlots = 0;
  let usedSlotItemCap = 0;
  const distinctStackSizes = new Set<number>();

  for (const entry of entries) {
    const stackSize = getItemStackSize(entry.itemId);
    distinctStackSizes.add(stackSize);
    totalStored += entry.amount;
    const itemSlots = calcItemSlots(entry.itemId, entry.amount);
    usedSlots += itemSlots;
    usedSlotItemCap += itemSlots * stackSize;
  }

  const refItem = referenceItemId ?? entries[0]?.itemId ?? null;
  const refStackSize = refItem ? getItemStackSize(refItem) : 100;
  const freeSlots = Math.max(0, safeLimit - usedSlots);
  const maxItemCapacity = usedSlotItemCap + freeSlots * refStackSize;

  const autoLimitItemCapacity =
    safeAutoLimit >= safeLimit
      ? maxItemCapacity
      : usedSlots >= safeAutoLimit
        ? Math.max(Math.round(totalStored), safeAutoLimit * refStackSize)
        : usedSlotItemCap + Math.max(0, safeAutoLimit - usedSlots) * refStackSize;

  const isEstimated =
    distinctStackSizes.size > 1 ||
    (distinctStackSizes.size === 1 &&
      Boolean(referenceItemId) &&
      !distinctStackSizes.has(refStackSize));

  return {
    totalStored: Math.round(totalStored),
    maxItemCapacity,
    autoLimitItemCapacity,
    isEstimated,
    refStackSize,
  };
}
