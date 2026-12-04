import { useStoreApi, type InternalNode } from '@xyflow/react';
import { useEffect, useRef } from 'react';
import { usePreferencesStore, useRuntimeStore } from '@/stores';
import { getCanvasPalette, type CanvasPalette } from '@/styles/canvasPalette';
import type { EngineeringEdgeData, SemanticTone } from '@/types';

interface Point2D {
  x: number;
  y: number;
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

function buildOrthogonalPolyline(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): Point2D[] {
  const offset = 18;
  if (x2 >= x1 + offset * 2) {
    const midX = (x1 + x2) / 2;
    return [
      { x: x1, y: y1 },
      { x: midX, y: y1 },
      { x: midX, y: y2 },
      { x: x2, y: y2 },
    ];
  }
  const midY = (y1 + y2) / 2;
  return [
    { x: x1, y: y1 },
    { x: x1 + offset, y: y1 },
    { x: x1 + offset, y: midY },
    { x: x2 - offset, y: midY },
    { x: x2 - offset, y: y2 },
    { x: x2, y: y2 },
  ];
}

function samplePointOnPolyline(points: Point2D[], t: number): Point2D {
  let totalLen = 0;
  const segLens: number[] = [];

  for (let i = 0; i < points.length - 1; i++) {
    const dx = points[i + 1].x - points[i].x;
    const dy = points[i + 1].y - points[i].y;
    const d = Math.hypot(dx, dy);
    segLens.push(d);
    totalLen += d;
  }

  if (totalLen <= 0.001) return points[0];

  let target = ((t % 1) + 1) % 1;
  target *= totalLen;

  for (let i = 0; i < segLens.length; i++) {
    const len = segLens[i];
    if (target <= len || i === segLens.length - 1) {
      const ratio = len <= 0.001 ? 0 : target / len;
      return {
        x: points[i].x + (points[i + 1].x - points[i].x) * ratio,
        y: points[i].y + (points[i + 1].y - points[i].y) * ratio,
      };
    }
    target -= len;
  }
  return points[points.length - 1];
}

function resolveHandlePosition(
  nodeInternal: InternalNode,
  kind: 'source' | 'target',
  handleId?: string | null,
): Point2D {
  const abs = nodeInternal.internals.positionAbsolute;
  const list = nodeInternal.internals.handleBounds?.[kind];
  if (list && list.length > 0) {
    const matched =
      (handleId ? list.find((h) => h.id === handleId) : undefined) ?? list[0];
    return {
      x: abs.x + matched.x + matched.width / 2,
      y: abs.y + matched.y + matched.height / 2,
    };
  }

  const width = nodeInternal.measured?.width ?? 220;
  const height = nodeInternal.measured?.height ?? 110;
  return {
    x: kind === 'source' ? abs.x + width : abs.x,
    y: abs.y + height / 2,
  };
}

/**
 * Viewport-Synced Transparent Canvas 2D High-Frequency Square Pulse Layer.
 * Reads viewport (x, y, zoom), node internals, and runtime telemetry directly
 * inside requestAnimationFrame with ZERO React re-renders.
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
    let phase = 0;

    const renderFrame = (now: number) => {
      const dtSec = Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;

      const runtime = useRuntimeStore.getState();
      const speed = runtime.speed;
      if (speed > 0) {
        phase += dtSec * 0.14 * speed;
      }

      const rfState = storeApi.getState();
      const [vx, vy, zoom] = rfState.transform;
      const resolvedTheme = usePreferencesStore.getState().resolvedTheme;
      const palette = getCanvasPalette(resolvedTheme);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const edges = rfState.edges;
      const nodeLookup = rfState.nodeLookup;

      if (edges.length > 0) {
        ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * vx, dpr * vy);

        const blockSize = 5.5;
        const halfBlock = blockSize / 2;

        for (let eIdx = 0; eIdx < edges.length; eIdx++) {
          const edge = edges[eIdx];
          const edgeMetric = runtime.edgesById[edge.id];
          if (!edgeMetric || (!edgeMetric.active && !edgeMetric.blocked)) {
            continue;
          }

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

          const polyline = buildOrthogonalPolyline(
            start.x,
            start.y,
            end.x,
            end.y,
          );

          const data = edge.data as EngineeringEdgeData | undefined;
          const utilization = edgeMetric.utilization;
          const flowSpeed = edgeMetric.blocked ? 0 : edgeMetric.flowSpeed;

          const particleColor = edgeMetric.blocked
            ? palette.red
            : utilization > 0.92
              ? palette.orange
              : toneToColor(edgeMetric.itemTone ?? data?.tone, palette);

          ctx.fillStyle = particleColor;

          const pulseCount = edgeMetric.blocked ? 3 : 4;
          for (let p = 0; p < pulseCount; p++) {
            const t = edgeMetric.blocked
              ? (p + 0.5) / pulseCount
              : (phase * flowSpeed + p / pulseCount + eIdx * 0.13) % 1;
            const pt = samplePointOnPolyline(polyline, t);
            ctx.fillRect(pt.x - halfBlock, pt.y - halfBlock, blockSize, blockSize);
          }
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
      className="pointer-events-none absolute inset-0 z-[5]"
    />
  );
}
