import type { BuildingId } from './buildings';
import type { ItemId } from './items';

export type RecipeId =
  | 'smelt_iron_ingot'
  | 'smelt_magnet'
  | 'smelt_copper_ingot'
  | 'smelt_stone_brick'
  | 'smelt_glass'
  | 'smelt_graphite'
  | 'smelt_silicon_from_stone'
  | 'smelt_steel'
  | 'smelt_high_purity_silicon'
  | 'smelt_crystal_silicon'
  | 'smelt_titanium_ingot'
  | 'smelt_diamond'
  | 'smelt_diamond_kimberlite'
  | 'smelt_titanium_alloy'
  | 'craft_gear'
  | 'craft_magnetic_coil'
  | 'craft_circuit_board'
  | 'craft_engine'
  | 'craft_plasma_exciter'
  | 'craft_electric_motor'
  | 'craft_electromagnetic_turbine'
  | 'craft_super_magnetic_ring'
  | 'craft_annihilation_sphere'
  | 'craft_prism'
  | 'craft_photon_combiner'
  | 'craft_solar_sail'
  | 'craft_microcrystalline'
  | 'craft_processor'
  | 'craft_particle_broadband'
  | 'craft_frame_material'
  | 'craft_thruster'
  | 'craft_reinforced_thruster'
  | 'craft_logistics_bot'
  | 'craft_logistics_drone'
  | 'craft_logistics_vessel'
  | 'craft_accumulator'
  | 'craft_deuteron_fuel_rod'
  | 'craft_dyson_component'
  | 'craft_small_carrier_rocket'
  | 'craft_titanium_glass'
  | 'craft_casimir_crystal'
  | 'craft_plane_filter'
  | 'craft_quantum_chip'
  | 'craft_particle_container'
  | 'craft_graviton_lens'
  | 'craft_antimatter_fuel_rod'
  | 'craft_hydrogen_fuel_rod'
  | 'craft_space_warper_lens'
  | 'craft_space_warper_green'
  | 'craft_casimir_grating'
  | 'craft_photon_combiner_grating'
  | 'craft_crystal_silicon_fractal'
  | 'craft_mag_container_unipolar'
  | 'refine_plasma'
  | 'refine_xray'
  | 'refine_reforming'
  | 'chem_sulfuric_acid'
  | 'chem_graphene'
  | 'chem_fire_ice'
  | 'chem_plastic'
  | 'chem_organic_crystal'
  | 'chem_carbon_nanotube'
  | 'chem_proliferator_mk1'
  | 'chem_proliferator_mk2'
  | 'chem_proliferator_mk3'
  | 'craft_cnt_spiniform'
  | 'collider_deuterium'
  | 'collider_strange_matter'
  | 'collider_antimatter'
  | 'matrix_blue'
  | 'matrix_red'
  | 'matrix_yellow'
  | 'matrix_purple'
  | 'matrix_green'
  | 'matrix_white';

export interface RecipeSlot {
  itemId: ItemId;
  amount: number;
}

export type RecipeFacility =
  | 'arc_smelter'
  | 'assembler'
  | 'oil_refinery'
  | 'chemical_plant'
  | 'particle_collider'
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
  /** Vanilla DSP rule: only supports proliferator production speedup (no extra products) */
  speedupOnly?: boolean;
}

