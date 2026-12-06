import { useStoreApi, type InternalNode } from '@xyflow/react';
import { useEffect, useRef } from 'react';
import {
  buildBeltEdgeGeometry,
  buildManualBeltPreviewPoints,
  buildPolylineGeometryFromPoints,
  computeUndergroundLegGeometry,
  resolveHandlePosition,
  sampleGeometryAtDistance,
  waypointSignature,
  type PolylineGeometry,
} from '@/canvas/beltGeometry';
import { useCanvasInteractionStore } from '@/canvas/useCanvasInteractionStore';
import type { BeltTier } from '@/data/belts';
import { ITEMS_BY_ID, type ItemId } from '@/data/items';
import { isVeinCouplingBuildingPair } from '@/data/ports';
import {
  SORTER_SPECS,
  countEdgeSorters,
  type SorterTier,
} from '@/data/sorters';
import { useGraphStore, usePreferencesStore, useRuntimeStore } from '@/stores';
import { getCanvasPalette, type CanvasPalette } from '@/styles/canvasPalette';
import type {
  EngineeringEdgeData,
  FactoryNodeData,
  ProliferatorTier,
  ResolvedTheme,
  SemanticTone,
} from '@/types';

type DecodedIcon = ImageBitmap | HTMLImageElement;

// Singleton pre-decoded item icon bitmap cache (zero decode jank during rAF)
const itemIconCache = new Map<ItemId, DecodedIcon | 'loading' | 'failed'>();

function getPredecodedItemIcon(itemId: ItemId): DecodedIcon | null {
  const cached = itemIconCache.get(itemId);
  if (cached && cached !== 'loading' && cached !== 'failed') {
    return cached;
  }
  if (cached === 'loading' || cached === 'failed') {
    return null;
  }

  itemIconCache.set(itemId, 'loading');
  const img = new Image();
  img.decoding = 'async';
  img.src = `/icons/items/${itemId}.png`;
  img.onload = () => {
    if (typeof createImageBitmap === 'function') {
      createImageBitmap(img)
        .then((bmp) => {
          itemIconCache.set(itemId, bmp);
        })
        .catch(() => {
          itemIconCache.set(itemId, img);
        });
    } else {
      itemIconCache.set(itemId, img);
    }
  };
  img.onerror = () => {
    itemIconCache.set(itemId, 'failed');
  };
  return null;
}

function toneToColor(
  tone: SemanticTone | undefined,
  palette: CanvasPalette,
): string {
  switch (tone) {
    case 'blue':
      return palette.blue;
    case 'orange':
      return palette.orange;
    case 'red':
      return palette.red;
    case 'purple':
      return palette.purple;
    case 'muted':
      return palette.fgMuted;
    case 'teal':
    default:
      return palette.teal;
  }
}

interface SprayColorCache {
  theme: ResolvedTheme | null;
  colors: Record<1 | 2 | 3, string>;
}

function readSprayTierColors(
  theme: ResolvedTheme,
  palette: CanvasPalette,
  cache: SprayColorCache,
): Record<1 | 2 | 3, string> {
  if (cache.theme === theme) return cache.colors;
  const computed =
    typeof document !== 'undefined'
      ? getComputedStyle(document.documentElement)
      : null;
  const c1 = computed?.getPropertyValue('--accent-orange').trim() || palette.orange;
  const c2 = computed?.getPropertyValue('--accent-teal').trim() || palette.teal;
  const c3 = computed?.getPropertyValue('--accent-blue').trim() || palette.blue;
  cache.theme = theme;
  cache.colors = { 1: c1, 2: c2, 3: c3 };
  return cache.colors;
}

function drawStackedPulseSquare(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  itemColor: string,
  sprayColor: string | null,
  bedColor: string,
  stackLayers: 1 | 2 | 4,
  baseAlpha: number,
): void {
  if (stackLayers === 4) {
    // 3-tier compact stepped pulse stack representing x4 piled cargo stream
    ctx.fillStyle = itemColor;
    ctx.globalAlpha = baseAlpha * 0.38;
    ctx.fillRect(x - 1, y - 1, 5.5, 5.5);
    ctx.globalAlpha = baseAlpha * 0.68;
    ctx.fillRect(x - 2.5, y - 2.5, 5.5, 5.5);
    ctx.globalAlpha = baseAlpha;
    ctx.fillRect(x - 4, y - 4, 5.5, 5.5);

    ctx.lineWidth = 1;
    ctx.strokeStyle = sprayColor ?? bedColor;
    ctx.strokeRect(x - 4.25, y - 4.25, 6, 6);
    return;
  }

  if (stackLayers === 2) {
    // 2-tier staggered pulse stack (+2px, +2px auxiliary lower square)
    ctx.fillStyle = itemColor;
    ctx.globalAlpha = baseAlpha * 0.52;
    ctx.fillRect(x - 1, y - 1, 6, 6);
    ctx.globalAlpha = baseAlpha;
    ctx.fillRect(x - 3, y - 3, 6, 6);

    if (sprayColor) {
      ctx.lineWidth = 1;
      ctx.strokeStyle = sprayColor;
      ctx.strokeRect(x - 3.5, y - 3.5, 7, 7);
    } else {
      ctx.lineWidth = 0.75;
      ctx.strokeStyle = bedColor;
      ctx.strokeRect(x - 3, y - 3, 6, 6);
    }
    return;
  }

  // Standard 6x6 solid square pulse
  ctx.fillStyle = itemColor;
  ctx.globalAlpha = baseAlpha;
  ctx.fillRect(x - 3, y - 3, 6, 6);
  if (sprayColor) {
    ctx.lineWidth = 1;
    ctx.strokeStyle = sprayColor;
    ctx.strokeRect(x - 3.5, y - 3.5, 7, 7);
  }
}

function drawSorterCollar(
  ctx: CanvasRenderingContext2D,
  geom: PolylineGeometry,
  dist: number,
  clawColor: string,
  bottlenecked: boolean,
  palette: CanvasPalette,
): void {
  const pt = sampleGeometryAtDistance(geom, dist);
  ctx.save();
  ctx.translate(pt.x, pt.y);
  ctx.rotate(pt.angle);

  // Outer CAD mechanical jaw housing (square geometry)
  ctx.globalAlpha = 0.96;
  ctx.fillStyle = palette.beltTrayBg;
  ctx.fillRect(-4.5, -6.5, 9, 13);

  ctx.lineWidth = bottlenecked ? 1.6 : 1.25;
  ctx.strokeStyle = bottlenecked ? palette.orange : clawColor;
  ctx.strokeRect(-4.5, -6.5, 9, 13);

  // Twin side claw rails indicating sorter tier color
  ctx.fillStyle = clawColor;
  ctx.fillRect(-3, -6.5, 6, 2.4);
  ctx.fillRect(-3, 4.1, 6, 2.4);

  ctx.restore();
}

