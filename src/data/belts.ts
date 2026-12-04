import type { SemanticTone } from '@/types';

export type BeltTier = 1 | 2 | 3;

export interface BeltSpec {
  tier: BeltTier;
  code: string;
  name: string;
  ratePerMin: number;
  ratePerSec: number;
  tone: SemanticTone;
  requiredTechId: 'basic_industry' | 'vertical_logistics_1' | 'hyper_logistics_2';
}

export const BELT_SPECS: Record<BeltTier, BeltSpec> = {
  1: {
    tier: 1,
    code: 'Mk.I',
    name: '黄带 Mk.I',
    ratePerMin: 120,
    ratePerSec: 2,
    tone: 'orange',
    requiredTechId: 'basic_industry',
  },
  2: {
    tier: 2,
    code: 'Mk.II',
    name: '绿带 Mk.II',
    ratePerMin: 300,
    ratePerSec: 5,
    tone: 'teal',
    requiredTechId: 'vertical_logistics_1',
  },
  3: {
    tier: 3,
    code: 'Mk.III',
    name: '蓝带 Mk.III',
    ratePerMin: 900,
    ratePerSec: 15,
    tone: 'blue',
    requiredTechId: 'hyper_logistics_2',
  },
};

export const BELT_TIER_LIST: BeltSpec[] = [BELT_SPECS[1], BELT_SPECS[2], BELT_SPECS[3]];
