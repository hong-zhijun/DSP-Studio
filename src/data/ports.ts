import {
  ITEMS_BY_ID,
  getProliferatorTierForItem,
  isBuildingMaterial,
  isFluidItem,
  isMinableSolidVein,
  isPumpableFluidVein,
  isResearchMatrix,
  isThermalFuel,
  type ItemId,
} from './items';
import type { BuildingId } from './buildings';
import { RECIPES_BY_ID } from './recipes';
import type { FactoryNodeData, PortKind } from '@/types';

export type { PortKind };

export function isVeinCouplingBuildingPair(
  sourceBuildingId?: BuildingId,
  targetBuildingId?: BuildingId,
): boolean {
  return (
    (sourceBuildingId === 'ore_vein' &&
      (targetBuildingId === 'miner_mk1' ||
        targetBuildingId === 'miner_mk2' ||
        targetBuildingId === 'water_pump' ||
        targetBuildingId === 'oil_extractor' ||
        targetBuildingId === 'orbital_collector')) ||
    (sourceBuildingId === 'magma_fissure' &&
      targetBuildingId === 'geothermal_power_plant')
  );
}

export interface NodePortSpec {
  id: string;
  direction: 'in' | 'out';
  label: string;
  kind: PortKind;
  itemId?: ItemId;
}

export interface NodePortsResult {
  inputs: NodePortSpec[];
  outputs: NodePortSpec[];
}

/**
 * Resolves the effective output filter for a storage_mk1 / storage_mk2 / fluid_tank / station handle.
 * For storage_mk1 out-0, falls back to legacy `storageOutFilter` when `portOutFilters['out-0']` is not set.
 */
export function getStoragePortOutFilter(
  data: Pick<FactoryNodeData, 'buildingId' | 'storageOutFilter' | 'portOutFilters'>,
  handleId: string,
): ItemId | null {
  const explicit = data.portOutFilters?.[handleId];
  if (explicit !== undefined) return explicit;
  if (data.buildingId === 'storage_mk1' && handleId === 'out-0') {
    return data.storageOutFilter ?? null;
  }
  return null;
}

const portCacheByKey = new Map<string, NodePortsResult>();
const blueprintPortCache = new WeakMap<
  NonNullable<FactoryNodeData['blueprint']>,
  NodePortsResult
>();

function buildPortFiltersKey(
  filters: FactoryNodeData['portOutFilters'],
): string {
  if (!filters) return '';
  let out = '';
  for (let i = 0; i < 6; i++) {
    const v = filters[`out-${i}`];
    if (v) out += `${i}:${v},`;
  }
  return out;
}

function getNodePortsCacheKey(data: FactoryNodeData): string | null {
  if (data.buildingId === 'blueprint_module') return null;
  return `${data.buildingId}|${data.recipeId ?? ''}|${data.labMode ?? ''}|${data.receiverMode ?? ''}|${data.exchangerMode ?? ''}|${data.tunnelRole ?? ''}|${data.veinPorts ?? ''}|${data.veinResource ?? ''}|${data.splitterFilterItem ?? ''}|${data.storageOutFilter ?? ''}|${buildPortFiltersKey(data.portOutFilters)}`;
}

