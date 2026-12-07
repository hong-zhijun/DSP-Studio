import { Orbit } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AppButton,
  AppDrawer,
  KvRow,
  ModuleBox,
  SegmentedBar,
  StateTag,
} from '@/components/ui';
import { getStarSystemForBoard } from '@/data/starterPlanet';
import {
  useGraphStore,
  usePreferencesStore,
  useRuntimeStore,
} from '@/stores';
import { getCanvasPalette } from '@/styles/canvasPalette';
import type { SemanticTone, StarSystemId } from '@/types';
import { DysonSphereDialog } from './DysonSphereDialog';

export interface EnergyStatusDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const STAR_SYSTEM_BADGE: Record<
  StarSystemId,
  { label: string; tone: SemanticTone }
> = {
  home: { label: 'HOME 1.0×', tone: 'teal' },
  volcanic: { label: 'VOLC 1.35×', tone: 'orange' },
  blue_giant: { label: 'BLUE 2.4×', tone: 'blue' },
};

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
 * CAD Wireframe Multi-Layer Dyson Shell & Swarm Telemetry Canvas.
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

      const palette = getCanvasPalette(
        usePreferencesStore.getState().resolvedTheme,
      );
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

      // Central Star Core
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
        const normAu = Math.max(
          0,
          Math.min(1, (layer.orbitRadiusAu - 0.5) / 1.9),
        );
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

      if (sails > 0) {
        const visualDots = Math.min(
          48,
          Math.max(4, Math.ceil(Math.sqrt(sails) * 1.3)),
        );
        const swarmR = 49;
        ctx.fillStyle = palette.orange;
        for (let i = 0; i < visualDots; i++) {
          const ring = i % 2;
          const a =
            angle * (ring === 0 ? 1.5 : -1.1) +
            (i * Math.PI * 2) / visualDots;
          const inc = ring === 0 ? 0.25 : -0.35;
          const pt = projectLayerRingPoint(
            a,
            swarmR,
            inc,
            angle * 0.25,
            tiltX,
            cx,
            cy,
          );
          ctx.globalAlpha = pt.z >= 0 ? 0.92 : 0.35;
          ctx.fillRect(pt.x - 1.2, pt.y - 1.2, 2.4, 2.4);
        }
        ctx.globalAlpha = 1;
      } else if (!hasShell && enabledLayers.length === 0) {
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
    let width = 260;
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
      lastWidth = 0;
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

      ctx.strokeStyle = palette.borderSubtle;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, height * 0.5);
      ctx.lineTo(width, height * 0.5);
      ctx.stroke();

      if (history.length > 1) {
        const stepX = width / (history.length - 1);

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

export function EnergyStatusDrawer({
  open,
  onOpenChange,
}: EnergyStatusDrawerProps) {
  const [dysonDialogOpen, setDysonDialogOpen] = useState(false);

  const workerConnected = useRuntimeStore((s) => s.workerConnected);
  const global = useRuntimeStore((s) => s.global);
  const boards = useGraphStore((s) => s.boards);
  const activeBoardId = useGraphStore((s) => s.activeBoardId);

  const activeBoard = useMemo(
    () => boards.find((b) => b.id === activeBoardId),
    [boards, activeBoardId],
  );
  const currentStarSystem = useMemo(
    () => getStarSystemForBoard(activeBoardId, boards),
    [activeBoardId, boards],
  );
  const currentDyson = global.dysonBySystem?.[currentStarSystem];
  const starBadge = STAR_SYSTEM_BADGE[currentStarSystem];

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
      <AppDrawer
        open={open}
        onOpenChange={onOpenChange}
        title="ENERGY & DYSON"
        subtitle="戴森球与电网实时状态"
        side="right"
        widthClassName="w-[360px] max-w-[92vw]"
      >
        <div className="space-y-3">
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
                {activeBoard
                  ? `[${activeBoard.code}] ${activeBoard.name}`
                  : '当前星球'}
              </span>
              <StateTag
                tone={solarPct >= 120 ? 'orange' : solarPct < 90 ? 'blue' : 'teal'}
              >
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
        </div>
      </AppDrawer>

      <DysonSphereDialog
        open={dysonDialogOpen}
        onOpenChange={setDysonDialogOpen}
        initialStarSystem={currentStarSystem}
      />
    </>
  );
}
