import { useStoreApi } from '@xyflow/react';
import { useEffect, useRef } from 'react';
import {
  buildSmoothStepGeometry,
  resolveHandlePosition,
  sampleGeometryAtDistance,
  type PolylineGeometry,
} from '@/canvas/beltGeometry';
import type { BeltTier } from '@/data/belts';
import type { ItemId } from '@/data/items';
import { isVeinCouplingBuildingPair } from '@/data/ports';
import { usePreferencesStore, useRuntimeStore } from '@/stores';
import { getCanvasPalette, type CanvasPalette } from '@/styles/canvasPalette';
import type { EngineeringEdgeData, FactoryNodeData, SemanticTone } from '@/types';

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

function getTierVisualStyle(
  tier: BeltTier,
  palette: CanvasPalette,
): { rail: string; arrow: string; speedPxPerSec: number } {
  switch (tier) {
    case 3:
      return {
        rail: palette.beltRailMk3,
        arrow: palette.beltArrowMk3,
        speedPxPerSec: 120,
      };
    case 2:
      return {
        rail: palette.beltRailMk2,
        arrow: palette.beltArrowMk2,
        speedPxPerSec: 74,
      };
    case 1:
    default:
      return {
        rail: palette.beltRailMk1,
        arrow: palette.beltArrowMk1,
        speedPxPerSec: 38,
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

/**
 * Scheme 2 — LOD Adaptive Double-Rail Conveyor Belt & Pulse Canvas Layer.
 * - Renders beneath React Flow nodes (`z-[1]`, above CAD grid) so tracks never overlap cards.
 * - Viewport AABB culling skips off-screen belts in O(1).
 * - Smooth LOD cross-fade around zoom 0.65×:
 *     zoom < 0.58× -> ultra-clean solid square pulses
 *     zoom > 0.72× -> pre-decoded real item icons inside engineering trays on double-rail belts
 * - Underground tunnel edges draw lightweight dashed-link pulses (no heavy rail track).
 */
export function ParticleFlowOverlay() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const storeApi = useStoreApi();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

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
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    };

    resize();
    const observer = new ResizeObserver(resize);
    if (canvas.parentElement) {
      observer.observe(canvas.parentElement);
    }

    let rafId = 0;
    let lastTime = performance.now();
    let elapsedSec = 0;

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
      const resolvedTheme = usePreferencesStore.getState().resolvedTheme;
      const palette = getCanvasPalette(resolvedTheme);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const edges = rfState.edges;
      const nodeLookup = rfState.nodeLookup;

      if (edges.length > 0 && zoom > 0.01) {
        ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * vx, dpr * vy);

        // World-space viewport culling bounds (padded by 80px)
        const pad = 80 / zoom;
        const viewMinX = -vx / zoom - pad;
        const viewMinY = -vy / zoom - pad;
        const viewMaxX = (width - vx) / zoom + pad;
        const viewMaxY = (height - vy) / zoom + pad;

        // LOD cross-fade centered at zoom = 0.65 (0.58 -> 0.72)
        const iconAlpha = Math.max(0, Math.min(1, (zoom - 0.58) / 0.14));
        const showChevrons = zoom >= 0.36;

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

          const geom = buildSmoothStepGeometry(start, end);

          // O(1) viewport AABB cull
          if (
            geom.maxX < viewMinX ||
            geom.minX > viewMaxX ||
            geom.maxY < viewMinY ||
            geom.minY > viewMaxY
          ) {
            continue;
          }

          const edgeData = edge.data as EngineeringEdgeData | undefined;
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
          const isSelected = Boolean(edge.selected);

          const itemId = edgeMetric?.itemId ?? edgeData?.itemId ?? null;
          const itemColor = isBlocked
            ? palette.red
            : isOverloaded
              ? palette.orange
              : toneToColor(edgeMetric?.itemTone ?? edgeData?.tone, palette);

          // Case A: Underground tunnel span — subtle dashed pulses only (SVG draws dashed engineering path)
          if (isUnderground) {
            if (isActive || isBlocked) {
              const spacing = 46;
              const offset = isBlocked
                ? 14
                : (elapsedSec * tierStyle.speedPxPerSec * 0.8 + eIdx * 11) % spacing;
              ctx.fillStyle = isBlocked ? palette.red : itemColor;
              ctx.globalAlpha = isBlocked ? 0.75 : 0.65;
              for (let d = offset; d < geom.totalLen - 8; d += spacing) {
                if (d < 8) continue;
                const pt = sampleGeometryAtDistance(geom, d);
                ctx.fillRect(pt.x - 2.5, pt.y - 2.5, 5, 5);
              }
              ctx.globalAlpha = 1;
            }
            continue;
          }

          // Case B: Vein-to-extractor coupling — lightweight extraction pulses (no conveyor rails)
          if (isVeinCoupling) {
            if (isActive || isBlocked) {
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
          const railColor = isSelected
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

          // Draw flowing cargo items / pulses along belt
          if (!isActive && !isBlocked) continue;

          // Cargo spacing tightens subtly under higher utilization or jam
          const spacing = isBlocked
            ? 24
            : Math.max(24, 42 - utilization * 14);
          const speedMult = isActive ? 0.55 + utilization * 0.45 : 0;
          const cargoOffset = isBlocked
            ? 14
            : (elapsedSec * tierStyle.speedPxPerSec * speedMult + eIdx * 13) %
              spacing;

          const icon =
            iconAlpha > 0.01 && itemId ? getPredecodedItemIcon(itemId) : null;

          for (let d = cargoOffset; d < geom.totalLen - 10; d += spacing) {
            if (d < 10) continue;
            const pt = sampleGeometryAtDistance(geom, d);

            // Far-zoom solid square pulse (or fallback while icon loads)
            if (iconAlpha < 0.99 || !icon) {
              ctx.globalAlpha = icon ? 1 - iconAlpha : 1;
              ctx.fillStyle = itemColor;
              ctx.fillRect(pt.x - 3.5, pt.y - 3.5, 7, 7);
            }

            // Near-zoom real pre-decoded item icon on crisp engineering tray
            if (iconAlpha > 0.01 && icon) {
              ctx.globalAlpha = iconAlpha;
              ctx.fillStyle = palette.beltTrayBg;
              ctx.fillRect(pt.x - 8, pt.y - 8, 16, 16);
              ctx.strokeStyle = isBlocked
                ? palette.red
                : isOverloaded
                  ? palette.orange
                  : palette.beltTrayBorder;
              ctx.lineWidth = 1;
              ctx.strokeRect(pt.x - 8, pt.y - 8, 16, 16);
              ctx.drawImage(icon, pt.x - 7, pt.y - 7, 14, 14);
            }
          }
          ctx.globalAlpha = 1;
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
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-[1]"
    />
  );
}
