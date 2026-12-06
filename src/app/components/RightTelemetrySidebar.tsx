import {
  Activity,
  AlertTriangle,
  ArrowDownCircle,
  ArrowDownUp,
  ArrowRight,
  ArrowUpCircle,
  ArrowUpFromLine,
  BatteryCharging,
  Copy,
  Flame,
  Gauge,
  LayoutGrid,
  Layers,
  Lock,
  Orbit,
  PackageOpen,
  Pickaxe,
  Plane,
  Rocket,
  RotateCw,
  Sparkles,
  Sun,
  Trash2,
  Zap,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  NODE_ROTATION_LIST,
  normalizeNodeRotation,
  stepNodeRotation,
} from '@/canvas';
import { RecipePickerPopover } from '@/components/RecipePickerPopover';
import { DysonSphereDialog } from './DysonSphereDialog';
import { StorageContentsDialog } from './StorageContentsDialog';
import { StorageTransferDialog } from './StorageTransferDialog';
import {
  AppButton,
  AppInput,
  AppSelect,
  AppSwitch,
  GameIcon,
  KvRow,
  ModuleBox,
  NumberStepper,
  SegmentedBar,
  StateTag,
  toast,
  useConfirm,
  type AppSelectOption,
} from '@/components/ui';
import {
  BELT_SPECS,
  BELT_TIER_LIST,
  computeBeltTransitionDelta,
  type BeltTier,
} from '@/data/belts';
import {
  BUILDINGS_BY_ID,
  computeBuildingTransitionDelta,
  getBuildingUpgradeChain,
  type BuildingId,
} from '@/data/buildings';
import {
  BACKPACK_SLOT_LIMIT,
  BUILDING_MATERIAL_IDS,
  ITEMS_BY_ID,
  ITEMS_LIST,
  PROLIFERATOR_SPECS,
  SOLID_ORE_IDS,
  STORAGE_MK2_SLOTS_PER_STACK,
  STORAGE_SLOTS_PER_STACK,
  calcSlotHeadroom,
  calcStorageCapacityMetrics,
  getStorageSlotsPerStack,
  isMinableSolidVein,
  isResearchMatrix,
  type ItemId,
} from '@/data/items';
import { getNodePorts, getStoragePortOutFilter } from '@/data/ports';
import { RECIPES_BY_ID, getRecipesForBuilding } from '@/data/recipes';
import {
  SORTER_SPECS,
  SORTER_TIER_LIST,
  computeSorterTransitionDelta,
  type SorterTier,
} from '@/data/sorters';
import {
  ICE_GIANT_BOARD_ID,
  getStarSystemForBoard,
} from '@/data/starterPlanet';
import {
  TECH_BY_ID,
  getInfiniteTechLevel,
  getMaxBeltTier,
  getMaxSorterTier,
  getMaxStackCount,
  getRequiredTechForBuilding,
  getRequiredTechMatrices,
  getUnlockedBuildings,
  getUnlockedRecipes,
  getVeinConsumptionRatio,
  isReceiverPhotonUnlocked,
} from '@/data/techTree';
import { cn } from '@/lib/cn';
import { engineClient } from '@/services/engineClient';
import {
  adjustLogisticsWarpers,
  applyMaterialDelta,
  demolishEdgeWithRefund,
  demolishNodeWithRefund,
  handMineResource,
  resolveEdgeSorterEndpoints,
  setNodeProliferatorMode,
  setSplitterInputPriority,
  tryChangeNodeStackCount,
  tryConvertEdgeToTunnel,
  tryDuplicateNode,
  trySetStorageBotCount,
  tryUpdateNodeConfig,
  tryUpgradeEdgeBeltTier,
  tryUpgradeEdgeSorterTier,
  tryUpgradeNodeBuilding,
} from '@/services/factoryActions';
import {
  useAuthStore,
  useEdgeRuntime,
  useGraphStore,
  useNodeRuntime,
  usePreferencesStore,
  useRuntimeStore,
} from '@/stores';
import type {
  BoxLogisticsMode,
  EngineeringEdgeData,
  ExchangerMode,
  FactoryNodeData,
  LogisticsMinLoadPercent,
  LogisticsMode,
  LogisticsSlotConfig,
  MonitorCondition,
  NodeRotation,
  ProliferatorMode,
  ReceiverMode,
  SemanticTone,
  SplitterInputPriority,
  SplitterMode,
  StarSystemId,
} from '@/types';

const SPLITTER_MODE_OPTIONS: AppSelectOption[] = [
  { value: 'even', label: '双口均分 (EVEN)', code: '1:1' },
  { value: 'top_priority', label: '上口优先，溢出走下口', code: 'TOP' },
  { value: 'bottom_priority', label: '下口优先，溢出走上口', code: 'BOT' },
];

const SPLITTER_INPUT_PRIORITY_OPTIONS: AppSelectOption[] = [
  { value: 'balanced', label: '均衡轮询吸取', code: 'BAL' },
  { value: 'top_priority', label: '上入口 in-0 优先 (副产物回流)', code: 'IN0' },
  { value: 'bottom_priority', label: '下入口 in-1 优先', code: 'IN1' },
];

const PROLIFERATOR_ROMAN: Record<1 | 2 | 3, string> = {
  1: 'I',
  2: 'II',
  3: 'III',
};

const MAX_STATION_WARPERS = 200;

import { getNodeSpatialIndex } from '@/canvas/layoutCollision';
import { getCanvasPalette } from '@/styles/canvasPalette';

const STORAGE_LIMIT_PRESETS: Array<{ ratio: number; label: string }> = [
  { ratio: 0.25, label: '25%' },
  { ratio: 0.5, label: '50%' },
  { ratio: 0.75, label: '75%' },
  { ratio: 1, label: '100%' },
];

const LOGISTICS_MODE_OPTIONS: Array<{
  mode: LogisticsMode;
  localLabel: string;
  remoteLabel: string;
}> = [
  { mode: 'supply', localLabel: '本地供应', remoteLabel: '星际供应' },
  { mode: 'demand', localLabel: '本地需求', remoteLabel: '星际需求' },
  { mode: 'storage', localLabel: '本地仓储', remoteLabel: '星际仓储' },
];

const PLS_QUOTA_PRESETS = [1000, 2500, 5000] as const;
const ILS_QUOTA_PRESETS = [1000, 2500, 5000, 10000] as const;

const EXCHANGER_MODE_OPTIONS: Array<{
  mode: ExchangerMode;
  label: string;
  powerLabel: string;
}> = [
  { mode: 'charge', label: '充电', powerLabel: '-45MW' },
  { mode: 'standby', label: '待机', powerLabel: '0MW' },
  { mode: 'discharge', label: '放电', powerLabel: '+45MW' },
];

const MONITOR_RATE_PRESETS = [60, 180, 360, 720, 1800, 3600, 7200] as const;

const MONITOR_CONDITION_OPTIONS: Array<{
  value: MonitorCondition;
  label: string;
  short: string;
}> = [
  { value: 'below', label: '低于目标告警', short: '< 低于' },
  { value: 'above', label: '高于目标告警', short: '> 高于' },
  { value: 'blocked', label: '堵线停滞告警', short: '堵线' },
];

const MINER_OVERCLOCK_PRESETS = [1.0, 1.5, 2.0, 2.5, 3.0] as const;

const LOGISTICS_MIN_LOAD_PRESETS: readonly LogisticsMinLoadPercent[] = [
  10, 25, 50, 100,
];

const BOX_LOGISTICS_MODE_OPTIONS: Array<{
  mode: BoxLogisticsMode;
  label: string;
}> = [
  { mode: 'none', label: '关闭' },
  { mode: 'supply', label: '箱间供应' },
  { mode: 'demand', label: '箱间需求' },
];

const STAR_SYSTEM_BADGE: Record<
  StarSystemId,
  { label: string; tone: SemanticTone }
> = {
  home: { label: 'HOME 1.0×', tone: 'teal' },
  volcanic: { label: 'VOLC 1.35×', tone: 'orange' },
  blue_giant: { label: 'BLUE 2.4×', tone: 'blue' },
};

const RESEARCH_MATRIX_PORTS: Array<{
  handleId: string;
  itemId: ItemId;
  shortLabel: string;
  tone: SemanticTone;
}> = [
  { handleId: 'in-0', itemId: 'em_matrix', shortLabel: '蓝糖', tone: 'blue' },
  { handleId: 'in-1', itemId: 'energy_matrix', shortLabel: '红糖', tone: 'red' },
  { handleId: 'in-2', itemId: 'structure_matrix', shortLabel: '黄糖', tone: 'orange' },
  { handleId: 'in-3', itemId: 'information_matrix', shortLabel: '紫糖', tone: 'purple' },
  { handleId: 'in-4', itemId: 'gravity_matrix', shortLabel: '绿糖', tone: 'teal' },
  { handleId: 'in-5', itemId: 'universe_matrix', shortLabel: '白糖', tone: 'blue' },
];

function getBuildingTierMetric(buildingId: BuildingId): string {
  switch (buildingId) {
    case 'miner_mk1':
      return '90/m · -420kW';
    case 'miner_mk2':
      return '180/m · -1.20MW';
    case 'arc_smelter':
      return '1.00× · -360kW';
    case 'plane_smelter':
      return '2.00× · -1.44MW';
    case 'assembler_mk1':
      return '0.75× · -270kW';
    case 'assembler_mk2':
      return '1.00× · -540kW';
    case 'assembler_mk3':
      return '1.50× · -1.08MW';
    case 'chemical_plant':
      return '1.00× · -720kW';
    case 'chemical_plant_mk2':
      return '2.00× · -2.16MW';
    case 'storage_mk1':
      return `${STORAGE_SLOTS_PER_STACK}格/层 · 3进3出`;
    case 'storage_mk2':
      return `${STORAGE_MK2_SLOTS_PER_STACK}格/层 · 6进6出`;
    case 'matrix_lab':
      return '1.00× · 5/m/层';
    case 'matrix_lab_mk2':
      return '2.50× · 12.5/m/层';
    default: {
      const def = BUILDINGS_BY_ID[buildingId];
      return `${def.speedMultiplier.toFixed(2)}×`;
    }
  }
}

const MAX_STATION_DRONES = 50;
const MAX_STATION_VESSELS = 10;
const ACCUMULATOR_UNIT_CAPACITY_KJ = 90_000;
const ORBITAL_POOL_CAP = 5000;

function formatPower(kw: number): string {
  const sign = kw > 0 ? '+' : '';
  if (Math.abs(kw) >= 1000) return `${sign}${(kw / 1000).toFixed(2)} MW`;
  return `${sign}${Math.round(kw)} kW`;
}

function projectLayerRingPoint(
  theta: number,
  radius: number,
  inclinationRad: number,
  rotY: number,
  tiltX: number,
  cx: number,
  cy: number,
): { x: number; y: number; z: number } {
  const x0 = radius * Math.cos(theta);
  const z0 = radius * Math.sin(theta);

  const yInc = x0 * Math.sin(inclinationRad);
  const xInc = x0 * Math.cos(inclinationRad);

  const cosY = Math.cos(rotY);
  const sinY = Math.sin(rotY);
  const x1 = xInc * cosY + z0 * sinY;
  const z1 = -xInc * sinY + z0 * cosY;

  const cosT = Math.cos(tiltX);
  const sinT = Math.sin(tiltX);
  const y2 = yInc * cosT - z1 * sinT;
  const z2 = yInc * sinT + z1 * cosT;

  return { x: cx + x1, y: cy + y2, z: z2 };
}

/**
 * CAD Wireframe Multi-Layer Dyson Shell & Swarm Telemetry Canvas:
 * Renders central star wireframe (or high-luminosity O-type Blue Giant cross starflare),
 * 1~4 enabled Dyson Shell tilted 3D orbital rings by orbitRadiusAu & inclinationDeg,
 * permanent shell node markers, plus outer orbiting orange solar sail particle rings.
 */
