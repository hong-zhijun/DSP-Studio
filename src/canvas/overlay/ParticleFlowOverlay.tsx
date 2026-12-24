import { useStoreApi, type InternalNode } from '@xyflow/react';
import { useEffect, useRef } from 'react';
import { canvasRenderBridge } from '@/canvas/CanvasLodContext';
import {
  buildBeltEdgeGeometry,
  buildManualBeltPreviewPoints,
  buildPolylineGeometryFromPoints,
  computeUndergroundLegGeometry,
  getEdgeSpatialIndex,
  resolveHandlePosition,
  resolveNodeHandlePositionFromGraph,
  sampleGeometryAtDistance,
  type Point2D,
  type PolylineGeometry,
  type ResolvedHandle,
} from '@/canvas/beltGeometry';
import {
  canPlaceSingleNodeAt,
  estimateNodeSize,
  getNodeSpatialIndex,
  snapPointToCanvasGrid,
  type IndexedNodeEntry,
  type NodeSpatialIndex,
} from '@/canvas/layoutCollision';
import { findSprayCoaterBeltSlot } from '@/canvas/sprayCoater';
import { useCanvasInteractionStore } from '@/canvas/useCanvasInteractionStore';
import { BELT_SPECS, type BeltTier } from '@/data/belts';
import { BUILDINGS_BY_ID, type BuildingId } from '@/data/buildings';
import { ITEMS_BY_ID, getPrimaryStoredItemId, type ItemId } from '@/data/items';
import { getNodePorts } from '@/data/ports';
import { RECIPES_BY_ID } from '@/data/recipes';
import {
  SORTER_SPECS,
  countEdgeSorters,
  type SorterTier,
} from '@/data/sorters';
import type { NodeRuntimeMetrics } from '@/engine/protocol';
import { useGraphStore, usePreferencesStore, useRuntimeStore } from '@/stores';
import { getCanvasPalette, type CanvasPalette } from '@/styles/canvasPalette';
import type {
  EngineeringEdgeData,
  FactoryNodeData,
  ProliferatorTier,
  SemanticTone,
} from '@/types';

type DecodedIcon = ImageBitmap | HTMLImageElement;

// Singleton pre-decoded item & building icon bitmap caches (zero decode jank during rAF)
const itemIconCache = new Map<ItemId, DecodedIcon | 'loading' | 'failed'>();
const buildingIconCache = new Map<
  BuildingId,
  DecodedIcon | 'loading' | 'failed'
>();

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

function getPredecodedBuildingIcon(buildingId: BuildingId): DecodedIcon | null {
  const cached = buildingIconCache.get(buildingId);
  if (cached && cached !== 'loading' && cached !== 'failed') {
    return cached;
  }
  if (cached === 'loading' || cached === 'failed') {
    return null;
  }

  buildingIconCache.set(buildingId, 'loading');
  const img = new Image();
  img.decoding = 'async';
  img.src = `/icons/buildings/${buildingId}.png`;
  img.onload = () => {
    if (typeof createImageBitmap === 'function') {
      createImageBitmap(img)
        .then((bmp) => {
          buildingIconCache.set(buildingId, bmp);
        })
        .catch(() => {
          buildingIconCache.set(buildingId, img);
        });
    } else {
      buildingIconCache.set(buildingId, img);
    }
  };
  img.onerror = () => {
    buildingIconCache.set(buildingId, 'failed');
  };
  return null;
}

const MATRIX_SPECTRUM_ORDER: ReadonlyArray<{
  itemId: ItemId;
  paletteKey:
    | 'matrixBlue'
    | 'matrixRed'
    | 'matrixYellow'
    | 'matrixPurple'
    | 'matrixGreen'
    | 'matrixWhite';
}> = [
  { itemId: 'em_matrix', paletteKey: 'matrixBlue' },
  { itemId: 'energy_matrix', paletteKey: 'matrixRed' },
  { itemId: 'structure_matrix', paletteKey: 'matrixYellow' },
  { itemId: 'information_matrix', paletteKey: 'matrixPurple' },
  { itemId: 'gravity_matrix', paletteKey: 'matrixGreen' },
  { itemId: 'universe_matrix', paletteKey: 'matrixWhite' },
];

function resolveMatrixLabActiveColors(
  data: FactoryNodeData,
  metric: NodeRuntimeMetrics | undefined,
  palette: CanvasPalette,
): string[] {
  if (!data.enabled || !metric) return [];

  const activeSet = new Set<ItemId>();
  const inputs = metric.inputBuffers;
  if (inputs && inputs.length > 0) {
    for (let i = 0; i < inputs.length; i++) {
      const buf = inputs[i];
      if (buf.itemId && buf.amount > 0.01) {
        activeSet.add(buf.itemId);
      }
    }
  }

  if (data.labMode !== 'research') {
    const isProducing =
      metric.status === 'RUN' || metric.throughputPerMin > 0.1;
    const outputs = metric.outputBuffers;
    if (outputs && outputs.length > 0) {
      for (let i = 0; i < outputs.length; i++) {
        const buf = outputs[i];
        if (buf.itemId && (buf.amount > 0.01 || isProducing)) {
          activeSet.add(buf.itemId);
        }
      }
    }
    if (isProducing && data.recipeId) {
      const recipe = RECIPES_BY_ID[data.recipeId];
      if (recipe) {
        for (let i = 0; i < recipe.outputs.length; i++) {
          activeSet.add(recipe.outputs[i].itemId);
        }
      }
    }
  }

  if (activeSet.size === 0) return [];

  const colors: string[] = [];
  for (let i = 0; i < MATRIX_SPECTRUM_ORDER.length; i++) {
    const ch = MATRIX_SPECTRUM_ORDER[i];
    if (activeSet.has(ch.itemId)) {
      colors.push(palette[ch.paletteKey]);
    }
  }
  return colors;
}

function pointOnRectPerimeter(
  x: number,
  y: number,
  w: number,
  h: number,
  dist: number,
): Point2D {
  const perim = 2 * (w + h);
  const d = ((dist % perim) + perim) % perim;
  if (d <= w) return { x: x + d, y };
  if (d <= w + h) return { x: x + w, y: y + (d - w) };
  if (d <= 2 * w + h) return { x: x + w - (d - w - h), y: y + h };
  return { x, y: y + h - (d - 2 * w - h) };
}

function traceRectPerimeterArc(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  tStart: number,
  tSpan: number,
): Point2D {
  const perim = 2 * (w + h);
  const startDist = (((tStart % 1) + 1) % 1) * perim;
  const endDist = startDist + Math.max(0.001, Math.min(0.999, tSpan)) * perim;
  const corners = [w, w + h, 2 * w + h, perim, perim + w, perim + w + h, perim + 2 * w + h];

  const p0 = pointOnRectPerimeter(x, y, w, h, startDist);
  ctx.beginPath();
  ctx.moveTo(p0.x, p0.y);
  for (let i = 0; i < corners.length; i++) {
    const c = corners[i];
    if (c > startDist && c < endDist) {
      const pc = pointOnRectPerimeter(x, y, w, h, c);
      ctx.lineTo(pc.x, pc.y);
    }
  }
  const pEnd = pointOnRectPerimeter(x, y, w, h, endDist);
  ctx.lineTo(pEnd.x, pEnd.y);
  return pEnd;
}