function getTierVisualStyle(
  tier: BeltTier,
  palette: CanvasPalette,
): { rail: string; arrow: string; speedPxPerSec: number } {
  switch (tier) {
    case 3:
      return {
        rail: palette.beltRailMk3,
        arrow: palette.beltArrowMk3,
        speedPxPerSec: 64,
      };
    case 2:
      return {
        rail: palette.beltRailMk2,
        arrow: palette.beltArrowMk2,
        speedPxPerSec: 40,
      };
    case 1:
    default:
      return {
        rail: palette.beltRailMk1,
        arrow: palette.beltArrowMk1,
        speedPxPerSec: 20,
      };
  }
}

function drawDoubleRailTrack(
  ctx: CanvasRenderingContext2D,
  geom: PolylineGeometry,
  trackWidth: number,
  railColor: string,
  bedColor: string,
  arrowColor: string,
  chevronOffset: number,
  drawChevrons: boolean,
): void {
  const pts = geom.points;
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'round';

  // 1. Outer metallic side rails
  ctx.strokeStyle = railColor;
  ctx.lineWidth = trackWidth + 3;
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    if (i === 0) ctx.moveTo(pts[i].x, pts[i].y);
    else ctx.lineTo(pts[i].x, pts[i].y);
  }
  ctx.stroke();

  // 2. Inner conveyor bed
  ctx.strokeStyle = bedColor;
  ctx.lineWidth = trackWidth - 1;
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    if (i === 0) ctx.moveTo(pts[i].x, pts[i].y);
    else ctx.lineTo(pts[i].x, pts[i].y);
  }
  ctx.stroke();

  // 3. Animated directional chevrons (skipped when extremely zoomed out to save draw calls)
  if (!drawChevrons || geom.totalLen < 22) return;

  const step = 20;
  ctx.strokeStyle = arrowColor;
  ctx.lineWidth = 1.3;
  ctx.lineCap = 'square';
  for (let d = ((chevronOffset % step) + step) % step; d < geom.totalLen - 8; d += step) {
    if (d < 8) continue;
    const s = sampleGeometryAtDistance(geom, d);
    ctx.save();
    ctx.translate(s.x, s.y);
    ctx.rotate(s.angle);
    ctx.beginPath();
    ctx.moveTo(-3, -3.2);
    ctx.lineTo(2, 0);
    ctx.lineTo(-3, 3.2);
    ctx.stroke();
    ctx.restore();
  }
}

function hashString01(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 1000;
}

function getNodeTopAnchor(nodeInternal: InternalNode): { x: number; y: number } {
  const abs = nodeInternal.internals.positionAbsolute;
  const w = nodeInternal.measured?.width ?? 256;
  const h = nodeInternal.measured?.height ?? 120;
  return {
    x: abs.x + w / 2,
    y: abs.y + Math.min(18, h * 0.16),
  };
}

function evalQuadBezier(
  p0: { x: number; y: number },
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  t: number,
): { x: number; y: number; tx: number; ty: number } {
  const omt = 1 - t;
  const x = omt * omt * p0.x + 2 * omt * t * p1.x + t * t * p2.x;
  const y = omt * omt * p0.y + 2 * omt * t * p1.y + t * t * p2.y;
  const tx = 2 * omt * (p1.x - p0.x) + 2 * t * (p2.x - p1.x);
  const ty = 2 * omt * (p1.y - p0.y) + 2 * t * (p2.y - p1.y);
  return { x, y, tx, ty };
}

function drawLogisticsBot(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  loaded: boolean,
  cargoColor: string,
  palette: CanvasPalette,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);

  if (loaded) {
    ctx.globalAlpha = 0.94;
    ctx.fillStyle = cargoColor;
    ctx.fillRect(-3.2, -3.2, 6.4, 6.4);
    ctx.lineWidth = 1;
    ctx.strokeStyle = palette.fgPrimary;
    ctx.strokeRect(-3.2, -3.2, 6.4, 6.4);

    // Crisp leading beacon square
    ctx.fillStyle = palette.teal;
    ctx.fillRect(1.2, -1, 2, 2);
  } else {
    ctx.globalAlpha = 0.58;
    ctx.fillStyle = palette.bgPanel;
    ctx.fillRect(-2.6, -2.6, 5.2, 5.2);
    ctx.lineWidth = 1.1;
    ctx.strokeStyle = palette.fgMuted;
    ctx.strokeRect(-2.6, -2.6, 5.2, 5.2);
  }

  ctx.restore();
}

function drawCadLockReticleAndLabel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  ok: boolean,
  label: string,
  palette: CanvasPalette,
): void {
  const accent = ok ? palette.teal : palette.red;
  const r = 10;
  const c = 4;

  ctx.save();
  ctx.globalAlpha = 0.96;
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  // Top-left
  ctx.moveTo(x - r, y - r + c);
  ctx.lineTo(x - r, y - r);
  ctx.lineTo(x - r + c, y - r);
  // Top-right
  ctx.moveTo(x + r - c, y - r);
  ctx.lineTo(x + r, y - r);
  ctx.lineTo(x + r, y - r + c);
  // Bottom-left
  ctx.moveTo(x - r, y + r - c);
  ctx.lineTo(x - r, y + r);
  ctx.lineTo(x - r + c, y + r);
  // Bottom-right
  ctx.moveTo(x + r - c, y + r);
  ctx.lineTo(x + r, y + r);
  ctx.lineTo(x + r, y + r - c);
  ctx.stroke();

  // Compact CAD engineering nameplate above the target port
  ctx.font =
    '700 10.5px "JetBrains Mono", "SFMono-Regular", Consolas, "PingFang SC", monospace';
  const maxChars = 34;
  const displayLabel =
    label.length > maxChars ? `${label.slice(0, maxChars - 1)}…` : label;
  const textW = ctx.measureText(displayLabel).width;
  const padX = 7;
  const boxW = Math.ceil(textW + padX * 2 + 2);
  const boxH = 20;
  const bx = Math.round(x - boxW / 2);
  const by = Math.round(y - r - boxH - 6);

  ctx.fillStyle = palette.bgPanel;
  ctx.fillRect(bx, by, boxW, boxH);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1;
  ctx.strokeRect(bx, by, boxW, boxH);
  // 2px left emphasis bar per AGENTS.md
  ctx.fillStyle = accent;
  ctx.fillRect(bx, by, 2.5, boxH);

  ctx.fillStyle = accent;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(displayLabel, bx + boxW / 2 + 1, by + boxH / 2 + 0.5);
  ctx.restore();
}

