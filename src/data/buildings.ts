import type { SemanticTone } from '@/types';
import type { ItemId } from './items';

export type BuildingId =
  | 'ore_vein'
  | 'magma_fissure'
  | 'landing_pod'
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
  | 'belt_junction'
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
  | 'accumulator_node'
  | 'energy_exchanger'
  | 'mini_fusion_plant'
  | 'artificial_star'
  | 'matrix_lab'
  | 'matrix_lab_mk2'
  | 'em_rail_ejector'
  | 'ray_receiver'
  | 'vertical_launching_silo'
  | 'blueprint_module';

export type BuildingGroup = 'terrain' | '01' | '02' | '03' | '04' | '05';
export type StackKind = 'none' | 'processor' | 'vertical' | 'generator';

export type MaterialCost = Partial<Record<ItemId, number>>;

export interface BuildingDef {
  id: BuildingId;
  name: string;
  code: string;
  group: BuildingGroup;
  /** Whether user can drag/place it directly from the building palette */
  placeable: boolean;
  /** Whether user can demolish this building */
  destructible: boolean;
  /** Power in kW: positive = generation, negative = consumption, 0 = passive */
  powerKw: number;
  /** Crafting speed multiplier (0.75 for assembler_mk1, 1.0 for others) */
  speedMultiplier: number;
  stackKind: StackKind;
  accent: SemanticTone;
  buildCost: MaterialCost;
  description: string;
}

