import { Flame, Lock, Orbit, Sparkles, Sun } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AppButton,
  AppDialog,
  AppSwitch,
  AppTooltip,
  KvRow,
  ModuleBox,
  NumberStepper,
  SegmentedBar,
  StateTag,
} from '@/components/ui';
import {
  BLUE_GIANT_BOARD_ID,
  LAVA_ACID_BOARD_ID,
  getStarSystemForBoard,
} from '@/data/starterPlanet';
import { cn } from '@/lib/cn';
import { updateDysonSphereConfig } from '@/services/factoryActions';
import { useAuthStore, useGraphStore, useRuntimeStore } from '@/stores';
import type {
  DysonShellLayerConfig,
  SemanticTone,
  StarSystemId,
} from '@/types';

export interface DysonSphereDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialStarSystem?: StarSystemId;
}

interface StarSystemDysonMeta {
  id: StarSystemId;
  code: string;
  name: string;
  starType: string;
  luminosity: number;
  tone: SemanticTone;
  unlockHint: string;
}

const STAR_SYSTEM_DYSON_LIST: readonly StarSystemDysonMeta[] = [
  {
    id: 'home',
    code: 'HOME',
    name: '母恒星系',
    starType: 'G型黄矮星',
    luminosity: 1.0,
    tone: 'teal',
    unlockHint: '默认解锁',
  },
  {
    id: 'volcanic',
    code: 'VOLC',
    name: '熔岩恒星系',
    starType: '炽热恒星',
    luminosity: 1.35,
    tone: 'orange',
    unlockHint: '需解锁 [T33] 空间翘曲与熔岩硫酸星系 ([05] 熔岩硫酸星)',
  },
  {
    id: 'blue_giant',
    code: 'BLUE',
    name: 'O型蓝巨星系',
    starType: '高光度蓝巨星',
    luminosity: 2.4,
    tone: 'blue',
    unlockHint: '需解锁 [T36] 蓝巨星深空远征与单极磁学 ([06] 蓝巨星极磁伴星)',
  },
] as const;

interface CssCanvasColors {
  teal: string;
  tealSoft: string;
  blue: string;
  blueSoft: string;
  orange: string;
  orangeSoft: string;
  purple: string;
  purpleSoft: string;
  borderSubtle: string;
  borderStrong: string;
  fgMuted: string;
}

function readCssCanvasColors(): CssCanvasColors {
  const styles = getComputedStyle(document.documentElement);
  const read = (token: string) => styles.getPropertyValue(token).trim();
  return {
    teal: read('--accent-teal'),
    tealSoft: read('--accent-teal-soft'),
    blue: read('--accent-blue'),
    blueSoft: read('--accent-blue-soft'),
    orange: read('--accent-orange'),
    orangeSoft: read('--accent-orange-soft'),
    purple: read('--accent-purple'),
    purpleSoft: read('--accent-purple-soft'),
    borderSubtle: read('--border-subtle'),
    borderStrong: read('--border-strong'),
    fgMuted: read('--fg-muted'),
  };
}

function formatMw(kw: number): string {
  return `${(kw / 1000).toFixed(2)} MW`;
}

function projectOrbitPoint(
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

  // Tilt ring around X/Z plane by inclination
  const yInc = x0 * Math.sin(inclinationRad);
  const xInc = x0 * Math.cos(inclinationRad);

  // Rotate around Y axis
  const cosY = Math.cos(rotY);
  const sinY = Math.sin(rotY);
  const x1 = xInc * cosY + z0 * sinY;
  const z1 = -xInc * sinY + z0 * cosY;

  // Isometric camera tilt around X axis
  const cosT = Math.cos(tiltX);
  const sinT = Math.sin(tiltX);
  const y2 = yInc * cosT - z1 * sinT;
  const z2 = yInc * sinT + z1 * cosT;

  return { x: cx + x1, y: cy + y2, z: z2 };
}

