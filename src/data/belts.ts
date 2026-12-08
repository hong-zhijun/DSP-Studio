import type { ItemId } from './items';
import type { SemanticTone } from '@/types';

export type BeltTier = 1 | 2 | 3;

export type BeltMaterialCost = Partial<Record<ItemId, number>>;

export interface BeltSpec {
  tier: BeltTier;
  code: string;
  name: string;
  iconId: 'belt_mk1' | 'belt_mk2' | 'belt_mk3';
  ratePerMin: number;
  ratePerSec: number;
  tone: SemanticTone;
  requiredTechId: 'basic_industry' | 'vertical_logistics_1' | 'hyper_logistics_2';
  /** Direct construction cost per billed segment (mirrors DSP 3-tile recipe batch) */
  unitBuildCost: BeltMaterialCost;
  /** Incremental upgrade cost per billed segment from tier - 1 -> tier */
  upgradeFromPrevCost: BeltMaterialCost;
}

/** World-pixel span billed as 1 DSP conveyor batch (3 tiles) */
export const BELT_PIXELS_PER_SEGMENT = 160;

export const BELT_SPECS: Record<BeltTier, BeltSpec> = {
  1: {
    tier: 1,
    code: 'Mk.I',
    name: '黄带 Mk.I',
    iconId: 'belt_mk1',
    ratePerMin: 180,
    ratePerSec: 3,
    tone: 'orange',
    requiredTechId: 'basic_industry',
    unitBuildCost: { iron_ingot: 2, gear: 1 },
    upgradeFromPrevCost: {},
  },
  2: {
    tier: 2,
    code: 'Mk.II',
    name: '绿带 Mk.II',
    iconId: 'belt_mk2',
    ratePerMin: 360,
    ratePerSec: 6,
    tone: 'teal',
    requiredTechId: 'vertical_logistics_1',
    unitBuildCost: { iron_ingot: 2, gear: 1, electromagnetic_turbine: 1 },
    upgradeFromPrevCost: { electromagnetic_turbine: 1 },
  },
  3: {
    tier: 3,
    code: 'Mk.III',
    name: '蓝带 Mk.III',
    iconId: 'belt_mk3',
    ratePerMin: 900,
    ratePerSec: 15,
    tone: 'blue',
    requiredTechId: 'hyper_logistics_2',
    unitBuildCost: {
      iron_ingot: 2,
      gear: 1,
      electromagnetic_turbine: 1,
      super_magnetic_ring: 1,
      graphene: 1,
    },
    upgradeFromPrevCost: { super_magnetic_ring: 1, graphene: 1 },
  },
};

export const BELT_TIER_LIST: BeltSpec[] = [BELT_SPECS[1], BELT_SPECS[2], BELT_SPECS[3]];

export function computeBeltSegmentsFromLength(lengthPx: number): number {
  if (!Number.isFinite(lengthPx) || lengthPx <= 0) return 1;
  return Math.max(1, Math.ceil(lengthPx / BELT_PIXELS_PER_SEGMENT));
}

export function getBeltItemId(tier: BeltTier): ItemId {
  return BELT_SPECS[tier]?.iconId ?? 'belt_mk1';
}

export function computeBeltRawMaterialCost(
  tier: BeltTier,
  segments: number,
): BeltMaterialCost {
  const count = Math.max(1, Math.floor(segments || 1));
  const unit = BELT_SPECS[tier]?.unitBuildCost ?? BELT_SPECS[1].unitBuildCost;
  const out: BeltMaterialCost = {};
  for (const [k, v] of Object.entries(unit)) {
    if (typeof v === 'number' && v > 0) {
      out[k as ItemId] = v * count;
    }
  }
  return out;
}

/**
 * Placement cost (in finished conveyor belt items) for laying `segments` billed belt units.
 */
export function computeBeltBuildCost(
  tier: BeltTier,
  segments: number,
): BeltMaterialCost {
  const count = Math.max(1, Math.floor(segments || 1));
  return { [getBeltItemId(tier)]: count };
}

export function computeBeltTransitionDelta(
  fromTier: BeltTier,
  toTier: BeltTier,
  segments: number,
): { spend: BeltMaterialCost; refund: BeltMaterialCost } {
  const spend: BeltMaterialCost = {};
  const refund: BeltMaterialCost = {};
  if (fromTier === toTier) return { spend, refund };

  const count = Math.max(1, Math.floor(segments || 1));
  const fromCost = computeBeltBuildCost(fromTier, count);
  const toCost = computeBeltBuildCost(toTier, count);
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