function computeNodePortsUncached(data: FactoryNodeData): NodePortsResult {
  switch (data.buildingId) {
    case 'ore_vein': {
      const count = Math.max(1, Math.min(3, data.veinPorts ?? 1));
      const res = data.veinResource ?? 'iron_ore';
      const resName = ITEMS_BY_ID[res]?.name ?? res;
      return {
        inputs: [],
        outputs: Array.from({ length: count }, (_, idx) => ({
          id: `out-${idx}`,
          direction: 'out',
          label: `${resName} #${idx + 1}`,
          kind: 'vein',
          itemId: res,
        })),
      };
    }

    case 'magma_fissure':
      return {
        inputs: [],
        outputs: [
          {
            id: 'out-0',
            direction: 'out',
            label: '地热裂口',
            kind: 'vein_geothermal',
          },
        ],
      };

    case 'geothermal_power_plant':
      return {
        inputs: [
          {
            id: 'in-0',
            direction: 'in',
            label: '岩浆裂缝接入',
            kind: 'vein_geothermal',
          },
        ],
        outputs: [],
      };

    case 'landing_pod':
      return {
        inputs: [
          { id: 'in-0', direction: 'in', label: '仓库入库 #1', kind: 'any' },
          { id: 'in-1', direction: 'in', label: '仓库入库 #2', kind: 'any' },
        ],
        outputs: [],
      };

    case 'miner_mk1':
    case 'miner_mk2':
      return {
        inputs: [{ id: 'in-0', direction: 'in', label: '固体矿脉接入', kind: 'vein_solid' }],
        outputs: [{ id: 'out-0', direction: 'out', label: '原矿输出', kind: 'any' }],
      };

    case 'water_pump':
      return {
        inputs: [
          { id: 'in-0', direction: 'in', label: '液态矿海接入', kind: 'vein_water' },
        ],
        outputs: [
          { id: 'out-0', direction: 'out', label: '流体输出', kind: 'fluid' },
        ],
      };

    case 'oil_extractor':
      return {
        inputs: [
          {
            id: 'in-0',
            direction: 'in',
            label: '油井接入',
            kind: 'vein_oil',
            itemId: 'crude_oil',
          },
        ],
        outputs: [
          {
            id: 'out-0',
            direction: 'out',
            label: '原油输出',
            kind: 'item',
            itemId: 'crude_oil',
          },
        ],
      };

    case 'orbital_collector': {
      if (data.veinResource === 'fire_ice') {
        return {
          inputs: [
            {
              id: 'in-0',
              direction: 'in',
              label: '冰巨轨道接入',
              kind: 'vein_orbital',
            },
          ],
          outputs: [
            { id: 'out-0', direction: 'out', label: '可燃冰输出', kind: 'item', itemId: 'fire_ice' },
            { id: 'out-1', direction: 'out', label: '氢输出', kind: 'item', itemId: 'hydrogen' },
          ],
        };
      }
      return {
        inputs: [
          {
            id: 'in-0',
            direction: 'in',
            label: '巨星轨道接入',
            kind: 'vein_orbital',
          },
        ],
        outputs: [
          { id: 'out-0', direction: 'out', label: '氢输出', kind: 'item', itemId: 'hydrogen' },
          { id: 'out-1', direction: 'out', label: '重氢输出', kind: 'item', itemId: 'deuterium' },
        ],
      };
    }

    case 'arc_smelter':
    case 'plane_smelter':
    case 'assembler_mk1':
    case 'assembler_mk2':
    case 'assembler_mk3':
    case 'oil_refinery':
    case 'chemical_plant':
    case 'chemical_plant_mk2':
    case 'particle_collider': {
      const recipe = data.recipeId ? RECIPES_BY_ID[data.recipeId] : undefined;
      if (!recipe) {
        return { inputs: [], outputs: [] };
      }
      return {
        inputs: recipe.inputs.map((slot, idx) => ({
          id: `in-${idx}`,
          direction: 'in',
          label: ITEMS_BY_ID[slot.itemId]?.name ?? slot.itemId,
          kind: 'item',
          itemId: slot.itemId,
        })),
        outputs: recipe.outputs.map((slot, idx) => ({
          id: `out-${idx}`,
          direction: 'out',
          label: ITEMS_BY_ID[slot.itemId]?.name ?? slot.itemId,
          kind: 'item',
          itemId: slot.itemId,
        })),
      };
    }

    case 'fractionator':
      return {
        inputs: [
          { id: 'in-0', direction: 'in', label: '氢输入', kind: 'item', itemId: 'hydrogen' },
        ],
        outputs: [
          { id: 'out-0', direction: 'out', label: '氢回流', kind: 'item', itemId: 'hydrogen' },
          { id: 'out-1', direction: 'out', label: '重氢产出', kind: 'item', itemId: 'deuterium' },
        ],
      };

    case 'matrix_lab':
    case 'matrix_lab_mk2': {
      if (data.labMode === 'research') {
        return {
          inputs: [0, 1, 2, 3, 4, 5].map((idx) => ({
            id: `in-${idx}`,
            direction: 'in' as const,
            label: `矩阵输入 #${idx + 1}`,
            kind: 'matrix' as const,
          })),
          outputs: [],
        };
      }
      const recipe = data.recipeId ? RECIPES_BY_ID[data.recipeId] : RECIPES_BY_ID.matrix_blue;
      return {
        inputs: recipe.inputs.map((slot, idx) => ({
          id: `in-${idx}`,
          direction: 'in',
          label: ITEMS_BY_ID[slot.itemId]?.name ?? slot.itemId,
          kind: 'item',
          itemId: slot.itemId,
        })),
        outputs: recipe.outputs.map((slot, idx) => ({
          id: `out-${idx}`,
          direction: 'out',
          label: ITEMS_BY_ID[slot.itemId]?.name ?? slot.itemId,
          kind: 'item',
          itemId: slot.itemId,
        })),
      };
    }

    case 'splitter':
      return {
        inputs: [
          { id: 'in-0', direction: 'in', label: '输入 #1', kind: 'any' },
          { id: 'in-1', direction: 'in', label: '输入 #2', kind: 'any' },
        ],
        outputs: [
          {
            id: 'out-0',
            direction: 'out',
            label: data.splitterFilterItem
              ? `上口 (${ITEMS_BY_ID[data.splitterFilterItem]?.name ?? ''})`
              : '上口输出',
            kind: 'any',
            itemId: data.splitterFilterItem ?? undefined,
          },
          { id: 'out-1', direction: 'out', label: '下口输出', kind: 'any' },
        ],
      };

    case 'spray_coater':
      return {
        inputs: [
          { id: 'in-0', direction: 'in', label: '待喷货物', kind: 'any' },
          { id: 'in-1', direction: 'in', label: '增产剂（下/右侧）', kind: 'any' },
          { id: 'in-2', direction: 'in', label: '增产剂（上/左侧）', kind: 'any' },
        ],
        outputs: [
          { id: 'out-0', direction: 'out', label: '已喷货物', kind: 'any' },
        ],
      };

    case 'automatic_piler':
      return {
        inputs: [
          { id: 'in-0', direction: 'in', label: '主路输入', kind: 'any' },
          { id: 'in-1', direction: 'in', label: '并路输入', kind: 'any' },
        ],
        outputs: [
          { id: 'out-0', direction: 'out', label: '集装输出', kind: 'any' },
        ],
      };

    case 'traffic_monitor':
      return {
        inputs: [
          { id: 'in-0', direction: 'in', label: '监测输入', kind: 'any' },
        ],
        outputs: [
          { id: 'out-0', direction: 'out', label: '监测输出', kind: 'any' },
        ],
      };

    case 'belt_junction':
      return {
        inputs: [
          { id: 'in-0', direction: 'in', label: '主干直行入', kind: 'any' },
          { id: 'in-1', direction: 'in', label: '侧向并带 #1', kind: 'any' },
          { id: 'in-2', direction: 'in', label: '侧向并带 #2', kind: 'any' },
        ],
        outputs: [
          { id: 'out-0', direction: 'out', label: '合流主干出', kind: 'any' },
        ],
      };

    case 'underground_tunnel':
      if (data.tunnelRole === 'exit') {
        return {
          inputs: [
            { id: 'ug-in', direction: 'in', label: '地下通道接入', kind: 'underground' },
          ],
          outputs: [
            { id: 'out-0', direction: 'out', label: '地上出地口', kind: 'any' },
          ],
        };
      }
      return {
        inputs: [
          { id: 'in-0', direction: 'in', label: '地上入地口', kind: 'any' },
        ],
        outputs: [
          { id: 'ug-out', direction: 'out', label: '地下通道输出', kind: 'underground' },
        ],
      };

    case 'storage_mini':
      return {
        inputs: [{ id: 'in-0', direction: 'in', label: '入仓入口', kind: 'any' }],
        outputs: [{ id: 'out-0', direction: 'out', label: '出仓出口', kind: 'any' }],
      };

    case 'storage_mk1': {
      return {
        inputs: [0, 1, 2].map((idx) => ({
          id: `in-${idx}`,
          direction: 'in' as const,
          label: `入仓入口 #${idx + 1}`,
          kind: 'any' as const,
        })),
        outputs: [0, 1, 2].map((idx) => {
          const handleId = `out-${idx}`;
          const f = getStoragePortOutFilter(data, handleId);
          return {
            id: handleId,
            direction: 'out' as const,
            label: f
              ? `出仓 (${ITEMS_BY_ID[f]?.name ?? f})`
              : `出仓出口 #${idx + 1}`,
            kind: 'any' as const,
            ...(f ? { itemId: f } : {}),
          };
        }),
      };
    }

    case 'storage_mk2': {
      const filters = data.portOutFilters ?? {};
      return {
        inputs: [0, 1, 2, 3, 4, 5].map((idx) => ({
          id: `in-${idx}`,
          direction: 'in' as const,
          label: `入仓入口 #${idx + 1}`,
          kind: 'any' as const,
        })),
        outputs: [0, 1, 2, 3, 4, 5].map((idx) => {
          const handleId = `out-${idx}`;
          const f = filters[handleId] ?? null;
          return {
            id: handleId,
            direction: 'out' as const,
            label: f
              ? `出仓 (${ITEMS_BY_ID[f]?.name ?? f})`
              : `出仓出口 #${idx + 1}`,
            kind: 'any' as const,
            ...(f ? { itemId: f } : {}),
          };
        }),
      };
    }

    case 'fluid_tank': {
      const filters = data.portOutFilters ?? {};
      return {
        inputs: [
          { id: 'in-0', direction: 'in', label: '流体入 #1', kind: 'fluid' },
          { id: 'in-1', direction: 'in', label: '流体入 #2', kind: 'fluid' },
        ],
        outputs: [0, 1].map((idx) => {
          const handleId = `out-${idx}`;
          const f = filters[handleId] ?? null;
          return {
            id: handleId,
            direction: 'out' as const,
            label: f
              ? `出液 (${ITEMS_BY_ID[f]?.name ?? f})`
              : `流体出 #${idx + 1}`,
            kind: 'fluid' as const,
            ...(f ? { itemId: f } : {}),
          };
        }),
      };
    }

    case 'planetary_logistics_station': {
      const filters = data.portOutFilters ?? {};
      return {
        inputs: [0, 1, 2, 3].map((idx) => ({
          id: `in-${idx}`,
          direction: 'in' as const,
          label: `入站 #${idx + 1}`,
          kind: 'any' as const,
        })),
        outputs: [0, 1, 2, 3].map((idx) => {
          const handleId = `out-${idx}`;
          const f = filters[handleId] ?? null;
          return {
            id: handleId,
            direction: 'out' as const,
            label: f
              ? `出站 (${ITEMS_BY_ID[f]?.name ?? f})`
              : `出站 #${idx + 1}`,
            kind: 'any' as const,
            ...(f ? { itemId: f } : {}),
          };
        }),
      };
    }

    case 'interstellar_logistics_station': {
      const filters = data.portOutFilters ?? {};
      return {
        inputs: [0, 1, 2, 3, 4, 5].map((idx) => ({
          id: `in-${idx}`,
          direction: 'in' as const,
          label: `入站 #${idx + 1}`,
          kind: 'any' as const,
        })),
        outputs: [0, 1, 2, 3, 4, 5].map((idx) => {
          const handleId = `out-${idx}`;
          const f = filters[handleId] ?? null;
          return {
            id: handleId,
            direction: 'out' as const,
            label: f
              ? `出站 (${ITEMS_BY_ID[f]?.name ?? f})`
              : `出站 #${idx + 1}`,
            kind: 'any' as const,
            ...(f ? { itemId: f } : {}),
          };
        }),
      };
    }

    case 'energy_exchanger': {
      const mode = data.exchangerMode ?? 'standby';
      if (mode === 'charge') {
        return {
          inputs: [
            {
              id: 'in-0',
              direction: 'in',
              label: '空蓄电器输入',
              kind: 'item',
              itemId: 'accumulator',
            },
          ],
          outputs: [
            {
              id: 'out-0',
              direction: 'out',
              label: '满蓄电器输出',
              kind: 'item',
              itemId: 'accumulator_full',
            },
          ],
        };
      }
      if (mode === 'discharge') {
        return {
          inputs: [
            {
              id: 'in-0',
              direction: 'in',
              label: '满蓄电器输入',
              kind: 'item',
              itemId: 'accumulator_full',
            },
          ],
          outputs: [
            {
              id: 'out-0',
              direction: 'out',
              label: '空蓄电器输出',
              kind: 'item',
              itemId: 'accumulator',
            },
          ],
        };
      }
      return {
        inputs: [{ id: 'in-0', direction: 'in', label: '蓄电器输入 (待机)', kind: 'any' }],
        outputs: [{ id: 'out-0', direction: 'out', label: '蓄电器输出 (待机)', kind: 'any' }],
      };
    }

    case 'mini_fusion_plant':
      return {
        inputs: [
          {
            id: 'in-0',
            direction: 'in',
            label: '氘核燃料棒',
            kind: 'item',
            itemId: 'deuteron_fuel_rod',
          },
        ],
        outputs: [],
      };

    case 'artificial_star':
      return {
        inputs: [
          {
            id: 'in-0',
            direction: 'in',
            label: '反物质燃料棒',
            kind: 'item',
            itemId: 'antimatter_fuel_rod',
          },
        ],
        outputs: [],
      };

    case 'ray_receiver':
      return {
        inputs: [
          {
            id: 'in-0',
            direction: 'in',
            label: '引力透镜 (可选翻倍)',
            kind: 'item',
            itemId: 'graviton_lens',
          },
        ],
        outputs:
          data.receiverMode === 'photon'
            ? [
                {
                  id: 'out-0',
                  direction: 'out',
                  label: '临界光子输出',
                  kind: 'item',
                  itemId: 'critical_photon',
                },
              ]
            : [],
      };

    case 'thermal_power_plant':
      return {
        inputs: [{ id: 'in-0', direction: 'in', label: '燃料输入', kind: 'fuel' }],
        outputs: [],
      };

    case 'em_rail_ejector':
      return {
        inputs: [
          {
            id: 'in-0',
            direction: 'in',
            label: '太阳帆输入',
            kind: 'item',
            itemId: 'solar_sail',
          },
        ],
        outputs: [],
      };

    case 'vertical_launching_silo':
      return {
        inputs: [
          {
            id: 'in-0',
            direction: 'in',
            label: '小型运载火箭',
            kind: 'item',
            itemId: 'small_carrier_rocket',
          },
        ],
        outputs: [],
      };

    case 'blueprint_module': {
      const bp = data.blueprint;
      if (!bp) return { inputs: [], outputs: [] };
      return {
        inputs: bp.inputPorts.map((p) => ({
          id: p.handleId,
          direction: 'in',
          label: p.label,
          kind: p.kind ?? (p.itemId ? 'item' : 'any'),
          itemId: p.itemId,
        })),
        outputs: bp.outputPorts.map((p) => ({
          id: p.handleId,
          direction: 'out',
          label: p.label,
          kind: p.kind ?? (p.itemId ? 'item' : 'any'),
          itemId: p.itemId,
        })),
      };
    }

    case 'wind_turbine':
    case 'solar_panel':
    case 'accumulator_node':
    default:
      return { inputs: [], outputs: [] };
  }
}