function DysonSphereCanvas({ starSystem }: { starSystem: StarSystemId }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = 112;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    canvas.style.width = `${size}px`;
    canvas.style.height = `${size}px`;

    let rafId = 0;
    let angle = 0;
    let last = performance.now();
    let lastDraw = 0;

    const draw = (now: number) => {
      // Cap 112x112 decorative Dyson wireframe to smooth 30fps, zero getComputedStyle reflows
      if (now - lastDraw < 30) {
        rafId = requestAnimationFrame(draw);
        return;
      }
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      lastDraw = now;

      const runtime = useRuntimeStore.getState();
      if (runtime.speed > 0) {
        angle += dt * 0.65 * Math.min(runtime.speed, 4);
      }

      const palette = getCanvasPalette(usePreferencesStore.getState().resolvedTheme);
      const sysState = runtime.global.dysonBySystem?.[starSystem];
      const sails = sysState?.solarSails ?? runtime.global.dysonSolarSails;
      const structurePoints =
        sysState?.structurePoints ?? runtime.global.dysonStructurePoints ?? 0;
      const dysonLayers = sysState?.layers ?? runtime.global.dysonLayers ?? [];
      const enabledLayers = dysonLayers.filter((l) => l.enabled);
      const isBlueGiant = starSystem === 'blue_giant';
      const isVolcanic = starSystem === 'volcanic';

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size, size);

      const cx = size / 2;
      const cy = size / 2;
      const hasShell = structurePoints > 0;
      const starR = 14;

      // CAD Crosshair
      ctx.strokeStyle = palette.borderSubtle;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(5, cy);
      ctx.lineTo(size - 5, cy);
      ctx.moveTo(cx, 5);
      ctx.lineTo(cx, size - 5);
      ctx.stroke();

      // Central Star Core: Blue Giant vs Volcanic Hot Star vs G-type Yellow Dwarf
      const starColor = isBlueGiant
        ? palette.blue
        : isVolcanic
          ? palette.orange
          : palette.teal;
      const starSoft = isBlueGiant
        ? palette.blueSoft
        : isVolcanic
          ? palette.orangeSoft
          : palette.tealSoft;
      ctx.fillStyle = starSoft;
      ctx.beginPath();
      ctx.arc(
        cx,
        cy,
        isBlueGiant ? starR * 1.45 : isVolcanic ? starR * 1.3 : starR * 1.15,
        0,
        Math.PI * 2,
      );
      ctx.fill();

      ctx.strokeStyle = starColor;
      ctx.lineWidth = isBlueGiant ? 1.2 : isVolcanic ? 1.1 : 1;
      ctx.beginPath();
      ctx.arc(cx, cy, starR, 0, Math.PI * 2);
      ctx.stroke();

      for (let i = 0; i < 3; i++) {
        const rx = Math.abs(Math.cos(angle + i * 1.05)) * starR;
        ctx.beginPath();
        ctx.ellipse(cx, cy, Math.max(2, rx), starR, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      if (isBlueGiant || isVolcanic) {
        const flareLen = isBlueGiant ? starR * 2.1 : starR * 1.6;
        const diagLen = isBlueGiant ? starR * 1.1 : starR * 0.85;
        ctx.strokeStyle = starColor;
        ctx.lineWidth = isBlueGiant ? 1.5 : 1.15;
        ctx.beginPath();
        ctx.moveTo(cx - flareLen, cy);
        ctx.lineTo(cx + flareLen, cy);
        ctx.moveTo(cx, cy - flareLen);
        ctx.lineTo(cx, cy + flareLen);
        ctx.stroke();

        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.moveTo(cx - diagLen, cy - diagLen);
        ctx.lineTo(cx + diagLen, cy + diagLen);
        ctx.moveTo(cx - diagLen, cy + diagLen);
        ctx.lineTo(cx + diagLen, cy - diagLen);
        ctx.stroke();
      }

      // Render 1~4 enabled Dyson Shell layers by orbitRadiusAu & inclinationDeg
      const ringColors = [
        palette.purple,
        palette.teal,
        palette.blue,
        palette.orange,
      ];
      const minR = 24;
      const maxR = 46;
      const tiltX = 0.42;
      const segs = 32;

      for (const layer of enabledLayers) {
        const normAu = Math.max(0, Math.min(1, (layer.orbitRadiusAu - 0.5) / 1.9));
        const r = minR + normAu * (maxR - minR);
        const incRad = (layer.inclinationDeg * Math.PI) / 180;
        const dir = layer.layerIndex % 2 === 1 ? 1 : -1;
        const rotY = angle * (0.5 + (5 - layer.layerIndex) * 0.14) * dir;
        const ringColor = ringColors[(layer.layerIndex - 1) % ringColors.length];

        for (let s = 0; s < segs; s++) {
          const t0 = (s / segs) * Math.PI * 2;
          const t1 = ((s + 1) / segs) * Math.PI * 2;
          const p0 = projectLayerRingPoint(t0, r, incRad, rotY, tiltX, cx, cy);
          const p1 = projectLayerRingPoint(t1, r, incRad, rotY, tiltX, cx, cy);
          const isFront = (p0.z + p1.z) * 0.5 >= 0;

          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.globalAlpha = isFront ? 0.92 : 0.28;
          ctx.strokeStyle = ringColor;
          ctx.lineWidth = isFront ? 1.25 : 0.75;
          ctx.stroke();
        }

        // Built structure node markers along this orbital layer
        if (layer.structurePoints > 0) {
          const ratio = Math.max(
            0.2,
            Math.min(
              1,
              layer.targetStructurePoints > 0
                ? layer.structurePoints / layer.targetStructurePoints
                : 0.3,
            ),
          );
          const markers = Math.max(2, Math.round(10 * ratio));
          const cellCap = Math.max(1, layer.structurePoints * 20);
          const filledMarkers = Math.round(
            markers * Math.min(1, layer.cellPoints / cellCap),
          );
          for (let m = 0; m < markers; m++) {
            const t = (m / 10) * Math.PI * 2;
            const pt = projectLayerRingPoint(t, r, incRad, rotY, tiltX, cx, cy);
            if (pt.z < -r * 0.3) continue;
            ctx.globalAlpha = pt.z >= 0 ? 0.95 : 0.4;
            ctx.fillStyle = m < filledMarkers ? palette.teal : ringColor;
            ctx.fillRect(pt.x - 1.5, pt.y - 1.5, 3, 3);
          }
        }
      }
      ctx.globalAlpha = 1;

      // Dynamic Dyson Swarm solar sail particle rings proportional to real sail count
      if (sails > 0) {
        const visualDots = Math.min(48, Math.max(4, Math.ceil(Math.sqrt(sails) * 1.3)));
        const swarmR = 49;
        ctx.fillStyle = palette.orange;
        for (let i = 0; i < visualDots; i++) {
          const ring = i % 2;
          const a =
            angle * (ring === 0 ? 1.5 : -1.1) + (i * Math.PI * 2) / visualDots;
          const inc = ring === 0 ? 0.25 : -0.35;
          const pt = projectLayerRingPoint(a, swarmR, inc, angle * 0.25, tiltX, cx, cy);
          ctx.globalAlpha = pt.z >= 0 ? 0.92 : 0.35;
          ctx.fillRect(pt.x - 1.2, pt.y - 1.2, 2.4, 2.4);
        }
        ctx.globalAlpha = 1;
      } else if (!hasShell && enabledLayers.length === 0) {
        // Subtle idle orbit ring indicator
        ctx.strokeStyle = palette.borderStrong;
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.ellipse(cx, cy, 46, 14, 0.2, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [starSystem]);

  return (
    <canvas
      ref={canvasRef}
      aria-label="多层戴森球壳与戴森云实时轨道遥测图"
      className="h-[112px] w-[112px] shrink-0"
    />
  );
}

/**
 * Dual-trace real Power Grid Oscilloscope Canvas (generation ceiling + live load).
 */
function PowerWaveformCanvas() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const height = 72;
    let width = 240;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    let lastHistoryRef: unknown = null;
    let lastThemeRef: unknown = null;
    let lastWidth = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(120, Math.floor(rect.width));
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      lastWidth = 0; // force redraw
    };
    resize();

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    let rafId = 0;
    const draw = () => {
      const runtime = useRuntimeStore.getState();
      const history = runtime.waveformHistory;
      const resolvedTheme = usePreferencesStore.getState().resolvedTheme;
      if (
        history === lastHistoryRef &&
        resolvedTheme === lastThemeRef &&
        width === lastWidth
      ) {
        rafId = requestAnimationFrame(draw);
        return;
      }
      lastHistoryRef = history;
      lastThemeRef = resolvedTheme;
      lastWidth = width;

      const sat = runtime.global.powerSatisfaction;
      const palette = getCanvasPalette(resolvedTheme);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      // Reference grid lines
      ctx.strokeStyle = palette.borderSubtle;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, height * 0.5);
      ctx.lineTo(width, height * 0.5);
      ctx.stroke();

      if (history.length > 1) {
        const stepX = width / (history.length - 1);

        // Generation ceiling dashed trace (teal)
        ctx.strokeStyle = palette.teal;
        ctx.lineWidth = 1.2;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        for (let i = 0; i < history.length; i++) {
          const x = i * stepX;
          const y = height - 8 - history[i].gen * (height - 16);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.setLineDash([]);

        // Live demand load trace (blue normal, orange/red under-powered)
        ctx.strokeStyle =
          sat < 0.7 ? palette.red : sat < 0.99 ? palette.orange : palette.blue;
        ctx.lineWidth = 1.7;
        ctx.beginPath();
        for (let i = 0; i < history.length; i++) {
          const x = i * stepX;
          const y = height - 8 - history[i].load * (height - 16);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-label="电网实时功率波形示波器"
      className="block h-[72px] w-full"
    />
  );
}

function SelectedNodeInspector({
  nodeId,
  data,
}: {
  nodeId: string;
  data: FactoryNodeData;
}) {
  const runtime = useNodeRuntime(nodeId);
  const unlockedTechIds = useRuntimeStore((s) => s.global.unlockedTechIds);
  const infiniteTechLevels = useRuntimeStore((s) => s.global.infiniteTechLevels);
  const activeTechId = useRuntimeStore((s) => s.global.activeTechId);
  const techProgress = useRuntimeStore((s) => s.global.techProgress);
  const researchQueue = useRuntimeStore((s) => s.global.researchQueue);
  const warehouse = useRuntimeStore((s) => s.global.warehouse);
  const backpackSlotLimit = useRuntimeStore((s) => s.global.backpackSlotLimit);
  const maxBeltStack = useRuntimeStore((s) => s.global.maxBeltStack ?? 1);
  const rayTransmissionEfficiency = useRuntimeStore(
    (s) => s.global.rayTransmissionEfficiency ?? 0.8,
  );
  const isVisitor = useAuthStore((s) => s.visitorMode.active);
  const unpackBlueprintNode = useGraphStore((s) => s.unpackBlueprintNode);
  const confirm = useConfirm();
  const [contentsOpen, setContentsOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferInitialTab, setTransferInitialTab] = useState<
    'withdraw' | 'deposit'
  >('withdraw');

  const buildingDef = BUILDINGS_BY_ID[data.buildingId];
  const nodePorts = useMemo(() => getNodePorts(data), [data]);
  const canRotate = nodePorts.inputs.length > 0 || nodePorts.outputs.length > 0;
  const currentRotation = normalizeNodeRotation(data.rotation);
  const maxStack = getMaxStackCount(data.buildingId, unlockedTechIds);
  const buildingRecipes = useMemo(
    () => getRecipesForBuilding(data.buildingId),
    [data.buildingId],
  );
  const unlockedRecipes = useMemo(
    () => getUnlockedRecipes(unlockedTechIds),
    [unlockedTechIds],
  );
  const unlockedBuildings = useMemo(
    () => getUnlockedBuildings(unlockedTechIds),
    [unlockedTechIds],
  );
  const upgradeChain = useMemo(
    () => getBuildingUpgradeChain(data.buildingId),
    [data.buildingId],
  );
  const photonUnlocked = useMemo(
    () => isReceiverPhotonUnlocked(unlockedTechIds),
    [unlockedTechIds],
  );
  const isMatrixLab =
    data.buildingId === 'matrix_lab' || data.buildingId === 'matrix_lab_mk2';
  const isSlotStorage =
    data.buildingId === 'storage_mk1' ||
    data.buildingId === 'storage_mk2' ||
    data.buildingId === 'fluid_tank';
  const storageSlotLimit = isSlotStorage
    ? getStorageSlotsPerStack(data.buildingId) * Math.max(1, data.stackCount || 1)
    : 0;
  const storageAutoLimitSlots = isSlotStorage
    ? Math.max(1, Math.round(storageSlotLimit * (data.storageLimitRatio ?? 1)))
    : 0;
  const storageRefItemId: ItemId | null = (() => {
    if (!isSlotStorage) return null;
    if (runtime?.storageSummary?.[0]?.itemId) {
      return runtime.storageSummary[0].itemId;
    }
    if (data.buildingId === 'storage_mk1') {
      for (const h of ['out-0', 'out-1', 'out-2'] as const) {
        const f = getStoragePortOutFilter(data, h);
        if (f) return f;
      }
      return null;
    }
    if (data.portOutFilters) {
      for (const f of Object.values(data.portOutFilters)) {
        if (f) return f;
      }
    }
    return null;
  })();
  const storageCapMetrics = isSlotStorage
    ? calcStorageCapacityMetrics(
        runtime?.storageSummary,
        storageSlotLimit,
        storageAutoLimitSlots,
        storageRefItemId,
      )
    : null;
  const storageCapPrefix = storageCapMetrics?.isEstimated ? '~' : '';

  const handleSetRotation = (nextRotation: NodeRotation) => {
    if (isVisitor || nextRotation === currentRotation) return;
    useGraphStore.getState().pushHistorySnapshot();
    tryUpdateNodeConfig(nodeId, { rotation: nextRotation });
  };

  const isPls = data.buildingId === 'planetary_logistics_station';
  const isIls = data.buildingId === 'interstellar_logistics_station';
  const isStation = isPls || isIls;
  const stationSlotCount = isIls ? 5 : 3;
  const stationOutputCount = isIls ? 6 : 4;
  const stationMaxQuota = isIls ? 10000 : 5000;
  const stationQuotaPresets = isIls ? ILS_QUOTA_PRESETS : PLS_QUOTA_PRESETS;

  const normalizedStationSlots = useMemo<LogisticsSlotConfig[]>(() => {
    if (!isStation) return [];
    const raw = Array.isArray(data.logisticsSlots) ? data.logisticsSlots : [];
    return Array.from({ length: stationSlotCount }, (_, idx) => {
      const existing = raw[idx];
      if (!existing) {
        return {
          itemId: null,
          localMode: 'storage' as const,
          ...(isIls ? { remoteMode: 'storage' as const } : {}),
          maxQuota: stationMaxQuota,
        };
      }
      return {
        itemId: existing.itemId ?? null,
        localMode: existing.localMode ?? 'storage',
        ...(isIls ? { remoteMode: existing.remoteMode ?? 'storage' } : {}),
        maxQuota: Math.min(
          stationMaxQuota,
          Math.max(100, Number(existing.maxQuota) || stationMaxQuota),
        ),
      };
    });
  }, [data.logisticsSlots, isIls, isStation, stationMaxQuota, stationSlotCount]);

  const filterItemOptions = useMemo<AppSelectOption[]>(
    () => [
      { value: '__none__', label: '不过滤 (按优先级分配)' },
      ...ITEMS_LIST.map((item) => ({
        value: item.id,
        label: item.name,
        code: item.shortCode,
      })),
    ],
    [],
  );

  // Storage output filter options: pin items currently in this storage to top for 1-click selection
  const storageFilterOptions = useMemo<AppSelectOption[]>(() => {
    if (data.buildingId !== 'storage_mk1' && data.buildingId !== 'storage_mk2') {
      return [];
    }
    const inStockMap = new Map<ItemId, number>();
    for (const entry of runtime?.storageSummary ?? []) {
      if (entry.amount > 0) {
        inStockMap.set(entry.itemId, Math.floor(entry.amount));
      }
    }
    const inStockItems = ITEMS_LIST.filter((it) => inStockMap.has(it.id));
    const otherItems = ITEMS_LIST.filter((it) => !inStockMap.has(it.id));

    return [
      { value: '__none__', label: '不限制 (自动匹配)' },
      ...inStockItems.map((item) => ({
        value: item.id,
        label: `${item.name} [仓内 ${inStockMap.get(item.id)}]`,
        code: item.shortCode,
      })),
      ...otherItems.map((item) => ({
        value: item.id,
        label: item.name,
        code: item.shortCode,
      })),
    ];
  }, [data.buildingId, runtime?.storageSummary]);

  // Fluid tank output filter options: fluid items only, pinning stored fluids to top
  const fluidFilterOptions = useMemo<AppSelectOption[]>(() => {
    if (data.buildingId !== 'fluid_tank') return [];
    const fluidItems = ITEMS_LIST.filter((it) => it.state === 'fluid');
    const inStockMap = new Map<ItemId, number>();
    for (const entry of runtime?.storageSummary ?? []) {
      if (entry.amount > 0) {
        inStockMap.set(entry.itemId, Math.floor(entry.amount));
      }
    }
    const inStock = fluidItems.filter((it) => inStockMap.has(it.id));
    const others = fluidItems.filter((it) => !inStockMap.has(it.id));

    return [
      { value: '__none__', label: '不限制 (自动匹配)' },
      ...inStock.map((item) => ({
        value: item.id,
        label: `${item.name} [罐内 ${inStockMap.get(item.id)}]`,
        code: item.shortCode,
      })),
      ...others.map((item) => ({
        value: item.id,
        label: item.name,
        code: item.shortCode,
      })),
    ];
  }, [data.buildingId, runtime?.storageSummary]);

  // PLS / ILS output filter options: pin configured slot items to top
  const stationPortFilterOptions = useMemo<AppSelectOption[]>(() => {
    if (!isStation) return [];
    const configuredIds = new Set<ItemId>();
    for (const slot of normalizedStationSlots) {
      if (slot.itemId) configuredIds.add(slot.itemId);
    }
    const storageMap = runtime?.logisticsStorage ?? {};
    const pinnedItems = ITEMS_LIST.filter((it) => configuredIds.has(it.id));
    const otherItems = ITEMS_LIST.filter((it) => !configuredIds.has(it.id));

    return [
      { value: '__none__', label: '不限制 / 自动匹配' },
      ...pinnedItems.map((item) => ({
        value: item.id,
        label: `${item.name} [槽位 · 存 ${Math.floor(storageMap[item.id] ?? 0)}]`,
        code: item.shortCode,
      })),
      ...otherItems.map((item) => ({
        value: item.id,
        label: item.name,
        code: item.shortCode,
      })),
    ];
  }, [isStation, normalizedStationSlots, runtime?.logisticsStorage]);

  const currentBots = runtime?.botCount ?? data.botCount ?? 0;
  const currentDrones = runtime?.droneCount ?? data.droneCount ?? 0;
  const currentVessels = runtime?.vesselCount ?? data.vesselCount ?? 0;
  const currentWarpers = runtime?.warperCount ?? data.warperCount ?? 0;
  const backpackBots = Math.floor(warehouse.logistics_bot ?? 0);
  const backpackDrones = Math.floor(warehouse.logistics_drone ?? 0);
  const backpackVessels = Math.floor(warehouse.logistics_vessel ?? 0);
  const backpackWarpers = Math.floor(warehouse.space_warper ?? 0);

  const handleMineSolidVein = (itemId: ItemId) => {
    if (isVisitor) return;
    if (SOLID_ORE_IDS.includes(itemId)) {
      handMineResource(itemId, 5);
      return;
    }
    const slotLimit = backpackSlotLimit || BACKPACK_SLOT_LIMIT;
    const headroom = Math.floor(calcSlotHeadroom(warehouse, itemId, slotLimit));
    const gain = Math.min(5, headroom);
    if (gain <= 0) {
      toast.warning('背包格位已满', {
        description: `背包上限 ${slotLimit} 格，请先将多余材料存入储物仓或消耗库存。`,
      });
      return;
    }
    applyMaterialDelta({ [itemId]: gain });
    toast.success(`已手动采集 ${ITEMS_BY_ID[itemId].name} +${gain}`);
  };

  const handleAdjustVehicles = (kind: 'drone' | 'vessel', requestedDelta: number) => {
    if (isVisitor || requestedDelta === 0) return;
    const itemId: ItemId =
      kind === 'drone' ? 'logistics_drone' : 'logistics_vessel';
    const maxCap = kind === 'drone' ? MAX_STATION_DRONES : MAX_STATION_VESSELS;
    const current = kind === 'drone' ? currentDrones : currentVessels;
    const itemName = ITEMS_BY_ID[itemId].name;

    if (requestedDelta > 0) {
      const space = Math.max(0, maxCap - current);
      if (space <= 0) {
        toast.info(`${itemName}机库已满 (${maxCap}/${maxCap})`);
        return;
      }
      const inBackpack = Math.floor(warehouse[itemId] ?? 0);
      if (inBackpack <= 0) {
        toast.warning(`背包中暂无可用的${itemName}`);
        return;
      }
      const added = Math.min(Math.floor(requestedDelta), space, inBackpack);
      if (added <= 0) return;

      engineClient.send({
        type: 'SET_LOGISTICS_VEHICLES',
        nodeId,
        kind,
        delta: added,
      });
      useRuntimeStore.getState().applyOptimisticWarehouseDelta({
        [itemId]: -added,
      });
      return;
    }

    if (current <= 0) {
      toast.info(`机库中已无${itemName}可取回`);
      return;
    }
    const headroom = Math.floor(
      calcSlotHeadroom(warehouse, itemId, backpackSlotLimit),
    );
    if (headroom <= 0) {
      toast.warning('背包格位已满，无法取回载具');
      return;
    }
    const removed = Math.min(Math.floor(-requestedDelta), current, headroom);
    if (removed <= 0) return;

    engineClient.send({
      type: 'SET_LOGISTICS_VEHICLES',
      nodeId,
      kind,
      delta: -removed,
    });
    useRuntimeStore.getState().applyOptimisticWarehouseDelta({
      [itemId]: removed,
    });
  };

  const handleUpdateStationSlot = (
    slotIdx: number,
    patch: Partial<LogisticsSlotConfig>,
  ) => {
    if (isVisitor) return;
    const nextSlots = normalizedStationSlots.map((slot, idx) =>
      idx === slotIdx ? { ...slot, ...patch } : slot,
    );
    tryUpdateNodeConfig(nodeId, { logisticsSlots: nextSlots });
  };

  const handlePortOutFilterChange = (handleId: string, val: string) => {
    if (isVisitor) return;
    const nextFilter: ItemId | null = val === '__none__' ? null : (val as ItemId);
    const nextMap: Record<string, ItemId | null> = {
      ...(data.portOutFilters ?? {}),
      [handleId]: nextFilter,
    };
    const patch: Partial<FactoryNodeData> = { portOutFilters: nextMap };
    if (data.buildingId === 'storage_mk1' && handleId === 'out-0') {
      patch.storageOutFilter = nextFilter;
    }
    tryUpdateNodeConfig(nodeId, patch);

    if (!nextFilter) return;
    const state = useGraphStore.getState();
    const activeGraph = state.graphs[state.activeBoardId];
    if (!activeGraph) return;

    const outEdge = activeGraph.edges.find(
      (e) => e.source === nodeId && (e.sourceHandle ?? 'out-0') === handleId,
    );
    if (!outEdge) return;

    const tgtNode = activeGraph.nodes.find((n) => n.id === outEdge.target);
    if (!tgtNode) return;
    const tgtPort = getNodePorts(tgtNode.data).inputs.find(
      (p) => p.id === (outEdge.targetHandle ?? 'in-0'),
    );
    if (tgtPort?.kind === 'matrix' && !isResearchMatrix(nextFilter)) {
      toast.warning(`出口 [${handleId}] 过滤与下游端口不匹配`, {
        description: `当前锁定输出 ${ITEMS_BY_ID[nextFilter].name}，但下游矩阵研究站科研上传口仅接收六色科研矩阵；出口已停发以防串货。`,
      });
    } else if (tgtPort?.kind === 'item' && tgtPort.itemId && tgtPort.itemId !== nextFilter) {
      toast.warning(`出口 [${handleId}] 过滤与下游端口不匹配`, {
        description: `当前锁定输出 ${ITEMS_BY_ID[nextFilter].name}，但下游需要 ${ITEMS_BY_ID[tgtPort.itemId].name}；出口已停发以防串货。`,
      });
    }
  };

  const handleDemolish = async () => {
    const ok = await confirm({
      title: 'DEMOLISH UNIT',
      subtitle: '确认拆除设施',
      tone: 'danger',
      confirmText: '确认拆除',
      message: `确定从画布拆除 [${buildingDef.code}] ${data.label} 吗？基础建材将 100% 退还库存。`,
    });
    if (ok && demolishNodeWithRefund(nodeId)) {
      toast.warning('已拆除设施并退还建材', { description: data.label });
    }
  };

  return (
    <div className="space-y-2.5">
      {/* Header identity */}
      <div className="flex items-center gap-2 rounded-[3px] border border-subtle bg-panel p-2">
        <GameIcon
          kind="building"
          id={data.buildingId}
          size={26}
          alt={buildingDef.name}
          fallbackCode={buildingDef.code}
          fallbackTone={buildingDef.accent}
        />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13.5px] font-bold text-fg-primary">
            {buildingDef.name}
          </div>
          <div className="flex items-center gap-1.5 text-[11.5px] text-fg-muted tabular-nums">
            <span>
              {formatPower(runtime?.powerKw ?? buildingDef.powerKw * data.stackCount)}
            </span>
            {runtime?.standby ? (
              <StateTag tone="blue">5% 待机</StateTag>
            ) : null}
          </div>
        </div>
        <StateTag
          tone={
            runtime?.status === 'BLOCKED' || runtime?.status === 'HALT'
              ? 'red'
              : runtime?.status === 'STARVED' || runtime?.status === 'LOW_PWR'
                ? 'orange'
                : 'teal'
          }
        >
          {runtime?.status ?? 'IDLE'}
        </StateTag>
      </div>

      {/* Same-Family In-Place Building Tier Upgrade / Downgrade */}
      {upgradeChain && upgradeChain.length > 1 ? (
        <div className="space-y-1.5 rounded-[3px] border border-subtle bg-panel p-2">
          <div className="flex items-center justify-between gap-1 text-[10.5px]">
            <span className="font-semibold tracking-wider text-fg-muted">
              BUILDING TIER // 同系设施升降级
            </span>
            {data.stackCount > 1 ? (
              <StateTag tone="blue">×{data.stackCount}</StateTag>
            ) : null}
          </div>
          <div className="space-y-1">
            {upgradeChain.map((targetId, idx) => {
              const targetDef = BUILDINGS_BY_ID[targetId];
              const isCurrent = targetId === data.buildingId;
              const currentIdx = upgradeChain.indexOf(data.buildingId);
              const isUpgrade = idx > currentIdx;
              const unlocked = unlockedBuildings.has(targetId);
              const reqTech = !unlocked
                ? getRequiredTechForBuilding(targetId)
                : undefined;
              const { spend, refund } = computeBuildingTransitionDelta(
                data.buildingId,
                targetId,
                data.stackCount,
              );
              const spendLabel = formatCostCompact(spend);
              const refundLabel = formatCostCompact(refund);

              return (
                <AppButton
                  key={targetId}
                  size="xs"
                  active={isCurrent}
                  disabled={isVisitor || !unlocked || isCurrent}
                  onClick={() => tryUpgradeNodeBuilding(nodeId, targetId)}
                  className={cn(
                    'h-auto w-full flex-col items-stretch gap-0.5 py-1.5 text-left',
                    isCurrent && 'border-teal bg-teal-soft/40',
                  )}
                >
                  <div className="flex w-full items-center justify-between gap-1.5">
                    <span className="inline-flex min-w-0 items-center gap-1.5">
                      <GameIcon
                        kind="building"
                        id={targetId}
                        size={16}
                        alt={targetDef.name}
                        fallbackCode={targetDef.code}
                        fallbackTone={unlocked ? targetDef.accent : 'muted'}
                      />
                      <span className="truncate font-semibold text-fg-primary">
                        {targetDef.name}
                      </span>
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-1 text-[10px] tabular-nums">
                      {isCurrent ? (
                        <StateTag tone="teal">当前</StateTag>
                      ) : !unlocked ? (
                        <span className="inline-flex items-center gap-0.5 text-amber">
                          <Lock className="h-2.5 w-2.5" />
                          <span>{reqTech?.code ?? 'LOCKED'}</span>
                        </span>
                      ) : isUpgrade ? (
                        <span className="inline-flex items-center gap-0.5 font-semibold text-teal">
                          <ArrowUpCircle className="h-3 w-3" />
                          <span>升级</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-0.5 font-semibold text-sky">
                          <ArrowDownCircle className="h-3 w-3" />
                          <span>降级</span>
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="flex w-full items-center justify-between gap-1 text-[9.5px] text-fg-muted tabular-nums">
                    <span>{getBuildingTierMetric(targetId)}</span>
                    {!unlocked && reqTech ? (
                      <span className="truncate text-amber">
                        需 {reqTech.name}
                      </span>
                    ) : null}
                  </div>
                  {unlocked && !isCurrent && (spendLabel || refundLabel) ? (
                    <div className="space-y-0.5 border-t border-subtle/60 pt-0.5 text-[9.5px] tabular-nums">
                      {spendLabel ? (
                        <div className="flex items-start justify-between gap-1">
                          <span className="shrink-0 text-fg-muted">补扣</span>
                          <span className="text-right text-amber">
                            -{spendLabel}
                          </span>
                        </div>
                      ) : null}
                      {refundLabel ? (
                        <div className="flex items-start justify-between gap-1">
                          <span className="shrink-0 text-fg-muted">退还</span>
                          <span className="text-right text-teal">
                            +{refundLabel}
                          </span>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </AppButton>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Node Name */}
      <div className="space-y-1">
        <span className="text-[12px] text-fg-muted">节点名称</span>
        <AppInput
          value={data.label}
          disabled={isVisitor}
          onChange={(e) => tryUpdateNodeConfig(nodeId, { label: e.target.value })}
        />
      </div>

      {/* Port Flow Rotation Control */}
      {canRotate ? (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[12px]">
            <span className="text-fg-muted">端口流向朝向</span>
            <button
              type="button"
              disabled={isVisitor}
              onClick={() =>
                handleSetRotation(stepNodeRotation(currentRotation, 90))
              }
              title="顺时针旋转 90°（快捷键 R）"
              className="inline-flex cursor-pointer items-center gap-1 rounded-[2px] px-1 py-0.5 text-[10px] font-semibold text-teal hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              <RotateCw className="h-3 w-3" />
              <span>旋转 [R]</span>
            </button>
          </div>
          <div className="grid grid-cols-4 gap-1">
            {NODE_ROTATION_LIST.map((opt) => (
              <AppButton
                key={opt.rotation}
                size="xs"
                active={currentRotation === opt.rotation}
                disabled={isVisitor}
                title={`${opt.shortLabel} (${opt.rotation}°)`}
                onClick={() => handleSetRotation(opt.rotation)}
                className="px-1 tabular-nums"
              >
                <span className="font-bold">{opt.arrow}</span>
                <span className="text-[9.5px]">{opt.rotation}°</span>
              </AppButton>
            ))}
          </div>
        </div>
      ) : null}

      {/* Ore Vein Reserve / Oil Half-Life Telemetry + Hand-Mining Action */}
      {data.buildingId === 'ore_vein' && data.veinResource ? (() => {
        const resItem = ITEMS_BY_ID[data.veinResource];
        const isSolid = isMinableSolidVein(data.veinResource);
        const isOil = data.veinResource === 'crude_oil';
        const veinUtilLevel = getInfiniteTechLevel(
          infiniteTechLevels,
          'inf_vein_utilization',
        );
        const consumptionPct = (
          getVeinConsumptionRatio(infiniteTechLevels) * 100
        ).toFixed(1);
        const veinInitial = runtime?.veinInitial ?? data.veinReserve ?? 360_000;
        const veinRemaining = runtime?.veinRemaining ?? veinInitial;
        const reserveRatio =
          veinInitial > 0 ? Math.max(0, Math.min(1, veinRemaining / veinInitial)) : 0;
        const oilInitialYield = data.veinYieldRate ?? 60;
        const oilEffectiveYield = runtime?.veinEffectiveYield ?? oilInitialYield;
        const oilRatio =
          oilInitialYield > 0
            ? Math.max(0, Math.min(1, oilEffectiveYield / oilInitialYield))
            : 1;

        return (
          <div className="space-y-2">
            {isSolid ? (
              <div className="space-y-1.5 rounded-[3px] border border-subtle bg-panel p-2 tabular-nums">
                <div className="flex items-center justify-between gap-1 text-[11px] font-semibold">
                  <span className="text-fg-primary">固体矿脉储量遥测</span>
                  <StateTag
                    tone={
                      veinRemaining <= 0
                        ? 'red'
                        : reserveRatio < 0.15
                          ? 'orange'
                          : 'teal'
                    }
                    bordered
                  >
                    {veinRemaining <= 0
                      ? 'DEPLETED'
                      : `${Math.round(reserveRatio * 100)}%`}
                  </StateTag>
                </div>
                <KvRow
                  label="剩余 / 初始储量"
                  value={`${Math.floor(veinRemaining).toLocaleString()} / ${Math.floor(veinInitial).toLocaleString()}`}
                  tone={
                    veinRemaining <= 0
                      ? 'red'
                      : reserveRatio < 0.15
                        ? 'orange'
                        : 'teal'
                  }
                />
                <SegmentedBar
                  value={reserveRatio}
                  tone={
                    veinRemaining <= 0
                      ? 'red'
                      : reserveRatio < 0.15
                        ? 'orange'
                        : 'teal'
                  }
                />
                <KvRow
                  label={`矿物利用单矿损耗 (Lv.${veinUtilLevel})`}
                  value={`${consumptionPct}%`}
                  tone={veinUtilLevel > 0 ? 'purple' : 'blue'}
                />
                <p className="text-[10px] leading-snug text-fg-muted">
                  「矿物利用」每级减耗 6%（当前按 {consumptionPct}% 扣减储量），储量归零后接入矿机将报 STARVED 停机。
                </p>
              </div>
            ) : null}

            {isOil ? (
              <div className="space-y-1.5 rounded-[3px] border border-amber/40 bg-panel p-2 tabular-nums">
                <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-amber">
                  <span>原油渗出点半衰遥测</span>
                  <StateTag tone={oilEffectiveYield <= 6.05 ? 'orange' : 'teal'}>
                    {oilEffectiveYield.toFixed(1)} /m
                  </StateTag>
                </div>
                <KvRow
                  label="当前有效涌出速率"
                  value={`${oilEffectiveYield.toFixed(1)} /m (初始 ${oilInitialYield.toFixed(0)} /m)`}
                  tone="orange"
                />
                <SegmentedBar
                  value={oilRatio}
                  tone={oilEffectiveYield <= 6.05 ? 'orange' : 'teal'}
                />
                <KvRow
                  label="半衰保底速率"
                  value="6.0 /m (永不枯竭)"
                  tone="blue"
                />
                <p className="text-[10px] leading-snug text-fg-muted">
                  每累计开采 25,000 单位原油产量减半，衰减至保底 6.0 /m 后永不断流。
                </p>
              </div>
            ) : null}

            {isSolid ? (
              <div className="space-y-1.5 rounded-[3px] border border-teal/40 bg-teal-soft p-2">
                <div className="text-[12px] font-semibold text-teal">
                  矿脉手动采集
                </div>
                <p className="text-[11.5px] leading-relaxed text-fg-secondary">
                  可直接手动采集天然 {resItem.name} 进入背包，用于背包内手搓或应急补料。
                </p>
                <AppButton
                  size="sm"
                  variant="primary"
                  disabled={isVisitor || veinRemaining <= 0}
                  onClick={() => handleMineSolidVein(data.veinResource!)}
                  className="w-full"
                >
                  <Pickaxe className="h-3.5 w-3.5" />
                  <span>
                    {veinRemaining <= 0
                      ? '矿脉已枯竭'
                      : `手动采集 ${resItem.name} +5`}
                  </span>
                </AppButton>
              </div>
            ) : null}
          </div>
        );
      })() : null}

      {/* Magma Fissure Natural Geothermal Source Telemetry */}
      {data.buildingId === 'magma_fissure' ? (() => {
        const strength = data.geothermalStrength ?? 1.0;
        const strengthPct = Math.round(strength * 100);
        const geoPowerMw = (4.8 * strength).toFixed(2);
        return (
          <div className="space-y-1.5 rounded-[3px] border border-amber/50 bg-panel p-2 tabular-nums">
            <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-amber">
              <span className="inline-flex items-center gap-1">
                <Flame className="h-3.5 w-3.5" />
                <span>天然地热岩浆裂缝</span>
              </span>
              <StateTag tone="orange">{strengthPct}% 热流</StateTag>
            </div>
            <KvRow
              label="地热热流强度"
              value={`${strengthPct}% (${strength.toFixed(2)}×)`}
              tone="orange"
            />
            <KvRow
              label="单座地热电站发电潜力"
              value={`+${geoPowerMw} MW`}
              tone="teal"
            />
            <SegmentedBar
              value={Math.min(1, strength / 1.5)}
              tone="orange"
            />
            <p className="text-[10px] leading-snug text-fg-muted">
              不可拆除天然地热源；使用 [GEO] 地热发电站左口免带直连即可免燃料持续并网供电。
            </p>
          </div>
        );
      })() : null}

      {/* Traffic Monitor Configuration & Live Alarm */}
      {data.buildingId === 'traffic_monitor' ? (() => {
        const targetRate = Math.max(0, Math.round(data.monitorTargetRate ?? 60));
        const condition: MonitorCondition = data.monitorCondition ?? 'below';
        const isAlarm = Boolean(runtime?.monitorAlarm);
        const liveRate = runtime?.throughputPerMin ?? 0;

        return (
          <div
            className={cn(
              'space-y-2 rounded-[3px] border bg-panel p-2 tabular-nums',
              isAlarm ? 'border-danger/70' : 'border-teal/50',
            )}
          >
            <div className="flex items-center justify-between gap-1 text-[11px] font-semibold">
              <span className="inline-flex items-center gap-1 text-fg-primary">
                <Activity
                  className={cn(
                    'h-3.5 w-3.5',
                    isAlarm ? 'text-danger' : 'text-teal',
                  )}
                />
                <span>流速监测与告警</span>
              </span>
              <StateTag tone={isAlarm ? 'red' : 'teal'} bordered>
                {isAlarm ? 'ALARM' : 'NORMAL'}
              </StateTag>
            </div>

            <KvRow
              label="实时在线流速"
              value={`${liveRate.toFixed(1)} /m`}
              tone={isAlarm ? 'red' : 'teal'}
            />

            <div className="space-y-1 border-t border-subtle pt-1.5">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-fg-secondary">目标流速阈值</span>
                <NumberStepper
                  value={targetRate}
                  min={0}
                  max={7200}
                  step={60}
                  prefix=""
                  suffix="/m"
                  disabled={isVisitor}
                  onChange={(next) =>
                    tryUpdateNodeConfig(nodeId, {
                      monitorTargetRate: Math.max(0, Math.min(7200, Math.round(next))),
                    })
                  }
                />
              </div>
              <div className="grid grid-cols-4 gap-1">
                {MONITOR_RATE_PRESETS.map((rate) => (
                  <AppButton
                    key={rate}
                    size="xs"
                    active={targetRate === rate}
                    disabled={isVisitor}
                    onClick={() =>
                      tryUpdateNodeConfig(nodeId, { monitorTargetRate: rate })
                    }
                    className="px-1 text-[10px] tabular-nums"
                  >
                    {rate}
                  </AppButton>
                ))}
              </div>
            </div>

            <div className="space-y-1 border-t border-subtle pt-1.5">
              <span className="text-[10.5px] text-fg-muted">告警触发条件</span>
              <div className="grid grid-cols-3 gap-1">
                {MONITOR_CONDITION_OPTIONS.map((opt) => (
                  <AppButton
                    key={opt.value}
                    size="xs"
                    active={condition === opt.value}
                    disabled={isVisitor}
                    title={opt.label}
                    onClick={() =>
                      tryUpdateNodeConfig(nodeId, { monitorCondition: opt.value })
                    }
                    className="px-1 text-[10px]"
                  >
                    {opt.short}
                  </AppButton>
                ))}
              </div>
              <p className="text-[9.5px] leading-snug text-fg-muted">
                0 kW 零功耗透传集装层数与增产喷涂；触发告警时同步推送至顶栏与星图巡检告警徽章。
              </p>
            </div>
          </div>
        );
      })() : null}

      {/* Miner Mk.II Overclock & Direct Drone Supply Controls */}
      {data.buildingId === 'miner_mk2' ? (() => {
        const ratio = Math.max(
          1,
          Math.min(3, Number(data.minerOverclockRatio ?? 1) || 1),
        );
        const ratePct = Math.round(ratio * 100);
        const powerMultiplier = ratio * ratio;
        const powerPct = Math.round(powerMultiplier * 100);
        const ratedPowerKw = -1200 * powerMultiplier;
        const directSupply = data.minerDirectSupply !== false;
        const localPoolEntries = Object.entries(runtime?.logisticsStorage ?? {}).filter(
          ([, amt]) => typeof amt === 'number' && amt > 0.1,
        ) as Array<[ItemId, number]>;

        return (
          <div className="space-y-2 rounded-[3px] border border-sky/45 bg-panel p-2 tabular-nums">
            <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-sky">
              <span className="inline-flex items-center gap-1">
                <Gauge className="h-3.5 w-3.5" />
                <span>大型采矿机超频与直供</span>
              </span>
              <StateTag tone={ratio > 2 ? 'orange' : ratio > 1 ? 'blue' : 'teal'}>
                {ratePct}%
              </StateTag>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-fg-secondary">采集超频倍率</span>
                <NumberStepper
                  value={ratePct}
                  min={100}
                  max={300}
                  step={25}
                  prefix=""
                  suffix="%"
                  disabled={isVisitor}
                  onChange={(next) =>
                    tryUpdateNodeConfig(nodeId, {
                      minerOverclockRatio: Math.max(
                        1,
                        Math.min(3, Math.round(next) / 100),
                      ),
                    })
                  }
                />
              </div>
              <div className="grid grid-cols-5 gap-1">
                {MINER_OVERCLOCK_PRESETS.map((preset) => {
                  const pPct = Math.round(preset * 100);
                  return (
                    <AppButton
                      key={preset}
                      size="xs"
                      active={Math.abs(ratio - preset) < 0.01}
                      disabled={isVisitor}
                      onClick={() =>
                        tryUpdateNodeConfig(nodeId, {
                          minerOverclockRatio: preset,
                        })
                      }
                      className="px-0.5 text-[10px] tabular-nums"
                    >
                      {pPct}%
                    </AppButton>
                  );
                })}
              </div>
              <KvRow
                label="超频速率 · 平方功耗"
                value={`${ratePct}% 速率 · ${powerPct}% 功耗 (${formatPower(ratedPowerKw)})`}
                tone={ratio > 2 ? 'orange' : 'blue'}
              />
            </div>

            <div className="space-y-1.5 border-t border-subtle pt-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-fg-primary">
                    同星系物流塔无人机直取
                  </div>
                  <div className="text-[9.5px] text-fg-muted">
                    内置 500 上限本地原矿供应池，PLS/ILS 可直接派机取矿
                  </div>
                </div>
                <AppSwitch
                  checked={directSupply}
                  disabled={isVisitor}
                  onCheckedChange={(checked) =>
                    tryUpdateNodeConfig(nodeId, { minerDirectSupply: checked })
                  }
                  label={directSupply ? 'ON' : 'OFF'}
                />
              </div>
              {directSupply && localPoolEntries.length > 0 ? (
                <div className="space-y-0.5">
                  {localPoolEntries.map(([itemId, amt]) => (
                    <KvRow
                      key={itemId}
                      label={`直供池 · ${ITEMS_BY_ID[itemId]?.name ?? itemId}`}
                      value={`${Math.floor(amt)} / 500`}
                      tone="teal"
                    />
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        );
      })() : null}

      {/* Matrix Lab Mode Switch (matrix_lab & matrix_lab_mk2) */}
      {isMatrixLab ? (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[10.5px]">
            <span className="text-fg-muted">研究站运行模式</span>
            <StateTag
              tone={data.buildingId === 'matrix_lab_mk2' ? 'purple' : 'blue'}
            >
              {buildingDef.speedMultiplier.toFixed(2)}× 速率
            </StateTag>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <AppButton
              size="xs"
              active={(data.labMode ?? 'craft') === 'craft'}
              disabled={isVisitor}
              onClick={() => tryUpdateNodeConfig(nodeId, { labMode: 'craft' })}
            >
              矩阵合成
            </AppButton>
            <AppButton
              size="xs"
              active={data.labMode === 'research'}
              disabled={isVisitor}
              onClick={() => tryUpdateNodeConfig(nodeId, { labMode: 'research' })}
            >
              科研上传
            </AppButton>
          </div>
        </div>
      ) : null}

      {/* Recipe Selector */}
      {buildingRecipes.length > 0 &&
      !(isMatrixLab && data.labMode === 'research') ? (
        <div className="space-y-1.5">
          <span className="text-[12px] text-fg-muted">生产配方</span>
          <RecipePickerPopover
            recipes={buildingRecipes}
            activeRecipeId={data.recipeId ?? buildingRecipes[0]?.id}
            unlockedRecipeIds={unlockedRecipes}
            speedMultiplier={buildingDef.speedMultiplier}
            disabled={isVisitor}
            variant="inspector"
            onSelect={(recipe) => {
              if (tryUpdateNodeConfig(nodeId, { recipeId: recipe.id })) {
                toast.info('已切换配方', {
                  description: `${data.label} → ${recipe.name}`,
                });
              }
            }}
          />
          {data.recipeId && RECIPES_BY_ID[data.recipeId] ? (
            <div className="flex flex-wrap items-center gap-1 rounded-[2px] border border-subtle bg-panel px-2 py-1 text-[10.5px] text-fg-secondary tabular-nums">
              {RECIPES_BY_ID[data.recipeId].inputs.map((s, idx) => {
                const inp = ITEMS_BY_ID[s.itemId];
                return (
                  <span key={s.itemId} className="inline-flex items-center gap-0.5">
                    {idx > 0 ? <span className="text-fg-muted">+</span> : null}
                    <GameIcon
                      kind="item"
                      id={inp.id}
                      size={14}
                      alt={inp.name}
                      fallbackCode={inp.shortCode}
                      fallbackTone={inp.tone}
                    />
                    <span>{inp.name}</span>
                    <span className="font-semibold text-sky">×{s.amount}</span>
                  </span>
                );
              })}
              <span className="mx-0.5 font-bold text-teal">→</span>
              {RECIPES_BY_ID[data.recipeId].outputs.map((s, idx) => {
                const out = ITEMS_BY_ID[s.itemId];
                return (
                  <span key={s.itemId} className="inline-flex items-center gap-0.5">
                    {idx > 0 ? <span className="text-fg-muted">+</span> : null}
                    <GameIcon
                      kind="item"
                      id={out.id}
                      size={14}
                      alt={out.name}
                      fallbackCode={out.shortCode}
                      fallbackTone={out.tone}
                    />
                    <span>{out.name}</span>
                    <span className="font-semibold text-teal">×{s.amount}</span>
                  </span>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Proliferator Mode Controls (all processors except fractionator + matrix labs) */}
      {(buildingDef.stackKind === 'processor' &&
        data.buildingId !== 'fractionator') ||
      isMatrixLab ? (() => {
        const isLabResearch = isMatrixLab && data.labMode === 'research';
        const activeRecipe =
          !isLabResearch && data.recipeId ? RECIPES_BY_ID[data.recipeId] : undefined;
        const isSpeedupOnly = Boolean(activeRecipe?.speedupOnly);
        const currentMode: ProliferatorMode = isSpeedupOnly
          ? 'speedup'
          : (data.proliferatorMode ?? 'extra');
        const sprayLevel = runtime?.sprayLevel ?? 0;
        const activeSpec =
          sprayLevel === 1 || sprayLevel === 2 || sprayLevel === 3
            ? PROLIFERATOR_SPECS[sprayLevel]
            : null;
        return (
          <div className="space-y-1.5 rounded-[3px] border border-subtle bg-panel p-2">
            <div className="flex items-center justify-between gap-1 text-[10.5px]">
              <span className="font-semibold tracking-wider text-fg-muted">
                PROLIFERATOR // 增产剂模式
              </span>
              {activeSpec ? (
                <StateTag tone="blue">
                  Mk.{PROLIFERATOR_ROMAN[activeSpec.tier]} · 功耗{' '}
                  {activeSpec.powerMultiplier.toFixed(1)}×
                </StateTag>
              ) : (
                <StateTag tone="muted">未喷涂</StateTag>
              )}
            </div>

            {isSpeedupOnly ? (
              <div className="space-y-1 rounded-[2px] border border-amber/40 bg-amber-soft px-2 py-1.5 text-[10.5px]">
                <div className="flex items-center justify-between gap-1">
                  <span className="font-semibold text-amber">
                    当前配方强制生产加速
                  </span>
                  <StateTag tone="orange">仅限加速</StateTag>
                </div>
                <p className="leading-snug text-fg-secondary">
                  原版规则：该配方（如反物质裂解、绿糖制翘曲器等）不可触发额外产出，仅生效生产加速 (+25%~100%)。
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-1.5">
                <AppButton
                  size="xs"
                  active={currentMode === 'extra'}
                  disabled={isVisitor}
                  onClick={() => setNodeProliferatorMode(nodeId, 'extra')}
                  className="h-auto flex-col gap-0 py-1 text-[10.5px] tabular-nums"
                >
                  <span className="font-bold">额外产出</span>
                  <span className="text-[9.5px] text-fg-muted">+12.5%~25%</span>
                </AppButton>
                <AppButton
                  size="xs"
                  active={currentMode === 'speedup'}
                  disabled={isVisitor}
                  onClick={() => setNodeProliferatorMode(nodeId, 'speedup')}
                  className="h-auto flex-col gap-0 py-1 text-[10.5px] tabular-nums"
                >
                  <span className="font-bold">生产加速</span>
                  <span className="text-[9.5px] text-fg-muted">+25%~100%</span>
                </AppButton>
              </div>
            )}

            <KvRow
              label="当前输入喷涂档位"
              value={
                activeSpec
                  ? currentMode === 'extra'
                    ? `Mk.${PROLIFERATOR_ROMAN[activeSpec.tier]} · 额外 +${(activeSpec.extraBonus * 100).toFixed(1).replace(/\.0$/, '')}%`
                    : `Mk.${PROLIFERATOR_ROMAN[activeSpec.tier]} · 加速 +${Math.round(activeSpec.speedBonus * 100)}%`
                  : '0 档（接入喷涂货物后生效）'
              }
              tone={activeSpec ? 'blue' : 'muted'}
            />
            <KvRow
              label="增产功耗倍率"
              value={
                activeSpec
                  ? `${activeSpec.powerMultiplier.toFixed(2)}× (+${Math.round((activeSpec.powerMultiplier - 1) * 100)}%)`
                  : '1.00×（Mk.I~III 为 1.3~2.5×）'
              }
              tone={activeSpec ? 'orange' : 'muted'}
            />
          </div>
        );
      })() : null}

      {/* Spray Coater Dedicated Inspector */}
      {data.buildingId === 'spray_coater' ? (() => {
        const tier = runtime?.proliferatorTier ?? 0;
        const charges = runtime?.proliferatorCharges ?? 0;
        const spec =
          tier === 1 || tier === 2 || tier === 3 ? PROLIFERATOR_SPECS[tier] : null;
        const reagentBuf = runtime?.inputBuffers.find((b) => b.handleId === 'in-1');
        return (
          <div className="space-y-1.5 rounded-[3px] border border-amber/40 bg-panel p-2">
            <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-amber">
              <span className="inline-flex items-center gap-1">
                <Sparkles className="h-3.5 w-3.5" />
                <span>增产喷涂机状态</span>
              </span>
              <StateTag tone={spec ? 'orange' : 'muted'}>
                {spec ? `Mk.${PROLIFERATOR_ROMAN[spec.tier]}` : '待装药'}
              </StateTag>
            </div>
            <KvRow
              label="当前药剂余量"
              value={`${charges.toFixed(1)} 次`}
              tone={charges > 0 ? 'teal' : 'orange'}
            />
            <KvRow
              label="[in-1] 药剂进料槽"
              value={
                reagentBuf?.itemId
                  ? `${ITEMS_BY_ID[reagentBuf.itemId].name} ${reagentBuf.amount}/${reagentBuf.capacity}`
                  : `0/${reagentBuf?.capacity ?? 16}`
              }
              tone={reagentBuf && reagentBuf.amount > 0 ? 'blue' : 'muted'}
            />
            {spec ? (
              <KvRow
                label="单瓶基准 / 功耗"
                value={`${spec.baseCharges} 次 · 功耗 ${spec.powerMultiplier.toFixed(1)}×`}
                tone="blue"
              />
            ) : null}
            <p className="rounded-[2px] border border-subtle bg-header px-2 py-1 text-[10px] leading-snug text-fg-secondary">
              自喷涂提示：已喷涂的增产剂送入 [in-1] 可获最多{' '}
              <strong className="text-teal">+25%</strong> 额外喷涂次数（如 Mk.III 60→75 次）。缺药或停电时主路货物原样直通，绝不卡带。
            </p>
          </div>
        );
      })() : null}

      {/* Automatic Piler Dedicated Inspector */}
      {data.buildingId === 'automatic_piler' ? (
        <div className="space-y-1.5 rounded-[3px] border border-sky/40 bg-panel p-2">
          <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-sky">
            <span className="inline-flex items-center gap-1">
              <Layers className="h-3.5 w-3.5" />
              <span>自动集装叠层状态</span>
            </span>
            <StateTag tone="blue">×{maxBeltStack} 层上限</StateTag>
          </div>
          <KvRow
            label="当前解锁集装层数"
            value={`${maxBeltStack} 层（蓝带最高 ${900 * maxBeltStack}/m）`}
            tone="teal"
          />
          <KvRow
            label="实时输出叠层"
            value={`×${runtime?.piledLayers ?? maxBeltStack} 层`}
            tone="blue"
          />
          <p className="rounded-[2px] border border-subtle bg-header px-2 py-1 text-[10px] leading-snug text-fg-secondary">
            支持双口汇流或单带自动叠层；解锁「增产剂 Mk.III 与集装物流整合」后最高支持 4 层集装（3600/m）。
          </p>
        </div>
      ) : null}

      {/* Stack / Parallel Count Stepper */}
      {buildingDef.stackKind !== 'none' ? (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[11px] text-fg-secondary">
                {buildingDef.stackKind === 'vertical'
                  ? '垂直堆叠层数'
                  : buildingDef.stackKind === 'generator'
                    ? '发电 / 发射阵列台数'
                    : '紧凑阵列台数'}
              </div>
              <div className="text-[9.5px] text-fg-muted tabular-nums">
                当前科技上限: ×{maxStack}
                {isSlotStorage && storageCapMetrics
                  ? ` · 共 ${storageSlotLimit} 格 (${storageCapPrefix}${storageCapMetrics.maxItemCapacity.toLocaleString()})`
                  : buildingDef.powerKw < 0
                    ? ' · 停工 5% 待机'
                    : ''}
              </div>
            </div>
            <NumberStepper
              value={data.stackCount}
              min={1}
              max={maxStack}
              disabled={isVisitor}
              onChange={(next) => {
                tryChangeNodeStackCount(nodeId, next);
              }}
            />
          </div>
          {buildingDef.powerKw < 0 ? (
            <div className="text-[9.5px] text-fg-muted">
              节能机制：停工（IDLE / STARVED / BLOCKED）时自动降至额定功耗 5% 待机。
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Splitter Controls */}
      {data.buildingId === 'splitter' ? (
        <div className="space-y-2">
          <div className="space-y-1">
            <span className="text-[10.5px] text-fg-muted">输入口优先级</span>
            <AppSelect
              value={data.splitterInputPriority ?? 'balanced'}
              options={SPLITTER_INPUT_PRIORITY_OPTIONS}
              disabled={isVisitor}
              onValueChange={(val) =>
                setSplitterInputPriority(nodeId, val as SplitterInputPriority)
              }
              ariaLabel="分流器输入口优先级"
            />
          </div>
          <div className="space-y-1">
            <span className="text-[10.5px] text-fg-muted">输出优先策略</span>
            <AppSelect
              value={data.splitterMode ?? 'even'}
              options={SPLITTER_MODE_OPTIONS}
              disabled={isVisitor}
              onValueChange={(val) =>
                tryUpdateNodeConfig(nodeId, { splitterMode: val as SplitterMode })
              }
              ariaLabel="分流器优先策略"
            />
          </div>
          <div className="space-y-1">
            <span className="text-[10.5px] text-fg-muted">上口专属物品过滤</span>
            <AppSelect
              value={data.splitterFilterItem ?? '__none__'}
              options={filterItemOptions}
              disabled={isVisitor}
              onValueChange={(val) =>
                tryUpdateNodeConfig(nodeId, {
                  splitterFilterItem: val === '__none__' ? null : (val as ItemId),
                })
              }
              ariaLabel="上口物品过滤"
            />
          </div>
        </div>
      ) : null}

      {/* Storage Controls: Transfer + Output Filter + DSP Slot Lock Limit */}
      {data.buildingId === 'storage_mk1' ? (
        <div className="space-y-2 border-t border-subtle pt-2">
          <div className="grid grid-cols-2 gap-1.5">
            <AppButton
              size="sm"
              onClick={() => setContentsOpen(true)}
              className="w-full"
            >
              <LayoutGrid className="h-3.5 w-3.5 text-sky" />
              <span>查看仓内内容</span>
            </AppButton>
            <AppButton
              size="sm"
              variant="primary"
              disabled={isVisitor}
              onClick={() => {
                setTransferInitialTab('withdraw');
                setTransferOpen(true);
              }}
              className="w-full"
            >
              <ArrowUpFromLine className="h-3.5 w-3.5" />
              <span>存取背包</span>
            </AppButton>
          </div>

          <div className="space-y-1.5 rounded-[3px] border border-subtle bg-panel px-2 py-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-fg-primary">
                  仓储配送至背包
                </div>
                <div className="text-[9.5px] text-fg-muted">
                  需装填配送运输机 · 按背包配额自动补给
                </div>
              </div>
              <AppSwitch
                checked={data.storageSyncMaterials === true}
                disabled={isVisitor}
                onCheckedChange={(checked) =>
                  tryUpdateNodeConfig(nodeId, { storageSyncMaterials: checked })
                }
                label={data.storageSyncMaterials ? 'SYNC' : 'OFF'}
              />
            </div>

            <div className="flex items-center justify-between gap-1.5 border-t border-subtle pt-1.5 text-[11px] tabular-nums">
              <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-fg-primary">
                <GameIcon
                  kind="item"
                  id="logistics_bot"
                  size={16}
                  alt="配送运输机"
                  fallbackCode="BOT"
                  fallbackTone="teal"
                />
                <span className="truncate">配送机</span>
                <span
                  className={cn(
                    'font-bold',
                    currentBots > 0 ? 'text-teal' : 'text-fg-muted',
                  )}
                >
                  {currentBots}/10
                </span>
              </span>
              <span className="shrink-0 text-[10px] text-fg-muted">
                包内 {backpackBots}
              </span>
            </div>

            <div className="grid grid-cols-4 gap-1">
              <AppButton
                size="xs"
                disabled={isVisitor || currentBots <= 0}
                onClick={() => trySetStorageBotCount(nodeId, 0)}
              >
                全撤
              </AppButton>
              <AppButton
                size="xs"
                disabled={isVisitor || currentBots <= 0}
                onClick={() => trySetStorageBotCount(nodeId, currentBots - 1)}
              >
                -1
              </AppButton>
              <AppButton
                size="xs"
                disabled={isVisitor || currentBots >= 10 || backpackBots <= 0}
                onClick={() => trySetStorageBotCount(nodeId, currentBots + 1)}
              >
                +1
              </AppButton>
              <AppButton
                size="xs"
                variant="primary"
                disabled={isVisitor || currentBots >= 10 || backpackBots <= 0}
                onClick={() => trySetStorageBotCount(nodeId, 10)}
              >
                满载
              </AppButton>
            </div>

            {data.storageSyncMaterials ? (
              currentBots > 0 ? (
                <div className="text-[10px] text-teal tabular-nums">
                  配送运力上限 {currentBots * 30}/m · 功耗 30~90 kW
                </div>
              ) : (
                <div className="text-[10px] font-semibold text-amber">
                  未装填配送运输机，自动补给暂停（T06 解锁制作）
                </div>
              )
            ) : null}

            <div className="flex items-center justify-between gap-2 border-t border-subtle pt-1.5">
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-fg-primary">
                  自动回收背包超额配额物品
                </div>
                <div className="text-[9.5px] text-fg-muted">
                  背包超出配额且匹配本仓物品时，配送机自动抽回入仓
                </div>
              </div>
              <AppSwitch
                checked={data.storageRecycleOverflow === true}
                disabled={isVisitor}
                onCheckedChange={(checked) =>
                  tryUpdateNodeConfig(nodeId, { storageRecycleOverflow: checked })
                }
                label={data.storageRecycleOverflow ? 'REC' : 'OFF'}
              />
            </div>

            <div className="space-y-1.5 border-t border-subtle pt-1.5">
              <div className="flex items-center justify-between text-[10.5px]">
                <span className="font-semibold text-fg-primary">
                  同星球箱间配送角色
                </span>
                <StateTag
                  tone={
                    data.boxLogisticsMode === 'supply'
                      ? 'teal'
                      : data.boxLogisticsMode === 'demand'
                        ? 'blue'
                        : 'muted'
                  }
                >
                  {data.boxLogisticsMode === 'supply'
                    ? 'SUPPLY'
                    : data.boxLogisticsMode === 'demand'
                      ? 'DEMAND'
                      : 'OFF'}
                </StateTag>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {BOX_LOGISTICS_MODE_OPTIONS.map((opt) => (
                  <AppButton
                    key={opt.mode}
                    size="xs"
                    active={(data.boxLogisticsMode ?? 'none') === opt.mode}
                    disabled={isVisitor}
                    onClick={() =>
                      tryUpdateNodeConfig(nodeId, { boxLogisticsMode: opt.mode })
                    }
                    className="px-1 text-[10px]"
                  >
                    {opt.label}
                  </AppButton>
                ))}
              </div>
              {(data.boxLogisticsMode ?? 'none') !== 'none' ? (
                <div className="space-y-1">
                  <AppSelect
                    value={data.boxLogisticsItem ?? '__none__'}
                    options={storageFilterOptions}
                    disabled={isVisitor}
                    onValueChange={(val) =>
                      tryUpdateNodeConfig(nodeId, {
                        boxLogisticsItem: val === '__none__' ? null : (val as ItemId),
                      })
                    }
                    ariaLabel="箱间配送指定物品"
                    className="h-7 text-[11px]"
                  />
                  <div className="text-[9.5px] leading-snug text-fg-muted tabular-nums">
                    {currentBots > 0
                      ? `同星球供需储物仓自动点对点飞运（当前运力 ${currentBots * 30}/m）`
                      : '提示：需在供方或需方储物仓装填配送运输机方可起飞搬运（30/m·架）'}
                  </div>
                </div>
              ) : null}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-fg-muted">
              三出口独立物品过滤 (out-0 ~ out-2)
            </div>
            {(['out-0', 'out-1', 'out-2'] as const).map((handleId, idx) => {
              const selectedItem = getStoragePortOutFilter(data, handleId);
              return (
                <div key={handleId} className="space-y-1">
                  <div className="flex items-center justify-between text-[10.5px]">
                    <span className="text-fg-secondary">
                      出仓口 #{idx + 1} [{handleId}]
                    </span>
                    {selectedItem ? (
                      <StateTag tone="teal">
                        锁: {ITEMS_BY_ID[selectedItem]?.name ?? selectedItem}
                      </StateTag>
                    ) : (
                      <span className="text-[10px] text-fg-muted">自动匹配</span>
                    )}
                  </div>
                  <AppSelect
                    value={selectedItem ?? '__none__'}
                    options={storageFilterOptions}
                    disabled={isVisitor}
                    onValueChange={(val) =>
                      handlePortOutFilterChange(handleId, val)
                    }
                    ariaLabel={`储物仓 ${handleId} 出仓过滤`}
                    className="h-7 text-[11.5px]"
                  />
                </div>
              );
            })}
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11.5px] tabular-nums">
              <span className="text-fg-muted">自动入库上限（锁格）</span>
              <span className="font-semibold text-sky">
                {storageAutoLimitSlots} / {storageSlotLimit} 格
                {storageCapMetrics ? (
                  <span className="ml-1 text-[10px] text-fg-muted">
                    (
                    {storageAutoLimitSlots < storageSlotLimit
                      ? `限 ${storageCapPrefix}${storageCapMetrics.autoLimitItemCapacity.toLocaleString()}`
                      : `共 ${storageCapPrefix}${storageCapMetrics.maxItemCapacity.toLocaleString()}`}
                    )
                  </span>
                ) : null}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1">
              {STORAGE_LIMIT_PRESETS.map((preset) => (
                <AppButton
                  key={preset.ratio}
                  size="xs"
                  active={(data.storageLimitRatio ?? 1) === preset.ratio}
                  disabled={isVisitor}
                  onClick={() =>
                    tryUpdateNodeConfig(nodeId, { storageLimitRatio: preset.ratio })
                  }
                >
                  {preset.label}
                </AppButton>
              ))}
            </div>
          </div>

          {contentsOpen ? (
            <StorageContentsDialog
              open={contentsOpen}
              onOpenChange={setContentsOpen}
              nodeId={nodeId}
              nodeLabel={data.label}
              onOpenTransfer={(tab) => {
                setTransferInitialTab(tab ?? 'withdraw');
                setTransferOpen(true);
              }}
            />
          ) : null}

          {transferOpen ? (
            <StorageTransferDialog
              open={transferOpen}
              onOpenChange={setTransferOpen}
              nodeId={nodeId}
              nodeLabel={data.label}
              initialTab={transferInitialTab}
            />
          ) : null}
        </div>
      ) : null}

      {/* Storage Mk.II Controls: Transfer + Dual Output Filters + Sync Materials + Slot Lock */}
      {data.buildingId === 'storage_mk2' ? (
        <div className="space-y-2 border-t border-subtle pt-2">
          <div className="grid grid-cols-2 gap-1.5">
            <AppButton
              size="sm"
              onClick={() => setContentsOpen(true)}
              className="w-full"
            >
              <LayoutGrid className="h-3.5 w-3.5 text-sky" />
              <span>查看仓内内容</span>
            </AppButton>
            <AppButton
              size="sm"
              variant="primary"
              disabled={isVisitor}
              onClick={() => {
                setTransferInitialTab('withdraw');
                setTransferOpen(true);
              }}
              className="w-full"
            >
              <ArrowUpFromLine className="h-3.5 w-3.5" />
              <span>存取背包</span>
            </AppButton>
          </div>

          <div className="space-y-1.5 rounded-[3px] border border-subtle bg-panel px-2 py-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-fg-primary">
                  仓储配送至背包
                </div>
                <div className="text-[9.5px] text-fg-muted">
                  需装填配送运输机 · 按背包配额自动补给
                </div>
              </div>
              <AppSwitch
                checked={data.storageSyncMaterials === true}
                disabled={isVisitor}
                onCheckedChange={(checked) =>
                  tryUpdateNodeConfig(nodeId, { storageSyncMaterials: checked })
                }
                label={data.storageSyncMaterials ? 'SYNC' : 'OFF'}
              />
            </div>

            <div className="flex items-center justify-between gap-1.5 border-t border-subtle pt-1.5 text-[11px] tabular-nums">
              <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-fg-primary">
                <GameIcon
                  kind="item"
                  id="logistics_bot"
                  size={16}
                  alt="配送运输机"
                  fallbackCode="BOT"
                  fallbackTone="teal"
                />
                <span className="truncate">配送机</span>
                <span
                  className={cn(
                    'font-bold',
                    currentBots > 0 ? 'text-teal' : 'text-fg-muted',
                  )}
                >
                  {currentBots}/10
                </span>
              </span>
              <span className="shrink-0 text-[10px] text-fg-muted">
                包内 {backpackBots}
              </span>
            </div>

            <div className="grid grid-cols-4 gap-1">
              <AppButton
                size="xs"
                disabled={isVisitor || currentBots <= 0}
                onClick={() => trySetStorageBotCount(nodeId, 0)}
              >
                全撤
              </AppButton>
              <AppButton
                size="xs"
                disabled={isVisitor || currentBots <= 0}
                onClick={() => trySetStorageBotCount(nodeId, currentBots - 1)}
              >
                -1
              </AppButton>
              <AppButton
                size="xs"
                disabled={isVisitor || currentBots >= 10 || backpackBots <= 0}
                onClick={() => trySetStorageBotCount(nodeId, currentBots + 1)}
              >
                +1
              </AppButton>
              <AppButton
                size="xs"
                variant="primary"
                disabled={isVisitor || currentBots >= 10 || backpackBots <= 0}
                onClick={() => trySetStorageBotCount(nodeId, 10)}
              >
                满载
              </AppButton>
            </div>

            {data.storageSyncMaterials ? (
              currentBots > 0 ? (
                <div className="text-[10px] text-teal tabular-nums">
                  配送运力上限 {currentBots * 30}/m · 功耗 30~90 kW
                </div>
              ) : (
                <div className="text-[10px] font-semibold text-amber">
                  未装填配送运输机，自动补给暂停（T06 解锁制作）
                </div>
              )
            ) : null}

            <div className="flex items-center justify-between gap-2 border-t border-subtle pt-1.5">
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-fg-primary">
                  自动回收背包超额配额物品
                </div>
                <div className="text-[9.5px] text-fg-muted">
                  背包超出配额且匹配本仓物品时，配送机自动抽回入仓
                </div>
              </div>
              <AppSwitch
                checked={data.storageRecycleOverflow === true}
                disabled={isVisitor}
                onCheckedChange={(checked) =>
                  tryUpdateNodeConfig(nodeId, { storageRecycleOverflow: checked })
                }
                label={data.storageRecycleOverflow ? 'REC' : 'OFF'}
              />
            </div>

            <div className="space-y-1.5 border-t border-subtle pt-1.5">
              <div className="flex items-center justify-between text-[10.5px]">
                <span className="font-semibold text-fg-primary">
                  同星球箱间配送角色
                </span>
                <StateTag
                  tone={
                    data.boxLogisticsMode === 'supply'
                      ? 'teal'
                      : data.boxLogisticsMode === 'demand'
                        ? 'blue'
                        : 'muted'
                  }
                >
                  {data.boxLogisticsMode === 'supply'
                    ? 'SUPPLY'
                    : data.boxLogisticsMode === 'demand'
                      ? 'DEMAND'
                      : 'OFF'}
                </StateTag>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {BOX_LOGISTICS_MODE_OPTIONS.map((opt) => (
                  <AppButton
                    key={opt.mode}
                    size="xs"
                    active={(data.boxLogisticsMode ?? 'none') === opt.mode}
                    disabled={isVisitor}
                    onClick={() =>
                      tryUpdateNodeConfig(nodeId, { boxLogisticsMode: opt.mode })
                    }
                    className="px-1 text-[10px]"
                  >
                    {opt.label}
                  </AppButton>
                ))}
              </div>
              {(data.boxLogisticsMode ?? 'none') !== 'none' ? (
                <div className="space-y-1">
                  <AppSelect
                    value={data.boxLogisticsItem ?? '__none__'}
                    options={storageFilterOptions}
                    disabled={isVisitor}
                    onValueChange={(val) =>
                      tryUpdateNodeConfig(nodeId, {
                        boxLogisticsItem: val === '__none__' ? null : (val as ItemId),
                      })
                    }
                    ariaLabel="箱间配送指定物品"
                    className="h-7 text-[11px]"
                  />
                  <div className="text-[9.5px] leading-snug text-fg-muted tabular-nums">
                    {currentBots > 0
                      ? `同星球供需储物仓自动点对点飞运（当前运力 ${currentBots * 30}/m）`
                      : '提示：需在供方或需方储物仓装填配送运输机方可起飞搬运（30/m·架）'}
                  </div>
                </div>
              ) : null}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-fg-muted">
              六出口独立物品过滤 (out-0 ~ out-5)
            </div>
            {(
              ['out-0', 'out-1', 'out-2', 'out-3', 'out-4', 'out-5'] as const
            ).map((handleId, idx) => {
              const selectedItem = data.portOutFilters?.[handleId] ?? null;
              return (
                <div key={handleId} className="space-y-1">
                  <div className="flex items-center justify-between text-[10.5px]">
                    <span className="text-fg-secondary">
                      出仓口 #{idx + 1} [{handleId}]
                    </span>
                    {selectedItem ? (
                      <StateTag tone="teal">
                        锁: {ITEMS_BY_ID[selectedItem]?.name ?? selectedItem}
                      </StateTag>
                    ) : (
                      <span className="text-[10px] text-fg-muted">自动匹配</span>
                    )}
                  </div>
                  <AppSelect
                    value={selectedItem ?? '__none__'}
                    options={storageFilterOptions}
                    disabled={isVisitor}
                    onValueChange={(val) =>
                      handlePortOutFilterChange(handleId, val)
                    }
                    ariaLabel={`大型储物仓 ${handleId} 出仓过滤`}
                    className="h-7 text-[11.5px]"
                  />
                </div>
              );
            })}
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11.5px] tabular-nums">
              <span className="text-fg-muted">自动入库上限（锁格）</span>
              <span className="font-semibold text-sky">
                {storageAutoLimitSlots} / {storageSlotLimit} 格
                {storageCapMetrics ? (
                  <span className="ml-1 text-[10px] text-fg-muted">
                    (
                    {storageAutoLimitSlots < storageSlotLimit
                      ? `限 ${storageCapPrefix}${storageCapMetrics.autoLimitItemCapacity.toLocaleString()}`
                      : `共 ${storageCapPrefix}${storageCapMetrics.maxItemCapacity.toLocaleString()}`}
                    )
                  </span>
                ) : null}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1">
              {STORAGE_LIMIT_PRESETS.map((preset) => (
                <AppButton
                  key={preset.ratio}
                  size="xs"
                  active={(data.storageLimitRatio ?? 1) === preset.ratio}
                  disabled={isVisitor}
                  onClick={() =>
                    tryUpdateNodeConfig(nodeId, { storageLimitRatio: preset.ratio })
                  }
                >
                  {preset.label}
                </AppButton>
              ))}
            </div>
          </div>

          {contentsOpen ? (
            <StorageContentsDialog
              open={contentsOpen}
              onOpenChange={setContentsOpen}
              nodeId={nodeId}
              nodeLabel={data.label}
              onOpenTransfer={(tab) => {
                setTransferInitialTab(tab ?? 'withdraw');
                setTransferOpen(true);
              }}
            />
          ) : null}

          {transferOpen ? (
            <StorageTransferDialog
              open={transferOpen}
              onOpenChange={setTransferOpen}
              nodeId={nodeId}
              nodeLabel={data.label}
              initialTab={transferInitialTab}
            />
          ) : null}
        </div>
      ) : null}

      {/* Fluid Tank Controls: Transfer + Independent Fluid Output Filters + Slot Limit */}
      {data.buildingId === 'fluid_tank' ? (
        <div className="space-y-2 border-t border-subtle pt-2">
          <div className="grid grid-cols-2 gap-1.5">
            <AppButton
              size="sm"
              onClick={() => setContentsOpen(true)}
              className="w-full"
            >
              <LayoutGrid className="h-3.5 w-3.5 text-sky" />
              <span>查看罐内内容</span>
            </AppButton>
            <AppButton
              size="sm"
              variant="primary"
              disabled={isVisitor}
              onClick={() => {
                setTransferInitialTab('withdraw');
                setTransferOpen(true);
              }}
              className="w-full"
            >
              <ArrowUpFromLine className="h-3.5 w-3.5" />
              <span>存取背包</span>
            </AppButton>
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-fg-muted">
              独立出液口过滤（仅流体）
            </div>
            {(['out-0', 'out-1'] as const).map((handleId, idx) => {
              const selectedFluid = data.portOutFilters?.[handleId] ?? null;
              return (
                <div key={handleId} className="space-y-1">
                  <div className="flex items-center justify-between text-[10.5px]">
                    <span className="text-fg-secondary">
                      流体出口 #{idx + 1} [{handleId}]
                    </span>
                    {selectedFluid ? (
                      <StateTag tone="blue">
                        {ITEMS_BY_ID[selectedFluid]?.name ?? selectedFluid}
                      </StateTag>
                    ) : (
                      <span className="text-[10px] text-fg-muted">自动匹配</span>
                    )}
                  </div>
                  <AppSelect
                    value={selectedFluid ?? '__none__'}
                    options={fluidFilterOptions}
                    disabled={isVisitor}
                    onValueChange={(val) =>
                      handlePortOutFilterChange(handleId, val)
                    }
                    ariaLabel={`储液罐 ${handleId} 出液过滤`}
                    className="h-7 text-[11.5px]"
                  />
                </div>
              );
            })}
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] tabular-nums">
              <span className="text-fg-muted">自动入罐上限（锁格）</span>
              <span className="font-semibold text-sky">
                {storageAutoLimitSlots} / {storageSlotLimit} 格
                {storageCapMetrics ? (
                  <span className="ml-1 text-[10px] text-fg-muted">
                    (
                    {storageAutoLimitSlots < storageSlotLimit
                      ? `限 ${storageCapMetrics.autoLimitItemCapacity.toLocaleString()}`
                      : `共 ${storageCapMetrics.maxItemCapacity.toLocaleString()}`}
                    )
                  </span>
                ) : null}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1">
              {STORAGE_LIMIT_PRESETS.map((preset) => (
                <AppButton
                  key={preset.ratio}
                  size="xs"
                  active={(data.storageLimitRatio ?? 1) === preset.ratio}
                  disabled={isVisitor}
                  onClick={() =>
                    tryUpdateNodeConfig(nodeId, { storageLimitRatio: preset.ratio })
                  }
                >
                  {preset.label}
                </AppButton>
              ))}
            </div>
          </div>

          {contentsOpen ? (
            <StorageContentsDialog
              open={contentsOpen}
              onOpenChange={setContentsOpen}
              nodeId={nodeId}
              nodeLabel={data.label}
              onOpenTransfer={(tab) => {
                setTransferInitialTab(tab ?? 'withdraw');
                setTransferOpen(true);
              }}
            />
          ) : null}

          {transferOpen ? (
            <StorageTransferDialog
              open={transferOpen}
              onOpenChange={setTransferOpen}
              nodeId={nodeId}
              nodeLabel={data.label}
              initialTab={transferInitialTab}
            />
          ) : null}
        </div>
      ) : null}

      {/* PLS / ILS Logistics Station Inspector: Hangar + Supply/Demand Slots + Port Filters */}
      {isStation ? (
        <div className="space-y-2.5 border-t border-subtle pt-2">
          {/* 1. Vehicle Hangar */}
          <div className="space-y-1.5 rounded-[3px] border border-subtle bg-panel p-2">
            <div className="flex items-center justify-between text-[11px] font-semibold text-fg-primary">
              <span className="inline-flex items-center gap-1">
                <Plane className="h-3 w-3 text-teal" />
                <span>载具机库</span>
              </span>
              <StateTag tone={isIls ? 'purple' : 'teal'}>
                {isIls ? 'ILS' : 'PLS'}
              </StateTag>
            </div>

            {/* Drones */}
            <div className="space-y-1 rounded-[2px] border border-subtle bg-header p-1.5 tabular-nums">
              <div className="flex items-center justify-between text-[11px]">
                <span className="inline-flex items-center gap-1 text-fg-primary font-semibold">
                  <GameIcon
                    kind="item"
                    id="logistics_drone"
                    size={14}
                    fallbackCode="DRN"
                    fallbackTone="teal"
                  />
                  <span>运输机</span>
                  <span className="text-teal">
                    {currentDrones}/{MAX_STATION_DRONES}
                  </span>
                </span>
                <span className="text-[10px] text-fg-muted">
                  活跃 {runtime?.activeDrones ?? 0} · 背包 {backpackDrones}
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1">
                <AppButton
                  size="xs"
                  disabled={
                    isVisitor ||
                    currentDrones >= MAX_STATION_DRONES ||
                    backpackDrones <= 0
                  }
                  onClick={() => handleAdjustVehicles('drone', 1)}
                >
                  +1
                </AppButton>
                <AppButton
                  size="xs"
                  disabled={
                    isVisitor ||
                    currentDrones >= MAX_STATION_DRONES ||
                    backpackDrones <= 0
                  }
                  onClick={() => handleAdjustVehicles('drone', 10)}
                >
                  +10
                </AppButton>
                <AppButton
                  size="xs"
                  variant="primary"
                  disabled={
                    isVisitor ||
                    currentDrones >= MAX_STATION_DRONES ||
                    backpackDrones <= 0
                  }
                  onClick={() =>
                    handleAdjustVehicles(
                      'drone',
                      MAX_STATION_DRONES - currentDrones,
                    )
                  }
                >
                  装满
                </AppButton>
                <AppButton
                  size="xs"
                  disabled={isVisitor || currentDrones <= 0}
                  onClick={() => handleAdjustVehicles('drone', -1)}
                >
                  -1
                </AppButton>
              </div>
            </div>

            {/* Vessels (ILS only) */}
            {isIls ? (
              <div className="space-y-1 rounded-[2px] border border-subtle bg-header p-1.5 tabular-nums">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="inline-flex items-center gap-1 text-fg-primary font-semibold">
                    <GameIcon
                      kind="item"
                      id="logistics_vessel"
                      size={14}
                      fallbackCode="VSL"
                      fallbackTone="purple"
                    />
                    <span>星际船</span>
                    <span className="text-quantum">
                      {currentVessels}/{MAX_STATION_VESSELS}
                    </span>
                  </span>
                  <span className="text-[10px] text-fg-muted">
                    活跃 {runtime?.activeVessels ?? 0} · 背包 {backpackVessels}
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1">
                  <AppButton
                    size="xs"
                    disabled={
                      isVisitor ||
                      currentVessels >= MAX_STATION_VESSELS ||
                      backpackVessels <= 0
                    }
                    onClick={() => handleAdjustVehicles('vessel', 1)}
                  >
                    +1
                  </AppButton>
                  <AppButton
                    size="xs"
                    disabled={
                      isVisitor ||
                      currentVessels >= MAX_STATION_VESSELS ||
                      backpackVessels <= 0
                    }
                    onClick={() => handleAdjustVehicles('vessel', 5)}
                  >
                    +5
                  </AppButton>
                  <AppButton
                    size="xs"
                    variant="primary"
                    disabled={
                      isVisitor ||
                      currentVessels >= MAX_STATION_VESSELS ||
                      backpackVessels <= 0
                    }
                    onClick={() =>
                      handleAdjustVehicles(
                        'vessel',
                        MAX_STATION_VESSELS - currentVessels,
                      )
                    }
                  >
                    装满
                  </AppButton>
                  <AppButton
                    size="xs"
                    disabled={isVisitor || currentVessels <= 0}
                    onClick={() => handleAdjustVehicles('vessel', -1)}
                  >
                    -1
                  </AppButton>
                </div>
              </div>
            ) : null}

            {/* Space Warpers Hangar (ILS only) */}
            {isIls ? (
              <div
                className={cn(
                  'space-y-1.5 rounded-[2px] border bg-header p-1.5 tabular-nums',
                  runtime?.warpStarved ? 'border-danger/70' : 'border-subtle',
                )}
              >
                <div className="flex items-center justify-between gap-1 text-[11px]">
                  <span className="inline-flex items-center gap-1 font-semibold text-fg-primary">
                    <GameIcon
                      kind="item"
                      id="space_warper"
                      size={14}
                      fallbackCode="WRP"
                      fallbackTone="purple"
                    />
                    <span>空间翘曲器</span>
                    <span className="text-quantum">
                      {currentWarpers}/{MAX_STATION_WARPERS}
                    </span>
                  </span>
                  {runtime?.warpStarved ? (
                    <StateTag tone="red">缺翘曲器</StateTag>
                  ) : (
                    <span className="text-[10px] text-fg-muted">
                      背包 {backpackWarpers}
                    </span>
                  )}
                </div>

                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[10px] text-fg-muted">机库装载</span>
                  <NumberStepper
                    value={currentWarpers}
                    min={0}
                    max={MAX_STATION_WARPERS}
                    step={2}
                    prefix=""
                    suffix="枚"
                    disabled={isVisitor}
                    onChange={(next) => adjustLogisticsWarpers(nodeId, next)}
                  />
                </div>

                <div className="grid grid-cols-3 gap-1">
                  <AppButton
                    size="xs"
                    disabled={
                      isVisitor ||
                      currentWarpers >= MAX_STATION_WARPERS ||
                      backpackWarpers <= 0
                    }
                    onClick={() =>
                      adjustLogisticsWarpers(nodeId, currentWarpers + 10)
                    }
                  >
                    +10
                  </AppButton>
                  <AppButton
                    size="xs"
                    variant="primary"
                    disabled={
                      isVisitor ||
                      currentWarpers >= MAX_STATION_WARPERS ||
                      backpackWarpers <= 0
                    }
                    onClick={() =>
                      adjustLogisticsWarpers(nodeId, currentWarpers + 50)
                    }
                  >
                    +50
                  </AppButton>
                  <AppButton
                    size="xs"
                    disabled={isVisitor || currentWarpers <= 0}
                    onClick={() => adjustLogisticsWarpers(nodeId, 0)}
                  >
                    全部取回
                  </AppButton>
                </div>

                <p className="text-[9.5px] leading-snug text-fg-muted">
                  同星系免消耗；跨外星系（[05]/[06]）每船派发消耗 2 枚翘曲器（物流槽或传送带送入可自动补至 50 枚）。
                </p>
              </div>
            ) : null}

            {/* Dispatch Rules: Min Load Percent + ILS Orbital Collection */}
            <div className="space-y-1.5 rounded-[2px] border border-subtle bg-header p-1.5 tabular-nums">
              <div className="flex items-center justify-between text-[10.5px]">
                <span className="font-semibold text-fg-primary">
                  起飞最低装载量
                </span>
                <span className="font-bold text-teal">
                  {data.minLoadPercent ?? 10}%
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1">
                {LOGISTICS_MIN_LOAD_PRESETS.map((pct) => (
                  <AppButton
                    key={pct}
                    size="xs"
                    active={(data.minLoadPercent ?? 10) === pct}
                    disabled={isVisitor}
                    onClick={() =>
                      tryUpdateNodeConfig(nodeId, { minLoadPercent: pct })
                    }
                    className="px-1 text-[10px]"
                  >
                    {pct}%
                  </AppButton>
                ))}
              </div>
              <p className="text-[9.5px] leading-snug text-fg-muted">
                供方存量或需方缺口低于单趟运载量 × {data.minLoadPercent ?? 10}% 时暂缓派发载具。
              </p>

              {isIls ? (
                <div className="flex items-center justify-between gap-2 border-t border-subtle pt-1.5">
                  <div className="min-w-0">
                    <div className="text-[10.5px] font-semibold text-fg-primary">
                      前往气态/冰巨星轨道采集器取货
                    </div>
                    <div className="text-[9.5px] text-fg-muted">
                      关闭后仅与其他星际物流塔互通，不向 [ORB] 派船
                    </div>
                  </div>
                  <AppSwitch
                    checked={data.collectFromOrbital !== false}
                    disabled={isVisitor}
                    onCheckedChange={(checked) =>
                      tryUpdateNodeConfig(nodeId, { collectFromOrbital: checked })
                    }
                    label={data.collectFromOrbital !== false ? 'ON' : 'OFF'}
                  />
                </div>
              ) : null}
            </div>
          </div>

          {/* 2. Supply / Demand Slots */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-semibold text-fg-muted">
              <span>物料供需槽 ({stationSlotCount} 槽)</span>
              <span className="text-[10px] tabular-nums">
                上限 {stationMaxQuota}/槽
              </span>
            </div>

            <div className="space-y-1.5">
              {normalizedStationSlots.map((slot, idx) => {
                const usedByOther = new Set<ItemId>(
                  normalizedStationSlots
                    .filter((s, sIdx) => sIdx !== idx && s.itemId !== null)
                    .map((s) => s.itemId as ItemId),
                );
                const slotItemOptions: AppSelectOption[] = [
                  { value: '__empty__', label: `槽位 #${idx + 1} · 未配置 (空)` },
                  ...ITEMS_LIST.map((item) => {
                    const qty = Math.floor(
                      runtime?.logisticsStorage?.[item.id] ?? 0,
                    );
                    return {
                      value: item.id,
                      label: qty > 0 ? `${item.name} [存 ${qty}]` : item.name,
                      code: item.shortCode,
                      disabled: usedByOther.has(item.id),
                    };
                  }),
                ];
                const storedAmt = slot.itemId
                  ? Math.floor(runtime?.logisticsStorage?.[slot.itemId] ?? 0)
                  : 0;
                const fillRatio =
                  slot.maxQuota > 0 ? Math.min(1, storedAmt / slot.maxQuota) : 0;

                return (
                  <div
                    key={idx}
                    className="space-y-1.5 rounded-[3px] border border-subtle bg-panel p-1.5"
                  >
                    <div className="flex items-center justify-between gap-1.5 text-[10.5px] tabular-nums">
                      <span className="font-semibold text-fg-muted">
                        SLOT 0{idx + 1}
                      </span>
                      {slot.itemId ? (
                        <span className="font-semibold text-teal">
                          存量 {storedAmt} / {slot.maxQuota}
                        </span>
                      ) : (
                        <span className="text-fg-muted">空槽</span>
                      )}
                    </div>

                    <AppSelect
                      value={slot.itemId ?? '__empty__'}
                      options={slotItemOptions}
                      disabled={isVisitor}
                      onValueChange={(val) =>
                        handleUpdateStationSlot(idx, {
                          itemId: val === '__empty__' ? null : (val as ItemId),
                        })
                      }
                      ariaLabel={`物流槽位 ${idx + 1} 物料`}
                      className="h-7 text-[11.5px]"
                    />

                    {slot.itemId ? (
                      <>
                        <SegmentedBar
                          value={fillRatio}
                          tone={
                            slot.localMode === 'supply'
                              ? 'teal'
                              : slot.localMode === 'demand'
                                ? 'blue'
                                : 'muted'
                          }
                        />

                        {/* Local Mode */}
                        <div className="grid grid-cols-3 gap-1">
                          {LOGISTICS_MODE_OPTIONS.map((opt) => (
                            <AppButton
                              key={opt.mode}
                              size="xs"
                              active={slot.localMode === opt.mode}
                              disabled={isVisitor}
                              onClick={() =>
                                handleUpdateStationSlot(idx, {
                                  localMode: opt.mode,
                                })
                              }
                              className="px-1 text-[10px]"
                            >
                              {opt.localLabel}
                            </AppButton>
                          ))}
                        </div>

                        {/* Remote Mode (ILS only) */}
                        {isIls ? (
                          <div className="grid grid-cols-3 gap-1">
                            {LOGISTICS_MODE_OPTIONS.map((opt) => (
                              <AppButton
                                key={opt.mode}
                                size="xs"
                                active={(slot.remoteMode ?? 'storage') === opt.mode}
                                disabled={isVisitor}
                                onClick={() =>
                                  handleUpdateStationSlot(idx, {
                                    remoteMode: opt.mode,
                                  })
                                }
                                className="px-1 text-[10px]"
                              >
                                {opt.remoteLabel}
                              </AppButton>
                            ))}
                          </div>
                        ) : null}

                        {/* Max Quota Presets */}
                        <div className="flex items-center gap-1">
                          <span className="shrink-0 text-[10px] text-fg-muted">
                            上限
                          </span>
                          <div
                            className={
                              isIls
                                ? 'grid flex-1 grid-cols-4 gap-1'
                                : 'grid flex-1 grid-cols-3 gap-1'
                            }
                          >
                            {stationQuotaPresets.map((quota) => (
                              <AppButton
                                key={quota}
                                size="xs"
                                active={slot.maxQuota === quota}
                                disabled={isVisitor}
                                onClick={() =>
                                  handleUpdateStationSlot(idx, {
                                    maxQuota: quota,
                                  })
                                }
                                className="px-1 text-[10px] tabular-nums"
                              >
                                {quota >= 1000 ? `${quota / 1000}k` : quota}
                              </AppButton>
                            ))}
                          </div>
                        </div>
                      </>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>

          {/* 3. Independent Output Port Filters */}
          <div className="space-y-1.5 border-t border-subtle pt-2">
            <div className="text-[11px] font-semibold text-fg-muted">
              出口独立物品过滤 ({stationOutputCount} 口)
            </div>
            <div className="space-y-1">
              {Array.from({ length: stationOutputCount }, (_, idx) => {
                const handleId = `out-${idx}`;
                const selectedItem = data.portOutFilters?.[handleId] ?? null;
                return (
                  <div
                    key={handleId}
                    className="flex items-center gap-1.5"
                  >
                    <span className="w-[46px] shrink-0 text-[10.5px] font-semibold text-fg-secondary tabular-nums">
                      {handleId}
                    </span>
                    <AppSelect
                      value={selectedItem ?? '__none__'}
                      options={stationPortFilterOptions}
                      disabled={isVisitor}
                      onValueChange={(val) =>
                        handlePortOutFilterChange(handleId, val)
                      }
                      ariaLabel={`物流站 ${handleId} 出口过滤`}
                      className="h-7 flex-1 text-[11px]"
                    />
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}

      {/* Energy Exchanger Mode Controls */}
      {data.buildingId === 'energy_exchanger' ? (() => {
        const excSpray = runtime?.sprayLevel ?? 0;
        const excSpec =
          excSpray === 1 || excSpray === 2 || excSpray === 3
            ? PROLIFERATOR_SPECS[excSpray]
            : null;
        const speedMult = excSpec ? 1 + excSpec.speedBonus : 1;
        const maxMw = 45 * speedMult * data.stackCount;
        const loadPct = ((runtime?.loadRatio ?? 0) * 100).toFixed(1);
        return (
          <div className="space-y-1.5 border-t border-subtle pt-2 tabular-nums">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-fg-muted">能量枢纽工作模式</span>
              <StateTag
                tone={
                  data.exchangerMode === 'charge'
                    ? 'blue'
                    : data.exchangerMode === 'discharge'
                      ? 'orange'
                      : 'muted'
                }
              >
                {data.exchangerMode === 'charge'
                  ? 'CHARGE'
                  : data.exchangerMode === 'discharge'
                    ? 'DISCHARGE'
                    : 'STANDBY'}
              </StateTag>
            </div>
            <div className="grid grid-cols-3 gap-1">
              {EXCHANGER_MODE_OPTIONS.map((opt) => (
                <AppButton
                  key={opt.mode}
                  size="xs"
                  active={(data.exchangerMode ?? 'standby') === opt.mode}
                  disabled={isVisitor}
                  onClick={() =>
                    tryUpdateNodeConfig(nodeId, { exchangerMode: opt.mode })
                  }
                  className="h-auto flex-col gap-0 py-1 text-[10.5px] tabular-nums"
                >
                  <span className="font-bold">{opt.label}</span>
                  <span className="text-[9.5px] text-fg-muted">{opt.powerLabel}</span>
                </AppButton>
              ))}
            </div>
            <div className="space-y-1 rounded-[3px] border border-subtle bg-panel p-2">
              <KvRow
                label="实时功率 / 节流负载"
                value={`${formatPower(runtime?.powerKw ?? 0)} (${loadPct}%)`}
                tone={
                  data.exchangerMode === 'discharge'
                    ? 'orange'
                    : data.exchangerMode === 'charge'
                      ? 'blue'
                      : 'muted'
                }
              />
              <KvRow
                label="蓄电器喷涂功率上限"
                value={
                  excSpec
                    ? `Mk.${PROLIFERATOR_ROMAN[excSpec.tier]} · ${maxMw.toFixed(1)} MW (${speedMult.toFixed(2)}×)`
                    : `${maxMw.toFixed(1)} MW (未喷涂 1.00×)`
                }
                tone={excSpec ? 'teal' : 'muted'}
              />
              <SegmentedBar
                value={runtime?.loadRatio ?? 0}
                tone={
                  data.exchangerMode === 'discharge'
                    ? 'orange'
                    : data.exchangerMode === 'charge'
                      ? 'blue'
                      : 'muted'
                }
              />
              <p className="text-[10px] leading-snug text-fg-secondary">
                {data.exchangerMode === 'charge'
                  ? '充电模式：输入空蓄电器 → 输出满蓄电器（完整保留喷涂点数，Mk.III 达 -90 MW/台）。'
                  : data.exchangerMode === 'discharge'
                    ? '第 2 顺位优先放电省燃料：清洁电充足时待机 0 消耗满蓄电器，输出完整保留喷涂点数。'
                    : '待机模式：停止电池充放与电网功率交换 (0 MW)。'}
              </p>
            </div>
          </div>
        );
      })() : null}

      {/* Geothermal Power Plant Dedicated Telemetry */}
      {data.buildingId === 'geothermal_power_plant' ? (
        <div className="space-y-1 rounded-[3px] border border-amber/45 bg-panel p-2 tabular-nums">
          <div className="flex items-center justify-between text-[11px] font-semibold text-amber">
            <span className="inline-flex items-center gap-1">
              <Flame className="h-3.5 w-3.5" />
              <span>地热发电站遥测</span>
            </span>
            <StateTag tone="teal">第 1 顺位清洁电</StateTag>
          </div>
          <KvRow
            label="实时并网出力"
            value={formatPower(runtime?.powerKw ?? 0)}
            tone={(runtime?.powerKw ?? 0) > 1 ? 'teal' : 'orange'}
          />
          <KvRow
            label="额定基准出力"
            value={`+${(4.8 * data.stackCount).toFixed(2)} MW × 裂缝热流倍率 (×${data.stackCount})`}
            tone="orange"
          />
          <p className="text-[10px] leading-snug text-fg-muted">
            左口免带直连 [MAG] 岩浆裂缝即可免燃料全额常发电，优先覆盖电网负载并节省燃料电厂耗油。
          </p>
        </div>
      ) : null}

      {/* Thermal Power Plant Dedicated Throttle & Proliferator Telemetry */}
      {data.buildingId === 'thermal_power_plant' ? (() => {
        const fuelSpray = runtime?.sprayLevel ?? 0;
        const fuelSpec =
          fuelSpray === 1 || fuelSpray === 2 || fuelSpray === 3
            ? PROLIFERATOR_SPECS[fuelSpray]
            : null;
        const extraMult = fuelSpec ? 1 + fuelSpec.extraBonus : 1;
        const maxMw = 2.16 * extraMult * data.stackCount;
        const loadPct = ((runtime?.loadRatio ?? 0) * 100).toFixed(1);
        return (
          <div className="space-y-1.5 rounded-[3px] border border-amber/45 bg-panel p-2 tabular-nums">
            <div className="flex items-center justify-between text-[11px] font-semibold text-amber">
              <span className="inline-flex items-center gap-1">
                <Flame className="h-3.5 w-3.5" />
                <span>火力发电厂节流遥测</span>
              </span>
              <StateTag tone={fuelSpec ? 'teal' : 'orange'}>
                {fuelSpec ? `Mk.${PROLIFERATOR_ROMAN[fuelSpec.tier]}` : '1.00×'}
              </StateTag>
            </div>
            <KvRow
              label="实时并网出力"
              value={formatPower(runtime?.powerKw ?? 0)}
              tone={(runtime?.powerKw ?? 0) > 1 ? 'teal' : 'muted'}
            />
            <KvRow
              label="按需节流负载率"
              value={`${loadPct}% (上限 +${maxMw.toFixed(2)} MW)`}
              tone={(runtime?.loadRatio ?? 0) > 0.9 ? 'orange' : 'blue'}
            />
            <SegmentedBar
              value={runtime?.loadRatio ?? 0}
              tone={(runtime?.loadRatio ?? 0) > 0.9 ? 'orange' : 'teal'}
            />
            <KvRow
              label="燃料喷涂增产加成"
              value={
                fuelSpec
                  ? `Mk.${PROLIFERATOR_ROMAN[fuelSpec.tier]} · +${(fuelSpec.extraBonus * 100).toFixed(1).replace(/\.0$/, '')}% (不增耗)`
                  : '未喷涂（Mk.III 可升至 +2.70 MW/台）'
              }
              tone={fuelSpec ? 'teal' : 'muted'}
            />
            <p className="text-[10px] leading-snug text-fg-muted">
              第 3 顺位按剩余缺口节流烧燃料（清洁电与能量枢纽优先供电，缺口为 0 时 0 耗燃料）。
            </p>
          </div>
        );
      })() : null}

      {/* Accumulator Node Dedicated Energy Telemetry */}
      {data.buildingId === 'accumulator_node' ? (
        <div className="space-y-1.5 rounded-[3px] border border-subtle bg-panel p-2">
          <div className="flex items-center justify-between text-[11px] font-semibold text-fg-primary">
            <span className="inline-flex items-center gap-1">
              <BatteryCharging className="h-3.5 w-3.5 text-teal" />
              <span>蓄电阵列储能</span>
            </span>
            <span className="text-teal tabular-nums">
              {((runtime?.accumulatorEnergyKj ?? 0) / 1000).toFixed(1)} /{' '}
              {(
                (runtime?.accumulatorCapacityKj ??
                  ACCUMULATOR_UNIT_CAPACITY_KJ * data.stackCount) / 1000
              ).toFixed(1)}{' '}
              MJ
            </span>
          </div>
          <SegmentedBar
            value={
              (runtime?.accumulatorCapacityKj ??
                ACCUMULATOR_UNIT_CAPACITY_KJ * data.stackCount) > 0
                ? (runtime?.accumulatorEnergyKj ?? 0) /
                  (runtime?.accumulatorCapacityKj ??
                    ACCUMULATOR_UNIT_CAPACITY_KJ * data.stackCount)
                : 0
            }
            tone={(runtime?.powerKw ?? 0) > 1 ? 'orange' : 'teal'}
          />
          <KvRow
            label="当前充放状态"
            value={
              (runtime?.powerKw ?? 0) < -1
                ? `充电中 ${formatPower(runtime?.powerKw ?? 0)}`
                : (runtime?.powerKw ?? 0) > 1
                  ? `放电补网 ${formatPower(runtime?.powerKw ?? 0)}`
                  : '待机浮充 (0 kW)'
            }
            tone={
              (runtime?.powerKw ?? 0) < -1
                ? 'blue'
                : (runtime?.powerKw ?? 0) > 1
                  ? 'orange'
                  : 'muted'
            }
          />
        </div>
      ) : null}

      {/* Orbital Collector Dedicated Telemetry */}
      {data.buildingId === 'orbital_collector' ? (() => {
        const isIceGiantBoard =
          useGraphStore.getState().activeBoardId === ICE_GIANT_BOARD_ID ||
          (runtime?.logisticsStorage?.fire_ice ?? 0) > 0;
        const primaryItem: ItemId = isIceGiantBoard ? 'fire_ice' : 'hydrogen';
        const secondaryItem: ItemId = isIceGiantBoard ? 'hydrogen' : 'deuterium';
        return (
          <div className="space-y-1.5 rounded-[3px] border border-quantum/40 bg-panel p-2">
            <div className="flex items-center justify-between text-[11px] font-semibold text-quantum">
              <span>
                {isIceGiantBoard
                  ? '冰巨赤道轨道采集 · 星际直供'
                  : '气巨赤道轨道采集 · 星际直供'}
              </span>
              <StateTag tone="purple">0 kW</StateTag>
            </div>
            <KvRow
              label="额定采集速率"
              value={
                isIceGiantBoard
                  ? '可燃冰 120/m · 氢 60/m'
                  : '氢 120/m · 重氢 20/m'
              }
              tone="teal"
            />
            <div className="space-y-1 border-t border-subtle pt-1">
              <KvRow
                label={`星际${ITEMS_BY_ID[primaryItem].name}供应池`}
                value={`${Math.floor(runtime?.logisticsStorage?.[primaryItem] ?? 0)} / ${ORBITAL_POOL_CAP}`}
                tone={isIceGiantBoard ? 'teal' : 'blue'}
              />
              <SegmentedBar
                value={
                  (runtime?.logisticsStorage?.[primaryItem] ?? 0) / ORBITAL_POOL_CAP
                }
                tone={isIceGiantBoard ? 'teal' : 'blue'}
              />
              <KvRow
                label={`星际${ITEMS_BY_ID[secondaryItem].name}供应池`}
                value={`${Math.floor(runtime?.logisticsStorage?.[secondaryItem] ?? 0)} / ${ORBITAL_POOL_CAP}`}
                tone={isIceGiantBoard ? 'blue' : 'purple'}
              />
              <SegmentedBar
                value={
                  (runtime?.logisticsStorage?.[secondaryItem] ?? 0) / ORBITAL_POOL_CAP
                }
                tone={isIceGiantBoard ? 'blue' : 'purple'}
              />
            </div>
          </div>
        );
      })() : null}

      {/* Fractionator Dedicated Telemetry */}
      {data.buildingId === 'fractionator' ? (
        <div className="space-y-1 rounded-[3px] border border-subtle bg-panel p-2">
          <div className="text-[11px] font-semibold text-quantum">
            同位素分馏遥测
          </div>
          <KvRow
            label="单次过氢转化率"
            value={`${data.stackCount}% (×${data.stackCount} 并联)`}
            tone="purple"
          />
          <KvRow
            label="重氢实时产出"
            value={`${(runtime?.throughputPerMin ?? 0).toFixed(1)} /m`}
            tone="teal"
          />
        </div>
      ) : null}

      {/* Mini Fusion Plant Dedicated Telemetry */}
      {data.buildingId === 'mini_fusion_plant' ? (() => {
        const fuelSpray = runtime?.sprayLevel ?? 0;
        const fuelSpec =
          fuelSpray === 1 || fuelSpray === 2 || fuelSpray === 3
            ? PROLIFERATOR_SPECS[fuelSpray]
            : null;
        const extraMult = fuelSpec ? 1 + fuelSpec.extraBonus : 1;
        const maxMw = 15 * extraMult * data.stackCount;
        const loadPct = ((runtime?.loadRatio ?? 0) * 100).toFixed(1);
        return (
          <div className="space-y-1.5 rounded-[3px] border border-subtle bg-panel p-2 tabular-nums">
            <div className="flex items-center justify-between text-[11px] font-semibold text-sky">
              <span>微型聚变反应堆遥测</span>
              <StateTag tone={fuelSpec ? 'teal' : 'blue'}>
                {fuelSpec ? `Mk.${PROLIFERATOR_ROMAN[fuelSpec.tier]}` : '1.00×'}
              </StateTag>
            </div>
            <KvRow
              label="实时并网出力"
              value={formatPower(runtime?.powerKw ?? 0)}
              tone={(runtime?.powerKw ?? 0) > 1 ? 'teal' : 'orange'}
            />
            <KvRow
              label="按需节流负载率"
              value={`${loadPct}% (上限 +${maxMw.toFixed(2)} MW)`}
              tone={(runtime?.loadRatio ?? 0) > 0.9 ? 'orange' : 'blue'}
            />
            <SegmentedBar
              value={runtime?.loadRatio ?? 0}
              tone={(runtime?.loadRatio ?? 0) > 0.9 ? 'orange' : 'teal'}
            />
            <KvRow
              label="满载燃料 / 喷涂加成"
              value={
                fuelSpec
                  ? `${(1 * data.stackCount).toFixed(1)}/m · 增产 +${(fuelSpec.extraBonus * 100).toFixed(1).replace(/\.0$/, '')}% (不增耗)`
                  : `${(1 * data.stackCount).toFixed(1)}/m 氘核棒 (Mk.III 可升至 18.75 MW/台)`
              }
              tone={fuelSpec ? 'teal' : 'blue'}
            />
            <p className="text-[10px] leading-snug text-fg-muted">
              第 3 顺位按电网剩余缺口节流省棒；清洁电与能量枢纽优先供电，空载 0 耗棒。
            </p>
          </div>
        );
      })() : null}

      {/* Ray Receiver Dual-Mode & Graviton Lens Catalyst Controls */}
      {data.buildingId === 'ray_receiver' ? (() => {
        const receiverMode: ReceiverMode = data.receiverMode ?? 'power';
        const lensBuf = runtime?.inputBuffers.find((b) => b.handleId === 'in-0');
        const lensAmount = lensBuf?.amount ?? 0;
        const lensCapacity = lensBuf?.capacity ?? 10;
        const hasLens = lensAmount > 0.0001;
        const lensSpray = lensBuf?.sprayLevel ?? runtime?.sprayLevel ?? 0;
        const lensSpec =
          hasLens && (lensSpray === 1 || lensSpray === 2 || lensSpray === 3)
            ? PROLIFERATOR_SPECS[lensSpray]
            : null;
        const lensMult = hasLens
          ? 2 * (1 + (lensSpec?.speedBonus ?? 0))
          : 1;
        const loadPct = ((runtime?.loadRatio ?? 0) * 100).toFixed(1);
        return (
          <div className="space-y-2 border-t border-subtle pt-2">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-fg-muted">接收站模式</span>
                <StateTag tone={receiverMode === 'photon' ? 'orange' : 'teal'}>
                  {receiverMode === 'photon' ? 'PHOTON' : 'POWER'}
                </StateTag>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <AppButton
                  size="xs"
                  active={receiverMode === 'power'}
                  disabled={isVisitor}
                  onClick={() =>
                    tryUpdateNodeConfig(nodeId, { receiverMode: 'power' })
                  }
                  className="h-auto flex-col gap-0.5 py-1.5 text-[10.5px] tabular-nums"
                >
                  <span className="inline-flex items-center gap-1 font-bold">
                    <Zap className="h-3 w-3 text-teal" />
                    <span>并网发电</span>
                  </span>
                  <span className="text-[9.5px] text-fg-muted">+15~60 MW</span>
                </AppButton>
                <AppButton
                  size="xs"
                  active={receiverMode === 'photon'}
                  disabled={isVisitor || !photonUnlocked}
                  title={
                    photonUnlocked
                      ? '切换为临界光子凝聚模式 (3~12 光子/m)'
                      : '需先研究 [T28] 引力矩阵与狄拉克逆变 解锁'
                  }
                  onClick={() =>
                    tryUpdateNodeConfig(nodeId, { receiverMode: 'photon' })
                  }
                  className="h-auto flex-col gap-0.5 py-1.5 text-[10.5px] tabular-nums"
                >
                  <span className="inline-flex items-center gap-1 font-bold">
                    {photonUnlocked ? (
                      <Sun className="h-3 w-3 text-amber" />
                    ) : (
                      <Lock className="h-3 w-3 text-fg-muted" />
                    )}
                    <span>光子生成</span>
                  </span>
                  <span className="text-[9.5px] text-fg-muted">3~12 光子/m</span>
                </AppButton>
              </div>
              {!photonUnlocked ? (
                <div className="flex items-center gap-1.5 rounded-[2px] border border-amber/40 bg-amber-soft px-2 py-1 text-[10px] font-semibold text-amber">
                  <Lock className="h-3 w-3 shrink-0" />
                  <span>需研究 [T28] 引力矩阵与狄拉克逆变 解锁光子生成模式</span>
                </div>
              ) : null}
            </div>

            {/* Graviton Lens Catalyst Slot */}
            <div
              className={cn(
                'space-y-1.5 rounded-[3px] border bg-panel p-2 tabular-nums',
                hasLens ? 'border-teal/60' : 'border-subtle',
              )}
            >
              <div className="flex items-center justify-between gap-1 text-[10.5px]">
                <span className="inline-flex items-center gap-1 font-semibold text-fg-primary">
                  <GameIcon
                    kind="item"
                    id="graviton_lens"
                    size={14}
                    alt="引力透镜"
                    fallbackCode="LEN"
                    fallbackTone="teal"
                  />
                  <span>[in-0] 引力透镜催化</span>
                </span>
                <StateTag tone={lensSpec ? 'orange' : hasLens ? 'teal' : 'muted'}>
                  {hasLens
                    ? `透镜 ${lensMult.toFixed(1)}×${lensSpec ? ` (Mk.${PROLIFERATOR_ROMAN[lensSpec.tier]})` : ''}`
                    : '常规接收 1.0×'}
                </StateTag>
              </div>
              <KvRow
                label="透镜槽库存"
                value={`${lensAmount.toFixed(1)} / ${lensCapacity}`}
                tone={hasLens ? 'teal' : 'muted'}
              />
              <SegmentedBar
                value={lensCapacity > 0 ? lensAmount / lensCapacity : 0}
                tone={hasLens ? 'teal' : 'muted'}
              />
              <p className="text-[10px] leading-snug text-fg-secondary">
                {hasLens
                  ? `透镜催化 ${lensMult.toFixed(1)}× (+${(15 * lensMult).toFixed(1)} MW / ${(3 * lensMult).toFixed(1)} 光子/m·台，喷涂 Mk.III 最高 4.0×)`
                  : '常规接收 1.0×（可选输入引力透镜触发 2.0× 催化，喷涂透镜最高 4.0×）'}
              </p>
            </div>

            <div className="space-y-1 rounded-[3px] border border-subtle bg-panel p-2 tabular-nums">
              <KvRow
                label="实时接收负载率"
                value={`${loadPct}%`}
                tone="blue"
              />
              {receiverMode === 'photon' ? (
                <>
                  <KvRow
                    label="临界光子产出"
                    value={`${(runtime?.throughputPerMin ?? 0).toFixed(1)} /m`}
                    tone="orange"
                  />
                  <KvRow
                    label="轨道功率需求"
                    value={`${(60 * lensMult * data.stackCount).toFixed(2)} MW (${lensMult.toFixed(1)}× · ×${data.stackCount})`}
                    tone="purple"
                  />
                </>
              ) : (
                <>
                  <KvRow
                    label="实时并网出力"
                    value={formatPower(runtime?.powerKw ?? 0)}
                    tone={(runtime?.powerKw ?? 0) > 1 ? 'teal' : 'orange'}
                  />
                  <KvRow
                    label={`发电上限 (${(rayTransmissionEfficiency * 100).toFixed(1)}%效)`}
                    value={`+${(15 * lensMult * data.stackCount).toFixed(2)} MW (${lensMult.toFixed(1)}× · ×${data.stackCount})`}
                    tone="purple"
                  />
                </>
              )}
            </div>
          </div>
        );
      })() : null}

      {/* Chemical Plant Mk.II & Particle Collider Dedicated Telemetry */}
      {data.buildingId === 'chemical_plant_mk2' ? (
        <div className="space-y-1 rounded-[3px] border border-quantum/40 bg-panel p-2">
          <div className="flex items-center justify-between text-[11px] font-semibold text-quantum">
            <span className="inline-flex items-center gap-1">
              <Sparkles className="h-3 w-3" />
              <span>量子化工极速催化</span>
            </span>
            <StateTag tone="purple">2.00×</StateTag>
          </div>
          <KvRow
            label="阵列等效速度"
            value={`${(buildingDef.speedMultiplier * data.stackCount).toFixed(2)}× (×${data.stackCount})`}
            tone="purple"
          />
          <KvRow
            label="实时功耗"
            value={formatPower(runtime?.powerKw ?? buildingDef.powerKw * data.stackCount)}
            tone="orange"
          />
        </div>
      ) : null}

      {data.buildingId === 'particle_collider' ? (
        <div className="space-y-1 rounded-[3px] border border-quantum/40 bg-panel p-2">
          <div className="flex items-center justify-between text-[11px] font-semibold text-quantum">
            <span className="inline-flex items-center gap-1">
              <Sparkles className="h-3 w-3" />
              <span>高能粒子对撞机遥测</span>
            </span>
            <StateTag tone="orange">-12 MW/台</StateTag>
          </div>
          <KvRow
            label="实时功耗"
            value={formatPower(runtime?.powerKw ?? buildingDef.powerKw * data.stackCount)}
            tone="orange"
          />
          <p className="text-[10px] leading-snug text-fg-secondary">
            执行质能裂解（反物质 + 氢）时任一出口满仓会触发背压 BLOCKED，请保持双产物及时疏导。
          </p>
        </div>
      ) : null}

      {/* Artificial Star Dedicated Telemetry */}
      {data.buildingId === 'artificial_star' ? (() => {
        const rodBuf = runtime?.inputBuffers.find((b) => b.handleId === 'in-0');
        const rodAmount = rodBuf?.amount ?? 0;
        const rodCapacity = rodBuf?.capacity ?? 10;
        const rodSpray = rodBuf?.sprayLevel ?? runtime?.sprayLevel ?? 0;
        const rodSpec =
          rodSpray === 1 || rodSpray === 2 || rodSpray === 3
            ? PROLIFERATOR_SPECS[rodSpray]
            : null;
        const speedMult = rodSpec ? 1 + rodSpec.speedBonus : 1;
        const maxMw = 72 * speedMult * data.stackCount;
        const maxBurnPerMin = 0.5 * speedMult * data.stackCount;
        const loadPct = ((runtime?.loadRatio ?? 0) * 100).toFixed(1);
        return (
          <div className="space-y-1.5 rounded-[3px] border border-amber/50 bg-panel p-2 tabular-nums">
            <div className="flex items-center justify-between text-[11px] font-semibold text-amber">
              <span className="inline-flex items-center gap-1">
                <Flame className="h-3.5 w-3.5 text-danger" />
                <span>人造恒星湮灭反应堆</span>
              </span>
              <StateTag tone={rodSpec ? 'teal' : 'orange'}>
                +{maxMw.toFixed(1)} MW{rodSpec ? ` · Mk.${PROLIFERATOR_ROMAN[rodSpec.tier]}` : ''}
              </StateTag>
            </div>
            <KvRow
              label="实时并网出力"
              value={formatPower(runtime?.powerKw ?? 0)}
              tone={(runtime?.powerKw ?? 0) > 1 ? 'teal' : 'orange'}
            />
            <KvRow
              label="按需节流负载率"
              value={`${loadPct}% (${speedMult.toFixed(2)}× 功率密度)`}
              tone={(runtime?.loadRatio ?? 0) > 0.9 ? 'orange' : 'blue'}
            />
            <SegmentedBar
              value={runtime?.loadRatio ?? 0}
              tone={(runtime?.loadRatio ?? 0) > 0.9 ? 'orange' : 'teal'}
            />
            <KvRow
              label="满载燃料消耗"
              value={`${maxBurnPerMin.toFixed(2)} /m 反物质棒 (×${data.stackCount})`}
              tone="red"
            />
            <div className="space-y-1 border-t border-subtle pt-1">
              <div className="flex items-center justify-between text-[10.5px]">
                <span className="inline-flex items-center gap-1 text-fg-primary">
                  <GameIcon
                    kind="item"
                    id="antimatter_fuel_rod"
                    size={13}
                    alt="反物质燃料棒"
                    fallbackCode="AFR"
                    fallbackTone="red"
                  />
                  <span>[in-0] 反物质燃料棒缓冲</span>
                </span>
                <span className="font-semibold text-fg-secondary">
                  {rodAmount.toFixed(1)}/{rodCapacity}
                </span>
              </div>
              <SegmentedBar
                value={rodCapacity > 0 ? rodAmount / rodCapacity : 0}
                tone={rodAmount > 0.1 ? 'red' : 'orange'}
              />
            </div>
            <p className="text-[10px] leading-snug text-fg-muted">
              第 3 顺位按剩余缺口节流省棒；喷涂燃料棒使最大功率与满载耗棒同乘 (1+speedBonus)，Mk.III 爆发 144 MW/台。
            </p>
          </div>
        );
      })() : null}

      {/* Vertical Launching Silo Dedicated Telemetry */}
      {data.buildingId === 'vertical_launching_silo' ? (
        <div className="space-y-1 rounded-[3px] border border-amber/40 bg-panel p-2">
          <div className="flex items-center justify-between text-[11px] font-semibold text-amber">
            <span className="inline-flex items-center gap-1">
              <Rocket className="h-3 w-3" />
              <span>戴森壳火箭发射井</span>
            </span>
            <StateTag tone="orange">
              {Number((2.5 * data.stackCount).toFixed(1))} 枚/m
            </StateTag>
          </div>
          <KvRow
            label="实时发射速率"
            value={`${(runtime?.throughputPerMin ?? 0).toFixed(1)} 枚/m`}
            tone="orange"
          />
          <KvRow
            label="单箭壳体收益"
            value="+10 结构点 · +96 kW"
            tone="purple"
          />
        </div>
      ) : null}

      {/* Matrix Lab Research Mode: 6-Color Matrix Buffer Slots (matrix_lab & matrix_lab_mk2) */}
      {isMatrixLab && data.labMode === 'research' ? (() => {
        const activeTech = activeTechId ? TECH_BY_ID[activeTechId] : null;
        const requiredSpecs = activeTech
          ? getRequiredTechMatrices(activeTech, infiniteTechLevels)
          : [];
        const activeTechNextLv = activeTech?.isInfinite
          ? getInfiniteTechLevel(infiniteTechLevels, activeTech.id) + 1
          : null;
        const progressEntry = activeTech ? techProgress[activeTech.id] : undefined;
        const missingSet = new Set<ItemId>(
          runtime?.missingResearchMatrices ?? [],
        );

        const requiredInfoByItem = new Map<
          ItemId,
          { cost: number; done: number; remaining: number; weight: number }
        >();
        let maxRemaining = 0;
        for (const spec of requiredSpecs) {
          const done = Math.min(
            spec.cost,
            Math.max(0, progressEntry?.[spec.itemId] ?? 0),
          );
          const remaining = Math.max(0, spec.cost - done);
          if (remaining > maxRemaining) {
            maxRemaining = remaining;
          }
          requiredInfoByItem.set(spec.itemId, {
            cost: spec.cost,
            done,
            remaining,
            weight: 0,
          });
        }
        for (const info of requiredInfoByItem.values()) {
          info.weight = maxRemaining > 1e-4 ? info.remaining / maxRemaining : 0;
        }

        const queueList = researchQueue ?? [];
        const nextTechId = queueList.length > 1 ? queueList[1] : null;
        const nextTechName = nextTechId
          ? (TECH_BY_ID[nextTechId]?.name ?? nextTechId)
          : '';

        return (
          <div className="space-y-2 rounded-[3px] border border-sky/40 bg-panel p-2">
            <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-sky">
              <span>六色矩阵科研缓冲槽</span>
              <span className="shrink-0 text-[10px] text-fg-muted tabular-nums">
                上传 {Number((5 * buildingDef.speedMultiplier * data.stackCount).toFixed(1))}/m
              </span>
            </div>

            <KvRow
              label="当前课题"
              value={
                activeTech
                  ? `[${activeTech.code}] ${activeTech.name}${activeTechNextLv !== null ? ` Lv.${activeTechNextLv}` : ''}`
                  : '未选定课题'
              }
              tone={activeTech ? 'blue' : 'muted'}
            />

            <div className="space-y-1.5 border-t border-subtle pt-1.5">
              {RESEARCH_MATRIX_PORTS.map((port) => {
                const buf =
                  runtime?.inputBuffers.find((b) => b.itemId === port.itemId) ??
                  runtime?.inputBuffers.find((b) => b.handleId === port.handleId);
                const amount = buf?.amount ?? 0;
                const capacity = buf?.capacity ?? 20;
                const item = ITEMS_BY_ID[port.itemId];
                const reqInfo = requiredInfoByItem.get(port.itemId);
                const isRequired = Boolean(reqInfo);
                const isMissing = isRequired && missingSet.has(port.itemId);

                return (
                  <div
                    key={port.itemId}
                    className={cn(
                      'space-y-0.5 tabular-nums',
                      !isRequired && 'opacity-55',
                    )}
                  >
                    <div className="flex items-center justify-between gap-1 text-[10.5px]">
                      <span className="inline-flex min-w-0 items-center gap-1 text-fg-primary">
                        <GameIcon
                          kind="item"
                          id={port.itemId}
                          size={13}
                          fallbackCode={item.shortCode}
                          fallbackTone={item.tone}
                        />
                        <span
                          className={cn(
                            'truncate',
                            isMissing && 'font-semibold text-danger',
                          )}
                        >
                          {port.shortLabel} · {item.name}
                        </span>
                        {isMissing ? (
                          <StateTag tone="red">缺料</StateTag>
                        ) : !isRequired ? (
                          <span className="shrink-0 text-[9.5px] text-fg-muted">
                            当前无需
                          </span>
                        ) : null}
                      </span>
                      <span
                        className={cn(
                          'shrink-0 font-semibold',
                          isMissing ? 'text-danger' : 'text-fg-secondary',
                        )}
                      >
                        {amount}/{capacity}
                      </span>
                    </div>
                    {isRequired && reqInfo ? (
                      <div className="flex items-center justify-between gap-1 text-[9.5px] tabular-nums">
                        <span className="text-fg-muted">
                          课题进度 {Math.floor(reqInfo.done)}/{reqInfo.cost}
                        </span>
                        {reqInfo.remaining > 1e-4 ? (
                          <span className="rounded-[2px] border border-sky/40 bg-sky-soft px-1 font-semibold text-sky">
                            配比 {reqInfo.weight.toFixed(2)}×
                          </span>
                        ) : (
                          <span className="rounded-[2px] border border-teal/40 bg-teal-soft px-1 font-semibold text-teal">
                            已满额
                          </span>
                        )}
                      </div>
                    ) : null}
                    <SegmentedBar
                      value={capacity > 0 ? amount / capacity : 0}
                      tone={isMissing ? 'red' : isRequired ? port.tone : 'muted'}
                    />
                  </div>
                );
              })}
            </div>

            {queueList.length > 1 ? (
              <div className="border-t border-subtle pt-1.5">
                <KvRow
                  label="待研队列"
                  value={`共 ${queueList.length} 项（下一项: ${nextTechName}）`}
                  tone="purple"
                />
              </div>
            ) : null}

            <p className="border-t border-subtle pt-1.5 text-[10px] leading-relaxed text-fg-muted">
              原版同步规则：6 个矩阵输入口均不限颜色，输入何种科研矩阵即自动归入对应色槽；必需各色矩阵按剩余成本配比同步扣减，缺任一色将停机等待。
            </p>
          </div>
        );
      })() : null}

      {/* Underground Tunnel Pair Controls */}
      {data.buildingId === 'underground_tunnel' && data.tunnelPairId ? (
        <div className="space-y-1.5 rounded-[3px] border border-sky/40 bg-sky-soft/40 p-2">
          <div className="flex items-center justify-between text-[11.5px]">
            <span className="font-semibold text-sky">
              {data.tunnelCode ?? 'TUN'} ·{' '}
              {data.tunnelRole === 'exit' ? '地下出地口' : '地下入地口'}
            </span>
            <StateTag tone="blue">
              {data.tunnelRole === 'exit' ? 'OUT' : 'IN'}
            </StateTag>
          </div>
          <p className="text-[11px] leading-snug text-fg-secondary">
            拖动任意一端即可跨越挡路建筑与传送带；点击虚线通道可补差价同步升级至 Mk.II / Mk.III。
          </p>
          <AppButton
            size="xs"
            onClick={() =>
              useGraphStore.getState().setSelectedNodeId(data.tunnelPairId!)
            }
            className="w-full"
          >
            <ArrowRight className="h-3 w-3 text-sky" />
            <span>
              {data.tunnelRole === 'exit' ? '跳转到配对入地口' : '跳转到配对出地口'}
            </span>
          </AppButton>
        </div>
      ) : null}

      {/* Enable / Disable Switch */}
      {data.buildingId !== 'ore_vein' && data.buildingId !== 'magma_fissure' ? (
        <div className="flex items-center justify-between border-y border-subtle py-2">
          <span className="text-[11px] text-fg-secondary">设施使能状态</span>
          <AppSwitch
            checked={data.enabled}
            disabled={isVisitor}
            onCheckedChange={(enabled) => tryUpdateNodeConfig(nodeId, { enabled })}
            label={data.enabled ? 'RUN' : 'HALT'}
          />
        </div>
      ) : null}

      {/* Live Buffers & Telemetry */}
      <div className="space-y-1">
        <KvRow
          label="实时速率"
          value={`${(runtime?.throughputPerMin ?? 0).toFixed(1)} /m`}
          tone="teal"
        />
        {!(isMatrixLab && data.labMode === 'research')
          ? runtime?.inputBuffers.map((buf) => {
              const item = buf.itemId ? ITEMS_BY_ID[buf.itemId] : null;
              return (
                <KvRow
                  key={buf.handleId}
                  label={`入 [${buf.handleId}] ${item?.name ?? '空'}`}
                  value={`${buf.amount}/${buf.capacity}`}
                  tone={buf.amount <= 0.1 ? 'orange' : 'blue'}
                />
              );
            })
          : null}
        {runtime?.outputBuffers.map((buf) => {
          const item = buf.itemId ? ITEMS_BY_ID[buf.itemId] : null;
          return (
            <KvRow
              key={buf.handleId}
              label={`出 [${buf.handleId}] ${item?.name ?? '空'}`}
              value={`${buf.amount}/${buf.capacity}`}
              tone={buf.amount >= buf.capacity - 0.1 ? 'red' : 'teal'}
            />
          );
        })}
        {isSlotStorage && storageCapMetrics ? (
          <>
            <KvRow
              label="已用格位"
              value={`${runtime?.storageUsedSlots ?? 0} / ${storageSlotLimit} 格`}
              tone="blue"
            />
            <KvRow
              label={data.buildingId === 'fluid_tank' ? '罐内总液量' : '仓内总数量'}
              value={`${storageCapMetrics.totalStored.toLocaleString()} / ${storageCapPrefix}${storageCapMetrics.maxItemCapacity.toLocaleString()}`}
              tone="teal"
            />
          </>
        ) : null}
        {!isStation &&
        data.buildingId !== 'orbital_collector' &&
        runtime?.storageSummary &&
        runtime.storageSummary.length > 0 ? (
          <div className="space-y-0.5 border-t border-subtle pt-1">
            {runtime.storageSummary.map((entry) => (
              <KvRow
                key={entry.itemId}
                label={`仓存 · ${ITEMS_BY_ID[entry.itemId].name}`}
                value={`${entry.amount}`}
                tone="blue"
              />
            ))}
          </div>
        ) : null}
        <SegmentedBar
          value={runtime?.bufferRatio ?? 0}
          tone={data.enabled ? buildingDef.accent : 'muted'}
          className="pt-0.5"
        />
      </div>

      {/* Blueprint Unpack */}
      {data.buildingId === 'blueprint_module' && !isVisitor ? (
        <AppButton
          size="xs"
          variant="default"
          onClick={() => {
            if (unpackBlueprintNode(nodeId)) {
              toast.success('已拆解展开封装子模块', { description: data.label });
            }
          }}
          className="w-full"
        >
          <PackageOpen className="h-3.5 w-3.5 text-quantum" />
          <span>拆解展开为原始节点</span>
        </AppButton>
      ) : null}

      {/* Actions */}
      {buildingDef.destructible && !isVisitor ? (
        <div className="grid grid-cols-2 gap-1.5 pt-1">
          <AppButton size="xs" onClick={() => tryDuplicateNode(nodeId)}>
            <Copy className="h-3 w-3" />
            <span>复制</span>
          </AppButton>
          <AppButton
            size="xs"
            variant="danger"
            onClick={() => void handleDemolish()}
          >
            <Trash2 className="h-3 w-3" />
            <span>拆除退料</span>
          </AppButton>
        </div>
      ) : null}
    </div>
  );
}

function formatCostCompact(cost: Partial<Record<ItemId, number>>): string {
  return Object.entries(cost)
    .filter(([, amt]) => typeof amt === 'number' && amt > 0)
    .map(([id, amt]) => `${ITEMS_BY_ID[id as ItemId]?.name ?? id}×${amt}`)
    .join(' ');
}

function SelectedEdgeInspector({
  edgeId,
  data,
}: {
  edgeId: string;
  data: EngineeringEdgeData | undefined;
}) {
  const runtime = useEdgeRuntime(edgeId);
  const activeGraph = useGraphStore((s) => s.graphs[s.activeBoardId]);
  const unlockedTechIds = useRuntimeStore((s) => s.global.unlockedTechIds);
  const maxBeltStack = useRuntimeStore((s) => s.global.maxBeltStack);
  const isVisitor = useAuthStore((s) => s.visitorMode.active);

  const currentTier: BeltTier = data?.beltTier ?? 1;
  const maxUnlockedTier = getMaxBeltTier(unlockedTechIds);
  const maxUnlockedSorterTier = getMaxSorterTier(unlockedTechIds);
  const item = runtime?.itemId ? ITEMS_BY_ID[runtime.itemId] : null;
  const isVeinCoupling = data?.isVeinCoupling === true;
  const isUnderground = data?.isUnderground === true;
  const segments = Math.max(1, data?.billedSegments ?? 1);
  const currentSpec = BELT_SPECS[currentTier];

  const edgeObj = activeGraph?.edges.find((e) => e.id === edgeId);
  const sorterEndpoints = edgeObj
    ? resolveEdgeSorterEndpoints(edgeObj, activeGraph?.nodes ?? [])
    : { srcNeedsSorter: false, tgtNeedsSorter: false, count: 0 };
  const sorterCount = runtime?.sorterCount ?? data?.sorterCount ?? sorterEndpoints.count;
  const currentSorterTier: SorterTier =
    runtime?.sorterTier ?? data?.sorterTier ?? currentTier;
  const currentSorterSpec = SORTER_SPECS[currentSorterTier] ?? SORTER_SPECS[1];
  const sorterCapPerMin = runtime?.sorterCapPerMin ?? null;
  const isSorterBottlenecked = Boolean(runtime?.sorterBottlenecked);
  const transitSecPerSeg =
    currentTier === 3 ? 0.1 : currentTier === 2 ? 0.25 : 0.5;
  const transitTotalSec = segments * transitSecPerSeg;

  return (
    <div className="space-y-2.5">
      <div className="space-y-1.5 rounded-[3px] border border-subtle bg-panel p-2">
        <div className="flex items-center gap-2 border-b border-subtle pb-1.5">
          <GameIcon
            kind="building"
            id={isUnderground ? 'underground_tunnel' : currentSpec.iconId}
            size={24}
            alt={currentSpec.name}
            fallbackCode={currentSpec.code}
            fallbackTone={currentSpec.tone}
          />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[12.5px] font-bold text-fg-primary">
              {isVeinCoupling
                ? '矿脉采集耦合'
                : isUnderground
                  ? `${data?.label ?? '地下隧道'} · ${currentSpec.code}`
                  : currentSpec.name}
            </div>
            <div className="text-[10.5px] text-fg-muted tabular-nums">
              {isVeinCoupling
                ? '免建材耦合 · 不限带速'
                : `计费长度 ${segments} 组 · 运力 ${currentSpec.ratePerMin}/m (${currentSpec.ratePerSec}/s)`}
            </div>
          </div>
        </div>

        <KvRow
          label="传输物料"
          value={
            item ? (
              <span className="inline-flex items-center gap-1">
                <GameIcon
                  kind="item"
                  id={item.id}
                  size={13}
                  fallbackCode={item.shortCode}
                  fallbackTone={item.tone}
                />
                <span>{item.name}</span>
              </span>
            ) : (
              '空载'
            )
          }
        />
        <KvRow
          label="实时流量"
          value={
            isVeinCoupling
              ? `${(runtime?.flowRatePerMin ?? 0).toFixed(1)} /m`
              : `${(runtime?.flowRatePerMin ?? 0).toFixed(1)} / ${runtime?.capacityPerMin ?? currentSpec.ratePerMin} /m`
          }
          tone={
            runtime?.blocked
              ? 'red'
              : isSorterBottlenecked
                ? 'orange'
                : 'teal'
          }
        />
        {!isVeinCoupling ? (
          <>
            <KvRow
              label="端口分拣器"
              value={
                isUnderground || sorterCount <= 0 ? (
                  <span className="text-fg-muted">直连槽口 (免爪)</span>
                ) : (
                  <span className="inline-flex items-center gap-1">
                    <span>
                      {currentSorterSpec.shortLabel} ×{sorterCount}
                      {sorterCapPerMin !== null
                        ? ` (上限 ${sorterCapPerMin}/m)`
                        : ''}
                    </span>
                    {isSorterBottlenecked ? (
                      <StateTag tone="orange">爪限瓶颈</StateTag>
                    ) : null}
                  </span>
                )
              }
              tone={
                isUnderground || sorterCount <= 0
                  ? 'muted'
                  : isSorterBottlenecked
                    ? 'orange'
                    : currentSorterSpec.tone
              }
            />
            <KvRow
              label="单程渡越 / 在途"
              value={
                runtime?.inFlightAmount !== undefined && runtime.inFlightAmount > 0
                  ? `${transitTotalSec.toFixed(1)}s · 在途 ${runtime.inFlightAmount.toFixed(1)} 件`
                  : `${transitTotalSec.toFixed(1)}s (${segments} 组)`
              }
              tone="muted"
            />
          </>
        ) : null}
        {!isVeinCoupling && ((runtime?.stackLayers ?? 1) > 1 || (runtime?.sprayLevel ?? 0) > 0) ? (
          <div className="flex flex-wrap items-center gap-1 pt-0.5">
            {(runtime?.stackLayers ?? 1) > 1 ? (
              <StateTag tone="blue">
                集装 ×{runtime?.stackLayers} 层
              </StateTag>
            ) : null}
            {runtime?.sprayLevel === 1 ||
            runtime?.sprayLevel === 2 ||
            runtime?.sprayLevel === 3 ? (
              <StateTag tone="orange">
                增产喷涂 Mk.{PROLIFERATOR_ROMAN[runtime.sprayLevel]}
              </StateTag>
            ) : null}
          </div>
        ) : null}
        {!isVeinCoupling ? (
          <SegmentedBar
            value={runtime?.utilization ?? 0}
            tone={
              runtime?.blocked
                ? 'red'
                : (runtime?.utilization ?? 0) > 0.92
                  ? 'orange'
                  : 'teal'
            }
            className="pt-1"
          />
        ) : null}
      </div>

      {!isVeinCoupling ? (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[10.5px] text-fg-muted">
            <span>升级 / 切换传送带等级</span>
            <span className="tabular-nums">{segments} 组</span>
          </div>
          <div className="space-y-1">
            {BELT_TIER_LIST.map((spec) => {
              const unlocked = spec.tier <= maxUnlockedTier;
              const reqTech = TECH_BY_ID[spec.requiredTechId];
              const isCurrent = currentTier === spec.tier;
              const { spend, refund } = computeBeltTransitionDelta(
                currentTier,
                spec.tier,
                segments,
              );
              const spendLabel = formatCostCompact(spend);
              const refundLabel = formatCostCompact(refund);

              return (
                <AppButton
                  key={spec.tier}
                  size="xs"
                  active={isCurrent}
                  disabled={isVisitor || !unlocked || isCurrent}
                  onClick={() => tryUpgradeEdgeBeltTier(edgeId, spec.tier)}
                  className="h-auto w-full flex-col items-stretch gap-0.5 py-1.5"
                >
                  <div className="flex w-full items-center justify-between gap-1">
                    <span className="inline-flex items-center gap-1.5">
                      <GameIcon
                        kind="building"
                        id={spec.iconId}
                        size={14}
                        alt={spec.name}
                        fallbackCode={spec.code}
                        fallbackTone={unlocked ? spec.tone : 'muted'}
                      />
                      <span>{spec.name}</span>
                    </span>
                    <span className="text-[10px] text-fg-muted tabular-nums">
                      {unlocked ? `${spec.ratePerMin}/m` : `需 ${reqTech.name}`}
                    </span>
                  </div>
                  {unlocked && !isCurrent && (spendLabel || refundLabel) ? (
                    <div className="flex w-full justify-between text-[9.5px] tabular-nums">
                      <span className="text-fg-muted">
                        {spendLabel ? '补差价' : '降级退料'}
                      </span>
                      <span className={spendLabel ? 'text-amber' : 'text-teal'}>
                        {spendLabel ? `-${spendLabel}` : `+${refundLabel}`}
                      </span>
                    </div>
                  ) : null}
                </AppButton>
              );
            })}
          </div>
        </div>
      ) : null}

      {!isVeinCoupling && !isUnderground && sorterCount > 0 ? (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[10.5px] text-fg-muted">
            <span>升级 / 切换端口分拣器</span>
            <span className="tabular-nums">共 {sorterCount} 只端口爪</span>
          </div>
          <div className="space-y-1">
            {SORTER_TIER_LIST.map((spec) => {
              const unlocked = spec.tier <= maxUnlockedSorterTier;
              const reqTech = TECH_BY_ID[spec.requiredTechId];
              const isCurrent = currentSorterTier === spec.tier;
              const { spend, refund } = computeSorterTransitionDelta(
                currentSorterTier,
                spec.tier,
                sorterCount,
              );
              const spendLabel = formatCostCompact(spend);
              const refundLabel =
                data?.sorterPaidCost !== undefined
                  ? formatCostCompact(refund)
                  : '';
              const effRate = spec.scalesWithStack
                ? spec.ratePerMin * maxBeltStack
                : spec.ratePerMin;

              return (
                <AppButton
                  key={spec.tier}
                  size="xs"
                  active={isCurrent}
                  disabled={isVisitor || !unlocked || isCurrent}
                  onClick={() => tryUpgradeEdgeSorterTier(edgeId, spec.tier)}
                  className="h-auto w-full flex-col items-stretch gap-0.5 py-1.5"
                >
                  <div className="flex w-full items-center justify-between gap-1">
                    <span className="inline-flex items-center gap-1.5">
                      <StateTag tone={unlocked ? spec.tone : 'muted'}>
                        {spec.code}
                      </StateTag>
                      <span>{spec.shortLabel}</span>
                    </span>
                    <span className="text-[10px] text-fg-muted tabular-nums">
                      {unlocked
                        ? `${effRate}/m${spec.hasDistanceDecay ? ' (远口÷2/÷3)' : ' (免衰减)'}`
                        : `需 ${reqTech.name}`}
                    </span>
                  </div>
                  {unlocked && !isCurrent && (spendLabel || refundLabel) ? (
                    <div className="flex w-full justify-between text-[9.5px] tabular-nums">
                      <span className="text-fg-muted">
                        {spendLabel ? `补差价 (${sorterCount} 只)` : '降级退料'}
                      </span>
                      <span className={spendLabel ? 'text-amber' : 'text-teal'}>
                        {spendLabel ? `-${spendLabel}` : `+${refundLabel}`}
                      </span>
                    </div>
                  ) : null}
                </AppButton>
              );
            })}
          </div>
        </div>
      ) : null}

      {!isVeinCoupling && !isUnderground && !isVisitor ? (
        <AppButton
          size="xs"
          variant="default"
          onClick={() => tryConvertEdgeToTunnel(edgeId)}
          className="w-full justify-between"
        >
          <span className="inline-flex items-center gap-1.5">
            <ArrowDownUp className="h-3 w-3 text-sky" />
            <span>转为地下隧道跨线</span>
          </span>
          <span className="text-[9.5px] text-fg-muted tabular-nums">
            {formatCostCompact(BUILDINGS_BY_ID.underground_tunnel.buildCost)}
          </span>
        </AppButton>
      ) : null}

      {!isVisitor ? (
        <AppButton
          size="xs"
          variant="danger"
          onClick={() => {
            if (demolishEdgeWithRefund(edgeId)) {
              toast.warning(
                isUnderground
                  ? '已拆除整对地下隧道并全额退料'
                  : '已拆除传送带并全额退还材料',
              );
            }
          }}
          className="w-full"
        >
          <Trash2 className="h-3 w-3" />
          <span>
            {isUnderground
              ? '拆除整对地下隧道 (全额退料)'
              : '拆除该传送带 (全额退料)'}
          </span>
        </AppButton>
      ) : null}
    </div>
  );
}

export function RightTelemetrySidebar() {
  const [dysonDialogOpen, setDysonDialogOpen] = useState(false);

  const workerConnected = useRuntimeStore((s) => s.workerConnected);
  const global = useRuntimeStore((s) => s.global);
  const nodesById = useRuntimeStore((s) => s.nodesById);

  const selectedNodeId = useGraphStore((s) => s.selectedNodeId);
  const selectedEdgeId = useGraphStore((s) => s.selectedEdgeId);
  const setSelectedNodeId = useGraphStore((s) => s.setSelectedNodeId);
  const boards = useGraphStore((s) => s.boards);
  const activeBoardId = useGraphStore((s) => s.activeBoardId);
  const revision = useGraphStore((s) => s.revision);
  const activeBoard = useMemo(
    () => boards.find((b) => b.id === activeBoardId),
    [boards, activeBoardId],
  );
  const activeGraph = useMemo(
    () => useGraphStore.getState().graphs[activeBoardId],
    [activeBoardId, revision, selectedNodeId, selectedEdgeId],
  );

  const currentStarSystem = useMemo(
    () => getStarSystemForBoard(activeBoardId, boards),
    [activeBoardId, boards],
  );
  const currentDyson = global.dysonBySystem?.[currentStarSystem];
  const starBadge = STAR_SYSTEM_BADGE[currentStarSystem];

  const selectedNode = useMemo(() => {
    if (!selectedNodeId || !activeGraph) return undefined;
    return getNodeSpatialIndex(activeGraph.nodes).nodeById.get(selectedNodeId);
  }, [activeGraph, selectedNodeId]);
  const selectedEdge = useMemo(() => {
    if (!selectedEdgeId || !activeGraph) return undefined;
    return activeGraph.edges.find((e) => e.id === selectedEdgeId);
  }, [activeGraph, selectedEdgeId]);

  const bottlenecks = useMemo(() => {
    if (selectedNode || selectedEdge || !activeGraph) return [];
    const out: typeof activeGraph.nodes = [];
    for (let i = 0; i < activeGraph.nodes.length && out.length < 5; i++) {
      const n = activeGraph.nodes[i];
      const st = nodesById[n.id]?.status;
      if (st === 'BLOCKED' || st === 'STARVED' || st === 'LOW_PWR') {
        out.push(n);
      }
    }
    return out;
  }, [activeGraph, nodesById, selectedEdge, selectedNode]);

  const satPct = Math.round(global.powerSatisfaction * 100);
  const boardPower = global.boardsPower?.[activeBoardId];
  const solarPct = Math.round((activeBoard?.solarMultiplier ?? 1) * 100);
  const dysonStructurePoints = Math.floor(
    currentDyson?.structurePoints ?? global.dysonStructurePoints ?? 0,
  );
  const dysonCellSails = Math.floor(
    currentDyson?.cellSails ?? global.dysonCellSails ?? 0,
  );
  const dysonSolarSails = Math.floor(
    currentDyson?.solarSails ?? global.dysonSolarSails ?? 0,
  );
  const dysonAbsorbRate =
    currentDyson?.absorbRatePerMin ?? global.dysonAbsorbRatePerMin ?? 7.5;
  const dysonLuminosity =
    currentDyson?.luminosityMultiplier ?? global.dysonLuminosityMultiplier ?? 1;
  const dysonOrbitPowerKw =
    currentDyson?.orbitPowerKw ?? global.dysonOrbitPowerKw ?? 0;
  const enabledDysonLayers = (
    currentDyson?.layers ?? global.dysonLayers ?? []
  ).filter((l) => l.enabled).length;

  return (
    <>
    <aside className="flex h-full w-[306px] shrink-0 flex-col gap-3 overflow-y-auto border-l border-subtle bg-panel p-3">
      {/* Module 1: Dyson Shell & Swarm Telemetry */}
      <ModuleBox
        title="DYSON SHELL // 戴森球遥测"
        status={
          <div className="flex items-center gap-1">
            <AppButton
              size="xs"
              variant="default"
              onClick={() => setDysonDialogOpen(true)}
              className="h-5 px-1.5 text-[10px]"
            >
              <Orbit className="h-2.5 w-2.5 text-quantum" />
              <span>[轨道规划]</span>
            </AppButton>
            <StateTag tone={starBadge.tone}>{starBadge.label}</StateTag>
          </div>
        }
      >
        <div className="flex items-center gap-2.5">
          <DysonSphereCanvas starSystem={currentStarSystem} />
          <div className="min-w-0 flex-1 space-y-1">
            <KvRow
              label="永久结构/壳帆"
              value={`${dysonStructurePoints} / ${dysonCellSails}`}
              tone="purple"
            />
            <KvRow
              label="在轨太阳帆"
              value={dysonSolarSails.toLocaleString()}
              tone="orange"
            />
            <KvRow
              label="吸帆上限"
              value={`${dysonAbsorbRate.toFixed(0)} /m`}
              tone="orange"
            />
            <KvRow
              label="壳层 / 光度"
              value={`${enabledDysonLayers}L · ×${dysonLuminosity.toFixed(2)}`}
              tone={starBadge.tone}
            />
            <KvRow
              label="本系戴森功率"
              value={`${(dysonOrbitPowerKw / 1000).toFixed(2)} MW`}
              tone={workerConnected ? 'teal' : 'red'}
            />
            <KvRow
              label="射线并网功率"
              value={`${(global.rayReceivedKw / 1000).toFixed(2)} MW`}
              tone="blue"
            />
          </div>
        </div>
      </ModuleBox>

      {/* Module 2: Power Grid Waveform & Planet Accumulator Status */}
      <ModuleBox
        title="POWER GRID // 电网实时波形"
        status={
          <span
            className={
              satPct < 70
                ? 'text-[11px] font-bold text-danger tabular-nums'
                : satPct < 99
                  ? 'text-[11px] font-bold text-amber tabular-nums'
                  : 'text-[11px] font-bold text-teal tabular-nums'
            }
          >
            {satPct}%
          </span>
        }
      >
        <div className="mb-1.5 flex items-center justify-between gap-2 text-[10.5px] tabular-nums">
          <span className="truncate font-semibold text-fg-secondary">
            {activeBoard ? `[${activeBoard.code}] ${activeBoard.name}` : '当前星球'}
          </span>
          <StateTag tone={solarPct >= 120 ? 'orange' : solarPct < 90 ? 'blue' : 'teal'}>
            光照 {solarPct}%
          </StateTag>
        </div>
        <PowerWaveformCanvas />
        <div className="mt-1.5 space-y-1 border-t border-subtle pt-1.5">
          <KvRow
            label="总发电出力"
            value={`${(global.powerGenKw / 1000).toFixed(2)} MW`}
            tone="teal"
          />
          <KvRow
            label="总用电需求"
            value={`${(global.powerReqKw / 1000).toFixed(2)} MW`}
            tone={global.powerReqKw > global.powerGenKw ? 'red' : 'blue'}
          />
          {boardPower && boardPower.accumulatorCapacityKj > 0 ? (
            <div className="space-y-1 border-t border-subtle pt-1.5">
              <KvRow
                label="本星蓄电储能"
                value={`${(boardPower.accumulatorStoredKj / 1000).toFixed(1)} / ${(boardPower.accumulatorCapacityKj / 1000).toFixed(1)} MJ`}
                tone="teal"
              />
              <KvRow
                label="蓄电充放状态"
                value={
                  boardPower.accumulatorNetKw < -1
                    ? `充电 ${formatPower(boardPower.accumulatorNetKw)}`
                    : boardPower.accumulatorNetKw > 1
                      ? `放电 ${formatPower(boardPower.accumulatorNetKw)}`
                      : '待机浮充 (0 kW)'
                }
                tone={
                  boardPower.accumulatorNetKw < -1
                    ? 'blue'
                    : boardPower.accumulatorNetKw > 1
                      ? 'orange'
                      : 'muted'
                }
              />
              <SegmentedBar
                value={
                  boardPower.accumulatorStoredKj /
                  boardPower.accumulatorCapacityKj
                }
                tone={boardPower.accumulatorNetKw > 1 ? 'orange' : 'teal'}
              />
            </div>
          ) : null}
        </div>
      </ModuleBox>

      {/* Module 3: Node / Edge Inspector */}
      <ModuleBox
        title="INSPECTOR // 节点与连线配置"
        status={
          selectedNode ? (
            <span className="text-[10.5px] font-bold text-amber">
              #{BUILDINGS_BY_ID[selectedNode.data.buildingId].code}
            </span>
          ) : selectedEdge ? (
            <span className="text-[10.5px] font-bold text-sky">BELT</span>
          ) : (
            <span className="text-[10px] text-fg-muted">OVERVIEW</span>
          )
        }
      >
        {selectedNode && selectedNodeId ? (
          <SelectedNodeInspector
            key={selectedNodeId}
            nodeId={selectedNodeId}
            data={selectedNode.data}
          />
        ) : selectedEdge && selectedEdgeId ? (
          <SelectedEdgeInspector edgeId={selectedEdgeId} data={selectedEdge.data} />
        ) : (
          <div className="space-y-2">
            <KvRow
              label="当前星球"
              value={activeBoard ? `[${activeBoard.code}] ${activeBoard.name}` : '--'}
              tone="teal"
            />
            <KvRow
              label="拓扑规模"
              value={`${global.nodeCount} 节点 / ${global.edgeCount} 传送带`}
            />

            {/* Building Materials Summary */}
            <div className="space-y-1 border-t border-subtle pt-1.5">
              <div className="flex items-center justify-between text-[11.5px] font-semibold text-fg-muted tabular-nums">
                <span>背包核心建材</span>
                <span className="text-teal">
                  {global.backpackUsedSlots}/{global.backpackSlotLimit} 格
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {BUILDING_MATERIAL_IDS.map((mId) => {
                  const item = ITEMS_BY_ID[mId];
                  return (
                    <div
                      key={mId}
                      className="flex items-center justify-between rounded-[2px] border border-subtle bg-panel px-2 py-1 text-[12px] tabular-nums"
                    >
                      <span className="inline-flex items-center gap-1.5 text-fg-secondary">
                        <GameIcon
                          kind="item"
                          id={mId}
                          size={14}
                          fallbackCode={item.shortCode}
                          fallbackTone={item.tone}
                        />
                        {item.name}
                      </span>
                      <span className="font-semibold text-fg-primary">
                        {global.materials[mId] ?? 0}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Bottleneck Alerts */}
            {bottlenecks.length > 0 ? (
              <div className="space-y-1 border-t border-subtle pt-1.5">
                <div className="flex items-center gap-1 text-[10px] font-semibold text-amber">
                  <AlertTriangle className="h-3 w-3" />
                  <span>产线告警 ({bottlenecks.length})</span>
                </div>
                {bottlenecks.map((n) => {
                  const st = nodesById[n.id]?.status ?? 'IDLE';
                  return (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => setSelectedNodeId(n.id)}
                      className="flex w-full cursor-pointer items-center justify-between rounded-[2px] border border-subtle bg-panel px-2 py-1 text-left text-[10.5px] hover:border-teal"
                    >
                      <span className="truncate text-fg-primary">
                        {n.data.label}
                      </span>
                      <StateTag tone={st === 'BLOCKED' ? 'red' : 'orange'}>
                        {st}
                      </StateTag>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="rounded-[3px] border border-subtle bg-panel px-2 py-1.5 text-[10.5px] leading-relaxed text-fg-muted">
                点击画布中任意建筑或传送带，可配置配方、堆叠层数、分流优先口或升级绿/蓝高速传送带。
              </p>
            )}
          </div>
        )}
      </ModuleBox>
    </aside>

    <DysonSphereDialog
      open={dysonDialogOpen}
      onOpenChange={setDysonDialogOpen}
      initialStarSystem={currentStarSystem}
    />
    </>
  );
}