function DysonPreviewCanvas({
  size = 200,
  starSystem,
}: {
  size?: number;
  starSystem: StarSystemId;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    canvas.style.width = `${size}px`;
    canvas.style.height = `${size}px`;

    let rafId = 0;
    let angle = 0;
    let last = performance.now();

    const draw = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;

      const runtime = useRuntimeStore.getState();
      if (runtime.speed > 0) {
        angle += dt * 0.55 * Math.min(runtime.speed, 4);
      }

      const colors = readCssCanvasColors();
      const sysState = runtime.global.dysonBySystem?.[starSystem];
      const layers = sysState?.layers ?? runtime.global.dysonLayers ?? [];
      const enabledLayers = layers.filter((l) => l.enabled);
      const isBlueGiant = starSystem === 'blue_giant';
      const isVolcanic = starSystem === 'volcanic';
      const sails = sysState?.solarSails ?? 0;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size, size);

      const cx = size / 2;
      const cy = size / 2;
      const starR = size * 0.115;

      // Subtle CAD outer coordinate rings & crosshairs
      ctx.strokeStyle = colors.borderSubtle;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(8, cy);
      ctx.lineTo(size - 8, cy);
      ctx.moveTo(cx, 8);
      ctx.lineTo(cx, size - 8);
      ctx.stroke();

      ctx.setLineDash([2, 4]);
      ctx.beginPath();
      ctx.arc(cx, cy, size * 0.44, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Central Star: Blue Giant O-type cross starflare vs Volcanic hot star vs G-type wireframe
      const starColor = isBlueGiant
        ? colors.blue
        : isVolcanic
          ? colors.orange
          : colors.teal;
      const starSoft = isBlueGiant
        ? colors.blueSoft
        : isVolcanic
          ? colors.orangeSoft
          : colors.tealSoft;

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
      ctx.lineWidth = isBlueGiant ? 1.3 : isVolcanic ? 1.15 : 1;
      ctx.beginPath();
      ctx.arc(cx, cy, starR, 0, Math.PI * 2);
      ctx.stroke();

      for (let i = 0; i < 3; i++) {
        const rx = Math.abs(Math.cos(angle * 0.9 + i * 1.05)) * starR;
        ctx.beginPath();
        ctx.ellipse(cx, cy, Math.max(2, rx), starR, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      if (isBlueGiant || isVolcanic) {
        const flareLen = isBlueGiant ? starR * 2.15 : starR * 1.65;
        const diagLen = isBlueGiant ? starR * 1.15 : starR * 0.85;
        ctx.strokeStyle = starColor;
        ctx.lineWidth = isBlueGiant ? 1.6 : 1.25;
        ctx.beginPath();
        ctx.moveTo(cx - flareLen, cy);
        ctx.lineTo(cx + flareLen, cy);
        ctx.moveTo(cx, cy - flareLen);
        ctx.lineTo(cx, cy + flareLen);
        ctx.stroke();

        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx - diagLen, cy - diagLen);
        ctx.lineTo(cx + diagLen, cy + diagLen);
        ctx.moveTo(cx - diagLen, cy + diagLen);
        ctx.lineTo(cx + diagLen, cy - diagLen);
        ctx.stroke();
      }

      // Render 1~4 enabled Dyson Shell layers by orbitRadiusAu and inclinationDeg
      const layerPalette = [
        colors.purple,
        colors.teal,
        colors.blue,
        colors.orange,
      ];
      const layerSoftPalette = [
        colors.purpleSoft,
        colors.tealSoft,
        colors.blueSoft,
        colors.orangeSoft,
      ];

      const minR = size * 0.21;
      const maxR = size * 0.43;
      const tiltX = 0.42;

      for (const layer of enabledLayers) {
        const normAu = Math.max(0, Math.min(1, (layer.orbitRadiusAu - 0.5) / 1.9));
        const r = minR + normAu * (maxR - minR);
        const incRad = (layer.inclinationDeg * Math.PI) / 180;
        const dir = layer.layerIndex % 2 === 1 ? 1 : -1;
        const rotY = angle * (0.45 + (5 - layer.layerIndex) * 0.14) * dir;
        const ringColor = layerPalette[(layer.layerIndex - 1) % layerPalette.length];
        const ringSoft =
          layerSoftPalette[(layer.layerIndex - 1) % layerSoftPalette.length];

        const structProgress = Math.max(
          0,
          Math.min(
            1,
            layer.targetStructurePoints > 0
              ? layer.structurePoints / layer.targetStructurePoints
              : 0,
          ),
        );
        const cellCap = Math.max(1, layer.structurePoints * 20);
        const cellFill = Math.max(0, Math.min(1, layer.cellPoints / cellCap));

        const segments = 40;
        // Back & front half of wireframe orbital band
        for (let s = 0; s < segments; s++) {
          const t0 = (s / segments) * Math.PI * 2;
          const t1 = ((s + 1) / segments) * Math.PI * 2;
          const p0 = projectOrbitPoint(t0, r, incRad, rotY, tiltX, cx, cy);
          const p1 = projectOrbitPoint(t1, r, incRad, rotY, tiltX, cx, cy);
          const avgZ = (p0.z + p1.z) * 0.5;
          const isFront = avgZ >= 0;

          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.globalAlpha = isFront ? 0.92 : 0.28;
          ctx.strokeStyle = ringColor;
          ctx.lineWidth = isFront ? 1.5 : 0.9;
          ctx.stroke();
        }

        // Secondary latitude ring to suggest a 3D geodesic shell band
        const bandOffset = 0.22;
        ctx.globalAlpha = 0.45;
        ctx.strokeStyle = ringColor;
        ctx.lineWidth = 0.75;
        ctx.beginPath();
        for (let s = 0; s <= segments; s++) {
          const t = (s / segments) * Math.PI * 2;
          const p = projectOrbitPoint(
            t,
            r * Math.cos(bandOffset),
            incRad + bandOffset * 0.55,
            rotY * 0.85,
            tiltX,
            cx,
            cy,
          );
          if (s === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        }
        ctx.stroke();

        // Built structure node markers around the ring
        const maxMarkers = 14;
        const builtMarkers =
          layer.structurePoints > 0
            ? Math.max(2, Math.round(maxMarkers * Math.max(0.18, structProgress)))
            : 0;
        const filledMarkers = Math.round(builtMarkers * cellFill);
        for (let m = 0; m < builtMarkers; m++) {
          const t = (m / maxMarkers) * Math.PI * 2;
          const pt = projectOrbitPoint(t, r, incRad, rotY, tiltX, cx, cy);
          if (pt.z < -r * 0.25) continue;
          ctx.globalAlpha = pt.z >= 0 ? 0.95 : 0.45;
          ctx.fillStyle = m < filledMarkers ? colors.teal : ringColor;
          ctx.fillRect(pt.x - 2, pt.y - 2, 4, 4);
          if (m < filledMarkers) {
            ctx.fillStyle = ringSoft;
            ctx.fillRect(pt.x - 3.5, pt.y - 3.5, 7, 7);
          }
        }
      }

      ctx.globalAlpha = 1;

      // Orbiting free solar sail particles
      if (sails > 0) {
        const dotCount = Math.min(72, Math.max(6, Math.ceil(Math.sqrt(sails) * 1.6)));
        const swarmR = size * 0.46;
        ctx.fillStyle = colors.orange;
        for (let i = 0; i < dotCount; i++) {
          const ring = i % 2;
          const t = angle * (ring === 0 ? 1.35 : -0.95) + (i * Math.PI * 2) / dotCount;
          const inc = ring === 0 ? 0.28 : -0.4;
          const p = projectOrbitPoint(t, swarmR, inc, angle * 0.2, tiltX, cx, cy);
          ctx.globalAlpha = p.z >= 0 ? 0.95 : 0.38;
          ctx.fillRect(p.x - 1.4, p.y - 1.4, 2.8, 2.8);
        }
        ctx.globalAlpha = 1;
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [size, starSystem]);

  return (
    <canvas
      ref={canvasRef}
      aria-label="多层戴森球壳 3D 线框轨道预览"
      className="mx-auto block shrink-0"
      style={{ width: size, height: size }}
    />
  );
}

export function DysonSphereDialog({
  open,
  onOpenChange,
  initialStarSystem,
}: DysonSphereDialogProps) {
  const global = useRuntimeStore((s) => s.global);
  const boards = useGraphStore((s) => s.boards);
  const activeBoardId = useGraphStore((s) => s.activeBoardId);
  const isVisitor = useAuthStore((s) => s.visitorMode.active);

  const activeBoardSystem = useMemo(
    () => getStarSystemForBoard(activeBoardId, boards),
    [activeBoardId, boards],
  );
  const [selectedStarSystem, setSelectedStarSystem] = useState<StarSystemId>(
    initialStarSystem ?? activeBoardSystem,
  );

  useEffect(() => {
    if (open) {
      setSelectedStarSystem(initialStarSystem ?? activeBoardSystem);
    }
  }, [open, initialStarSystem, activeBoardSystem]);

  const hasVolcanic = useMemo(
    () =>
      global.unlockedTechIds.includes('space_warper_systems') ||
      boards.some((b) => b.id === LAVA_ACID_BOARD_ID),
    [boards, global.unlockedTechIds],
  );
  const hasBlueGiant = useMemo(
    () =>
      global.unlockedTechIds.includes('deep_space_expedition') ||
      boards.some((b) => b.id === BLUE_GIANT_BOARD_ID),
    [boards, global.unlockedTechIds],
  );

  const isSystemUnlocked = (sysId: StarSystemId): boolean => {
    if (sysId === 'home') return true;
    if (sysId === 'volcanic') return hasVolcanic;
    return hasBlueGiant;
  };

  const selectedMeta =
    STAR_SYSTEM_DYSON_LIST.find((s) => s.id === selectedStarSystem) ??
    STAR_SYSTEM_DYSON_LIST[0];
  const selectedUnlocked = isSystemUnlocked(selectedStarSystem);
  const selectedDyson = global.dysonBySystem?.[selectedStarSystem];
  const layers = selectedDyson?.layers ?? global.dysonLayers ?? [];
  const enabledCount = useMemo(
    () => layers.filter((l) => l.enabled).length,
    [layers],
  );

  const luminosity = selectedDyson?.luminosityMultiplier ?? selectedMeta.luminosity;
  const totalStructure = Math.floor(selectedDyson?.structurePoints ?? 0);
  const totalCellSails = Math.floor(selectedDyson?.cellSails ?? 0);
  const freeSails = Math.floor(selectedDyson?.solarSails ?? 0);
  const absorbRate = selectedDyson?.absorbRatePerMin ?? 7.5;
  const orbitPowerKw = selectedDyson?.orbitPowerKw ?? 0;
  const allSystemsOrbitPowerKw = useMemo(() => {
    const bySys = global.dysonBySystem;
    if (!bySys) return global.dysonOrbitPowerKw;
    return (
      (bySys.home?.orbitPowerKw ?? 0) +
      (bySys.volcanic?.orbitPowerKw ?? 0) +
      (bySys.blue_giant?.orbitPowerKw ?? 0)
    );
  }, [global.dysonBySystem, global.dysonOrbitPowerKw]);
  const rayEffPct = ((global.rayTransmissionEfficiency ?? 0.8) * 100).toFixed(1);
  const canEditSelected = !isVisitor && selectedUnlocked;

  const handleUpdateLayer = (
    layerIndex: DysonShellLayerConfig['layerIndex'],
    patch: Partial<DysonShellLayerConfig>,
  ) => {
    if (!canEditSelected) return;
    const nextLayers = layers.map((layer) =>
      layer.layerIndex === layerIndex ? { ...layer, ...patch } : layer,
    );
    if (!nextLayers.some((l) => l.enabled)) return;
    updateDysonSphereConfig(nextLayers, luminosity, selectedStarSystem);
  };

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title="DYSON SPHERE"
      subtitle="三恒星系独立戴森球轨道规划与遥测"
      description="母恒星系 (1.00×)、熔岩恒星系 (1.35×) 与 O型蓝巨星系 (2.40×) 各自拥有独立戴森球与 4 层异倾角壳面轨道。各星球上的弹射器、垂直发射井与射线接收站严格归属其所在恒星系。"
      size="xl"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums">
          <span className="text-fg-muted">
            当前星系{' '}
            <strong
              className={
                selectedMeta.tone === 'blue'
                  ? 'text-sky'
                  : selectedMeta.tone === 'orange'
                    ? 'text-amber'
                    : 'text-teal'
              }
            >
              [{selectedMeta.code}] {selectedMeta.name} (×{luminosity.toFixed(2)})
            </strong>{' '}
            · 已启用 <strong className="text-teal">{enabledCount}/4</strong> 层 · 本系发电{' '}
            <strong className="text-teal">{formatMw(orbitPowerKw)}</strong> · 三系总计{' '}
            <strong className="text-quantum">{formatMw(allSystemsOrbitPowerKw)}</strong>
          </span>
          <AppButton size="sm" onClick={() => onOpenChange(false)}>
            关闭
          </AppButton>
        </div>
      }
    >
      <div className="space-y-3.5">
        {/* Top Row: Three Independent Star Systems Switcher */}
        <ModuleBox
          title="STAR SYSTEMS // 三恒星系独立戴森球"
          status={
            <StateTag tone={selectedMeta.tone}>
              {selectedMeta.code} {luminosity.toFixed(2)}×
            </StateTag>
          }
        >
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {STAR_SYSTEM_DYSON_LIST.map((sys) => {
              const unlocked = isSystemUnlocked(sys.id);
              const isSelected = selectedStarSystem === sys.id;
              const isCurrentPlanetSys = activeBoardSystem === sys.id;
              const sysState = global.dysonBySystem?.[sys.id];
              const sysLum = sysState?.luminosityMultiplier ?? sys.luminosity;
              const sysPowerKw = sysState?.orbitPowerKw ?? 0;

              return (
                <AppTooltip
                  key={sys.id}
                  content={
                    unlocked
                      ? `切换查看并规划 [${sys.code}] ${sys.name}（${sys.starType}，${sysLum.toFixed(2)}× 光度，当前轨道发电 ${formatMw(sysPowerKw)}）。`
                      : `尚未解锁：${sys.unlockHint}。`
                  }
                  side="top"
                >
                  <span className="block w-full">
                    <AppButton
                      size="md"
                      active={isSelected}
                      onClick={() => setSelectedStarSystem(sys.id)}
                      className={cn(
                        'h-auto w-full justify-between px-2.5 py-2 text-left',
                        !unlocked && 'opacity-75',
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        {!unlocked ? (
                          <Lock className="h-4 w-4 shrink-0 text-fg-muted" />
                        ) : sys.id === 'blue_giant' ? (
                          <Sparkles className="h-4 w-4 shrink-0 text-sky" />
                        ) : sys.id === 'volcanic' ? (
                          <Flame className="h-4 w-4 shrink-0 text-amber" />
                        ) : (
                          <Sun className="h-4 w-4 shrink-0 text-teal" />
                        )}
                        <span className="min-w-0">
                          <span className="flex items-center gap-1 text-[11.5px] font-bold text-fg-primary">
                            <span className="truncate">
                              [{sys.code}] {sys.name}
                            </span>
                            {isCurrentPlanetSys ? (
                              <span className="shrink-0 rounded-[2px] border border-teal/50 bg-teal-soft px-1 text-[9px] font-bold text-teal">
                                当前
                              </span>
                            ) : null}
                          </span>
                          <span className="block truncate text-[10px] text-fg-muted tabular-nums">
                            {unlocked
                              ? `${sys.starType} · ${formatMw(sysPowerKw)}`
                              : sys.id === 'volcanic'
                                ? '需解锁 T33 ([05] 熔岩星)'
                                : '需解锁 T36 ([06] 蓝巨星)'}
                          </span>
                        </span>
                      </span>
                      <StateTag
                        tone={!unlocked ? 'muted' : isSelected ? sys.tone : 'muted'}
                        bordered={isSelected}
                      >
                        {unlocked ? `${sysLum.toFixed(2)}×` : 'LOCK'}
                      </StateTag>
                    </AppButton>
                  </span>
                </AppTooltip>
              );
            })}
          </div>

          {!selectedUnlocked ? (
            <div className="mt-2 flex items-center gap-1.5 rounded-[3px] border border-amber/50 bg-amber-soft px-2.5 py-1.5 text-[11px] font-semibold text-amber">
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span>
                [{selectedMeta.code}] {selectedMeta.name}尚未解锁（{selectedMeta.unlockHint}），当前仅可预览，解锁后即可规划壳层轨道与部署发射设施。
              </span>
            </div>
          ) : null}
        </ModuleBox>

        {/* Main Split Layout: Left Preview + Telemetry | Right 4 Shell Layers */}
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-[276px_minmax(0,1fr)]">
          {/* Left Column: 200x200 CAD Canvas + Star System Core Telemetry */}
          <div className="space-y-3">
            <ModuleBox
              title={`CAD PREVIEW // ${selectedMeta.code} 轨道视图`}
              status={
                <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-sky tabular-nums">
                  <Orbit className="h-3 w-3" />
                  <span>{enabledCount} LAYERS</span>
                </span>
              }
            >
              <div className="rounded-[3px] border border-subtle bg-base p-2">
                <DysonPreviewCanvas size={200} starSystem={selectedStarSystem} />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-fg-muted">
                <span>多倾角实时旋转轨道</span>
                <span
                  className={
                    selectedMeta.tone === 'blue'
                      ? 'font-semibold text-sky'
                      : selectedMeta.tone === 'orange'
                        ? 'font-semibold text-amber'
                        : 'text-teal'
                  }
                >
                  {selectedMeta.id === 'blue_giant'
                    ? '✦ O型蓝巨星核心'
                    : selectedMeta.id === 'volcanic'
                      ? '✦ 熔岩炽热恒星核心'
                      : '● G型黄矮星核心'}
                </span>
              </div>
            </ModuleBox>

            <ModuleBox
              title={`ORBIT TELEMETRY // ${selectedMeta.name}`}
              status={
                <StateTag tone={selectedUnlocked ? selectedMeta.tone : 'muted'}>
                  {selectedUnlocked ? 'LIVE' : 'LOCKED'}
                </StateTag>
              }
            >
              <div className="space-y-1.5">
                <KvRow
                  label="本系轨道发电"
                  value={formatMw(orbitPowerKw)}
                  tone="teal"
                />
                <KvRow
                  label="本系恒星光度"
                  value={`×${luminosity.toFixed(2)} (${selectedMeta.starType})`}
                  tone={selectedMeta.tone}
                />
                <KvRow
                  label="全星系射线接收"
                  value={formatMw(global.rayReceivedKw)}
                  tone="blue"
                />
                <KvRow
                  label="射线传输效率"
                  value={`${rayEffPct}%`}
                  tone="purple"
                />
                <KvRow
                  label="本系动态吸帆速率"
                  value={`${absorbRate.toFixed(1)} /m`}
                  tone="orange"
                />
                <div className="rounded-[2px] border border-subtle bg-panel px-2 py-1 text-[10px] text-fg-muted tabular-nums">
                  公式：7.5 + 0.075 × {totalStructure.toLocaleString()} 结构点 ={' '}
                  <strong className="text-amber">
                    {(7.5 + 0.075 * totalStructure).toFixed(1)} /m
                  </strong>
                </div>
                <div className="space-y-1 border-t border-subtle pt-1.5">
                  <KvRow
                    label="游离太阳帆 (戴森云)"
                    value={`${freeSails.toLocaleString()} 帆`}
                    tone="orange"
                  />
                  <KvRow
                    label="永久壳面结构点"
                    value={`${totalStructure.toLocaleString()} 点`}
                    tone="purple"
                  />
                  <KvRow
                    label="永久壳帆 (不衰减)"
                    value={`${totalCellSails.toLocaleString()} / ${(totalStructure * 20).toLocaleString()}`}
                    tone="teal"
                  />
                </div>
              </div>
            </ModuleBox>
          </div>

          {/* Right Column: 4-Layer Shell Configuration (SHELL 01 ~ SHELL 04) */}
          <ModuleBox
            title={`SHELL LAYERS // ${selectedMeta.name} 4 层壳面`}
            status={
              <span className="text-[10.5px] text-fg-muted tabular-nums">
                SHELL 01 ~ 04
              </span>
            }
          >
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
              {layers.map((layer) => {
                const isLastEnabled = layer.enabled && enabledCount <= 1;
                const structRatio =
                  layer.targetStructurePoints > 0
                    ? Math.min(1, layer.structurePoints / layer.targetStructurePoints)
                    : 0;
                const structPct = Math.round(structRatio * 100);
                const cellCap = Math.floor(layer.structurePoints) * 20;
                const layerPowerKw =
                  (layer.structurePoints * 96 + layer.cellPoints * 36) * luminosity;

                return (
                  <div
                    key={layer.layerIndex}
                    className={cn(
                      'space-y-2 rounded-[4px] border border-l-2 bg-panel p-2.5 transition-colors',
                      layer.enabled && selectedUnlocked
                        ? 'border-subtle border-l-quantum'
                        : 'border-subtle border-l-strong opacity-75',
                    )}
                  >
                    {/* Layer Header */}
                    <div className="flex items-center justify-between gap-2 border-b border-subtle pb-1.5">
                      <div className="flex items-center gap-1.5">
                        <span className="rounded-[2px] border border-subtle bg-cell px-1.5 py-[1px] text-[10.5px] font-bold text-fg-primary tabular-nums">
                          SHELL 0{layer.layerIndex}
                        </span>
                        <StateTag tone={layer.enabled ? 'purple' : 'muted'}>
                          {layer.enabled ? `${structPct}%` : 'OFF'}
                        </StateTag>
                      </div>
                      <AppTooltip
                        content={
                          !selectedUnlocked
                            ? selectedMeta.unlockHint
                            : isLastEnabled
                              ? '至少保留 1 层启用轨道，不可全部关闭'
                              : layer.enabled
                                ? '停用此壳层（已建结构保留，不再分配新火箭）'
                                : '启用此壳层以接收发射井火箭与吸帆'
                        }
                        side="top"
                      >
                        <span>
                          <AppSwitch
                            checked={layer.enabled}
                            disabled={!canEditSelected || isLastEnabled}
                            onCheckedChange={(checked) =>
                              handleUpdateLayer(layer.layerIndex, {
                                enabled: checked,
                              })
                            }
                            label={layer.enabled ? 'ON' : 'OFF'}
                          />
                        </span>
                      </AppTooltip>
                    </div>

                    {/* Layer Orbital Parameter Steppers */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] text-fg-secondary">
                          轨道半径 (AU)
                        </span>
                        <NumberStepper
                          value={Number(layer.orbitRadiusAu.toFixed(2))}
                          min={0.5}
                          max={2.4}
                          step={0.1}
                          prefix=""
                          suffix="AU"
                          disabled={!canEditSelected}
                          onChange={(next) =>
                            handleUpdateLayer(layer.layerIndex, {
                              orbitRadiusAu: Math.round(next * 100) / 100,
                            })
                          }
                        />
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] text-fg-secondary">
                          轨道倾角 (°)
                        </span>
                        <NumberStepper
                          value={Math.round(layer.inclinationDeg)}
                          min={-75}
                          max={75}
                          step={5}
                          prefix=""
                          suffix="°"
                          disabled={!canEditSelected}
                          onChange={(next) =>
                            handleUpdateLayer(layer.layerIndex, {
                              inclinationDeg: Math.round(next),
                            })
                          }
                        />
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] text-fg-secondary">
                          结构点配额
                        </span>
                        <NumberStepper
                          value={Math.round(layer.targetStructurePoints)}
                          min={200}
                          max={50000}
                          step={200}
                          prefix=""
                          suffix=""
                          disabled={!canEditSelected}
                          onChange={(next) =>
                            handleUpdateLayer(layer.layerIndex, {
                              targetStructurePoints: Math.round(next),
                            })
                          }
                        />
                      </div>
                    </div>

                    {/* Layer Build & Cell Sail Progress */}
                    <div className="space-y-1 border-t border-subtle pt-1.5">
                      <KvRow
                        label="结构进度"
                        value={`${Math.floor(layer.structurePoints).toLocaleString()} / ${layer.targetStructurePoints.toLocaleString()}`}
                        tone={structRatio >= 1 ? 'teal' : 'purple'}
                      />
                      <SegmentedBar
                        value={structRatio}
                        tone={
                          !layer.enabled
                            ? 'muted'
                            : structRatio >= 1
                              ? 'teal'
                              : 'purple'
                        }
                      />
                      <KvRow
                        label="永久嵌帆量"
                        value={`${Math.floor(layer.cellPoints).toLocaleString()} / ${cellCap.toLocaleString()}`}
                        tone="blue"
                      />
                      <KvRow
                        label="本层发电"
                        value={formatMw(layerPowerKw)}
                        tone={layerPowerKw > 0 ? 'teal' : 'muted'}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </ModuleBox>
        </div>
      </div>
    </AppDialog>
  );
}