export function getNodePorts(data: FactoryNodeData): NodePortsResult {
  if (data.buildingId === 'blueprint_module') {
    const bp = data.blueprint;
    if (!bp) return { inputs: [], outputs: [] };
    let cached = blueprintPortCache.get(bp);
    if (!cached) {
      cached = computeNodePortsUncached(data);
      blueprintPortCache.set(bp, cached);
    }
    return cached;
  }

  const key = getNodePortsCacheKey(data)!;
  let cached = portCacheByKey.get(key);
  if (!cached) {
    if (portCacheByKey.size > 4096) {
      portCacheByKey.clear();
    }
    cached = computeNodePortsUncached(data);
    portCacheByKey.set(key, cached);
  }
  return cached;
}

export interface ConnectionCandidate {
  source: string;
  sourceHandle?: string | null;
  target: string;
  targetHandle?: string | null;
}

export interface MinimalNodeForValidation {
  id: string;
  data: FactoryNodeData;
}

export interface MinimalEdgeForValidation {
  id: string;
  source: string;
  sourceHandle?: string | null;
  target: string;
  targetHandle?: string | null;
}

export interface ConnectionValidationResult {
  valid: boolean;
  reason?: string;
}

/**
 * Enforces V1 connection rules:
 * 1. No self-loops
 * 2. Strict single-port single-belt (each output handle & input handle allows at most 1 edge)
 * 3. Vein <-> Extractor type matching (ore_vein only connects to matching extractor; extractor in-0 only accepts matching ore_vein)
 * 4. Known item type compatibility when both source output and target input specify concrete items
 */