export const RECIPES_LIST: RecipeDef[] = [
  // 1. Arc Smelter (6) — vanilla DSP durations, all hand-craftable
  {
    id: 'smelt_iron_ingot',
    name: '铁块冶炼',
    facility: 'arc_smelter',
    durationSec: 2.0,
    inputs: [{ itemId: 'iron_ore', amount: 1 }],
    outputs: [{ itemId: 'iron_ingot', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'smelt_magnet',
    name: '磁铁烧结',
    facility: 'arc_smelter',
    durationSec: 3.0,
    inputs: [{ itemId: 'iron_ore', amount: 1 }],
    outputs: [{ itemId: 'magnet', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'smelt_copper_ingot',
    name: '铜块冶炼',
    facility: 'arc_smelter',
    durationSec: 2.0,
    inputs: [{ itemId: 'copper_ore', amount: 1 }],
    outputs: [{ itemId: 'copper_ingot', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'smelt_stone_brick',
    name: '石材烧制',
    facility: 'arc_smelter',
    durationSec: 2.0,
    inputs: [{ itemId: 'stone_ore', amount: 1 }],
    outputs: [{ itemId: 'stone_brick', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'smelt_glass',
    name: '玻璃熔炼',
    facility: 'arc_smelter',
    durationSec: 4.0,
    inputs: [{ itemId: 'stone_ore', amount: 2 }],
    outputs: [{ itemId: 'glass', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'smelt_graphite',
    name: '高能石墨',
    facility: 'arc_smelter',
    durationSec: 4.0,
    inputs: [{ itemId: 'coal_ore', amount: 2 }],
    outputs: [{ itemId: 'energetic_graphite', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'smelt_silicon_from_stone',
    name: '石矿提硅',
    facility: 'arc_smelter',
    durationSec: 20.0,
    inputs: [{ itemId: 'stone_ore', amount: 10 }],
    outputs: [{ itemId: 'silicon_ore', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'smelt_steel',
    name: '钢材冶炼',
    facility: 'arc_smelter',
    durationSec: 6.0,
    inputs: [{ itemId: 'iron_ingot', amount: 3 }],
    outputs: [{ itemId: 'steel', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'smelt_high_purity_silicon',
    name: '高纯硅块',
    facility: 'arc_smelter',
    durationSec: 4.0,
    inputs: [{ itemId: 'silicon_ore', amount: 2 }],
    outputs: [{ itemId: 'high_purity_silicon', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'smelt_crystal_silicon',
    name: '晶格硅烧结',
    facility: 'arc_smelter',
    durationSec: 4.0,
    inputs: [{ itemId: 'high_purity_silicon', amount: 1 }],
    outputs: [{ itemId: 'crystal_silicon', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'smelt_titanium_ingot',
    name: '钛块冶炼',
    facility: 'arc_smelter',
    durationSec: 4.0,
    inputs: [{ itemId: 'titanium_ore', amount: 2 }],
    outputs: [{ itemId: 'titanium_ingot', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'smelt_diamond',
    name: '金刚石合成',
    facility: 'arc_smelter',
    durationSec: 4.0,
    inputs: [{ itemId: 'energetic_graphite', amount: 1 }],
    outputs: [{ itemId: 'diamond', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'smelt_diamond_kimberlite',
    name: '金伯利提钻',
    facility: 'arc_smelter',
    durationSec: 3.0,
    inputs: [{ itemId: 'kimberlite_ore', amount: 1 }],
    outputs: [{ itemId: 'diamond', amount: 2 }],
    handCraftable: true,
  },
  {
    id: 'smelt_titanium_alloy',
    name: '钛合金熔炼',
    facility: 'arc_smelter',
    durationSec: 24.0,
    inputs: [
      { itemId: 'titanium_ingot', amount: 4 },
      { itemId: 'steel', amount: 4 },
      { itemId: 'sulfuric_acid', amount: 8 },
    ],
    outputs: [{ itemId: 'titanium_alloy', amount: 4 }],
    handCraftable: false,
  },

  // 2. Assembler Mk.I / Mk.II (9) — vanilla DSP durations, all hand-craftable
  {
    id: 'craft_gear',
    name: '齿轮加工',
    facility: 'assembler',
    durationSec: 2.0,
    inputs: [{ itemId: 'iron_ingot', amount: 1 }],
    outputs: [{ itemId: 'gear', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'craft_magnetic_coil',
    name: '磁线圈绕制',
    facility: 'assembler',
    durationSec: 2.0,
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
    durationSec: 2.0,
    inputs: [
      { itemId: 'iron_ingot', amount: 2 },
      { itemId: 'copper_ingot', amount: 1 },
    ],
    outputs: [{ itemId: 'circuit_board', amount: 2 }],
    handCraftable: true,
  },
  {
    id: 'craft_engine',
    name: '引擎装配',
    facility: 'assembler',
    durationSec: 2.0,
    inputs: [
      { itemId: 'magnetic_coil', amount: 1 },
      { itemId: 'copper_ingot', amount: 2 },
    ],
    outputs: [{ itemId: 'engine', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'craft_plasma_exciter',
    name: '电浆激发器',
    facility: 'assembler',
    durationSec: 4.0,
    inputs: [
      { itemId: 'magnetic_coil', amount: 4 },
      { itemId: 'prism', amount: 2 },
    ],
    outputs: [{ itemId: 'plasma_exciter', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'craft_electric_motor',
    name: '电动机装配',
    facility: 'assembler',
    durationSec: 4.0,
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
    durationSec: 4.0,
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
    durationSec: 6.0,
    inputs: [
      { itemId: 'electromagnetic_turbine', amount: 2 },
      { itemId: 'magnet', amount: 3 },
      { itemId: 'energetic_graphite', amount: 1 },
    ],
    outputs: [{ itemId: 'super_magnetic_ring', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'craft_annihilation_sphere',
    name: '湮灭约束球',
    facility: 'assembler',
    durationSec: 40.0,
    inputs: [
      { itemId: 'particle_container', amount: 1 },
      { itemId: 'processor', amount: 1 },
    ],
    outputs: [{ itemId: 'annihilation_constraint_sphere', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'craft_prism',
    name: '棱镜研磨',
    facility: 'assembler',
    durationSec: 4.0,
    inputs: [{ itemId: 'glass', amount: 3 }],
    outputs: [{ itemId: 'prism', amount: 2 }],
    handCraftable: true,
  },
  {
    id: 'craft_photon_combiner',
    name: '光子合并器',
    facility: 'assembler',
    durationSec: 6.0,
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
    durationSec: 8.0,
    inputs: [
      { itemId: 'graphene', amount: 1 },
      { itemId: 'photon_combiner', amount: 1 },
    ],
    outputs: [{ itemId: 'solar_sail', amount: 2 }],
    handCraftable: true,
  },
  {
    id: 'craft_microcrystalline',
    name: '微晶元件',
    facility: 'assembler',
    durationSec: 4.0,
    inputs: [
      { itemId: 'high_purity_silicon', amount: 2 },
      { itemId: 'copper_ingot', amount: 1 },
    ],
    outputs: [{ itemId: 'microcrystalline', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'craft_processor',
    name: '处理器封装',
    facility: 'assembler',
    durationSec: 6.0,
    inputs: [
      { itemId: 'circuit_board', amount: 2 },
      { itemId: 'microcrystalline', amount: 2 },
    ],
    outputs: [{ itemId: 'processor', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'craft_particle_broadband',
    name: '粒子宽带',
    facility: 'assembler',
    durationSec: 16.0,
    inputs: [
      { itemId: 'carbon_nanotube', amount: 2 },
      { itemId: 'crystal_silicon', amount: 2 },
      { itemId: 'plastic', amount: 1 },
    ],
    outputs: [{ itemId: 'particle_broadband', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'craft_frame_material',
    name: '框架材料',
    facility: 'assembler',
    durationSec: 12.0,
    inputs: [
      { itemId: 'carbon_nanotube', amount: 4 },
      { itemId: 'titanium_alloy', amount: 1 },
      { itemId: 'high_purity_silicon', amount: 1 },
    ],
    outputs: [{ itemId: 'frame_material', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'craft_thruster',
    name: '推进器装配',
    facility: 'assembler',
    durationSec: 8.0,
    inputs: [
      { itemId: 'steel', amount: 2 },
      { itemId: 'copper_ingot', amount: 3 },
    ],
    outputs: [{ itemId: 'thruster', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'craft_reinforced_thruster',
    name: '加力推进器',
    facility: 'assembler',
    durationSec: 12.0,
    inputs: [
      { itemId: 'titanium_alloy', amount: 5 },
      { itemId: 'electromagnetic_turbine', amount: 5 },
    ],
    outputs: [{ itemId: 'reinforced_thruster', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'craft_logistics_bot',
    name: '配送运输机',
    facility: 'assembler',
    durationSec: 4.0,
    inputs: [
      { itemId: 'iron_ingot', amount: 2 },
      { itemId: 'engine', amount: 1 },
      { itemId: 'circuit_board', amount: 2 },
    ],
    outputs: [{ itemId: 'logistics_bot', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'craft_logistics_drone',
    name: '物流运输机',
    facility: 'assembler',
    durationSec: 8.0,
    inputs: [
      { itemId: 'iron_ingot', amount: 5 },
      { itemId: 'processor', amount: 2 },
      { itemId: 'thruster', amount: 2 },
    ],
    outputs: [{ itemId: 'logistics_drone', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'craft_logistics_vessel',
    name: '星际物流运输船',
    facility: 'assembler',
    durationSec: 12.0,
    inputs: [
      { itemId: 'titanium_alloy', amount: 10 },
      { itemId: 'processor', amount: 10 },
      { itemId: 'reinforced_thruster', amount: 2 },
    ],
    outputs: [{ itemId: 'logistics_vessel', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'craft_accumulator',
    name: '蓄电器组装',
    facility: 'assembler',
    durationSec: 10.0,
    inputs: [
      { itemId: 'iron_ingot', amount: 6 },
      { itemId: 'super_magnetic_ring', amount: 1 },
      { itemId: 'crystal_silicon', amount: 3 },
    ],
    outputs: [{ itemId: 'accumulator', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'craft_deuteron_fuel_rod',
    name: '氘核燃料棒',
    facility: 'assembler',
    durationSec: 24.0,
    inputs: [
      { itemId: 'titanium_alloy', amount: 1 },
      { itemId: 'deuterium', amount: 20 },
      { itemId: 'super_magnetic_ring', amount: 1 },
    ],
    outputs: [{ itemId: 'deuteron_fuel_rod', amount: 2 }],
    handCraftable: true,
  },
  {
    id: 'craft_dyson_component',
    name: '戴森球组件',
    facility: 'assembler',
    durationSec: 16.0,
    inputs: [
      { itemId: 'frame_material', amount: 3 },
      { itemId: 'solar_sail', amount: 3 },
      { itemId: 'processor', amount: 3 },
    ],
    outputs: [{ itemId: 'dyson_component', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'craft_small_carrier_rocket',
    name: '小型运载火箭',
    facility: 'assembler',
    durationSec: 12.0,
    inputs: [
      { itemId: 'dyson_component', amount: 2 },
      { itemId: 'deuteron_fuel_rod', amount: 2 },
      { itemId: 'processor', amount: 4 },
    ],
    outputs: [{ itemId: 'small_carrier_rocket', amount: 1 }],
    handCraftable: true,
  },
  // V3 Assembler recipes (7)
  {
    id: 'craft_titanium_glass',
    name: '钛化玻璃',
    facility: 'assembler',
    durationSec: 10.0,
    inputs: [
      { itemId: 'glass', amount: 2 },
      { itemId: 'titanium_ingot', amount: 2 },
      { itemId: 'water', amount: 2 },
    ],
    outputs: [{ itemId: 'titanium_glass', amount: 2 }],
    handCraftable: true,
  },
  {
    id: 'craft_casimir_crystal',
    name: '卡西米尔晶体',
    facility: 'assembler',
    durationSec: 8.0,
    inputs: [
      { itemId: 'organic_crystal', amount: 1 },
      { itemId: 'graphene', amount: 2 },
      { itemId: 'hydrogen', amount: 12 },
    ],
    outputs: [{ itemId: 'casimir_crystal', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'craft_plane_filter',
    name: '位面过滤器',
    facility: 'assembler',
    durationSec: 24.0,
    inputs: [
      { itemId: 'casimir_crystal', amount: 1 },
      { itemId: 'titanium_glass', amount: 2 },
    ],
    outputs: [{ itemId: 'plane_filter', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'craft_quantum_chip',
    name: '量子芯片',
    facility: 'assembler',
    durationSec: 12.0,
    inputs: [
      { itemId: 'processor', amount: 2 },
      { itemId: 'plane_filter', amount: 2 },
    ],
    outputs: [{ itemId: 'quantum_chip', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'craft_particle_container',
    name: '粒子容器',
    facility: 'assembler',
    durationSec: 8.0,
    inputs: [
      { itemId: 'electromagnetic_turbine', amount: 2 },
      { itemId: 'copper_ingot', amount: 2 },
      { itemId: 'graphene', amount: 2 },
    ],
    outputs: [{ itemId: 'particle_container', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'craft_graviton_lens',
    name: '引力透镜',
    facility: 'assembler',
    durationSec: 12.0,
    inputs: [
      { itemId: 'diamond', amount: 4 },
      { itemId: 'strange_matter', amount: 1 },
    ],
    outputs: [{ itemId: 'graviton_lens', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'craft_antimatter_fuel_rod',
    name: '反物质燃料棒',
    facility: 'assembler',
    durationSec: 24.0,
    inputs: [
      { itemId: 'antimatter', amount: 10 },
      { itemId: 'particle_container', amount: 1 },
      { itemId: 'titanium_alloy', amount: 1 },
    ],
    outputs: [{ itemId: 'antimatter_fuel_rod', amount: 2 }],
    handCraftable: false,
  },
  // V5 Assembler recipes (7)
  {
    id: 'craft_hydrogen_fuel_rod',
    name: '氢燃料棒',
    facility: 'assembler',
    durationSec: 12.0,
    inputs: [
      { itemId: 'titanium_ingot', amount: 1 },
      { itemId: 'hydrogen', amount: 10 },
    ],
    outputs: [{ itemId: 'hydrogen_fuel_rod', amount: 2 }],
    handCraftable: true,
  },
  {
    id: 'craft_space_warper_lens',
    name: '空间翘曲器（透镜）',
    facility: 'assembler',
    durationSec: 20.0,
    inputs: [{ itemId: 'graviton_lens', amount: 1 }],
    outputs: [{ itemId: 'space_warper', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'craft_space_warper_green',
    name: '空间翘曲器（绿糖高效）',
    facility: 'assembler',
    durationSec: 20.0,
    inputs: [{ itemId: 'gravity_matrix', amount: 1 }],
    outputs: [{ itemId: 'space_warper', amount: 8 }],
    handCraftable: true,
    speedupOnly: true,
  },
  {
    id: 'craft_casimir_grating',
    name: '卡西米尔晶体（光栅石捷径）',
    facility: 'assembler',
    durationSec: 8.0,
    inputs: [
      { itemId: 'optical_grating_crystal', amount: 8 },
      { itemId: 'graphene', amount: 2 },
      { itemId: 'hydrogen', amount: 12 },
    ],
    outputs: [{ itemId: 'casimir_crystal', amount: 1 }],
    handCraftable: false,
  },
  {
    id: 'craft_photon_combiner_grating',
    name: '光子合并器（光栅石捷径）',
    facility: 'assembler',
    durationSec: 6.0,
    inputs: [
      { itemId: 'optical_grating_crystal', amount: 1 },
      { itemId: 'circuit_board', amount: 1 },
    ],
    outputs: [{ itemId: 'photon_combiner', amount: 1 }],
    handCraftable: false,
  },
  {
    id: 'craft_crystal_silicon_fractal',
    name: '晶格硅（分形硅捷径）',
    facility: 'assembler',
    durationSec: 3.0,
    inputs: [{ itemId: 'fractal_silicon', amount: 1 }],
    outputs: [{ itemId: 'crystal_silicon', amount: 2 }],
    handCraftable: false,
  },
  {
    id: 'craft_mag_container_unipolar',
    name: '粒子容器（单极磁捷径）',
    facility: 'assembler',
    durationSec: 8.0,
    inputs: [
      { itemId: 'unipolar_magnet', amount: 10 },
      { itemId: 'copper_ingot', amount: 2 },
    ],
    outputs: [{ itemId: 'particle_container', amount: 1 }],
    handCraftable: false,
  },

  // 3. Oil Refinery (2)
  {
    id: 'refine_plasma',
    name: '等离子精炼',
    facility: 'oil_refinery',
    durationSec: 8.0,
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
    durationSec: 8.0,
    inputs: [
      { itemId: 'refined_oil', amount: 1 },
      { itemId: 'hydrogen', amount: 2 },
    ],
    outputs: [
      { itemId: 'hydrogen', amount: 3 },
      { itemId: 'energetic_graphite', amount: 1 },
    ],
  },
  {
    id: 'refine_reforming',
    name: '重整精炼',
    facility: 'oil_refinery',
    durationSec: 8.0,
    inputs: [
      { itemId: 'refined_oil', amount: 2 },
      { itemId: 'hydrogen', amount: 1 },
      { itemId: 'coal_ore', amount: 1 },
    ],
    outputs: [{ itemId: 'refined_oil', amount: 3 }],
    handCraftable: false,
  },

  // 4. Chemical Plant (2)
  {
    id: 'chem_sulfuric_acid',
    name: '硫酸合成',
    facility: 'chemical_plant',
    durationSec: 12.0,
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
    durationSec: 6.0,
    inputs: [
      { itemId: 'sulfuric_acid', amount: 1 },
      { itemId: 'energetic_graphite', amount: 3 },
    ],
    outputs: [{ itemId: 'graphene', amount: 2 }],
  },
  {
    id: 'chem_fire_ice',
    name: '可燃冰制石墨烯',
    facility: 'chemical_plant',
    durationSec: 9.6,
    inputs: [{ itemId: 'fire_ice', amount: 2 }],
    outputs: [
      { itemId: 'graphene', amount: 2 },
      { itemId: 'hydrogen', amount: 1 },
    ],
    handCraftable: false,
  },
  {
    id: 'chem_plastic',
    name: '塑料聚合',
    facility: 'chemical_plant',
    durationSec: 6.0,
    inputs: [
      { itemId: 'refined_oil', amount: 2 },
      { itemId: 'energetic_graphite', amount: 1 },
    ],
    outputs: [{ itemId: 'plastic', amount: 1 }],
    handCraftable: false,
  },
  {
    id: 'chem_organic_crystal',
    name: '有机晶体',
    facility: 'chemical_plant',
    durationSec: 12.0,
    inputs: [
      { itemId: 'plastic', amount: 2 },
      { itemId: 'refined_oil', amount: 1 },
      { itemId: 'water', amount: 1 },
    ],
    outputs: [{ itemId: 'organic_crystal', amount: 1 }],
    handCraftable: false,
  },
  {
    id: 'chem_carbon_nanotube',
    name: '碳纳米管',
    facility: 'chemical_plant',
    durationSec: 8.0,
    inputs: [
      { itemId: 'graphene', amount: 3 },
      { itemId: 'titanium_ingot', amount: 1 },
    ],
    outputs: [{ itemId: 'carbon_nanotube', amount: 2 }],
    handCraftable: false,
  },
  {
    id: 'chem_proliferator_mk1',
    name: '增产剂 Mk.I',
    facility: 'chemical_plant',
    durationSec: 1.0,
    inputs: [{ itemId: 'coal_ore', amount: 1 }],
    outputs: [{ itemId: 'proliferator_mk1', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'chem_proliferator_mk2',
    name: '增产剂 Mk.II',
    facility: 'chemical_plant',
    durationSec: 2.0,
    inputs: [
      { itemId: 'proliferator_mk1', amount: 2 },
      { itemId: 'diamond', amount: 1 },
    ],
    outputs: [{ itemId: 'proliferator_mk2', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'chem_proliferator_mk3',
    name: '增产剂 Mk.III',
    facility: 'chemical_plant',
    durationSec: 4.0,
    inputs: [
      { itemId: 'proliferator_mk2', amount: 2 },
      { itemId: 'carbon_nanotube', amount: 1 },
    ],
    outputs: [{ itemId: 'proliferator_mk3', amount: 1 }],
    handCraftable: true,
  },
  {
    id: 'craft_cnt_spiniform',
    name: '碳纳米管（刺笋捷径）',
    facility: 'chemical_plant',
    durationSec: 8.0,
    inputs: [{ itemId: 'spiniform_stalagmite_crystal', amount: 6 }],
    outputs: [{ itemId: 'carbon_nanotube', amount: 2 }],
    handCraftable: false,
  },

  // 4b. Miniature Particle Collider (3) — all non-hand-craftable
  {
    id: 'collider_deuterium',
    name: '粒子对撞制重氢',
    facility: 'particle_collider',
    durationSec: 5.0,
    inputs: [{ itemId: 'hydrogen', amount: 2 }],
    outputs: [{ itemId: 'deuterium', amount: 1 }],
    handCraftable: false,
  },
  {
    id: 'collider_strange_matter',
    name: '奇异物质合成',
    facility: 'particle_collider',
    durationSec: 16.0,
    inputs: [
      { itemId: 'particle_container', amount: 2 },
      { itemId: 'iron_ingot', amount: 2 },
      { itemId: 'deuterium', amount: 10 },
    ],
    outputs: [{ itemId: 'strange_matter', amount: 1 }],
    handCraftable: false,
  },
  {
    id: 'collider_antimatter',
    name: '质能裂解 (反物质)',
    facility: 'particle_collider',
    durationSec: 4.0,
    inputs: [{ itemId: 'critical_photon', amount: 2 }],
    outputs: [
      { itemId: 'antimatter', amount: 2 },
      { itemId: 'hydrogen', amount: 2 },
    ],
    handCraftable: false,
    speedupOnly: true,
  },

  // 5. Matrix Lab (6)
  {
    id: 'matrix_blue',
    name: '电磁矩阵 (蓝糖)',
    facility: 'matrix_lab',
    durationSec: 6.0,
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
    durationSec: 12.0,
    inputs: [
      { itemId: 'energetic_graphite', amount: 2 },
      { itemId: 'hydrogen', amount: 2 },
    ],
    outputs: [{ itemId: 'energy_matrix', amount: 1 }],
  },
  {
    id: 'matrix_yellow',
    name: '结构矩阵 (黄糖)',
    facility: 'matrix_lab',
    durationSec: 16.0,
    inputs: [
      { itemId: 'diamond', amount: 1 },
      { itemId: 'organic_crystal', amount: 1 },
    ],
    outputs: [{ itemId: 'structure_matrix', amount: 1 }],
  },
  {
    id: 'matrix_purple',
    name: '信息矩阵 (紫糖)',
    facility: 'matrix_lab',
    durationSec: 20.0,
    inputs: [
      { itemId: 'processor', amount: 2 },
      { itemId: 'particle_broadband', amount: 1 },
    ],
    outputs: [{ itemId: 'information_matrix', amount: 1 }],
  },
  {
    id: 'matrix_green',
    name: '引力矩阵 (绿糖)',
    facility: 'matrix_lab',
    durationSec: 48.0,
    inputs: [
      { itemId: 'graviton_lens', amount: 1 },
      { itemId: 'quantum_chip', amount: 1 },
    ],
    outputs: [{ itemId: 'gravity_matrix', amount: 2 }],
    handCraftable: false,
  },
  {
    id: 'matrix_white',
    name: '宇宙矩阵 (白糖)',
    facility: 'matrix_lab',
    durationSec: 30.0,
    inputs: [
      { itemId: 'em_matrix', amount: 1 },
      { itemId: 'energy_matrix', amount: 1 },
      { itemId: 'structure_matrix', amount: 1 },
      { itemId: 'information_matrix', amount: 1 },
      { itemId: 'gravity_matrix', amount: 1 },
      { itemId: 'antimatter', amount: 1 },
    ],
    outputs: [{ itemId: 'universe_matrix', amount: 1 }],
    handCraftable: false,
  },
];

export const RECIPES_BY_ID: Record<RecipeId, RecipeDef> = Object.fromEntries(
  RECIPES_LIST.map((r) => [r.id, r]),
) as Record<RecipeId, RecipeDef>;

export function getFacilityForBuilding(buildingId: BuildingId): RecipeFacility | null {
  switch (buildingId) {
    case 'arc_smelter':
    case 'plane_smelter':
      return 'arc_smelter';
    case 'assembler_mk1':
    case 'assembler_mk2':
    case 'assembler_mk3':
      return 'assembler';
    case 'oil_refinery':
      return 'oil_refinery';
    case 'chemical_plant':
    case 'chemical_plant_mk2':
      return 'chemical_plant';
    case 'particle_collider':
      return 'particle_collider';
    case 'matrix_lab':
    case 'matrix_lab_mk2':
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

export interface RecursiveCraftStep {
  recipeId: RecipeId;
  count: number;
  /** Inputs drawn directly from initial warehouse stock for this step */
  stockInputs: Partial<Record<ItemId, number>>;
  /** Outputs of this step earmarked for downstream steps within this batch */
  reservedOutputs: Partial<Record<ItemId, number>>;
  /** Net surplus outputs deposited to the backpack when this step completes */
  netOutputs: Partial<Record<ItemId, number>>;
}

export interface RecursiveCraftPlan {
  ok: boolean;
  reason?:
    | 'invalid_count'
    | 'not_hand_craftable'
    | 'locked'
    | 'missing_materials'
    | 'cycle';
  steps: RecursiveCraftStep[];
  leafInputs: Partial<Record<ItemId, number>>;
  missing: Partial<Record<ItemId, number>>;
  netOutputs: Partial<Record<ItemId, number>>;
  expandedSubRecipes: boolean;
}

interface PlanWorkingState {
  initialStock: Partial<Record<ItemId, number>>;
  leafInputs: Partial<Record<ItemId, number>>;
  missing: Partial<Record<ItemId, number>>;
  steps: RecursiveCraftStep[];
  surplusOwners: Partial<Record<ItemId, Array<{ stepIdx: number; remaining: number }>>>;
  hadCycle: boolean;
}

function addCountMap(
  map: Partial<Record<ItemId, number>>,
  itemId: ItemId,
  amount: number,
): void {
  if (amount <= 0) return;
  map[itemId] = (map[itemId] ?? 0) + amount;
}

function clonePlanWorkingState(src: PlanWorkingState): PlanWorkingState {
  const surplusOwners: PlanWorkingState['surplusOwners'] = {};
  for (const [k, list] of Object.entries(src.surplusOwners)) {
    if (list) {
      surplusOwners[k as ItemId] = list.map((e) => ({ ...e }));
    }
  }
  return {
    initialStock: { ...src.initialStock },
    leafInputs: { ...src.leafInputs },
    missing: { ...src.missing },
    steps: src.steps.map((s) => ({
      recipeId: s.recipeId,
      count: s.count,
      stockInputs: { ...s.stockInputs },
      reservedOutputs: { ...s.reservedOutputs },
      netOutputs: { ...s.netOutputs },
    })),
    surplusOwners,
    hadCycle: src.hadCycle,
  };
}

/**
 * Plans a recursive hand-craft sequence (vanilla DSP replicator behavior):
 * uses existing backpack stock first, then recursively expands missing intermediates
 * through unlocked `handCraftable` recipes in topological order.
 */
export function planRecursiveHandCraft(
  recipeId: RecipeId,
  rawCount: number,
  warehouse: Partial<Record<ItemId, number>>,
  unlockedRecipes: ReadonlySet<RecipeId>,
): RecursiveCraftPlan {
  const count = Math.min(100, Math.floor(rawCount));
  if (!Number.isFinite(rawCount) || count <= 0) {
    return {
      ok: false,
      reason: 'invalid_count',
      steps: [],
      leafInputs: {},
      missing: {},
      netOutputs: {},
      expandedSubRecipes: false,
    };
  }

  const rootRecipe = RECIPES_BY_ID[recipeId];
  if (!rootRecipe || rootRecipe.handCraftable !== true) {
    return {
      ok: false,
      reason: 'not_hand_craftable',
      steps: [],
      leafInputs: {},
      missing: {},
      netOutputs: {},
      expandedSubRecipes: false,
    };
  }

  if (!unlockedRecipes.has(recipeId)) {
    return {
      ok: false,
      reason: 'locked',
      steps: [],
      leafInputs: {},
      missing: {},
      netOutputs: {},
      expandedSubRecipes: false,
    };
  }

  const state: PlanWorkingState = {
    initialStock: {},
    leafInputs: {},
    missing: {},
    steps: [],
    surplusOwners: {},
    hadCycle: false,
  };

  for (const [rawId, rawQty] of Object.entries(warehouse)) {
    if (typeof rawQty === 'number' && Number.isFinite(rawQty) && rawQty > 0) {
      const whole = Math.floor(rawQty + 1e-5);
      if (whole > 0) {
        state.initialStock[rawId as ItemId] = whole;
      }
    }
  }

  const findHandCraftCandidates = (itemId: ItemId): RecipeDef[] =>
    RECIPES_LIST.filter(
      (r) =>
        r.handCraftable === true &&
        unlockedRecipes.has(r.id) &&
        r.outputs.some((o) => o.itemId === itemId && o.amount > 0),
    );

  const consumeFromSurplus = (
    ws: PlanWorkingState,
    itemId: ItemId,
    qty: number,
  ): number => {
    const owners = ws.surplusOwners[itemId];
    if (!owners || owners.length === 0 || qty <= 0) return 0;
    let remainingNeed = qty;
    let takenTotal = 0;
    for (const owner of owners) {
      if (remainingNeed <= 0) break;
      if (owner.remaining <= 0) continue;
      const take = Math.min(owner.remaining, remainingNeed);
      owner.remaining -= take;
      remainingNeed -= take;
      takenTotal += take;
      const step = ws.steps[owner.stepIdx];
      if (step) {
        addCountMap(step.reservedOutputs, itemId, take);
        const nextNet = Math.max(0, (step.netOutputs[itemId] ?? 0) - take);
        if (nextNet <= 0) {
          delete step.netOutputs[itemId];
        } else {
          step.netOutputs[itemId] = nextNet;
        }
      }
    }
    return takenTotal;
  };

  const resolveInputNeed = (
    ws: PlanWorkingState,
    itemId: ItemId,
    qtyNeeded: number,
    consumerStockInputs: Partial<Record<ItemId, number>>,
    visiting: Set<ItemId>,
  ): boolean => {
    if (qtyNeeded <= 0) return true;
    let need = qtyNeeded;

    // 1. Reuse batch surplus produced by earlier steps first
    const fromSurplus = consumeFromSurplus(ws, itemId, need);
    need -= fromSurplus;
    if (need <= 0) return true;

    // 2. Consume directly from initial backpack stock
    const inStock = ws.initialStock[itemId] ?? 0;
    const fromStock = Math.min(inStock, need);
    if (fromStock > 0) {
      ws.initialStock[itemId] = inStock - fromStock;
      addCountMap(ws.leafInputs, itemId, fromStock);
      addCountMap(consumerStockInputs, itemId, fromStock);
      need -= fromStock;
    }
    if (need <= 0) return true;

    // 3. Recursively expand via unlocked handCraftable recipe
    if (visiting.has(itemId)) {
      ws.hadCycle = true;
      addCountMap(ws.missing, itemId, need);
      return false;
    }

    const candidates = findHandCraftCandidates(itemId);
    if (candidates.length === 0) {
      addCountMap(ws.missing, itemId, need);
      return false;
    }

    const tryCandidate = (wsLocal: PlanWorkingState, subRecipe: RecipeDef): boolean => {
      const outSlot = subRecipe.outputs.find((o) => o.itemId === itemId);
      if (!outSlot || outSlot.amount <= 0) return false;
      const cycles = Math.ceil(need / outSlot.amount);
      const subStockInputs: Partial<Record<ItemId, number>> = {};
      const nextVisiting = new Set(visiting);
      nextVisiting.add(itemId);

      let allOk = true;
      for (const subIn of subRecipe.inputs) {
        const subOk = resolveInputNeed(
          wsLocal,
          subIn.itemId,
          subIn.amount * cycles,
          subStockInputs,
          nextVisiting,
        );
        if (!subOk) allOk = false;
      }

      const reservedOutputs: Partial<Record<ItemId, number>> = {};
      const netOutputs: Partial<Record<ItemId, number>> = {};
      const stepIdx = wsLocal.steps.length;

      for (const out of subRecipe.outputs) {
        const totalOut = out.amount * cycles;
        if (out.itemId === itemId) {
          addCountMap(reservedOutputs, out.itemId, need);
          const extra = totalOut - need;
          if (extra > 0) {
            addCountMap(netOutputs, out.itemId, extra);
            const list = wsLocal.surplusOwners[out.itemId] ?? [];
            list.push({ stepIdx, remaining: extra });
            wsLocal.surplusOwners[out.itemId] = list;
          }
        } else if (totalOut > 0) {
          addCountMap(netOutputs, out.itemId, totalOut);
          const list = wsLocal.surplusOwners[out.itemId] ?? [];
          list.push({ stepIdx, remaining: totalOut });
          wsLocal.surplusOwners[out.itemId] = list;
        }
      }

      wsLocal.steps.push({
        recipeId: subRecipe.id,
        count: cycles,
        stockInputs: subStockInputs,
        reservedOutputs,
        netOutputs,
      });

      return allOk;
    };

    if (candidates.length === 1) {
      return tryCandidate(state === ws ? ws : ws, candidates[0]);
    }

    let firstAttempt: PlanWorkingState | null = null;
    for (const cand of candidates) {
      const trial = clonePlanWorkingState(ws);
      const ok = tryCandidate(trial, cand);
      if (ok) {
        ws.initialStock = trial.initialStock;
        ws.leafInputs = trial.leafInputs;
        ws.missing = trial.missing;
        ws.steps = trial.steps;
        ws.surplusOwners = trial.surplusOwners;
        ws.hadCycle = trial.hadCycle;
        return true;
      }
      if (!firstAttempt) {
        firstAttempt = trial;
      }
    }

    if (firstAttempt) {
      ws.initialStock = firstAttempt.initialStock;
      ws.leafInputs = firstAttempt.leafInputs;
      ws.missing = firstAttempt.missing;
      ws.steps = firstAttempt.steps;
      ws.surplusOwners = firstAttempt.surplusOwners;
      ws.hadCycle = firstAttempt.hadCycle;
    }
    return false;
  };

  const rootStockInputs: Partial<Record<ItemId, number>> = {};
  const rootVisiting = new Set<ItemId>(rootRecipe.outputs.map((o) => o.itemId));
  let allResolved = true;
  for (const slot of rootRecipe.inputs) {
    const ok = resolveInputNeed(
      state,
      slot.itemId,
      slot.amount * count,
      rootStockInputs,
      rootVisiting,
    );
    if (!ok) allResolved = false;
  }

  const rootNetOutputs: Partial<Record<ItemId, number>> = {};
  for (const out of rootRecipe.outputs) {
    addCountMap(rootNetOutputs, out.itemId, out.amount * count);
  }

  state.steps.push({
    recipeId: rootRecipe.id,
    count,
    stockInputs: rootStockInputs,
    reservedOutputs: {},
    netOutputs: rootNetOutputs,
  });

  // Aggregate total net outputs deposited into warehouse when entire plan finishes
  const totalNetOutputs: Partial<Record<ItemId, number>> = {};
  for (const step of state.steps) {
    for (const [itemId, qty] of Object.entries(step.netOutputs)) {
      if (typeof qty === 'number' && qty > 0) {
        addCountMap(totalNetOutputs, itemId as ItemId, qty);
      }
    }
  }

  const hasMissing = Object.values(state.missing).some(
    (v) => typeof v === 'number' && v > 0,
  );
  if (!allResolved || hasMissing) {
    return {
      ok: false,
      reason: state.hadCycle ? 'cycle' : 'missing_materials',
      steps: state.steps,
      leafInputs: state.leafInputs,
      missing: state.missing,
      netOutputs: totalNetOutputs,
      expandedSubRecipes: state.steps.length > 1,
    };
  }

  return {
    ok: true,
    steps: state.steps,
    leafInputs: state.leafInputs,
    missing: {},
    netOutputs: totalNetOutputs,
    expandedSubRecipes: state.steps.length > 1,
  };
}
