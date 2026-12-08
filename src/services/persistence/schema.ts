import type { Edge, Node, Viewport } from '@xyflow/react';
import { computeBeltBuildCost, type BeltTier } from '@/data/belts';
import { getBuildingPlacementCost } from '@/data/buildings';
import {
  STARTER_BUILDINGS,
  isBuildingItem,
  type ItemId,
} from '@/data/items';
import { computeSorterBuildCost, type SorterTier } from '@/data/sorters';
import {
  createStarterPlanetWorkspace,
  ensureUnlockedPlanetBoards,
  getSolarSystemPlanetById,
} from '@/data/starterPlanet';
import type { EngineStateSnapshot } from '@/engine/protocol';
import type {
  BlueprintModuleSpec,
  CanvasBoard,
  DysonShellLayerConfig,
  EngineeringEdgeData,
  FactoryNodeData,
} from '@/types';

export const SAVE_APP_ID = 'dsp-studio' as const;
export const CURRENT_SCHEMA_VERSION = 3;

export interface BoardGraphState {
  nodes: Node<FactoryNodeData>[];
  edges: Edge<EngineeringEdgeData>[];
  viewport?: Viewport;
}

export interface WorkspaceSavePayload {
  boards: CanvasBoard[];
  activeBoardId: string;
  graphs: Record<string, BoardGraphState>;
  savedBlueprints?: BlueprintModuleSpec[];
  engineState?: EngineStateSnapshot;
}

export interface SaveEnvelope<TPayload = WorkspaceSavePayload> {
  app: typeof SAVE_APP_ID;
  schemaVersion: number;
  createdAt: number;
  updatedAt: number;
  payload: TPayload;
}

export type MigrationStep = (payload: unknown) => unknown;