export const BUILDINGS_LIST: BuildingDef[] = [
  // Terrain & Core
  {
    id: 'ore_vein',
    name: '天然矿脉',
    code: 'VEIN',
    group: 'terrain',
    placeable: false,
    destructible: false,
    powerKw: 0,
    speedMultiplier: 1,
    stackKind: 'none',
    accent: 'blue',
    buildCost: {},
    description: '星球自然生成的矿脉与液态资源点（固体矿脉有限储量、油井半衰衰减，受矿物利用科技减耗）。',
  },
  {
    id: 'magma_fissure',
    name: '岩浆裂缝',
    code: 'MAG',
    group: 'terrain',
    placeable: false,
    destructible: false,
    powerKw: 0,
    speedMultiplier: 1,
    stackKind: 'none',
    accent: 'orange',
    buildCost: {},
    description: '熔岩行星天然地热裂缝，可供地热发电站免带直连持续获取清洁地热电力。',
  },
  {
    id: 'landing_pod',
    name: '伊卡洛斯着陆舱',
    code: 'POD',
    group: 'terrain',
    placeable: false,
    destructible: false,
    powerKw: 2000,
    speedMultiplier: 1,
    stackKind: 'none',
    accent: 'teal',
    buildCost: {},
    description: '母星核心基地：提供 +2.00 MW 起步电力，双入口可将任意产线物料直接汇入全局材料仓库。',
  },

  // 01 // 采集
  {
    id: 'miner_mk1',
    name: '采矿机 Mk.I',
    code: 'MIN',
    group: '01',
    placeable: true,
    destructible: true,
    powerKw: -420,
    speedMultiplier: 1,
    stackKind: 'none',
    accent: 'blue',
    buildCost: { iron_ingot: 8, circuit_board: 4, magnetic_coil: 4, gear: 4 },
    description: '左口仅连固体矿脉，按覆盖 6 矿脉产出对应矿石 90/min。',
  },
  {
    id: 'miner_mk2',
    name: '大型采矿机',
    code: 'MN2',
    group: '01',
    placeable: true,
    destructible: true,
    powerKw: -1200,
    speedMultiplier: 1,
    stackKind: 'none',
    accent: 'blue',
    buildCost: {
      titanium_alloy: 16,
      frame_material: 8,
      super_magnetic_ring: 12,
      processor: 8,
    },
    description: '高阶重型固体矿脉采集设备，基准 180/min，支持 100%~300% 超频（功耗按平方增长）与内置 500 上限无人机直供池。',
  },
  {
    id: 'water_pump',
    name: '抽水站',
    code: 'PMP',
    group: '01',
    placeable: true,
    destructible: true,
    powerKw: -300,
    speedMultiplier: 1,
    stackKind: 'none',
    accent: 'blue',
    buildCost: { iron_ingot: 12, stone_brick: 8, circuit_board: 4, plasma_exciter: 2 },
    description: '左口仅连海岸水源点，右口持续抽取水 25/min（随采矿科技乘算）。',
  },
  {
    id: 'oil_extractor',
    name: '原油萃取站',
    code: 'OIL',
    group: '01',
    placeable: true,
    destructible: true,
    powerKw: -840,
    speedMultiplier: 1,
    stackKind: 'none',
    accent: 'orange',
    buildCost: { iron_ingot: 20, stone_brick: 16, circuit_board: 8, gear: 8, plasma_exciter: 4 },
    description: '左口仅连原油渗出点，按油井实时丰度产出原油（随累计采出半衰衰减，最低保底 6/min）。',
  },
  {
    id: 'orbital_collector',
    name: '轨道采集器',
    code: 'ORB',
    group: '01',
    placeable: true,
    destructible: true,
    powerKw: 0,
    speedMultiplier: 1,
    stackKind: 'none',
    accent: 'purple',
    buildCost: {
      titanium_alloy: 32,
      super_magnetic_ring: 24,
      reinforced_thruster: 8,
      processor: 16,
    },
    description: '仅可部署于气态巨星或冰巨星赤道轨道点；免电产出氢/重氢（气巨）或可燃冰/氢（冰巨），内置 5000 上限星际供应池供运输船直取。',
  },

  // 02 // 制造
  {
    id: 'arc_smelter',
    name: '电弧熔炉',
    code: 'SML',
    group: '02',
    placeable: true,
    destructible: true,
    powerKw: -360,
    speedMultiplier: 1,
    stackKind: 'processor',
    accent: 'teal',
    buildCost: { iron_ingot: 8, stone_brick: 4, circuit_board: 4, magnetic_coil: 4 },
    description: '高温电弧冶炼金属锭、硅块、金刚石与钛合金，制造速度倍率 1.00x。',
  },
  {
    id: 'plane_smelter',
    name: '位面熔炉',
    code: 'PSM',
    group: '02',
    placeable: true,
    destructible: true,
    powerKw: -1440,
    speedMultiplier: 2,
    stackKind: 'processor',
    accent: 'purple',
    buildCost: {
      titanium_alloy: 12,
      frame_material: 8,
      super_magnetic_ring: 8,
      processor: 8,
    },
    description: '高能位面冶炼炉，制造速度倍率 2.00x，共享电弧熔炉全部冶炼配方。',
  },
  {
    id: 'assembler_mk1',
    name: '制造台 Mk.I',
    code: 'AS1',
    group: '02',
    placeable: true,
    destructible: true,
    powerKw: -270,
    speedMultiplier: 0.75,
    stackKind: 'processor',
    accent: 'teal',
    buildCost: { iron_ingot: 8, gear: 8, circuit_board: 4 },
    description: '基础组装设备，制造速度倍率 0.75x。',
  },
  {
    id: 'assembler_mk2',
    name: '制造台 Mk.II',
    code: 'AS2',
    group: '02',
    placeable: true,
    destructible: true,
    powerKw: -540,
    speedMultiplier: 1,
    stackKind: 'processor',
    accent: 'teal',
    buildCost: { iron_ingot: 16, gear: 12, circuit_board: 8, magnetic_coil: 8 },
    description: '高速组装设备，制造速度倍率 1.00x。',
  },
  {
    id: 'assembler_mk3',
    name: '制造台 Mk.III',
    code: 'AS3',
    group: '02',
    placeable: true,
    destructible: true,
    powerKw: -1080,
    speedMultiplier: 1.5,
    stackKind: 'processor',
    accent: 'teal',
    buildCost: {
      titanium_alloy: 16,
      processor: 12,
      super_magnetic_ring: 8,
      graphene: 16,
    },
    description: '极速精密制造台，制造速度倍率 1.50x，共享全部组装配方。',
  },
  {
    id: 'oil_refinery',
    name: '原油精炼厂',
    code: 'REF',
    group: '02',
    placeable: true,
    destructible: true,
    powerKw: -960,
    speedMultiplier: 1,
    stackKind: 'processor',
    accent: 'orange',
    buildCost: { iron_ingot: 20, stone_brick: 16, circuit_board: 8, plasma_exciter: 6 },
    description: '双输出精炼核心：任一输出口满仓都会触发背压 BLOCKED 停产。',
  },
  {
    id: 'chemical_plant',
    name: '化工厂',
    code: 'CHM',
    group: '02',
    placeable: true,
    destructible: true,
    powerKw: -720,
    speedMultiplier: 1,
    stackKind: 'processor',
    accent: 'purple',
    buildCost: { iron_ingot: 16, stone_brick: 16, circuit_board: 8, copper_ingot: 8 },
    description: '合成硫酸、石墨烯、塑料、有机晶体与碳纳米管的精密化工反应器。',
  },
  {
    id: 'chemical_plant_mk2',
    name: '量子化工厂',
    code: 'CH2',
    group: '02',
    placeable: true,
    destructible: true,
    powerKw: -2160,
    speedMultiplier: 2,
    stackKind: 'processor',
    accent: 'purple',
    buildCost: {
      titanium_alloy: 16,
      titanium_glass: 16,
      super_magnetic_ring: 12,
      processor: 12,
    },
    description: '高阶量子化工反应器，共享化工厂全部化工配方，200%（2.00x）极速合成。',
  },
  {
    id: 'particle_collider',
    name: '微型粒子对撞机',
    code: 'COL',
    group: '02',
    placeable: true,
    destructible: true,
    powerKw: -12000,
    speedMultiplier: 1,
    stackKind: 'processor',
    accent: 'purple',
    buildCost: {
      titanium_alloy: 40,
      frame_material: 32,
      super_magnetic_ring: 40,
      graphene: 20,
      processor: 16,
    },
    description: '高能粒子对撞设施：执行制重氢、奇异物质合成及临界光子裂解反物质+氢双产物（任一出口满仓触发背压 BLOCKED）。',
  },
  {
    id: 'fractionator',
    name: '分馏塔',
    code: 'FRC',
    group: '02',
    placeable: true,
    destructible: true,
    powerKw: -720,
    speedMultiplier: 1,
    stackKind: 'processor',
    accent: 'purple',
    buildCost: { steel: 16, stone_brick: 8, glass: 8, processor: 4 },
    description: '左口输入氢，按过氢流量 1%×并联数 侧口分馏产出重氢，主路回流剩余氢；重氢满仓时停止转化但主路不停流。',
  },

  // 03 // 物流
  {
    id: 'splitter',
    name: '四向分流器',
    code: 'SPL',
    group: '03',
    placeable: true,
    destructible: true,
    powerKw: 0,
    speedMultiplier: 1,
    stackKind: 'none',
    accent: 'blue',
    buildCost: { iron_ingot: 6, gear: 4, circuit_board: 2 },
    description: '左 2 进右 2 出，支持输入/输出双优先与可选物品过滤，化解双产物死锁。',
  },
  {
    id: 'spray_coater',
    name: '喷涂机',
    code: 'SPR',
    group: '03',
    placeable: true,
    destructible: true,
    powerKw: -90,
    speedMultiplier: 1,
    stackKind: 'none',
    accent: 'orange',
    buildCost: { steel: 8, gear: 8, circuit_board: 4, glass: 4 },
    description: '只占 3×1 格，拖到已有传送带的直线段上即可自动接入；增产剂 Mk.I~III 从两侧任一口送入，为通过货物喷涂增产点数（支持自喷涂扩容；缺药或停电时原样直通不堵带）。',
  },
  {
    id: 'automatic_piler',
    name: '自动集装机',
    code: 'PIL',
    group: '03',
    placeable: true,
    destructible: true,
    powerKw: -240,
    speedMultiplier: 1,
    stackKind: 'none',
    accent: 'blue',
    buildCost: { steel: 12, gear: 8, super_magnetic_ring: 4, processor: 4 },
    description: '合并两路同种货物并自动集装堆叠至已解锁层数（2~4 层），最高释放蓝带 3600/min 极限运力。',
  },
  {
    id: 'traffic_monitor',
    name: '流速监测器',
    code: 'MON',
    group: '03',
    placeable: true,
    destructible: true,
    powerKw: 0,
    speedMultiplier: 1,
    stackKind: 'none',
    accent: 'teal',
    buildCost: { iron_ingot: 6, gear: 4, magnetic_coil: 2, circuit_board: 4 },
    description: '0 kW 无损直通监测传送带流速（透传集装层数与增产喷涂，免分拣器），支持设定低于/高于/堵塞告警阈值。',
  },
  {
    id: 'belt_junction',
    name: '顺路并带接头',
    code: 'JNC',
    group: '03',
    placeable: false,
    destructible: true,
    powerKw: 0,
    speedMultiplier: 1,
    stackKind: 'none',
    accent: 'teal',
    buildCost: {},
    description: '将传送带直接拖到已有传送带上自动生成的无消耗 T 型并带接头（原版直行优先、侧插补空）。',
  },
  {
    id: 'underground_tunnel',
    name: '地下隧道',
    code: 'TUN',
    group: '03',
    placeable: true,
    destructible: true,
    powerKw: 0,
    speedMultiplier: 1,
    stackKind: 'none',
    accent: 'blue',
    buildCost: { iron_ingot: 12, stone_brick: 8, gear: 8 },
    description: '成对部署（入地口 + 出地口），跨线区段以工程虚线连接，轻松跨越挡路建筑与传送带；支持随带升级至 Mk.II / Mk.III。',
  },
  {
    id: 'storage_mini',
    name: '小储仓',
    code: 'STS',
    group: '03',
    placeable: true,
    destructible: true,
    powerKw: 0,
    speedMultiplier: 1,
    stackKind: 'none',
    accent: 'blue',
    buildCost: { iron_ingot: 4, stone_brick: 4 },
    description: '3×3 格的单物品小仓（4 格、1 进 1 出），适合贴着喷涂机存放增产剂；支持同星箱间配送自动补货，供货仓装了配送运输机时本仓无需再装。',
  },
  {
    id: 'storage_mk1',
    name: '储物仓 / 缓冲罐',
    code: 'STR',
    group: '03',
    placeable: true,
    destructible: true,
    powerKw: 0,
    speedMultiplier: 1,
    stackKind: 'vertical',
    accent: 'blue',
    buildCost: { iron_ingot: 8, stone_brick: 8 },
    description: '3 进 3 出基础仓储（30 格/层，经分拣器出入仓，支持三口独立过滤、垂直堆叠与锁格限流），右键可查看仓内内容或与背包存取。',
  },
  {
    id: 'storage_mk2',
    name: '大型储物仓',
    code: 'ST2',
    group: '03',
    placeable: true,
    destructible: true,
    powerKw: 0,
    speedMultiplier: 1,
    stackKind: 'vertical',
    accent: 'blue',
    buildCost: { steel: 16, stone_brick: 16 },
    description: '6 进 6 出大容量仓储（60 格/层、总计 12 口对齐原版，支持六口独立显式过滤、垂直堆叠与锁格限流），右键可查看仓内内容或与背包自由存取。',
  },
  {
    id: 'fluid_tank',
    name: '储液罐',
    code: 'TNK',
    group: '03',
    placeable: true,
    destructible: true,
    powerKw: 0,
    speedMultiplier: 1,
    stackKind: 'vertical',
    accent: 'blue',
    buildCost: { iron_ingot: 16, stone_brick: 8, glass: 8 },
    description: '2 进 2 出流体专用储罐（50 格/层 = 5000 流体单位，支持独立出液口过滤与垂直堆叠）。',
  },
  {
    id: 'planetary_logistics_station',
    name: '行星内物流站',
    code: 'PLS',
    group: '03',
    placeable: true,
    destructible: true,
    powerKw: -500,
    speedMultiplier: 1,
    stackKind: 'none',
    accent: 'teal',
    buildCost: {
      steel: 40,
      titanium_ingot: 40,
      processor: 20,
      super_magnetic_ring: 12,
      plasma_exciter: 12,
    },
    description: '3 槽位行星内无人机物流枢纽（每槽上限 5000，4 进 4 出，最多装填 50 架物流运输机，待机 -500 kW / 满飞 -4.0 MW）。',
  },
  {
    id: 'interstellar_logistics_station',
    name: '星际物流站',
    code: 'ILS',
    group: '03',
    placeable: true,
    destructible: true,
    powerKw: -1000,
    speedMultiplier: 1,
    stackKind: 'none',
    accent: 'purple',
    buildCost: {
      steel: 60,
      titanium_alloy: 40,
      processor: 40,
      super_magnetic_ring: 24,
      plasma_exciter: 20,
    },
    description: '5 槽位跨星系物流枢纽（每槽上限 10000，6 进 6 出，最多装填 50 架运输机 + 10 艘星际运输船，待机 -1.0 MW / 满飞 -10.0 MW）。',
  },

  // 04 // 能源与终局
  {
    id: 'wind_turbine',
    name: '风力涡轮机',
    code: 'WND',
    group: '04',
    placeable: true,
    destructible: true,
    powerKw: 300,
    speedMultiplier: 1,
    stackKind: 'none',
    accent: 'teal',
    buildCost: { iron_ingot: 8, gear: 2, magnetic_coil: 4 },
    description: '免燃料清洁风力发电，稳定输出 +300 kW。',
  },
  {
    id: 'solar_panel',
    name: '太阳能板',
    code: 'SOL',
    group: '04',
    placeable: true,
    destructible: true,
    powerKw: 360,
    speedMultiplier: 1,
    stackKind: 'generator',
    accent: 'orange',
    buildCost: { copper_ingot: 12, circuit_board: 8, stone_brick: 8 },
    description: '免燃料光伏发电节点，单台基准 +360 kW（乘以所在星球光照系数），支持紧凑阵列并联。',
  },
  {
    id: 'geothermal_power_plant',
    name: '地热发电站',
    code: 'GEO',
    group: '04',
    placeable: true,
    destructible: true,
    powerKw: 4800,
    speedMultiplier: 1,
    stackKind: 'generator',
    accent: 'orange',
    buildCost: {
      steel: 20,
      copper_ingot: 24,
      plasma_exciter: 4,
      super_magnetic_ring: 4,
    },
    description: '左口免带直连岩浆裂缝，免燃料持续输出 +4.80 MW × 地热丰度 清洁电力（支持紧凑阵列并联）。',
  },
  {
    id: 'thermal_power_plant',
    name: '火力发电厂',
    code: 'THM',
    group: '04',
    placeable: true,
    destructible: true,
    powerKw: 2160,
    speedMultiplier: 1,
    stackKind: 'generator',
    accent: 'orange',
    buildCost: { iron_ingot: 16, stone_brick: 8, gear: 8, magnetic_coil: 8 },
    description: '满载发电 +2.16 MW（支持紧凑阵列并联）：消耗煤(30/m)、高能石墨(12/m)、原油(20/m)、精炼油(18/m)、氢(9/m)或氢燃料棒(1.5/m)。',
  },
  {
    id: 'accumulator_node',
    name: '蓄电器阵列',
    code: 'ACC',
    group: '04',
    placeable: true,
    destructible: true,
    powerKw: 0,
    speedMultiplier: 1,
    stackKind: 'generator',
    accent: 'teal',
    buildCost: { accumulator: 1 },
    description: '单台储能 90 MJ，充放上限 ±1.5 MW；所在星球盈余时自动吸收余电，亏空时自动放电削峰填谷。',
  },
  {
    id: 'energy_exchanger',
    name: '能量枢纽',
    code: 'EXC',
    group: '04',
    placeable: true,
    destructible: true,
    powerKw: 0,
    speedMultiplier: 1,
    stackKind: 'generator',
    accent: 'orange',
    buildCost: {
      titanium_alloy: 32,
      steel: 32,
      processor: 24,
      super_magnetic_ring: 16,
    },
    description: '跨星球电池充放电枢纽（±45.0 MW，2s/颗，支持紧凑阵列并联）：充电模式将蓄电器充至满蓄电器，放电模式释放 +45 MW 并吐出空蓄电器。',
  },
  {
    id: 'mini_fusion_plant',
    name: '微型聚变发电站',
    code: 'FUS',
    group: '04',
    placeable: true,
    destructible: true,
    powerKw: 15000,
    speedMultiplier: 1,
    stackKind: 'generator',
    accent: 'blue',
    buildCost: {
      titanium_alloy: 24,
      super_magnetic_ring: 20,
      carbon_nanotube: 16,
      processor: 8,
    },
    description: '紧凑高能核聚变电站：消耗氘核燃料棒 1.0/min，稳定输出 +15.0 MW 清洁电力（支持紧凑阵列并联）。',
  },
  {
    id: 'artificial_star',
    name: '人造恒星',
    code: 'SUN',
    group: '04',
    placeable: true,
    destructible: true,
    powerKw: 72000,
    speedMultiplier: 1,
    stackKind: 'generator',
    accent: 'orange',
    buildCost: {
      titanium_alloy: 48,
      frame_material: 40,
      strange_matter: 16,
      quantum_chip: 16,
      annihilation_constraint_sphere: 8,
    },
    description: '终极反物质湮灭电站：满载消耗反物质燃料棒 0.5/min，稳定爆发 +72.00 MW 巨量电力（Mk.III 喷涂最高 +144.00 MW，按负载节流慢烧）。',
  },
  {
    id: 'matrix_lab',
    name: '矩阵研究站',
    code: 'LAB',
    group: '04',
    placeable: true,
    destructible: true,
    powerKw: -480,
    speedMultiplier: 1,
    stackKind: 'vertical',
    accent: 'blue',
    buildCost: { iron_ingot: 12, copper_ingot: 8, circuit_board: 8, magnetic_coil: 8 },
    description: '支持垂直堆叠；可切换六色矩阵合成（蓝/红/黄/紫/绿/白）或科研上传模式（合计 4/m/层，需由传送带接入必需矩阵并按课题配比同步分摊消耗）。',
  },
  {
    id: 'matrix_lab_mk2',
    name: '自演化研究站',
    code: 'LB2',
    group: '04',
    placeable: true,
    destructible: true,
    powerKw: -1440,
    speedMultiplier: 2,
    stackKind: 'vertical',
    accent: 'purple',
    buildCost: {
      titanium_alloy: 24,
      titanium_glass: 24,
      quantum_chip: 8,
      strange_matter: 4,
    },
    description: '高阶自演化矩阵设施，支持垂直堆叠；六色矩阵合成速度 2.00x，科研上传速率合计 8/m/层（需由传送带接入必需矩阵并按课题配比同步分摊消耗）。',
  },
  {
    id: 'em_rail_ejector',
    name: '电磁轨道弹射器',
    code: 'EMR',
    group: '04',
    placeable: true,
    destructible: true,
    powerKw: -1200,
    speedMultiplier: 1,
    stackKind: 'generator',
    accent: 'orange',
    buildCost: {
      iron_ingot: 32,
      gear: 24,
      circuit_board: 16,
      magnetic_coil: 16,
      plasma_exciter: 6,
    },
    description: '消耗输入的太阳帆发射入所属恒星轨道，最高 10 枚/min/台，构建戴森云并供给戴森壳吸收（支持紧凑阵列并联）。',
  },
  {
    id: 'ray_receiver',
    name: '射线接收站',
    code: 'RAY',
    group: '04',
    placeable: true,
    destructible: true,
    powerKw: 15000,
    speedMultiplier: 1,
    stackKind: 'generator',
    accent: 'purple',
    buildCost: {
      iron_ingot: 32,
      copper_ingot: 24,
      circuit_board: 20,
      magnetic_coil: 20,
      plasma_exciter: 6,
    },
    description: '支持并网发电 (+15 MW/台) 与光子生成 (3 临界光子/m/台) 双模式；输入引力透镜催化 2.0×（Mk.III 喷涂最高 4.0×）。',
  },
  {
    id: 'vertical_launching_silo',
    name: '垂直发射井',
    code: 'SLO',
    group: '04',
    placeable: true,
    destructible: true,
    powerKw: -18000,
    speedMultiplier: 1,
    stackKind: 'generator',
    accent: 'orange',
    buildCost: {
      titanium_alloy: 48,
      frame_material: 32,
      super_magnetic_ring: 24,
      processor: 24,
    },
    description: '发射小型运载火箭（最高 2.5 枚/min/台）搭建多层永久戴森球壳结构点（每发 +10 结构点，支持紧凑阵列并联）。',
  },

  // 05 // 蓝图子模块
  {
    id: 'blueprint_module',
    name: '封装子模块',
    code: 'MOD',
    group: '05',
    placeable: false,
    destructible: true,
    powerKw: 0,
    speedMultiplier: 1,
    stackKind: 'none',
    accent: 'purple',
    buildCost: {},
    description: '由多个加工/物流节点封装而成的黑盒复合子模块，支持真实内部演算与拆解展开。',
  },
];