const validationNodeLookupCache = new WeakMap<
  readonly MinimalNodeForValidation[],
  Map<string, MinimalNodeForValidation>
>();

interface EdgeOccupancyLookup {
  occupiedSrc: Set<string>;
  occupiedTgt: Set<string>;
  incomingByTarget: Map<string, MinimalEdgeForValidation[]>;
}

const validationEdgeLookupCache = new WeakMap<
  readonly MinimalEdgeForValidation[],
  EdgeOccupancyLookup
>();

function getValidationNodeLookup(
  nodes: readonly MinimalNodeForValidation[],
): Map<string, MinimalNodeForValidation> {
  let map = validationNodeLookupCache.get(nodes);
  if (!map) {
    map = new Map();
    for (let i = 0; i < nodes.length; i++) {
      map.set(nodes[i].id, nodes[i]);
    }
    validationNodeLookupCache.set(nodes, map);
  }
  return map;
}

function getValidationEdgeLookup(
  edges: readonly MinimalEdgeForValidation[],
): EdgeOccupancyLookup {
  let lookup = validationEdgeLookupCache.get(edges);
  if (!lookup) {
    const occupiedSrc = new Set<string>();
    const occupiedTgt = new Set<string>();
    const incomingByTarget = new Map<string, MinimalEdgeForValidation[]>();
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      occupiedSrc.add(`${e.source}::${e.sourceHandle ?? 'out-0'}`);
      occupiedTgt.add(`${e.target}::${e.targetHandle ?? 'in-0'}`);
      let arr = incomingByTarget.get(e.target);
      if (!arr) {
        arr = [];
        incomingByTarget.set(e.target, arr);
      }
      arr.push(e);
    }
    lookup = { occupiedSrc, occupiedTgt, incomingByTarget };
    validationEdgeLookupCache.set(edges, lookup);
  }
  return lookup;
}

