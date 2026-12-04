import type { BeltTier } from '@/data/belts';
import type { BuildingId, MaterialCost } from '@/data/buildings';
import type { ItemId } from '@/data/items';
import type { RecipeId } from '@/data/recipes';

export type ThemeMode = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export type SemanticTone = 'teal' | 'blue' | 'orange' | 'red' | 'purple' | 'muted';

export type SimulationSpeed = 0 | 1 | 2 | 4;

export type SplitterMode = 'even' | 'top_priority' | 'bottom_priority';
export type LabMode = 'craft' | 'research';
export type NodeRotation = 0 | 90 | 180 | 270;

export interface BlueprintPortMapping {
  handleId: string;
  label: string;
  internalNodeId: string;
  internalHandleId: string;
  itemId?: ItemId;
}

export interface BlueprintInternalNode {
  id: string;
  position: { x: number; y: number };
  data: FactoryNodeData;
}

export interface BlueprintInternalEdge {
  id: string;
  source: string;
  sourceHandle?: string | null;
  target: string;
  targetHandle?: string | null;
  beltTier: BeltTier;
}

export interface BlueprintModuleSpec {
  templateId: string;
  name: string;
  code: string;
  internalNodes: BlueprintInternalNode[];
  internalEdges: BlueprintInternalEdge[];
  inputPorts: BlueprintPortMapping[];
  outputPorts: BlueprintPortMapping[];
  buildCost: MaterialCost;
  totalBasePowerKw: number;
}

export interface FactoryNodeData extends Record<string, unknown> {
  buildingId: BuildingId;
  label: string;
  enabled: boolean;
  stackCount: number;
  /** Port flow orientation in degrees: 0 (L->R), 90 (T->B), 180 (R->L), 270 (B->T) */
  rotation?: NodeRotation;
  /** For ore_vein */
  veinResource?: ItemId;
  veinPorts?: number;
  veinYieldRate?: number;
  /** For processors & matrix_lab (craft mode) */
  recipeId?: RecipeId;
  /** For matrix_lab */
  labMode?: LabMode;
  /** For splitter */
  splitterMode?: SplitterMode;
  splitterFilterItem?: ItemId | null;
  /** For storage_mk1 */
  storageSyncMaterials?: boolean;
  /** Automated intake slot cap ratio for storage_mk1 (0.25 | 0.5 | 0.75 | 1) */
  storageLimitRatio?: number;
  /** For blueprint_module */
  blueprint?: BlueprintModuleSpec;
  notes?: string;
}

export interface EngineeringEdgeData extends Record<string, unknown> {
  beltTier: BeltTier;
  itemId?: ItemId;
  label?: string;
  tone?: SemanticTone;
}

export interface CanvasBoard {
  id: string;
  code: string;
  name: string;
  createdAt: number;
}

export interface SaveSummary {
  powerGenMW: number;
  powerReqMW: number;
  solarSails: number;
  dysonPowerMW: number;
  blueRate: number;
  redRate: number;
  techUnlocked: number;
  nodeCount: number;
  boardCount: number;
}
