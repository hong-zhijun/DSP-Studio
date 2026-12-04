import {
  ConnectionLineType,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useStoreApi,
  useUpdateNodeInternals,
  useViewport,
  type Connection,
  type EdgeTypes,
  type NodeTypes,
  type OnConnectEnd,
} from '@xyflow/react';
import { Maximize2, PlusCircle, Trash2 } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type DragEvent,
  type MouseEvent,
} from 'react';
import {
  BeltJunctionNode,
  CanvasToolbar,
  EngineeringEdge,
  FactoryNode,
  ParticleFlowOverlay,
} from '@/canvas';
import {
  buildSmoothStepGeometry,
  pickJunctionSideHandle,
  projectPointOntoPolyline,
  resolveHandlePosition,
} from '@/canvas/beltGeometry';
import {
  AppContextMenu,
  toast,
  useConfirm,
  type AppMenuEntry,
} from '@/components/ui';
import {
  BELT_SPECS,
  type BeltTier,
} from '@/data/belts';
import { BUILDINGS_BY_ID, type BuildingId } from '@/data/buildings';
import {
  BACKPACK_SLOT_LIMIT,
  calcSlotHeadroom,
  type ItemId,
} from '@/data/items';
import { getNodePorts, isVeinCouplingBuildingPair } from '@/data/ports';
import {
  GAS_GIANT_BOARD_ID,
  STARTER_DEFAULT_VIEWPORT,
  isFixedTerrainBuilding,
} from '@/data/starterPlanet';
import { getMaxBeltTier, getUnlockedBuildings } from '@/data/techTree';
import { cn } from '@/lib/cn';
import {
  clearBoardWithRefund,
  demolishEdgesWithRefund,
  demolishNodesWithRefund,
  tryBatchRotateNodes,
  tryConnectBelt,
  tryCopySelectedNodes,
  tryDuplicateNode,
  tryMergeBeltOntoEdge,
  tryPasteCopiedNodes,
  tryPlaceBlueprint,
  tryPlaceBuilding,
  tryRedoGraphAction,
  tryUndoGraphAction,
  tryUpdateNodeConfig,
} from '@/services/factoryActions';
import {
  useAuthStore,
  useGraphStore,
  usePreferencesStore,
  useRuntimeStore,
} from '@/stores';
import type { GraphHistorySnapshot } from '@/stores/useGraphStore';
import type { FactoryNodeData } from '@/types';
import { DRAG_BLUEPRINT_MIME, DRAG_BUILDING_MIME } from './LeftPaletteSidebar';

const NODE_TYPES: NodeTypes = {
  factoryNode: FactoryNode,
  beltJunction: BeltJunctionNode,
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

function CadGridBackdrop() {
  const showGrid = usePreferencesStore((s) => s.showGrid);
  const { x, y, zoom } = useViewport();

  if (!showGrid) {
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-base"
      />
    );
  }

  const minor = Math.max(8, 20 * zoom);
  const major = minor * 5;
  const posX = `${x}px`;
  const posY = `${y}px`;

  return (
    <div
      aria-hidden="true"
      className="dsp-cad-grid pointer-events-none absolute inset-0"
      style={{
        backgroundSize: `${minor}px ${minor}px, ${minor}px ${minor}px, ${major}px ${major}px, ${major}px ${major}px`,
        backgroundPosition: `${posX} ${posY}, ${posX} ${posY}, ${posX} ${posY}, ${posX} ${posY}`,
      }}
    />
  );
}

function getNodePortSignature(data: FactoryNodeData): string {
  return `${data.buildingId}|${data.rotation ?? 0}|${data.recipeId ?? ''}|${data.labMode ?? ''}|${data.receiverMode ?? ''}`;
}

