import { ITEMS_BY_ID, SOLID_ORE_IDS, isBuildingMaterial, isThermalFuel, type ItemId } from './items';
import type { BuildingId } from './buildings';
import { RECIPES_BY_ID } from './recipes';
import type { FactoryNodeData } from '@/types';

export type PortKind =
  | 'vein'
  | 'vein_solid'
  | 'vein_water'
  | 'vein_oil'
  | 'underground'
  | 'item'
  | 'fuel'
  | 'material'
  | 'any';

export function isVeinCouplingBuildingPair(
  sourceBuildingId?: BuildingId,
  targetBuildingId?: BuildingId,
): boolean {
  return (
    sourceBuildingId === 'ore_vein' &&
    (targetBuildingId === 'miner_mk1' ||
      targetBuildingId === 'water_pump' ||
      targetBuildingId === 'oil_extractor')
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

export function getNodePorts(data: FactoryNodeData): NodePortsResult {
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

    case 'landing_pod':
      return {
        inputs: [
          { id: 'in-0', direction: 'in', label: '仓库入库 #1', kind: 'any' },
          { id: 'in-1', direction: 'in', label: '仓库入库 #2', kind: 'any' },
        ],
        outputs: [],
      };

    case 'miner_mk1':
      return {
        inputs: [{ id: 'in-0', direction: 'in', label: '固体矿脉接入', kind: 'vein_solid' }],
        outputs: [{ id: 'out-0', direction: 'out', label: '原矿输出', kind: 'any' }],
      };

    case 'water_pump':
      return {
        inputs: [
          { id: 'in-0', direction: 'in', label: '水源接入', kind: 'vein_water', itemId: 'water' },
        ],
        outputs: [
          { id: 'out-0', direction: 'out', label: '水输出', kind: 'item', itemId: 'water' },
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

    case 'arc_smelter':
    case 'assembler_mk1':
    case 'assembler_mk2':
    case 'oil_refinery':
    case 'chemical_plant': {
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

    case 'matrix_lab': {
      if (data.labMode === 'research') {
        return {
          inputs: [
            {
              id: 'in-0',
              direction: 'in',
              label: '电磁矩阵 (蓝糖)',
              kind: 'item',
              itemId: 'em_matrix',
            },
            {
              id: 'in-1',
              direction: 'in',
              label: '能量矩阵 (红糖)',
              kind: 'item',
              itemId: 'energy_matrix',
            },
          ],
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

    case 'storage_mk1': {
      const outFilter = data.storageOutFilter ?? null;
      return {
        inputs: [{ id: 'in-0', direction: 'in', label: '入仓入口', kind: 'any' }],
        outputs: [
          {
            id: 'out-0',
            direction: 'out',
            label: outFilter
              ? `出仓 (${ITEMS_BY_ID[outFilter]?.name ?? outFilter})`
              : '出仓出口',
            kind: 'any',
            ...(outFilter ? { itemId: outFilter } : {}),
          },
        ],
      };
    }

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

    case 'blueprint_module': {
      const bp = data.blueprint;
      if (!bp) return { inputs: [], outputs: [] };
      return {
        inputs: bp.inputPorts.map((p) => ({
          id: p.handleId,
          direction: 'in',
          label: p.label,
          kind: p.itemId ? 'item' : 'any',
          itemId: p.itemId,
        })),
        outputs: bp.outputPorts.map((p) => ({
          id: p.handleId,
          direction: 'out',
          label: p.label,
          kind: p.itemId ? 'item' : 'any',
          itemId: p.itemId,
        })),
      };
    }

    case 'wind_turbine':
    case 'solar_panel':
    case 'ray_receiver':
    default:
      return { inputs: [], outputs: [] };
  }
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

  const sourceNode = nodes.find((n) => n.id === candidate.source);
  const targetNode = nodes.find((n) => n.id === candidate.target);
  if (!sourceNode || !targetNode) {
    return { valid: false, reason: '连接目标节点不存在。' };
  }

  const srcPorts = getNodePorts(sourceNode.data).outputs;
  const tgtPorts = getNodePorts(targetNode.data).inputs;

  const srcHandle = candidate.sourceHandle ?? srcPorts[0]?.id;
  const tgtHandle = candidate.targetHandle ?? tgtPorts[0]?.id;

  const srcPort = srcPorts.find((p) => p.id === srcHandle);
  const tgtPort = tgtPorts.find((p) => p.id === tgtHandle);

  if (!srcPort || !tgtPort) {
    return { valid: false, reason: '端口配置不存在或已变更。' };
  }

  // Rule 2: Single port, single belt
  const srcOccupied = edges.some(
    (e) => e.source === candidate.source && (e.sourceHandle ?? 'out-0') === srcPort.id,
  );
  if (srcOccupied) {
    return { valid: false, reason: '单口单带：该输出口已连接传送带，请使用四向分流器分流。' };
  }

  const tgtOccupied = edges.some(
    (e) => e.target === candidate.target && (e.targetHandle ?? 'in-0') === tgtPort.id,
  );
  if (tgtOccupied) {
    return { valid: false, reason: '单口单带：该输入口已连接传送带，请先拆除旧连线。' };
  }

  // Rule 3: Vein <-> Extractor matching
  const isSourceVein = srcPort.kind === 'vein';
  const isTargetExtractorInput =
    tgtPort.kind === 'vein_solid' ||
    tgtPort.kind === 'vein_water' ||
    tgtPort.kind === 'vein_oil';

  if (isSourceVein && !isTargetExtractorInput) {
    return {
      valid: false,
      reason: '天然矿脉必须先接入匹配的采矿机、抽水站或原油萃取站，不能直接连入加工建筑。',
    };
  }
  if (!isSourceVein && isTargetExtractorInput) {
    return {
      valid: false,
      reason: '采集设备的输入口只能连接对应的天然矿脉 / 水源 / 油井。',
    };
  }
  if (isSourceVein && isTargetExtractorInput) {
    const res = srcPort.itemId;
    if (tgtPort.kind === 'vein_solid' && (!res || !SOLID_ORE_IDS.includes(res))) {
      return { valid: false, reason: '采矿机 Mk.I 只能连接铁/铜/石/煤固体矿脉。' };
    }
    if (tgtPort.kind === 'vein_water' && res !== 'water') {
      return { valid: false, reason: '抽水站只能连接海岸水源点。' };
    }
    if (tgtPort.kind === 'vein_oil' && res !== 'crude_oil') {
      return { valid: false, reason: '原油萃取站只能连接原油渗出点。' };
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

  // Rule 4: Item compatibility when source outputs a concrete item
  if (srcPort.itemId) {
    if (tgtPort.kind === 'fuel' && !isThermalFuel(srcPort.itemId)) {
      return {
        valid: false,
        reason: `火力发电厂仅支持燃烧煤矿、高能石墨、精炼油或氢，不支持 ${ITEMS_BY_ID[srcPort.itemId].name}。`,
      };
    }
    if (tgtPort.kind === 'material' && !isBuildingMaterial(srcPort.itemId)) {
      return {
        valid: false,
        reason: `着陆舱回收入口仅接收 6 种基础工程建材（当前产出：${ITEMS_BY_ID[srcPort.itemId].name}）。`,
      };
    }
    if (tgtPort.kind === 'item' && tgtPort.itemId && tgtPort.itemId !== srcPort.itemId) {
      return {
        valid: false,
        reason: `物料不匹配：该端口需要 ${ITEMS_BY_ID[tgtPort.itemId].name}，但上游产出 ${ITEMS_BY_ID[srcPort.itemId].name}。`,
      };
    }
  }

  return { valid: true };
}
