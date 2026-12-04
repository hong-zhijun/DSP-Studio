import {
  addEdge,
  applyEdgeChanges,
  applyNodeChanges,
  type Connection,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
  type Viewport,
} from '@xyflow/react';
import { create } from 'zustand';
import type { BeltTier } from '@/data/belts';
import {
  BUILDINGS_BY_ID,
  type BuildingId,
  type MaterialCost,
} from '@/data/buildings';
import {
  BUILDING_MATERIAL_IDS,
  type BuildingMaterialId,
  type MaterialPool,
} from '@/data/items';
import { getNodePorts, validateConnection } from '@/data/ports';
import { getDefaultRecipeForBuilding } from '@/data/recipes';
import {
  createExpansionPlanetGraph,
  createStarterPlanetWorkspace,
  isFixedTerrainBuilding,
  normalizeTerrainBoardGraph,
} from '@/data/starterPlanet';
import type {
  EngineEdgeDescriptor,
  EngineGraphSnapshot,
  EngineNodeDescriptor,
  EngineStateSnapshot,
  GlobalTelemetryMetrics,
} from '@/engine/protocol';
import type {
  BoardGraphState,
  WorkspaceSavePayload,
} from '@/services/persistence';
import type {
  BlueprintInternalEdge,
  BlueprintInternalNode,
  BlueprintModuleSpec,
  BlueprintPortMapping,
  CanvasBoard,
  EngineeringEdgeData,
  FactoryNodeData,
  SaveSummary,
} from '@/types';

