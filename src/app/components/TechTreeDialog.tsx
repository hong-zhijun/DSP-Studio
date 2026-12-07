import {
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  Backpack,
  Check,
  Crosshair,
  Globe,
  Infinity as InfinityIcon,
  Layers,
  ListOrdered,
  Lock,
  Maximize2,
  Minus,
  Plane,
  Play,
  Plus,
  Sun,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import {
  AppButton,
  AppDialog,
  AppTooltip,
  GameIcon,
  HelpHint,
  IconButton,
  SegmentedBar,
  StateTag,
} from '@/components/ui';
import { BELT_SPECS } from '@/data/belts';
import { BUILDINGS_BY_ID } from '@/data/buildings';
import { ITEMS_BY_ID } from '@/data/items';
import { RECIPES_BY_ID } from '@/data/recipes';
import { SORTER_SPECS } from '@/data/sorters';
import { getSolarSystemPlanetTemplate } from '@/data/starterPlanet';
import {
  MAX_RESEARCH_QUEUE,
  TECH_BY_ID,
  TECH_TREE_LIST,
  buildEnqueuedResearchQueue,
  canResearchTech,
  computeTechPrerequisiteChain,
  getEffectiveMiningMultiplier,
  getInfiniteTechLevel,
  getLogisticsBonusMultiplier,
  getLogisticsCarrierMultiplier,
  getRayTransmissionEfficiency,
  getRequiredTechMatrices,
  getResearchSpeedMultiplier,
  getVeinConsumptionRatio,
  isVictoryUnlocked,
  removeTechAndDependentsFromQueue,
  reorderResearchQueue,
  type TechDef,
  type TechId,
} from '@/data/techTree';
import type { TechProgressEntry } from '@/engine/protocol';
import { cn } from '@/lib/cn';
import {
  clearResearchQueue,
  enqueueResearchTech,
  removeResearchQueueTech,
  reorderResearchQueueTech,
} from '@/services/factoryActions';
import { useAuthStore, useRuntimeStore } from '@/stores';
import type { SemanticTone } from '@/types';

export interface TechTreeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const EMPTY_TECH_QUEUE: readonly TechId[] = [];
const REGULAR_TECH_COUNT = TECH_TREE_LIST.filter((t) => !t.isInfinite).length;

interface TechIconSpec {
  kind: 'item' | 'building' | 'planet';
  id: string;
  fallbackCode: string;
  fallbackTone: SemanticTone;
}

const TECH_ICON_MAP: Record<TechId, TechIconSpec> = {
  basic_industry: { kind: 'building', id: 'matrix_lab', fallbackCode: 'LAB', fallbackTone: 'blue' },
  thermal_power: { kind: 'building', id: 'thermal_power_plant', fallbackCode: 'THM', fallbackTone: 'orange' },
  fluid_optics: { kind: 'building', id: 'water_pump', fallbackCode: 'PMP', fallbackTone: 'blue' },
  plasma_refining: { kind: 'building', id: 'oil_refinery', fallbackCode: 'REF', fallbackTone: 'orange' },
  energy_matrix_tech: { kind: 'item', id: 'energy_matrix', fallbackCode: 'RED', fallbackTone: 'red' },
  vertical_logistics_1: { kind: 'building', id: 'belt_mk2', fallbackCode: 'MK2', fallbackTone: 'teal' },
  solar_photon: { kind: 'building', id: 'solar_panel', fallbackCode: 'SOL', fallbackTone: 'orange' },
  chemical_tech: { kind: 'building', id: 'chemical_plant', fallbackCode: 'CHM', fallbackTone: 'purple' },
  graphene_mk2: { kind: 'building', id: 'assembler_mk2', fallbackCode: 'AS2', fallbackTone: 'teal' },
  dyson_swarm_tech: { kind: 'building', id: 'em_rail_ejector', fallbackCode: 'EMR', fallbackTone: 'orange' },
  ray_receiver_tech: { kind: 'building', id: 'ray_receiver', fallbackCode: 'RAY', fallbackTone: 'purple' },
  hyper_logistics_2: { kind: 'building', id: 'belt_mk3', fallbackCode: 'MK3', fallbackTone: 'blue' },
  steel_thruster: { kind: 'building', id: 'storage_mk2', fallbackCode: 'ST2', fallbackTone: 'blue' },
  semiconductor_processor: { kind: 'item', id: 'processor', fallbackCode: 'CPU', fallbackTone: 'teal' },
  proliferator_tech_1: { kind: 'building', id: 'spray_coater', fallbackCode: 'SPR', fallbackTone: 'orange' },
  planetary_exploration_1: { kind: 'planet', id: 'desert', fallbackCode: 'P02', fallbackTone: 'orange' },
  structure_matrix_tech: { kind: 'item', id: 'structure_matrix', fallbackCode: 'YLW', fallbackTone: 'orange' },
  planetary_logistics: { kind: 'building', id: 'planetary_logistics_station', fallbackCode: 'PLS', fallbackTone: 'teal' },
  titanium_alloy_fluid: { kind: 'item', id: 'titanium_alloy', fallbackCode: 'TIA', fallbackTone: 'blue' },
  proliferator_tech_2: { kind: 'building', id: 'automatic_piler', fallbackCode: 'PIL', fallbackTone: 'blue' },
  fractionation_storage: { kind: 'building', id: 'fractionator', fallbackCode: 'FRC', fallbackTone: 'purple' },
  interstellar_logistics: { kind: 'building', id: 'interstellar_logistics_station', fallbackCode: 'ILS', fallbackTone: 'purple' },
  information_matrix_tech: { kind: 'item', id: 'information_matrix', fallbackCode: 'PRP', fallbackTone: 'purple' },
  deuterium_fusion: { kind: 'building', id: 'mini_fusion_plant', fallbackCode: 'FUS', fallbackTone: 'blue' },
  proliferator_tech_3: { kind: 'item', id: 'proliferator_mk3', fallbackCode: 'PR3', fallbackTone: 'purple' },
  gas_giant_harvest: { kind: 'building', id: 'orbital_collector', fallbackCode: 'ORB', fallbackTone: 'purple' },
  plane_hyper_industry: { kind: 'building', id: 'plane_smelter', fallbackCode: 'PSM', fallbackTone: 'purple' },
  dyson_shell_rocket: { kind: 'building', id: 'vertical_launching_silo', fallbackCode: 'SLO', fallbackTone: 'orange' },
  titanium_glass_casimir: { kind: 'item', id: 'casimir_crystal', fallbackCode: 'CAS', fallbackTone: 'purple' },
  quantum_chemical_chip: { kind: 'building', id: 'chemical_plant_mk2', fallbackCode: 'CH2', fallbackTone: 'purple' },
  particle_collider_strange: { kind: 'building', id: 'particle_collider', fallbackCode: 'COL', fallbackTone: 'purple' },
  gravity_matrix_photon: { kind: 'item', id: 'gravity_matrix', fallbackCode: 'GRN', fallbackTone: 'teal' },
  space_warper_systems: { kind: 'item', id: 'space_warper', fallbackCode: 'WRP', fallbackTone: 'purple' },
  self_evolving_lab_tech: { kind: 'building', id: 'matrix_lab_mk2', fallbackCode: 'LB2', fallbackTone: 'purple' },
  antimatter_artificial_star: { kind: 'building', id: 'artificial_star', fallbackCode: 'SUN', fallbackTone: 'orange' },
  deep_space_expedition: { kind: 'planet', id: 'blue_giant_moon', fallbackCode: 'P06', fallbackTone: 'blue' },
  universe_matrix_tech: { kind: 'item', id: 'universe_matrix', fallbackCode: 'WHT', fallbackTone: 'blue' },
  mission_accomplished: { kind: 'item', id: 'universe_matrix', fallbackCode: 'WIN', fallbackTone: 'teal' },
  inf_vein_utilization: { kind: 'building', id: 'miner_mk2', fallbackCode: '∞MN', fallbackTone: 'blue' },
  inf_ray_transmission: { kind: 'building', id: 'ray_receiver', fallbackCode: '∞RY', fallbackTone: 'purple' },
  inf_logistics_carrier: { kind: 'item', id: 'logistics_vessel', fallbackCode: '∞LG', fallbackTone: 'teal' },
  inf_research_speed: { kind: 'building', id: 'matrix_lab_mk2', fallbackCode: '∞RS', fallbackTone: 'purple' },
};

// DSP-style horizontal DAG grid coordinates (col: 0..14, row: 0..4.5)
const TECH_GRID_LAYOUT: Record<TechId, { col: number; row: number }> = {
  basic_industry: { col: 0, row: 2 },
  thermal_power: { col: 1, row: 1 },
  fluid_optics: { col: 1, row: 2 },
  plasma_refining: { col: 2, row: 2 },
  energy_matrix_tech: { col: 3, row: 2 },

  solar_photon: { col: 4, row: 0 },
  chemical_tech: { col: 4, row: 1 },
  vertical_logistics_1: { col: 4, row: 2 },
  steel_thruster: { col: 4, row: 3 },
  semiconductor_processor: { col: 4, row: 4 },

  graphene_mk2: { col: 5, row: 1 },
  structure_matrix_tech: { col: 5, row: 2 },
  proliferator_tech_1: { col: 5, row: 3 },
  planetary_exploration_1: { col: 5, row: 4 },

  dyson_swarm_tech: { col: 6, row: 0 },
  hyper_logistics_2: { col: 6, row: 1.5 },
  titanium_alloy_fluid: { col: 6, row: 3 },

  ray_receiver_tech: { col: 7, row: 0 },
  fractionation_storage: { col: 7, row: 1 },
  information_matrix_tech: { col: 7, row: 2 },
  proliferator_tech_2: { col: 7, row: 3 },
  planetary_logistics: { col: 7, row: 4 },

  deuterium_fusion: { col: 8, row: 0.5 },
  plane_hyper_industry: { col: 8, row: 1.5 },
  titanium_glass_casimir: { col: 8, row: 2.5 },
  proliferator_tech_3: { col: 8, row: 3.5 },
  interstellar_logistics: { col: 8, row: 4.5 },

  dyson_shell_rocket: { col: 9, row: 0 },
  particle_collider_strange: { col: 9, row: 1 },
  quantum_chemical_chip: { col: 9, row: 2 },
  gas_giant_harvest: { col: 9, row: 4 },

  gravity_matrix_photon: { col: 10, row: 1.5 },

  self_evolving_lab_tech: { col: 11, row: 0.5 },
  antimatter_artificial_star: { col: 11, row: 1.5 },
  space_warper_systems: { col: 11, row: 3 },

  universe_matrix_tech: { col: 12, row: 1 },
  deep_space_expedition: { col: 12, row: 2.5 },

  mission_accomplished: { col: 13, row: 1 },

  inf_vein_utilization: { col: 14, row: 0 },
  inf_ray_transmission: { col: 14, row: 1 },
  inf_logistics_carrier: { col: 14, row: 2 },
  inf_research_speed: { col: 14, row: 3 },
};

const NODE_W = 148;
const NODE_H = 56;
const COL_STEP = 198;
const ROW_STEP = 88;
const PAD_X = 56;
const PAD_Y = 52;
const CANVAS_W = PAD_X * 2 + 14 * COL_STEP + NODE_W;
const CANVAS_H = PAD_Y * 2 + 4.5 * ROW_STEP + NODE_H;

const MIN_ZOOM = 0.45;
const MAX_ZOOM = 1.45;

function getTechNodePos(techId: TechId): { x: number; y: number } {
  const pos = TECH_GRID_LAYOUT[techId] ?? { col: 0, row: 0 };
  return {
    x: PAD_X + pos.col * COL_STEP,
    y: PAD_Y + pos.row * ROW_STEP,
  };
}

interface TreeEdge {
  id: string;
  from: TechId;
  to: TechId;
  path: string;
}

const TREE_EDGES: TreeEdge[] = (() => {
  const edges: TreeEdge[] = [];
  for (const tech of TECH_TREE_LIST) {
    const tgt = getTechNodePos(tech.id);
    const tx = tgt.x;
    const ty = tgt.y + NODE_H / 2;
    tech.prerequisites.forEach((reqId, idx) => {
      const src = getTechNodePos(reqId);
      const sx = src.x + NODE_W;
      const sy = src.y + NODE_H / 2;
      const colSpan =
        (TECH_GRID_LAYOUT[tech.id]?.col ?? 0) -
        (TECH_GRID_LAYOUT[reqId]?.col ?? 0);
      const bendOffset =
        colSpan > 1
          ? 18 + ((idx * 7 + Math.abs(Math.round(sy - ty))) % 18)
          : (tx - sx) / 2;
      const midX = sx + bendOffset;
      const path =
        Math.abs(sy - ty) < 1
          ? `M ${sx} ${sy} L ${tx} ${ty}`
          : `M ${sx} ${sy} L ${midX} ${sy} L ${midX} ${ty} L ${tx} ${ty}`;
      edges.push({ id: `${reqId}->${tech.id}`, from: reqId, to: tech.id, path });
    });
  }
  return edges;
})();

const DEPENDENTS_BY_TECH: Record<TechId, TechId[]> = (() => {
  const map = {} as Record<TechId, TechId[]>;
  for (const t of TECH_TREE_LIST) map[t.id] = [];
  for (const t of TECH_TREE_LIST) {
    for (const req of t.prerequisites) {
      map[req]?.push(t.id);
    }
  }
  return map;
})();

function computeTechProgressRatio(
  tech: TechDef,
  unlocked: boolean,
  progress?: TechProgressEntry,
  infiniteTechLevels?: Partial<Record<TechId, number>>,
): number {
  if (unlocked && !tech.isInfinite) return 1;
  const reqs = getRequiredTechMatrices(tech, infiniteTechLevels);
  const totalCost = reqs.reduce((sum, r) => sum + r.cost, 0);
  if (totalCost <= 0) return 1;
  const done = reqs.reduce(
    (sum, r) => sum + Math.min(r.cost, progress?.[r.itemId] ?? 0),
    0,
  );
  return Math.max(0, Math.min(1, done / totalCost));
}

function getInfiniteBonusSummary(
  techId: TechId,
  unlockedTechIds: readonly TechId[],
  infiniteTechLevels: Partial<Record<TechId, number>>,
): string | null {
  switch (techId) {
    case 'inf_vein_utilization': {
      const lv = getInfiniteTechLevel(infiniteTechLevels, 'inf_vein_utilization');
      const mul = getEffectiveMiningMultiplier(unlockedTechIds, infiniteTechLevels);
      const consumePct = (
        getVeinConsumptionRatio(infiniteTechLevels) * 100
      ).toFixed(1);
      return `采集倍率 ×${mul.toFixed(2)} (+${lv * 10}%) · 矿脉单矿消耗率 ${consumePct}%`;
    }
    case 'inf_ray_transmission': {
      const eff = getRayTransmissionEfficiency(infiniteTechLevels);
      return `实时射线传输效率 ${(eff * 100).toFixed(1)}%`;
    }
    case 'inf_logistics_carrier': {
      const carrier = getLogisticsCarrierMultiplier(infiniteTechLevels);
      const total = getLogisticsBonusMultiplier(unlockedTechIds) * carrier;
      return `实时载具总运力 ×${total.toFixed(2)}（无限 ×${carrier.toFixed(2)}）`;
    }
    case 'inf_research_speed': {
      const mul = getResearchSpeedMultiplier(infiniteTechLevels);
      return `实时研究站上传倍率 ×${mul.toFixed(2)}`;
    }
    default:
      return null;
  }
}

export function TechTreeDialog({ open, onOpenChange }: TechTreeDialogProps) {
  const unlockedTechIds = useRuntimeStore((s) => s.global.unlockedTechIds);
  const infiniteTechLevels = useRuntimeStore((s) => s.global.infiniteTechLevels);
  const activeTechId = useRuntimeStore((s) => s.global.activeTechId);
  const rawResearchQueue = useRuntimeStore((s) => s.global.researchQueue);
  const techProgress = useRuntimeStore((s) => s.global.techProgress);
  const isVisitor = useAuthStore((s) => s.visitorMode.active);

  const researchQueue = rawResearchQueue ?? EMPTY_TECH_QUEUE;
  const unlockedSet = useMemo(() => new Set(unlockedTechIds), [unlockedTechIds]);
  const queueIndexById = useMemo(() => {
    const map = new Map<TechId, number>();
    researchQueue.forEach((id, idx) => map.set(id, idx));
    return map;
  }, [researchQueue]);

  const victoryUnlocked = isVictoryUnlocked(unlockedTechIds);
  const totalInfiniteLevels = useMemo(
    () =>
      Object.values(infiniteTechLevels ?? {}).reduce<number>(
        (sum, lv) =>
          sum +
          (typeof lv === 'number' && Number.isFinite(lv) && lv > 0
            ? Math.floor(lv)
            : 0),
        0,
      ),
    [infiniteTechLevels],
  );

  const pickDefaultTechId = useCallback((): TechId => {
    if (activeTechId && TECH_BY_ID[activeTechId]) return activeTechId;
    if (researchQueue[0] && TECH_BY_ID[researchQueue[0]]) return researchQueue[0];
    const firstAvail = TECH_TREE_LIST.find(
      (t) => !t.isInfinite && canResearchTech(t.id, unlockedTechIds),
    );
    if (firstAvail) return firstAvail.id;
    return 'mission_accomplished';
  }, [activeTechId, researchQueue, unlockedTechIds]);

  const [selectedTechId, setSelectedTechId] = useState<TechId>(() =>
    pickDefaultTechId(),
  );

  // Pan & zoom canvas state
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [transform, setTransform] = useState({ x: 30, y: 20, scale: 0.85 });
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const centerOnTech = useCallback((techId: TechId, nextScale?: number) => {
    const el = viewportRef.current;
    const pos = getTechNodePos(techId);
    const nodeCx = pos.x + NODE_W / 2;
    const nodeCy = pos.y + NODE_H / 2;
    setTransform((prev) => {
      const scale = nextScale ?? prev.scale;
      const vw = el?.clientWidth || 720;
      const vh = el?.clientHeight || 480;
      return {
        scale,
        x: Math.round(vw / 2 - nodeCx * scale),
        y: Math.round(vh / 2 - nodeCy * scale),
      };
    });
  }, []);

  const fitAll = useCallback(() => {
    const el = viewportRef.current;
    const vw = el?.clientWidth || 720;
    const vh = el?.clientHeight || 480;
    const scale = Math.max(
      MIN_ZOOM,
      Math.min(1, Math.min((vw - 24) / CANVAS_W, (vh - 24) / CANVAS_H)),
    );
    setTransform({
      scale,
      x: Math.round((vw - CANVAS_W * scale) / 2),
      y: Math.round((vh - CANVAS_H * scale) / 2),
    });
  }, []);

  // On open, focus the active or first available tech
  const prevOpenRef = useRef(false);
  useEffect(() => {
    if (open && !prevOpenRef.current) {
      const target = pickDefaultTechId();
      setSelectedTechId(target);
      requestAnimationFrame(() => centerOnTech(target, 0.88));
    }
    prevOpenRef.current = open;
  }, [open, pickDefaultTechId, centerOnTech]);

  const handleSelectAndFocus = useCallback(
    (techId: TechId, shouldCenter = false) => {
      setSelectedTechId(techId);
      if (shouldCenter) centerOnTech(techId);
    },
    [centerOnTech],
  );

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: transform.x,
      origY: transform.y,
      moved: false,
    };
    setIsDragging(true);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) > 3) {
      drag.moved = true;
    }
    setTransform((prev) => ({
      ...prev,
      x: drag.origX + dx,
      y: drag.origY + dy,
    }));
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragRef.current = null;
    setIsDragging(false);
  };

  const handleWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const el = viewportRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    setTransform((prev) => {
      const nextScale = Math.max(
        MIN_ZOOM,
        Math.min(MAX_ZOOM, Number((prev.scale * factor).toFixed(3))),
      );
      const ratio = nextScale / prev.scale;
      return {
        scale: nextScale,
        x: mx - (mx - prev.x) * ratio,
        y: my - (my - prev.y) * ratio,
      };
    });
  };

  const stepZoom = (delta: number) => {
    const el = viewportRef.current;
    const vw = el?.clientWidth || 720;
    const vh = el?.clientHeight || 480;
    const cx = vw / 2;
    const cy = vh / 2;
    setTransform((prev) => {
      const nextScale = Math.max(
        MIN_ZOOM,
        Math.min(MAX_ZOOM, Number((prev.scale + delta).toFixed(2))),
      );
      const ratio = nextScale / prev.scale;
      return {
        scale: nextScale,
        x: cx - (cx - prev.x) * ratio,
        y: cy - (cy - prev.y) * ratio,
      };
    });
  };

  const buildRemoveTooltip = (techId: TechId, techName: string): string => {
    if (isVisitor) return '只读观摩模式不可修改科研队列';
    const preview = removeTechAndDependentsFromQueue(
      techId,
      researchQueue,
      unlockedTechIds,
    );
    const cascaded = preview.removedTechIds.filter((id) => id !== techId);
    if (cascaded.length > 0) {
      const names = cascaded.map((id) => TECH_BY_ID[id]?.name ?? id).join('、');
      return `移出「${techName}」（连带移出 ${cascaded.length} 项后置：${names}）`;
    }
    return `移出「${techName}」`;
  };

  // Selected tech details
  const selectedTech = TECH_BY_ID[selectedTechId] ?? TECH_TREE_LIST[0];
  const selIsInf = selectedTech.isInfinite === true;
  const selInfLv = selIsInf
    ? getInfiniteTechLevel(infiniteTechLevels, selectedTech.id)
    : 0;
  const selUnlocked = !selIsInf && unlockedSet.has(selectedTech.id);
  const selAvailable = canResearchTech(selectedTech.id, unlockedTechIds);
  const selQueueIdx = queueIndexById.get(selectedTech.id);
  const selInQueue = selQueueIdx !== undefined;
  const selIsActive = activeTechId === selectedTech.id || selQueueIdx === 0;
  const selProgress = techProgress[selectedTech.id];
  const selReqs = getRequiredTechMatrices(selectedTech, infiniteTechLevels);
  const selRatio = computeTechProgressRatio(
    selectedTech,
    selUnlocked,
    selProgress,
    infiniteTechLevels,
  );
  const selPct = Math.round(selRatio * 100);
  const selChain = selUnlocked
    ? []
    : computeTechPrerequisiteChain(selectedTech.id, unlockedTechIds);
  const selMissingPrereqCount = Math.max(0, selChain.length - 1);
  const selAddPreview =
    !selUnlocked && !selInQueue
      ? buildEnqueuedResearchQueue(
          selectedTech.id,
          researchQueue,
          unlockedTechIds,
          'append',
        )
      : null;
  const selQueueFull =
    !selUnlocked &&
    !selInQueue &&
    researchQueue.length >= MAX_RESEARCH_QUEUE &&
    (selAddPreview?.addedTechIds.length ?? 0) === 0;
  const selDisplayName = selIsInf
    ? `${selectedTech.name} Lv.${selInfLv + 1}`
    : selectedTech.name;
  const selIcon = TECH_ICON_MAP[selectedTech.id];
  const selInfSummary = selIsInf
    ? getInfiniteBonusSummary(selectedTech.id, unlockedTechIds, infiniteTechLevels)
    : null;
  const selDependents = DEPENDENTS_BY_TECH[selectedTech.id] ?? [];

  const selCanMoveUp =
    selInQueue && selQueueIdx > 0
      ? reorderResearchQueue(
          selectedTech.id,
          researchQueue,
          unlockedTechIds,
          'up',
        ).moved
      : false;
  const selCanMoveDown =
    selInQueue && selQueueIdx < researchQueue.length - 1
      ? reorderResearchQueue(
          selectedTech.id,
          researchQueue,
          unlockedTechIds,
          'down',
        ).moved
      : false;
  const selCanMoveTop =
    selInQueue && selQueueIdx > 0
      ? reorderResearchQueue(
          selectedTech.id,
          researchQueue,
          unlockedTechIds,
          'top',
        ).moved
      : false;

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title="TECH TREE"
      subtitle={`星际科技树 (${unlockedTechIds.length}/${REGULAR_TECH_COUNT}${totalInfiniteLevels > 0 ? ` · ∞Lv.${totalInfiniteLevels}` : ''})${victoryUnlocked ? ' · ★' : ''}`}
      size="2xl"
      className="h-[82vh] max-h-[82vh]"
      bodyClassName="flex min-h-0 flex-1 flex-col overflow-hidden p-0"
    >
      {/* Top Compact Icon-Based Research Queue Strip */}
      <div className="flex shrink-0 items-center gap-2 border-b border-subtle bg-header px-3 py-2">
        <div className="flex shrink-0 items-center gap-1.5 text-[11px] font-bold tracking-wider text-fg-muted tabular-nums">
          <ListOrdered className="h-3.5 w-3.5 text-quantum" />
          <span>
            QUEUE ({researchQueue.length}/{MAX_RESEARCH_QUEUE})
          </span>
          <HelpHint
            title="科研队列与研究站机制"
            side="bottom"
            align="start"
            content={`在画布中建造矩阵研究站 / 自演化研究站并切换至「科研模式」，由传送带向左侧 6 口接入各色矩阵按剩余成本占比同步分摊上传。支持最多 ${MAX_RESEARCH_QUEUE} 项队列自动续研，点选未解锁后置科技可连带前置按序入队。`}
          />
        </div>

        <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-0.5">
          {researchQueue.length === 0 ? (
            <span className="text-[11px] text-fg-muted">
              队列为空 · 在下方树图点选科技加入队列
            </span>
          ) : (
            researchQueue.map((techId, idx) => {
              const qTech = TECH_BY_ID[techId];
              if (!qTech) return null;
              const isHead = idx === 0;
              const isSelected = selectedTechId === techId;
              const qIcon = TECH_ICON_MAP[techId];
              const qRatio = computeTechProgressRatio(
                qTech,
                false,
                techProgress[techId],
                infiniteTechLevels,
              );
              const qPct = Math.round(qRatio * 100);
              const qNextLv = qTech.isInfinite
                ? getInfiniteTechLevel(infiniteTechLevels, techId) + 1
                : null;
              const qDisplayName =
                qNextLv !== null ? `${qTech.name} Lv.${qNextLv}` : qTech.name;
              const removeTip = buildRemoveTooltip(techId, qDisplayName);

              return (
                <AppTooltip
                  key={techId}
                  side="bottom"
                  content={
                    <div className="space-y-0.5 text-[11px] tabular-nums">
                      <div className="font-bold text-fg-primary">
                        #{idx + 1} [{qTech.code}] {qDisplayName}
                      </div>
                      <div className="text-fg-secondary">
                        进度 {qPct}% · 点击定位详情
                      </div>
                    </div>
                  }
                >
                  <div className="group relative shrink-0">
                    <button
                      type="button"
                      onClick={() => handleSelectAndFocus(techId, true)}
                      className={cn(
                        'relative flex h-10 w-10 cursor-pointer items-center justify-center overflow-hidden rounded-[3px] border bg-panel transition-colors',
                        isHead
                          ? 'border-teal bg-teal-soft/35'
                          : 'border-quantum/60 bg-cell hover:border-quantum',
                        isSelected && 'ring-2 ring-teal',
                      )}
                    >
                      <GameIcon
                        kind={qIcon.kind}
                        id={qIcon.id}
                        size={26}
                        alt={qTech.name}
                        fallbackCode={qIcon.fallbackCode}
                        fallbackTone={qIcon.fallbackTone}
                      />
                      <span
                        className={cn(
                          'pointer-events-none absolute left-0.5 top-0.5 rounded-[2px] px-1 text-[8.5px] font-extrabold leading-tight tabular-nums',
                          isHead
                            ? 'bg-teal text-bg-base'
                            : 'bg-panel/90 text-quantum',
                        )}
                      >
                        {idx + 1}
                      </span>
                      {qPct > 0 || isHead ? (
                        <span className="pointer-events-none absolute bottom-0 left-0 right-0 h-[3px] bg-base">
                          <span
                            className={cn(
                              'block h-full transition-all',
                              isHead ? 'bg-teal' : 'bg-quantum',
                            )}
                            style={{ width: `${qPct}%` }}
                          />
                        </span>
                      ) : null}
                    </button>
                    {!isVisitor ? (
                      <button
                        type="button"
                        title={removeTip}
                        aria-label={`移出 ${qTech.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          removeResearchQueueTech(techId);
                        }}
                        className="absolute -right-1 -top-1 hidden h-4 w-4 cursor-pointer items-center justify-center rounded-[2px] border border-danger/70 bg-panel text-danger hover:bg-danger hover:text-bg-base group-hover:inline-flex"
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    ) : null}
                  </div>
                </AppTooltip>
              );
            })
          )}
        </div>

        {researchQueue.length > 0 && !isVisitor ? (
          <AppButton
            size="xs"
            variant="ghost"
            className="shrink-0 text-fg-secondary hover:border-danger/50 hover:bg-danger-soft hover:text-danger"
            onClick={clearResearchQueue}
          >
            <Trash2 className="h-3 w-3" />
            <span>清空</span>
          </AppButton>
        ) : null}
      </div>

      {/* Main Split: Left Draggable DAG Tree Canvas + Right Detail Panel */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left: Interactive Draggable Tech Tree Canvas */}
        <div
          ref={viewportRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onWheel={handleWheel}
          className={cn(
            'dsp-cad-grid relative min-w-0 flex-1 overflow-hidden bg-base select-none',
            isDragging ? 'cursor-grabbing' : 'cursor-grab',
          )}
          style={{
            backgroundSize: `${20 * transform.scale}px ${20 * transform.scale}px, ${20 * transform.scale}px ${20 * transform.scale}px, ${100 * transform.scale}px ${100 * transform.scale}px, ${100 * transform.scale}px ${100 * transform.scale}px`,
            backgroundPosition: `${transform.x}px ${transform.y}px`,
          }}
        >
          {/* Transformed World Layer */}
          <div
            style={{
              width: CANVAS_W,
              height: CANVAS_H,
              transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`,
              transformOrigin: '0 0',
            }}
            className="relative"
          >
            {/* Orthogonal Dependency Edges (SVG) */}
            <svg
              width={CANVAS_W}
              height={CANVAS_H}
              className="pointer-events-none absolute inset-0 overflow-visible"
            >
              {TREE_EDGES.map((edge) => {
                const fromUnlocked = unlockedSet.has(edge.from);
                const toUnlocked = unlockedSet.has(edge.to);
                const toQueued = queueIndexById.has(edge.to);
                const isHighlight =
                  edge.from === selectedTechId || edge.to === selectedTechId;

                let stroke = 'var(--border-strong)';
                let opacity = 0.45;
                let dash: string | undefined = '4 3';

                if (fromUnlocked && toUnlocked) {
                  stroke = 'var(--accent-teal)';
                  opacity = 0.65;
                  dash = undefined;
                } else if (toQueued) {
                  stroke =
                    queueIndexById.get(edge.to) === 0
                      ? 'var(--accent-blue)'
                      : 'var(--accent-purple)';
                  opacity = 0.85;
                  dash = undefined;
                } else if (fromUnlocked) {
                  stroke = 'var(--fg-muted)';
                  opacity = 0.7;
                  dash = undefined;
                }

                if (isHighlight) {
                  opacity = 1;
                  stroke =
                    edge.to === selectedTechId
                      ? 'var(--accent-blue)'
                      : 'var(--accent-teal)';
                }

                return (
                  <path
                    key={edge.id}
                    d={edge.path}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={isHighlight ? 2.4 : 1.5}
                    strokeOpacity={opacity}
                    strokeDasharray={isHighlight ? undefined : dash}
                  />
                );
              })}
            </svg>

            {/* Tech Nodes */}
            {TECH_TREE_LIST.map((tech) => {
              const pos = getTechNodePos(tech.id);
              const icon = TECH_ICON_MAP[tech.id];
              const isInf = tech.isInfinite === true;
              const infLv = isInf
                ? getInfiniteTechLevel(infiniteTechLevels, tech.id)
                : 0;
              const unlocked = !isInf && unlockedSet.has(tech.id);
              const available = canResearchTech(tech.id, unlockedTechIds);
              const qIdx = queueIndexById.get(tech.id);
              const inQueue = qIdx !== undefined;
              const isActive = activeTechId === tech.id || qIdx === 0;
              const isSelected = selectedTechId === tech.id;
              const ratio = computeTechProgressRatio(
                tech,
                unlocked,
                techProgress[tech.id],
                infiniteTechLevels,
              );
              const pct = Math.round(ratio * 100);

              return (
                <button
                  key={tech.id}
                  type="button"
                  onClick={() => handleSelectAndFocus(tech.id, false)}
                  style={{
                    left: pos.x,
                    top: pos.y,
                    width: NODE_W,
                    height: NODE_H,
                  }}
                  className={cn(
                    'group absolute flex cursor-pointer items-center gap-2 overflow-hidden rounded-[4px] border px-2 py-1.5 text-left transition-colors',
                    isActive
                      ? 'border-sky bg-panel shadow-[0_0_0_1px_var(--accent-blue)]'
                      : inQueue
                        ? 'border-quantum bg-panel'
                        : unlocked
                          ? 'border-teal/60 bg-header'
                          : available
                            ? 'border-strong bg-panel hover:border-teal'
                            : 'border-subtle bg-header/80 opacity-65 hover:opacity-95',
                    isSelected && 'ring-2 ring-teal opacity-100',
                  )}
                >
                  {/* Icon Tile */}
                  <div
                    className={cn(
                      'relative flex h-9 w-9 shrink-0 items-center justify-center rounded-[3px] border',
                      isActive
                        ? 'border-sky/60 bg-sky-soft/40'
                        : unlocked
                          ? 'border-teal/40 bg-teal-soft/25'
                          : 'border-subtle bg-cell',
                    )}
                  >
                    <GameIcon
                      kind={icon.kind}
                      id={icon.id}
                      size={28}
                      alt={tech.name}
                      fallbackCode={icon.fallbackCode}
                      fallbackTone={icon.fallbackTone}
                      className={cn(!unlocked && !available && !inQueue && 'grayscale-[45%]')}
                    />
                    {isInf ? (
                      <span className="pointer-events-none absolute -bottom-0.5 -right-0.5 rounded-[2px] bg-panel/95 px-0.5 text-[8.5px] font-bold leading-none text-quantum">
                        ∞{infLv > 0 ? infLv : ''}
                      </span>
                    ) : tech.isVictoryTech ? (
                      <span className="pointer-events-none absolute -bottom-0.5 -right-0.5 rounded-[2px] bg-panel/95 px-0.5 text-[8.5px] font-bold leading-none text-amber">
                        ★
                      </span>
                    ) : null}
                  </div>

                  {/* Code + Name + Status */}
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center justify-between gap-1 text-[9.5px] tabular-nums">
                      <span className="font-bold text-fg-muted">{tech.code}</span>
                      {isActive ? (
                        <span className="rounded-[2px] bg-sky-soft px-1 font-bold text-sky">
                          {pct}%
                        </span>
                      ) : inQueue ? (
                        <span className="rounded-[2px] bg-quantum-soft px-1 font-bold text-quantum">
                          #{qIdx + 1}
                        </span>
                      ) : unlocked ? (
                        <Check className="h-3 w-3 text-teal" />
                      ) : !available ? (
                        <Lock className="h-2.5 w-2.5 text-fg-muted" />
                      ) : (
                        <span className="h-1.5 w-1.5 rounded-[1px] bg-amber" />
                      )}
                    </div>
                    <div
                      className={cn(
                        'truncate text-[11px] font-semibold leading-tight',
                        unlocked || isActive || available
                          ? 'text-fg-primary'
                          : 'text-fg-secondary',
                      )}
                    >
                      {tech.name}
                    </div>
                  </div>

                  {/* Bottom Live Progress Bar */}
                  {(isActive || (pct > 0 && !unlocked)) ? (
                    <span className="pointer-events-none absolute bottom-0 left-0 right-0 h-[3px] bg-base">
                      <span
                        className={cn(
                          'block h-full transition-all',
                          isActive ? 'bg-sky' : 'bg-quantum',
                        )}
                        style={{ width: `${pct}%` }}
                      />
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          {/* Bottom-Left Compact Canvas Controls & Legend */}
          <div className="pointer-events-none absolute bottom-2.5 left-2.5 right-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="pointer-events-auto flex items-center gap-1 rounded-[3px] border border-strong bg-panel/95 p-1 shadow-panel">
              <IconButton
                size="xs"
                tooltip="缩小"
                aria-label="缩小科技树"
                onClick={() => stepZoom(-0.15)}
              >
                <Minus className="h-3 w-3" />
              </IconButton>
              <span className="w-10 text-center text-[10.5px] font-semibold text-fg-secondary tabular-nums">
                {Math.round(transform.scale * 100)}%
              </span>
              <IconButton
                size="xs"
                tooltip="放大"
                aria-label="放大科技树"
                onClick={() => stepZoom(0.15)}
              >
                <Plus className="h-3 w-3" />
              </IconButton>
              <span className="mx-0.5 h-3.5 w-[1px] bg-border-subtle" />
              <IconButton
                size="xs"
                tooltip="居中当前选中科技"
                aria-label="居中选中科技"
                onClick={() => centerOnTech(selectedTechId, 0.9)}
              >
                <Crosshair className="h-3 w-3" />
              </IconButton>
              <IconButton
                size="xs"
                tooltip="全树总览"
                aria-label="全树总览"
                onClick={fitAll}
              >
                <Maximize2 className="h-3 w-3" />
              </IconButton>
            </div>

            <div className="pointer-events-auto hidden items-center gap-2.5 rounded-[3px] border border-subtle bg-panel/90 px-2.5 py-1 text-[10px] text-fg-secondary sm:flex">
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-[1px] bg-teal" />
                已解锁
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-[1px] bg-sky" />
                研究中
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-[1px] bg-quantum" />
                队列中
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-[1px] bg-amber" />
                可研究
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-[1px] bg-border-strong" />
                未解锁
              </span>
            </div>
          </div>
        </div>

        {/* Right: Selected Tech Detail Inspector */}
        <aside className="flex w-[336px] shrink-0 flex-col border-l border-subtle bg-panel">
          <div className="flex-1 space-y-3 overflow-y-auto p-3">
            {/* Tech Header */}
            <div className="flex items-start gap-2.5 rounded-[4px] border border-subtle bg-header p-2.5">
              <div className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-[3px] border border-strong bg-cell">
                <GameIcon
                  kind={selIcon.kind}
                  id={selIcon.id}
                  size={36}
                  alt={selectedTech.name}
                  fallbackCode={selIcon.fallbackCode}
                  fallbackTone={selIcon.fallbackTone}
                />
                {selIsInf ? (
                  <span className="absolute -bottom-0.5 -right-0.5 rounded-[2px] bg-panel px-1 text-[9px] font-bold text-quantum">
                    Lv.{selInfLv}
                  </span>
                ) : null}
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[10px] font-bold text-fg-muted tabular-nums">
                    [{selectedTech.code}] · T{selectedTech.tier}
                  </span>
                  {selIsActive ? (
                    <StateTag tone="blue">研究中</StateTag>
                  ) : selInQueue ? (
                    <StateTag tone="purple">队列 #{selQueueIdx + 1}</StateTag>
                  ) : selUnlocked ? (
                    <StateTag tone="teal">
                      {selectedTech.isVictoryTech ? '★ 已通关' : '已解锁'}
                    </StateTag>
                  ) : selAvailable ? (
                    <StateTag tone="orange">可研究</StateTag>
                  ) : (
                    <StateTag tone="muted">前置未满</StateTag>
                  )}
                </div>
                <h3 className="text-[13.5px] font-bold leading-snug text-fg-primary">
                  {selDisplayName}
                </h3>
              </div>
            </div>

            {/* Concise Description */}
            <p className="text-[11.5px] leading-relaxed text-fg-secondary">
              {selectedTech.description}
            </p>

            {/* Infinite Bonus Live Readout */}
            {selInfSummary ? (
              <div className="flex items-center gap-1.5 rounded-[3px] border border-quantum/40 bg-quantum-soft px-2.5 py-1.5 text-[11px] font-semibold text-quantum tabular-nums">
                <InfinityIcon className="h-3.5 w-3.5 shrink-0" />
                <span>{selInfSummary}</span>
              </div>
            ) : null}

            {/* Action Bar */}
            {!selUnlocked ? (
              <div className="space-y-1.5 rounded-[3px] border border-subtle bg-header p-2">
                {selInQueue ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {selQueueIdx > 0 ? (
                      <>
                        <AppButton
                          size="xs"
                          disabled={isVisitor || !selCanMoveTop}
                          onClick={() =>
                            reorderResearchQueueTech(selectedTech.id, 'top')
                          }
                        >
                          <ArrowUpToLine className="h-3 w-3" />
                          <span>置顶</span>
                        </AppButton>
                        <AppButton
                          size="xs"
                          disabled={isVisitor || !selCanMoveUp}
                          onClick={() =>
                            reorderResearchQueueTech(selectedTech.id, 'up')
                          }
                        >
                          <ArrowUp className="h-3 w-3" />
                        </AppButton>
                        <AppButton
                          size="xs"
                          disabled={isVisitor || !selCanMoveDown}
                          onClick={() =>
                            reorderResearchQueueTech(selectedTech.id, 'down')
                          }
                        >
                          <ArrowDown className="h-3 w-3" />
                        </AppButton>
                      </>
                    ) : null}
                    <AppButton
                      size="xs"
                      variant="danger"
                      disabled={isVisitor}
                      className="ml-auto"
                      onClick={() => removeResearchQueueTech(selectedTech.id)}
                    >
                      <X className="h-3 w-3" />
                      <span>移出队列</span>
                    </AppButton>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <AppButton
                      size="sm"
                      variant="primary"
                      className="flex-1"
                      disabled={isVisitor || selQueueFull}
                      onClick={() =>
                        enqueueResearchTech(
                          selectedTech.id,
                          researchQueue.length === 0 ? 'prepend' : 'append',
                        )
                      }
                    >
                      {researchQueue.length === 0 ? (
                        <Play className="h-3.5 w-3.5" />
                      ) : (
                        <Plus className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {selQueueFull
                          ? '队列已满'
                          : selMissingPrereqCount > 0
                            ? `连带 ${selMissingPrereqCount} 前置入队`
                            : researchQueue.length === 0
                              ? '立即研究'
                              : '加入队列'}
                      </span>
                    </AppButton>
                    {researchQueue.length > 0 && !selQueueFull ? (
                      <AppButton
                        size="sm"
                        disabled={isVisitor}
                        onClick={() =>
                          enqueueResearchTech(selectedTech.id, 'prepend')
                        }
                      >
                        <ArrowUpToLine className="h-3.5 w-3.5" />
                        <span>插队</span>
                      </AppButton>
                    ) : null}
                  </div>
                )}
              </div>
            ) : null}

            {/* Matrix Costs & Live Progress */}
            {selReqs.length > 0 ? (
              <div className="space-y-2 rounded-[3px] border border-subtle bg-header p-2.5 tabular-nums">
                <div className="flex items-center justify-between text-[10.5px] font-bold tracking-wider text-fg-muted">
                  <span>COST // 矩阵需求</span>
                  <span
                    className={
                      selUnlocked
                        ? 'text-teal'
                        : selIsActive
                          ? 'text-sky'
                          : 'text-fg-secondary'
                    }
                  >
                    {selPct}%
                  </span>
                </div>
                <SegmentedBar
                  value={selRatio}
                  tone={
                    selUnlocked
                      ? 'teal'
                      : selIsActive
                        ? 'blue'
                        : selInQueue
                          ? 'purple'
                          : 'muted'
                  }
                />
                <div className="grid grid-cols-2 gap-1.5">
                  {selReqs.map((req) => {
                    const item = ITEMS_BY_ID[req.itemId];
                    const done = selUnlocked
                      ? req.cost
                      : Math.min(req.cost, Math.floor(selProgress?.[req.itemId] ?? 0));
                    return (
                      <div
                        key={req.itemId}
                        className="flex items-center justify-between gap-1 rounded-[2px] border border-subtle bg-panel px-2 py-1 text-[11px]"
                      >
                        <span className="inline-flex min-w-0 items-center gap-1">
                          <GameIcon
                            kind="item"
                            id={req.itemId}
                            size={14}
                            fallbackCode={item.shortCode}
                            fallbackTone={item.tone}
                          />
                          <span className="truncate text-fg-secondary">
                            {item.name.replace(/矩阵.*/, '')}
                          </span>
                        </span>
                        <span className="shrink-0 font-bold text-fg-primary">
                          {done}/{req.cost}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {/* Unlocks Section */}
            {(selectedTech.unlockBuildings.length > 0 ||
              selectedTech.unlockRecipes.length > 0 ||
              selectedTech.unlockBeltTier ||
              selectedTech.unlockSorterTier ||
              selectedTech.beltStackCap ||
              selectedTech.processorStackCap ||
              selectedTech.verticalStackCap ||
              selectedTech.backpackSlotCap ||
              selectedTech.miningBonusMultiplier ||
              selectedTech.logisticsBonusMultiplier ||
              selectedTech.unlockPlanetSlot ||
              selectedTech.unlockPlanetSlots ||
              selectedTech.unlockReceiverPhoton ||
              selectedTech.isVictoryTech) ? (
              <div className="space-y-2 rounded-[3px] border border-subtle bg-header p-2.5">
                <div className="text-[10.5px] font-bold tracking-wider text-fg-muted">
                  UNLOCKS // 解锁内容
                </div>

                {/* Buildings */}
                {selectedTech.unlockBuildings.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {selectedTech.unlockBuildings.map((bId) => {
                      const b = BUILDINGS_BY_ID[bId];
                      return (
                        <span
                          key={bId}
                          className="inline-flex items-center gap-1 rounded-[2px] border border-teal/40 bg-panel px-1.5 py-0.5 text-[11px] font-semibold text-fg-primary"
                        >
                          <GameIcon
                            kind="building"
                            id={bId}
                            size={15}
                            alt={b.name}
                            fallbackCode={b.code}
                            fallbackTone={b.accent}
                          />
                          <span>{b.name}</span>
                        </span>
                      );
                    })}
                  </div>
                ) : null}

                {/* Recipes */}
                {selectedTech.unlockRecipes.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {selectedTech.unlockRecipes.map((rId) => {
                      const rec = RECIPES_BY_ID[rId];
                      const outId = rec?.outputs[0]?.itemId;
                      const outItem = outId ? ITEMS_BY_ID[outId] : undefined;
                      return (
                        <span
                          key={rId}
                          className="inline-flex items-center gap-1 rounded-[2px] border border-subtle bg-panel px-1.5 py-0.5 text-[11px] text-fg-secondary"
                        >
                          {outItem ? (
                            <GameIcon
                              kind="item"
                              id={outItem.id}
                              size={14}
                              alt={outItem.name}
                              fallbackCode={outItem.shortCode}
                              fallbackTone={outItem.tone}
                            />
                          ) : null}
                          <span>{rec?.name ?? rId}</span>
                        </span>
                      );
                    })}
                  </div>
                ) : null}

                {/* Upgrades / Planets / Multipliers */}
                <div className="flex flex-wrap gap-1.5 text-[10.5px] tabular-nums">
                  {selectedTech.unlockBeltTier ? (
                    <span className="inline-flex items-center gap-1 rounded-[2px] border border-sky/40 bg-sky-soft px-1.5 py-0.5 font-semibold text-sky">
                      <GameIcon
                        kind="building"
                        id={BELT_SPECS[selectedTech.unlockBeltTier].iconId}
                        size={13}
                        fallbackCode={BELT_SPECS[selectedTech.unlockBeltTier].code}
                        fallbackTone={BELT_SPECS[selectedTech.unlockBeltTier].tone}
                      />
                      <span>
                        {BELT_SPECS[selectedTech.unlockBeltTier].name} (
                        {BELT_SPECS[selectedTech.unlockBeltTier].ratePerMin}/m)
                      </span>
                    </span>
                  ) : null}
                  {selectedTech.unlockSorterTier ? (
                    <span className="inline-flex items-center gap-1 rounded-[2px] border border-teal/40 bg-teal-soft px-1.5 py-0.5 font-semibold text-teal">
                      {SORTER_SPECS[selectedTech.unlockSorterTier].shortLabel} (
                      {SORTER_SPECS[selectedTech.unlockSorterTier].ratePerMin}/m)
                    </span>
                  ) : null}
                  {selectedTech.beltStackCap ? (
                    <span className="inline-flex items-center gap-1 rounded-[2px] border border-quantum/40 bg-quantum-soft px-1.5 py-0.5 font-semibold text-quantum">
                      <Layers className="h-3 w-3" />
                      <span>集装 ×{selectedTech.beltStackCap} 层</span>
                    </span>
                  ) : null}
                  {selectedTech.processorStackCap ? (
                    <span className="inline-flex items-center gap-1 rounded-[2px] border border-subtle bg-panel px-1.5 py-0.5 text-fg-primary">
                      加工阵列 ×{selectedTech.processorStackCap}
                    </span>
                  ) : null}
                  {selectedTech.verticalStackCap ? (
                    <span className="inline-flex items-center gap-1 rounded-[2px] border border-subtle bg-panel px-1.5 py-0.5 text-fg-primary">
                      垂直堆叠 ×{selectedTech.verticalStackCap} 层
                    </span>
                  ) : null}
                  {selectedTech.backpackSlotCap ? (
                    <span className="inline-flex items-center gap-1 rounded-[2px] border border-teal/40 bg-teal-soft px-1.5 py-0.5 font-semibold text-teal">
                      <Backpack className="h-3 w-3" />
                      <span>背包 {selectedTech.backpackSlotCap} 格</span>
                    </span>
                  ) : null}
                  {selectedTech.miningBonusMultiplier ? (
                    <span className="inline-flex items-center gap-1 rounded-[2px] border border-amber/40 bg-amber-soft px-1.5 py-0.5 font-semibold text-amber">
                      采集 ×{selectedTech.miningBonusMultiplier}
                    </span>
                  ) : null}
                  {selectedTech.logisticsBonusMultiplier ? (
                    <span className="inline-flex items-center gap-1 rounded-[2px] border border-sky/40 bg-sky-soft px-1.5 py-0.5 font-semibold text-sky">
                      <Plane className="h-3 w-3" />
                      <span>载具运力 ×{selectedTech.logisticsBonusMultiplier}</span>
                    </span>
                  ) : null}
                  {selectedTech.unlockReceiverPhoton ? (
                    <span className="inline-flex items-center gap-1 rounded-[2px] border border-quantum/40 bg-quantum-soft px-1.5 py-0.5 font-semibold text-quantum">
                      <Sun className="h-3 w-3" />
                      <span>临界光子模式</span>
                    </span>
                  ) : null}
                  {selectedTech.isVictoryTech ? (
                    <span className="inline-flex items-center gap-1 rounded-[2px] border border-teal/50 bg-teal-soft px-1.5 py-0.5 font-semibold text-teal">
                      <Trophy className="h-3 w-3" />
                      <span>开放 Tier 10 无限科技</span>
                    </span>
                  ) : null}
                  {(
                    selectedTech.unlockPlanetSlots ??
                    (selectedTech.unlockPlanetSlot
                      ? [selectedTech.unlockPlanetSlot]
                      : [])
                  ).map((slot) => {
                    const p = getSolarSystemPlanetTemplate(slot);
                    return (
                      <span
                        key={slot}
                        className="inline-flex items-center gap-1 rounded-[2px] border border-sky/50 bg-sky-soft px-1.5 py-0.5 font-semibold text-sky"
                      >
                        <Globe className="h-3 w-3" />
                        <span>
                          [{p.code}] {p.name}
                        </span>
                      </span>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {/* Prerequisites & Dependents Navigation */}
            {selectedTech.prerequisites.length > 0 || selDependents.length > 0 ? (
              <div className="space-y-2 rounded-[3px] border border-subtle bg-header p-2.5">
                {selectedTech.prerequisites.length > 0 ? (
                  <div className="space-y-1">
                    <div className="text-[10px] font-bold tracking-wider text-fg-muted">
                      PREREQUISITES // 前置科技
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {selectedTech.prerequisites.map((reqId) => {
                        const rTech = TECH_BY_ID[reqId];
                        if (!rTech) return null;
                        const done = unlockedSet.has(reqId);
                        return (
                          <button
                            key={reqId}
                            type="button"
                            onClick={() => handleSelectAndFocus(reqId, true)}
                            className={cn(
                              'inline-flex cursor-pointer items-center gap-1 rounded-[2px] border px-1.5 py-0.5 text-[10.5px] transition-colors hover:border-teal',
                              done
                                ? 'border-teal/50 bg-teal-soft/30 text-teal'
                                : 'border-subtle bg-panel text-fg-secondary',
                            )}
                          >
                            {done ? <Check className="h-2.5 w-2.5" /> : null}
                            <span>
                              [{rTech.code}] {rTech.name}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                {selDependents.length > 0 ? (
                  <div className="space-y-1">
                    <div className="text-[10px] font-bold tracking-wider text-fg-muted">
                      UNLOCKS NEXT // 衍生后置
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {selDependents.map((depId) => {
                        const dTech = TECH_BY_ID[depId];
                        if (!dTech) return null;
                        return (
                          <button
                            key={depId}
                            type="button"
                            onClick={() => handleSelectAndFocus(depId, true)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-[2px] border border-subtle bg-panel px-1.5 py-0.5 text-[10.5px] text-fg-secondary transition-colors hover:border-sky hover:text-sky"
                          >
                            <span>
                              [{dTech.code}] {dTech.name}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </aside>
      </div>
    </AppDialog>
  );
}