function drawDeltaDrone(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  loaded: boolean,
  cargoColor: string,
  palette: CanvasPalette,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);

  ctx.beginPath();
  ctx.moveTo(8.5, 0);
  ctx.lineTo(-6, -5.8);
  ctx.lineTo(-3.2, 0);
  ctx.lineTo(-6, 5.8);
  ctx.closePath();

  if (loaded) {
    ctx.globalAlpha = 0.96;
    ctx.fillStyle = cargoColor;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = palette.fgPrimary;
    ctx.stroke();

    // Small glowing thruster point at tail
    ctx.fillStyle = palette.teal;
    ctx.fillRect(-5.2, -1.2, 2.4, 2.4);
  } else {
    ctx.globalAlpha = 0.62;
    ctx.strokeStyle = palette.fgMuted;
    ctx.lineWidth = 1.35;
    ctx.stroke();
  }

  ctx.restore();
}

function drawInterstellarVessel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  alpha: number,
  cargoColor: string,
  accentColor: string,
  palette: CanvasPalette,
): void {
  if (alpha <= 0.02) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);

  // Twin engine exhaust plumes
  ctx.globalAlpha = alpha * 0.72;
  ctx.strokeStyle = palette.orange;
  ctx.lineWidth = 2.1;
  ctx.beginPath();
  ctx.moveTo(-9, -4.4);
  ctx.lineTo(-17, -4.4);
  ctx.moveTo(-9, 4.4);
  ctx.lineTo(-17, 4.4);
  ctx.stroke();

  // Heavy twin-wing vessel hull
  ctx.globalAlpha = alpha * 0.96;
  ctx.beginPath();
  ctx.moveTo(13, 0);
  ctx.lineTo(3, -3.2);
  ctx.lineTo(-5.5, -9.5);
  ctx.lineTo(-9.5, -8);
  ctx.lineTo(-7.2, -3.2);
  ctx.lineTo(-9.5, 0);
  ctx.lineTo(-7.2, 3.2);
  ctx.lineTo(-9.5, 8);
  ctx.lineTo(-5.5, 9.5);
  ctx.lineTo(3, 3.2);
  ctx.closePath();
  ctx.fillStyle = cargoColor;
  ctx.fill();

  ctx.lineWidth = 1.25;
  ctx.strokeStyle = palette.fgPrimary;
  ctx.stroke();

  // Center fuselage spine & cockpit stripe
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(8, 0);
  ctx.lineTo(-6, 0);
  ctx.stroke();

  ctx.restore();
}

function drawFadingDashedCurve(
  ctx: CanvasRenderingContext2D,
  p0: { x: number; y: number },
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  color: string,
  dashOffset: number,
): void {
  const bands = 6;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.8;
  ctx.setLineDash([7, 5]);
  ctx.lineDashOffset = dashOffset;

  for (let b = 0; b < bands; b++) {
    const tStart = b / bands;
    const tEnd = (b + 1) / bands;
    const fade = Math.max(0.06, 0.72 * (1 - tStart * 0.92));
    ctx.globalAlpha = fade;
    ctx.beginPath();
    const steps = 6;
    for (let s = 0; s <= steps; s++) {
      const t = tStart + ((tEnd - tStart) * s) / steps;
      const pt = evalQuadBezier(p0, p1, p2, t);
      if (s === 0) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
    }
    ctx.stroke();
  }

  ctx.setLineDash([]);
  ctx.restore();
}

/**
 * Scheme 2 — LOD Adaptive Double-Rail Conveyor Belt & Pulse Canvas Layer
 * + High-Altitude Logistics Drone & Interstellar Vessel Flight Overlay.
 * - Belt canvas renders beneath React Flow nodes (`z-[1]`) so tracks never overlap cards.
 * - Flight canvas renders above React Flow nodes (`z-[15]`, below toolbar `z-20`) so
 *   drones and interstellar vessels soar cleanly above ground buildings with zero React re-renders.
 */