function hasLegacyMockNodes(graphs: Record<string, unknown>): boolean {
  for (const g of Object.values(graphs)) {
    if (!g || typeof g !== 'object') continue;
    const nodes = (g as { nodes?: unknown }).nodes;
    if (!Array.isArray(nodes)) continue;
    for (const n of nodes) {
      if (n && typeof n === 'object') {
        const data = (n as { data?: Record<string, unknown> }).data;
        if (data && !('buildingId' in data)) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * Versioned migration hooks: key `v` migrates payload from schemaVersion `v` -> `v + 1`.
 */
export const MIGRATION_PIPELINE: Record<number, MigrationStep> = {
  // v0 -> v1 baseline normalization for pre-v1 draft payloads
  0: (rawPayload: unknown) => {
    const obj = (rawPayload && typeof rawPayload === 'object'
      ? rawPayload
      : {}) as Record<string, unknown>;
    const boards = Array.isArray(obj.boards) ? obj.boards : [];
    const graphs =
      obj.graphs && typeof obj.graphs === 'object' ? obj.graphs : {};
    const firstBoardId =
      boards.length > 0 &&
      typeof (boards[0] as Record<string, unknown>).id === 'string'
        ? ((boards[0] as Record<string, unknown>).id as string)
        : '';
    return {
      boards,
      activeBoardId:
        typeof obj.activeBoardId === 'string' ? obj.activeBoardId : firstBoardId,
      graphs,
      engineState: obj.engineState,
    };
  },

  // v1 -> v2 upgrade: convert legacy mock scaffolds cleanly into V1 starter planet,
  // while preserving valid empty or factory-typed boards.
  1: (rawPayload: unknown) => {
    const obj = (rawPayload && typeof rawPayload === 'object'
      ? rawPayload
      : {}) as Record<string, unknown>;
    const graphs =
      obj.graphs && typeof obj.graphs === 'object'
        ? (obj.graphs as Record<string, unknown>)
        : {};

    if (hasLegacyMockNodes(graphs)) {
      const starter = createStarterPlanetWorkspace();
      return {
        boards: starter.boards,
        activeBoardId: starter.activeBoardId,
        graphs: starter.graphs,
        savedBlueprints: [],
      };
    }

    return {
      boards: Array.isArray(obj.boards) ? obj.boards : [],
      activeBoardId: typeof obj.activeBoardId === 'string' ? obj.activeBoardId : '',
      graphs,
      savedBlueprints: Array.isArray(obj.savedBlueprints) ? obj.savedBlueprints : [],
      engineState: obj.engineState,
    };
  },

  // v2 -> v3 upgrade: migrate legacy raw-material paidCost / blueprint buildCost into
  // manufactured building / belt / sorter item costs, and seed starter buildings once
  // for existing saves whose building bag is empty.
  2: (rawPayload: unknown) => {
    const obj = (rawPayload && typeof rawPayload === 'object'
      ? rawPayload
      : {}) as Record<string, unknown>;

    const addCostMap = (
      acc: Partial<Record<ItemId, number>>,
      cost: Partial<Record<ItemId, number>> | undefined,
    ) => {
      if (!cost) return;
      for (const [k, v] of Object.entries(cost)) {
        if (typeof v === 'number' && v > 0) {
          const id = k as ItemId;
          acc[id] = (acc[id] ?? 0) + v;
        }
      }
    };

    const migrateBlueprintSpec = (rawSpec: unknown): unknown => {
      if (!rawSpec || typeof rawSpec !== 'object') return rawSpec;
      const spec = rawSpec as BlueprintModuleSpec;
      if (!Array.isArray(spec.internalNodes) || !Array.isArray(spec.internalEdges)) {
        return rawSpec;
      }
      const nextBuildCost: Partial<Record<ItemId, number>> = {};
      for (const n of spec.internalNodes) {
        if (!n?.data?.buildingId) continue;
        if (n.data.buildingId === 'underground_tunnel' && n.data.tunnelRole === 'exit') {
          continue;
        }
        addCostMap(
          nextBuildCost,
          getBuildingPlacementCost(
            n.data.buildingId,
            Math.max(1, n.data.stackCount || 1),
          ),
        );
      }
      const nextInternalEdges = spec.internalEdges.map((ie) => {
        const beltTier: BeltTier =
          ie.beltTier === 2 || ie.beltTier === 3 ? ie.beltTier : 1;
        const segments =
          typeof ie.billedSegments === 'number' && Number.isFinite(ie.billedSegments)
            ? Math.max(0, Math.floor(ie.billedSegments))
            : ie.paidCost && Object.keys(ie.paidCost).length > 0
              ? 1
              : 0;
        const paidCost =
          segments > 0 ? computeBeltBuildCost(beltTier, segments) : {};
        const sorterTier: SorterTier =
          ie.sorterTier === 2 || ie.sorterTier === 3 || ie.sorterTier === 4
            ? ie.sorterTier
            : 1;
        const sorterCount =
          typeof ie.sorterCount === 'number' && Number.isFinite(ie.sorterCount)
            ? Math.max(0, Math.floor(ie.sorterCount))
            : 0;
        const sorterPaidCost =
          sorterCount > 0 ? computeSorterBuildCost(sorterTier, sorterCount) : {};
        addCostMap(nextBuildCost, paidCost);
        addCostMap(nextBuildCost, sorterPaidCost);
        return {
          ...ie,
          paidCost,
          sorterPaidCost,
        };
      });
      return {
        ...spec,
        internalEdges: nextInternalEdges,
        buildCost: nextBuildCost,
      };
    };

    const rawGraphs =
      obj.graphs && typeof obj.graphs === 'object'
        ? (obj.graphs as Record<string, BoardGraphState>)
        : {};
    const nextGraphs: Record<string, BoardGraphState> = {};
    for (const [boardId, graph] of Object.entries(rawGraphs)) {
      if (!graph || typeof graph !== 'object') continue;
      const nextNodes = Array.isArray(graph.nodes)
        ? graph.nodes.map((node) => {
            if (node?.data?.buildingId === 'blueprint_module' && node.data.blueprint) {
              return {
                ...node,
                data: {
                  ...node.data,
                  blueprint: migrateBlueprintSpec(node.data.blueprint) as BlueprintModuleSpec,
                },
              };
            }
            return node;
          })
        : [];
      const nextEdges = Array.isArray(graph.edges)
        ? graph.edges.map((edge) => {
            const d = edge?.data;
            if (!d || typeof d !== 'object' || d.isVeinCoupling) return edge;
            const beltTier: BeltTier =
              d.beltTier === 2 || d.beltTier === 3 ? d.beltTier : 1;
            const hasPaid = Boolean(d.paidCost && Object.keys(d.paidCost).length > 0);
            const segments =
              typeof d.billedSegments === 'number' && Number.isFinite(d.billedSegments)
                ? Math.max(0, Math.floor(d.billedSegments))
                : hasPaid
                  ? 1
                  : 0;
            const paidCost =
              segments > 0 ? computeBeltBuildCost(beltTier, segments) : {};
            const sorterTier: SorterTier =
              d.sorterTier === 2 || d.sorterTier === 3 || d.sorterTier === 4
                ? d.sorterTier
                : 1;
            const hasSorterPaid = Boolean(
              d.sorterPaidCost && Object.keys(d.sorterPaidCost).length > 0,
            );
            const sorterCount =
              typeof d.sorterCount === 'number' && Number.isFinite(d.sorterCount)
                ? Math.max(0, Math.floor(d.sorterCount))
                : hasSorterPaid
                  ? 1
                  : 0;
            const sorterPaidCost =
              sorterCount > 0 ? computeSorterBuildCost(sorterTier, sorterCount) : {};
            return {
              ...edge,
              data: {
                ...d,
                paidCost,
                sorterPaidCost,
              },
            };
          })
        : [];
      nextGraphs[boardId] = {
        ...graph,
        nodes: nextNodes,
        edges: nextEdges,
      };
    }

    const nextSavedBlueprints = Array.isArray(obj.savedBlueprints)
      ? obj.savedBlueprints.map((bp) => migrateBlueprintSpec(bp))
      : [];

    let nextEngineState = obj.engineState as EngineStateSnapshot | undefined;
    if (nextEngineState && typeof nextEngineState === 'object') {
      const existingWh: Partial<Record<ItemId, number>> = {
        ...(nextEngineState.warehouse ?? {}),
      };
      const hasAnyBuilding = Object.entries(existingWh).some(
        ([k, v]) => isBuildingItem(k as ItemId) && typeof v === 'number' && v > 0,
      );
      if (!hasAnyBuilding) {
        for (const [k, qty] of Object.entries(STARTER_BUILDINGS)) {
          if (typeof qty === 'number' && qty > 0) {
            existingWh[k as ItemId] = qty;
          }
        }
        nextEngineState = {
          ...nextEngineState,
          warehouse: existingWh,
        };
      }
    }

    return {
      ...obj,
      graphs: nextGraphs,
      savedBlueprints: nextSavedBlueprints,
      ...(nextEngineState ? { engineState: nextEngineState } : {}),
    };
  },
};

export function createSaveEnvelope<TPayload = WorkspaceSavePayload>(
  payload: TPayload,
  createdAt?: number,
): SaveEnvelope<TPayload> {
  const now = Date.now();
  return {
    app: SAVE_APP_ID,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    createdAt: createdAt ?? now,
    updatedAt: now,
    payload,
  };
}

export type ParseEnvelopeResult =
  | {
      ok: true;
      envelope: SaveEnvelope<WorkspaceSavePayload>;
      migratedFrom?: number;
    }
  | {
      ok: false;
      error: string;
    };

function isValidBoardGraph(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  return Array.isArray(candidate.nodes) && Array.isArray(candidate.edges);
}

function isValidPayload(value: unknown): value is WorkspaceSavePayload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  if (!Array.isArray(candidate.boards) || candidate.boards.length === 0) {
    return false;
  }
  if (typeof candidate.activeBoardId !== 'string') return false;
  if (
    !candidate.graphs ||
    typeof candidate.graphs !== 'object' ||
    Array.isArray(candidate.graphs)
  ) {
    return false;
  }

  const graphsRecord = candidate.graphs as Record<string, unknown>;
  let hasValidBoardGraph = false;

  for (const rawBoard of candidate.boards) {
    if (!rawBoard || typeof rawBoard !== 'object' || Array.isArray(rawBoard)) {
      return false;
    }
    const boardId = (rawBoard as Record<string, unknown>).id;
    if (typeof boardId !== 'string' || boardId.trim().length === 0) {
      return false;
    }
    const boardGraph = graphsRecord[boardId];
    if (boardGraph !== undefined) {
      if (!isValidBoardGraph(boardGraph)) {
        return false;
      }
      hasValidBoardGraph = true;
    }
  }

  const activeGraph = graphsRecord[candidate.activeBoardId];
  if (activeGraph !== undefined) {
    if (!isValidBoardGraph(activeGraph)) {
      return false;
    }
    hasValidBoardGraph = true;
  }

  return hasValidBoardGraph;
}

export function migrateAndValidateEnvelope(
  raw: unknown,
  migrations: Record<number, MigrationStep> = MIGRATION_PIPELINE,
): ParseEnvelopeResult {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: '存档结构无效：顶层必须为 JSON 对象。' };
  }

  const record = raw as Record<string, unknown>;
  if (record.app !== SAVE_APP_ID) {
    return {
      ok: false,
      error: `不支持的存档来源标识：期望 "${SAVE_APP_ID}"。`,
    };
  }

  const version = record.schemaVersion;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0) {
    return { ok: false, error: '存档缺少有效的整型 schemaVersion 字段。' };
  }

  if (version > CURRENT_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `存档版本 v${version} 高于当前程序支持版本 v${CURRENT_SCHEMA_VERSION}，请升级应用后再加载。`,
    };
  }

  let currentVersion = version;
  let workingPayload: unknown = record.payload;

  while (currentVersion < CURRENT_SCHEMA_VERSION) {
    const step = migrations[currentVersion];
    if (!step) {
      return {
        ok: false,
        error: `缺少从 v${currentVersion} 到 v${currentVersion + 1} 的版本迁移器。`,
      };
    }
    try {
      workingPayload = step(workingPayload);
      currentVersion += 1;
    } catch (err) {
      return {
        ok: false,
        error: `存档迁移失败 (v${currentVersion} -> v${currentVersion + 1}): ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  if (!isValidPayload(workingPayload)) {
    return {
      ok: false,
      error: '存档 payload 结构校验失败：缺少有效的 boards 或 graphs 字段。',
    };
  }

  const normalizedPayload = normalizeV5WorkspacePayload(workingPayload);

  const now = Date.now();
  const createdAt =
    typeof record.createdAt === 'number' && Number.isFinite(record.createdAt)
      ? record.createdAt
      : now;
  const updatedAt =
    typeof record.updatedAt === 'number' && Number.isFinite(record.updatedAt)
      ? record.updatedAt
      : now;

  return {
    ok: true,
    migratedFrom: version < CURRENT_SCHEMA_VERSION ? version : undefined,
    envelope: {
      app: SAVE_APP_ID,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      createdAt,
      updatedAt,
      payload: normalizedPayload,
    },
  };
}

function normalizeDysonLayersForSave(
  rawLayers: readonly DysonShellLayerConfig[] | undefined,
  legacyStructurePoints: number,
  legacyCellSails: number,
): DysonShellLayerConfig[] {
  const defaults: DysonShellLayerConfig[] = [
    {
      layerIndex: 1,
      enabled: true,
      orbitRadiusAu: 1.0,
      inclinationDeg: 12,
      targetStructurePoints: 2000,
      structurePoints: Math.max(0, legacyStructurePoints),
      cellPoints: Math.max(0, legacyCellSails),
    },
    {
      layerIndex: 2,
      enabled: false,
      orbitRadiusAu: 1.35,
      inclinationDeg: -28,
      targetStructurePoints: 4000,
      structurePoints: 0,
      cellPoints: 0,
    },
    {
      layerIndex: 3,
      enabled: false,
      orbitRadiusAu: 1.75,
      inclinationDeg: 45,
      targetStructurePoints: 6000,
      structurePoints: 0,
      cellPoints: 0,
    },
    {
      layerIndex: 4,
      enabled: false,
      orbitRadiusAu: 2.2,
      inclinationDeg: -60,
      targetStructurePoints: 10000,
      structurePoints: 0,
      cellPoints: 0,
    },
  ];
  if (!Array.isArray(rawLayers) || rawLayers.length === 0) {
    return defaults;
  }
  const byIdx = new Map<number, DysonShellLayerConfig>();
  for (const l of rawLayers) {
    if (
      l &&
      (l.layerIndex === 1 ||
        l.layerIndex === 2 ||
        l.layerIndex === 3 ||
        l.layerIndex === 4)
    ) {
      byIdx.set(l.layerIndex, l);
    }
  }
  return defaults.map((def) => {
    const incoming = byIdx.get(def.layerIndex);
    if (!incoming) return def;
    return {
      layerIndex: def.layerIndex,
      enabled: def.layerIndex === 1 ? true : Boolean(incoming.enabled),
      orbitRadiusAu:
        typeof incoming.orbitRadiusAu === 'number' &&
        Number.isFinite(incoming.orbitRadiusAu)
          ? Math.max(0.5, Math.min(4, incoming.orbitRadiusAu))
          : def.orbitRadiusAu,
      inclinationDeg:
        typeof incoming.inclinationDeg === 'number' &&
        Number.isFinite(incoming.inclinationDeg)
          ? Math.max(-90, Math.min(90, incoming.inclinationDeg))
          : def.inclinationDeg,
      targetStructurePoints:
        typeof incoming.targetStructurePoints === 'number' &&
        Number.isFinite(incoming.targetStructurePoints)
          ? Math.max(100, Math.floor(incoming.targetStructurePoints))
          : def.targetStructurePoints,
      structurePoints:
        typeof incoming.structurePoints === 'number' &&
        Number.isFinite(incoming.structurePoints)
          ? Math.max(0, incoming.structurePoints)
          : def.structurePoints,
      cellPoints:
        typeof incoming.cellPoints === 'number' &&
        Number.isFinite(incoming.cellPoints)
          ? Math.max(0, incoming.cellPoints)
          : def.cellPoints,
    };
  });
}

function normalizeV5WorkspacePayload(
  payload: WorkspaceSavePayload,
): WorkspaceSavePayload {
  // 1. Backfill V5 starSystem / planetSlot metadata on known solar system boards
  let boards: CanvasBoard[] = payload.boards.map((b) => {
    const tpl = getSolarSystemPlanetById(b.id);
    if (!tpl) return b;
    const needsBackfill =
      b.starSystem !== tpl.starSystem ||
      b.planetSlot !== tpl.slot ||
      b.planetKind !== tpl.planetKind ||
      b.solarMultiplier !== tpl.solarMultiplier;
    if (!needsBackfill) return b;
    return {
      ...b,
      planetSlot: tpl.slot,
      planetKind: tpl.planetKind,
      solarMultiplier: tpl.solarMultiplier,
      starSystem: tpl.starSystem,
    };
  });

  // 2. Normalize V5 node fields across all board graphs
  let graphs: Record<string, BoardGraphState> = {};
  for (const [boardId, graph] of Object.entries(payload.graphs)) {
    graphs[boardId] = {
      ...graph,
      nodes: graph.nodes.map((node) => {
        const data = node.data;
        if (!data || typeof data !== 'object') return node;
        let nextData = data;
        let changed = false;

        if (
          data.proliferatorMode !== undefined &&
          data.proliferatorMode !== 'extra' &&
          data.proliferatorMode !== 'speedup'
        ) {
          nextData = { ...nextData };
          delete nextData.proliferatorMode;
          changed = true;
        }
        if (
          data.splitterInputPriority !== undefined &&
          data.splitterInputPriority !== 'balanced' &&
          data.splitterInputPriority !== 'top_priority' &&
          data.splitterInputPriority !== 'bottom_priority'
        ) {
          nextData = { ...nextData };
          delete nextData.splitterInputPriority;
          changed = true;
        }
        if (
          data.buildingId === 'storage_mk1' ||
          data.buildingId === 'storage_mk2'
        ) {
          if (data.botCount !== undefined) {
            const clamped = Math.max(
              0,
              Math.min(10, Math.floor(Number(data.botCount) || 0)),
            );
            if (clamped !== data.botCount) {
              nextData = { ...nextData, botCount: clamped };
              changed = true;
            }
          }
        } else if (data.botCount !== undefined) {
          nextData = { ...nextData };
          delete nextData.botCount;
          changed = true;
        }
        if (data.buildingId === 'interstellar_logistics_station') {
          if (data.warperCount !== undefined) {
            const clamped = Math.max(
              0,
              Math.min(200, Math.floor(Number(data.warperCount) || 0)),
            );
            if (clamped !== data.warperCount) {
              nextData = { ...nextData, warperCount: clamped };
              changed = true;
            }
          }
        } else if (data.warperCount !== undefined) {
          nextData = { ...nextData };
          delete nextData.warperCount;
          changed = true;
        }

        if (data.buildingId === 'miner_mk2' && data.minerOverclockRatio !== undefined) {
          const clamped = Math.max(
            1,
            Math.min(3, Number(data.minerOverclockRatio) || 1),
          );
          if (clamped !== data.minerOverclockRatio) {
            nextData = { ...nextData, minerOverclockRatio: clamped };
            changed = true;
          }
        }
        if (
          data.minLoadPercent !== undefined &&
          data.minLoadPercent !== 10 &&
          data.minLoadPercent !== 25 &&
          data.minLoadPercent !== 50 &&
          data.minLoadPercent !== 100
        ) {
          nextData = { ...nextData, minLoadPercent: 10 };
          changed = true;
        }
        if (
          data.monitorCondition !== undefined &&
          data.monitorCondition !== 'below' &&
          data.monitorCondition !== 'above' &&
          data.monitorCondition !== 'blocked'
        ) {
          nextData = { ...nextData, monitorCondition: 'below' };
          changed = true;
        }
        if (
          data.boxLogisticsMode !== undefined &&
          data.boxLogisticsMode !== 'none' &&
          data.boxLogisticsMode !== 'supply' &&
          data.boxLogisticsMode !== 'demand'
        ) {
          nextData = { ...nextData, boxLogisticsMode: 'none' };
          changed = true;
        }

        return changed ? { ...node, data: nextData } : node;
      }),
      edges: graph.edges.map((edge) => {
        const data = edge.data;
        if (!data || typeof data !== 'object') return edge;
        if (
          data.sorterTier !== undefined &&
          data.sorterTier !== 1 &&
          data.sorterTier !== 2 &&
          data.sorterTier !== 3 &&
          data.sorterTier !== 4
        ) {
          const nextEdgeData = { ...data };
          delete nextEdgeData.sorterTier;
          return { ...edge, data: nextEdgeData };
        }
        return edge;
      }),
    };
  }

  // 3. For solar-system saves, ensure newly unlocked V5 planet boards (slots 2..6) exist
  const isSolarSystemSave = boards.some(
    (b) => getSolarSystemPlanetById(b.id) !== undefined,
  );
  if (isSolarSystemSave && payload.engineState?.unlockedTechIds) {
    const ensured = ensureUnlockedPlanetBoards(
      boards,
      graphs,
      payload.engineState.unlockedTechIds,
    );
    boards = ensured.boards;
    graphs = ensured.graphs;
  }

  // 4. Backfill V5 fields on engineState (preserving researchQueue undefined on legacy saves)
  let engineState = payload.engineState;
  if (engineState) {
    const cleanInfiniteLevels: Partial<Record<string, number>> = {};
    if (
      engineState.infiniteTechLevels &&
      typeof engineState.infiniteTechLevels === 'object'
    ) {
      for (const [k, v] of Object.entries(engineState.infiniteTechLevels)) {
        if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
          cleanInfiniteLevels[k] = Math.floor(v);
        }
      }
    }

    const cleanBackpackQuotas: Partial<Record<string, number>> = {};
    if (
      engineState.backpackQuotas &&
      typeof engineState.backpackQuotas === 'object'
    ) {
      for (const [k, v] of Object.entries(engineState.backpackQuotas)) {
        if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
          cleanBackpackQuotas[k] = Math.floor(v);
        }
      }
    }

    const totalUniverseMatrixUploaded =
      typeof engineState.totalUniverseMatrixUploaded === 'number' &&
      Number.isFinite(engineState.totalUniverseMatrixUploaded) &&
      engineState.totalUniverseMatrixUploaded > 0
        ? engineState.totalUniverseMatrixUploaded
        : 0;

    const dysonLuminosityMultiplier =
      typeof engineState.dysonLuminosityMultiplier === 'number' &&
      Number.isFinite(engineState.dysonLuminosityMultiplier)
        ? Math.max(1, Math.min(2.4, engineState.dysonLuminosityMultiplier))
        : 1;

    const dysonLayers = normalizeDysonLayersForSave(
      engineState.dysonLayers,
      typeof engineState.dysonStructurePoints === 'number'
        ? engineState.dysonStructurePoints
        : 0,
      typeof engineState.dysonCellSails === 'number'
        ? engineState.dysonCellSails
        : 0,
    );

    engineState = {
      ...engineState,
      infiniteTechLevels: cleanInfiniteLevels as EngineStateSnapshot['infiniteTechLevels'],
      totalUniverseMatrixUploaded,
      backpackQuotas: cleanBackpackQuotas as EngineStateSnapshot['backpackQuotas'],
      dysonLuminosityMultiplier,
      dysonLayers,
    };
  }

  return {
    ...payload,
    boards,
    graphs,
    ...(engineState ? { engineState } : {}),
  };
}