function inferSourcePortItemId(
  nodeId: string,
  handleId: string,
  nodes: readonly MinimalNodeForValidation[],
  edges: readonly MinimalEdgeForValidation[],
  nodeMap: Map<string, MinimalNodeForValidation> | null,
  edgeLookup: EdgeOccupancyLookup | null,
  visited: Set<string>,
  depth = 0,
): ItemId | undefined {
  if (depth > 16) return undefined;
  const visitKey = `${nodeId}::${handleId}`;
  if (visited.has(visitKey)) return undefined;
  visited.add(visitKey);

  const node = nodeMap
    ? nodeMap.get(nodeId)
    : nodes.find((n) => n.id === nodeId);
  if (!node) return undefined;

  const getIncoming = (targetId: string): readonly MinimalEdgeForValidation[] =>
    edgeLookup
      ? (edgeLookup.incomingByTarget.get(targetId) ?? [])
      : edges.filter((e) => e.target === targetId);

  let effectiveData = node.data;
  if (
    node.data.buildingId === 'orbital_collector' &&
    node.data.veinResource !== 'fire_ice'
  ) {
    const coupledFireIce = getIncoming(node.id).some((e) => {
      const vein = nodeMap
        ? nodeMap.get(e.source)
        : nodes.find((n) => n.id === e.source);
      return (
        vein?.data.buildingId === 'ore_vein' &&
        vein.data.veinResource === 'fire_ice'
      );
    });
    if (coupledFireIce) {
      effectiveData = { ...node.data, veinResource: 'fire_ice' };
    }
  }

  const outPort = getNodePorts(effectiveData).outputs.find(
    (p) => p.id === handleId,
  );
  if (!outPort) return undefined;
  if (outPort.itemId) return outPort.itemId;

  const bId = node.data.buildingId;
  let traceHandles: readonly string[] | null = null;
  if (bId === 'underground_tunnel') {
    traceHandles = node.data.tunnelRole === 'exit' ? ['ug-in'] : ['in-0'];
  } else if (
    bId === 'traffic_monitor' ||
    bId === 'spray_coater' ||
    bId === 'miner_mk1' ||
    bId === 'miner_mk2' ||
    bId === 'water_pump'
  ) {
    traceHandles = ['in-0'];
  } else if (bId === 'automatic_piler' || bId === 'splitter') {
    traceHandles = ['in-0', 'in-1'];
  } else if (bId === 'belt_junction') {
    traceHandles = ['in-0', 'in-1', 'in-2'];
  }

  if (!traceHandles) return undefined;

  const incoming = getIncoming(node.id).filter((e) =>
    traceHandles!.includes(e.targetHandle ?? 'in-0'),
  );
  if (incoming.length === 0) return undefined;

  let resolved: ItemId | undefined;
  for (const edge of incoming) {
    const upstreamNode = nodeMap
      ? nodeMap.get(edge.source)
      : nodes.find((n) => n.id === edge.source);
    if (!upstreamNode) return undefined;
    const upstreamHandle =
      edge.sourceHandle ?? getNodePorts(upstreamNode.data).outputs[0]?.id;
    if (!upstreamHandle) return undefined;
    const item = inferSourcePortItemId(
      edge.source,
      upstreamHandle,
      nodes,
      edges,
      nodeMap,
      edgeLookup,
      visited,
      depth + 1,
    );
    if (!item) return undefined;
    if (resolved === undefined) {
      resolved = item;
    } else if (resolved !== item) {
      return undefined;
    }
  }
  return resolved;
}

