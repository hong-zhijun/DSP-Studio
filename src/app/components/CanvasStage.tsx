import {
  ConnectionLineType,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useStoreApi,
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
  stepNodeRotation,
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
import { getNodePorts } from '@/data/ports';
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
  tryConnectBelt,
  tryCopySelectedNodes,
  tryDuplicateNode,
  tryMergeBeltOntoEdge,
  tryPasteCopiedNodes,
  tryPlaceBlueprint,
  tryPlaceBuilding,
  tryRedoGraphAction,
  tryUndoGraphAction,
} from '@/services/factoryActions';
import {
  useAuthStore,
  useGraphStore,
  usePreferencesStore,
  useRuntimeStore,
} from '@/stores';
import type { GraphHistorySnapshot } from '@/stores/useGraphStore';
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

function CanvasStageInner() {
  const { screenToFlowPosition, fitView } = useReactFlow();
  const rfStoreApi = useStoreApi();
  const confirm = useConfirm();
  const lastContextPointRef = useRef<{ x: number; y: number }>({ x: 320, y: 200 });
  const multiSelectPointerRef = useRef(false);
  const dragStartSnapshotRef = useRef<GraphHistorySnapshot | null>(null);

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
        isFixedTerrainBuilding(n.data.buildingId) && n.draggable !== false
          ? { ...n, draggable: false }
          : n,
      ),
    [rawNodes],
  );
  const edges = graph?.edges ?? EMPTY_EDGES;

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
        if (edgeData?.isVeinCoupling || edgeData?.isUnderground) continue;

        const srcInt = nodeLookup.get(edge.source);
        const tgtInt = nodeLookup.get(edge.target);
        if (!srcInt || !tgtInt) continue;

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
    if (isVisitor) return;
    dragStartSnapshotRef.current = useGraphStore
      .getState()
      .captureLayoutSnapshot();
  }, [isVisitor]);

  const handleDragLayoutStop = useCallback(() => {
    const prevSnap = dragStartSnapshotRef.current;
    dragStartSnapshotRef.current = null;
    if (isVisitor || !prevSnap) return;

    const state = useGraphStore.getState();
    const currGraph = state.graphs[state.activeBoardId];
    if (!currGraph) return;

    const prevById = new Map(prevSnap.nodes.map((n) => [n.id, n.position]));
    const moved = currGraph.nodes.some((n) => {
      const prev = prevById.get(n.id);
      if (!prev) return false;
      return Math.hypot(n.position.x - prev.x, n.position.y - prev.y) >= 1;
    });

    if (moved) {
      state.pushLayoutSnapshot(prevSnap);
    }
  }, [isVisitor]);

  // Keyboard shortcuts:
  // - Ctrl/Cmd+Z: undo canvas layout move/rotate
  // - Ctrl/Cmd+Y / Ctrl/Cmd+Shift+Z: redo canvas layout move/rotate
  // - Ctrl/Cmd+C / Ctrl/Cmd+V: copy & paste selected nodes (with internal edges)
  // - Ctrl/Cmd+D: duplicate selected node
  // - R / Shift+R: rotate selected nodes 90°
  // - 1 / 2 / 3: switch active conveyor belt tier (Mk.I / Mk.II / Mk.III)
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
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
      if (document.querySelector('[role="dialog"]')) return;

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
          if (isVisitor) return;
          event.preventDefault();
          tryPasteCopiedNodes();
          return;
        }
        if (lower === 'd') {
          if (isVisitor) return;
          const selId = useGraphStore.getState().selectedNodeId;
          if (selId) {
            event.preventDefault();
            tryDuplicateNode(selId);
          }
          return;
        }
        return;
      }

      if (isVisitor) return;
      if (event.altKey) return;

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
      state.pushHistorySnapshot();
      const delta: 90 | -90 = event.shiftKey ? -90 : 90;
      for (const node of rotatable) {
        state.updateNodeData(
          node.id,
          {
            rotation: stepNodeRotation(node.data.rotation, delta),
          },
          { skipHistory: true },
        );
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isVisitor]);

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
          deleteKeyCode={isVisitor ? null : ['Delete', 'Backspace']}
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
