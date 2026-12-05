import type { BeltTier } from '@/data/belts';
import type { BuildingId, MaterialCost } from '@/data/buildings';
import type { ItemId } from '@/data/items';
import type { RecipeId } from '@/data/recipes';
import type { SorterTier } from '@/data/sorters';

export type ThemeMode = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export type SemanticTone = 'teal' | 'blue' | 'orange' | 'red' | 'purple' | 'muted';

export type SimulationSpeed = 0 | 1 | 2 | 4;

export type SplitterMode = 'even' | 'top_priority' | 'bottom_priority';
export type SplitterInputPriority = 'balanced' | 'top_priority' | 'bottom_priority';
export type ProliferatorTier = 0 | 1 | 2 | 3;
export type ProliferatorMode = 'extra' | 'speedup';
export type LabMode = 'craft' | 'research';
export type NodeRotation = 0 | 90 | 180 | 270;
export type TunnelRole = 'entry' | 'exit';
export type LogisticsMode = 'supply' | 'demand' | 'storage';
export type ExchangerMode = 'charge' | 'discharge' | 'standby';
export type ReceiverMode = 'power' | 'photon';
export type PlanetKind =
  | 'terrestrial'
  | 'desert'
  | 'ice_giant_moon'
  | 'gas_giant'
  | 'lava_acid'
  | 'blue_giant_moon';
export type StarSystemId = 'home' | 'volcanic' | 'blue_giant';

export interface DysonShellLayerConfig {
  layerIndex: 1 | 2 | 3 | 4;
  enabled: boolean;
  orbitRadiusAu: number;
  inclinationDeg: number;
  targetStructurePoints: number;
  structurePoints: number;
  cellPoints: number;
}

export type PortKind =
  | 'vein'
  | 'vein_solid'
  | 'vein_water'
  | 'vein_oil'
  | 'vein_orbital'
  | 'underground'
  | 'item'
  | 'fluid'
  | 'fuel'
  | 'material'
  | 'matrix'
  | 'any';

export interface LogisticsSlotConfig {
  itemId: ItemId | null;
  localMode: LogisticsMode;
  remoteMode?: LogisticsMode;
  maxQuota: number;
}

export interface BlueprintPortMapping {
  handleId: string;
  label: string;
  internalNodeId: string;
  internalHandleId: string;
  itemId?: ItemId;
  kind?: PortKind;
}

export interface BlueprintInternalNode {
  id: string;
  position: { x: number; y: number };
  data: FactoryNodeData;
}

export interface BeltWaypoint {
  x: number;
  y: number;
}

export interface BlueprintInternalEdge {
  id: string;
  source: string;
  sourceHandle?: string | null;
  target: string;
  targetHandle?: string | null;
  beltTier: BeltTier;
  sorterTier?: SorterTier;
  sorterCount?: number;
  sorterPaidCost?: MaterialCost;
  isUnderground?: boolean;
  waypoints?: BeltWaypoint[];
  billedSegments?: number;
  paidCost?: MaterialCost;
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
  /** Proliferator operating mode ('extra' = extra products, 'speedup' = production speedup) */
  proliferatorMode?: ProliferatorMode;
  /** For matrix_lab */
  labMode?: LabMode;
  /** For splitter */
  splitterMode?: SplitterMode;
  splitterInputPriority?: SplitterInputPriority;
  splitterFilterItem?: ItemId | null;
  /** For storage_mk1 / storage_mk2 */
  storageSyncMaterials?: boolean;
  /** Automated intake slot cap ratio for storage_mk1 / storage_mk2 (0.25 | 0.5 | 0.75 | 1) */
  storageLimitRatio?: number;
  /** Explicit output item filter for storage_mk1 (null/undefined = auto match) */
  storageOutFilter?: ItemId | null;
  /** Per-output-handle explicit item filters for PLS, ILS, fluid_tank, and storage_mk2 */
  portOutFilters?: Record<string, ItemId | null>;
  /** Configured logistics slots for PLS (3 slots) and ILS (5 slots) */
  logisticsSlots?: LogisticsSlotConfig[];
  /** Loaded warehouse logistics bots (storage_mk1 / storage_mk2, max 10) */
  botCount?: number;
  /** Loaded planetary logistics drones (PLS/ILS, max 50) */
  droneCount?: number;
  /** Loaded interstellar logistics vessels (ILS, max 10) */
  vesselCount?: number;
  /** Loaded space warpers for cross-star-system ILS voyages (max 200) */
  warperCount?: number;
  /** Operating mode for energy_exchanger */
  exchangerMode?: ExchangerMode;
  /** Operating mode for ray_receiver ('power' | 'photon') */
  receiverMode?: ReceiverMode;
  /** For underground_tunnel */
  tunnelRole?: TunnelRole;
  tunnelPairId?: string;
  tunnelCode?: string;
  /** For blueprint_module */
  blueprint?: BlueprintModuleSpec;
  notes?: string;
}

export interface EngineeringEdgeData extends Record<string, unknown> {
  beltTier: BeltTier;
  /** Sorter (claw) tier mounted on sorter-gated endpoint ports (1..4) */
  sorterTier?: SorterTier;
  /** Number of sorter-gated endpoints on this edge (0, 1, or 2) */
  sorterCount?: number;
  /** Exact material cost paid for endpoint sorters (100% refunded on demolish) */
  sorterPaidCost?: MaterialCost;
  itemId?: ItemId;
  label?: string;
  tone?: SemanticTone;
  /** Underground dashed link between paired tunnel entry & exit */
  isUnderground?: boolean;
  /** Free vein-to-extractor coupling line */
  isVeinCoupling?: boolean;
  /** User-defined custom orthogonal corner waypoints (snapped to 20px CAD grid) */
  waypoints?: BeltWaypoint[];
  /** Billed belt segment units locked at placement time */
  billedSegments?: number;
  /** Exact material cost paid for this belt (100% refunded on demolish) */
  paidCost?: MaterialCost;
}

export interface CanvasBoard {
  id: string;
  code: string;
  name: string;
  createdAt: number;
  planetSlot?: 1 | 2 | 3 | 4 | 5 | 6;
  planetKind?: PlanetKind;
  solarMultiplier?: number;
  starSystem?: StarSystemId;
}

export type CanvasBoardMeta = CanvasBoard;

export interface SaveSummary {
  powerGenMW: number;
  powerReqMW: number;
  solarSails: number;
  dysonPowerMW: number;
  dysonStructurePoints?: number;
  dysonCellSails?: number;
  blueRate: number;
  redRate: number;
  yellowRate?: number;
  purpleRate?: number;
  greenRate?: number;
  whiteRate?: number;
  totalUniverseMatrixUploaded?: number;
  techUnlocked: number;
  nodeCount: number;
  boardCount: number;
}
