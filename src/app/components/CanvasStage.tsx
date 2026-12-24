import {
  ConnectionLineType,
  ReactFlow,
  ReactFlowProvider,
  getSmoothStepPath,
  useReactFlow,
  useStoreApi,
  useUpdateNodeInternals,
  type Connection,
  type ConnectionLineComponentProps,
  type Edge,
  type EdgeTypes,
  type Node,
  type NodeTypes,
  type OnConnectEnd,
  type OnConnectStart,
} from '@xyflow/react';
import { Maximize2, PackageOpen, PlusCircle } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
} from 'react';
import {
  BeltJunctionNode,
  CANVAS_GRID_SIZE,
  CanvasLodContext,
  CanvasToolbar,
  EngineeringEdge,
  FactoryNode,
  ParticleFlowOverlay,
  SprayCoaterNode,
  StorageMiniNode,
  TunnelPortalNode,
  canPlaceTunnelPairAt,
  canvasRenderBridge,
  constrainSingleTunnelPortalDrag,
  estimateNodeSize,
  getNodeSpatialIndex,
  snapPointToBeltLane,
  snapPointToCanvasGrid,
  useCanvasInteractionStore,
  validateNodesPlacement,
  type NodeDomLod,
} from '@/canvas';
import {
  BELT_EDGE_BORDER_RADIUS,
  BELT_EDGE_OFFSET,
  MAGNETIC_PORT_SNAP_RADIUS_PX,
  buildBeltEdgeGeometry,
  buildManualBeltPreviewPoints,
  computeUndergroundLegGeometry,
  findMagneticTargetPort,
  getDefaultBendFirstForPosition,
  getEdgeSpatialIndex,
  getHandleOutPoint,
  pickJunctionSideHandle,
  resolveHandlePosition,
  resolveNodeHandlePositionFromGraph,
  validateSurfaceBeltRoute,
} from '@/canvas/beltGeometry';
import type { SnappedPortTarget } from '@/canvas/useCanvasInteractionStore';
import {
  AppButton,
  AppContextMenu,
  AppPopover,
  GameIcon,
  KvRow,
  StateTag,
  toast,
  useConfirm,
  type AppMenuEntry,
} from '@/components/ui';
import {
  BELT_SPECS,
  BELT_TIER_LIST,
  type BeltTier,
} from '@/data/belts';
import { BUILDINGS_BY_ID, type BuildingId } from '@/data/buildings';
import {
  BACKPACK_SLOT_LIMIT,
  ITEMS_BY_ID,
  calcSlotHeadroom,
  type ItemId,
} from '@/data/items';
import { getNodePorts, isVeinCouplingBuildingPair } from '@/data/ports';
import {
  SORTER_SPECS,
  SORTER_TIER_LIST,
  getSorterItemId,
  type SorterTier,
} from '@/data/sorters';
import {
  GAS_GIANT_BOARD_ID,
  ICE_GIANT_BOARD_ID,
  STARTER_DEFAULT_VIEWPORT,
  isFixedTerrainBuilding,
} from '@/data/starterPlanet';
import {
  getMaxBeltTier,
  getMaxSorterTier,
  getUnlockedBuildings,
} from '@/data/techTree';
import { cn } from '@/lib/cn';
import {
  demolishEdgeWithRefund,
  demolishEdgesWithRefund,
  demolishNodesWithRefund,
  extractEdgeCargoToBackpack,
  resolveEdgeSorterEndpoints,
  tryBatchRotateNodes,
  tryCommitUndergroundBeltLeg,
  tryConnectBelt,
  tryConvertEdgeToTunnel,
  tryCopySelectedNodes,
  tryDuplicateNode,
  tryFinishBeltHalfway,
  tryMergeBeltOntoEdge,
  tryPasteCopiedNodes,
  tryPlaceBlueprint,
  tryPlaceBuilding,
  tryRedoGraphAction,
  tryUndoGraphAction,
  tryUpdateNodeConfig,
  tryUpdateEdgeWaypoints,
  tryUpgradeEdgeBeltTier,
  tryUpgradeEdgeSorterTier,
} from '@/services/factoryActions';
import {
  useAuthStore,
  useEdgeRuntime,
  useGraphStore,
  usePreferencesStore,
  useRuntimeStore,
} from '@/stores';
import type { GraphHistorySnapshot } from '@/stores/useGraphStore';
import type {
  EngineeringEdgeData,
  FactoryNodeData,
  ProliferatorTier,
  SemanticTone,
} from '@/types';
import {
  DRAG_BLUEPRINT_MIME,
  DRAG_BUILDING_MIME,
  PALETTE_POINTER_DROP_EVENT,
  type PalettePointerDropDetail,
} from './LeftPaletteSidebar';

const NODE_TYPES: NodeTypes = {
  factoryNode: FactoryNode,
  beltJunction: BeltJunctionNode,
  tunnelPortal: TunnelPortalNode,
  sprayCoater: SprayCoaterNode,
  storageMini: StorageMiniNode,
};

const EDGE_TYPES: EdgeTypes = {
  engineering: EngineeringEdge,
};

const EMPTY_NODES: never[] = [];
const EMPTY_EDGES: never[] = [];

const QUICK_ADD_BUILDINGS: BuildingId[] = [
  'miner_mk1',
  'arc_smelter',
  'assembler_mk1',
  'splitter',
  'underground_tunnel',
  'matrix_lab',
];

function DragConflictBanner() {
  const conflictReason = useCanvasInteractionStore((s) => s.conflictReason);
  const manualBeltMode = useCanvasInteractionStore((s) => s.manualBeltMode);
  const manualBeltDraft = useCanvasInteractionStore((s) => s.manualBeltDraft);

  if (conflictReason) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none absolute top-3 left-1/2 z-30 -translate-x-1/2 rounded-[4px] border border-danger border-l-2 bg-panel/95 px-3 py-1.5 font-mono text-[11.5px] font-semibold text-danger shadow-panel"
      >
        BLOCKED // {conflictReason}
        {manualBeltDraft
          ? manualBeltDraft.layer === 'underground'
            ? '（请将出地口移至空地且勿交叉其他隧道，按 R 可回地上）'
            : '（按 R 切地下跨线，或按 Tab 切换拐向绕行）'
          : '（松手将回退原位）'}
      </div>
    );
  }

  if (manualBeltDraft) {
    if (manualBeltDraft.layer === 'underground') {
      return (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none absolute top-3 left-1/2 z-30 -translate-x-1/2 rounded-[4px] border border-sky border-l-2 bg-panel/95 px-3 py-1.5 font-mono text-[11.5px] font-semibold text-sky shadow-panel"
        >
          UNDERGROUND // 地下跨线 · 单击空地设置出地口（可穿地面带/建筑，禁穿地下隧道）· [R] 回地上 · 右键退回
        </div>
      );
    }

    if (manualBeltDraft.snappedTarget?.valid && !manualBeltDraft.blocked) {
      const snap = manualBeltDraft.snappedTarget;
      return (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none absolute top-3 left-1/2 z-30 -translate-x-1/2 rounded-[4px] border border-teal border-l-2 bg-panel/95 px-3 py-1.5 font-mono text-[11.5px] font-semibold text-teal shadow-panel"
        >
          SNAP LOCK // [✓ 对接: {snap.buildingLabel} · {snap.portLabel}] · 单击左键直接完成接线
        </div>
      );
    }

    const axisLabel = manualBeltDraft.bendFirst === 'hv' ? '先横后竖' : '先竖后横';
    return (
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none absolute top-3 left-1/2 z-30 -translate-x-1/2 rounded-[4px] border border-teal border-l-2 bg-panel/95 px-3 py-1.5 font-mono text-[11.5px] font-semibold text-teal shadow-panel"
      >
        GROUND // 地上铺带 · 单击打拐点 ({manualBeltDraft.waypoints.length}) · [R] 切地下 · [Tab] {axisLabel} · 双击/[Enter] 留半截带 · 右键退回
      </div>
    );
  }

  if (manualBeltMode) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none absolute top-3 left-1/2 z-30 -translate-x-1/2 rounded-[4px] border border-sky border-l-2 bg-panel/95 px-3 py-1.5 font-mono text-[11.5px] font-semibold text-sky shadow-panel"
      >
        MANUAL BELT // 手动铺带已开启：点击任意输出口或半截带端头起笔（按 B 或 Esc 退出）
      </div>
    );
  }

  return null;
}

/**
 * Custom orthogonal CAD connection preview line for native React Flow handle dragging.
 * Performs live 28px magnetic port locking and renders a 4-corner CAD reticle + status nameplate.
 */
function EngineeringConnectionLine({
  fromX,
  fromY,
  fromPosition,
  toX,
  toY,
  toPosition,
  fromNode,
  fromHandle,
}: ConnectionLineComponentProps) {
  const rfStoreApi = useStoreApi();
  const sourceNodeId = fromNode?.id ?? '';
  const sourceHandleId = fromHandle?.id ?? 'out-0';

  const evaluation = useMemo(() => {
    const graphState = useGraphStore.getState();
    const currGraph = graphState.graphs[graphState.activeBoardId];
    const nodeLookup = rfStoreApi.getState().nodeLookup;

    if (!currGraph || !sourceNodeId) {
      const [fallbackPath] = getSmoothStepPath({
        sourceX: fromX,
        sourceY: fromY,
        sourcePosition: fromPosition,
        targetX: toX,
        targetY: toY,
        targetPosition: toPosition,
        borderRadius: BELT_EDGE_BORDER_RADIUS,
        offset: BELT_EDGE_OFFSET,
      });
      return {
        svgPath: fallbackPath,
        snapped: null as SnappedPortTarget | null,
        isVeinCoupling: false,
        ok: true,
        labelText: null as string | null,
      };
    }

    const nodeById = getNodeSpatialIndex(currGraph.nodes).nodeById;
    const srcNode = nodeById.get(sourceNodeId);
    const srcInternal = nodeLookup.get(sourceNodeId);
    const startHandle = srcInternal
      ? resolveHandlePosition(srcInternal, 'source', sourceHandleId)
      : srcNode
        ? resolveNodeHandlePositionFromGraph(srcNode, 'source', sourceHandleId)
        : { x: fromX, y: fromY, position: fromPosition };

    const mag = findMagneticTargetPort({
      rawFlowPos: { x: toX, y: toY },
      sourceNodeId,
      sourceHandle: sourceHandleId,
      nodes: currGraph.nodes,
      edges: currGraph.edges,
      nodeLookup,
      radiusPx: MAGNETIC_PORT_SNAP_RADIUS_PX,
    });

    if (mag) {
      const tgtNode = nodeById.get(mag.nodeId);
      const isVeinCoupling = isVeinCouplingBuildingPair(
        srcNode?.data.buildingId,
        tgtNode?.data.buildingId,
      );
      const isUnderground =
        sourceHandleId === 'ug-out' && mag.handleId === 'ug-in';

      const geom = buildBeltEdgeGeometry(startHandle, {
        x: mag.x,
        y: mag.y,
        position: mag.position,
        nodeBounds: mag.nodeBounds,
      });

      let routeOk = true;
      let routeReason: string | null = null;
      if (mag.valid && !isVeinCoupling && !isUnderground) {
        const routeCheck = validateSurfaceBeltRoute({
          points: geom.points,
          nodes: currGraph.nodes,
          edges: currGraph.edges,
          sourceNodeId,
          targetNodeId: mag.nodeId,
        });
        routeOk = routeCheck.ok;
        routeReason = routeCheck.reason ?? null;
      }

      const finalValid = mag.valid && routeOk;
      const finalReason = !mag.valid ? mag.invalidReason : routeReason;
      const snapped: SnappedPortTarget = {
        nodeId: mag.nodeId,
        handleId: mag.handleId,
        buildingLabel: mag.buildingLabel,
        portLabel: mag.portLabel,
        x: mag.x,
        y: mag.y,
        position: mag.position,
        valid: finalValid,
        invalidReason: finalReason,
      };

      return {
        svgPath: geom.svgPath,
        snapped,
        isVeinCoupling,
        ok: finalValid,
        labelText: finalValid
          ? `[✓ 对接: ${mag.buildingLabel} · ${mag.portLabel}]`
          : `[✕ ${finalReason ?? '无法对接'}]`,
      };
    }

    const isVeinSource =
      srcNode?.data.buildingId === 'ore_vein' ||
      srcNode?.data.buildingId === 'magma_fissure';
    const [freePath] = getSmoothStepPath({
      sourceX: fromX,
      sourceY: fromY,
      sourcePosition: fromPosition,
      targetX: toX,
      targetY: toY,
      targetPosition: toPosition,
      borderRadius: BELT_EDGE_BORDER_RADIUS,
      offset: BELT_EDGE_OFFSET,
    });
    return {
      svgPath: freePath,
      snapped: null as SnappedPortTarget | null,
      isVeinCoupling: isVeinSource,
      ok: true,
      labelText: null as string | null,
    };
  }, [
    fromPosition,
    fromX,
    fromY,
    rfStoreApi,
    sourceHandleId,
    sourceNodeId,
    toPosition,
    toX,
    toY,
  ]);

  useEffect(() => {
    useCanvasInteractionStore
      .getState()
      .setSnappedPortTarget(evaluation.snapped);
  }, [evaluation.snapped]);

  const strokeColor = !evaluation.ok
    ? 'var(--accent-red)'
    : evaluation.isVeinCoupling
      ? 'var(--accent-blue)'
      : 'var(--accent-teal)';

  const snap = evaluation.snapped;
  const reticleSize = 10;
  const cornerLen = 4;

  return (
    <g className="pointer-events-none">
      <path
        d={evaluation.svgPath}
        fill="none"
        stroke={strokeColor}
        strokeWidth={snap ? 2.8 : 2.2}
        strokeDasharray={evaluation.isVeinCoupling ? '5 4' : undefined}
        strokeLinecap="square"
        strokeLinejoin="round"
      />

      {snap ? (
        <>
          {/* 20x20 CAD 4-corner lock reticle around snapped port */}
          <g
            transform={`translate(${snap.x}, ${snap.y})`}
            stroke={strokeColor}
            strokeWidth={1.75}
            fill="none"
          >
            <path
              d={`M ${-reticleSize} ${-reticleSize + cornerLen} L ${-reticleSize} ${-reticleSize} L ${-reticleSize + cornerLen} ${-reticleSize}`}
            />
            <path
              d={`M ${reticleSize - cornerLen} ${-reticleSize} L ${reticleSize} ${-reticleSize} L ${reticleSize} ${-reticleSize + cornerLen}`}
            />
            <path
              d={`M ${-reticleSize} ${reticleSize - cornerLen} L ${-reticleSize} ${reticleSize} L ${-reticleSize + cornerLen} ${reticleSize}`}
            />
            <path
              d={`M ${reticleSize - cornerLen} ${reticleSize} L ${reticleSize} ${reticleSize} L ${reticleSize} ${reticleSize - cornerLen}`}
            />
          </g>

          {/* Bilingual CAD status nameplate above target port */}
          {evaluation.labelText ? (
            <foreignObject
              x={snap.x - 160}
              y={snap.y - 38}
              width={320}
              height={24}
              className="overflow-visible"
            >
              <div className="flex justify-center">
                <div
                  className={cn(
                    'max-w-[310px] truncate rounded-[3px] border border-l-2 bg-panel/95 px-2 py-0.5 font-mono text-[10.5px] font-bold leading-tight shadow-panel',
                    evaluation.ok
                      ? 'border-teal text-teal'
                      : 'border-danger text-danger',
                  )}
                >
                  {evaluation.labelText}
                </div>
              </div>
            </foreignObject>
          ) : null}
        </>
      ) : (
        <rect
          x={toX - 3.5}
          y={toY - 3.5}
          width={7}
          height={7}
          fill="var(--bg-panel)"
          stroke={strokeColor}
          strokeWidth={1.6}
        />
      )}
    </g>
  );
}

function CadGridBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 bg-base"
    />
  );
}

const COMPACT_LOD_ENTER_ZOOM = 0.42;
const COMPACT_LOD_EXIT_ZOOM = 0.46;
const MACRO_NODE_BUDGET_ENTER = 700;
const MACRO_NODE_BUDGET_EXIT = 580;
const MACRO_SELECTED_DOM_CAP = 64;

interface ViewportTileState {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  nodeLod: NodeDomLod;
}

function computeInitialViewportTile(vp: {
  x: number;
  y: number;
  zoom: number;
}): ViewportTileState {
  const z = Math.max(vp.zoom || 1, 0.06);
  const pad = 360 / z;
  const step = 200 / z;
  return {
    minX: Math.floor((-vp.x / z - pad) / step) * step,
    minY: Math.floor((-vp.y / z - pad) / step) * step,
    maxX: Math.ceil(((1600 - vp.x) / z + pad) / step) * step,
    maxY: Math.ceil(((960 - vp.y) / z + pad) / step) * step,
    nodeLod: z < COMPACT_LOD_ENTER_ZOOM ? 'compact' : 'full',
  };
}

function ensureNodeTerrainLocked(
  n: Node<FactoryNodeData>,
): Node<FactoryNodeData> {
  if (
    isFixedTerrainBuilding(n.data.buildingId) &&
    (n.draggable !== false || n.deletable !== false)
  ) {
    return { ...n, draggable: false, deletable: false };
  }
  return n;
}

function getNodePortSignature(data: FactoryNodeData): string {
  return `${data.buildingId}|${data.rotation ?? 0}|${data.recipeId ?? ''}|${data.labMode ?? ''}|${data.receiverMode ?? ''}`;
}

function formatEdgeSprayLabel(level: ProliferatorTier): {
  short: string;
  label: string;
  tone: SemanticTone;
} {
  switch (level) {
    case 3:
      return { short: 'Mk.III喷涂', label: 'Mk.III (+25%/+100%)', tone: 'blue' };
    case 2:
      return { short: 'Mk.II喷涂', label: 'Mk.II (+20%/+50%)', tone: 'teal' };
    case 1:
      return { short: 'Mk.I喷涂', label: 'Mk.I (+12.5%/+25%)', tone: 'orange' };
    case 0:
    default:
      return { short: '未喷涂', label: '未喷涂', tone: 'muted' };
  }
}

interface EdgeQuickPopoverProps {
  edge: Edge<EngineeringEdgeData>;
  x: number;
  y: number;
  isVisitor: boolean;
  onClose: () => void;
}

function EdgeQuickPopover({
  edge,
  x,
  y,
  isVisitor,
  onClose,
}: EdgeQuickPopoverProps) {
  const edgeRuntime = useEdgeRuntime(edge.id);
  const activeGraph = useGraphStore((s) => s.graphs[s.activeBoardId]);
  const unlockedTechIds = useRuntimeStore((s) => s.global.unlockedTechIds);
  const maxUnlockedTier = getMaxBeltTier(unlockedTechIds);
  const maxUnlockedSorterTier = getMaxSorterTier(unlockedTechIds);

  const tier: BeltTier = edge.data?.beltTier ?? 1;
  const beltSpec = BELT_SPECS[tier];
  const isVeinCoupling = edge.data?.isVeinCoupling === true;
  const isUnderground =
    edge.data?.isUnderground === true ||
    (edge.sourceHandle === 'ug-out' && edge.targetHandle === 'ug-in');

  const sorterEndpoints = useMemo(
    () => resolveEdgeSorterEndpoints(edge, activeGraph?.nodes ?? EMPTY_NODES),
    [edge, activeGraph?.nodes],
  );
  const sorterCount = edgeRuntime?.sorterCount ?? sorterEndpoints.count;
  const sorterTier: SorterTier =
    edgeRuntime?.sorterTier ?? edge.data?.sorterTier ?? tier;
  const sorterSpec = SORTER_SPECS[sorterTier] ?? SORTER_SPECS[1];
  const sorterCapPerMin = edgeRuntime?.sorterCapPerMin ?? null;
  const isSorterBottlenecked = Boolean(edgeRuntime?.sorterBottlenecked);

  const flowRate = edgeRuntime?.flowRatePerMin ?? 0;
  const capacityPerMin = edgeRuntime?.capacityPerMin ?? beltSpec.ratePerMin;
  const stackLayers = edgeRuntime?.stackLayers ?? 1;
  const sprayLevel: ProliferatorTier = edgeRuntime?.sprayLevel ?? 0;
  const sprayInfo = formatEdgeSprayLabel(sprayLevel);
  const isBlocked = Boolean(edgeRuntime?.blocked);
  const isMismatch = isBlocked && edgeRuntime?.blockedReason === 'mismatch';
  const expectedItem =
    isMismatch && edgeRuntime?.expectedItemId
      ? ITEMS_BY_ID[edgeRuntime.expectedItemId] ?? null
      : null;
  const utilizationPct = Math.round((edgeRuntime?.utilization ?? 0) * 100);
  const carriedItemId = edgeRuntime?.itemId ?? edge.data?.itemId ?? null;
  const carriedItem = carriedItemId ? ITEMS_BY_ID[carriedItemId] : null;

  const summaryParts = [
    `${flowRate.toFixed(0)} / ${capacityPerMin.toFixed(0)} /m`,
    ...(stackLayers > 1 ? [`×${stackLayers}集装`] : []),
    ...(sprayLevel > 0 ? [sprayInfo.short] : []),
  ];

  return (
    <AppPopover
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      side="top"
      align="center"
      title={
        isVeinCoupling
          ? 'VEIN LINK // 矿脉采集耦合'
          : isUnderground
            ? `TUNNEL // ${edge.data?.label ?? '地下隧道传送带'}`
            : `BELT // ${beltSpec.name}`
      }
      className="w-[264px]"
      trigger={
        <span
          aria-hidden="true"
          style={{ left: x, top: y }}
          className="pointer-events-none absolute h-px w-px"
        />
      }
    >
      <div className="space-y-2 text-[11px] tabular-nums">
        {/* Item & Bandwidth Headline */}
        <div className="flex items-center justify-between gap-2 rounded-[3px] border border-subtle bg-cell px-2 py-1.5">
          <div className="flex min-w-0 items-center gap-1.5">
            {carriedItem ? (
              <GameIcon
                kind="item"
                id={carriedItem.id}
                size={18}
                alt={carriedItem.name}
                fallbackCode={carriedItem.shortCode}
                fallbackTone={carriedItem.tone}
              />
            ) : null}
            <span className="truncate font-bold text-fg-primary">
              {carriedItem ? carriedItem.name : '空载传送带'}
            </span>
          </div>
          <StateTag
            tone={
              isBlocked
                ? 'red'
                : utilizationPct > 92
                  ? 'orange'
                  : edgeRuntime?.active
                    ? 'teal'
                    : 'muted'
            }
          >
            {isBlocked ? (isMismatch ? '错料' : 'BLOCKED') : `${utilizationPct}%`}
          </StateTag>
        </div>

        {isBlocked ? (
          <div className="rounded-[3px] border border-danger/45 border-l-2 border-l-danger bg-danger-soft/50 px-2 py-1.5 text-[10.5px] leading-snug text-danger">
            {isMismatch
              ? carriedItem && expectedItem
                ? `物料不匹配：上游送入「${carriedItem.name}」，但目标端口需要「${expectedItem.name}」，请检查接口顺序或配方。`
                : expectedItem
                  ? `物料不匹配：目标端口仅接收「${expectedItem.name}」，请检查上游物料或接口顺序。`
                  : carriedItem
                    ? `物料不匹配：上游送入「${carriedItem.name}」，目标端口不接收该类型物料。`
                    : '物料不匹配：上游物料与目标端口要求不符。'
              : '下游堵塞：目标输入缓冲已满，产线处于背压停滞状态。'}
          </div>
        ) : null}

        {!isVeinCoupling ? (
          <>
            <div className="rounded-[2px] border border-subtle bg-base px-2 py-1 text-center text-[11px] font-bold text-teal">
              {summaryParts.join(' · ')}
            </div>

            <div className="space-y-0.5">
              <KvRow
                label="实时吞吐 / 上限"
                value={`${flowRate.toFixed(0)} / ${capacityPerMin.toFixed(0)} /m`}
                tone={isBlocked ? 'red' : flowRate > 0 ? 'teal' : 'muted'}
                className="text-[11px]"
              />
              <KvRow
                label="端口分拣器"
                value={
                  isUnderground || sorterCount <= 0 ? (
                    <span className="text-fg-muted">直连槽口 (免爪)</span>
                  ) : (
                    <span className="inline-flex items-center gap-1">
                      <span>
                        {sorterSpec.shortLabel} ×{sorterCount}
                        {sorterCapPerMin !== null ? ` (${sorterCapPerMin}/m)` : ''}
                      </span>
                      {isSorterBottlenecked ? (
                        <StateTag tone="orange">爪限</StateTag>
                      ) : null}
                    </span>
                  )
                }
                tone={
                  isUnderground || sorterCount <= 0
                    ? 'muted'
                    : isSorterBottlenecked
                      ? 'orange'
                      : sorterSpec.tone
                }
                className="text-[11px]"
              />
              <KvRow
                label="集装堆叠"
                value={
                  <StateTag tone={stackLayers > 1 ? 'blue' : 'muted'}>
                    {stackLayers > 1 ? `×${stackLayers} 集装` : '×1 单层'}
                  </StateTag>
                }
                className="text-[11px]"
              />
              <KvRow
                label="增产喷涂"
                value={sprayInfo.label}
                tone={sprayInfo.tone}
                className="text-[11px]"
              />
              <KvRow
                label="在途物料"
                value={
                  carriedItem && (edgeRuntime?.inFlightAmount ?? 0) > 0
                    ? `${carriedItem.name} ×${(edgeRuntime?.inFlightAmount ?? 0).toFixed(1)}`
                    : '0 件'
                }
                tone={
                  carriedItem && (edgeRuntime?.inFlightAmount ?? 0) > 0
                    ? isMismatch
                      ? 'red'
                      : 'teal'
                    : 'muted'
                }
                className="text-[11px]"
              />
            </div>

            {!isVisitor ? (
              <div className="space-y-1.5 border-t border-subtle pt-1.5">
                <AppButton
                  size="xs"
                  variant={
                    carriedItem &&
                    (edgeRuntime?.inFlightAmount ?? 0) > 0 &&
                    isMismatch
                      ? 'primary'
                      : 'default'
                  }
                  disabled={!carriedItem || (edgeRuntime?.inFlightAmount ?? 0) <= 0}
                  onClick={() => extractEdgeCargoToBackpack(edge.id)}
                  className="w-full justify-between text-[10.5px]"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <PackageOpen className="h-3 w-3 text-teal" />
                    <span>一键取出物料</span>
                  </span>
                  <span className="text-[10px] text-fg-muted tabular-nums">
                    {carriedItem && (edgeRuntime?.inFlightAmount ?? 0) > 0
                      ? `×${Math.floor(edgeRuntime?.inFlightAmount ?? 0) > 0 ? Math.floor(edgeRuntime?.inFlightAmount ?? 0) : (edgeRuntime?.inFlightAmount ?? 0).toFixed(1)}`
                      : '空载'}
                  </span>
                </AppButton>
                <div className="grid grid-cols-3 gap-1">
                  {BELT_TIER_LIST.map((spec) => {
                    const unlocked = spec.tier <= maxUnlockedTier;
                    const active = tier === spec.tier;
                    return (
                      <AppButton
                        key={spec.tier}
                        size="xs"
                        variant={active ? 'primary' : 'default'}
                        disabled={!unlocked}
                        onClick={() => tryUpgradeEdgeBeltTier(edge.id, spec.tier)}
                        className="justify-center text-[10.5px]"
                      >
                        {spec.code}
                      </AppButton>
                    );
                  })}
                </div>
                {!isUnderground && sorterCount > 0 ? (
                  <div className="grid grid-cols-4 gap-1">
                    {SORTER_TIER_LIST.map((spec) => {
                      const unlocked = spec.tier <= maxUnlockedSorterTier;
                      const active = sorterTier === spec.tier;
                      return (
                        <AppButton
                          key={spec.tier}
                          size="xs"
                          variant={active ? 'primary' : 'default'}
                          disabled={!unlocked}
                          onClick={() =>
                            tryUpgradeEdgeSorterTier(edge.id, spec.tier)
                          }
                          className="justify-center gap-1 text-[10.5px]"
                        >
                          <GameIcon
                            kind="item"
                            id={getSorterItemId(spec.tier)}
                            size={14}
                            alt={spec.name}
                            fallbackCode={spec.code}
                            fallbackTone={unlocked ? spec.tone : 'muted'}
                          />
                          {spec.code}
                        </AppButton>
                      );
                    })}
                  </div>
                ) : null}
                <div className="flex items-center gap-1">
                  {!isUnderground &&
                  edge.data?.waypoints &&
                  edge.data.waypoints.length > 0 ? (
                    <AppButton
                      size="xs"
                      className="justify-center px-2 text-[10.5px]"
                      onClick={() => {
                        tryUpdateEdgeWaypoints(edge.id, undefined);
                      }}
                    >
                      重置走线
                    </AppButton>
                  ) : null}
                  {!isUnderground ? (
                    <AppButton
                      size="xs"
                      className="flex-1 justify-center text-[10.5px]"
                      onClick={() => {
                        if (tryConvertEdgeToTunnel(edge.id)) {
                          onClose();
                        }
                      }}
                    >
                      转为地下隧道
                    </AppButton>
                  ) : null}
                  <AppButton
                    size="xs"
                    variant="danger"
                    className={cn(
                      'justify-center text-[10.5px]',
                      isUnderground ? 'w-full' : 'px-2.5',
                    )}
                    onClick={() => {
                      if (demolishEdgeWithRefund(edge.id)) {
                        onClose();
                      }
                    }}
                  >
                    拆除
                  </AppButton>
                </div>
              </div>
            ) : null}
          </>
        ) : (
          <div className="space-y-1">
            <KvRow
              label="采集流率"
              value={`${flowRate.toFixed(1)} /m`}
              tone={flowRate > 0 ? 'blue' : 'muted'}
              className="text-[11px]"
            />
            {!isVisitor ? (
              <AppButton
                size="xs"
                variant="danger"
                className="w-full justify-center text-[10.5px]"
                onClick={() => {
                  if (demolishEdgeWithRefund(edge.id)) {
                    onClose();
                  }
                }}
              >
                断开矿脉连接
              </AppButton>
            ) : null}
          </div>
        )}
      </div>
    </AppPopover>
  );
}

