import type { SemanticTone } from '@/types';

export type ItemId =
  | 'iron_ore'
  | 'copper_ore'
  | 'stone_ore'
  | 'coal_ore'
  | 'water'
  | 'crude_oil'
  | 'iron_ingot'
  | 'copper_ingot'
  | 'magnet'
  | 'stone_brick'
  | 'glass'
  | 'energetic_graphite'
  | 'refined_oil'
  | 'hydrogen'
  | 'gear'
  | 'magnetic_coil'
  | 'circuit_board'
  | 'electric_motor'
  | 'electromagnetic_turbine'
  | 'super_magnetic_ring'
  | 'prism'
  | 'photon_combiner'
  | 'sulfuric_acid'
  | 'graphene'
  | 'em_matrix'
  | 'energy_matrix'
  | 'solar_sail';

export type ItemCategory =
  | 'raw'
  | 'smelt'
  | 'fluid'
  | 'component'
  | 'chemical'
  | 'endgame';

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
  /** Fuel consumption rate (/min) inside thermal_power_plant (+2.16 MW) */
  fuelBurnRatePerMin?: number;
  /** Whether this item belongs to the 6 core engineering building materials */
  isBuildingMaterial?: boolean;
}

export const BACKPACK_SLOT_LIMIT = 20;
export const STORAGE_SLOTS_PER_STACK = 20;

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
    fuelBurnRatePerMin: 60,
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
    fuelBurnRatePerMin: 24,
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
    fuelBurnRatePerMin: 40,
  },
  {
    id: 'hydrogen',
    name: '氢',
    shortCode: 'H2',
    category: 'fluid',
    state: 'fluid',
    tone: 'blue',
    stackSize: 100,
    fuelBurnRatePerMin: 18,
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
    id: 'solar_sail',
    name: '太阳帆',
    shortCode: 'SAL',
    category: 'endgame',
    state: 'solid',
    tone: 'orange',
    stackSize: 100,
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
] as const;

export type BuildingMaterialId = (typeof BUILDING_MATERIAL_IDS)[number];

export type MaterialPool = Record<BuildingMaterialId, number>;

export const STARTER_MATERIALS: MaterialPool = {
  iron_ingot: 100,
  copper_ingot: 60,
  stone_brick: 40,
  gear: 40,
  magnetic_coil: 30,
  circuit_board: 30,
};

export const THERMAL_FUEL_IDS: ItemId[] = [
  'coal_ore',
  'energetic_graphite',
  'refined_oil',
  'hydrogen',
];

export const SOLID_ORE_IDS: ItemId[] = [
  'iron_ore',
  'copper_ore',
  'stone_ore',
  'coal_ore',
];

export function isBuildingMaterial(itemId: ItemId): itemId is BuildingMaterialId {
  return Boolean(ITEMS_BY_ID[itemId]?.isBuildingMaterial);
}

export function isThermalFuel(itemId: ItemId): boolean {
  return ITEMS_BY_ID[itemId]?.fuelBurnRatePerMin !== undefined;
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