export function validateConnection(
  candidate: ConnectionCandidate,
  nodes: readonly MinimalNodeForValidation[],
  edges: readonly MinimalEdgeForValidation[],
): ConnectionValidationResult {
  if (!candidate.source || !candidate.target) {
    return { valid: false, reason: '无效的连接端点。' };
  }
  if (candidate.source === candidate.target) {
    return { valid: false, reason: '节点不能连接到自身。' };
  }

  const useFastIndex = nodes.length >= 16 || edges.length >= 16;
  const nodeMap = useFastIndex ? getValidationNodeLookup(nodes) : null;
  const edgeLookup = useFastIndex ? getValidationEdgeLookup(edges) : null;

  const sourceNode = nodeMap
    ? nodeMap.get(candidate.source)
    : nodes.find((n) => n.id === candidate.source);
  const targetNode = nodeMap
    ? nodeMap.get(candidate.target)
    : nodes.find((n) => n.id === candidate.target);
  if (!sourceNode || !targetNode) {
    return { valid: false, reason: '连接目标节点不存在。' };
  }

  let effectiveSourceData = sourceNode.data;
  if (
    sourceNode.data.buildingId === 'orbital_collector' &&
    sourceNode.data.veinResource !== 'fire_ice'
  ) {
    const incoming = edgeLookup
      ? (edgeLookup.incomingByTarget.get(sourceNode.id) ?? [])
      : edges;
    const coupledFireIce = incoming.some((e) => {
      if (e.target !== sourceNode.id) return false;
      const vein = nodeMap
        ? nodeMap.get(e.source)
        : nodes.find((n) => n.id === e.source);
      return vein?.data.buildingId === 'ore_vein' && vein.data.veinResource === 'fire_ice';
    });
    if (coupledFireIce) {
      effectiveSourceData = { ...sourceNode.data, veinResource: 'fire_ice' };
    }
  }

  const srcPorts = getNodePorts(effectiveSourceData).outputs;
  const tgtPorts = getNodePorts(targetNode.data).inputs;

  const srcHandle = candidate.sourceHandle ?? srcPorts[0]?.id;
  const tgtHandle = candidate.targetHandle ?? tgtPorts[0]?.id;

  const srcPort = srcPorts.find((p) => p.id === srcHandle);
  const tgtPort = tgtPorts.find((p) => p.id === tgtHandle);

  if (!srcPort || !tgtPort) {
    return { valid: false, reason: '端口配置不存在或已变更。' };
  }

  // Rule 2: Single port, single belt
  const srcOccupied = edgeLookup
    ? edgeLookup.occupiedSrc.has(`${candidate.source}::${srcPort.id}`)
    : edges.some(
        (e) => e.source === candidate.source && (e.sourceHandle ?? 'out-0') === srcPort.id,
      );
  if (srcOccupied) {
    return { valid: false, reason: '单口单带：该输出口已连接传送带，请使用四向分流器分流。' };
  }

  const tgtOccupied = edgeLookup
    ? edgeLookup.occupiedTgt.has(`${candidate.target}::${tgtPort.id}`)
    : edges.some(
        (e) => e.target === candidate.target && (e.targetHandle ?? 'in-0') === tgtPort.id,
      );
  if (tgtOccupied) {
    return { valid: false, reason: '单口单带：该输入口已连接传送带，请先拆除旧连线。' };
  }

  // Rule 3: Geothermal fissure <-> Geothermal Power Plant coupling
  const isSrcGeo = srcPort.kind === 'vein_geothermal';
  const isTgtGeo = tgtPort.kind === 'vein_geothermal';
  if (isSrcGeo && !isTgtGeo) {
    return {
      valid: false,
      reason: '岩浆裂缝只能直连地热发电站的左口，不能连接传送带或其他设备。',
    };
  }
  if (!isSrcGeo && isTgtGeo) {
    return {
      valid: false,
      reason: '地热发电站只能直连熔岩行星的岩浆裂缝。',
    };
  }
  if (isSrcGeo && isTgtGeo) {
    return { valid: true };
  }

  // Rule 3b: Vein <-> Extractor matching
  const isSourceVein = srcPort.kind === 'vein';
  const isTargetExtractorInput =
    tgtPort.kind === 'vein_solid' ||
    tgtPort.kind === 'vein_water' ||
    tgtPort.kind === 'vein_oil' ||
    tgtPort.kind === 'vein_orbital';

  if (isSourceVein && !isTargetExtractorInput) {
    return {
      valid: false,
      reason: '天然矿脉必须先接入匹配的采矿机、抽水站、原油萃取站或轨道采集器，不能直接连入加工建筑。',
    };
  }
  if (!isSourceVein && isTargetExtractorInput) {
    return {
      valid: false,
      reason: '采集设备的输入口只能连接对应的天然矿脉 / 水源 / 油井 / 巨星轨道点。',
    };
  }
  if (isSourceVein && isTargetExtractorInput) {
    const res = srcPort.itemId;
    if (tgtPort.kind === 'vein_solid' && (!res || !isMinableSolidVein(res))) {
      return {
        valid: false,
        reason: '采矿机只能连接固体矿脉（铁/铜/石/煤/硅/钛/可燃冰/金伯利/有机晶体/分形硅/光栅石/刺笋结晶/单极磁石）。',
      };
    }
    if (tgtPort.kind === 'vein_water' && (!res || !isPumpableFluidVein(res))) {
      return { valid: false, reason: '抽水站只能连接海岸水源点或硫酸海洋。' };
    }
    if (tgtPort.kind === 'vein_oil' && res !== 'crude_oil') {
      return { valid: false, reason: '原油萃取站只能连接原油渗出点。' };
    }
    if (tgtPort.kind === 'vein_orbital' && res !== 'deuterium' && res !== 'fire_ice') {
      return { valid: false, reason: '轨道采集器只能连接气态巨星或冰巨星赤道轨道采集锚点。' };
    }
    return { valid: true };
  }

  // Rule 3b: Underground tunnel tube ports only connect to each other
  const isSrcUnderground = srcPort.kind === 'underground';
  const isTgtUnderground = tgtPort.kind === 'underground';
  if (isSrcUnderground && !isTgtUnderground) {
    return {
      valid: false,
      reason: '地下隧道的地下输出端只能连接另一座地下隧道的地下接入端。',
    };
  }
  if (!isSrcUnderground && isTgtUnderground) {
    return {
      valid: false,
      reason: '地下隧道的地下接入端只能连接配对地下隧道的地下输出端。',
    };
  }
  if (isSrcUnderground && isTgtUnderground) {
    return { valid: true };
  }

  // Rule 4: Item & fluid state compatibility when concrete types are known
  if (srcPort.kind === 'fluid' && tgtPort.kind === 'matrix') {
    return {
      valid: false,
      reason: '流体端口仅输出流体，矩阵研究站科研上传口仅接收六色科研矩阵。',
    };
  }
  if (srcPort.kind === 'fluid' && tgtPort.kind === 'item' && tgtPort.itemId && !isFluidItem(tgtPort.itemId)) {
    return {
      valid: false,
      reason: `流体端口仅输出流体，无法接入需要固体物料 ${ITEMS_BY_ID[tgtPort.itemId].name} 的端口。`,
    };
  }

  const effectiveSrcItemId =
    srcPort.itemId ??
    inferSourcePortItemId(
      sourceNode.id,
      srcPort.id,
      nodes,
      edges,
      nodeMap,
      edgeLookup,
      new Set<string>(),
    );

  if (effectiveSrcItemId) {
    if (
      targetNode.data.buildingId === 'spray_coater' &&
      tgtPort.id !== 'in-0' &&
      !getProliferatorTierForItem(effectiveSrcItemId)
    ) {
      return {
        valid: false,
        reason: `喷涂机药剂口仅接收增产剂 Mk.I ~ Mk.III，不支持 ${ITEMS_BY_ID[effectiveSrcItemId].name}。`,
      };
    }
    if (tgtPort.kind === 'fluid' && !isFluidItem(effectiveSrcItemId)) {
      return {
        valid: false,
        reason: `储液罐仅支持接收流体（水、原油、精炼油、硫酸、氢、重氢），不支持 ${ITEMS_BY_ID[effectiveSrcItemId].name}。`,
      };
    }
    if (tgtPort.kind === 'fuel' && !isThermalFuel(effectiveSrcItemId)) {
      return {
        valid: false,
        reason: `火力发电厂仅支持燃烧煤矿、高能石墨、原油、精炼油、氢或氢燃料棒，不支持 ${ITEMS_BY_ID[effectiveSrcItemId].name}。`,
      };
    }
    if (tgtPort.kind === 'material' && !isBuildingMaterial(effectiveSrcItemId)) {
      return {
        valid: false,
        reason: `该端口仅接收工程建材（当前产出：${ITEMS_BY_ID[effectiveSrcItemId].name}）。`,
      };
    }
    if (tgtPort.kind === 'matrix' && !isResearchMatrix(effectiveSrcItemId)) {
      return {
        valid: false,
        reason: `矩阵研究站科研上传口仅接收六色科研矩阵，不支持 ${ITEMS_BY_ID[effectiveSrcItemId].name}。`,
      };
    }
    if (tgtPort.kind === 'item' && tgtPort.itemId && tgtPort.itemId !== effectiveSrcItemId) {
      return {
        valid: false,
        reason: `物料不匹配：该端口需要 ${ITEMS_BY_ID[tgtPort.itemId].name}，但上游产出 ${ITEMS_BY_ID[effectiveSrcItemId].name}。`,
      };
    }
  }

  return { valid: true };
}