let idCounter = 100;
function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter}`;
}

export function canAffordMaterialCost(
  pool: MaterialPool,
  cost: MaterialCost,
  multiplier = 1,
): { ok: boolean; missing: Partial<Record<BuildingMaterialId, number>> } {
  const missing: Partial<Record<BuildingMaterialId, number>> = {};
  let ok = true;
  for (const key of BUILDING_MATERIAL_IDS) {
    const need = (cost[key] ?? 0) * multiplier;
    if (need > 0 && (pool[key] ?? 0) < need) {
      ok = false;
      missing[key] = need - (pool[key] ?? 0);
    }
  }
  return { ok, missing };
}

export function negateMaterialCost(
  cost: MaterialCost,
  multiplier = 1,
): Partial<Record<BuildingMaterialId, number>> {
  const deltas: Partial<Record<BuildingMaterialId, number>> = {};
  for (const key of BUILDING_MATERIAL_IDS) {
    const amt = (cost[key] ?? 0) * multiplier;
    if (amt > 0) deltas[key] = -amt;
  }
  return deltas;
}

export function scaleMaterialCost(
  cost: MaterialCost,
  multiplier = 1,
): Partial<Record<BuildingMaterialId, number>> {
  const deltas: Partial<Record<BuildingMaterialId, number>> = {};
  for (const key of BUILDING_MATERIAL_IDS) {
    const amt = (cost[key] ?? 0) * multiplier;
    if (amt > 0) deltas[key] = amt;
  }
  return deltas;
}

export function computeNodeTotalBuildCost(data: FactoryNodeData): MaterialCost {
  if (data.buildingId === 'blueprint_module' && data.blueprint) {
    return data.blueprint.buildCost;
  }
  const def = BUILDINGS_BY_ID[data.buildingId];
  if (!def) return {};
  return scaleMaterialCost(def.buildCost, Math.max(1, data.stackCount || 1));
}

export function computeSaveSummary(
  boards: CanvasBoard[],
  graphs: Record<string, BoardGraphState>,
  global: GlobalTelemetryMetrics,
): SaveSummary {
  let nodeCount = 0;
  for (const g of Object.values(graphs)) {
    nodeCount += g.nodes.length;
  }
  return {
    powerGenMW: Number((global.powerGenKw / 1000).toFixed(2)),
    powerReqMW: Number((global.powerReqKw / 1000).toFixed(2)),
    solarSails: Math.floor(global.dysonSolarSails),
    dysonPowerMW: Number((global.dysonOrbitPowerKw / 1000).toFixed(2)),
    blueRate: Number(global.blueRatePerMin.toFixed(1)),
    redRate: Number(global.redRatePerMin.toFixed(1)),
    techUnlocked: global.unlockedTechIds.length,
    nodeCount,
    boardCount: boards.length,
  };
}

export interface ConnectAttemptResult {
  ok: boolean;
  reason?: string;
}

export interface GraphState {
  boards: CanvasBoard[];
  activeBoardId: string;
  graphs: Record<string, BoardGraphState>;
  savedBlueprints: BlueprintModuleSpec[];
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  createdAt: number;
  lastSavedAt: number | null;
  revision: number;

  // Board actions
  setActiveBoard: (boardId: string) => void;
  addBoard: (name?: string) => CanvasBoard;
  removeBoard: (boardId: string) => void;

  // React Flow topology actions
  onNodesChange: (changes: NodeChange<Node<FactoryNodeData>>[]) => void;
  onEdgesChange: (changes: EdgeChange<Edge<EngineeringEdgeData>>[]) => void;
  onConnect: (connection: Connection) => ConnectAttemptResult;
  setActiveViewport: (viewport: Viewport) => void;

  // Selection actions
  setSelectedNodeId: (nodeId: string | null) => void;
  toggleNodeSelection: (nodeId: string) => void;
  setSelectedEdgeId: (edgeId: string | null) => void;

  // Node & Edge CRUD
  addBuildingNode: (
    buildingId: BuildingId,
    position?: { x: number; y: number },
  ) => Node<FactoryNodeData>;
  addBlueprintNode: (
    blueprint: BlueprintModuleSpec,
    position?: { x: number; y: number },
  ) => Node<FactoryNodeData>;
  duplicateNode: (nodeId: string) => Node<FactoryNodeData> | null;
  deleteNode: (nodeId: string) => MaterialCost | null;
  deleteEdge: (edgeId: string) => void;
  updateNodeData: (nodeId: string, patch: Partial<FactoryNodeData>) => void;
  updateEdgeBeltTier: (edgeId: string, beltTier: BeltTier) => void;

  // Blueprint packing & unpacking
  packNodesToBlueprint: (
    nodeIds: string[],
    name: string,
    code: string,
  ) => { ok: true; node: Node<FactoryNodeData> } | { ok: false; error: string };
  unpackBlueprintNode: (nodeId: string) => boolean;
  deleteSavedBlueprint: (templateId: string) => void;

  clearActiveBoard: () => MaterialCost;
  resetStarterPlanet: () => void;

  // Persistence & engine sync helpers
  markSaved: (timestamp: number) => void;
  toEngineSnapshot: () => EngineGraphSnapshot;
  toSavePayload: (engineState?: EngineStateSnapshot) => WorkspaceSavePayload;
  hydrateFromSave: (
    payload: WorkspaceSavePayload,
    meta?: { createdAt?: number; updatedAt?: number },
  ) => void;
}

const initial = createStarterPlanetWorkspace();

function findFreeBuildSlot(
  existingNodes: readonly Node<FactoryNodeData>[],
  startX = 400,
  startY = 140,
): { x: number; y: number } {
  const stepX = 280;
  const stepY = 165;
  const padX = 265;
  const padY = 145;

  for (let row = 0; row < 12; row++) {
    for (let col = 0; col < 4; col++) {
      const candidate = {
        x: startX + col * stepX,
        y: startY + row * stepY,
      };
      const overlaps = existingNodes.some(
        (n) =>
          Math.abs(n.position.x - candidate.x) < padX &&
          Math.abs(n.position.y - candidate.y) < padY,
      );
      if (!overlaps) {
        return candidate;
      }
    }
  }

  return {
    x: startX + (existingNodes.length % 4) * stepX,
    y: startY + Math.floor(existingNodes.length / 4) * stepY,
  };
}

export const useGraphStore = create<GraphState>((set, get) => ({
  boards: initial.boards,
  activeBoardId: initial.activeBoardId,
  graphs: initial.graphs,
  savedBlueprints: [],
  selectedNodeId: 'pod-icarus',
  selectedEdgeId: null,
  createdAt: Date.now(),
  lastSavedAt: null,
  revision: 1,

  setActiveBoard: (boardId) => {
    const state = get();
    const targetGraph = state.graphs[boardId];
    if (!targetGraph) return;
    const normalized = normalizeTerrainBoardGraph(targetGraph);
    set((s) => ({
      activeBoardId: boardId,
      selectedNodeId: null,
      selectedEdgeId: null,
      graphs:
        normalized === targetGraph
          ? s.graphs
          : {
              ...s.graphs,
              [boardId]: normalized,
            },
    }));
  },

  addBoard: (name) => {
    const state = get();
    const index = state.boards.length + 1;
    const code = String(index).padStart(2, '0');
    const board: CanvasBoard = {
      id: nextId('board'),
      code,
      name: name ?? `扩展行星 #${code}`,
      createdAt: Date.now(),
    };
    const expansionGraph = createExpansionPlanetGraph(board.id, index);
    set((s) => ({
      boards: [...s.boards, board],
      activeBoardId: board.id,
      graphs: {
        ...s.graphs,
        [board.id]: expansionGraph,
      },
      selectedNodeId: null,
      selectedEdgeId: null,
      revision: s.revision + 1,
    }));
    return board;
  },

  removeBoard: (boardId) => {
    const state = get();
    if (state.boards.length <= 1) return;
    const remaining = state.boards.filter((b) => b.id !== boardId);
    const nextGraphs = { ...state.graphs };
    delete nextGraphs[boardId];
    const nextActive =
      state.activeBoardId === boardId ? remaining[0].id : state.activeBoardId;
    set({
      boards: remaining,
      activeBoardId: nextActive,
      graphs: nextGraphs,
      selectedNodeId: null,
      selectedEdgeId: null,
      revision: state.revision + 1,
    });
  },

  onNodesChange: (changes) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) return;

    // Protect fixed terrain nodes (ore_vein, landing_pod) from removal and position dragging
    const safeChanges = changes.filter((c) => {
      if (c.type === 'remove') {
        const target = current.nodes.find((n) => n.id === c.id);
        if (!target) return true;
        return BUILDINGS_BY_ID[target.data.buildingId]?.destructible !== false;
      }
      if (c.type === 'position') {
        const target = current.nodes.find((n) => n.id === c.id);
        if (target && isFixedTerrainBuilding(target.data.buildingId)) {
          return false;
        }
      }
      return true;
    });

    if (safeChanges.length === 0) return;

    const nextNodes = applyNodeChanges(safeChanges, current.nodes).map((n) =>
      isFixedTerrainBuilding(n.data.buildingId) && n.draggable !== false
        ? { ...n, draggable: false }
        : n,
    );
    const hasStructuralOrPositionEnd = safeChanges.some(
      (c) =>
        c.type === 'remove' ||
        c.type === 'add' ||
        (c.type === 'position' && !c.dragging),
    );

    const selectedNodes = nextNodes.filter((n) => n.selected);
    const hasSelectChange = safeChanges.some((c) => c.type === 'select');

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: nextNodes,
        },
      },
      selectedNodeId: hasSelectChange
        ? (selectedNodes.length === 1 ? selectedNodes[0].id : selectedNodes[0]?.id ?? null)
        : s.selectedNodeId && nextNodes.some((n) => n.id === s.selectedNodeId)
          ? s.selectedNodeId
          : null,
      selectedEdgeId: hasSelectChange && selectedNodes.length > 0 ? null : s.selectedEdgeId,
      revision: hasStructuralOrPositionEnd ? s.revision + 1 : s.revision,
    }));
  },

  onEdgesChange: (changes) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) return;

    const nextEdges = applyEdgeChanges(changes, current.edges);
    const structural = changes.some(
      (c) => c.type === 'remove' || c.type === 'add',
    );
    const hasSelect = changes.some((c) => c.type === 'select');
    const selectedEdge = nextEdges.find((e) => e.selected);

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          edges: nextEdges,
        },
      },
      selectedEdgeId: hasSelect
        ? (selectedEdge?.id ?? null)
        : s.selectedEdgeId && nextEdges.some((e) => e.id === s.selectedEdgeId)
          ? s.selectedEdgeId
          : null,
      selectedNodeId: hasSelect && selectedEdge ? null : s.selectedNodeId,
      revision: structural ? s.revision + 1 : s.revision,
    }));
  },

  onConnect: (connection) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current || !connection.source || !connection.target) {
      return { ok: false, reason: '无效的连接。' };
    }

    const validation = validateConnection(
      {
        source: connection.source,
        sourceHandle: connection.sourceHandle,
        target: connection.target,
        targetHandle: connection.targetHandle,
      },
      current.nodes,
      current.edges,
    );

    if (!validation.valid) {
      return { ok: false, reason: validation.reason };
    }

    const sourceNode = current.nodes.find((n) => n.id === connection.source);
    const srcPorts = sourceNode ? getNodePorts(sourceNode.data).outputs : [];
    const matchedSrcPort = srcPorts.find(
      (p) => p.id === (connection.sourceHandle ?? srcPorts[0]?.id),
    );

    const newEdge: Edge<EngineeringEdgeData> = {
      ...connection,
      id: nextId('edge'),
      source: connection.source,
      sourceHandle: connection.sourceHandle ?? srcPorts[0]?.id ?? 'out-0',
      target: connection.target,
      targetHandle: connection.targetHandle ?? 'in-0',
      type: 'engineering',
      data: {
        beltTier: 1,
        itemId: matchedSrcPort?.itemId,
      },
    };

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          edges: addEdge(newEdge, current.edges),
        },
      },
      revision: s.revision + 1,
    }));

    return { ok: true };
  },

  setActiveViewport: (viewport) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) return;
    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          viewport,
        },
      },
    }));
  },

  setSelectedNodeId: (selectedNodeId) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) {
      set({ selectedNodeId, selectedEdgeId: null });
      return;
    }
    set((s) => ({
      selectedNodeId,
      selectedEdgeId: null,
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: current.nodes.map((n) => ({
            ...n,
            selected: n.id === selectedNodeId,
          })),
          edges: current.edges.map((e) => ({ ...e, selected: false })),
        },
      },
    }));
  },

  toggleNodeSelection: (nodeId) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) return;
    const nextNodes = current.nodes.map((n) =>
      n.id === nodeId ? { ...n, selected: !n.selected } : n,
    );
    const selectedNodes = nextNodes.filter((n) => n.selected);
    set((s) => ({
      selectedNodeId: selectedNodes[selectedNodes.length - 1]?.id ?? null,
      selectedEdgeId: null,
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: nextNodes,
          edges: current.edges.map((e) => ({ ...e, selected: false })),
        },
      },
    }));
  },

  setSelectedEdgeId: (selectedEdgeId) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) {
      set({ selectedEdgeId, selectedNodeId: null });
      return;
    }
    set((s) => ({
      selectedEdgeId,
      selectedNodeId: null,
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: current.nodes.map((n) => ({ ...n, selected: false })),
          edges: current.edges.map((e) => ({
            ...e,
            selected: e.id === selectedEdgeId,
          })),
        },
      },
    }));
  },

  addBuildingNode: (buildingId, position) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId] ?? { nodes: [], edges: [] };
    const def = BUILDINGS_BY_ID[buildingId];
    const seq = String(
      current.nodes.filter((n) => n.data.buildingId === buildingId).length + 1,
    ).padStart(2, '0');

    const pos = position ?? findFreeBuildSlot(current.nodes, 400, 140);

    const defaultRecipe = getDefaultRecipeForBuilding(buildingId);

    const newNode: Node<FactoryNodeData> = {
      id: nextId('node'),
      type: 'factoryNode',
      position: pos,
      selected: true,
      data: {
        buildingId,
        label: `${def.name} #${seq}`,
        enabled: true,
        stackCount: 1,
        ...(defaultRecipe ? { recipeId: defaultRecipe } : {}),
        ...(buildingId === 'matrix_lab' ? { labMode: 'craft' as const } : {}),
        ...(buildingId === 'splitter'
          ? { splitterMode: 'even' as const, splitterFilterItem: null }
          : {}),
        ...(buildingId === 'storage_mk1' ? { storageLimitRatio: 1 } : {}),
      },
    };

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: [
            ...current.nodes.map((n) => ({ ...n, selected: false })),
            newNode,
          ],
          edges: current.edges.map((e) => ({ ...e, selected: false })),
        },
      },
      selectedNodeId: newNode.id,
      selectedEdgeId: null,
      revision: s.revision + 1,
    }));

    return newNode;
  },

  addBlueprintNode: (blueprint, position) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId] ?? { nodes: [], edges: [] };
    const pos = position ?? findFreeBuildSlot(current.nodes, 420, 200);

    const newNode: Node<FactoryNodeData> = {
      id: nextId('bp'),
      type: 'factoryNode',
      position: pos,
      selected: true,
      data: {
        buildingId: 'blueprint_module',
        label: blueprint.name,
        enabled: true,
        stackCount: 1,
        blueprint: structuredClone(blueprint),
      },
    };

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: [
            ...current.nodes.map((n) => ({ ...n, selected: false })),
            newNode,
          ],
          edges: current.edges.map((e) => ({ ...e, selected: false })),
        },
      },
      selectedNodeId: newNode.id,
      selectedEdgeId: null,
      revision: s.revision + 1,
    }));

    return newNode;
  },

  duplicateNode: (nodeId) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) return null;
    const original = current.nodes.find((n) => n.id === nodeId);
    if (!original) return null;
    if (
      original.data.buildingId === 'ore_vein' ||
      original.data.buildingId === 'landing_pod'
    ) {
      return null;
    }

    const clone: Node<FactoryNodeData> = {
      ...original,
      id: nextId('node'),
      position: {
        x: original.position.x + 40,
        y: original.position.y + 40,
      },
      selected: true,
      data: {
        ...structuredClone(original.data),
        label: `${original.data.label} (副本)`,
      },
    };

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: [
            ...current.nodes.map((n) => ({ ...n, selected: false })),
            clone,
          ],
          edges: current.edges.map((e) => ({ ...e, selected: false })),
        },
      },
      selectedNodeId: clone.id,
      selectedEdgeId: null,
      revision: s.revision + 1,
    }));

    return clone;
  },

  deleteNode: (nodeId) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) return null;
    const target = current.nodes.find((n) => n.id === nodeId);
    if (!target) return null;
    if (BUILDINGS_BY_ID[target.data.buildingId]?.destructible === false) {
      return null;
    }

    const refund = computeNodeTotalBuildCost(target.data);

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: current.nodes.filter((n) => n.id !== nodeId),
          edges: current.edges.filter(
            (e) => e.source !== nodeId && e.target !== nodeId,
          ),
        },
      },
      selectedNodeId: s.selectedNodeId === nodeId ? null : s.selectedNodeId,
      revision: s.revision + 1,
    }));

    return refund;
  },

  deleteEdge: (edgeId) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) return;

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          edges: current.edges.filter((e) => e.id !== edgeId),
        },
      },
      selectedEdgeId: s.selectedEdgeId === edgeId ? null : s.selectedEdgeId,
      revision: s.revision + 1,
    }));
  },

  updateNodeData: (nodeId, patch) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) return;

    const target = current.nodes.find((n) => n.id === nodeId);
    if (!target) return;

    const nextData: FactoryNodeData = { ...target.data, ...patch };
    const nextPorts = getNodePorts(nextData);
    const validInIds = new Set(nextPorts.inputs.map((p) => p.id));
    const validOutIds = new Set(nextPorts.outputs.map((p) => p.id));

    // Prune edges attached to ports that disappeared after a recipe/mode switch
    const portLayoutChanged =
      patch.recipeId !== undefined || patch.labMode !== undefined;
    const nextEdges = portLayoutChanged
      ? current.edges.filter((e) => {
          if (e.target === nodeId && !validInIds.has(e.targetHandle ?? 'in-0')) {
            return false;
          }
          if (e.source === nodeId && !validOutIds.has(e.sourceHandle ?? 'out-0')) {
            return false;
          }
          return true;
        })
      : current.edges;

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: current.nodes.map((n) =>
            n.id === nodeId ? { ...n, data: nextData } : n,
          ),
          edges: nextEdges,
        },
      },
      revision: s.revision + 1,
    }));
  },

  updateEdgeBeltTier: (edgeId, beltTier) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) return;

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          edges: current.edges.map((e) =>
            e.id === edgeId
              ? { ...e, data: { ...(e.data ?? { beltTier }), beltTier } }
              : e,
          ),
        },
      },
      revision: s.revision + 1,
    }));
  },

  packNodesToBlueprint: (nodeIds, name, code) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) return { ok: false, error: '当前画布不存在。' };

    const selectedSet = new Set(nodeIds);
    const selectedNodes = current.nodes.filter((n) => selectedSet.has(n.id));
    if (selectedNodes.length < 2) {
      return { ok: false, error: '请至少框选 2 个加工或物流节点后再封装子模块。' };
    }

    for (const n of selectedNodes) {
      if (
        n.data.buildingId === 'ore_vein' ||
        n.data.buildingId === 'landing_pod' ||
        n.data.buildingId === 'blueprint_module'
      ) {
        return {
          ok: false,
          error: `无法封装 [${BUILDINGS_BY_ID[n.data.buildingId].code}] ${n.data.label}：仅支持封装常规加工、物流或发电节点。`,
        };
      }
    }

    // Compute bounding box centroid for placement and relative internal coordinates
    const minX = Math.min(...selectedNodes.map((n) => n.position.x));
    const minY = Math.min(...selectedNodes.map((n) => n.position.y));
    const avgX =
      selectedNodes.reduce((acc, n) => acc + n.position.x, 0) /
      selectedNodes.length;
    const avgY =
      selectedNodes.reduce((acc, n) => acc + n.position.y, 0) /
      selectedNodes.length;

    const internalNodes: BlueprintInternalNode[] = selectedNodes.map((n) => ({
      id: n.id,
      position: {
        x: Math.round(n.position.x - minX),
        y: Math.round(n.position.y - minY),
      },
      data: structuredClone(n.data),
    }));

    const internalEdges: BlueprintInternalEdge[] = [];
    const incomingBoundaryEdges: Edge<EngineeringEdgeData>[] = [];
    const outgoingBoundaryEdges: Edge<EngineeringEdgeData>[] = [];
    const unaffectedEdges: Edge<EngineeringEdgeData>[] = [];

    for (const edge of current.edges) {
      const srcIn = selectedSet.has(edge.source);
      const tgtIn = selectedSet.has(edge.target);
      if (srcIn && tgtIn) {
        internalEdges.push({
          id: edge.id,
          source: edge.source,
          sourceHandle: edge.sourceHandle ?? 'out-0',
          target: edge.target,
          targetHandle: edge.targetHandle ?? 'in-0',
          beltTier: edge.data?.beltTier ?? 1,
        });
      } else if (!srcIn && tgtIn) {
        incomingBoundaryEdges.push(edge);
      } else if (srcIn && !tgtIn) {
        outgoingBoundaryEdges.push(edge);
      } else {
        unaffectedEdges.push(edge);
      }
    }

    // Collect exposed external input & output ports (both boundary-connected and open ports on internal nodes)
    const internalTargetOccupied = new Set(
      internalEdges.map((e) => `${e.target}::${e.targetHandle ?? 'in-0'}`),
    );
    const internalSourceOccupied = new Set(
      internalEdges.map((e) => `${e.source}::${e.sourceHandle ?? 'out-0'}`),
    );

    const inputPorts: BlueprintPortMapping[] = [];
    const outputPorts: BlueprintPortMapping[] = [];
    const inputLookup = new Map<string, string>();
    const outputLookup = new Map<string, string>();

    for (const n of selectedNodes) {
      const ports = getNodePorts(n.data);
      for (const p of ports.inputs) {
        const key = `${n.id}::${p.id}`;
        if (!internalTargetOccupied.has(key)) {
          const handleId = `in-${inputPorts.length}`;
          inputPorts.push({
            handleId,
            label: `${p.label}`,
            internalNodeId: n.id,
            internalHandleId: p.id,
            itemId: p.itemId,
          });
          inputLookup.set(key, handleId);
        }
      }
      for (const p of ports.outputs) {
        const key = `${n.id}::${p.id}`;
        if (!internalSourceOccupied.has(key)) {
          const handleId = `out-${outputPorts.length}`;
          outputPorts.push({
            handleId,
            label: `${p.label}`,
            internalNodeId: n.id,
            internalHandleId: p.id,
            itemId: p.itemId,
          });
          outputLookup.set(key, handleId);
        }
      }
    }

    // Sum total build cost & base power
    const buildCost: MaterialCost = {};
    let totalBasePowerKw = 0;
    for (const n of selectedNodes) {
      const def = BUILDINGS_BY_ID[n.data.buildingId];
      totalBasePowerKw += def.powerKw * Math.max(1, n.data.stackCount || 1);
      const nodeCost = computeNodeTotalBuildCost(n.data);
      for (const matId of BUILDING_MATERIAL_IDS) {
        const amt = nodeCost[matId] ?? 0;
        if (amt > 0) {
          buildCost[matId] = (buildCost[matId] ?? 0) + amt;
        }
      }
    }

    const templateId = nextId('bptpl');
    const cleanCode = (code.trim().toUpperCase() || 'MOD').slice(0, 4);
    const cleanName = name.trim() || `子模块 #${state.savedBlueprints.length + 1}`;

    const spec: BlueprintModuleSpec = {
      templateId,
      name: cleanName,
      code: cleanCode,
      internalNodes,
      internalEdges,
      inputPorts,
      outputPorts,
      buildCost,
      totalBasePowerKw,
    };

    const bpNodeId = nextId('bp');
    const bpNode: Node<FactoryNodeData> = {
      id: bpNodeId,
      type: 'factoryNode',
      position: { x: Math.round(avgX), y: Math.round(avgY) },
      selected: true,
      data: {
        buildingId: 'blueprint_module',
        label: cleanName,
        enabled: true,
        stackCount: 1,
        blueprint: spec,
      },
    };

    const rewiredIncoming: Edge<EngineeringEdgeData>[] = [];
    for (const edge of incomingBoundaryEdges) {
      const key = `${edge.target}::${edge.targetHandle ?? 'in-0'}`;
      const mappedHandle = inputLookup.get(key);
      if (mappedHandle) {
        rewiredIncoming.push({
          ...edge,
          target: bpNodeId,
          targetHandle: mappedHandle,
        });
      }
    }

    const rewiredOutgoing: Edge<EngineeringEdgeData>[] = [];
    for (const edge of outgoingBoundaryEdges) {
      const key = `${edge.source}::${edge.sourceHandle ?? 'out-0'}`;
      const mappedHandle = outputLookup.get(key);
      if (mappedHandle) {
        rewiredOutgoing.push({
          ...edge,
          source: bpNodeId,
          sourceHandle: mappedHandle,
        });
      }
    }

    const remainingNodes = current.nodes
      .filter((n) => !selectedSet.has(n.id))
      .map((n) => ({ ...n, selected: false }));

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: [...remainingNodes, bpNode],
          edges: [...unaffectedEdges, ...rewiredIncoming, ...rewiredOutgoing],
        },
      },
      savedBlueprints: [...s.savedBlueprints, structuredClone(spec)],
      selectedNodeId: bpNode.id,
      selectedEdgeId: null,
      revision: s.revision + 1,
    }));

    return { ok: true, node: bpNode };
  },

  unpackBlueprintNode: (nodeId) => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) return false;

    const bpNode = current.nodes.find((n) => n.id === nodeId);
    if (!bpNode || bpNode.data.buildingId !== 'blueprint_module' || !bpNode.data.blueprint) {
      return false;
    }

    const bp = bpNode.data.blueprint;
    const idMap = new Map<string, string>();

    const restoredNodes: Node<FactoryNodeData>[] = bp.internalNodes.map((inner) => {
      const freshId = nextId('node');
      idMap.set(inner.id, freshId);
      return {
        id: freshId,
        type: 'factoryNode',
        position: {
          x: Math.round(bpNode.position.x + inner.position.x),
          y: Math.round(bpNode.position.y + inner.position.y),
        },
        selected: true,
        data: structuredClone(inner.data),
      };
    });

    const restoredInternalEdges: Edge<EngineeringEdgeData>[] = [];
    for (const ie of bp.internalEdges) {
      const src = idMap.get(ie.source);
      const tgt = idMap.get(ie.target);
      if (src && tgt) {
        restoredInternalEdges.push({
          id: nextId('edge'),
          source: src,
          sourceHandle: ie.sourceHandle ?? 'out-0',
          target: tgt,
          targetHandle: ie.targetHandle ?? 'in-0',
          type: 'engineering',
          data: { beltTier: ie.beltTier ?? 1 },
        });
      }
    }

    const rewiredExternalEdges: Edge<EngineeringEdgeData>[] = [];
    for (const edge of current.edges) {
      if (edge.target === nodeId) {
        const port = bp.inputPorts.find(
          (p) => p.handleId === (edge.targetHandle ?? 'in-0'),
        );
        const mappedNode = port ? idMap.get(port.internalNodeId) : undefined;
        if (port && mappedNode) {
          rewiredExternalEdges.push({
            ...edge,
            target: mappedNode,
            targetHandle: port.internalHandleId,
          });
        }
      } else if (edge.source === nodeId) {
        const port = bp.outputPorts.find(
          (p) => p.handleId === (edge.sourceHandle ?? 'out-0'),
        );
        const mappedNode = port ? idMap.get(port.internalNodeId) : undefined;
        if (port && mappedNode) {
          rewiredExternalEdges.push({
            ...edge,
            source: mappedNode,
            sourceHandle: port.internalHandleId,
          });
        }
      } else {
        rewiredExternalEdges.push(edge);
      }
    }

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: [
            ...current.nodes
              .filter((n) => n.id !== nodeId)
              .map((n) => ({ ...n, selected: false })),
            ...restoredNodes,
          ],
          edges: [...rewiredExternalEdges, ...restoredInternalEdges],
        },
      },
      selectedNodeId: restoredNodes[0]?.id ?? null,
      selectedEdgeId: null,
      revision: s.revision + 1,
    }));

    return true;
  },

  deleteSavedBlueprint: (templateId) => {
    set((s) => ({
      savedBlueprints: s.savedBlueprints.filter((b) => b.templateId !== templateId),
      revision: s.revision + 1,
    }));
  },

  clearActiveBoard: () => {
    const state = get();
    const boardId = state.activeBoardId;
    const current = state.graphs[boardId];
    if (!current) return {};

    // Keep indestructible terrain veins & landing pod, refund all destructible buildings
    const keptNodes = current.nodes.filter(
      (n) => BUILDINGS_BY_ID[n.data.buildingId]?.destructible === false,
    );
    const refund: MaterialCost = {};
    for (const n of current.nodes) {
      if (BUILDINGS_BY_ID[n.data.buildingId]?.destructible !== false) {
        const cost = computeNodeTotalBuildCost(n.data);
        for (const matId of BUILDING_MATERIAL_IDS) {
          const amt = cost[matId] ?? 0;
          if (amt > 0) refund[matId] = (refund[matId] ?? 0) + amt;
        }
      }
    }

    set((s) => ({
      graphs: {
        ...s.graphs,
        [boardId]: {
          ...current,
          nodes: keptNodes,
          edges: [],
        },
      },
      selectedNodeId: null,
      selectedEdgeId: null,
      revision: s.revision + 1,
    }));

    return refund;
  },

  resetStarterPlanet: () => {
    const fresh = createStarterPlanetWorkspace();
    set((s) => ({
      boards: fresh.boards,
      activeBoardId: fresh.activeBoardId,
      graphs: fresh.graphs,
      savedBlueprints: [],
      selectedNodeId: 'pod-icarus',
      selectedEdgeId: null,
      revision: s.revision + 1,
    }));
  },

  markSaved: (lastSavedAt) => set({ lastSavedAt }),

  toEngineSnapshot: () => {
    const state = get();
    const nodes: EngineNodeDescriptor[] = [];
    const edges: EngineEdgeDescriptor[] = [];

    for (const [boardId, graph] of Object.entries(state.graphs)) {
      for (const n of graph.nodes) {
        nodes.push({
          id: n.id,
          boardId,
          buildingId: n.data.buildingId,
          enabled: n.data.enabled,
          stackCount: Math.max(1, n.data.stackCount || 1),
          veinResource: n.data.veinResource,
          veinPorts: n.data.veinPorts,
          veinYieldRate: n.data.veinYieldRate,
          recipeId: n.data.recipeId,
          labMode: n.data.labMode,
          splitterMode: n.data.splitterMode,
          splitterFilterItem: n.data.splitterFilterItem,
          storageSyncMaterials: n.data.storageSyncMaterials,
          storageLimitRatio: n.data.storageLimitRatio,
          blueprint: n.data.blueprint,
        });
      }
      for (const e of graph.edges) {
        edges.push({
          id: e.id,
          boardId,
          source: e.source,
          sourceHandle: e.sourceHandle ?? 'out-0',
          target: e.target,
          targetHandle: e.targetHandle ?? 'in-0',
          beltTier: e.data?.beltTier ?? 1,
        });
      }
    }

    return {
      activeBoardId: state.activeBoardId,
      nodes,
      edges,
    };
  },

  toSavePayload: (engineState) => {
    const state = get();
    return {
      boards: state.boards,
      activeBoardId: state.activeBoardId,
      graphs: state.graphs,
      savedBlueprints: state.savedBlueprints,
      engineState,
    };
  },

  hydrateFromSave: (payload, meta) => {
    const normalizedGraphs: Record<string, BoardGraphState> = {};
    for (const [bId, graph] of Object.entries(payload.graphs)) {
      normalizedGraphs[bId] = normalizeTerrainBoardGraph(graph);
    }

    const firstBoardId = payload.boards[0]?.id ?? '';
    const activeBoardId = normalizedGraphs[payload.activeBoardId]
      ? payload.activeBoardId
      : firstBoardId;

    set((s) => ({
      boards: payload.boards,
      activeBoardId,
      graphs: normalizedGraphs,
      savedBlueprints: payload.savedBlueprints ?? [],
      selectedNodeId: null,
      selectedEdgeId: null,
      createdAt: meta?.createdAt ?? s.createdAt,
      lastSavedAt: meta?.updatedAt ?? Date.now(),
      revision: s.revision + 1,
    }));
  },
}));