function resolveNodeDisplayItemId(
  data: FactoryNodeData,
  metric: NodeRuntimeMetrics | undefined,
): ItemId | null {
  if (data.recipeId) {
    const r = RECIPES_BY_ID[data.recipeId];
    if (r?.outputs[0]?.itemId) return r.outputs[0].itemId;
  }
  if (data.buildingId === 'ore_vein') {
    return data.veinResource ?? 'iron_ore';
  }
  if (metric?.activeItemId) return metric.activeItemId;
  const primaryStored = getPrimaryStoredItemId(metric?.storageSummary);
  if (primaryStored) {
    return primaryStored;
  }
  if (data.storageOutFilter) return data.storageOutFilter;
  if (data.splitterFilterItem) return data.splitterFilterItem;
  if (data.buildingId === 'water_pump') return 'water';
  if (data.buildingId === 'oil_extractor') return 'crude_oil';
  if (data.buildingId === 'blueprint_module' && data.blueprint) {
    for (let i = 0; i < data.blueprint.outputPorts.length; i++) {
      const pItem = data.blueprint.outputPorts[i].itemId;
      if (pItem) return pItem;
    }
  }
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

function getSprayTierColor(
  sprayLevel: ProliferatorTier,
  palette: CanvasPalette,
): string | null {
  switch (sprayLevel) {
    case 1:
      return palette.orange;
    case 2:
      return palette.teal;
    case 3:
      return palette.blue;
    default:
      return null;
  }
}

function drawCadGridScreenSpace(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  vx: number,
  vy: number,
  zoom: number,
  palette: CanvasPalette,
): void {
  const minor = Math.max(8, 20 * zoom);
  const major = minor * 5;

  const startXMinor = ((vx % minor) + minor) % minor;
  const startYMinor = ((vy % minor) + minor) % minor;
  const startXMajor = ((vx % major) + major) % major;
  const startYMajor = ((vy % major) + major) % major;

  ctx.lineWidth = 1;
  ctx.strokeStyle = palette.gridMinor;
  ctx.beginPath();
  for (let x = startXMinor; x <= width; x += minor) {
    const xr = Math.round(x) + 0.5;
    ctx.moveTo(xr, 0);
    ctx.lineTo(xr, height);
  }
  for (let y = startYMinor; y <= height; y += minor) {
    const yr = Math.round(y) + 0.5;
    ctx.moveTo(0, yr);
    ctx.lineTo(width, yr);
  }
  ctx.stroke();

  ctx.strokeStyle = palette.gridMajor;
  ctx.beginPath();
  for (let x = startXMajor; x <= width; x += major) {
    const xr = Math.round(x) + 0.5;
    ctx.moveTo(xr, 0);
    ctx.lineTo(xr, height);
  }
  for (let y = startYMajor; y <= height; y += major) {
    const yr = Math.round(y) + 0.5;
    ctx.moveTo(0, yr);
    ctx.lineTo(width, yr);
  }
  ctx.stroke();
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

  // 3. Animated directional chevrons — direct segment vector math in ONE batched stroke (zero save/rotate/restore)
  if (!drawChevrons || geom.totalLen < 22) return;

  const step = 20;
  ctx.strokeStyle = arrowColor;
  ctx.lineWidth = 1.3;
  ctx.lineCap = 'square';
  ctx.beginPath();

  let targetDist = ((chevronOffset % step) + step) % step;
  if (targetDist < 8) targetDist += step;
  const maxDist = geom.totalLen - 8;
  const segLens = geom.segLens;
  let segStartDist = 0;

  for (let sIdx = 0; sIdx < segLens.length && targetDist < maxDist; sIdx++) {
    const segLen = segLens[sIdx];
    if (segLen < 0.5) continue;
    const segEndDist = segStartDist + segLen;
    if (targetDist < segEndDist) {
      const p0 = pts[sIdx];
      const p1 = pts[sIdx + 1];
      const ux = (p1.x - p0.x) / segLen;
      const uy = (p1.y - p0.y) / segLen;
      const px = -uy;
      const py = ux;
      while (targetDist < segEndDist && targetDist < maxDist) {
        const local = targetDist - segStartDist;
        const cx = p0.x + ux * local;
        const cy = p0.y + uy * local;
        ctx.moveTo(cx - ux * 3 - px * 3.2, cy - uy * 3 - py * 3.2);
        ctx.lineTo(cx + ux * 2, cy + uy * 2);
        ctx.lineTo(cx - ux * 3 + px * 3.2, cy - uy * 3 + py * 3.2);
        targetDist += step;
      }
    }
    segStartDist = segEndDist;
  }
  ctx.stroke();
}

function getVirtualOrDomNodeTopAnchor(
  nodeId: string,
  nodeLookup: ReadonlyMap<string, InternalNode>,
  nodeSpatial: NodeSpatialIndex | null,
): { x: number; y: number; selected: boolean } | null {
  const internal = nodeLookup.get(nodeId);
  if (internal?.measured?.width) {
    const abs = internal.internals.positionAbsolute;
    const w = internal.measured.width;
    const h = internal.measured.height ?? 120;
    return {
      x: abs.x + w / 2,
      y: abs.y + Math.min(18, h * 0.16),
      selected: Boolean(internal.selected),
    };
  }
  const entry = nodeSpatial?.entryById.get(nodeId);
  if (!entry) return null;
  const b = entry.bounds;
  return {
    x: b.x + b.width / 2,
    y: b.y + Math.min(18, b.height * 0.16),
    selected: Boolean(entry.node.selected),
  };
}

function resolveVirtualOrDomHandle(
  nodeId: string,
  kind: 'source' | 'target',
  handleId: string | null | undefined,
  nodeLookup: ReadonlyMap<string, InternalNode>,
  nodeSpatial: NodeSpatialIndex | null,
): ResolvedHandle | null {
  const internal = nodeLookup.get(nodeId);
  if (internal?.measured?.width) {
    return resolveHandlePosition(internal, kind, handleId);
  }
  const graphNode = nodeSpatial?.nodeById.get(nodeId);
  if (!graphNode) return null;
  return resolveNodeHandlePositionFromGraph(graphNode, kind, handleId);
}

function resolveNodeSemanticColor(
  entry: IndexedNodeEntry,
  metric: NodeRuntimeMetrics | undefined,
  palette: CanvasPalette,
): string {
  const data = entry.node.data;
  if (!data.enabled) return palette.fgMuted;
  const status = metric?.status;
  if (status === 'STARVED' || status === 'BLOCKED') return palette.red;
  if (status === 'IDLE' || status === 'HALT') return palette.fgMuted;
  if (data.buildingId === 'blueprint_module') return palette.purple;
  const def = BUILDINGS_BY_ID[data.buildingId];
  return toneToColor(def?.accent, palette);
}

function drawMacroSchematicNodes(
  ctx: CanvasRenderingContext2D,
  nodeSpatial: NodeSpatialIndex,
  nodeLookup: ReadonlyMap<string, InternalNode>,
  nodesById: Record<string, NodeRuntimeMetrics>,
  conflictingNodeIds: ReadonlySet<string>,
  viewMinX: number,
  viewMinY: number,
  viewMaxX: number,
  viewMaxY: number,
  zoom: number,
  palette: CanvasPalette,
): void {
  const mountedDomIds = canvasRenderBridge.mountedDomNodeIds;
  const visibleCards: IndexedNodeEntry[] = [];
  const visibleCompacts: IndexedNodeEntry[] = [];

  nodeSpatial.forEachInRect(viewMinX, viewMinY, viewMaxX, viewMaxY, (entry) => {
    const id = entry.node.id;
    if (mountedDomIds.has(id) && nodeLookup.get(id)?.measured?.width) {
      return;
    }
    if (entry.isCompact) {
      visibleCompacts.push(entry);
    } else {
      visibleCards.push(entry);
    }
  });

  if (visibleCards.length === 0 && visibleCompacts.length === 0) return;

  // Compact belt-mounted nodes (belt junctions, tunnel portals & spray coaters)
  if (visibleCompacts.length > 0) {
    ctx.fillStyle = palette.bgPanel;
    ctx.beginPath();
    for (let i = 0; i < visibleCompacts.length; i++) {
      const b = visibleCompacts[i].bounds;
      ctx.rect(b.x + 1, b.y + 1, b.width - 2, b.height - 2);
    }
    ctx.fill();

    ctx.lineWidth = Math.max(1.2, 1 / Math.max(zoom, 0.25));
    ctx.strokeStyle = palette.borderStrong;
    ctx.beginPath();
    for (let i = 0; i < visibleCompacts.length; i++) {
      const e = visibleCompacts[i];
      if (e.node.selected) continue;
      const b = e.bounds;
      ctx.rect(b.x + 1, b.y + 1, b.width - 2, b.height - 2);
    }
    ctx.stroke();

    ctx.strokeStyle = palette.teal;
    ctx.beginPath();
    for (let i = 0; i < visibleCompacts.length; i++) {
      const e = visibleCompacts[i];
      if (!e.node.selected) continue;
      const b = e.bounds;
      ctx.rect(b.x, b.y, b.width, b.height);
    }
    ctx.stroke();
  }

  if (visibleCards.length === 0) return;

  // Pass 1: Batched card body fill, header strip fill, and inner data-slot fill (always drawn at every zoom)
  ctx.fillStyle = palette.bgPanel;
  ctx.beginPath();
  for (let i = 0; i < visibleCards.length; i++) {
    const b = visibleCards[i].bounds;
    ctx.rect(b.x, b.y, b.width, b.height);
  }
  ctx.fill();

  ctx.fillStyle = palette.bgHeader;
  ctx.beginPath();
  for (let i = 0; i < visibleCards.length; i++) {
    const b = visibleCards[i].bounds;
    ctx.rect(b.x + 1, b.y + 1, b.width - 2, Math.min(34, b.height * 0.34));
  }
  ctx.fill();

  ctx.fillStyle = palette.bgCell;
  ctx.beginPath();
  for (let i = 0; i < visibleCards.length; i++) {
    const b = visibleCards[i].bounds;
    const hdrH = Math.min(34, b.height * 0.34);
    const slotY = b.y + hdrH + 7;
    const slotH = Math.max(18, b.height - hdrH - 22);
    ctx.rect(b.x + 9, slotY, b.width - 18, slotH);
    // Bottom segmented bar track
    ctx.rect(b.x + 9, b.y + b.height - 10, b.width - 18, 5);
  }
  ctx.fill();

  // Pass 2: Header divider + card borders (normal / selected / conflicting)
  const borderWidth = Math.max(1.2, 1.15 / Math.max(zoom, 0.06));
  const selectedCards: IndexedNodeEntry[] = [];
  const conflictCards: IndexedNodeEntry[] = [];

  ctx.strokeStyle = palette.borderSubtle;
  ctx.lineWidth = Math.max(1, 0.8 / Math.max(zoom, 0.12));
  ctx.beginPath();
  for (let i = 0; i < visibleCards.length; i++) {
    const b = visibleCards[i].bounds;
    const hdrY = b.y + Math.min(34, b.height * 0.34);
    ctx.moveTo(b.x + 1, hdrY);
    ctx.lineTo(b.x + b.width - 1, hdrY);
  }
  ctx.stroke();

  ctx.strokeStyle = palette.borderStrong;
  ctx.lineWidth = borderWidth;
  ctx.beginPath();
  for (let i = 0; i < visibleCards.length; i++) {
    const entry = visibleCards[i];
    if (conflictingNodeIds.has(entry.node.id)) {
      conflictCards.push(entry);
      continue;
    }
    if (entry.node.selected) {
      selectedCards.push(entry);
      continue;
    }
    const b = entry.bounds;
    ctx.rect(b.x, b.y, b.width, b.height);
  }
  ctx.stroke();

  if (selectedCards.length > 0) {
    ctx.strokeStyle = palette.tealSoft;
    ctx.lineWidth = Math.max(4, 3 / Math.max(zoom, 0.08));
    ctx.beginPath();
    for (let i = 0; i < selectedCards.length; i++) {
      const b = selectedCards[i].bounds;
      ctx.rect(b.x - 1, b.y - 1, b.width + 2, b.height + 2);
    }
    ctx.stroke();

    ctx.strokeStyle = palette.teal;
    ctx.lineWidth = Math.max(2, 1.6 / Math.max(zoom, 0.08));
    ctx.beginPath();
    for (let i = 0; i < selectedCards.length; i++) {
      const b = selectedCards[i].bounds;
      ctx.rect(b.x, b.y, b.width, b.height);
    }
    ctx.stroke();
  }

  if (conflictCards.length > 0) {
    ctx.strokeStyle = palette.red;
    ctx.lineWidth = Math.max(2.4, 1.8 / Math.max(zoom, 0.08));
    ctx.beginPath();
    for (let i = 0; i < conflictCards.length; i++) {
      const b = conflictCards[i].bounds;
      ctx.rect(b.x, b.y, b.width, b.height);
    }
    ctx.stroke();
  }

  // Pass 3: Batched 3px left semantic status bars, top-right status badge pills, and bottom progress fill
  const accentBuckets = new Map<string, IndexedNodeEntry[]>();
  for (let i = 0; i < visibleCards.length; i++) {
    const entry = visibleCards[i];
    const col = resolveNodeSemanticColor(
      entry,
      nodesById[entry.node.id],
      palette,
    );
    let bucket = accentBuckets.get(col);
    if (!bucket) {
      bucket = [];
      accentBuckets.set(col, bucket);
    }
    bucket.push(entry);
  }

  const barW = Math.max(3.5, 2 / Math.max(zoom, 0.08));
  for (const [col, list] of accentBuckets) {
    ctx.fillStyle = col;
    ctx.beginPath();
    for (let i = 0; i < list.length; i++) {
      const entry = list[i];
      const b = entry.bounds;
      // Left 3px accent bar
      ctx.rect(b.x, b.y, barW, b.height);
      // Top-right status badge pill
      ctx.rect(b.x + b.width - 44, b.y + 8, 36, 16);
      // Bottom buffer/load progress fill
      const m = nodesById[entry.node.id];
      const ratio = Math.max(
        0,
        Math.min(1, m?.bufferRatio ?? m?.loadRatio ?? (entry.node.data.enabled ? 0.65 : 0)),
      );
      if (ratio > 0.03) {
        ctx.rect(
          b.x + 9,
          b.y + b.height - 10,
          (b.width - 18) * ratio,
          5,
        );
      }
    }
    ctx.fill();
  }

  // Pass 4: Batched Square Input (blue) & Output (teal) Port Terminals (always drawn at every zoom)
  const portHalf = Math.max(4, 1.5 / Math.max(zoom, 0.08));
  const portSize = portHalf * 2;
  ctx.fillStyle = palette.blue;
  ctx.beginPath();
  for (let i = 0; i < visibleCards.length; i++) {
    const entry = visibleCards[i];
    const ports = getNodePorts(entry.node.data);
    for (let p = 0; p < ports.inputs.length; p++) {
      const h = resolveNodeHandlePositionFromGraph(
        entry.node,
        'target',
        ports.inputs[p].id,
      );
      ctx.rect(h.x - portHalf, h.y - portHalf, portSize, portSize);
    }
  }
  ctx.fill();

  ctx.fillStyle = palette.teal;
  ctx.beginPath();
  for (let i = 0; i < visibleCards.length; i++) {
    const entry = visibleCards[i];
    const ports = getNodePorts(entry.node.data);
    for (let p = 0; p < ports.outputs.length; p++) {
      const h = resolveNodeHandlePositionFromGraph(
        entry.node,
        'source',
        ports.outputs[p].id,
      );
      ctx.rect(h.x - portHalf, h.y - portHalf, portSize, portSize);
    }
  }
  ctx.fill();

  // Pass 5: Pre-decoded Building Icon & Recipe/Resource Item Icon inside every card (hardware ImageBitmap)
  if (visibleCards.length <= 4500) {
    for (let i = 0; i < visibleCards.length; i++) {
      const entry = visibleCards[i];
      const b = entry.bounds;
      const data = entry.node.data;
      const metric = nodesById[entry.node.id];
      const hdrH = Math.min(34, b.height * 0.34);

      const bIcon = getPredecodedBuildingIcon(data.buildingId);
      if (bIcon) {
        const bSz = Math.min(24, hdrH - 6);
        ctx.drawImage(bIcon, b.x + 8, b.y + (hdrH - bSz) / 2, bSz, bSz);
      }

      const itemId = resolveNodeDisplayItemId(data, metric);
      if (itemId) {
        const iIcon = getPredecodedItemIcon(itemId);
        if (iIcon) {
          const slotY = b.y + hdrH + 7;
          const slotH = Math.max(18, b.height - hdrH - 22);
          const iSz = Math.min(24, slotH - 4);
          ctx.drawImage(
            iIcon,
            b.x + 14,
            slotY + (slotH - iSz) / 2,
            iSz,
            iSz,
          );
        }
      }
    }
  }

  // Pass 6: Crisp typography when >= 0.11, or batched crisp text-density bars when < 0.11 (sub-pixel glyph scale)
  if (zoom >= 0.11 && visibleCards.length <= 1600) {
    ctx.font =
      '700 11.5px "JetBrains Mono", "SFMono-Regular", Consolas, "PingFang SC", monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    for (let i = 0; i < visibleCards.length; i++) {
      const entry = visibleCards[i];
      const b = entry.bounds;
      const data = entry.node.data;
      const metric = nodesById[entry.node.id];
      const hdrH = Math.min(34, b.height * 0.34);
      const code =
        data.buildingId === 'blueprint_module'
          ? (data.blueprint?.code ?? 'MOD')
          : (BUILDINGS_BY_ID[data.buildingId]?.code ?? 'UNT');
      const stackTxt = data.stackCount > 1 ? `×${data.stackCount}` : '';
      const rawTitle = `[${code}${stackTxt}] ${data.label}`;
      const maxChars = Math.max(7, Math.floor((b.width - 84) / 7));
      const title =
        rawTitle.length > maxChars
          ? `${rawTitle.slice(0, maxChars - 1)}…`
          : rawTitle;
      ctx.fillStyle = palette.fgPrimary;
      ctx.fillText(title, b.x + 36, b.y + hdrH / 2 + 0.5);

      const slotY = b.y + hdrH + 7;
      const slotH = Math.max(18, b.height - hdrH - 22);
      const itemId = resolveNodeDisplayItemId(data, metric);
      const subName = data.recipeId
        ? (RECIPES_BY_ID[data.recipeId]?.name ?? data.label)
        : itemId
          ? (ITEMS_BY_ID[itemId]?.name ?? data.label)
          : data.label;
      ctx.fillStyle = palette.fgSecondary;
      ctx.fillText(
        subName.length > 10 ? `${subName.slice(0, 9)}…` : subName,
        b.x + 42,
        slotY + slotH / 2 + 0.5,
      );
    }
  } else {
    // Sub-pixel glyph scale (< 11% zoom): render crisp schematic text bars so cards keep full visual weight
    ctx.fillStyle = palette.fgPrimary;
    ctx.globalAlpha = 0.78;
    ctx.beginPath();
    for (let i = 0; i < visibleCards.length; i++) {
      const b = visibleCards[i].bounds;
      const hdrH = Math.min(34, b.height * 0.34);
      ctx.rect(b.x + 36, b.y + hdrH / 2 - 4, Math.max(36, b.width - 92), 8);
    }
    ctx.fill();

    ctx.fillStyle = palette.fgSecondary;
    ctx.globalAlpha = 0.62;
    ctx.beginPath();
    for (let i = 0; i < visibleCards.length; i++) {
      const b = visibleCards[i].bounds;
      const hdrH = Math.min(34, b.height * 0.34);
      const slotY = b.y + hdrH + 7;
      const slotH = Math.max(18, b.height - hdrH - 22);
      ctx.rect(
        b.x + 42,
        slotY + slotH / 2 - 4,
        Math.max(40, b.width - 64),
        8,
      );
    }
    ctx.fill();
    ctx.globalAlpha = 1;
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
    let dpr = Math.min(window.devicePixelRatio || 1, 3);

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const rect = parent.getBoundingClientRect();
      width = Math.max(1, Math.floor(rect.width));
      height = Math.max(1, Math.floor(rect.height));
      dpr = Math.min(window.devicePixelRatio || 1, 3);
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

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      fCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      fCtx.clearRect(0, 0, width, height);

      // Layer 0: Crisp dual-layer orthogonal CAD grid in screen space (2 strokes total, zero React re-renders)
      if (prefs.showGrid && zoom > 0.01) {
        drawCadGridScreenSpace(ctx, width, height, vx, vy, zoom, palette);
      }

      const graphState = useGraphStore.getState();
      const activeBoardId = graphState.activeBoardId;
      const currGraph = graphState.graphs[activeBoardId];
      const boardNodes = currGraph?.nodes ?? [];
      const boardEdges = currGraph?.edges ?? [];
      const nodeLookup = rfState.nodeLookup;
      const nodeSpatial =
        boardNodes.length > 0 ? getNodeSpatialIndex(boardNodes) : null;
      const edgeSpatial =
        boardNodes.length > 0 && boardEdges.length > 0
          ? getEdgeSpatialIndex(boardNodes, boardEdges)
          : null;

      // World-space viewport culling bounds (padded by 80px)
      const pad = zoom > 0.01 ? 80 / zoom : 80;
      const viewMinX = zoom > 0.01 ? -vx / zoom - pad : -Infinity;
      const viewMinY = zoom > 0.01 ? -vy / zoom - pad : -Infinity;
      const viewMaxX = zoom > 0.01 ? (width - vx) / zoom + pad : Infinity;
      const viewMaxY = zoom > 0.01 ? (height - vy) / zoom + pad : Infinity;

      const interaction = useCanvasInteractionStore.getState();
      const edgeWpPreview = interaction.edgeWaypointPreview;
      const mountedDomEdgeIds = canvasRenderBridge.mountedDomEdgeIds;

      const edgeStatusPills: Array<{
        x: number;
        y: number;
        text: string;
        color: string;
      }> = [];

      // Layer 1: Spatial-culled conveyor belts, underground dashed spans & vein links
      if (edgeSpatial && zoom > 0.01) {
        ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * vx, dpr * vy);

        // LOD cross-fade centered at zoom = 0.65 (0.58 -> 0.72)
        const iconAlpha = Math.max(0, Math.min(1, (zoom - 0.58) / 0.14));
        const showChevrons = zoom >= 0.36;
        const isExtremeMacroBeltLod = zoom < 0.22;
        const macroRailBuckets = isExtremeMacroBeltLod
          ? new Map<string, Point2D[][]>()
          : null;
        const macroCargoBuckets = isExtremeMacroBeltLod
          ? new Map<string, number[]>()
          : null;

        edgeSpatial.forEachInRect(
          viewMinX,
          viewMinY,
          viewMaxX,
          viewMaxY,
          (entry) => {
            const edge = entry.edge;
            const eIdx = entry.index;
            const edgeData = edge.data as EngineeringEdgeData | undefined;
            const isMountedInDom = mountedDomEdgeIds.has(edge.id);

            // Use pre-built spatial geometry unless endpoint is actively sub-grid dragging in DOM or waypoint-previewing
            let geom = entry.geom;
            const hasWpPreview =
              edgeWpPreview !== null && edgeWpPreview.edgeId === edge.id;
            const srcInt = nodeLookup.get(edge.source);
            const tgtInt = nodeLookup.get(edge.target);
            const srcMovedSubgrid =
              Boolean(srcInt?.measured?.width) &&
              (Math.abs(
                srcInt!.internals.positionAbsolute.x - entry.srcNode.position.x,
              ) > 0.5 ||
                Math.abs(
                  srcInt!.internals.positionAbsolute.y - entry.srcNode.position.y,
                ) > 0.5);
            const tgtMovedSubgrid =
              Boolean(tgtInt?.measured?.width) &&
              (Math.abs(
                tgtInt!.internals.positionAbsolute.x - entry.tgtNode.position.x,
              ) > 0.5 ||
                Math.abs(
                  tgtInt!.internals.positionAbsolute.y - entry.tgtNode.position.y,
                ) > 0.5);

            if (hasWpPreview || srcMovedSubgrid || tgtMovedSubgrid) {
              const start = srcInt?.measured?.width
                ? resolveHandlePosition(srcInt, 'source', edge.sourceHandle)
                : resolveNodeHandlePositionFromGraph(
                    entry.srcNode,
                    'source',
                    edge.sourceHandle,
                  );
              const end = tgtInt?.measured?.width
                ? resolveHandlePosition(tgtInt, 'target', edge.targetHandle)
                : resolveNodeHandlePositionFromGraph(
                    entry.tgtNode,
                    'target',
                    edge.targetHandle,
                  );
              const activeWaypoints = hasWpPreview
                ? edgeWpPreview!.waypoints
                : edgeData?.waypoints;
              geom = buildBeltEdgeGeometry(
                start,
                end,
                !entry.isUnderground && !entry.isVeinCoupling
                  ? activeWaypoints
                  : undefined,
              );
              if (
                geom.maxX < viewMinX ||
                geom.minX > viewMaxX ||
                geom.maxY < viewMinY ||
                geom.minY > viewMaxY
              ) {
                return;
              }
            }

            const srcData = entry.srcNode.data;
            const tgtData = entry.tgtNode.data;
            const isVeinCoupling = entry.isVeinCoupling;
            const isUnderground = entry.isUnderground;

            const edgeMetric = runtime.edgesById[edge.id];
            const beltTier: BeltTier = edgeData?.beltTier ?? 1;
            const tierStyle = getTierVisualStyle(beltTier, palette);
            const utilization = edgeMetric?.utilization ?? 0;
            const isBlocked = Boolean(edgeMetric?.blocked);
            const isOverloaded =
              !isBlocked && !isVeinCoupling && utilization > 0.92;
            const isActive = Boolean(edgeMetric?.active);
            const isPausedWithCargo =
              speed === 0 && (edgeMetric?.flowRatePerMin ?? 0) > 0.05;
            const hasCargo = isActive || isPausedWithCargo;
            const isSelected = Boolean(edge.selected);

            const itemId = edgeMetric?.itemId ?? edgeData?.itemId ?? null;
            const stackLayers: 1 | 2 | 4 = edgeMetric?.stackLayers ?? 1;
            const sprayLevel: ProliferatorTier = edgeMetric?.sprayLevel ?? 0;
            const sprayColor = getSprayTierColor(sprayLevel, palette);
            const itemColor = isBlocked
              ? palette.red
              : isOverloaded
                ? palette.orange
                : toneToColor(edgeMetric?.itemTone ?? edgeData?.tone, palette);

            // Queue compact status nameplate for unmounted blocked/overloaded/underground edges at readable zoom
            if (
              !isMountedInDom &&
              zoom >= 0.45 &&
              edgeStatusPills.length < 64 &&
              (isBlocked || isOverloaded || isUnderground)
            ) {
              const flowRate = edgeMetric?.flowRatePerMin ?? 0;
              const cap =
                edgeMetric?.capacityPerMin ?? BELT_SPECS[beltTier].ratePerMin;
              const prefix = isUnderground
                ? (edgeData?.label ?? '地下隧道')
                : BELT_SPECS[beltTier].code;
              const isMismatch =
                isBlocked && edgeMetric?.blockedReason === 'mismatch';
              const expectedItemName =
                isMismatch && edgeMetric?.expectedItemId
                  ? ITEMS_BY_ID[edgeMetric.expectedItemId]?.name ?? null
                  : null;
              const statusTxt = isBlocked
                ? isMismatch
                  ? expectedItemName
                    ? `${prefix} · 错料(需${expectedItemName})`
                    : `${prefix} · 物料不匹配`
                  : `${prefix} · BLOCKED`
                : isOverloaded
                  ? `${prefix} · FULL ${flowRate.toFixed(0)}/${cap.toFixed(0)}/m`
                  : `${prefix} · ${flowRate.toFixed(0)}/m`;
              const pillColor = isBlocked
                ? palette.red
                : isOverloaded
                  ? palette.orange
                  : !isActive
                    ? palette.fgMuted
                    : itemColor;
              edgeStatusPills.push({
                x: geom.labelX,
                y: geom.labelY,
                text: statusTxt,
                color: pillColor,
              });
            }

            // Case A: Underground tunnel span
            if (isUnderground) {
              if (!isMountedInDom) {
                const ugStroke = isBlocked
                  ? palette.red
                  : isOverloaded
                    ? palette.orange
                    : beltTier === 3
                      ? palette.blue
                      : beltTier === 2
                        ? palette.teal
                        : palette.orange;
                ctx.save();
                ctx.globalAlpha = 0.78;
                ctx.strokeStyle = ugStroke;
                ctx.lineWidth = Math.max(2.1, 1.4 / Math.max(zoom, 0.2));
                ctx.setLineDash([7, 5]);
                ctx.beginPath();
                for (let p = 0; p < geom.points.length; p++) {
                  const pt = geom.points[p];
                  if (p === 0) ctx.moveTo(pt.x, pt.y);
                  else ctx.lineTo(pt.x, pt.y);
                }
                ctx.stroke();
                ctx.restore();
              }
              if ((hasCargo || isBlocked) && zoom >= 0.14) {
                const spacing = 46;
                const offset = isBlocked
                  ? 14
                  : (elapsedSec * tierStyle.speedPxPerSec * 0.8 + eIdx * 11) %
                    spacing;
                const ugAlpha = isBlocked ? 0.75 : 0.65;
                const ugColor = isBlocked ? palette.red : itemColor;
                for (let d = offset; d < geom.totalLen - 8; d += spacing) {
                  if (d < 8) continue;
                  const pt = sampleGeometryAtDistance(geom, d);
                  if ((stackLayers > 1 || sprayColor) && zoom >= 0.28) {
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
              return;
            }

            // Case B: Vein-to-extractor coupling
            if (isVeinCoupling) {
              if (!isMountedInDom) {
                ctx.save();
                ctx.globalAlpha = 0.65;
                ctx.strokeStyle = isBlocked ? palette.red : palette.blue;
                ctx.lineWidth = Math.max(1.8, 1.2 / Math.max(zoom, 0.2));
                ctx.setLineDash([4, 3]);
                ctx.beginPath();
                for (let p = 0; p < geom.points.length; p++) {
                  const pt = geom.points[p];
                  if (p === 0) ctx.moveTo(pt.x, pt.y);
                  else ctx.lineTo(pt.x, pt.y);
                }
                ctx.stroke();
                ctx.restore();
              }
              if ((hasCargo || isBlocked) && zoom >= 0.16) {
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
              return;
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

            // Extreme macro belt LOD (< 0.22): batch double-rail polylines + cargo pulses by color so 30,000 belts stay at 60Hz with full cargo motion!
            if (macroRailBuckets && macroCargoBuckets) {
              let bucket = macroRailBuckets.get(railColor);
              if (!bucket) {
                bucket = [];
                macroRailBuckets.set(railColor, bucket);
              }
              bucket.push(geom.points);

              const fillProgressMacro =
                edgeMetric?.fillProgress ?? (hasCargo || isBlocked ? 1 : 0);
              if ((hasCargo || isBlocked) && fillProgressMacro > 0.01) {
                const spacingMacro = isBlocked ? 36 : 48;
                const speedMultMacro = hasCargo ? 0.55 + utilization * 0.45 : 0;
                const offsetMacro = isBlocked
                  ? 14
                  : (elapsedSec * tierStyle.speedPxPerSec * speedMultMacro +
                      eIdx * 13) %
                    spacingMacro;
                const maxDistMacro = Math.min(
                  geom.totalLen - 10,
                  Math.max(10, geom.totalLen * fillProgressMacro),
                );
                let cBucket = macroCargoBuckets.get(itemColor);
                if (!cBucket) {
                  cBucket = [];
                  macroCargoBuckets.set(itemColor, cBucket);
                }
                for (let d = offsetMacro; d < maxDistMacro; d += spacingMacro) {
                  if (d < 10) continue;
                  const pt = sampleGeometryAtDistance(geom, d);
                  cBucket.push(pt.x, pt.y);
                }
              }
              return;
            }

            const arrowColor = isBlocked
              ? palette.redSoft
              : isOverloaded
                ? palette.orange
                : tierStyle.arrow;

            const chevronOffset =
              isBlocked || speed === 0
                ? 0
                : elapsedSec *
                  tierStyle.speedPxPerSec *
                  (isActive ? 0.72 : 0.24);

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
                const isClawBottleneck = Boolean(
                  edgeMetric?.sorterBottlenecked,
                );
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
            if ((!hasCargo && !isBlocked) || fillProgress <= 0.01) return;

            const spacing = isBlocked
              ? 24
              : Math.max(24, 42 - utilization * 14);
            const speedMult = hasCargo ? 0.55 + utilization * 0.45 : 0;
            const cargoOffset = isBlocked
              ? 14
              : (elapsedSec * tierStyle.speedPxPerSec * speedMult +
                  eIdx * 13) %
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

              if (iconAlpha > 0.01 && icon) {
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

                if (sprayColor) {
                  ctx.fillStyle = sprayColor;
                  ctx.fillRect(pt.x + 4.5, pt.y - 7.5, 3, 3);
                }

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
          },
        );

        // Flush extreme-macro batched double-rail belt polylines & flowing cargo pulses (<= 14 GPU draw calls total for 30,000+ belts!)
        if (macroRailBuckets && macroRailBuckets.size > 0) {
          ctx.lineCap = 'butt';
          ctx.lineJoin = 'round';
          const outerW = Math.max(14, 2.2 / Math.max(zoom, 0.06));
          const innerW = Math.max(9, 1.1 / Math.max(zoom, 0.06));
          ctx.lineWidth = outerW;
          for (const [col, polylines] of macroRailBuckets) {
            ctx.strokeStyle = col;
            ctx.beginPath();
            for (let i = 0; i < polylines.length; i++) {
              const pts = polylines[i];
              for (let p = 0; p < pts.length; p++) {
                if (p === 0) ctx.moveTo(pts[p].x, pts[p].y);
                else ctx.lineTo(pts[p].x, pts[p].y);
              }
            }
            ctx.stroke();
          }

          ctx.strokeStyle = palette.beltBed;
          ctx.lineWidth = innerW;
          ctx.beginPath();
          for (const polylines of macroRailBuckets.values()) {
            for (let i = 0; i < polylines.length; i++) {
              const pts = polylines[i];
              for (let p = 0; p < pts.length; p++) {
                if (p === 0) ctx.moveTo(pts[p].x, pts[p].y);
                else ctx.lineTo(pts[p].x, pts[p].y);
              }
            }
          }
          ctx.stroke();

          if (macroCargoBuckets && macroCargoBuckets.size > 0) {
            const pulseSz = Math.max(8, 2.2 / Math.max(zoom, 0.06));
            const halfSz = pulseSz / 2;
            for (const [col, coords] of macroCargoBuckets) {
              ctx.fillStyle = col;
              ctx.beginPath();
              for (let i = 0; i < coords.length; i += 2) {
                ctx.rect(coords[i] - halfSz, coords[i + 1] - halfSz, pulseSz, pulseSz);
              }
              ctx.fill();
            }
          }
        }
      }

      // Layer 2: Macro Schematic Factory Cards (drawn above belts, below flight overlay)
      if (canvasRenderBridge.macroSchematicActive && nodeSpatial && zoom > 0.01) {
        ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * vx, dpr * vy);
        drawMacroSchematicNodes(
          ctx,
          nodeSpatial,
          nodeLookup,
          runtime.nodesById,
          interaction.conflictingNodeIds,
          viewMinX,
          viewMinY,
          viewMaxX,
          viewMaxY,
          zoom,
          palette,
        );
      }

      // Draw status pills for unmounted blocked/overloaded/underground edges on top canvas
      if (edgeStatusPills.length > 0 && zoom >= 0.45) {
        fCtx.save();
        fCtx.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * vx, dpr * vy);
        fCtx.font =
          '600 10px "JetBrains Mono", "SFMono-Regular", Consolas, "PingFang SC", monospace';
        fCtx.textAlign = 'center';
        fCtx.textBaseline = 'middle';
        for (let i = 0; i < edgeStatusPills.length; i++) {
          const pill = edgeStatusPills[i];
          const tw = fCtx.measureText(pill.text).width;
          const bw = Math.ceil(tw + 12);
          const bh = 16;
          const bx = Math.round(pill.x - bw / 2);
          const by = Math.round(pill.y - bh / 2);
          fCtx.globalAlpha = 0.94;
          fCtx.fillStyle = palette.bgPanel;
          fCtx.fillRect(bx, by, bw, bh);
          fCtx.strokeStyle = pill.color;
          fCtx.lineWidth = 1;
          fCtx.strokeRect(bx, by, bw, bh);
          fCtx.fillStyle = pill.color;
          fCtx.fillText(pill.text, pill.x, pill.y + 0.5);
        }
        fCtx.restore();
      }

      // High-altitude logistics flight layer (drones + interstellar vessels)
      const flightMode = prefs.flightOverlayMode;
      const flights = runtime.global.logisticsFlights;
      if (flightMode !== 'off' && flights.length > 0 && zoom > 0.01) {
        fCtx.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * vx, dpr * vy);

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
            const p0 = getVirtualOrDomNodeTopAnchor(
              flight.sourceNodeId,
              nodeLookup,
              nodeSpatial,
            );
            const p2 = getVirtualOrDomNodeTopAnchor(
              flight.targetNodeId,
              nodeLookup,
              nodeSpatial,
            );
            if (!p0 || !p2) continue;
            if (flightMode === 'selected' && !p0.selected && !p2.selected) {
              continue;
            }

            const dx = p2.x - p0.x;
            const dy = p2.y - p0.y;
            const dist = Math.max(1, Math.hypot(dx, dy));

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

            fCtx.globalAlpha = 0.72;
            fCtx.fillStyle = palette.blue;
            fCtx.fillRect(p0.x - 2.5, p0.y - 2.5, 5, 5);
            fCtx.fillRect(p2.x - 2.5, p2.y - 2.5, 5, 5);
            fCtx.restore();

            if (zoom >= 0.14) {
              const droneCount = Math.max(
                1,
                Math.min(4, Math.ceil(flight.ratePerMin / 96)),
              );
              const legDuration = Math.max(1.8, Math.min(6.4, dist / 240));

              for (let d = 0; d < droneCount; d++) {
                const phase =
                  (elapsedSec / legDuration + d / droneCount + routeSeed * 2) %
                  2;
                const loaded = phase < 1;
                const t = loaded ? phase : 2 - phase;
                const pos = evalQuadBezier(p0, p1, p2, t);
                const heading =
                  Math.atan2(pos.ty, pos.tx) + (loaded ? 0 : Math.PI);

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
            }
            continue;
          }

          // 1b. Same-planet Box-to-Box Logistics Bot Flight
          if (flight.kind === 'bot' && flight.boardId === activeBoardId) {
            const p0 = getVirtualOrDomNodeTopAnchor(
              flight.sourceNodeId,
              nodeLookup,
              nodeSpatial,
            );
            const p2 = getVirtualOrDomNodeTopAnchor(
              flight.targetNodeId,
              nodeLookup,
              nodeSpatial,
            );
            if (!p0 || !p2) continue;
            if (flightMode === 'selected' && !p0.selected && !p2.selected) {
              continue;
            }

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

            if (zoom >= 0.16) {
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
                const heading =
                  Math.atan2(pos.ty, pos.tx) + (loaded ? 0 : Math.PI);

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
              const base = getVirtualOrDomNodeTopAnchor(
                ep.nodeId,
                nodeLookup,
                nodeSpatial,
              );
              if (!base) continue;
              if (flightMode === 'selected' && !base.selected) continue;

              const laneKey = `${ep.nodeId}:${ep.departing ? 'out' : 'in'}`;
              const laneIdx = vesselLaneCount.get(laneKey) ?? 0;
              vesselLaneCount.set(laneKey, laneIdx + 1);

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
                  (elapsedSec / 3.8 +
                    v / vesselCount +
                    routeSeed +
                    laneIdx * 0.27) %
                  1;

                if (ep.departing) {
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

      // Subtle engineering pulse alert frame on active traffic_monitor alarms (O(M) via nodeSpatial.trafficMonitors)
      if (zoom > 0.01 && nodeSpatial && nodeSpatial.trafficMonitors.length > 0) {
        let hasTransformedForAlarm = false;
        const alarmPulse = 0.38 + 0.48 * (0.5 + 0.5 * Math.sin(now * 0.0075));
        const monitors = nodeSpatial.trafficMonitors;
        for (let mIdx = 0; mIdx < monitors.length; mIdx++) {
          const monEntry = monitors[mIdx];
          const nodeId = monEntry.node.id;
          const nMetric = runtime.nodesById[nodeId];
          if (!nMetric?.monitorAlarm) continue;

          const internal = nodeLookup.get(nodeId);
          const ax = internal?.measured?.width
            ? internal.internals.positionAbsolute.x
            : monEntry.bounds.x;
          const ay = internal?.measured?.width
            ? internal.internals.positionAbsolute.y
            : monEntry.bounds.y;
          const nw = internal?.measured?.width ?? monEntry.bounds.width;
          const nh = internal?.measured?.height ?? monEntry.bounds.height;

          if (
            ax + nw < viewMinX ||
            ax > viewMaxX ||
            ay + nh < viewMinY ||
            ay > viewMaxY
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
            ax - padOut,
            ay - padOut,
            nw + padOut * 2,
            nh + padOut * 2,
          );

          const bx1 = ax - padOut - 2;
          const by1 = ay - padOut - 2;
          const bx2 = ax + nw + padOut + 2;
          const by2 = ay + nh + padOut + 2;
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

      // Multi-color chromatic resonance effect on active Matrix Labs (1..6 active matrix colors)
      if (zoom > 0.01 && nodeSpatial && nodeSpatial.matrixLabs.length > 0) {
        let hasTransformedForLabs = false;
        const labs = nodeSpatial.matrixLabs;
        const tSec = now * 0.001;

        for (let lIdx = 0; lIdx < labs.length; lIdx++) {
          const labEntry = labs[lIdx];
          const node = labEntry.node;
          const nodeId = node.id;
          const nMetric = runtime.nodesById[nodeId];
          const activeColors = resolveMatrixLabActiveColors(
            node.data,
            nMetric,
            palette,
          );
          if (activeColors.length === 0) continue;

          const internal = nodeLookup.get(nodeId);
          const ax = internal?.measured?.width
            ? internal.internals.positionAbsolute.x
            : labEntry.bounds.x;
          const ay = internal?.measured?.width
            ? internal.internals.positionAbsolute.y
            : labEntry.bounds.y;
          const nw = internal?.measured?.width ?? labEntry.bounds.width;
          const nh = internal?.measured?.height ?? labEntry.bounds.height;

          if (
            ax + nw + 16 < viewMinX ||
            ax - 16 > viewMaxX ||
            ay + nh + 16 < viewMinY ||
            ay - 52 > viewMaxY
          ) {
            continue;
          }

          if (!hasTransformedForLabs) {
            fCtx.save();
            fCtx.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * vx, dpr * vy);
            fCtx.lineCap = 'square';
            fCtx.lineJoin = 'miter';
            hasTransformedForLabs = true;
          }

          const colorCount = activeColors.length;
          const isActiveRun =
            nMetric?.status === 'RUN' || (nMetric?.throughputPerMin ?? 0) > 0.1;
          const isMk2 = node.data.buildingId === 'matrix_lab_mk2';
          const stackCount = Math.max(1, node.data.stackCount || 1);
          const seed = hashString01(nodeId);

          const padOut = 3.5;
          const rx = ax - padOut;
          const ry = ay - padOut;
          const rw = nw + padOut * 2;
          const rh = nh + padOut * 2;

          // 1. Orbiting N-color segmented energy traces around perimeter
          //    1 color -> 2 opposing streams in that color; N >= 2 -> N distinct colored streams
          const streamCount = colorCount === 1 ? 2 : colorCount;
          const orbitSpeed = isActiveRun ? (isMk2 ? 0.34 : 0.24) : 0.07;
          const orbitBase = (tSec * orbitSpeed + seed) % 1;
          const streamSpan = (isActiveRun ? 0.78 : 0.56) / streamCount;
          const breath = isActiveRun
            ? 0.8 + 0.2 * Math.sin(tSec * 4.2 + seed * 6.28)
            : 0.45 + 0.15 * Math.sin(tSec * 2.1 + seed * 6.28);

          for (let s = 0; s < streamCount; s++) {
            const color = activeColors[s % colorCount];
            const tStart = orbitBase + s / streamCount;

            // Soft outer aura
            const headPt = traceRectPerimeterArc(
              fCtx,
              rx,
              ry,
              rw,
              rh,
              tStart,
              streamSpan,
            );
            fCtx.strokeStyle = color;
            fCtx.lineWidth = isActiveRun ? 5.2 : 3.2;
            fCtx.globalAlpha = (isActiveRun ? 0.22 : 0.11) * breath;
            fCtx.stroke();

            // Crisp core trace
            fCtx.lineWidth = isActiveRun ? 2.1 : 1.4;
            fCtx.globalAlpha = (isActiveRun ? 0.92 : 0.52) * breath;
            fCtx.stroke();

            // Leading square pulse head on active run
            if (isActiveRun && zoom >= 0.28) {
              fCtx.fillStyle = color;
              fCtx.globalAlpha = 0.95;
              fCtx.fillRect(headPt.x - 2, headPt.y - 2, 4, 4);
            }
          }

          // 2. Corner CAD resonance brackets tinted by active matrix colors
          const bx1 = rx - 2.5;
          const by1 = ry - 2.5;
          const bx2 = rx + rw + 2.5;
          const by2 = ry + rh + 2.5;
          const tick = 8;
          const cornerStep =
            colorCount > 1 ? Math.floor(tSec * (isActiveRun ? 2.4 : 0.8) + seed * 10) : 0;

          fCtx.lineWidth = isActiveRun ? 2.1 : 1.5;
          fCtx.globalAlpha = (isActiveRun ? 0.88 : 0.48) * breath;
          const cornerCoords: ReadonlyArray<[number, number, number, number, number, number]> = [
            [bx1, by1 + tick, bx1, by1, bx1 + tick, by1],
            [bx2 - tick, by1, bx2, by1, bx2, by1 + tick],
            [bx2, by2 - tick, bx2, by2, bx2 - tick, by2],
            [bx1 + tick, by2, bx1, by2, bx1, by2 - tick],
          ];
          for (let c = 0; c < 4; c++) {
            const [x1, y1, xm, ym, x2, y2] = cornerCoords[c];
            fCtx.strokeStyle = activeColors[(c + cornerStep) % colorCount];
            fCtx.beginPath();
            fCtx.moveTo(x1, y1);
            fCtx.lineTo(xm, ym);
            fCtx.lineTo(x2, y2);
            fCtx.stroke();
          }

          // 3. Ascending multi-color matrix hash cubes above running labs
          if (isActiveRun && zoom >= 0.32) {
            const cubeCount = Math.min(
              12,
              3 + colorCount + (isMk2 ? 2 : 0) + (stackCount >= 3 ? 2 : 0),
            );
            const riseHeight = 24 + colorCount * 3.5;
            const riseSpeed = isMk2 ? 0.62 : 0.46;

            for (let k = 0; k < cubeCount; k++) {
              const color = activeColors[k % colorCount];
              const u = (tSec * riseSpeed + k / cubeCount + seed * 3.7) % 1;
              const xFrac = ((k * 0.6180339887 + seed * 1.7) % 1 + 1) % 1;
              const cx = ax + 16 + xFrac * Math.max(20, nw - 32);
              const cy = ay - 4 - u * riseHeight;
              const fade =
                u < 0.16 ? u / 0.16 : Math.max(0, (1 - u) / 0.84);
              const sz = u < 0.5 ? 4 : 3;

              // Subtle square aura
              fCtx.fillStyle = color;
              fCtx.globalAlpha = fade * 0.26;
              fCtx.fillRect(cx - sz * 0.5 - 1.5, cy - sz * 0.5 - 1.5, sz + 3, sz + 3);

              // Crisp matrix hash cube
              fCtx.globalAlpha = fade * 0.92;
              fCtx.fillRect(cx - sz * 0.5, cy - sz * 0.5, sz, sz);

              // Faint vertical upload stem on multi-color (3+ colors) convergence
              if (colorCount >= 3 && fade > 0.25) {
                fCtx.globalAlpha = fade * 0.32;
                fCtx.fillRect(cx - 0.5, cy + sz * 0.5, 1, 5);
              }
            }
          }
        }

        if (hasTransformedForLabs) {
          fCtx.restore();
        }
      }

      // Live manual conveyor belt routing preview (virtualization-aware)
      const manualDraft = interaction.manualBeltDraft;
      if (manualDraft && manualDraft.cursorPos) {
        const start = resolveVirtualOrDomHandle(
          manualDraft.sourceNodeId,
          'source',
          manualDraft.sourceHandle,
          nodeLookup,
          nodeSpatial,
        );
        if (start) {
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
              const tgtHandle =
                resolveVirtualOrDomHandle(
                  snap.nodeId,
                  'target',
                  snap.handleId,
                  nodeLookup,
                  nodeSpatial,
                ) ?? { x: snap.x, y: snap.y, position: snap.position };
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
              const cur = manualDraft.cursorPos;
              fCtx.strokeStyle = isError ? palette.red : palette.teal;
              fCtx.lineWidth = 1.6;
              fCtx.strokeRect(cur.x - 5, cur.y - 5, 10, 10);
            }
          }

          fCtx.restore();
        }
      }

      // Live 20px-snapped CAD placement wireframe footprint while dragging a building/blueprint from LeftPaletteSidebar
      const paletteDrag = interaction.activePaletteDrag;
      if (
        paletteDrag &&
        paletteDrag.clientX !== null &&
        paletteDrag.clientY !== null &&
        zoom > 0.01 &&
        canvas.parentElement
      ) {
        const rect = canvas.parentElement.getBoundingClientRect();
        const cx = paletteDrag.clientX;
        const cy = paletteDrag.clientY;
        if (
          cx >= rect.left &&
          cx <= rect.right &&
          cy >= rect.top &&
          cy <= rect.bottom
        ) {
          const flowX = (cx - rect.left - vx) / zoom;
          const flowY = (cy - rect.top - vy) / zoom;
          const previewBuildingId: BuildingId =
            paletteDrag.kind === 'building'
              ? (paletteDrag.buildingId as BuildingId)
              : 'blueprint_module';
          const previewBp =
            paletteDrag.kind === 'blueprint'
              ? graphState.savedBlueprints.find(
                  (b) => b.templateId === paletteDrag.templateId,
                )
              : undefined;
          const previewData: FactoryNodeData = {
            buildingId: previewBuildingId,
            label: paletteDrag.label,
            enabled: true,
            stackCount: 1,
            blueprint: previewBp,
          };
          const beltSlot =
            previewBuildingId === 'spray_coater'
              ? findSprayCoaterBeltSlot({
                  nodes: boardNodes,
                  edges: boardEdges,
                  center: { x: flowX, y: flowY },
                })
              : null;
          if (beltSlot?.ok) previewData.rotation = beltSlot.rotation;
          const est = estimateNodeSize(previewData);
          const snapped = beltSlot?.ok
            ? beltSlot.position
            : snapPointToCanvasGrid({
                x: flowX - est.width / 2,
                y: flowY - est.height / 2,
              });
          const placeOk = beltSlot
            ? beltSlot.ok
            : canPlaceSingleNodeAt(boardNodes, previewData, snapped).ok;
          const ghostColor = placeOk ? palette.teal : palette.red;
          const ghostFill = placeOk ? palette.tealSoft : palette.redSoft;

          fCtx.save();
          fCtx.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * vx, dpr * vy);
          fCtx.globalAlpha = 0.28;
          fCtx.fillStyle = ghostFill;
          fCtx.fillRect(snapped.x, snapped.y, est.width, est.height);

          fCtx.globalAlpha = 0.92;
          fCtx.strokeStyle = ghostColor;
          fCtx.lineWidth = Math.max(2, 1.6 / Math.max(zoom, 0.2));
          fCtx.setLineDash([6, 4]);
          fCtx.strokeRect(snapped.x, snapped.y, est.width, est.height);
          fCtx.setLineDash([]);

          fCtx.font =
            '700 11px "JetBrains Mono", "SFMono-Regular", Consolas, "PingFang SC", monospace';
          fCtx.fillStyle = ghostColor;
          fCtx.textAlign = 'left';
          fCtx.textBaseline = 'bottom';
          fCtx.fillText(paletteDrag.label, snapped.x, snapped.y - 5);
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
