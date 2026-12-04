import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowDownUp,
  ArrowRight,
  ArrowUpCircle,
  ArrowUpFromLine,
  BatteryCharging,
  Copy,
  Flame,
  Lock,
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
  BUILDING_MATERIAL_IDS,
  FLUID_TANK_SLOTS_PER_STACK,
  ITEMS_BY_ID,
  ITEMS_LIST,
  SOLID_ORE_IDS,
  STORAGE_MK2_SLOTS_PER_STACK,
  STORAGE_SLOTS_PER_STACK,
  calcSlotHeadroom,
  getStorageSlotsPerStack,
  type ItemId,
} from '@/data/items';
import { getNodePorts } from '@/data/ports';
import { RECIPES_BY_ID, getRecipesForBuilding } from '@/data/recipes';
import {
  TECH_BY_ID,
  getMaxBeltTier,
  getMaxStackCount,
  getRequiredTechForBuilding,
  getRequiredTechMatrices,
  getUnlockedBuildings,
  getUnlockedRecipes,
  isReceiverPhotonUnlocked,
} from '@/data/techTree';
import { cn } from '@/lib/cn';
import { engineClient } from '@/services/engineClient';
import {
  demolishEdgeWithRefund,
  demolishNodeWithRefund,
  handMineResource,
  tryChangeNodeStackCount,
  tryConvertEdgeToTunnel,
  tryDuplicateNode,
  tryUpdateNodeConfig,
  tryUpgradeEdgeBeltTier,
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
import { getCanvasPalette } from '@/styles/canvasPalette';
import type {
  EngineeringEdgeData,
  ExchangerMode,
  FactoryNodeData,
  LogisticsMode,
  LogisticsSlotConfig,
  NodeRotation,
  ReceiverMode,
  SemanticTone,
  SplitterMode,
} from '@/types';

const SPLITTER_MODE_OPTIONS: AppSelectOption[] = [
  { value: 'even', label: '双口均分 (EVEN)', code: '1:1' },
  { value: 'top_priority', label: '上口优先，溢出走下口', code: 'TOP' },
  { value: 'bottom_priority', label: '下口优先，溢出走上口', code: 'BOT' },
];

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
      return '180/m · -420kW';
    case 'miner_mk2':
      return '360/m · -1.20MW';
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
      return `${STORAGE_SLOTS_PER_STACK}格/层 · 1进1出`;
    case 'storage_mk2':
      return `${STORAGE_MK2_SLOTS_PER_STACK}格/层 · 2进2出`;
    case 'matrix_lab':
      return '1.00× · 20/m/层';
    case 'matrix_lab_mk2':
      return '2.50× · 50/m/层';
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

function projectShellPoint(
  lat: number,
  lon: number,
  radius: number,
  rotY: number,
  tiltX: number,
  cx: number,
  cy: number,
): { x: number; y: number; z: number } {
  const cosLat = Math.cos(lat);
  const sinLat = Math.sin(lat);
  const cosLon = Math.cos(lon + rotY);
  const sinLon = Math.sin(lon + rotY);

  const x0 = radius * cosLat * cosLon;
  const y0 = radius * sinLat;
  const z0 = radius * cosLat * sinLon;

  const cosTilt = Math.cos(tiltX);
  const sinTilt = Math.sin(tiltX);
  const y1 = y0 * cosTilt - z0 * sinTilt;
  const z1 = y0 * sinTilt + z0 * cosTilt;

  return { x: cx + x0, y: cy + y1, z: z1 };
}

/**
 * CAD Wireframe Dyson Shell & Swarm Telemetry Canvas:
 * Renders central star wireframe, permanent polyhedral/honeycomb Dyson Shell mesh
 * with translucent cyan-violet energy panels when dysonStructurePoints > 0,
 * plus outer orbiting orange solar sail particle rings.
 */
function DysonSphereCanvas() {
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

    // Precompute equatorial-first panel build order (5 lat bands × 10 lon sectors = 50 panels)
    const latBands = 5;
    const lonBands = 10;
    const panelSpecs: Array<{
      latIdx: number;
      lonIdx: number;
      orderRank: number;
    }> = [];
    for (let li = 0; li < latBands; li++) {
      const distFromEquator = Math.abs(li - (latBands - 1) / 2);
      for (let lj = 0; lj < lonBands; lj++) {
        panelSpecs.push({
          latIdx: li,
          lonIdx: lj,
          orderRank: distFromEquator * 100 + ((lj * 3 + li * 2) % lonBands),
        });
      }
    }
    panelSpecs.sort((a, b) => a.orderRank - b.orderRank);

    let rafId = 0;
    let angle = 0;
    let last = performance.now();

    const draw = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;

      const runtime = useRuntimeStore.getState();
      if (runtime.speed > 0) {
        angle += dt * 0.65 * Math.min(runtime.speed, 4);
      }

      const theme = usePreferencesStore.getState().resolvedTheme;
      const palette = getCanvasPalette(theme);
      const sails = runtime.global.dysonSolarSails;
      const structurePoints = runtime.global.dysonStructurePoints ?? 0;
      const cellSails = runtime.global.dysonCellSails ?? 0;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size, size);

      const cx = size / 2;
      const cy = size / 2;
      const hasShell = structurePoints > 0;
      const starR = hasShell ? 24 : 35;

      // CAD Crosshair & inner star boundary
      ctx.strokeStyle = palette.tealSoft;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, starR, 0, Math.PI * 2);
      ctx.moveTo(6, cy);
      ctx.lineTo(size - 6, cy);
      ctx.moveTo(cx, 6);
      ctx.lineTo(cx, size - 6);
      ctx.stroke();

      // Rotating wireframe star meridians
      for (let i = 0; i < 4; i++) {
        const rx = Math.abs(Math.cos(angle + i * 0.78)) * starR;
        ctx.beginPath();
        ctx.ellipse(cx, cy, Math.max(2, rx), starR, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Permanent Polyhedral / Honeycomb Dyson Shell Mesh when dysonStructurePoints > 0
      if (hasShell) {
        const shellR = 39;
        const rotY = angle * 0.72;
        const tiltX = 0.34;
        const latMin = -Math.PI * 0.42;
        const latMax = Math.PI * 0.42;
        const latStep = (latMax - latMin) / latBands;
        const lonStep = (Math.PI * 2) / lonBands;

        const totalPanels = panelSpecs.length;
        const frameCoverage = Math.min(
          1,
          Math.max(0.24, Math.sqrt(structurePoints) / 12),
        );
        const builtCount = Math.max(8, Math.round(totalPanels * frameCoverage));
        const shellCap = Math.max(1, structurePoints * 20);
        const cellFillRatio = Math.min(1, cellSails / shellCap);
        const filledCount =
          cellSails > 0
            ? Math.max(2, Math.round(builtCount * cellFillRatio))
            : 0;

        // Subtle outer shell silhouette ring
        ctx.strokeStyle = palette.purpleSoft;
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.arc(cx, cy, shellR, 0, Math.PI * 2);
        ctx.stroke();

        for (let idx = 0; idx < builtCount; idx++) {
          const spec = panelSpecs[idx];
          const lat0 = latMin + spec.latIdx * latStep;
          const lat1 = lat0 + latStep;
          const lonOffset = (spec.latIdx % 2) * (lonStep * 0.5);
          const lon0 = spec.lonIdx * lonStep + lonOffset;
          const lon1 = lon0 + lonStep;

          const p00 = projectShellPoint(lat0, lon0, shellR, rotY, tiltX, cx, cy);
          const p10 = projectShellPoint(lat0, lon1, shellR, rotY, tiltX, cx, cy);
          const p11 = projectShellPoint(lat1, lon1, shellR, rotY, tiltX, cx, cy);
          const p01 = projectShellPoint(lat1, lon0, shellR, rotY, tiltX, cx, cy);

          const avgZ = (p00.z + p10.z + p11.z + p01.z) * 0.25;
          const isFront = avgZ >= -4;

          ctx.beginPath();
          ctx.moveTo(p00.x, p00.y);
          ctx.lineTo(p10.x, p10.y);
          ctx.lineTo(p11.x, p11.y);
          ctx.lineTo(p01.x, p01.y);
          ctx.closePath();

          if (isFront && idx < filledCount) {
            const depthFactor = Math.max(0.25, Math.min(1, (avgZ + shellR * 0.25) / shellR));
            ctx.globalAlpha = (0.28 + cellFillRatio * 0.42) * depthFactor;
            ctx.fillStyle =
              (spec.latIdx + spec.lonIdx) % 2 === 0
                ? palette.purpleSoft
                : palette.tealSoft;
            ctx.fill();
          }

          ctx.globalAlpha = isFront ? 0.88 : 0.2;
          ctx.strokeStyle =
            spec.latIdx === Math.floor(latBands / 2)
              ? palette.teal
              : palette.purple;
          ctx.lineWidth = isFront ? 0.95 : 0.6;
          ctx.stroke();

          if (isFront) {
            ctx.globalAlpha = 0.92;
            ctx.fillStyle = idx < filledCount ? palette.teal : palette.purple;
            ctx.fillRect(p00.x - 1, p00.y - 1, 2, 2);
          }
        }
        ctx.globalAlpha = 1;
      }

      // Dynamic Dyson Swarm solar sail particle rings proportional to real sail count
      if (sails > 0) {
        const visualDots = Math.min(60, Math.max(4, Math.ceil(Math.sqrt(sails) * 1.4)));
        const orbitRx = hasShell ? 49 : 46;
        const orbitRy = hasShell ? 15 : 14;
        ctx.fillStyle = palette.orange;
        for (let i = 0; i < visualDots; i++) {
          const ring = i % 2;
          const a =
            angle * (ring === 0 ? 1.5 : -1.1) + (i * Math.PI * 2) / visualDots;
          const tilt = ring === 0 ? 0.25 : -0.35;
          const ox = Math.cos(a) * orbitRx;
          const oy = Math.sin(a) * orbitRy;
          const px = cx + ox * Math.cos(tilt) - oy * Math.sin(tilt);
          const py = cy + ox * Math.sin(tilt) + oy * Math.cos(tilt);
          ctx.fillRect(px - 1.3, py - 1.3, 2.6, 2.6);
        }
      } else if (!hasShell) {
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
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-label="戴森球壳与戴森云实时轨道遥测图"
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

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(120, Math.floor(rect.width));
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
    };
    resize();

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    let rafId = 0;
    const draw = () => {
      const runtime = useRuntimeStore.getState();
      const history = runtime.waveformHistory;
      const sat = runtime.global.powerSatisfaction;
      const theme = usePreferencesStore.getState().resolvedTheme;
      const palette = getCanvasPalette(theme);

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
  const activeTechId = useRuntimeStore((s) => s.global.activeTechId);
  const techProgress = useRuntimeStore((s) => s.global.techProgress);
  const researchQueue = useRuntimeStore((s) => s.global.researchQueue);
  const warehouse = useRuntimeStore((s) => s.global.warehouse);
  const backpackSlotLimit = useRuntimeStore((s) => s.global.backpackSlotLimit);
  const isVisitor = useAuthStore((s) => s.visitorMode.active);
  const unpackBlueprintNode = useGraphStore((s) => s.unpackBlueprintNode);
  const confirm = useConfirm();
  const [transferOpen, setTransferOpen] = useState(false);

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

  const currentDrones = runtime?.droneCount ?? data.droneCount ?? 0;
  const currentVessels = runtime?.vesselCount ?? data.vesselCount ?? 0;
  const backpackDrones = Math.floor(warehouse.logistics_drone ?? 0);
  const backpackVessels = Math.floor(warehouse.logistics_vessel ?? 0);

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
    tryUpdateNodeConfig(nodeId, { portOutFilters: nextMap });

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
    if (tgtPort?.kind === 'item' && tgtPort.itemId && tgtPort.itemId !== nextFilter) {
      toast.warning(`出口 [${handleId}] 过滤与下游端口不匹配`, {
        description: `当前锁定输出 ${ITEMS_BY_ID[nextFilter].name}，但下游需要 ${ITEMS_BY_ID[tgtPort.itemId].name}；出口已停发以防串货。`,
      });
    }
  };

  const handleStorageOutFilterChange = (val: string) => {
    const nextFilter: ItemId | null = val === '__none__' ? null : (val as ItemId);
    tryUpdateNodeConfig(nodeId, { storageOutFilter: nextFilter });

    if (!nextFilter) return;
    const state = useGraphStore.getState();
    const activeGraph = state.graphs[state.activeBoardId];
    if (!activeGraph) return;

    const outEdge = activeGraph.edges.find(
      (e) => e.source === nodeId && (e.sourceHandle ?? 'out-0') === 'out-0',
    );
    if (!outEdge) return;

    const tgtNode = activeGraph.nodes.find((n) => n.id === outEdge.target);
    if (!tgtNode) return;
    const tgtPort = getNodePorts(tgtNode.data).inputs.find(
      (p) => p.id === (outEdge.targetHandle ?? 'in-0'),
    );
    if (tgtPort?.kind === 'item' && tgtPort.itemId && tgtPort.itemId !== nextFilter) {
      toast.warning('出仓过滤与下游端口不匹配', {
        description: `当前锁定出仓 ${ITEMS_BY_ID[nextFilter].name}，但下游需要 ${ITEMS_BY_ID[tgtPort.itemId].name}；出口已停发以防串货。`,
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
          <div className="text-[11.5px] text-fg-muted">
            {formatPower(runtime?.powerKw ?? buildingDef.powerKw * data.stackCount)}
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

      {/* Ore Vein Hand-Mining Action */}
      {data.buildingId === 'ore_vein' &&
      data.veinResource &&
      SOLID_ORE_IDS.includes(data.veinResource) ? (
        <div className="space-y-1.5 rounded-[3px] border border-teal/40 bg-teal-soft p-2">
          <div className="text-[12px] font-semibold text-teal">
            矿脉手动采集
          </div>
          <p className="text-[11.5px] leading-relaxed text-fg-secondary">
            前期可直接手动采集 {ITEMS_BY_ID[data.veinResource].name} 进入背包，用于背包内手搓基础建材。
          </p>
          <AppButton
            size="sm"
            variant="primary"
            disabled={isVisitor}
            onClick={() => handMineResource(data.veinResource!, 5)}
            className="w-full"
          >
            <Pickaxe className="h-3.5 w-3.5" />
            <span>手动采集 {ITEMS_BY_ID[data.veinResource].name} +5</span>
          </AppButton>
        </div>
      ) : null}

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

      {/* Stack / Parallel Count Stepper */}
      {buildingDef.stackKind !== 'none' ? (
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[11px] text-fg-secondary">
              {buildingDef.stackKind === 'vertical' ? '垂直堆叠层数' : '紧凑阵列台数'}
            </div>
            <div className="text-[9.5px] text-fg-muted">
              当前科技上限: ×{maxStack}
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
      ) : null}

      {/* Splitter Controls */}
      {data.buildingId === 'splitter' ? (
        <div className="space-y-2">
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
          <AppButton
            size="sm"
            variant="primary"
            disabled={isVisitor}
            onClick={() => setTransferOpen(true)}
            className="w-full"
          >
            <ArrowUpFromLine className="h-3.5 w-3.5" />
            <span>取出到背包 / 存入储物仓</span>
          </AppButton>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-fg-muted">出仓物品过滤</span>
              {data.storageOutFilter ? (
                <StateTag tone="teal">
                  锁: {ITEMS_BY_ID[data.storageOutFilter].name}
                </StateTag>
              ) : (
                <span className="text-[10px] text-fg-muted">自动匹配</span>
              )}
            </div>
            <AppSelect
              value={data.storageOutFilter ?? '__none__'}
              options={storageFilterOptions}
              disabled={isVisitor}
              onValueChange={handleStorageOutFilterChange}
              ariaLabel="储物仓出仓物品过滤"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11.5px] tabular-nums">
              <span className="text-fg-muted">自动入库上限（锁格）</span>
              <span className="font-semibold text-sky">
                {runtime?.storageAutoLimitSlots ??
                  Math.round(
                    STORAGE_SLOTS_PER_STACK *
                      data.stackCount *
                      (data.storageLimitRatio ?? 1),
                  )}{' '}
                / {runtime?.storageSlotLimit ?? STORAGE_SLOTS_PER_STACK * data.stackCount}{' '}
                格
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

          {transferOpen ? (
            <StorageTransferDialog
              open={transferOpen}
              onOpenChange={setTransferOpen}
              nodeId={nodeId}
              nodeLabel={data.label}
            />
          ) : null}
        </div>
      ) : null}

      {/* Storage Mk.II Controls: Transfer + Dual Output Filters + Sync Materials + Slot Lock */}
      {data.buildingId === 'storage_mk2' ? (
        <div className="space-y-2 border-t border-subtle pt-2">
          <AppButton
            size="sm"
            variant="primary"
            disabled={isVisitor}
            onClick={() => setTransferOpen(true)}
            className="w-full"
          >
            <ArrowUpFromLine className="h-3.5 w-3.5" />
            <span>存取物品到背包</span>
          </AppButton>

          <div className="flex items-center justify-between gap-2 rounded-[3px] border border-subtle bg-panel px-2 py-1.5">
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-fg-primary">
                同步供入建材库
              </div>
              <div className="text-[9.5px] text-fg-muted">
                入仓建材自动同步到背包可用池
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

          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-fg-muted">
              双出口独立物品过滤 (out-0 / out-1)
            </div>
            {(['out-0', 'out-1'] as const).map((handleId, idx) => {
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
                {runtime?.storageAutoLimitSlots ??
                  Math.round(
                    STORAGE_MK2_SLOTS_PER_STACK *
                      data.stackCount *
                      (data.storageLimitRatio ?? 1),
                  )}{' '}
                /{' '}
                {runtime?.storageSlotLimit ??
                  STORAGE_MK2_SLOTS_PER_STACK * data.stackCount}{' '}
                格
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

          {transferOpen ? (
            <StorageTransferDialog
              open={transferOpen}
              onOpenChange={setTransferOpen}
              nodeId={nodeId}
              nodeLabel={data.label}
            />
          ) : null}
        </div>
      ) : null}

      {/* Fluid Tank Controls: Transfer + Independent Fluid Output Filters + Slot Limit */}
      {data.buildingId === 'fluid_tank' ? (
        <div className="space-y-2 border-t border-subtle pt-2">
          <AppButton
            size="sm"
            variant="primary"
            disabled={isVisitor}
            onClick={() => setTransferOpen(true)}
            className="w-full"
          >
            <ArrowUpFromLine className="h-3.5 w-3.5" />
            <span>取出到背包 / 存入储液罐</span>
          </AppButton>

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
                {runtime?.storageAutoLimitSlots ??
                  Math.round(
                    FLUID_TANK_SLOTS_PER_STACK *
                      data.stackCount *
                      (data.storageLimitRatio ?? 1),
                  )}{' '}
                / {runtime?.storageSlotLimit ?? FLUID_TANK_SLOTS_PER_STACK * data.stackCount}{' '}
                格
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

          {transferOpen ? (
            <StorageTransferDialog
              open={transferOpen}
              onOpenChange={setTransferOpen}
              nodeId={nodeId}
              nodeLabel={data.label}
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
      {data.buildingId === 'energy_exchanger' ? (
        <div className="space-y-1.5 border-t border-subtle pt-2">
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
          <p className="rounded-[2px] border border-subtle bg-panel px-2 py-1 text-[10.5px] leading-snug text-fg-secondary">
            {data.exchangerMode === 'charge'
              ? '充电模式：输入空蓄电器 (-45 MW，2s/颗) → 输出满蓄电器。'
              : data.exchangerMode === 'discharge'
                ? '放电模式：输入满蓄电器 (+45 MW，2s/颗) → 输出空蓄电器。'
                : '待机模式：停止电池充放与电网功率交换 (0 MW)。'}
          </p>
        </div>
      ) : null}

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
      {data.buildingId === 'orbital_collector' ? (
        <div className="space-y-1.5 rounded-[3px] border border-quantum/40 bg-panel p-2">
          <div className="flex items-center justify-between text-[11px] font-semibold text-quantum">
            <span>气巨赤道轨道采集 · 星际直供</span>
            <StateTag tone="purple">0 kW</StateTag>
          </div>
          <KvRow label="额定采集速率" value="氢 240/m · 重氢 40/m" tone="teal" />
          <div className="space-y-1 border-t border-subtle pt-1">
            <KvRow
              label="星际氢供应池"
              value={`${Math.floor(runtime?.logisticsStorage?.hydrogen ?? 0)} / ${ORBITAL_POOL_CAP}`}
              tone="blue"
            />
            <SegmentedBar
              value={(runtime?.logisticsStorage?.hydrogen ?? 0) / ORBITAL_POOL_CAP}
              tone="blue"
            />
            <KvRow
              label="星际重氢供应池"
              value={`${Math.floor(runtime?.logisticsStorage?.deuterium ?? 0)} / ${ORBITAL_POOL_CAP}`}
              tone="purple"
            />
            <SegmentedBar
              value={(runtime?.logisticsStorage?.deuterium ?? 0) / ORBITAL_POOL_CAP}
              tone="purple"
            />
          </div>
        </div>
      ) : null}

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
      {data.buildingId === 'mini_fusion_plant' ? (
        <div className="space-y-1 rounded-[3px] border border-subtle bg-panel p-2">
          <div className="text-[11px] font-semibold text-sky">
            微型聚变反应堆遥测
          </div>
          <KvRow
            label="实时并网出力"
            value={formatPower(runtime?.powerKw ?? 0)}
            tone={(runtime?.powerKw ?? 0) > 1 ? 'teal' : 'orange'}
          />
          <KvRow
            label="燃料消耗上限"
            value="2.0 /m 氘核燃料棒"
            tone="blue"
          />
        </div>
      ) : null}

      {/* Ray Receiver Dual-Mode & Graviton Lens Catalyst Controls */}
      {data.buildingId === 'ray_receiver' ? (() => {
        const receiverMode: ReceiverMode = data.receiverMode ?? 'power';
        const lensBuf = runtime?.inputBuffers.find((b) => b.handleId === 'in-0');
        const lensAmount = lensBuf?.amount ?? 0;
        const lensCapacity = lensBuf?.capacity ?? 10;
        const hasLens = lensAmount > 0.0001;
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
                  <span className="text-[9.5px] text-fg-muted">+15 MW</span>
                </AppButton>
                <AppButton
                  size="xs"
                  active={receiverMode === 'photon'}
                  disabled={isVisitor || !photonUnlocked}
                  title={
                    photonUnlocked
                      ? '切换为临界光子凝聚模式 (6 光子/m)'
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
                  <span className="text-[9.5px] text-fg-muted">6 光子/m</span>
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
                <StateTag tone={hasLens ? 'teal' : 'muted'}>
                  {hasLens ? '透镜催化 2.0x' : '常规接收 1.0x'}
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
                  ? '透镜催化 2.0x (+30MW / 12光子/m，消耗 0.10/m 引力透镜)'
                  : '常规接收 1.0x（可选输入引力透镜触发 2.0x 催化，无透镜不报缺料）'}
              </p>
            </div>

            <div className="space-y-1 rounded-[3px] border border-subtle bg-panel p-2">
              {receiverMode === 'photon' ? (
                <>
                  <KvRow
                    label="临界光子产出"
                    value={`${(runtime?.throughputPerMin ?? 0).toFixed(1)} /m`}
                    tone="orange"
                  />
                  <KvRow
                    label="轨道功率需求"
                    value={hasLens ? '120.00 MW (2.0x)' : '60.00 MW (1.0x)'}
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
                    label="发电上限 (80%效)"
                    value={hasLens ? '+30.00 MW (2.0x)' : '+15.00 MW (1.0x)'}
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
        return (
          <div className="space-y-1.5 rounded-[3px] border border-amber/50 bg-panel p-2 tabular-nums">
            <div className="flex items-center justify-between text-[11px] font-semibold text-amber">
              <span className="inline-flex items-center gap-1">
                <Flame className="h-3.5 w-3.5 text-danger" />
                <span>人造恒星湮灭反应堆</span>
              </span>
              <StateTag tone="orange">+72.00 MW</StateTag>
            </div>
            <KvRow
              label="实时并网出力"
              value={formatPower(runtime?.powerKw ?? 0)}
              tone={(runtime?.powerKw ?? 0) > 1 ? 'teal' : 'orange'}
            />
            <KvRow
              label="满载燃料消耗"
              value="1.0 /min 反物质燃料棒"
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
            <StateTag tone="orange">5 枚/m</StateTag>
          </div>
          <KvRow
            label="实时发射速率"
            value={`${(runtime?.throughputPerMin ?? 0).toFixed(1)} 枚/m`}
            tone="orange"
          />
          <KvRow
            label="单箭壳体收益"
            value="+96 kW · +20 壳帆容量"
            tone="purple"
          />
        </div>
      ) : null}

      {/* Matrix Lab Research Mode: 6-Color Matrix Buffer Slots (matrix_lab & matrix_lab_mk2) */}
      {isMatrixLab && data.labMode === 'research' ? (() => {
        const activeTech = activeTechId ? TECH_BY_ID[activeTechId] : null;
        const requiredSpecs = activeTech
          ? getRequiredTechMatrices(activeTech)
          : [];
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
                上传 {Math.round(20 * buildingDef.speedMultiplier * data.stackCount)}/m
              </span>
            </div>

            <KvRow
              label="当前课题"
              value={activeTech ? `[${activeTech.code}] ${activeTech.name}` : '未选定课题'}
              tone={activeTech ? 'blue' : 'muted'}
            />

            <div className="space-y-1.5 border-t border-subtle pt-1.5">
              {RESEARCH_MATRIX_PORTS.map((port) => {
                const buf = runtime?.inputBuffers.find(
                  (b) => b.handleId === port.handleId,
                );
                const amount = buf?.amount ?? 0;
                const capacity = buf?.capacity ?? 20;
                const item = ITEMS_BY_ID[port.itemId];
                const reqInfo = requiredInfoByItem.get(port.itemId);
                const isRequired = Boolean(reqInfo);
                const isMissing = isRequired && missingSet.has(port.itemId);

                return (
                  <div
                    key={port.handleId}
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
                          [{port.handleId}] {port.shortLabel}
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
              原版同步规则：必需各色矩阵须经左侧传送带端子同时供货，按剩余成本配比同步扣减；缺任一色将停机等待。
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
      {data.buildingId !== 'ore_vein' ? (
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
        {data.buildingId === 'storage_mk1' ||
        data.buildingId === 'storage_mk2' ||
        data.buildingId === 'fluid_tank' ? (
          <KvRow
            label="已用格位"
            value={`${runtime?.storageUsedSlots ?? 0} / ${
              runtime?.storageSlotLimit ??
              getStorageSlotsPerStack(data.buildingId) * data.stackCount
            } 格`}
            tone="blue"
          />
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
  const unlockedTechIds = useRuntimeStore((s) => s.global.unlockedTechIds);
  const isVisitor = useAuthStore((s) => s.visitorMode.active);

  const currentTier: BeltTier = data?.beltTier ?? 1;
  const maxUnlockedTier = getMaxBeltTier(unlockedTechIds);
  const item = runtime?.itemId ? ITEMS_BY_ID[runtime.itemId] : null;
  const isVeinCoupling = data?.isVeinCoupling === true;
  const isUnderground = data?.isUnderground === true;
  const segments = Math.max(1, data?.billedSegments ?? 1);
  const currentSpec = BELT_SPECS[currentTier];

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
              : `${(runtime?.flowRatePerMin ?? 0).toFixed(1)} / ${currentSpec.ratePerMin} /m`
          }
          tone={runtime?.blocked ? 'red' : 'teal'}
        />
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
  const workerConnected = useRuntimeStore((s) => s.workerConnected);
  const global = useRuntimeStore((s) => s.global);
  const nodesById = useRuntimeStore((s) => s.nodesById);

  const selectedNodeId = useGraphStore((s) => s.selectedNodeId);
  const selectedEdgeId = useGraphStore((s) => s.selectedEdgeId);
  const setSelectedNodeId = useGraphStore((s) => s.setSelectedNodeId);
  const activeBoardId = useGraphStore((s) => s.activeBoardId);
  const activeBoard = useGraphStore((s) =>
    s.boards.find((b) => b.id === s.activeBoardId),
  );
  const activeGraph = useGraphStore((s) => s.graphs[s.activeBoardId]);

  const selectedNode = selectedNodeId
    ? activeGraph?.nodes.find((n) => n.id === selectedNodeId)
    : undefined;
  const selectedEdge = selectedEdgeId
    ? activeGraph?.edges.find((e) => e.id === selectedEdgeId)
    : undefined;

  const bottlenecks = useMemo(() => {
    if (!activeGraph) return [];
    return activeGraph.nodes
      .filter((n) => {
        const st = nodesById[n.id]?.status;
        return st === 'BLOCKED' || st === 'STARVED' || st === 'LOW_PWR';
      })
      .slice(0, 5);
  }, [activeGraph, nodesById]);

  const satPct = Math.round(global.powerSatisfaction * 100);
  const boardPower = global.boardsPower?.[activeBoardId];
  const solarPct = Math.round((activeBoard?.solarMultiplier ?? 1) * 100);
  const dysonStructurePoints = Math.floor(global.dysonStructurePoints ?? 0);
  const dysonCellSails = Math.floor(global.dysonCellSails ?? 0);
  const dysonSolarSails = Math.floor(global.dysonSolarSails ?? 0);

  return (
    <aside className="flex h-full w-[306px] shrink-0 flex-col gap-3 overflow-y-auto border-l border-subtle bg-panel p-3">
      {/* Module 1: Dyson Shell & Swarm Telemetry */}
      <ModuleBox
        title="DYSON SHELL // 戴森球遥测"
        status={
          <StateTag
            tone={
              dysonStructurePoints > 0
                ? 'purple'
                : dysonSolarSails > 0
                  ? 'orange'
                  : workerConnected
                    ? 'teal'
                    : 'red'
            }
          >
            {dysonStructurePoints > 0
              ? 'SHELL'
              : dysonSolarSails > 0
                ? 'SWARM'
                : workerConnected
                  ? 'ONLINE'
                  : 'INIT'}
          </StateTag>
        }
      >
        <div className="flex items-center gap-2.5">
          <DysonSphereCanvas />
          <div className="min-w-0 flex-1 space-y-1.5">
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
              label="戴森总功率"
              value={`${(global.dysonOrbitPowerKw / 1000).toFixed(2)} MW`}
              tone="teal"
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
  );
}