function CanvasStageInner() {
  const { screenToFlowPosition, fitView, zoomIn, zoomOut } = useReactFlow();
  const rfStoreApi = useStoreApi();
  const updateNodeInternals = useUpdateNodeInternals();
  const confirm = useConfirm();
  const lastContextPointRef = useRef<{ x: number; y: number }>({ x: 320, y: 200 });
  const multiSelectPointerRef = useRef(false);
  const dragStartSnapshotRef = useRef<{
    boardId: string;
    snapshot: GraphHistorySnapshot;
  } | null>(null);
  const prevBoardIdRef = useRef<string | null>(null);
  const prevNodePortSigRef = useRef<Map<string, string>>(new Map());

  const resolvedTheme = usePreferencesStore((s) => s.resolvedTheme);
  const isVisitor = useAuthStore((s) => s.visitorMode.active);
  const unlockedTechIds = useRuntimeStore((s) => s.global.unlockedTechIds);

  const activeBoardId = useGraphStore((s) => s.activeBoardId);
  const activeBoard = useGraphStore((s) =>
    s.boards.find((b) => b.id === s.activeBoardId),
  );
  const graph = useGraphStore((s) => s.graphs[s.activeBoardId]);
  const onNodesChange = useGraphStore((s) => s.onNodesChange);
  const onEdgesChange = useGraphStore((s) => s.onEdgesChange);
  const setSelectedNodeId = useGraphStore((s) => s.setSelectedNodeId);
  const toggleNodeSelection = useGraphStore((s) => s.toggleNodeSelection);
  const setSelectedEdgeId = useGraphStore((s) => s.setSelectedEdgeId);
  const setActiveViewport = useGraphStore((s) => s.setActiveViewport);

  const rawNodes = graph?.nodes ?? EMPTY_NODES;
  const nodes = useMemo(
    () =>
      rawNodes.map((n) =>
        isFixedTerrainBuilding(n.data.buildingId) &&
        (n.draggable !== false || n.deletable !== false)
          ? { ...n, draggable: false, deletable: false }
          : n,
      ),
    [rawNodes],
  );
  const edges = graph?.edges ?? EMPTY_EDGES;

  // Reset in-flight drag snapshot when switching boards
  useEffect(() => {
    dragStartSnapshotRef.current = null;
  }, [activeBoardId]);

  // Keep React Flow handleBounds fresh across rotation, batch upgrade, recipe change, and Undo/Redo,
  // including nodes currently unmounted outside the viewport under onlyRenderVisibleElements.
  useEffect(() => {
    const nextMap = new Map<string, string>();
    for (const n of nodes) {
      nextMap.set(n.id, getNodePortSignature(n.data));
    }

    if (prevBoardIdRef.current !== activeBoardId) {
      prevBoardIdRef.current = activeBoardId;
      prevNodePortSigRef.current = nextMap;
      return;
    }

    const changedIds: string[] = [];
    for (const [id, sig] of nextMap.entries()) {
      const prevSig = prevNodePortSigRef.current.get(id);
      if (prevSig !== undefined && prevSig !== sig) {
        changedIds.push(id);
      }
    }
    prevNodePortSigRef.current = nextMap;

    if (changedIds.length === 0) return;

    const rfState = rfStoreApi.getState();
    const domNode = rfState.domNode;
    for (const nodeId of changedIds) {
      const escapedId =
        typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
          ? CSS.escape(nodeId)
          : nodeId.replace(/"/g, '\\"');
      const isMounted = Boolean(
        domNode?.querySelector(`.react-flow__node[data-id="${escapedId}"]`),
      );
      if (!isMounted) {
        const internal = rfState.nodeLookup.get(nodeId);
        if (internal?.internals?.handleBounds) {
          internal.internals.handleBounds = undefined;
        }
      }
    }
    updateNodeInternals(changedIds);
  }, [activeBoardId, nodes, rfStoreApi, updateNodeInternals]);

  const handleConnect = useCallback(
    (connection: Connection) => {
      tryConnectBelt(connection);
    },
    [],
  );

  // Vanilla DSP direct belt merge: dropping a dragged belt onto any existing surface belt
  // seamlessly inserts a 0-cost T-junction right at the drop point and merges along the track.
  const handleConnectEnd = useCallback<OnConnectEnd>(
    (event, connectionState) => {
      if (isVisitor) return;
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
      const zoom = rfState.transform[2] || 1;
      const hitRadius = Math.max(24, 28 / Math.max(0.4, zoom));

      const nodeLookup = rfState.nodeLookup;
      const fromInternal = nodeLookup.get(fromNode.id);
      const branchSourcePos = fromInternal
        ? resolveHandlePosition(fromInternal, 'source', fromHandle.id)
        : { x: fromNode.position.x, y: fromNode.position.y };

      let bestMatch: {
        edgeId: string;
        distance: number;
        point: { x: number; y: number };
        splitRatio: number;
        rotation: 0 | 90 | 180 | 270;
      } | null = null;

      for (const edge of rfState.edges) {
        if (edge.source === fromNode.id || edge.target === fromNode.id) continue;
        const edgeData = edge.data as
          | { isVeinCoupling?: boolean; isUnderground?: boolean }
          | undefined;

        const srcInt = nodeLookup.get(edge.source);
        const tgtInt = nodeLookup.get(edge.target);
        if (!srcInt || !tgtInt) continue;

        const srcData = srcInt.data as FactoryNodeData | undefined;
        const tgtData = tgtInt.data as FactoryNodeData | undefined;
        const isVeinCoupling =
          edgeData?.isVeinCoupling === true ||
          isVeinCouplingBuildingPair(srcData?.buildingId, tgtData?.buildingId);
        const isUnderground =
          edgeData?.isUnderground === true ||
          (edge.sourceHandle === 'ug-out' && edge.targetHandle === 'ug-in');
        if (isVeinCoupling || isUnderground) continue;

        const start = resolveHandlePosition(srcInt, 'source', edge.sourceHandle);
        const end = resolveHandlePosition(tgtInt, 'target', edge.targetHandle);
        const geom = buildSmoothStepGeometry(start, end);

        if (
          dropFlow.x < geom.minX - hitRadius ||
          dropFlow.x > geom.maxX + hitRadius ||
          dropFlow.y < geom.minY - hitRadius ||
          dropFlow.y > geom.maxY + hitRadius
        ) {
          continue;
        }

        const proj = projectPointOntoPolyline(geom, dropFlow);
        if (
          proj.distance <= hitRadius &&
          (!bestMatch || proj.distance < bestMatch.distance)
        ) {
          bestMatch = {
            edgeId: edge.id,
            distance: proj.distance,
            point: proj.point,
            splitRatio: proj.splitRatio,
            rotation: proj.rotation,
          };
        }
      }

      if (!bestMatch) return;

      const sideHandleId = pickJunctionSideHandle(
        bestMatch.rotation,
        bestMatch.point,
        branchSourcePos,
      );

      tryMergeBeltOntoEdge({
        sourceNodeId: fromNode.id,
        sourceHandle: fromHandle.id,
        targetEdgeId: bestMatch.edgeId,
        dropPoint: bestMatch.point,
        splitRatio: bestMatch.splitRatio,
        junctionRotation: bestMatch.rotation,
        sideHandleId,
      });
    },
    [isVisitor, rfStoreApi, screenToFlowPosition],
  );

  const handleDragOver = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      if (isVisitor) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
    },
    [isVisitor],
  );

  const handleDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      if (isVisitor) {
        toast.warning('只读观摩模式禁止部署设施');
        return;
      }

      const position = screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      });

      const buildingId = event.dataTransfer.getData(
        DRAG_BUILDING_MIME,
      ) as BuildingId;
      if (buildingId && BUILDINGS_BY_ID[buildingId]) {
        tryPlaceBuilding(buildingId, position);
        return;
      }

      const blueprintTplId = event.dataTransfer.getData(DRAG_BLUEPRINT_MIME);
      if (blueprintTplId) {
        const bp = useGraphStore
          .getState()
          .savedBlueprints.find((b) => b.templateId === blueprintTplId);
        if (bp) {
          tryPlaceBlueprint(bp, position);
        }
      }
    },
    [isVisitor, screenToFlowPosition],
  );

  const handleContextMenuCapture = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      lastContextPointRef.current = { x: event.clientX, y: event.clientY };
    },
    [],
  );

  const handleDragLayoutStart = useCallback(() => {
    multiSelectPointerRef.current = false;
    if (isVisitor) return;
    const state = useGraphStore.getState();
    const snapshot = state.captureLayoutSnapshot();
    dragStartSnapshotRef.current = snapshot
      ? { boardId: state.activeBoardId, snapshot }
      : null;
  }, [isVisitor]);

  const handleDragLayoutStop = useCallback(() => {
    const prevEntry = dragStartSnapshotRef.current;
    dragStartSnapshotRef.current = null;
    if (isVisitor || !prevEntry) return;

    const state = useGraphStore.getState();
    if (prevEntry.boardId !== state.activeBoardId) return;
    const currGraph = state.graphs[state.activeBoardId];
    if (!currGraph) return;

    const prevById = new Map(
      prevEntry.snapshot.nodes.map((n) => [n.id, n.position]),
    );
    const moved = currGraph.nodes.some((n) => {
      const prev = prevById.get(n.id);
      if (!prev) return false;
      return Math.hypot(n.position.x - prev.x, n.position.y - prev.y) >= 1;
    });

    if (moved) {
      state.pushLayoutSnapshot(prevEntry.snapshot);
    }
  }, [isVisitor]);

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
        void fitView({ padding: 0.18, duration: 220 });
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
        const maxTier = getMaxBeltTier(
          useRuntimeStore.getState().global.unlockedTechIds,
        );
        if (tier <= maxTier) {
          event.preventDefault();
          usePreferencesStore.getState().setActiveBeltTier(tier);
          toast.info(`已切换铺设传送带：${BELT_SPECS[tier].name}`, {
            description: `运力 ${BELT_SPECS[tier].ratePerMin}/m`,
          });
        }
        return;
      }

      if (event.key !== 'r' && event.key !== 'R') return;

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
  }, [confirm, fitView, isVisitor, zoomIn, zoomOut]);

  const canvasContextItems = useMemo<AppMenuEntry[]>(() => {
    if (isVisitor) {
      return [
        { type: 'label', id: 'ctx-ro', label: 'VISITOR // 只读观摩画布' },
        {
          id: 'ctx-fit',
          label: '自适应居中视口',
          icon: <Maximize2 className="h-3.5 w-3.5" />,
          shortcut: 'F',
          onSelect: () => void fitView({ padding: 0.16, duration: 200 }),
        },
      ];
    }

    const isGasGiant =
      activeBoard?.planetKind === 'gas_giant' ||
      activeBoardId === GAS_GIANT_BOARD_ID;
    const unlocked = getUnlockedBuildings(unlockedTechIds);
    const quickCandidates: BuildingId[] = isGasGiant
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
        onSelect: () => void fitView({ padding: 0.16, duration: 200 }),
      },
      {
        id: 'ctx-clear',
        label: '拆除所有自建设施',
        icon: <Trash2 className="h-3.5 w-3.5" />,
        danger: true,
        onSelect: () => {
          void confirm({
            title: 'CLEAR BUILDINGS',
            subtitle: '拆除当前画布自建设施',
            tone: 'danger',
            confirmText: '确认拆除并退还建材',
            message:
              '将拆除当前画布上的所有自建生产/物流节点与连线（保留天然矿脉与着陆舱），建造消耗的建材全额退还。',
          }).then((ok) => {
            if (ok) {
              clearBoardWithRefund();
              toast.warning('已拆除当前画布自建设施并退还建材');
            }
          });
        },
      },
    ];
  }, [
    activeBoard?.planetKind,
    activeBoardId,
    confirm,
    fitView,
    isVisitor,
    screenToFlowPosition,
    unlockedTechIds,
  ]);

  return (
    <AppContextMenu items={canvasContextItems}>
      <section
        aria-label="CAD 工程画布工作区"
        onDragOver={handleDragOver}
        onDrop={handleDrop}
        onContextMenuCapture={handleContextMenuCapture}
        onPointerDownCapture={(e) => {
          const onNode =
            e.target instanceof Element &&
            e.target.closest('.react-flow__node') !== null;
          multiSelectPointerRef.current =
            onNode && (e.shiftKey || e.metaKey || e.ctrlKey);
        }}
        onPointerUpCapture={() => {
          multiSelectPointerRef.current = false;
        }}
        className={cn('relative flex-1 overflow-hidden bg-base')}
      >
        <CadGridBackdrop />

        <ReactFlow
          key={activeBoardId}
          nodes={nodes}
          edges={edges}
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
                  const removeChanges = changes.filter((c) => c.type === 'remove');
                  const otherChanges = changes.filter((c) => c.type !== 'remove');
                  if (otherChanges.length > 0) {
                    onNodesChange(otherChanges);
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
                  const removeChanges = changes.filter((c) => c.type === 'remove');
                  const otherChanges = changes.filter((c) => c.type !== 'remove');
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
          }}
          onSelectionDragStart={isVisitor ? undefined : handleDragLayoutStart}
          onSelectionDragStop={isVisitor ? undefined : handleDragLayoutStop}
          onConnect={handleConnect}
          onConnectEnd={handleConnectEnd}
          onPaneClick={() => {
            setSelectedNodeId(null);
            setSelectedEdgeId(null);
          }}
          onNodeClick={(event, node) => {
            if (event.shiftKey || event.metaKey || event.ctrlKey) {
              toggleNodeSelection(node.id);
              multiSelectPointerRef.current = false;
              return;
            }
            setSelectedNodeId(node.id);
          }}
          onEdgeClick={(_event, edge) => setSelectedEdgeId(edge.id)}
          multiSelectionKeyCode={['Shift', 'Meta', 'Control']}
          onMoveEnd={(_event, viewport) => setActiveViewport(viewport)}
          defaultViewport={graph?.viewport ?? STARTER_DEFAULT_VIEWPORT}
          colorMode={resolvedTheme}
          nodesDraggable={!isVisitor}
          nodesConnectable={!isVisitor}
          onlyRenderVisibleElements
          connectionLineType={ConnectionLineType.SmoothStep}
          snapToGrid
          snapGrid={[10, 10]}
          minZoom={0.12}
          maxZoom={2.5}
          deleteKeyCode={null}
          proOptions={{ hideAttribution: true }}
        >
          <ParticleFlowOverlay />
          <CanvasToolbar />
        </ReactFlow>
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