export const BUILDINGS_BY_ID: Record<BuildingId, BuildingDef> = Object.fromEntries(
  BUILDINGS_LIST.map((b) => [b.id, b]),
) as Record<BuildingId, BuildingDef>;

export const PALETTE_GROUP_LABELS: Record<'01' | '02' | '03' | '04' | '05', string> = {
  '01': '01 // 资源采集',
  '02': '02 // 冶炼与制造',
  '03': '03 // 物流设施',
  '04': '04 // 能源与科研终局',
  '05': '05 // 封装子模块',
};

/**
 * Same-family in-place upgrade/downgrade chains.
 * STRICT RULE: planetary_logistics_station & interstellar_logistics_station stay strictly independent.
 */
export const BUILDING_UPGRADE_CHAINS: readonly (readonly BuildingId[])[] = [
  ['miner_mk1', 'miner_mk2'],
  ['arc_smelter', 'plane_smelter'],
  ['assembler_mk1', 'assembler_mk2', 'assembler_mk3'],
  ['chemical_plant', 'chemical_plant_mk2'],
  ['storage_mk1', 'storage_mk2'],
  ['matrix_lab', 'matrix_lab_mk2'],
];

/** Solid storage boxes that accept warehouse logistics bots and box-to-box delivery. */
export function isStorageBoxBuilding(buildingId: BuildingId | undefined): boolean {
  return (
    buildingId === 'storage_mini' ||
    buildingId === 'storage_mk1' ||
    buildingId === 'storage_mk2'
  );
}