function CanvasStageInner() {
  const { screenToFlowPosition, fitView, fitBounds, zoomIn, zoomOut } =
    useReactFlow();
  const rfStoreApi = useStoreApi();
  const updateNodeInternals = useUpdateNodeInternals();
  const confirm = useConfirm();
  const lastContextPointRef = useRef<{ x: number; y: number }>({ x: 320, y: 200 });
  const stageContainerRef = useRef<HTMLElement | null>(null);
  const [edgePopover, setEdgePopover] = useState<{
    edgeId: string;
    x: number;
    y: number;
  } | null>(null);
  const multiSelectPointerRef = useRef(false);
  const sourceHandlePressRef = useRef<{
    nodeId: string;
    handleId: string;
    clientX: number;
    clientY: number;
  } | null>(null);
  const dragStartSnapshotRef = useRef<{
    boardId: string;
    snapshot: GraphHistorySnapshot;
    posById: Map<string, { x: number; y: number }>;
  } | null>(null);
  const dragAnchorNodeIdRef = useRef<string | null>(null);
  const lastMacroGroupDeltaRef = useRef<{
    dx: number;
    dy: number;
    dragging: boolean;
  } | null>(null);
  const lastBoxSelectRectRef = useRef<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const interactionIdleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const prevMacroActiveRef = useRef(false);
  const prevBoardIdRef = useRef<string | null>(null);
  const prevNodePortSigRef = useRef<Map<string, string>>(new Map());

  const resolvedTheme = usePreferencesStore((s) => s.resolvedTheme);
  const isManualBeltCursor = useCanvasInteractionStore(
    (s) => s.manualBeltMode || Boolean(s.manualBeltDraft),
  );
  const activeConnectSourceNodeId = useCanvasInteractionStore(
    (s) => s.activeConnectSource?.nodeId ?? null,
  );
  const snappedTargetNodeId = useCanvasInteractionStore(
    (s) =>
      s.snappedPortTarget?.nodeId ??
      s.manualBeltDraft?.snappedTarget?.nodeId ??
      null,
  );
  const manualDraftSourceNodeId = useCanvasInteractionStore(
    (s) => s.manualBeltDraft?.sourceNodeId ?? null,
  );
  const edgeWpPreviewId = useCanvasInteractionStore(
    (s) => s.edgeWaypointPreview?.edgeId ?? null,
  );
  const conflictingEdgeIds = useCanvasInteractionStore(
    (s) => s.conflictingEdgeIds,
  );
  const isVisitor = useAuthStore((s) => s.visitorMode.active);
  const unlockedTechIds = useRuntimeStore((s) => s.global.unlockedTechIds);

  const activeBoardId = useGraphStore((s) => s.activeBoardId);
  const activeBoard = useGraphStore((s) =>
    s.boards.find((b) => b.id === s.activeBoardId),
  );
  const graph = useGraphStore((s) => s.graphs[s.activeBoardId]);
  const graphRevision = useGraphStore((s) => s.revision);
  const selectionRevision = useGraphStore((s) => s.selectionRevision);
  const selectedNodeId = useGraphStore((s) => s.selectedNodeId);
  const selectedEdgeId = useGraphStore((s) => s.selectedEdgeId);
  const onNodesChange = useGraphStore((s) => s.onNodesChange);
  const onEdgesChange = useGraphStore((s) => s.onEdgesChange);
  const setSelectedNodeId = useGraphStore((s) => s.setSelectedNodeId);
  const selectNodeIds = useGraphStore((s) => s.selectNodeIds);
  const toggleNodeSelection = useGraphStore((s) => s.toggleNodeSelection);
  const setSelectedEdgeId = useGraphStore((s) => s.setSelectedEdgeId);
  const setActiveViewport = useGraphStore((s) => s.setActiveViewport);

  const [viewSlice, setViewSlice] = useState<ViewportTileState>(() =>
    computeInitialViewportTile(graph?.viewport ?? STARTER_DEFAULT_VIEWPORT),
  );
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [isHoveringBelt, setIsHoveringBelt] = useState(false);

  const rawNodes = graph?.nodes ?? EMPTY_NODES;
  const edges = graph?.edges ?? EMPTY_EDGES;

  const markInteractingStart = useCallback(() => {
    if (interactionIdleTimerRef.current !== null) {
      clearTimeout(interactionIdleTimerRef.current);
      interactionIdleTimerRef.current = null;
    }
    canvasRenderBridge.interacting = true;
  }, []);

  const markInteractingEnd = useCallback(() => {
    if (interactionIdleTimerRef.current !== null) {
      clearTimeout(interactionIdleTimerRef.current);
    }
    interactionIdleTimerRef.current = setTimeout(() => {
      interactionIdleTimerRef.current = null;
      canvasRenderBridge.interacting = false;
      useRuntimeStore.getState().flushPendingTelemetry?.();
    }, 85);
  }, []);

  useEffect(
    () => () => {
      if (interactionIdleTimerRef.current !== null) {
        clearTimeout(interactionIdleTimerRef.current);
      }
      canvasRenderBridge.interacting = false;
    },
    [],
  );

  // Subscribe to React Flow viewport transform with quantized world-tile & hysteresis LOD bands
  // so smooth intra-tile panning and macro-zoom cause ZERO React state updates.
  useEffect(() => {
    const syncViewportSlice = () => {
      const s = rfStoreApi.getState();
      if (
        s.userSelectionActive &&
        s.userSelectionRect &&
        s.userSelectionRect.width > 2 &&
        s.userSelectionRect.height > 2
      ) {
        lastBoxSelectRectRef.current = {
          x: s.userSelectionRect.x,
          y: s.userSelectionRect.y,
          width: s.userSelectionRect.width,
          height: s.userSelectionRect.height,
        };
      }

      const [tx, ty, rawZoom] = s.transform;
      const z = Math.max(rawZoom || 1, 0.06);
      const w = s.width || 1400;
      const h = s.height || 900;

      setViewSlice((prev) => {
        const nextLod: NodeDomLod =
          prev.nodeLod === 'compact'
            ? z > COMPACT_LOD_EXIT_ZOOM
              ? 'full'
              : 'compact'
            : z < COMPACT_LOD_ENTER_ZOOM
              ? 'compact'
              : 'full';

        // If the entire board fits within DOM budget, viewport tile bounds never affect domNodes;
        // skip tile quantization updates completely for 0-re-render 60Hz pan/zoom at all zoom levels!
        const activeNodesLen =
          useGraphStore.getState().graphs[activeBoardId]?.nodes.length ?? 0;
        if (
          activeNodesLen <= MACRO_NODE_BUDGET_EXIT &&
          nextLod === prev.nodeLod
        ) {
          return prev;
        }

        const pad = 360 / z;
        const step = 200 / z;
        const qMinX = Math.floor((-tx / z - pad) / step) * step;
        const qMinY = Math.floor((-ty / z - pad) / step) * step;
        const qMaxX = Math.ceil(((w - tx) / z + pad) / step) * step;
        const qMaxY = Math.ceil(((h - ty) / z + pad) / step) * step;

        if (
          qMinX === prev.minX &&
          qMinY === prev.minY &&
          qMaxX === prev.maxX &&
          qMaxY === prev.maxY &&
          nextLod === prev.nodeLod
        ) {
          return prev;
        }
        return {
          minX: qMinX,
          minY: qMinY,
          maxX: qMaxX,
          maxY: qMaxY,
          nodeLod: nextLod,
        };
      });
    };

    syncViewportSlice();
    return rfStoreApi.subscribe(syncViewportSlice);
  }, [activeBoardId, rfStoreApi]);

  const selectedNodeIds = useMemo(() => {
    const curr = useGraphStore.getState().graphs[activeBoardId];
    if (!curr || curr.nodes.length === 0) return [] as string[];
    const ids: string[] = [];
    for (let i = 0; i < curr.nodes.length; i++) {
      if (curr.nodes[i].selected) ids.push(curr.nodes[i].id);
    }
    return ids;
  }, [activeBoardId, graphRevision, selectionRevision]);

  // Mount SVG <EngineeringEdge> ONLY for interactive edges (selected, waypoint-editing, or drag-conflicting).
  // All other belts, tunnels, and vein links are rendered on the 60Hz Canvas 2D layer with O(1) spatial hit-testing.
  const { domEdges, domEdgeIdSet } = useMemo(() => {
    if (
      edges.length === 0 ||
      (!selectedEdgeId && !edgeWpPreviewId && conflictingEdgeIds.size === 0)
    ) {
      return {
        domEdges: EMPTY_EDGES as Edge<EngineeringEdgeData>[],
        domEdgeIdSet: new Set<string>(),
      };
    }

    const out: Edge<EngineeringEdgeData>[] = [];
    const idSet = new Set<string>();
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      if (
        e.selected ||
        e.id === selectedEdgeId ||
        e.id === edgeWpPreviewId ||
        conflictingEdgeIds.has(e.id)
      ) {
        out.push(e);
        idSet.add(e.id);
      }
    }
    return {
      domEdges: out.length > 0 ? out : (EMPTY_EDGES as Edge<EngineeringEdgeData>[]),
      domEdgeIdSet: idSet,
    };
  }, [conflictingEdgeIds, edgeWpPreviewId, edges, selectedEdgeId]);

  // Viewport spatial pre-culling + hybrid macro schematic virtualization for <ReactFlow nodes={domNodes}>
  const { domNodes, domNodeIdSet, macroSchematicActive } = useMemo(() => {
    if (rawNodes.length === 0) {
      prevMacroActiveRef.current = false;
      return {
        domNodes: EMPTY_NODES as Node<FactoryNodeData>[],
        domNodeIdSet: new Set<string>(),
        macroSchematicActive: false,
      };
    }

    // Board within DOM budget (<= 580 nodes): keep all nodes mounted at EVERY zoom level (6% ~ 250%)
    if (rawNodes.length <= MACRO_NODE_BUDGET_EXIT) {
      prevMacroActiveRef.current = false;
      const idSet = new Set<string>();
      let mutated = false;
      const out = rawNodes.map((n) => {
        idSet.add(n.id);
        const locked = ensureNodeTerrainLocked(n);
        if (locked !== n) mutated = true;
        return locked;
      });
      return {
        domNodes: mutated ? out : rawNodes,
        domNodeIdSet: idSet,
        macroSchematicActive: false,
      };
    }

    const nodeSpatial = getNodeSpatialIndex(rawNodes);
    const nodeById = nodeSpatial.nodeById;

    const pinnedIds = new Set<string>();
    if (selectedNodeId) pinnedIds.add(selectedNodeId);
    if (hoveredNodeId) pinnedIds.add(hoveredNodeId);
    if (activeConnectSourceNodeId) pinnedIds.add(activeConnectSourceNodeId);
    if (snappedTargetNodeId) pinnedIds.add(snappedTargetNodeId);
    if (manualDraftSourceNodeId) pinnedIds.add(manualDraftSourceNodeId);
    if (dragAnchorNodeIdRef.current) pinnedIds.add(dragAnchorNodeIdRef.current);
    if (selectedNodeIds.length <= MACRO_SELECTED_DOM_CAP) {
      for (let i = 0; i < selectedNodeIds.length; i++) {
        pinnedIds.add(selectedNodeIds[i]);
      }
    }
    for (let i = 0; i < domEdges.length; i++) {
      pinnedIds.add(domEdges[i].source);
      pinnedIds.add(domEdges[i].target);
    }

    let isMacro = false;
    const viewportCandidates: Node<FactoryNodeData>[] = [];
    const budget = prevMacroActiveRef.current
      ? MACRO_NODE_BUDGET_EXIT
      : MACRO_NODE_BUDGET_ENTER;

    nodeSpatial.forEachInRect(
      viewSlice.minX,
      viewSlice.minY,
      viewSlice.maxX,
      viewSlice.maxY,
      (entry) => {
        viewportCandidates.push(entry.node);
        if (viewportCandidates.length > budget) {
          isMacro = true;
          return true;
        }
        return false;
      },
    );

    prevMacroActiveRef.current = isMacro;
    const idSet = new Set<string>();
    const out: Node<FactoryNodeData>[] = [];

    if (!isMacro) {
      for (let i = 0; i < viewportCandidates.length; i++) {
        const n = viewportCandidates[i];
        idSet.add(n.id);
        out.push(ensureNodeTerrainLocked(n));
      }
    }

    for (const pid of pinnedIds) {
      if (idSet.has(pid)) continue;
      const n = nodeById.get(pid);
      if (n) {
        idSet.add(pid);
        out.push(ensureNodeTerrainLocked(n));
      }
    }

    return {
      domNodes: out,
      domNodeIdSet: idSet,
      macroSchematicActive: isMacro,
    };
  }, [
    activeConnectSourceNodeId,
    domEdges,
    hoveredNodeId,
    manualDraftSourceNodeId,
    rawNodes,
    selectedNodeId,
    selectedNodeIds,
    snappedTargetNodeId,
    viewSlice,
  ]);

  // Synchronously publish bridge state so ParticleFlowOverlay sees exact DOM sets on the very next rAF
  canvasRenderBridge.macroSchematicActive = macroSchematicActive;
  canvasRenderBridge.mountedDomNodeIds = domNodeIdSet;
  canvasRenderBridge.mountedDomEdgeIds = domEdgeIdSet;

  useEffect(() => {
    if (!macroSchematicActive && hoveredNodeId !== null) {
      setHoveredNodeId(null);
    }
  }, [hoveredNodeId, macroSchematicActive]);

  const fitBoardToView = useCallback(
    (padding = 0.16, duration = 200) => {
      const curr = useGraphStore.getState().graphs[activeBoardId];
      const bounds = curr
        ? getNodeSpatialIndex(curr.nodes).getBoardBounds()
        : null;
      if (bounds) {
        void fitBounds(bounds, { padding, duration });
      } else {
        void fitView({ padding, duration });
      }
    },
    [activeBoardId, fitBounds, fitView],
  );

  const openEdgeQuickPopover = useCallback(
    (edgeId: string, clientX: number, clientY: number) => {
      setSelectedEdgeId(edgeId);
      const rect = stageContainerRef.current?.getBoundingClientRect();
      if (rect) {
        const relX = Math.max(
          24,
          Math.min(rect.width - 24, clientX - rect.left),
        );
        const relY = Math.max(
          24,
          Math.min(rect.height - 24, clientY - rect.top),
        );
        setEdgePopover({ edgeId, x: relX, y: relY });
      }
    },
    [setSelectedEdgeId],
  );

  // Reset in-flight drag snapshot, drag conflicts, manual belt draft & edge popover when switching boards
  useEffect(() => {
    dragStartSnapshotRef.current = null;
    dragAnchorNodeIdRef.current = null;
    lastMacroGroupDeltaRef.current = null;
    lastBoxSelectRectRef.current = null;
    setHoveredNodeId(null);
    setIsHoveringBelt(false);
    setViewSlice(
      computeInitialViewportTile(
        useGraphStore.getState().graphs[activeBoardId]?.viewport ??
          STARTER_DEFAULT_VIEWPORT,
      ),
    );
    useCanvasInteractionStore.getState().clearDragConflicts();
    useCanvasInteractionStore.getState().clearManualBeltDraft();
    setEdgePopover(null);
  }, [activeBoardId]);

  const activePopoverEdge = useMemo(
    () =>
      edgePopover && graph
        ? getEdgeSpatialIndex(graph.nodes, graph.edges).entryById.get(
            edgePopover.edgeId,
          )?.edge ??
          edges.find((e) => e.id === edgePopover.edgeId) ??
          null
        : null,
    [edgePopover, edges, graph],
  );

  // Keep React Flow handleBounds fresh across rotation, batch upgrade, recipe change, and Undo/Redo
  // (gated by graphRevision so dragging nodes never triggers O(N) signature scans).
  useEffect(() => {
    const currNodes =
      useGraphStore.getState().graphs[activeBoardId]?.nodes ?? EMPTY_NODES;
    const nextMap = new Map<string, string>();
    for (let i = 0; i < currNodes.length; i++) {
      const n = currNodes[i];
      nextMap.set(n.id, getNodePortSignature(n.data));
    }

    if (prevBoardIdRef.current !== activeBoardId) {
      prevBoardIdRef.current = activeBoardId;
      prevNodePortSigRef.current = nextMap;
      return;
    }

    const changedMountedIds: string[] = [];
    const rfState = rfStoreApi.getState();
    for (const [id, sig] of nextMap.entries()) {
      const prevSig = prevNodePortSigRef.current.get(id);
      if (prevSig !== undefined && prevSig !== sig) {
        if (canvasRenderBridge.mountedDomNodeIds.has(id)) {
          changedMountedIds.push(id);
        } else {
          const internal = rfState.nodeLookup.get(id);
          if (internal?.internals?.handleBounds) {
            internal.internals.handleBounds = undefined;
          }
        }
      }
    }
    prevNodePortSigRef.current = nextMap;

    if (changedMountedIds.length > 0) {
      updateNodeInternals(changedMountedIds);
    }
  }, [activeBoardId, graphRevision, rfStoreApi, updateNodeInternals]);

  const handleConnect = useCallback(
    (connection: Connection) => {
      tryConnectBelt(connection);
    },
    [],
  );

  const handleConnectStart = useCallback<OnConnectStart>(
    (_event, params) => {
      if (isVisitor) return;
      if (params.nodeId && params.handleType === 'source') {
        useCanvasInteractionStore.getState().setActiveConnectSource({
          nodeId: params.nodeId,
          handleId: params.handleId ?? 'out-0',
        });
      }
    },
    [isVisitor],
  );

  // Magnetic 28px target port completion + Vanilla DSP direct belt T-merge
  const handleConnectEnd = useCallback<OnConnectEnd>(
    (event, connectionState) => {
      const interaction = useCanvasInteractionStore.getState();
      try {
        if (isVisitor) return;
        // Clean click on source handle entered manualBeltDraft in capture phase — keep draft active
        if (interaction.manualBeltDraft) return;
        if (connectionState.isValid) return;
        const fromNode = connectionState.fromNode;
        const fromHandle = connectionState.fromHandle;
        if (!fromNode || !fromHandle || fromHandle.type !== 'source') return;

        const clientPoint =
          'changedTouches' in event && event.changedTouches.length > 0
            ? {
                x: event.changedTouches[0].clientX,
                y: event.changedTouches[0].clientY,
              }
            : 'clientX' in event
              ? { x: event.clientX, y: event.clientY }
              : null;
        if (!clientPoint) return;

        const dropFlow = screenToFlowPosition(clientPoint);
        const rfState = rfStoreApi.getState();
        const nodeLookup = rfState.nodeLookup;

        // 1. Check 28px magnetic target port snap first (handles releasing near a target handle)
        const currGraph = useGraphStore.getState().graphs[activeBoardId];
        if (currGraph) {
          const mag = findMagneticTargetPort({
            rawFlowPos: dropFlow,
            sourceNodeId: fromNode.id,
            sourceHandle: fromHandle.id ?? 'out-0',
            nodes: currGraph.nodes,
            edges: currGraph.edges,
            nodeLookup,
            radiusPx: MAGNETIC_PORT_SNAP_RADIUS_PX,
          });
          if (mag) {
            if (mag.valid) {
              tryConnectBelt({
                source: fromNode.id,
                sourceHandle: fromHandle.id ?? 'out-0',
                target: mag.nodeId,
                targetHandle: mag.handleId,
              });
            } else {
              toast.warning('无法对接目标端口', {
                description: mag.invalidReason ?? '目标端口不兼容或已被占用',
              });
            }
            return;
          }
        }

        // 2. Fall back to Vanilla DSP direct belt T-merge when dropped onto an existing surface belt (O(1) spatial query)
        if (!currGraph) return;
        const zoom = rfState.transform[2] || 1;
        const hitRadius = Math.max(24, 28 / Math.max(0.4, zoom));

        const fromInternal = nodeLookup.get(fromNode.id);
        const srcGraphNode = getNodeSpatialIndex(currGraph.nodes).nodeById.get(
          fromNode.id,
        );
        const branchSourcePos = fromInternal
          ? resolveHandlePosition(fromInternal, 'source', fromHandle.id)
          : srcGraphNode
            ? resolveNodeHandlePositionFromGraph(
                srcGraphNode,
                'source',
                fromHandle.id,
              )
            : { x: fromNode.position.x, y: fromNode.position.y };

        const hit = getEdgeSpatialIndex(
          currGraph.nodes,
          currGraph.edges,
        ).hitTestPoint(
          dropFlow,
          hitRadius,
          (entry) =>
            !entry.isUnderground &&
            !entry.isVeinCoupling &&
            entry.edge.source !== fromNode.id &&
            entry.edge.target !== fromNode.id,
        );

        if (!hit) return;

        const sideHandleId = pickJunctionSideHandle(
          hit.projection.rotation,
          hit.projection.point,
          branchSourcePos,
        );

        tryMergeBeltOntoEdge({
          sourceNodeId: fromNode.id,
          sourceHandle: fromHandle.id,
          targetEdgeId: hit.entry.edge.id,
          dropPoint: hit.projection.point,
          splitRatio: hit.projection.splitRatio,
          junctionRotation: hit.projection.rotation,
          sideHandleId,
        });
      } finally {
        useCanvasInteractionStore.getState().clearActiveConnection();
      }
    },
    [activeBoardId, isVisitor, rfStoreApi, screenToFlowPosition],
  );

  const handleDragOver = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      if (isVisitor) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      useCanvasInteractionStore
        .getState()
        .updateActivePaletteDragCursor(event.clientX, event.clientY);
    },
    [isVisitor],
  );

  const handleDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      const fallbackDrag = useCanvasInteractionStore.getState().activePaletteDrag;
      useCanvasInteractionStore.getState().setActivePaletteDrag(null);

      if (isVisitor) {
        toast.warning('只读观摩模式禁止部署设施');
        return;
      }

      const rawFlowPos = screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      });

      const plainText = event.dataTransfer.getData('text/plain') || '';
      const rawBuildingId =
        event.dataTransfer.getData(DRAG_BUILDING_MIME) ||
        (plainText.startsWith('dsp-building:')
          ? plainText.slice('dsp-building:'.length)
          : '') ||
        (fallbackDrag?.kind === 'building' ? fallbackDrag.buildingId : '');

      const buildingId = rawBuildingId as BuildingId;
      if (buildingId && BUILDINGS_BY_ID[buildingId]) {
        const est = estimateNodeSize({
          buildingId,
          label: BUILDINGS_BY_ID[buildingId].name,
          enabled: true,
          stackCount: 1,
        });
        tryPlaceBuilding(buildingId, {
          x: rawFlowPos.x - est.width / 2,
          y: rawFlowPos.y - est.height / 2,
        });
        return;
      }

      const blueprintTplId =
        event.dataTransfer.getData(DRAG_BLUEPRINT_MIME) ||
        (plainText.startsWith('dsp-blueprint:')
          ? plainText.slice('dsp-blueprint:'.length)
          : '') ||
        (fallbackDrag?.kind === 'blueprint' ? fallbackDrag.templateId : '');

      if (blueprintTplId) {
        const bp = useGraphStore
          .getState()
          .savedBlueprints.find((b) => b.templateId === blueprintTplId);
        if (bp) {
          const est = estimateNodeSize({
            buildingId: 'blueprint_module',
            label: bp.name,
            enabled: true,
            stackCount: 1,
            blueprint: bp,
          });
          tryPlaceBlueprint(bp, {
            x: rawFlowPos.x - est.width / 2,
            y: rawFlowPos.y - est.height / 2,
          });
        }
      }
    },
    [isVisitor, screenToFlowPosition],
  );

  // Pure mouse/touch palette drag drop listener (bypasses Edge SuperDrag / HTML5 DoDragDrop)
  useEffect(() => {
    const onPointerPaletteDrop = (evt: Event) => {
      const detail = (evt as CustomEvent<PalettePointerDropDetail>).detail;
      if (!detail) return;
      const rect = stageContainerRef.current?.getBoundingClientRect();
      if (!rect) return;
      if (
        detail.clientX < rect.left ||
        detail.clientX > rect.right ||
        detail.clientY < rect.top ||
        detail.clientY > rect.bottom
      ) {
        return;
      }
      if (isVisitor) {
        toast.warning('只读观摩模式禁止部署设施');
        return;
      }
      const rawFlowPos = screenToFlowPosition({
        x: detail.clientX,
        y: detail.clientY,
      });
      if (detail.kind === 'building' && BUILDINGS_BY_ID[detail.buildingId]) {
        const est = estimateNodeSize({
          buildingId: detail.buildingId,
          label: BUILDINGS_BY_ID[detail.buildingId].name,
          enabled: true,
          stackCount: 1,
        });
        tryPlaceBuilding(detail.buildingId, {
          x: rawFlowPos.x - est.width / 2,
          y: rawFlowPos.y - est.height / 2,
        });
        return;
      }
      if (detail.kind === 'blueprint') {
        const bp = useGraphStore
          .getState()
          .savedBlueprints.find((b) => b.templateId === detail.templateId);
        if (bp) {
          const est = estimateNodeSize({
            buildingId: 'blueprint_module',
            label: bp.name,
            enabled: true,
            stackCount: 1,
            blueprint: bp,
          });
          tryPlaceBlueprint(bp, {
            x: rawFlowPos.x - est.width / 2,
            y: rawFlowPos.y - est.height / 2,
          });
        }
      }
    };

    window.addEventListener(PALETTE_POINTER_DROP_EVENT, onPointerPaletteDrop);
    return () =>
      window.removeEventListener(
        PALETTE_POINTER_DROP_EVENT,
        onPointerPaletteDrop,
      );
  }, [isVisitor, screenToFlowPosition]);

  const evaluateManualDraftAtCursor = useCallback(
    (
      cursorSnapped: { x: number; y: number },
      rawFlowPos?: { x: number; y: number },
    ) => {
      const interaction = useCanvasInteractionStore.getState();
      const draft = interaction.manualBeltDraft;
      if (!draft) return;
      const graphState = useGraphStore.getState();
      const currGraph = graphState.graphs[graphState.activeBoardId];
      if (!currGraph) return;
      const nodeById = getNodeSpatialIndex(currGraph.nodes).nodeById;
      const srcNode = nodeById.get(draft.sourceNodeId);
      if (!srcNode) {
        interaction.clearManualBeltDraft();
        return;
      }
      const nodeLookup = rfStoreApi.getState().nodeLookup;
      const rfInternal = nodeLookup.get(srcNode.id);
      const startHandle = rfInternal
        ? resolveHandlePosition(rfInternal, 'source', draft.sourceHandle)
        : resolveNodeHandlePositionFromGraph(srcNode, 'source', draft.sourceHandle);

      if (draft.layer === 'underground') {
        const leg = computeUndergroundLegGeometry({
          startHandle,
          committedWaypoints: draft.waypoints,
          cursorLanePos: cursorSnapped,
        });
        const tunCheck = canPlaceTunnelPairAt({
          existingNodes: currGraph.nodes,
          existingEdges: currGraph.edges,
          entryPos: leg.entryPos,
          exitPos: leg.exitPos,
          rotation: leg.rotation,
        });
        if (!tunCheck.ok) {
          interaction.updateManualBeltCursor(
            cursorSnapped,
            true,
            tunCheck.reason ?? '地下隧道位置冲突',
            [],
            [],
            null,
          );
          return;
        }
        // Also verify ground prefix (if any) doesn't hit buildings/surface belts
        const virtualEntry = {
          id: '__virtual_tun_in__',
          position: tunCheck.entryPos,
          data: {
            buildingId: 'underground_tunnel' as const,
            label: '入地口',
            enabled: true,
            stackCount: 1,
            rotation: leg.rotation,
            tunnelRole: 'entry' as const,
          },
        };
        const entryInHandle = resolveNodeHandlePositionFromGraph(
          virtualEntry,
          'target',
          'in-0',
        );
        const prefixGeom = buildBeltEdgeGeometry(
          startHandle,
          entryInHandle,
          leg.prefixWaypoints.length > 0 ? leg.prefixWaypoints : undefined,
        );
        const prefixCheck = validateSurfaceBeltRoute({
          points: prefixGeom.points,
          nodes: currGraph.nodes,
          edges: currGraph.edges,
          sourceNodeId: srcNode.id,
        });
        interaction.updateManualBeltCursor(
          cursorSnapped,
          !prefixCheck.ok,
          prefixCheck.reason ?? null,
          prefixCheck.hitNodeIds,
          prefixCheck.hitEdgeIds,
          null,
        );
        return;
      }

      // Ground layer: check 28px magnetic snap to any target input port FIRST
      const mag = findMagneticTargetPort({
        rawFlowPos: rawFlowPos ?? cursorSnapped,
        sourceNodeId: srcNode.id,
        sourceHandle: draft.sourceHandle,
        nodes: currGraph.nodes,
        edges: currGraph.edges,
        nodeLookup,
        radiusPx: MAGNETIC_PORT_SNAP_RADIUS_PX,
      });

      if (mag) {
        const tgtNode = nodeById.get(mag.nodeId);
        const isVeinCoupling = isVeinCouplingBuildingPair(
          srcNode.data.buildingId,
          tgtNode?.data.buildingId,
        );
        const snappedHandle = {
          x: mag.x,
          y: mag.y,
          position: mag.position,
          nodeBounds: mag.nodeBounds,
        };
        const snappedGeom = buildBeltEdgeGeometry(
          startHandle,
          snappedHandle,
          draft.waypoints.length > 0 ? draft.waypoints : undefined,
        );

        const routeCheck = isVeinCoupling
          ? { ok: true, hitNodeIds: [] as string[], hitEdgeIds: [] as string[], reason: undefined }
          : validateSurfaceBeltRoute({
              points: snappedGeom.points,
              nodes: currGraph.nodes,
              edges: currGraph.edges,
              sourceNodeId: srcNode.id,
              targetNodeId: mag.nodeId,
            });

        const finalValid = mag.valid && routeCheck.ok;
        const finalReason = !mag.valid
          ? mag.invalidReason ?? '端口不兼容'
          : !routeCheck.ok
            ? routeCheck.reason ?? '传送带路径被阻挡'
            : null;

        const snappedTarget: SnappedPortTarget = {
          nodeId: mag.nodeId,
          handleId: mag.handleId,
          buildingLabel: mag.buildingLabel,
          portLabel: mag.portLabel,
          x: mag.x,
          y: mag.y,
          position: mag.position,
          valid: finalValid,
          invalidReason: finalReason,
        };

        interaction.updateManualBeltCursor(
          { x: mag.x, y: mag.y },
          !finalValid,
          finalReason,
          routeCheck.hitNodeIds,
          routeCheck.hitEdgeIds,
          snappedTarget,
        );
        return;
      }

      const previewPts = buildManualBeltPreviewPoints({
        start: startHandle,
        committedWaypoints: draft.waypoints,
        cursorSnapped,
        bendFirst: draft.bendFirst,
      });
      const routeCheck = validateSurfaceBeltRoute({
        points: previewPts,
        nodes: currGraph.nodes,
        edges: currGraph.edges,
        sourceNodeId: srcNode.id,
      });
      interaction.updateManualBeltCursor(
        cursorSnapped,
        !routeCheck.ok,
        routeCheck.reason ?? null,
        routeCheck.hitNodeIds,
        routeCheck.hitEdgeIds,
        null,
      );
    },
    [rfStoreApi],
  );

  const handleContextMenuCapture = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      const interaction = useCanvasInteractionStore.getState();
      if (interaction.manualBeltDraft) {
        event.preventDefault();
        event.stopPropagation();
        interaction.popManualBeltWaypoint();
        return;
      }
      lastContextPointRef.current = { x: event.clientX, y: event.clientY };
    },
    [],
  );

  const handleDragLayoutStart = useCallback(
    (
      _event?: unknown,
      draggedTarget?: Node<FactoryNodeData> | Node<FactoryNodeData>[],
    ) => {
      markInteractingStart();
      multiSelectPointerRef.current = false;
      lastMacroGroupDeltaRef.current = null;
      useCanvasInteractionStore.getState().clearDragConflicts();
      if (isVisitor) return;
      const singleNode = Array.isArray(draggedTarget)
        ? undefined
        : draggedTarget;
      const anchorNode = Array.isArray(draggedTarget)
        ? draggedTarget[0]
        : draggedTarget;
      if (anchorNode) {
        dragAnchorNodeIdRef.current = anchorNode.id;
      }
      if (singleNode && !singleNode.selected) {
        useGraphStore.getState().setSelectedNodeId(singleNode.id);
      }
      const state = useGraphStore.getState();
      const snapshot = state.captureLayoutSnapshot();
      dragStartSnapshotRef.current = snapshot
        ? {
            boardId: state.activeBoardId,
            snapshot,
            posById: new Map(snapshot.nodes.map((n) => [n.id, n.position])),
          }
        : null;
    },
    [isVisitor, markInteractingStart],
  );

  const handleDragLayoutStop = useCallback(() => {
    markInteractingEnd();
    dragAnchorNodeIdRef.current = null;
    lastMacroGroupDeltaRef.current = null;
    useCanvasInteractionStore.getState().clearDragConflicts();
    const prevEntry = dragStartSnapshotRef.current;
    dragStartSnapshotRef.current = null;
    if (isVisitor || !prevEntry) return;

    const state = useGraphStore.getState();
    if (prevEntry.boardId !== state.activeBoardId) return;
    const currGraph = state.graphs[state.activeBoardId];
    if (!currGraph) return;

    const prevById = prevEntry.posById;
    const movedIds: string[] = [];
    for (let i = 0; i < currGraph.nodes.length; i++) {
      const n = currGraph.nodes[i];
      const prev = prevById.get(n.id);
      if (!prev) continue;
      if (Math.hypot(n.position.x - prev.x, n.position.y - prev.y) >= 1) {
        movedIds.push(n.id);
      }
    }

    if (movedIds.length === 0) return;

    const validation = validateNodesPlacement({
      allNodes: currGraph.nodes,
      allEdges: currGraph.edges,
      activeNodeIds: new Set(movedIds),
    });

    if (!validation.ok) {
      state.restoreLayoutSnapshot(prevEntry.snapshot, prevEntry.boardId);
      toast.warning('禁止放置', {
        description: validation.reason ?? '目标位置存在重叠或地下隧道交叉，已回退原位。',
      });
      return;
    }

    state.pushLayoutSnapshot(prevEntry.snapshot);
  }, [isVisitor, markInteractingEnd]);

  // Keyboard shortcuts:
  // - Ctrl/Cmd+Z: undo canvas layout move/rotate
  // - Ctrl/Cmd+Y / Ctrl/Cmd+Shift+Z: redo canvas layout move/rotate
  // - Ctrl/Cmd+C / Ctrl/Cmd+V: copy & paste selected nodes (with internal edges)
  // - Ctrl/Cmd+D: duplicate selected node
  // - F / + / -: fit view / zoom in / zoom out
  // - Space: toggle enabled state of selected non-terrain nodes
  // - Delete / Backspace: demolish selected non-terrain nodes & edges (with cargo overflow confirm)
  // - R / Shift+R: batch rotate selected nodes 90°
  // - 1 / 2 / 3: switch active conveyor belt tier (Mk.I / Mk.II / Mk.III)
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (
        document.querySelector(
          '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
        )
      ) {
        return;
      }

      const isMod = event.ctrlKey || event.metaKey;
      if (isMod && !event.altKey) {
        const lower = event.key.toLowerCase();
        if (lower === 'z') {
          if (isVisitor) return;
          event.preventDefault();
          if (event.shiftKey) {
            tryRedoGraphAction();
          } else {
            tryUndoGraphAction();
          }
          return;
        }
        if (lower === 'y') {
          if (isVisitor) return;
          event.preventDefault();
          tryRedoGraphAction();
          return;
        }
        if (lower === 'c') {
          const textSelection = window.getSelection()?.toString();
          if (textSelection && textSelection.length > 0) return;
          event.preventDefault();
          tryCopySelectedNodes();
          return;
        }
        if (lower === 'v') {
          if (isVisitor || event.repeat) return;
          event.preventDefault();
          tryPasteCopiedNodes();
          return;
        }
        if (lower === 'd') {
          if (isVisitor || event.repeat) return;
          const selId = useGraphStore.getState().selectedNodeId;
          if (selId) {
            event.preventDefault();
            tryDuplicateNode(selId);
          }
          return;
        }
        return;
      }

      if (event.altKey) return;

      // Viewport camera shortcuts (available in both edit and visitor modes)
      if (event.key === 'f' || event.key === 'F') {
        event.preventDefault();
        fitBoardToView(0.18, 220);
        return;
      }
      if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        void zoomIn({ duration: 150 });
        return;
      }
      if (event.key === '-' || event.key === '_') {
        event.preventDefault();
        void zoomOut({ duration: 150 });
        return;
      }

      if (isVisitor) return;

      // Escape: cancel manual belt laying draft or exit manual belt mode
      if (event.key === 'Escape') {
        const interaction = useCanvasInteractionStore.getState();
        if (interaction.manualBeltDraft) {
          event.preventDefault();
          interaction.clearManualBeltDraft();
          return;
        }
        if (interaction.manualBeltMode) {
          event.preventDefault();
          interaction.setManualBeltMode(false);
          return;
        }
      }

      // B: toggle manual belt routing mode
      if (event.key === 'b' || event.key === 'B') {
        if (event.repeat) return;
        event.preventDefault();
        const interaction = useCanvasInteractionStore.getState();
        interaction.setManualBeltMode(!interaction.manualBeltMode);
        return;
      }

      // Backspace during manual belt routing pops last waypoint (or returns from underground to ground)
      if (
        event.key === 'Backspace' &&
        useCanvasInteractionStore.getState().manualBeltDraft
      ) {
        event.preventDefault();
        useCanvasInteractionStore.getState().popManualBeltWaypoint();
        const updatedDraft = useCanvasInteractionStore.getState().manualBeltDraft;
        if (updatedDraft?.cursorPos) {
          evaluateManualDraftAtCursor(updatedDraft.cursorPos);
        }
        return;
      }

      // Tab during manual belt routing toggles L-bend direction (horizontal-first <-> vertical-first)
      if (
        event.key === 'Tab' &&
        useCanvasInteractionStore.getState().manualBeltDraft
      ) {
        event.preventDefault();
        useCanvasInteractionStore.getState().toggleManualBeltBendAxis();
        const updatedDraft = useCanvasInteractionStore.getState().manualBeltDraft;
        if (updatedDraft?.cursorPos) {
          evaluateManualDraftAtCursor(updatedDraft.cursorPos);
        }
        return;
      }

      // Enter / Space during ground manual belt routing finishes and keeps a half-laid belt in open space
      if (
        (event.key === 'Enter' || event.key === ' ' || event.code === 'Space') &&
        useCanvasInteractionStore.getState().manualBeltDraft
      ) {
        if (event.repeat) return;
        const draft = useCanvasInteractionStore.getState().manualBeltDraft!;
        event.preventDefault();
        if (draft.layer === 'underground') {
          if (draft.cursorPos) {
            const res = tryCommitUndergroundBeltLeg({
              sourceNodeId: draft.sourceNodeId,
              sourceHandle: draft.sourceHandle,
              committedWaypoints: draft.waypoints,
              cursorLanePos: draft.cursorPos,
            });
            if (res.ok) {
              useCanvasInteractionStore.getState().clearManualBeltDraft();
            }
          }
          return;
        }
        const endLanePos =
          draft.cursorPos ?? draft.waypoints[draft.waypoints.length - 1];
        if (endLanePos) {
          const res = tryFinishBeltHalfway({
            sourceNodeId: draft.sourceNodeId,
            sourceHandle: draft.sourceHandle,
            waypoints: draft.waypoints,
            endLanePos,
          });
          if (res.ok) {
            useCanvasInteractionStore.getState().clearManualBeltDraft();
          }
        }
        return;
      }

      // Delete / Backspace: demolish selected non-terrain nodes & explicitly selected edges
      if (event.key === 'Delete' || event.key === 'Backspace') {
        if (event.repeat) return;
        const state = useGraphStore.getState();
        const activeGraph = state.graphs[state.activeBoardId];
        if (!activeGraph) return;

        const rawSelectedNodes = activeGraph.nodes.filter((n) => n.selected);
        const candidateNodes =
          rawSelectedNodes.length > 0
            ? rawSelectedNodes
            : state.selectedNodeId
              ? activeGraph.nodes.filter((n) => n.id === state.selectedNodeId)
              : [];

        const deletableNodes = candidateNodes.filter(
          (n) =>
            !isFixedTerrainBuilding(n.data.buildingId) &&
            BUILDINGS_BY_ID[n.data.buildingId]?.destructible !== false,
        );
        const deletableNodeIds = deletableNodes.map((n) => n.id);
        const deletableIdSet = new Set(deletableNodeIds);
        for (const n of deletableNodes) {
          if (n.data.buildingId === 'underground_tunnel' && n.data.tunnelPairId) {
            deletableIdSet.add(n.data.tunnelPairId);
          }
        }

        const rawSelectedEdges = activeGraph.edges.filter((e) => e.selected);
        const candidateEdges =
          rawSelectedEdges.length > 0
            ? rawSelectedEdges
            : state.selectedEdgeId
              ? activeGraph.edges.filter((e) => e.id === state.selectedEdgeId)
              : [];
        const remainingEdgeIds = candidateEdges
          .filter(
            (e) => !deletableIdSet.has(e.source) && !deletableIdSet.has(e.target),
          )
          .map((e) => e.id);

        if (deletableNodeIds.length === 0 && remainingEdgeIds.length === 0) {
          return;
        }

        event.preventDefault();

        const runtimeState = useRuntimeStore.getState();
        const cargoByItem: Partial<Record<ItemId, number>> = {};
        let totalCargoUnits = 0;
        for (const node of deletableNodes) {
          const rt = runtimeState.nodesById[node.id];
          if (!rt) continue;
          if (rt.storageSummary && rt.storageSummary.length > 0) {
            for (const entry of rt.storageSummary) {
              const amt = Math.floor(entry.amount);
              if (amt > 0) {
                cargoByItem[entry.itemId] = (cargoByItem[entry.itemId] ?? 0) + amt;
                totalCargoUnits += amt;
              }
            }
          } else if (rt.logisticsStorage) {
            for (const [rawId, rawAmt] of Object.entries(rt.logisticsStorage)) {
              const amt = Math.floor(rawAmt ?? 0);
              if (amt > 0) {
                const itemId = rawId as ItemId;
                cargoByItem[itemId] = (cargoByItem[itemId] ?? 0) + amt;
                totalCargoUnits += amt;
              }
            }
          }
        }

        let exceedsBackpackCapacity = false;
        if (totalCargoUnits > 0) {
          const slotLimit =
            runtimeState.global.backpackSlotLimit || BACKPACK_SLOT_LIMIT;
          const simWarehouse: Partial<Record<ItemId, number>> = {
            ...runtimeState.global.warehouse,
          };
          for (const [rawId, rawAmt] of Object.entries(cargoByItem)) {
            const amt = rawAmt ?? 0;
            if (amt <= 0) continue;
            const itemId = rawId as ItemId;
            const headroom = Math.floor(
              calcSlotHeadroom(simWarehouse, itemId, slotLimit),
            );
            if (headroom < amt) {
              exceedsBackpackCapacity = true;
              break;
            }
            simWarehouse[itemId] = (simWarehouse[itemId] ?? 0) + amt;
          }
        }

        const executeDemolish = () => {
          if (deletableNodeIds.length > 0) {
            demolishNodesWithRefund(deletableNodeIds);
          }
          if (remainingEdgeIds.length > 0) {
            demolishEdgesWithRefund(remainingEdgeIds);
          }
        };

        if (totalCargoUnits > 100 || exceedsBackpackCapacity) {
          void confirm({
            title: 'DEMOLISH STORAGE WARNING',
            subtitle: '仓内存货销毁确认',
            tone: 'danger',
            confirmText: '确认拆除',
            message: `选中设施内仍存有约 ${totalCargoUnits.toLocaleString()} 件货物，仓内超出背包容量的货物将随设施销毁。确定继续拆除吗？`,
          }).then((ok) => {
            if (ok) {
              executeDemolish();
            }
          });
          return;
        }

        executeDemolish();
        return;
      }

      // Space: toggle enabled state on selected non-terrain nodes
      if (event.key === ' ' || event.code === 'Space') {
        if (event.repeat) return;
        const state = useGraphStore.getState();
        const activeGraph = state.graphs[state.activeBoardId];
        if (!activeGraph) return;

        const selectedNodes = activeGraph.nodes.filter((n) => n.selected);
        const targets =
          selectedNodes.length > 0
            ? selectedNodes
            : state.selectedNodeId
              ? activeGraph.nodes.filter((n) => n.id === state.selectedNodeId)
              : [];
        const toggleable = targets.filter(
          (n) => !isFixedTerrainBuilding(n.data.buildingId),
        );
        if (toggleable.length === 0) return;

        event.preventDefault();
        const nextEnabled = !toggleable.every((n) => n.data.enabled);
        for (const node of toggleable) {
          tryUpdateNodeConfig(node.id, { enabled: nextEnabled });
        }
        toast.info(nextEnabled ? '设施已启动运行' : '设施已停机休眠', {
          description:
            toggleable.length === 1
              ? toggleable[0].data.label
              : `共切换 ${toggleable.length} 座设施`,
        });
        return;
      }

      if (event.key === '1' || event.key === '2' || event.key === '3') {
        const tier = Number(event.key) as BeltTier;
        const runtimeGlobal = useRuntimeStore.getState().global;
        const maxTier = getMaxBeltTier(runtimeGlobal.unlockedTechIds);
        if (tier <= maxTier) {
          event.preventDefault();
          usePreferencesStore.getState().setActiveBeltTier(tier);
          const stackCap = runtimeGlobal.maxBeltStack;
          const baseRate = BELT_SPECS[tier].ratePerMin;
          toast.info(`已切换铺设传送带：${BELT_SPECS[tier].name}`, {
            description:
              stackCap > 1
                ? `单层 ${baseRate}/m · 集装 ×${stackCap} 上限 ${baseRate * stackCap}/m`
                : `运力 ${baseRate}/m`,
          });
        }
        return;
      }

      if (event.key !== 'r' && event.key !== 'R') return;

      // While laying a manual belt, R toggles GROUND <-> UNDERGROUND (DSP-style elevation/tunnel switch)
      const activeDraft = useCanvasInteractionStore.getState().manualBeltDraft;
      if (activeDraft) {
        event.preventDefault();
        if (activeDraft.layer === 'ground') {
          const unlocked = getUnlockedBuildings(
            useRuntimeStore.getState().global.unlockedTechIds,
          );
          if (!unlocked.has('underground_tunnel')) {
            toast.warning('地下隧道尚未解锁，请先在科技树研究前置科技');
            return;
          }
        }
        useCanvasInteractionStore.getState().toggleManualBeltLayer();
        const updatedDraft = useCanvasInteractionStore.getState().manualBeltDraft;
        if (updatedDraft?.cursorPos) {
          evaluateManualDraftAtCursor(updatedDraft.cursorPos);
        }
        return;
      }

      const state = useGraphStore.getState();
      const activeGraph = state.graphs[state.activeBoardId];
      if (!activeGraph) return;

      const selectedNodes = activeGraph.nodes.filter((n) => n.selected);
      const targets =
        selectedNodes.length > 0
          ? selectedNodes
          : state.selectedNodeId
            ? activeGraph.nodes.filter((n) => n.id === state.selectedNodeId)
            : [];

      const rotatable = targets.filter((n) => {
        const ports = getNodePorts(n.data);
        return ports.inputs.length > 0 || ports.outputs.length > 0;
      });
      if (rotatable.length === 0) return;

      event.preventDefault();
      tryBatchRotateNodes(
        rotatable.map((n) => n.id),
        !event.shiftKey,
      );
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    confirm,
    evaluateManualDraftAtCursor,
    fitBoardToView,
    isVisitor,
    zoomIn,
    zoomOut,
  ]);

  const canvasContextItems = useMemo<AppMenuEntry[]>(() => {
    if (isVisitor) {
      return [
        { type: 'label', id: 'ctx-ro', label: 'VISITOR // 只读观摩画布' },
        {
          id: 'ctx-fit',
          label: '自适应居中视口',
          icon: <Maximize2 className="h-3.5 w-3.5" />,
          shortcut: 'F',
          onSelect: () => fitBoardToView(0.16, 200),
        },
      ];
    }

    const isGiantOrbit =
      activeBoard?.planetKind === 'gas_giant' ||
      activeBoard?.planetKind === 'ice_giant' ||
      activeBoardId === GAS_GIANT_BOARD_ID ||
      activeBoardId === ICE_GIANT_BOARD_ID;
    const unlocked = getUnlockedBuildings(unlockedTechIds);
    const quickCandidates: BuildingId[] = isGiantOrbit
      ? ['orbital_collector']
      : QUICK_ADD_BUILDINGS;
    const quickAvailable = quickCandidates.filter((id) => unlocked.has(id));

    return [
      { type: 'label', id: 'ctx-lbl-add', label: 'CANVAS // 在此处部署设施' },
      ...quickAvailable.map((bId) => {
        const def = BUILDINGS_BY_ID[bId];
        return {
          id: `ctx-add-${bId}`,
          label: `[${def.code}] ${def.name}`,
          icon: <PlusCircle className="h-3.5 w-3.5 text-teal" />,
          onSelect: () => {
            const pos = screenToFlowPosition(lastContextPointRef.current);
            tryPlaceBuilding(bId, pos);
          },
        };
      }),
      { type: 'separator', id: 'ctx-sep-1' },
      {
        id: 'ctx-fit',
        label: '自适应居中视口',
        icon: <Maximize2 className="h-3.5 w-3.5" />,
        shortcut: 'F',
        onSelect: () => fitBoardToView(0.16, 200),
      },
    ];
  }, [
    activeBoard?.planetKind,
    activeBoardId,
    fitBoardToView,
    isVisitor,
    screenToFlowPosition,
    unlockedTechIds,
  ]);

  return (
    <AppContextMenu items={canvasContextItems}>
      <section
        ref={stageContainerRef}
        data-tour="canvas-stage"
        aria-label="CAD 工程画布工作区"
        onDragOver={handleDragOver}
        onDrop={handleDrop}
        onContextMenuCapture={handleContextMenuCapture}
        onPointerMove={(e) => {
          const interaction = useCanvasInteractionStore.getState();
          const draft = interaction.manualBeltDraft;
          if (!isVisitor && draft) {
            const flowPos = screenToFlowPosition({
              x: e.clientX,
              y: e.clientY,
            });
            evaluateManualDraftAtCursor(snapPointToBeltLane(flowPos), flowPos);
            return;
          }

          // Skip hover hit-testing while actively panning/dragging/selecting
          if (e.buttons !== 0 || canvasRenderBridge.interacting) return;

          const currGraph = useGraphStore.getState().graphs[activeBoardId];
          if (!currGraph) return;

          const targetEl = e.target instanceof Element ? e.target : null;
          const overDomNode =
            targetEl?.closest('.react-flow__node, .react-flow__edge, .react-flow__panel') !==
            null;

          // Instant hover promotion in Macro Schematic mode so clicking, dragging, handles & context menu work natively
          if (canvasRenderBridge.macroSchematicActive) {
            const flowPos = screenToFlowPosition({
              x: e.clientX,
              y: e.clientY,
            });
            const hitNode = getNodeSpatialIndex(currGraph.nodes).hitTestPoint(
              flowPos.x,
              flowPos.y,
              14,
            );
            const nextHoverId = hitNode?.node.id ?? null;
            setHoveredNodeId((prev) =>
              prev === nextHoverId ? prev : nextHoverId,
            );
            if (hitNode) {
              if (isHoveringBelt) setIsHoveringBelt(false);
              return;
            }
          }

          if (overDomNode) {
            if (isHoveringBelt) setIsHoveringBelt(false);
            return;
          }

          if (currGraph.edges.length > 0) {
            const flowPos = screenToFlowPosition({
              x: e.clientX,
              y: e.clientY,
            });
            const z = rfStoreApi.getState().transform[2] || 1;
            const hitEdge = getEdgeSpatialIndex(
              currGraph.nodes,
              currGraph.edges,
            ).hitTestPoint(flowPos, Math.max(10, 10 / Math.max(0.25, z)));
            const nextBelt = hitEdge !== null;
            if (nextBelt !== isHoveringBelt) {
              setIsHoveringBelt(nextBelt);
            }
          } else if (isHoveringBelt) {
            setIsHoveringBelt(false);
          }
        }}
        onPointerDownCapture={(e) => {
          const targetEl = e.target instanceof Element ? e.target : null;
          const onNode = targetEl?.closest('.react-flow__node') !== null;
          multiSelectPointerRef.current =
            onNode && (e.shiftKey || e.metaKey || e.ctrlKey);

          // Touch / instant click promotion for macro schematic nodes before DOM hover occurred
          if (!onNode && canvasRenderBridge.macroSchematicActive) {
            const currGraph = useGraphStore.getState().graphs[activeBoardId];
            if (currGraph) {
              const flowPos = screenToFlowPosition({
                x: e.clientX,
                y: e.clientY,
              });
              const hitNode = getNodeSpatialIndex(currGraph.nodes).hitTestPoint(
                flowPos.x,
                flowPos.y,
                6,
              );
              if (hitNode) {
                setHoveredNodeId(hitNode.node.id);
              }
            }
          }

          if (isVisitor || e.button !== 0 || !targetEl) return;

          const interaction = useCanvasInteractionStore.getState();
          const handleEl = targetEl.closest('.react-flow__handle');

          // Case 1: Active ground manual belt draft — clicking a target handle OR anywhere within 28px magnetic lock completes the belt
          if (
            interaction.manualBeltDraft &&
            interaction.manualBeltDraft.layer === 'ground'
          ) {
            const draft = interaction.manualBeltDraft;
            if (handleEl && handleEl.classList.contains('target')) {
              const targetNodeId = handleEl.getAttribute('data-nodeid');
              const targetHandle = handleEl.getAttribute('data-handleid');
              if (targetNodeId) {
                e.stopPropagation();
                e.preventDefault();
                const ok = tryConnectBelt(
                  {
                    source: draft.sourceNodeId,
                    sourceHandle: draft.sourceHandle,
                    target: targetNodeId,
                    targetHandle: targetHandle ?? 'in-0',
                  },
                  { waypoints: draft.waypoints },
                );
                if (ok) {
                  interaction.clearManualBeltDraft();
                }
              }
              return;
            }

            // Re-check magnetic snap at exact pointer coordinates so one-click finish works on node edges & nearby pane
            const clickFlowPos = screenToFlowPosition({
              x: e.clientX,
              y: e.clientY,
            });
            const currGraph = useGraphStore.getState().graphs[activeBoardId];
            const freshMag = currGraph
              ? findMagneticTargetPort({
                  rawFlowPos: clickFlowPos,
                  sourceNodeId: draft.sourceNodeId,
                  sourceHandle: draft.sourceHandle,
                  nodes: currGraph.nodes,
                  edges: currGraph.edges,
                  nodeLookup: rfStoreApi.getState().nodeLookup,
                  radiusPx: MAGNETIC_PORT_SNAP_RADIUS_PX,
                })
              : null;
            const snapped = draft.snappedTarget ?? (freshMag
              ? {
                  nodeId: freshMag.nodeId,
                  handleId: freshMag.handleId,
                  buildingLabel: freshMag.buildingLabel,
                  portLabel: freshMag.portLabel,
                  x: freshMag.x,
                  y: freshMag.y,
                  position: freshMag.position,
                  valid: freshMag.valid,
                  invalidReason: freshMag.invalidReason,
                }
              : null);

            if (snapped) {
              e.stopPropagation();
              e.preventDefault();
              if (snapped.valid && !draft.blocked) {
                const ok = tryConnectBelt(
                  {
                    source: draft.sourceNodeId,
                    sourceHandle: draft.sourceHandle,
                    target: snapped.nodeId,
                    targetHandle: snapped.handleId,
                  },
                  { waypoints: draft.waypoints },
                );
                if (ok) {
                  interaction.clearManualBeltDraft();
                }
              } else {
                toast.warning('无法对接目标端口', {
                  description:
                    snapped.invalidReason ??
                    draft.blockedReason ??
                    '目标端口不兼容或传送带路径被阻挡',
                });
              }
              return;
            }
            return;
          }

          // Case 2: Track source handle press (in manualBeltMode, start immediately; otherwise detect clean click on release)
          if (handleEl && handleEl.classList.contains('source')) {
            const nodeId = handleEl.getAttribute('data-nodeid');
            const handleId = handleEl.getAttribute('data-handleid') ?? 'out-0';
            if (nodeId && handleId !== 'ug-out') {
              const currGraph = useGraphStore.getState().graphs[activeBoardId];
              const srcNode = currGraph
                ? getNodeSpatialIndex(currGraph.nodes).nodeById.get(nodeId)
                : undefined;
              if (
                srcNode &&
                srcNode.data.buildingId !== 'ore_vein' &&
                srcNode.data.buildingId !== 'magma_fissure'
              ) {
                if (interaction.manualBeltMode) {
                  e.stopPropagation();
                  e.preventDefault();
                  const rfInternal = rfStoreApi.getState().nodeLookup.get(nodeId);
                  const startHandle = rfInternal
                    ? resolveHandlePosition(rfInternal, 'source', handleId)
                    : resolveNodeHandlePositionFromGraph(
                        srcNode,
                        'source',
                        handleId,
                      );
                  interaction.startManualBeltDraft(
                    nodeId,
                    handleId,
                    getDefaultBendFirstForPosition(startHandle.position),
                  );
                  const flowPos = screenToFlowPosition({
                    x: e.clientX,
                    y: e.clientY,
                  });
                  evaluateManualDraftAtCursor(snapPointToBeltLane(flowPos), flowPos);
                  return;
                }
                sourceHandlePressRef.current = {
                  nodeId,
                  handleId,
                  clientX: e.clientX,
                  clientY: e.clientY,
                };
              }
            }
          }
        }}
        onPointerUpCapture={(e) => {
          multiSelectPointerRef.current = false;
          const press = sourceHandlePressRef.current;
          sourceHandlePressRef.current = null;
          if (!press || isVisitor || e.button !== 0) return;

          // A clean click (not a drag) on any output handle enters manual belt routing from that port
          if (Math.hypot(e.clientX - press.clientX, e.clientY - press.clientY) < 6) {
            const interaction = useCanvasInteractionStore.getState();
            if (!interaction.manualBeltDraft) {
              const currGraph = useGraphStore.getState().graphs[activeBoardId];
              const srcNode = currGraph
                ? getNodeSpatialIndex(currGraph.nodes).nodeById.get(press.nodeId)
                : undefined;
              const rfInternal = rfStoreApi.getState().nodeLookup.get(press.nodeId);
              const startHandle = rfInternal
                ? resolveHandlePosition(rfInternal, 'source', press.handleId)
                : srcNode
                  ? resolveNodeHandlePositionFromGraph(
                      srcNode,
                      'source',
                      press.handleId,
                    )
                  : null;
              interaction.startManualBeltDraft(
                press.nodeId,
                press.handleId,
                startHandle
                  ? getDefaultBendFirstForPosition(startHandle.position)
                  : 'hv',
              );
              const flowPos = screenToFlowPosition({
                x: e.clientX,
                y: e.clientY,
              });
              evaluateManualDraftAtCursor(snapPointToBeltLane(flowPos), flowPos);
            }
          }
        }}
        className={cn(
          'relative flex-1 overflow-hidden bg-base',
          isManualBeltCursor
            ? 'cursor-crosshair'
            : isHoveringBelt && 'cursor-pointer',
        )}
      >
        <CadGridBackdrop />
        <DragConflictBanner />

        <CanvasLodContext.Provider value={viewSlice.nodeLod}>
          <ReactFlow
            key={activeBoardId}
            nodes={domNodes}
            edges={domEdges}
            nodeTypes={NODE_TYPES}
            edgeTypes={EDGE_TYPES}
            onNodesChange={
              isVisitor
                ? (changes) => {
                    // Allow selection in visitor mode, ignore position/remove mutations
                    const selectOnly = changes.filter((c) => c.type === 'select');
                    if (selectOnly.length > 0) onNodesChange(selectOnly);
                  }
                : (changes) => {
                    // When Shift/Ctrl/Meta is held during click, do not let React Flow wipe existing multi-selection
                    if (
                      multiSelectPointerRef.current &&
                      changes.every((c) => c.type === 'select')
                    ) {
                      return;
                    }
                    const removeChanges = changes.filter(
                      (c) => c.type === 'remove',
                    );
                    const rawOtherChanges = changes.filter(
                      (c) => c.type !== 'remove',
                    );

                    // Enforce 20px CAD grid snapping + coaxial single-portal tunnel drag lock
                    const currGraph =
                      useGraphStore.getState().graphs[activeBoardId];
                    const nodeById = currGraph
                      ? getNodeSpatialIndex(currGraph.nodes).nodeById
                      : null;

                    const movingPosIds = new Set<string>();
                    for (let i = 0; i < rawOtherChanges.length; i++) {
                      const c = rawOtherChanges[i];
                      if (c.type === 'position' && c.position !== undefined) {
                        movingPosIds.add(c.id);
                      }
                    }

                    // Macro Giant Multi-Selection Rigid Group Drag (>48 selected nodes where non-anchor nodes are Canvas-virtualized)
                    if (
                      selectedNodeIds.length > MACRO_SELECTED_DOM_CAP &&
                      movingPosIds.size > 0 &&
                      dragStartSnapshotRef.current?.boardId === activeBoardId
                    ) {
                      const posChange = rawOtherChanges.find(
                        (
                          c,
                        ): c is Extract<
                          (typeof rawOtherChanges)[number],
                          { type: 'position' }
                        > =>
                          c.type === 'position' &&
                          Boolean(nodeById?.get(c.id)?.selected),
                      );
                      if (posChange) {
                        const startMap = dragStartSnapshotRef.current.posById;
                        const anchorStart = startMap.get(posChange.id);
                        const anchorNow = posChange.position
                          ? snapPointToCanvasGrid(posChange.position)
                          : (nodeById?.get(posChange.id)?.position ?? anchorStart);
                        if (anchorStart && anchorNow) {
                          const dx = anchorNow.x - anchorStart.x;
                          const dy = anchorNow.y - anchorStart.y;
                          const isDragging = Boolean(posChange.dragging);
                          const prevDelta = lastMacroGroupDeltaRef.current;
                          if (
                            !prevDelta ||
                            prevDelta.dx !== dx ||
                            prevDelta.dy !== dy ||
                            prevDelta.dragging !== isDragging
                          ) {
                            lastMacroGroupDeltaRef.current = {
                              dx,
                              dy,
                              dragging: isDragging,
                            };
                            const positionsById = new Map<
                              string,
                              { x: number; y: number }
                            >();
                            for (let i = 0; i < selectedNodeIds.length; i++) {
                              const sid = selectedNodeIds[i];
                              const sPos = startMap.get(sid);
                              if (!sPos) continue;
                              positionsById.set(
                                sid,
                                snapPointToCanvasGrid({
                                  x: sPos.x + dx,
                                  y: sPos.y + dy,
                                }),
                              );
                            }
                            useGraphStore
                              .getState()
                              .translateNodesToPositions(
                                positionsById,
                                isDragging,
                              );
                            if (isDragging) {
                              const updatedGraph =
                                useGraphStore.getState().graphs[activeBoardId];
                              if (updatedGraph) {
                                const check = validateNodesPlacement({
                                  allNodes: updatedGraph.nodes,
                                  allEdges: updatedGraph.edges,
                                  activeNodeIds: new Set(selectedNodeIds),
                                });
                                if (!check.ok) {
                                  useCanvasInteractionStore
                                    .getState()
                                    .setDragConflicts(
                                      check.collidingNodeIds,
                                      check.crossingTunnelEdgeIds,
                                      check.reason ?? null,
                                    );
                                } else {
                                  useCanvasInteractionStore
                                    .getState()
                                    .clearDragConflicts();
                                }
                              }
                            }
                          }
                        }
                        if (removeChanges.length > 0) {
                          demolishNodesWithRefund(
                            removeChanges.map((rem) => rem.id),
                          );
                        }
                        return;
                      }
                    }

                    // Deduplicate sub-grid mousemove position updates that snap to the exact same 20px cell
                    const otherChanges: typeof rawOtherChanges = [];
                    for (let i = 0; i < rawOtherChanges.length; i++) {
                      const c = rawOtherChanges[i];
                      if (c.type !== 'position') {
                        if (c.type === 'select') {
                          const targetNode = nodeById?.get(c.id);
                          if (
                            targetNode &&
                            Boolean(targetNode.selected) === c.selected
                          ) {
                            continue;
                          }
                        }
                        otherChanges.push(c);
                        continue;
                      }

                      const targetNode = nodeById?.get(c.id);
                      if (!c.position) {
                        if (
                          targetNode &&
                          Boolean(targetNode.dragging) === Boolean(c.dragging)
                        ) {
                          continue;
                        }
                        otherChanges.push(c);
                        continue;
                      }

                      let snappedPos = snapPointToCanvasGrid(c.position);
                      if (
                        targetNode?.data.buildingId === 'underground_tunnel' &&
                        targetNode.data.tunnelPairId &&
                        !movingPosIds.has(targetNode.data.tunnelPairId)
                      ) {
                        const partner = nodeById?.get(
                          targetNode.data.tunnelPairId,
                        );
                        if (partner) {
                          snappedPos = constrainSingleTunnelPortalDrag({
                            rawPos: c.position,
                            role:
                              targetNode.data.tunnelRole === 'exit'
                                ? 'exit'
                                : 'entry',
                            partnerPos: partner.position,
                            rotation: targetNode.data.rotation,
                          });
                        }
                      }

                      if (
                        targetNode &&
                        targetNode.position.x === snappedPos.x &&
                        targetNode.position.y === snappedPos.y &&
                        Boolean(targetNode.dragging) === Boolean(c.dragging)
                      ) {
                        continue;
                      }
                      otherChanges.push({ ...c, position: snappedPos });
                    }

                    if (otherChanges.length > 0) {
                      onNodesChange(otherChanges);
                    }

                    // Live drag collision & tunnel-crossing feedback (runs ONLY when grid cell actually changed)
                    const activeDraggingIds: string[] = [];
                    for (let i = 0; i < otherChanges.length; i++) {
                      const c = otherChanges[i];
                      if (c.type === 'position' && c.dragging) {
                        activeDraggingIds.push(c.id);
                      }
                    }
                    if (activeDraggingIds.length > 0) {
                      const updatedGraph =
                        useGraphStore.getState().graphs[activeBoardId];
                      if (updatedGraph) {
                        const check = validateNodesPlacement({
                          allNodes: updatedGraph.nodes,
                          allEdges: updatedGraph.edges,
                          activeNodeIds: new Set(activeDraggingIds),
                        });
                        if (!check.ok) {
                          useCanvasInteractionStore
                            .getState()
                            .setDragConflicts(
                              check.collidingNodeIds,
                              check.crossingTunnelEdgeIds,
                              check.reason ?? null,
                            );
                        } else {
                          useCanvasInteractionStore
                            .getState()
                            .clearDragConflicts();
                        }
                      }
                    }

                    if (removeChanges.length > 0) {
                      demolishNodesWithRefund(removeChanges.map((rem) => rem.id));
                    }
                  }
            }
            onEdgesChange={
              isVisitor
                ? (changes) => {
                    const selectOnly = changes.filter((c) => c.type === 'select');
                    if (selectOnly.length > 0) onEdgesChange(selectOnly);
                  }
                : (changes) => {
                    const removeChanges = changes.filter(
                      (c) => c.type === 'remove',
                    );
                    const otherChanges = changes.filter(
                      (c) => c.type !== 'remove',
                    );
                    if (otherChanges.length > 0) {
                      onEdgesChange(otherChanges);
                    }
                    if (removeChanges.length > 0) {
                      demolishEdgesWithRefund(removeChanges.map((rem) => rem.id));
                    }
                  }
            }
            onNodeDragStart={isVisitor ? undefined : handleDragLayoutStart}
            onNodeDragStop={isVisitor ? undefined : handleDragLayoutStop}
            onSelectionStart={() => {
              multiSelectPointerRef.current = false;
              lastBoxSelectRectRef.current = null;
            }}
            onSelectionEnd={() => {
              const box = lastBoxSelectRectRef.current;
              lastBoxSelectRectRef.current = null;
              if (!box || !canvasRenderBridge.macroSchematicActive) return;
              const currGraph = useGraphStore.getState().graphs[activeBoardId];
              if (!currGraph || currGraph.nodes.length === 0) return;
              const [tx, ty, rawZ] = rfStoreApi.getState().transform;
              const z = Math.max(rawZ || 1, 0.06);
              const minX = (box.x - tx) / z;
              const minY = (box.y - ty) / z;
              const maxX = (box.x + box.width - tx) / z;
              const maxY = (box.y + box.height - ty) / z;
              const matchedIds: string[] = [];
              getNodeSpatialIndex(currGraph.nodes).forEachInRect(
                minX,
                minY,
                maxX,
                maxY,
                (entry) => {
                  const b = entry.bounds;
                  if (
                    b.x >= minX &&
                    b.x + b.width <= maxX &&
                    b.y >= minY &&
                    b.y + b.height <= maxY
                  ) {
                    matchedIds.push(entry.node.id);
                  }
                },
              );
              selectNodeIds(matchedIds);
            }}
            onSelectionDragStart={isVisitor ? undefined : handleDragLayoutStart}
            onSelectionDragStop={isVisitor ? undefined : handleDragLayoutStop}
            onConnect={handleConnect}
            onConnectStart={handleConnectStart}
            onConnectEnd={handleConnectEnd}
            connectionRadius={MAGNETIC_PORT_SNAP_RADIUS_PX}
            connectionLineComponent={EngineeringConnectionLine}
            onPaneClick={(event) => {
              const interaction = useCanvasInteractionStore.getState();
              if (!isVisitor && interaction.manualBeltDraft) {
                const draft = interaction.manualBeltDraft;
                const rawClickPos = screenToFlowPosition({
                  x: event.clientX,
                  y: event.clientY,
                });
                const snapped = snapPointToBeltLane(rawClickPos);

                // Underground layer: clicking clear ground places paired entry/exit portals and resumes ground laying from exit
                if (draft.layer === 'underground') {
                  const res = tryCommitUndergroundBeltLeg({
                    sourceNodeId: draft.sourceNodeId,
                    sourceHandle: draft.sourceHandle,
                    committedWaypoints: draft.waypoints,
                    cursorLanePos: snapped,
                  });
                  if (res.ok) {
                    const nextGraph =
                      useGraphStore.getState().graphs[activeBoardId];
                    const exitNode = nextGraph
                      ? getNodeSpatialIndex(nextGraph.nodes).nodeById.get(
                          res.exitNodeId,
                        )
                      : undefined;
                    const exitHandle = exitNode
                      ? resolveNodeHandlePositionFromGraph(
                          exitNode,
                          'source',
                          'out-0',
                        )
                      : null;
                    interaction.startManualBeltDraft(
                      res.exitNodeId,
                      'out-0',
                      exitHandle
                        ? getDefaultBendFirstForPosition(exitHandle.position)
                        : 'hv',
                    );
                    evaluateManualDraftAtCursor(snapped, rawClickPos);
                  }
                  return;
                }

                // Ground layer magnetic lock safeguard (if click reached pane while snapped)
                if (draft.snappedTarget) {
                  if (draft.snappedTarget.valid && !draft.blocked) {
                    const ok = tryConnectBelt(
                      {
                        source: draft.sourceNodeId,
                        sourceHandle: draft.sourceHandle,
                        target: draft.snappedTarget.nodeId,
                        targetHandle: draft.snappedTarget.handleId,
                      },
                      { waypoints: draft.waypoints },
                    );
                    if (ok) {
                      interaction.clearManualBeltDraft();
                    }
                  } else {
                    toast.warning('无法对接目标端口', {
                      description:
                        draft.snappedTarget.invalidReason ??
                        draft.blockedReason ??
                        '目标端口不兼容或传送带路径被阻挡',
                    });
                  }
                  return;
                }

                // Ground layer: clicking the last committed waypoint again (or double-clicking) truncates and keeps a half-laid belt
                const lastCommitted = draft.waypoints[draft.waypoints.length - 1];
                if (
                  lastCommitted &&
                  lastCommitted.x === snapped.x &&
                  lastCommitted.y === snapped.y
                ) {
                  const res = tryFinishBeltHalfway({
                    sourceNodeId: draft.sourceNodeId,
                    sourceHandle: draft.sourceHandle,
                    waypoints: draft.waypoints,
                    endLanePos: snapped,
                  });
                  if (res.ok) {
                    interaction.clearManualBeltDraft();
                  }
                  return;
                }

                const currGraph = useGraphStore.getState().graphs[activeBoardId];
                const srcNode = currGraph
                  ? getNodeSpatialIndex(currGraph.nodes).nodeById.get(
                      draft.sourceNodeId,
                    )
                  : undefined;
                if (currGraph && srcNode) {
                  const rfInternal = rfStoreApi
                    .getState()
                    .nodeLookup.get(srcNode.id);
                  const startHandle = rfInternal
                    ? resolveHandlePosition(
                        rfInternal,
                        'source',
                        draft.sourceHandle,
                      )
                    : resolveNodeHandlePositionFromGraph(
                        srcNode,
                        'source',
                        draft.sourceHandle,
                      );
                  const previewPts = buildManualBeltPreviewPoints({
                    start: startHandle,
                    committedWaypoints: draft.waypoints,
                    cursorSnapped: snapped,
                    bendFirst: draft.bendFirst,
                  });
                  const routeCheck = validateSurfaceBeltRoute({
                    points: previewPts,
                    nodes: currGraph.nodes,
                    edges: currGraph.edges,
                    sourceNodeId: srcNode.id,
                  });
                  if (!routeCheck.ok) {
                    toast.warning('禁止放置拐点', {
                      description:
                        routeCheck.reason ??
                        '按 R 键可切地下跨线，或按 Tab 切换拐向绕行。',
                    });
                    return;
                  }
                  // Lock in the L-bend corner (if present) and clicked belt-lane point cleanly
                  if (draft.waypoints.length === 0) {
                    const isStartHoriz =
                      startHandle.position === 'left' ||
                      startHandle.position === 'right';
                    const perpDist = isStartHoriz
                      ? Math.abs(snapped.y - startHandle.y)
                      : Math.abs(snapped.x - startHandle.x);
                    if (
                      perpDist >= CANVAS_GRID_SIZE &&
                      ((isStartHoriz && draft.bendFirst === 'vh') ||
                        (!isStartHoriz && draft.bendFirst === 'hv'))
                    ) {
                      const stubOut = getHandleOutPoint(startHandle);
                      const elbow = snapPointToBeltLane(
                        isStartHoriz
                          ? { x: stubOut.x, y: snapped.y }
                          : { x: snapped.x, y: stubOut.y },
                      );
                      interaction.appendManualBeltWaypoint(elbow);
                    }
                    interaction.appendManualBeltWaypoint(snapped);
                  } else {
                    const lastAnchor =
                      draft.waypoints[draft.waypoints.length - 1];
                    if (
                      Math.abs(snapped.x - lastAnchor.x) >= CANVAS_GRID_SIZE &&
                      Math.abs(snapped.y - lastAnchor.y) >= CANVAS_GRID_SIZE
                    ) {
                      const elbow = snapPointToBeltLane(
                        draft.bendFirst === 'hv'
                          ? { x: snapped.x, y: lastAnchor.y }
                          : { x: lastAnchor.x, y: snapped.y },
                      );
                      interaction.appendManualBeltWaypoint(elbow);
                    }
                    interaction.appendManualBeltWaypoint(snapped);
                  }
                  evaluateManualDraftAtCursor(snapped);
                }
                return;
              }

              // Spatial O(1) hit-test for unmounted macro schematic nodes and Canvas-rendered belts
              const currGraph = useGraphStore.getState().graphs[activeBoardId];
              if (currGraph) {
                const clickFlowPos = screenToFlowPosition({
                  x: event.clientX,
                  y: event.clientY,
                });
                const nodeHit = getNodeSpatialIndex(
                  currGraph.nodes,
                ).hitTestPoint(clickFlowPos.x, clickFlowPos.y, 0);
                if (nodeHit) {
                  setEdgePopover(null);
                  setHoveredNodeId(nodeHit.node.id);
                  if (event.shiftKey || event.metaKey || event.ctrlKey) {
                    toggleNodeSelection(nodeHit.node.id);
                  } else {
                    setSelectedNodeId(nodeHit.node.id);
                  }
                  return;
                }

                if (currGraph.edges.length > 0) {
                  const z = rfStoreApi.getState().transform[2] || 1;
                  const edgeHit = getEdgeSpatialIndex(
                    currGraph.nodes,
                    currGraph.edges,
                  ).hitTestPoint(
                    clickFlowPos,
                    Math.max(11, 11 / Math.max(0.25, z)),
                  );
                  if (edgeHit) {
                    openEdgeQuickPopover(
                      edgeHit.entry.edge.id,
                      event.clientX,
                      event.clientY,
                    );
                    return;
                  }
                }
              }

              setSelectedNodeId(null);
              setSelectedEdgeId(null);
              setEdgePopover(null);
            }}
            onNodeClick={(event, node) => {
              setEdgePopover(null);
              const interaction = useCanvasInteractionStore.getState();
              if (
                !isVisitor &&
                interaction.manualBeltDraft &&
                interaction.manualBeltDraft.layer === 'ground' &&
                interaction.manualBeltDraft.snappedTarget
              ) {
                const draft = interaction.manualBeltDraft;
                const snap = draft.snappedTarget!;
                if (snap.valid && !draft.blocked) {
                  const ok = tryConnectBelt(
                    {
                      source: draft.sourceNodeId,
                      sourceHandle: draft.sourceHandle,
                      target: snap.nodeId,
                      targetHandle: snap.handleId,
                    },
                    { waypoints: draft.waypoints },
                  );
                  if (ok) {
                    interaction.clearManualBeltDraft();
                  }
                } else {
                  toast.warning('无法对接目标端口', {
                    description:
                      snap.invalidReason ??
                      draft.blockedReason ??
                      '目标端口不兼容或传送带路径被阻挡',
                  });
                }
                return;
              }
              if (event.shiftKey || event.metaKey || event.ctrlKey) {
                toggleNodeSelection(node.id);
                multiSelectPointerRef.current = false;
                return;
              }
              setSelectedNodeId(node.id);
            }}
            onEdgeClick={(event, edge) => {
              openEdgeQuickPopover(edge.id, event.clientX, event.clientY);
            }}
            multiSelectionKeyCode={['Shift', 'Meta', 'Control']}
            onMoveStart={markInteractingStart}
            onMoveEnd={(_event, viewport) => {
              markInteractingEnd();
              setActiveViewport(viewport);
            }}
            defaultViewport={graph?.viewport ?? STARTER_DEFAULT_VIEWPORT}
            colorMode={resolvedTheme}
            nodesDraggable={!isVisitor}
            nodesConnectable={!isVisitor}
            onlyRenderVisibleElements
            connectionLineType={ConnectionLineType.SmoothStep}
            snapToGrid
            snapGrid={[CANVAS_GRID_SIZE, CANVAS_GRID_SIZE]}
            minZoom={0.06}
            maxZoom={2.5}
            deleteKeyCode={null}
            proOptions={{ hideAttribution: true }}
          >
            <ParticleFlowOverlay />
            <CanvasToolbar />
          </ReactFlow>
        </CanvasLodContext.Provider>

        {edgePopover && activePopoverEdge ? (
          <EdgeQuickPopover
            edge={activePopoverEdge}
            x={edgePopover.x}
            y={edgePopover.y}
            isVisitor={isVisitor}
            onClose={() => setEdgePopover(null)}
          />
        ) : null}
      </section>
    </AppContextMenu>
  );
}

export function CanvasStage() {
  return (
    <ReactFlowProvider>
      <CanvasStageInner />
    </ReactFlowProvider>
  );
}