export function ParticleFlowOverlay() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const flightCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const storeApi = useStoreApi();

  useEffect(() => {
    const canvas = canvasRef.current;
    const flightCanvas = flightCanvasRef.current;
    if (!canvas || !flightCanvas) return;
    const ctx = canvas.getContext('2d');
    const fCtx = flightCanvas.getContext('2d');
    if (!ctx || !fCtx) return;

    let width = 0;
    let height = 0;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const rect = parent.getBoundingClientRect();
      width = Math.max(1, Math.floor(rect.width));
      height = Math.max(1, Math.floor(rect.height));
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      const pw = Math.floor(width * dpr);
      const ph = Math.floor(height * dpr);
      canvas.width = pw;
      canvas.height = ph;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      flightCanvas.width = pw;
      flightCanvas.height = ph;
      flightCanvas.style.width = `${width}px`;
      flightCanvas.style.height = `${height}px`;
    };

    resize();
    const observer = new ResizeObserver(resize);
    if (canvas.parentElement) {
      observer.observe(canvas.parentElement);
    }

    let rafId = 0;
    let lastTime = performance.now();
    let elapsedSec = 0;
    const sprayColorCache: SprayColorCache = {
      theme: null,
      colors: { 1: '', 2: '', 3: '' },
    };

    // Per-edge polyline geometry cache keyed by edge.id to avoid per-frame SVG parsing
    const geomCache = new Map<
      string,
      {
        sx: number;
        sy: number;
        sp: string;
        tx: number;
        ty: number;
        tp: string;
        wpSig: string;
        geom: PolylineGeometry;
      }
    >();

    const renderFrame = (now: number) => {
      const dtSec = Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;

      const runtime = useRuntimeStore.getState();
      const speed = runtime.speed;
      if (speed > 0) {
        elapsedSec += dtSec * speed;
      }

      const rfState = storeApi.getState();
      const [vx, vy, zoom] = rfState.transform;
      const prefs = usePreferencesStore.getState();
      const palette = getCanvasPalette(prefs.resolvedTheme);
      const sprayColors = readSprayTierColors(
        prefs.resolvedTheme,
        palette,
        sprayColorCache,
      );

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      fCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      fCtx.clearRect(0, 0, width, height);

      const edges = rfState.edges;
      const nodeLookup = rfState.nodeLookup;

      // World-space viewport culling bounds (padded by 80px)
      const pad = zoom > 0.01 ? 80 / zoom : 80;
      const viewMinX = zoom > 0.01 ? -vx / zoom - pad : -Infinity;
      const viewMinY = zoom > 0.01 ? -vy / zoom - pad : -Infinity;
      const viewMaxX = zoom > 0.01 ? (width - vx) / zoom + pad : Infinity;
      const viewMaxY = zoom > 0.01 ? (height - vy) / zoom + pad : Infinity;

      if (edges.length > 0 && zoom > 0.01) {
        ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * vx, dpr * vy);

        // LOD cross-fade centered at zoom = 0.65 (0.58 -> 0.72)
        const iconAlpha = Math.max(0, Math.min(1, (zoom - 0.58) / 0.14));
        const showChevrons = zoom >= 0.36;

        // Prune stale geometry cache entries when edges were deleted/switched
        if (geomCache.size > edges.length + 64) {
          const liveIds = new Set(edges.map((e) => e.id));
          for (const cachedId of geomCache.keys()) {
            if (!liveIds.has(cachedId)) geomCache.delete(cachedId);
          }
        }

        const interaction = useCanvasInteractionStore.getState();
        const edgeWpPreview = interaction.edgeWaypointPreview;

        for (let eIdx = 0; eIdx < edges.length; eIdx++) {
          const edge = edges[eIdx];
          const srcNode = nodeLookup.get(edge.source);
          const tgtNode = nodeLookup.get(edge.target);
          if (!srcNode || !tgtNode) continue;

          const start = resolveHandlePosition(
            srcNode,
            'source',
            edge.sourceHandle,
          );
          const end = resolveHandlePosition(
            tgtNode,
            'target',
            edge.targetHandle,
          );

          const edgeData = edge.data as EngineeringEdgeData | undefined;
          const activeWaypoints =
            edgeWpPreview && edgeWpPreview.edgeId === edge.id
              ? edgeWpPreview.waypoints
              : edgeData?.waypoints;
          const wpSig = waypointSignature(activeWaypoints);

          // Fast endpoint AABB pre-cull (skipped for custom-waypoint belts that may detour)
          if (!activeWaypoints || activeWaypoints.length === 0) {
            const preMinX = (start.x < end.x ? start.x : end.x) - 300;
            const preMaxX = (start.x > end.x ? start.x : end.x) + 300;
            const preMinY = (start.y < end.y ? start.y : end.y) - 300;
            const preMaxY = (start.y > end.y ? start.y : end.y) + 300;
            if (
              preMaxX < viewMinX ||
              preMinX > viewMaxX ||
              preMaxY < viewMinY ||
              preMinY > viewMaxY
            ) {
              continue;
            }
          }

          let cached = geomCache.get(edge.id);
          if (
            !cached ||
            cached.sx !== start.x ||
            cached.sy !== start.y ||
            cached.sp !== start.position ||
            cached.tx !== end.x ||
            cached.ty !== end.y ||
            cached.tp !== end.position ||
            cached.wpSig !== wpSig
          ) {
            cached = {
              sx: start.x,
              sy: start.y,
              sp: start.position,
              tx: end.x,
              ty: end.y,
              tp: end.position,
              wpSig,
              geom: buildBeltEdgeGeometry(start, end, activeWaypoints),
            };
            geomCache.set(edge.id, cached);
          }
          const geom = cached.geom;

          // O(1) exact viewport AABB cull
          if (
            geom.maxX < viewMinX ||
            geom.minX > viewMaxX ||
            geom.maxY < viewMinY ||
            geom.minY > viewMaxY
          ) {
            continue;
          }

          const srcData = srcNode.data as FactoryNodeData | undefined;
          const tgtData = tgtNode.data as FactoryNodeData | undefined;

          const isVeinCoupling =
            edgeData?.isVeinCoupling === true ||
            isVeinCouplingBuildingPair(srcData?.buildingId, tgtData?.buildingId);
          const isUnderground =
            edgeData?.isUnderground === true ||
            (edge.sourceHandle === 'ug-out' && edge.targetHandle === 'ug-in');

          const edgeMetric = runtime.edgesById[edge.id];
          const beltTier: BeltTier = edgeData?.beltTier ?? 1;
          const tierStyle = getTierVisualStyle(beltTier, palette);
          const utilization = edgeMetric?.utilization ?? 0;
          const isBlocked = Boolean(edgeMetric?.blocked);
          const isOverloaded = !isBlocked && utilization > 0.92;
          const isActive = Boolean(edgeMetric?.active);
          const isPausedWithCargo =
            speed === 0 && (edgeMetric?.flowRatePerMin ?? 0) > 0.05;
          const hasCargo = isActive || isPausedWithCargo;
          const isSelected = Boolean(edge.selected);

          const itemId = edgeMetric?.itemId ?? edgeData?.itemId ?? null;
          const stackLayers: 1 | 2 | 4 = edgeMetric?.stackLayers ?? 1;
          const sprayLevel: ProliferatorTier = edgeMetric?.sprayLevel ?? 0;
          const sprayColor = sprayLevel !== 0 ? sprayColors[sprayLevel] : null;
          const itemColor = isBlocked
            ? palette.red
            : isOverloaded
              ? palette.orange
              : toneToColor(edgeMetric?.itemTone ?? edgeData?.tone, palette);

          // Case A: Underground tunnel span — subtle dashed pulses only (SVG draws dashed engineering path)
          if (isUnderground) {
            if (hasCargo || isBlocked) {
              const spacing = 46;
              const offset = isBlocked
                ? 14
                : (elapsedSec * tierStyle.speedPxPerSec * 0.8 + eIdx * 11) % spacing;
              const ugAlpha = isBlocked ? 0.75 : 0.65;
              const ugColor = isBlocked ? palette.red : itemColor;
              for (let d = offset; d < geom.totalLen - 8; d += spacing) {
                if (d < 8) continue;
                const pt = sampleGeometryAtDistance(geom, d);
                if (stackLayers > 1 || sprayColor) {
                  drawStackedPulseSquare(
                    ctx,
                    pt.x,
                    pt.y,
                    ugColor,
                    sprayColor,
                    palette.beltBed,
                    stackLayers,
                    ugAlpha,
                  );
                } else {
                  ctx.fillStyle = ugColor;
                  ctx.globalAlpha = ugAlpha;
                  ctx.fillRect(pt.x - 2.5, pt.y - 2.5, 5, 5);
                }
              }
              ctx.globalAlpha = 1;
            }
            continue;
          }

          // Case B: Vein-to-extractor coupling — lightweight extraction pulses (no conveyor rails)
          if (isVeinCoupling) {
            if (hasCargo || isBlocked) {
              const spacing = 34;
              const offset = isBlocked
                ? 12
                : (elapsedSec * 52 + eIdx * 9) % spacing;
              ctx.fillStyle = isBlocked ? palette.red : itemColor;
              for (let d = offset; d < geom.totalLen - 6; d += spacing) {
                if (d < 6) continue;
                const pt = sampleGeometryAtDistance(geom, d);
                ctx.fillRect(pt.x - 2.5, pt.y - 2.5, 5, 5);
              }
            }
            continue;
          }

          // Case C: Surface Double-Rail Conveyor Belt (Scheme 2 LOD)
          const isPreviewBlocked =
            (edgeWpPreview?.edgeId === edge.id && edgeWpPreview.blocked) ||
            interaction.conflictingEdgeIds.has(edge.id);
          const railColor = isPreviewBlocked
            ? palette.red
            : isSelected
              ? palette.teal
              : isBlocked
                ? palette.red
                : isOverloaded
                  ? palette.orange
                  : tierStyle.rail;
          const arrowColor = isBlocked
            ? palette.redSoft
            : isOverloaded
              ? palette.orange
              : tierStyle.arrow;

          const chevronOffset =
            isBlocked || speed === 0
              ? 0
              : elapsedSec * tierStyle.speedPxPerSec * (isActive ? 0.72 : 0.24);

          const trackWidth = beltTier === 3 ? 13 : beltTier === 2 ? 12 : 11;
          drawDoubleRailTrack(
            ctx,
            geom,
            trackWidth,
            railColor,
            palette.beltBed,
            arrowColor,
            chevronOffset,
            showChevrons,
          );

          // Draw square mechanical Sorter (claw) collars on sorter-gated endpoint ports
          if (geom.totalLen >= 24 && zoom >= 0.35) {
            const sorterEndpoints = countEdgeSorters({
              sourceBuildingId: srcData?.buildingId,
              targetBuildingId: tgtData?.buildingId,
              sourceHandle: edge.sourceHandle,
              targetHandle: edge.targetHandle,
              sourceBlueprint: srcData?.blueprint,
              targetBlueprint: tgtData?.blueprint,
            });
            if (sorterEndpoints.count > 0) {
              const sorterTier: SorterTier =
                edgeMetric?.sorterTier ?? edgeData?.sorterTier ?? beltTier;
              const sorterTone = SORTER_SPECS[sorterTier]?.tone ?? 'orange';
              const clawColor = toneToColor(sorterTone, palette);
              const isClawBottleneck = Boolean(edgeMetric?.sorterBottlenecked);
              if (sorterEndpoints.srcNeedsSorter) {
                drawSorterCollar(
                  ctx,
                  geom,
                  9,
                  clawColor,
                  isClawBottleneck,
                  palette,
                );
              }
              if (sorterEndpoints.tgtNeedsSorter) {
                drawSorterCollar(
                  ctx,
                  geom,
                  geom.totalLen - 9,
                  clawColor,
                  isClawBottleneck,
                  palette,
                );
              }
            }
          }

          // Draw flowing cargo items / pulses along belt up to physical fillProgress front
          const fillProgress =
            edgeMetric?.fillProgress ?? (hasCargo || isBlocked ? 1 : 0);
          if ((!hasCargo && !isBlocked) || fillProgress <= 0.01) continue;

          // Cargo spacing tightens subtly under higher utilization or jam
          const spacing = isBlocked
            ? 24
            : Math.max(24, 42 - utilization * 14);
          const speedMult = hasCargo ? 0.55 + utilization * 0.45 : 0;
          const cargoOffset = isBlocked
            ? 14
            : (elapsedSec * tierStyle.speedPxPerSec * speedMult + eIdx * 13) %
              spacing;

          const icon =
            iconAlpha > 0.01 && itemId ? getPredecodedItemIcon(itemId) : null;
          const maxCargoDist = Math.min(
            geom.totalLen - 10,
            Math.max(10, geom.totalLen * fillProgress),
          );

          for (let d = cargoOffset; d < maxCargoDist; d += spacing) {
            if (d < 10) continue;
            const pt = sampleGeometryAtDistance(geom, d);

            // Far-zoom solid square pulse (6x6 per AGENTS.md spec, stepped stack + spray border)
            if (iconAlpha < 0.99 || !icon) {
              const pulseAlpha = icon ? 1 - iconAlpha : 1;
              drawStackedPulseSquare(
                ctx,
                pt.x,
                pt.y,
                itemColor,
                sprayColor,
                palette.beltBed,
                stackLayers,
                pulseAlpha,
              );
            }

            // Near-zoom real pre-decoded item icon on crisp engineering tray
            if (iconAlpha > 0.01 && icon) {
              // Stepped backing trays for x2 / x4 piled streams
              if (stackLayers === 4) {
                ctx.globalAlpha = iconAlpha * 0.36;
                ctx.fillStyle = palette.beltTrayBg;
                ctx.fillRect(pt.x - 4, pt.y - 4, 16, 16);
                ctx.strokeStyle = sprayColor ?? palette.blue;
                ctx.lineWidth = 1;
                ctx.strokeRect(pt.x - 4, pt.y - 4, 16, 16);
              }
              if (stackLayers >= 2) {
                ctx.globalAlpha = iconAlpha * 0.62;
                ctx.fillStyle = palette.beltTrayBg;
                ctx.fillRect(pt.x - 6, pt.y - 6, 16, 16);
                ctx.strokeStyle = sprayColor ?? palette.blue;
                ctx.lineWidth = 1;
                ctx.strokeRect(pt.x - 6, pt.y - 6, 16, 16);
              }

              ctx.globalAlpha = iconAlpha;
              ctx.fillStyle = palette.beltTrayBg;
              ctx.fillRect(pt.x - 8, pt.y - 8, 16, 16);
              ctx.strokeStyle = isBlocked
                ? palette.red
                : sprayColor
                  ? sprayColor
                  : isOverloaded
                    ? palette.orange
                    : palette.beltTrayBorder;
              ctx.lineWidth = sprayColor ? 1.35 : 1;
              ctx.strokeRect(pt.x - 8, pt.y - 8, 16, 16);
              ctx.drawImage(icon, pt.x - 7, pt.y - 7, 14, 14);

              // Crisp corner pip marking active proliferator spray coating
              if (sprayColor) {
                ctx.fillStyle = sprayColor;
                ctx.fillRect(pt.x + 4.5, pt.y - 7.5, 3, 3);
              }

              // Compact bottom-right pip ticks marking x2 / x4 stacked layers
              if (stackLayers > 1) {
                ctx.fillStyle = palette.blue;
                ctx.fillRect(pt.x + 5, pt.y + 5, 2.5, 2.5);
                if (stackLayers === 4) {
                  ctx.fillRect(pt.x + 1.5, pt.y + 5, 2.5, 2.5);
                }
              }
            }
          }
          ctx.globalAlpha = 1;
        }
      }

      // High-altitude logistics flight layer (drones + interstellar vessels)
      const flightMode = prefs.flightOverlayMode;
      const flights = runtime.global.logisticsFlights;
      if (flightMode !== 'off' && flights.length > 0 && zoom > 0.01) {
        const activeBoardId = useGraphStore.getState().activeBoardId;
        fCtx.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * vx, dpr * vy);

        // Track per-station vessel lane index to fan multiple routes gracefully
        const vesselLaneCount = new Map<string, number>();

        for (let i = 0; i < flights.length; i++) {
          const flight = flights[i];
          const itemDef = ITEMS_BY_ID[flight.itemId];
          const cargoColor = toneToColor(itemDef?.tone, palette);
          const routeSeed = hashString01(
            `${flight.sourceNodeId}->${flight.targetNodeId}:${flight.itemId}`,
          );

          // 1. Planetary Drone Air Route (same board)
          if (flight.kind === 'drone' && flight.boardId === activeBoardId) {
            const srcNode = nodeLookup.get(flight.sourceNodeId);
            const tgtNode = nodeLookup.get(flight.targetNodeId);
            if (!srcNode || !tgtNode) continue;
            if (
              flightMode === 'selected' &&
              !srcNode.selected &&
              !tgtNode.selected
            ) {
              continue;
            }

            const p0 = getNodeTopAnchor(srcNode);
            const p2 = getNodeTopAnchor(tgtNode);
            const dx = p2.x - p0.x;
            const dy = p2.y - p0.y;
            const dist = Math.max(1, Math.hypot(dx, dy));

            // Arc gently upward + perpendicular offset so bidirectional lanes separate cleanly
            const lift = Math.min(150, Math.max(42, dist * 0.18));
            const nx = -dy / dist;
            const ny = dx / dist;
            const laneSep = (routeSeed - 0.5) * 36 + 14;
            const p1 = {
              x: (p0.x + p2.x) / 2 + nx * laneSep,
              y: (p0.y + p2.y) / 2 - lift + ny * laneSep,
            };

            const minX = Math.min(p0.x, p1.x, p2.x);
            const maxX = Math.max(p0.x, p1.x, p2.x);
            const minY = Math.min(p0.y, p1.y, p2.y);
            const maxY = Math.max(p0.y, p1.y, p2.y);
            if (
              maxX < viewMinX ||
              minX > viewMaxX ||
              maxY < viewMinY ||
              minY > viewMaxY
            ) {
              continue;
            }

            // Semi-transparent sky-blue dashed airlane arc
            fCtx.save();
            fCtx.strokeStyle = palette.blue;
            fCtx.globalAlpha = 0.44;
            fCtx.lineWidth = 1.6;
            fCtx.setLineDash([8, 6]);
            fCtx.lineDashOffset = -elapsedSec * 24;
            fCtx.beginPath();
            fCtx.moveTo(p0.x, p0.y);
            fCtx.quadraticCurveTo(p1.x, p1.y, p2.x, p2.y);
            fCtx.stroke();
            fCtx.setLineDash([]);

            // Square station flight-pad anchor markers
            fCtx.globalAlpha = 0.72;
            fCtx.fillStyle = palette.blue;
            fCtx.fillRect(p0.x - 2.5, p0.y - 2.5, 5, 5);
            fCtx.fillRect(p2.x - 2.5, p2.y - 2.5, 5, 5);
            fCtx.restore();

            // 1~4 round-trip delta-wing drones scaled by ratePerMin
            const droneCount = Math.max(
              1,
              Math.min(4, Math.ceil(flight.ratePerMin / 96)),
            );
            const legDuration = Math.max(1.8, Math.min(6.4, dist / 240));

            for (let d = 0; d < droneCount; d++) {
              const phase =
                (elapsedSec / legDuration + d / droneCount + routeSeed * 2) % 2;
              const loaded = phase < 1;
              const t = loaded ? phase : 2 - phase;
              const pos = evalQuadBezier(p0, p1, p2, t);
              const heading = Math.atan2(pos.ty, pos.tx) + (loaded ? 0 : Math.PI);

              // Subtle glowing contrail
              const tailT = loaded
                ? Math.max(0, t - 0.075)
                : Math.min(1, t + 0.075);
              const tailPos = evalQuadBezier(p0, p1, p2, tailT);
              fCtx.save();
              fCtx.strokeStyle = loaded ? cargoColor : palette.fgMuted;
              fCtx.globalAlpha = loaded ? 0.48 : 0.22;
              fCtx.lineWidth = loaded ? 2.1 : 1.1;
              fCtx.beginPath();
              fCtx.moveTo(tailPos.x, tailPos.y);
              fCtx.lineTo(pos.x, pos.y);
              fCtx.stroke();
              fCtx.restore();

              drawDeltaDrone(
                fCtx,
                pos.x,
                pos.y,
                heading,
                loaded,
                cargoColor,
                palette,
              );
            }
            continue;
          }

          // 1b. Same-planet Box-to-Box Logistics Bot Flight (compact short-range arc)
          if (flight.kind === 'bot' && flight.boardId === activeBoardId) {
            const srcNode = nodeLookup.get(flight.sourceNodeId);
            const tgtNode = nodeLookup.get(flight.targetNodeId);
            if (!srcNode || !tgtNode) continue;
            if (
              flightMode === 'selected' &&
              !srcNode.selected &&
              !tgtNode.selected
            ) {
              continue;
            }

            const p0 = getNodeTopAnchor(srcNode);
            const p2 = getNodeTopAnchor(tgtNode);
            const dx = p2.x - p0.x;
            const dy = p2.y - p0.y;
            const dist = Math.max(1, Math.hypot(dx, dy));

            const lift = Math.min(76, Math.max(24, dist * 0.12));
            const nx = -dy / dist;
            const ny = dx / dist;
            const laneSep = (routeSeed - 0.5) * 22 + 8;
            const p1 = {
              x: (p0.x + p2.x) / 2 + nx * laneSep,
              y: (p0.y + p2.y) / 2 - lift + ny * laneSep,
            };

            const minX = Math.min(p0.x, p1.x, p2.x);
            const maxX = Math.max(p0.x, p1.x, p2.x);
            const minY = Math.min(p0.y, p1.y, p2.y);
            const maxY = Math.max(p0.y, p1.y, p2.y);
            if (
              maxX < viewMinX ||
              minX > viewMaxX ||
              maxY < viewMinY ||
              minY > viewMaxY
            ) {
              continue;
            }

            // Crisp teal dashed short-range courier track
            fCtx.save();
            fCtx.strokeStyle = palette.teal;
            fCtx.globalAlpha = 0.46;
            fCtx.lineWidth = 1.25;
            fCtx.setLineDash([4, 4]);
            fCtx.lineDashOffset = -elapsedSec * 20;
            fCtx.beginPath();
            fCtx.moveTo(p0.x, p0.y);
            fCtx.quadraticCurveTo(p1.x, p1.y, p2.x, p2.y);
            fCtx.stroke();
            fCtx.setLineDash([]);

            fCtx.globalAlpha = 0.72;
            fCtx.fillStyle = palette.teal;
            fCtx.fillRect(p0.x - 2, p0.y - 2, 4, 4);
            fCtx.fillRect(p2.x - 2, p2.y - 2, 4, 4);
            fCtx.restore();

            const botCount = Math.max(
              1,
              Math.min(3, Math.ceil(flight.ratePerMin / 45)),
            );
            const legDuration = Math.max(1.4, Math.min(4.8, dist / 210));
            for (let b = 0; b < botCount; b++) {
              const phase =
                (elapsedSec / legDuration + b / botCount + routeSeed * 2) % 2;
              const loaded = phase < 1;
              const t = loaded ? phase : 2 - phase;
              const pos = evalQuadBezier(p0, p1, p2, t);
              const heading = Math.atan2(pos.ty, pos.tx) + (loaded ? 0 : Math.PI);

              drawLogisticsBot(
                fCtx,
                pos.x,
                pos.y,
                heading,
                loaded,
                cargoColor,
                palette,
              );
            }
            continue;
          }

          // 2. Interstellar Vessel Launch / Landing Trajectory (cross-board)
          if (flight.kind === 'vessel') {
            const endpoints: Array<{ nodeId: string; departing: boolean }> = [];
            if (flight.sourceBoardId === activeBoardId) {
              endpoints.push({ nodeId: flight.sourceNodeId, departing: true });
            }
            if (flight.targetBoardId === activeBoardId) {
              endpoints.push({ nodeId: flight.targetNodeId, departing: false });
            }

            for (const ep of endpoints) {
              const stationNode = nodeLookup.get(ep.nodeId);
              if (!stationNode) continue;
              if (flightMode === 'selected' && !stationNode.selected) continue;

              const laneKey = `${ep.nodeId}:${ep.departing ? 'out' : 'in'}`;
              const laneIdx = vesselLaneCount.get(laneKey) ?? 0;
              vesselLaneCount.set(laneKey, laneIdx + 1);

              const base = getNodeTopAnchor(stationNode);
              const dirSign = ep.departing ? 1 : -1;
              const fan = (laneIdx % 3) * 32;
              const sky = {
                x: base.x + dirSign * (175 + fan),
                y: base.y - (225 + (laneIdx % 2) * 28),
              };
              const ctrl = {
                x: base.x + dirSign * (55 + fan * 0.4),
                y: base.y - 150,
              };

              const minX = Math.min(base.x, ctrl.x, sky.x) - 24;
              const maxX = Math.max(base.x, ctrl.x, sky.x) + 24;
              const minY = Math.min(base.y, ctrl.y, sky.y) - 24;
              const maxY = Math.max(base.y, ctrl.y, sky.y) + 24;
              if (
                maxX < viewMinX ||
                minX > viewMaxX ||
                maxY < viewMinY ||
                minY > viewMaxY
              ) {
                continue;
              }

              const railColor = ep.departing ? palette.purple : palette.blue;
              drawFadingDashedCurve(
                fCtx,
                base,
                ctrl,
                sky,
                railColor,
                ep.departing ? -elapsedSec * 34 : elapsedSec * 34,
              );

              // Orbital docking ring at station top
              fCtx.save();
              fCtx.strokeStyle = railColor;
              fCtx.globalAlpha = 0.78;
              fCtx.lineWidth = 1.4;
              fCtx.strokeRect(base.x - 4, base.y - 4, 8, 8);
              fCtx.restore();

              const vesselCount = Math.max(
                1,
                Math.min(2, Math.ceil(flight.ratePerMin / 240)),
              );
              for (let v = 0; v < vesselCount; v++) {
                const u =
                  (elapsedSec / 3.8 + v / vesselCount + routeSeed + laneIdx * 0.27) %
                  1;

                if (ep.departing) {
                  // Accelerate upward into high orbit and fade out
                  const curveT = u * u;
                  const alpha =
                    u < 0.1
                      ? u / 0.1
                      : u > 0.7
                        ? Math.max(0, (1 - u) / 0.3)
                        : 1;
                  const pos = evalQuadBezier(base, ctrl, sky, curveT);
                  const heading = Math.atan2(pos.ty, pos.tx);
                  drawInterstellarVessel(
                    fCtx,
                    pos.x,
                    pos.y,
                    heading,
                    alpha,
                    cargoColor,
                    palette.purple,
                    palette,
                  );
                } else {
                  // Dive from high sky and decelerate into landing bay
                  const curveT = Math.pow(1 - u, 1.85);
                  const alpha =
                    u < 0.22
                      ? u / 0.22
                      : u > 0.88
                        ? Math.max(0, (1 - u) / 0.12)
                        : 1;
                  const pos = evalQuadBezier(base, ctrl, sky, curveT);
                  const heading = Math.atan2(-pos.ty, -pos.tx);
                  drawInterstellarVessel(
                    fCtx,
                    pos.x,
                    pos.y,
                    heading,
                    alpha,
                    cargoColor,
                    palette.blue,
                    palette,
                  );
                }
              }
            }
          }
        }
        fCtx.globalAlpha = 1;
      }

      // Subtle engineering pulse alert frame on active traffic_monitor alarms
      if (zoom > 0.01) {
        let hasTransformedForAlarm = false;
        const alarmPulse = 0.38 + 0.48 * (0.5 + 0.5 * Math.sin(now * 0.0075));
        for (const [nodeId, internal] of nodeLookup) {
          const nData = internal.data as FactoryNodeData | undefined;
          if (nData?.buildingId !== 'traffic_monitor') continue;
          const nMetric = runtime.nodesById[nodeId];
          if (!nMetric?.monitorAlarm) continue;

          const abs = internal.internals.positionAbsolute;
          const nw = internal.measured?.width ?? 200;
          const nh = internal.measured?.height ?? 104;
          if (
            abs.x + nw < viewMinX ||
            abs.x > viewMaxX ||
            abs.y + nh < viewMinY ||
            abs.y > viewMaxY
          ) {
            continue;
          }

          if (!hasTransformedForAlarm) {
            fCtx.save();
            fCtx.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * vx, dpr * vy);
            hasTransformedForAlarm = true;
          }

          const padOut = 3;
          fCtx.globalAlpha = alarmPulse;
          fCtx.strokeStyle = palette.red;
          fCtx.lineWidth = 1.8;
          fCtx.strokeRect(
            abs.x - padOut,
            abs.y - padOut,
            nw + padOut * 2,
            nh + padOut * 2,
          );

          // Crisp 6px corner alert brackets
          const bx1 = abs.x - padOut - 2;
          const by1 = abs.y - padOut - 2;
          const bx2 = abs.x + nw + padOut + 2;
          const by2 = abs.y + nh + padOut + 2;
          const tick = 7;
          fCtx.globalAlpha = Math.min(1, alarmPulse + 0.2);
          fCtx.lineWidth = 2.2;
          fCtx.beginPath();
          fCtx.moveTo(bx1, by1 + tick);
          fCtx.lineTo(bx1, by1);
          fCtx.lineTo(bx1 + tick, by1);
          fCtx.moveTo(bx2 - tick, by1);
          fCtx.lineTo(bx2, by1);
          fCtx.lineTo(bx2, by1 + tick);
          fCtx.moveTo(bx1, by2 - tick);
          fCtx.lineTo(bx1, by2);
          fCtx.lineTo(bx1 + tick, by2);
          fCtx.moveTo(bx2 - tick, by2);
          fCtx.lineTo(bx2, by2);
          fCtx.lineTo(bx2, by2 - tick);
          fCtx.stroke();
        }
        if (hasTransformedForAlarm) {
          fCtx.restore();
        }
      }

      // Live manual conveyor belt routing preview (drawn on top flight canvas at 60fps)
      const manualDraft = useCanvasInteractionStore.getState().manualBeltDraft;
      if (manualDraft && manualDraft.cursorPos) {
        const srcInternal = rfState.nodeLookup.get(manualDraft.sourceNodeId);
        if (srcInternal) {
          const start = resolveHandlePosition(
            srcInternal,
            'source',
            manualDraft.sourceHandle,
          );
          const activeTier = prefs.activeBeltTier;
          const previewStyle = getTierVisualStyle(activeTier, palette);

          fCtx.save();
          fCtx.setTransform(
            zoom * dpr,
            0,
            0,
            zoom * dpr,
            vx * dpr,
            vy * dpr,
          );

          if (manualDraft.layer === 'underground') {
            const leg = computeUndergroundLegGeometry({
              startHandle: start,
              committedWaypoints: manualDraft.waypoints,
              cursorLanePos: manualDraft.cursorPos,
            });

            // 1. Committed ground prefix up to entry portal
            if (manualDraft.waypoints.length > 0) {
              const prefixPts = buildManualBeltPreviewPoints({
                start,
                committedWaypoints: leg.prefixWaypoints,
                cursorSnapped: leg.entryCenter,
                bendFirst: manualDraft.bendFirst,
              });
              if (prefixPts.length >= 2) {
                const prefixGeom = buildPolylineGeometryFromPoints(prefixPts);
                fCtx.globalAlpha = 0.85;
                drawDoubleRailTrack(
                  fCtx,
                  prefixGeom,
                  10,
                  manualDraft.blocked ? palette.red : previewStyle.rail,
                  palette.beltBed,
                  manualDraft.blocked ? palette.red : previewStyle.arrow,
                  elapsedSec * previewStyle.speedPxPerSec * 0.7,
                  zoom >= 0.35,
                );
              }
            }

            // 2. Dashed subterranean tunnel span (entry -> exit)
            const ugColor = manualDraft.blocked ? palette.red : palette.blue;
            fCtx.globalAlpha = 0.92;
            fCtx.strokeStyle = ugColor;
            fCtx.lineWidth = 3;
            fCtx.setLineDash([7, 5]);
            fCtx.lineDashOffset = -elapsedSec * 28;
            fCtx.beginPath();
            fCtx.moveTo(leg.entryCenter.x, leg.entryCenter.y);
            fCtx.lineTo(leg.exitCenter.x, leg.exitCenter.y);
            fCtx.stroke();
            fCtx.setLineDash([]);

            // 3. Entry & Exit 20x20 compact portal previews
            fCtx.fillStyle = palette.beltBed;
            fCtx.strokeStyle = ugColor;
            fCtx.lineWidth = 2;
            fCtx.fillRect(leg.entryPos.x, leg.entryPos.y, 20, 20);
            fCtx.strokeRect(leg.entryPos.x, leg.entryPos.y, 20, 20);

            fCtx.strokeStyle = manualDraft.blocked ? palette.red : palette.teal;
            fCtx.fillRect(leg.exitPos.x, leg.exitPos.y, 20, 20);
            fCtx.strokeRect(leg.exitPos.x, leg.exitPos.y, 20, 20);
          } else {
            const snap = manualDraft.snappedTarget;
            let previewGeom: PolylineGeometry | null = null;
            if (snap) {
              const tgtInternal = rfState.nodeLookup.get(snap.nodeId);
              const tgtHandle = tgtInternal
                ? resolveHandlePosition(tgtInternal, 'target', snap.handleId)
                : { x: snap.x, y: snap.y, position: snap.position };
              previewGeom = buildBeltEdgeGeometry(
                start,
                tgtHandle,
                manualDraft.waypoints.length > 0
                  ? manualDraft.waypoints
                  : undefined,
              );
            } else {
              const previewPts = buildManualBeltPreviewPoints({
                start,
                committedWaypoints: manualDraft.waypoints,
                cursorSnapped: manualDraft.cursorPos,
                bendFirst: manualDraft.bendFirst,
              });
              if (previewPts.length >= 2) {
                previewGeom = buildPolylineGeometryFromPoints(previewPts);
              }
            }

            const isError =
              manualDraft.blocked || (snap !== null && !snap.valid);

            if (previewGeom && previewGeom.points.length >= 2) {
              const railCol = isError ? palette.red : previewStyle.rail;
              const arrowCol = isError ? palette.red : previewStyle.arrow;

              fCtx.globalAlpha = isError ? 0.92 : 0.88;
              drawDoubleRailTrack(
                fCtx,
                previewGeom,
                10,
                railCol,
                palette.beltBed,
                arrowCol,
                elapsedSec * previewStyle.speedPxPerSec * 0.7,
                zoom >= 0.35,
              );

              // Committed 20px-grid corner markers (crisp CAD squares)
              fCtx.fillStyle = isError ? palette.red : palette.teal;
              fCtx.strokeStyle = palette.beltBed;
              fCtx.lineWidth = 1.5;
              for (const wp of manualDraft.waypoints) {
                fCtx.fillRect(wp.x - 4, wp.y - 4, 8, 8);
                fCtx.strokeRect(wp.x - 4, wp.y - 4, 8, 8);
              }
            }

            if (snap) {
              const snapOk = snap.valid && !manualDraft.blocked;
              const label = snapOk
                ? `[✓ 对接: ${snap.buildingLabel} · ${snap.portLabel}]`
                : `[✕ ${snap.invalidReason ?? manualDraft.blockedReason ?? '无法对接'}]`;
              drawCadLockReticleAndLabel(
                fCtx,
                snap.x,
                snap.y,
                snapOk,
                label,
                palette,
              );
            } else {
              // Live cursor target crosshair square
              const cur = manualDraft.cursorPos;
              fCtx.strokeStyle = isError ? palette.red : palette.teal;
              fCtx.lineWidth = 1.6;
              fCtx.strokeRect(cur.x - 5, cur.y - 5, 10, 10);
            }
          }

          fCtx.restore();
        }
      }

      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);

    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [storeApi]);

  return (
    <>
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[1]"
      />
      <canvas
        ref={flightCanvasRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[15]"
      />
    </>
  );
}