/** Slot-based containers: every storage box plus the fluid tank. */
export function isSlotStorageBuilding(buildingId: BuildingId | undefined): boolean {
  return isStorageBoxBuilding(buildingId) || buildingId === 'fluid_tank';
}

export function getBuildingUpgradeChain(
  buildingId: BuildingId,
): readonly BuildingId[] | null {
  for (const chain of BUILDING_UPGRADE_CHAINS) {
    if (chain.includes(buildingId)) {
      return chain;
    }
  }
  return null;
}

export function getNextBuildingTier(buildingId: BuildingId): BuildingId | null {
  const chain = getBuildingUpgradeChain(buildingId);
  if (!chain) return null;
  const idx = chain.indexOf(buildingId);
  if (idx < 0 || idx >= chain.length - 1) return null;
  return chain[idx + 1] ?? null;
}

export function getPrevBuildingTier(buildingId: BuildingId): BuildingId | null {
  const chain = getBuildingUpgradeChain(buildingId);
  if (!chain) return null;
  const idx = chain.indexOf(buildingId);
  if (idx <= 0) return null;
  return chain[idx - 1] ?? null;
}

/**
 * Maps a placeable building type to the manufactured item consumed when placing
 * (and refunded when demolishing) one unit.
 * Note: `accumulator_node` reuses the existing `accumulator` item.
 */
export function getBuildingItemId(buildingId: BuildingId): ItemId | null {
  if (buildingId === 'accumulator_node') return 'accumulator';
  const def = BUILDINGS_BY_ID[buildingId];
  if (!def || !def.placeable) return null;
  return buildingId as ItemId;
}

/**
 * Placement cost (in finished building items) for placing `count` units of a building.
 */
export function getBuildingPlacementCost(
  buildingId: BuildingId,
  count = 1,
): MaterialCost {
  const n = Math.max(0, Math.floor(count || 0));
  if (n <= 0) return {};
  const itemId = getBuildingItemId(buildingId);
  if (!itemId) return {};
  return { [itemId]: n };
}

export function computeBuildingTransitionDelta(
  fromId: BuildingId,
  toId: BuildingId,
  stackCount = 1,
): { spend: MaterialCost; refund: MaterialCost } {
  const spend: MaterialCost = {};
  const refund: MaterialCost = {};
  if (fromId === toId) return { spend, refund };

  const count = Math.max(1, Math.floor(stackCount || 1));
  const fromItem = getBuildingItemId(fromId);
  const toItem = getBuildingItemId(toId);
  if (toItem) spend[toItem] = count;
  if (fromItem) refund[fromItem] = count;
  return { spend, refund };
}
