import {
  ConnectionLineType,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useViewport,
  type Connection,
  type EdgeTypes,
  type NodeTypes,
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
  CanvasToolbar,
  EngineeringEdge,
  FactoryNode,
  ParticleFlowOverlay,
  stepNodeRotation,
} from '@/canvas';
import {
  AppContextMenu,
  toast,
  useConfirm,
  type AppMenuEntry,
} from '@/components/ui';
import { BUILDINGS_BY_ID, type BuildingId } from '@/data/buildings';
import { getNodePorts } from '@/data/ports';
import {
  STARTER_DEFAULT_VIEWPORT,
  isFixedTerrainBuilding,
} from '@/data/starterPlanet';
import { getUnlockedBuildings } from '@/data/techTree';
import { cn } from '@/lib/cn';
import {
  clearBoardWithRefund,
  tryPlaceBlueprint,
  tryPlaceBuilding,
} from '@/services/factoryActions';
import {
  useAuthStore,
  useGraphStore,
  usePreferencesStore,
  useRuntimeStore,
} from '@/stores';
import { DRAG_BLUEPRINT_MIME, DRAG_BUILDING_MIME } from './LeftPaletteSidebar';

const NODE_TYPES: NodeTypes = {
  factoryNode: FactoryNode,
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
  const confirm = useConfirm();
  const lastContextPointRef = useRef<{ x: number; y: number }>({ x: 320, y: 200 });
  const multiSelectPointerRef = useRef(false);

  const resolvedTheme = usePreferencesStore((s) => s.resolvedTheme);
  const isVisitor = useAuthStore((s) => s.visitorMode.active);
  const unlockedTechIds = useRuntimeStore((s) => s.global.unlockedTechIds);

  const activeBoardId = useGraphStore((s) => s.activeBoardId);
  const graph = useGraphStore((s) => s.graphs[s.activeBoardId]);
  const onNodesChange = useGraphStore((s) => s.onNodesChange);
  const onEdgesChange = useGraphStore((s) => s.onEdgesChange);
  const onConnectStore = useGraphStore((s) => s.onConnect);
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
      if (isVisitor) {
        toast.warning('只读观摩模式禁止修改传送带');
        return;
      }
      const res = onConnectStore(connection);
      if (!res.ok && res.reason) {
        toast.warning('传送带连接被拒绝', { description: res.reason });
      }
    },
    [isVisitor, onConnectStore],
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

  // Keyboard shortcut: press R (clockwise) / Shift+R (counter-clockwise) to rotate selected nodes
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isVisitor) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key !== 'r' && event.key !== 'R') return;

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
      const delta: 90 | -90 = event.shiftKey ? -90 : 90;
      for (const node of rotatable) {
        state.updateNodeData(node.id, {
          rotation: stepNodeRotation(node.data.rotation, delta),
        });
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

    const unlocked = getUnlockedBuildings(unlockedTechIds);
    const quickAvailable = QUICK_ADD_BUILDINGS.filter((id) => unlocked.has(id));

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
  }, [confirm, fitView, isVisitor, screenToFlowPosition, unlockedTechIds]);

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
                  onNodesChange(changes);
                }
          }
          onEdgesChange={isVisitor ? (changes) => {
            const selectOnly = changes.filter((c) => c.type === 'select');
            if (selectOnly.length > 0) onEdgesChange(selectOnly);
          } : onEdgesChange}
          onConnect={handleConnect}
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
