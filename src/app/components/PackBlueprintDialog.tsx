import type { Edge, Node } from '@xyflow/react';
import {
  Check,
  Copy,
  Download,
  Eye,
  Package,
  Share2,
  Upload,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  AppButton,
  AppDialog,
  AppInput,
  AppTabs,
  AppTabsContent,
  GameIcon,
  KvRow,
  ModuleBox,
  StateTag,
  toast,
} from '@/components/ui';
import { BUILDINGS_BY_ID, type MaterialCost } from '@/data/buildings';
import { ITEMS_BY_ID, type ItemId } from '@/data/items';
import { getNodePorts } from '@/data/ports';
import { cn } from '@/lib/cn';
import { sanitizeAndRecomputeBlueprint } from '@/services/factoryActions';
import {
  computeNodeTotalBuildCost,
  mergeMaterialCosts,
  useAuthStore,
  useGraphStore,
} from '@/stores';
import type {
  BlueprintInternalEdge,
  BlueprintInternalNode,
  BlueprintModuleSpec,
  BlueprintPortMapping,
  EngineeringEdgeData,
  FactoryNodeData,
  SemanticTone,
} from '@/types';

export const COPIED_BLUEPRINTS_STORAGE_KEY = 'dsp-studio:copied-blueprints';
const BLUEPRINT_CODE_PREFIX = 'DSP-BP:';

export interface PackBlueprintDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectedNodeIds: string[];
  initialTab?: 'pack' | 'share';
}

type DialogTab = 'pack' | 'share';

function readCopiedBlueprints(): BlueprintModuleSpec[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(COPIED_BLUEPRINTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is BlueprintModuleSpec =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as BlueprintModuleSpec).templateId === 'string' &&
        Array.isArray((item as BlueprintModuleSpec).internalNodes),
    );
  } catch {
    return [];
  }
}

function appendCopiedBlueprintToStorage(spec: BlueprintModuleSpec): void {
  if (typeof window === 'undefined') return;
  try {
    const existing = readCopiedBlueprints();
    if (existing.some((b) => b.templateId === spec.templateId)) return;
    window.localStorage.setItem(
      COPIED_BLUEPRINTS_STORAGE_KEY,
      JSON.stringify([...existing, spec]),
    );
  } catch {
    // Ignore storage quota errors
  }
}

function clearCopiedBlueprintsStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(COPIED_BLUEPRINTS_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

function buildBlueprintSpecFromSelection(
  nodes: readonly Node<FactoryNodeData>[],
  edges: readonly Edge<EngineeringEdgeData>[],
  selectedNodeIds: readonly string[],
  name: string,
  code: string,
): { ok: true; spec: BlueprintModuleSpec } | { ok: false; error: string } {
  const selectedSet = new Set(selectedNodeIds);
  const selectedNodes = nodes.filter((n) => selectedSet.has(n.id));
  if (selectedNodes.length < 2) {
    return {
      ok: false,
      error: '请至少框选 2 个常规生产或物流节点后再提取蓝图。',
    };
  }

  for (const n of selectedNodes) {
    if (
      n.data.buildingId === 'ore_vein' ||
      n.data.buildingId === 'magma_fissure' ||
      n.data.buildingId === 'landing_pod' ||
      n.data.buildingId === 'blueprint_module'
    ) {
      return {
        ok: false,
        error: `无法提取 [${BUILDINGS_BY_ID[n.data.buildingId].code}] ${n.data.label}：仅支持提取常规加工、物流或发电节点。`,
      };
    }
  }

  const minX = Math.min(...selectedNodes.map((n) => n.position.x));
  const minY = Math.min(...selectedNodes.map((n) => n.position.y));

  const internalNodes: BlueprintInternalNode[] = selectedNodes.map((n) => ({
    id: n.id,
    position: {
      x: Math.round(n.position.x - minX),
      y: Math.round(n.position.y - minY),
    },
    data: structuredClone(n.data),
  }));

  const internalEdges: BlueprintInternalEdge[] = [];
  for (const edge of edges) {
    if (selectedSet.has(edge.source) && selectedSet.has(edge.target)) {
      internalEdges.push({
        id: edge.id,
        source: edge.source,
        sourceHandle: edge.sourceHandle ?? 'out-0',
        target: edge.target,
        targetHandle: edge.targetHandle ?? 'in-0',
        beltTier: edge.data?.beltTier ?? 1,
        ...(edge.data?.isUnderground ? { isUnderground: true } : {}),
      });
    }
  }

  const internalTargetOccupied = new Set(
    internalEdges.map((e) => `${e.target}::${e.targetHandle ?? 'in-0'}`),
  );
  const internalSourceOccupied = new Set(
    internalEdges.map((e) => `${e.source}::${e.sourceHandle ?? 'out-0'}`),
  );

  const inputPorts: BlueprintPortMapping[] = [];
  const outputPorts: BlueprintPortMapping[] = [];

  for (const n of selectedNodes) {
    const ports = getNodePorts(n.data);
    for (const p of ports.inputs) {
      const key = `${n.id}::${p.id}`;
      if (!internalTargetOccupied.has(key)) {
        inputPorts.push({
          handleId: `in-${inputPorts.length}`,
          label: `${p.label}`,
          internalNodeId: n.id,
          internalHandleId: p.id,
          itemId: p.itemId,
          ...(p.kind ? { kind: p.kind } : {}),
        });
      }
    }
    for (const p of ports.outputs) {
      const key = `${n.id}::${p.id}`;
      if (!internalSourceOccupied.has(key)) {
        outputPorts.push({
          handleId: `out-${outputPorts.length}`,
          label: `${p.label}`,
          internalNodeId: n.id,
          internalHandleId: p.id,
          itemId: p.itemId,
          ...(p.kind ? { kind: p.kind } : {}),
        });
      }
    }
  }

  let buildCost: MaterialCost = {};
  let totalBasePowerKw = 0;
  for (const n of selectedNodes) {
    const def = BUILDINGS_BY_ID[n.data.buildingId];
    totalBasePowerKw += def.powerKw * Math.max(1, n.data.stackCount || 1);
    buildCost = mergeMaterialCosts(buildCost, computeNodeTotalBuildCost(n.data));
  }

  const templateId = `bptpl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const cleanCode = (code.trim().toUpperCase() || 'MOD').slice(0, 4);
  const cleanName = name.trim().slice(0, 40) || '提取蓝图子模块';

  return {
    ok: true,
    spec: {
      templateId,
      name: cleanName,
      code: cleanCode,
      internalNodes,
      internalEdges,
      inputPorts,
      outputPorts,
      buildCost,
      totalBasePowerKw,
    },
  };
}

function encodeBlueprintCode(spec: BlueprintModuleSpec): string {
  const json = JSON.stringify({ v: 1, bp: spec });
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `${BLUEPRINT_CODE_PREFIX}${btoa(binary)}`;
}

function decodeBlueprintCode(
  raw: string,
): { ok: true; spec: BlueprintModuleSpec } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: '请粘贴以 DSP-BP: 开头的蓝图分享代码。' };
  }
  if (!trimmed.startsWith(BLUEPRINT_CODE_PREFIX)) {
    return { ok: false, error: '格式无效：蓝图分享代码必须以 "DSP-BP:" 开头。' };
  }

  try {
    const b64 = trimmed.slice(BLUEPRINT_CODE_PREFIX.length).replace(/\s+/g, '');
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const json = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(json) as
      | { v?: number; bp?: unknown }
      | Partial<BlueprintModuleSpec>;
    const candidate =
      parsed && typeof parsed === 'object' && 'bp' in parsed
        ? parsed.bp
        : parsed;

    return sanitizeAndRecomputeBlueprint(candidate);
  } catch {
    return {
      ok: false,
      error: 'Base64 解码或 JSON 解析失败，请确认已完整复制 DSP-BP: 代码。',
    };
  }
}

function formatCostBrief(cost: MaterialCost): string {
  const parts = Object.entries(cost)
    .filter(([, amt]) => typeof amt === 'number' && amt > 0)
    .slice(0, 4)
    .map(([id, amt]) => `${ITEMS_BY_ID[id as ItemId]?.name ?? id}×${amt}`);
  const totalKeys = Object.values(cost).filter(
    (v) => typeof v === 'number' && v > 0,
  ).length;
  if (parts.length === 0) return '免消耗建材';
  return totalKeys > 4 ? `${parts.join('、')} 等` : parts.join('、');
}

interface BlueprintFeatureBadge {
  key: string;
  label: string;
  tone: SemanticTone;
}

function summarizeBlueprintV5Features(
  nodes: readonly { data: FactoryNodeData }[],
): BlueprintFeatureBadge[] {
  let sprayCount = 0;
  let pilerCount = 0;
  let speedupCount = 0;
  let extraCount = 0;
  let splitterPriorityCount = 0;

  for (const n of nodes) {
    if (n.data.buildingId === 'spray_coater') sprayCount += 1;
    if (n.data.buildingId === 'automatic_piler') pilerCount += 1;
    if (n.data.proliferatorMode === 'speedup') speedupCount += 1;
    else if (n.data.proliferatorMode === 'extra') extraCount += 1;
    if (
      n.data.buildingId === 'splitter' &&
      n.data.splitterInputPriority &&
      n.data.splitterInputPriority !== 'balanced'
    ) {
      splitterPriorityCount += 1;
    }
  }

  const badges: BlueprintFeatureBadge[] = [];
  if (sprayCount > 0) {
    badges.push({ key: 'spray', label: `喷涂×${sprayCount}`, tone: 'orange' });
  }
  if (pilerCount > 0) {
    badges.push({ key: 'piler', label: `集装×${pilerCount}`, tone: 'blue' });
  }
  if (speedupCount > 0) {
    badges.push({ key: 'speedup', label: `加速×${speedupCount}`, tone: 'orange' });
  }
  if (extraCount > 0) {
    badges.push({ key: 'extra', label: `增产×${extraCount}`, tone: 'teal' });
  }
  if (splitterPriorityCount > 0) {
    badges.push({
      key: 'split-in',
      label: `入优先×${splitterPriorityCount}`,
      tone: 'teal',
    });
  }
  return badges;
}

function getNodeV5PreviewTag(data: FactoryNodeData): BlueprintFeatureBadge | null {
  if (data.buildingId === 'spray_coater') {
    return { key: 'spr', label: '喷涂机', tone: 'orange' };
  }
  if (data.buildingId === 'automatic_piler') {
    return { key: 'pil', label: '集装机', tone: 'blue' };
  }
  if (data.buildingId === 'splitter' && data.splitterInputPriority) {
    if (data.splitterInputPriority === 'top_priority') {
      return { key: 'in-top', label: '上入口优先', tone: 'teal' };
    }
    if (data.splitterInputPriority === 'bottom_priority') {
      return { key: 'in-bot', label: '下入口优先', tone: 'teal' };
    }
  }
  if (data.proliferatorMode === 'speedup') {
    return { key: 'prolif-spd', label: '生产加速', tone: 'orange' };
  }
  if (data.proliferatorMode === 'extra') {
    return { key: 'prolif-ext', label: '额外产出', tone: 'teal' };
  }
  return null;
}

export function PackBlueprintDialog({
  open,
  onOpenChange,
  selectedNodeIds,
  initialTab,
}: PackBlueprintDialogProps) {
  const [tab, setTab] = useState<DialogTab>(initialTab ?? 'pack');
  const [name, setName] = useState('标准产线子模块');
  const [code, setCode] = useState('MOD');
  const [importText, setImportText] = useState('');
  const [lastExportCode, setLastExportCode] = useState<string>('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const visitorMode = useAuthStore((s) => s.visitorMode);
  const isVisitor = visitorMode.active;

  const activeGraph = useGraphStore((s) => s.graphs[s.activeBoardId]);
  const savedBlueprints = useGraphStore((s) => s.savedBlueprints);
  const packNodesToBlueprint = useGraphStore((s) => s.packNodesToBlueprint);

  // Sync tab when dialog opens with explicit initialTab or insufficient selection
  useEffect(() => {
    if (!open) return;
    if (initialTab) {
      setTab(initialTab);
    } else if (selectedNodeIds.length < 2) {
      setTab('share');
    } else {
      setTab('pack');
    }
    if (isVisitor && (visitorMode.ownerDisplayName || visitorMode.ownerUsername)) {
      setName(`${visitorMode.ownerDisplayName || visitorMode.ownerUsername}·精选产线`);
      setCode('CPY');
    }
  }, [
    initialTab,
    isVisitor,
    open,
    selectedNodeIds.length,
    visitorMode.ownerDisplayName,
    visitorMode.ownerUsername,
  ]);

  // Automatically merge blueprints copied during visitor mode back into own home planet library
  useEffect(() => {
    if (isVisitor) return;
    const pending = readCopiedBlueprints();
    if (pending.length === 0) return;

    const currentSaved = useGraphStore.getState().savedBlueprints;
    const existingIds = new Set(currentSaved.map((b) => b.templateId));
    const toMerge = pending.filter((b) => !existingIds.has(b.templateId));

    if (toMerge.length > 0) {
      useGraphStore.setState((s) => ({
        savedBlueprints: [...s.savedBlueprints, ...toMerge],
        revision: s.revision + 1,
      }));
      toast.success(`已同步 ${toMerge.length} 套串门提取的蓝图至你的蓝图库`, {
        description: '现可在左侧 [05 // 封装子模块] 中直接拖拽建造。',
      });
    }
    clearCopiedBlueprintsStorage();
  }, [isVisitor]);

  const preview = useMemo(() => {
    if (!activeGraph) {
      return {
        nodes: [],
        inCount: 0,
        outCount: 0,
        internalEdgeCount: 0,
        invalidNodes: [] as Node<FactoryNodeData>[],
        v5Features: [] as BlueprintFeatureBadge[],
      };
    }
    const idSet = new Set(selectedNodeIds);
    const nodes = activeGraph.nodes.filter((n) => idSet.has(n.id));
    const invalidNodes = nodes.filter(
      (n) =>
        n.data.buildingId === 'ore_vein' ||
        n.data.buildingId === 'magma_fissure' ||
        n.data.buildingId === 'landing_pod' ||
        n.data.buildingId === 'blueprint_module',
    );
    const internalEdges = activeGraph.edges.filter(
      (e) => idSet.has(e.source) && idSet.has(e.target),
    );
    const inOccupied = new Set(
      internalEdges.map((e) => `${e.target}::${e.targetHandle ?? 'in-0'}`),
    );
    const outOccupied = new Set(
      internalEdges.map((e) => `${e.source}::${e.sourceHandle ?? 'out-0'}`),
    );
    let inCount = 0;
    let outCount = 0;
    for (const n of nodes) {
      const p = getNodePorts(n.data);
      inCount += p.inputs.filter((pt) => !inOccupied.has(`${n.id}::${pt.id}`)).length;
      outCount += p.outputs.filter((pt) => !outOccupied.has(`${n.id}::${pt.id}`)).length;
    }
    return {
      nodes,
      inCount,
      outCount,
      internalEdgeCount: internalEdges.length,
      invalidNodes,
      v5Features: summarizeBlueprintV5Features(nodes),
    };
  }, [activeGraph, selectedNodeIds]);

  const decodedImport = useMemo(() => {
    if (!importText.trim()) return null;
    return decodeBlueprintCode(importText);
  }, [importText]);

  const handleConfirmPack = () => {
    if (isVisitor) {
      if (!activeGraph) return;
      const built = buildBlueprintSpecFromSelection(
        activeGraph.nodes,
        activeGraph.edges,
        selectedNodeIds,
        name,
        code,
      );
      if (!built.ok) {
        toast.warning('提取失败', { description: built.error });
        return;
      }
      // Strictly DO NOT modify colleague's canvas nodes/edges!
      appendCopiedBlueprintToStorage(built.spec);
      useGraphStore.setState((s) => ({
        savedBlueprints: [...s.savedBlueprints, structuredClone(built.spec)],
      }));
      toast.success('已提取同事产线至我的蓝图库', {
        description: `[${built.spec.code}] ${built.spec.name} · 返回自己母星后可在左侧 [05 // 封装子模块] 直接拖拽建造！`,
      });
      onOpenChange(false);
      return;
    }

    const res = packNodesToBlueprint(selectedNodeIds, name, code);
    if (!res.ok) {
      toast.warning('封装失败', { description: res.error });
      return;
    }
    toast.success('已封装为子模块并存入左侧蓝图库', {
      description: `[${res.node.data.blueprint?.code ?? 'MOD'}] ${res.node.data.label}`,
    });
    onOpenChange(false);
  };

  const handleCopyBlueprintCode = async (bp: BlueprintModuleSpec) => {
    const encoded = encodeBlueprintCode(bp);
    setLastExportCode(encoded);
    setCopiedId(bp.templateId);
    setTimeout(() => {
      setCopiedId((prev) => (prev === bp.templateId ? null : prev));
    }, 1800);

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(encoded);
        toast.success(`已复制 [${bp.code}] ${bp.name} 蓝图分享码`, {
          description: '可直接发送给同事，对方粘贴导入即可复用此产线！',
        });
        return;
      }
    } catch {
      // Fallback below
    }
    toast.info('已生成 DSP-BP: 蓝图代码', {
      description: '请从下方预览框手动复制完整分享码。',
    });
  };

  const handleImportCode = () => {
    const res = decodeBlueprintCode(importText);
    if (!res.ok) {
      toast.warning('蓝图导入失败', { description: res.error });
      return;
    }

    if (isVisitor) {
      appendCopiedBlueprintToStorage(res.spec);
      useGraphStore.setState((s) => ({
        savedBlueprints: [...s.savedBlueprints, structuredClone(res.spec)],
      }));
      toast.success(`已暂存导入蓝图 [${res.spec.code}] ${res.spec.name}`, {
        description: '返回自己母星后将自动出现在左侧 [05 // 封装子模块] 中。',
      });
    } else {
      useGraphStore.setState((s) => ({
        savedBlueprints: [...s.savedBlueprints, res.spec],
        revision: s.revision + 1,
      }));
      toast.success(`已导入蓝图 [${res.spec.code}] ${res.spec.name}`, {
        description: '现可在左侧 [05 // 封装子模块] 直接拖拽建造！',
      });
    }
    setImportText('');
  };

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title={isVisitor ? 'VISITOR BLUEPRINT' : 'BLUEPRINT STUDIO'}
      subtitle={
        isVisitor
          ? '提取同事产线至我的蓝图库 & 分享码'
          : '封装子模块 (黑盒蓝图) & 分享码'
      }
      description={
        isVisitor
          ? '只读串门模式：框选同事画布上的常规产线节点即可安全提取到个人蓝图库，绝不修改对方画布。'
          : '将框选的加工/物流节点打包为单个紧凑模块，或使用 DSP-BP: 蓝图码与同事一键分享导入。'
      }
      size="lg"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <span className="text-[11px] text-fg-muted">
            {tab === 'pack'
              ? isVisitor
                ? '提取的蓝图自动持久化，返回母星后即刻可用'
                : '封装后自动归档至左侧 [05 // 封装子模块]'
              : '支持 DSP-BP: Base64 文本跨账号无损分享'}
          </span>
          <div className="flex items-center gap-2">
            <AppButton size="sm" onClick={() => onOpenChange(false)}>
              关闭
            </AppButton>
            {tab === 'pack' ? (
              <AppButton
                size="sm"
                variant="primary"
                disabled={
                  preview.nodes.length < 2 || preview.invalidNodes.length > 0
                }
                onClick={handleConfirmPack}
              >
                {isVisitor ? (
                  <>
                    <Download className="h-3.5 w-3.5" />
                    <span>提取至我的蓝图库</span>
                  </>
                ) : (
                  <>
                    <Package className="h-3.5 w-3.5" />
                    <span>确认封装并归档</span>
                  </>
                )}
              </AppButton>
            ) : null}
          </div>
        </div>
      }
    >
      <AppTabs
        value={tab}
        onValueChange={(v) => setTab(v as DialogTab)}
        listClassName="grid w-full grid-cols-2"
        items={[
          {
            value: 'pack',
            label: isVisitor ? '提取同事产线' : '封装选中节点',
            badge:
              preview.nodes.length >= 2 ? (
                <StateTag tone="purple">{preview.nodes.length}</StateTag>
              ) : null,
          },
          {
            value: 'share',
            label: 'DSP-BP: 分享码导入/导出',
            badge:
              savedBlueprints.length > 0 ? (
                <StateTag tone="blue">{savedBlueprints.length}</StateTag>
              ) : null,
          },
        ]}
      >
        {/* ============== TAB 1: PACK / VISITOR COPY ============== */}
        <AppTabsContent value="pack" className="mt-3 space-y-3 focus:outline-none">
          {isVisitor ? (
            <div className="flex items-start gap-2 rounded-[4px] border border-amber/60 border-l-2 border-l-amber bg-amber-soft px-3 py-2 text-[11.5px] text-amber">
              <Eye className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <div className="font-bold">
                  只读观摩提取模式 · 正在查看 [
                  {visitorMode.ownerDisplayName || visitorMode.ownerUsername}] 的星球
                </div>
                <div className="mt-0.5 text-[11px] text-fg-secondary">
                  提取操作不会改动对方画布上的任何节点与连线；提取后的蓝图将安全保存至本地蓝图库，返回母星即可在左侧{' '}
                  <strong className="text-quantum">05 // 封装子模块</strong> 拖拽建造。
                </div>
              </div>
            </div>
          ) : null}

          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2 space-y-1">
              <label className="text-[10.5px] text-fg-muted">子模块名称</label>
              <AppInput
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：磁线圈标准阵列"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[10.5px] text-fg-muted">代号 (2~4字)</label>
              <AppInput
                value={code}
                maxLength={4}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="MOD"
              />
            </div>
          </div>

          <ModuleBox
            title={
              isVisitor
                ? 'EXTRACT PREVIEW // 待提取产线拓扑预览'
                : 'TOPOLOGY // 封装结构预览'
            }
            status={<StateTag tone="purple">{preview.nodes.length} UNITS</StateTag>}
          >
            {preview.nodes.length < 2 ? (
              <div className="py-3 text-center text-[11.5px] text-fg-muted">
                当前仅选中 {preview.nodes.length} 个节点。请先在画布中按住{' '}
                <strong className="text-fg-primary">Shift</strong> 框选或点选至少{' '}
                <strong className="text-teal">2 个</strong>常规加工/物流节点。
              </div>
            ) : (
              <>
                {preview.invalidNodes.length > 0 ? (
                  <div className="mb-2 rounded-[3px] border border-danger/50 bg-danger-soft px-2.5 py-1.5 text-[11px] text-danger">
                    选区包含不可封装节点（天然矿脉 / 岩浆裂缝 / 着陆舱 / 已有蓝图模块）：
                    {preview.invalidNodes.map((n) => n.data.label).join('、')}，请取消勾选后再试。
                  </div>
                ) : null}
                <KvRow label="包含内部建筑" value={`${preview.nodes.length} 个`} />
                <KvRow
                  label="内部闭合连线"
                  value={`${preview.internalEdgeCount} 条`}
                />
                <KvRow
                  label="暴露外部端口"
                  value={`${preview.inCount} 进 / ${preview.outCount} 出`}
                  tone="teal"
                />
                {preview.v5Features.length > 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5 text-[11px]">
                    <span className="text-fg-secondary">增产 / 集装配置</span>
                    <div className="flex flex-wrap items-center gap-1">
                      {preview.v5Features.map((feat) => (
                        <StateTag
                          key={feat.key}
                          tone={feat.tone}
                          className="text-[10px]"
                        >
                          {feat.label}
                        </StateTag>
                      ))}
                    </div>
                  </div>
                ) : null}
                <div className="mt-2 max-h-[150px] space-y-1 overflow-y-auto border-t border-subtle pt-2">
                  {preview.nodes.map((n) => {
                    const def = BUILDINGS_BY_ID[n.data.buildingId];
                    const v5Tag = getNodeV5PreviewTag(n.data);
                    return (
                      <div
                        key={n.id}
                        className="flex items-center justify-between gap-1.5 rounded-[2px] border border-subtle bg-panel px-2 py-1 text-[11px]"
                      >
                        <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                          <GameIcon
                            kind="building"
                            id={n.data.buildingId}
                            size={14}
                            fallbackCode={def.code}
                            fallbackTone={def.accent}
                          />
                          <span className="truncate">{n.data.label}</span>
                        </span>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {v5Tag ? (
                            <StateTag tone={v5Tag.tone} className="text-[9.5px]">
                              {v5Tag.label}
                            </StateTag>
                          ) : null}
                          <span className="text-[10px] text-fg-muted tabular-nums">
                            ×{n.data.stackCount}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </ModuleBox>
        </AppTabsContent>

        {/* ============== TAB 2: DSP-BP: SHARE CODE ============== */}
        <AppTabsContent value="share" className="mt-3 space-y-3 focus:outline-none">
          {/* Export Saved Blueprints */}
          <ModuleBox
            title="EXPORT // 导出蓝图分享码 (DSP-BP:)"
            status={
              <StateTag tone="blue">{savedBlueprints.length} SAVED</StateTag>
            }
          >
            {savedBlueprints.length > 0 ? (
              <div className="max-h-[175px] space-y-1.5 overflow-y-auto pr-0.5">
                {savedBlueprints.map((bp) => {
                  const isCopied = copiedId === bp.templateId;
                  const bpFeatures = summarizeBlueprintV5Features(bp.internalNodes);
                  return (
                    <div
                      key={bp.templateId}
                      className="flex items-center justify-between gap-2 rounded-[3px] border border-subtle border-l-2 border-l-quantum bg-panel px-2.5 py-1.5"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-[12px] font-bold text-fg-primary">
                          <span className="rounded-[2px] border border-quantum/40 bg-quantum-soft px-1 text-[10px] text-quantum">
                            {bp.code}
                          </span>
                          <span className="truncate">{bp.name}</span>
                        </div>
                        <div className="text-[10.5px] text-fg-muted tabular-nums">
                          {bp.internalNodes.length} 建筑 · {bp.inputPorts.length} 进 /{' '}
                          {bp.outputPorts.length} 出 · {formatCostBrief(bp.buildCost)}
                        </div>
                        {bpFeatures.length > 0 ? (
                          <div className="mt-1 flex flex-wrap items-center gap-1">
                            {bpFeatures.map((feat) => (
                              <StateTag
                                key={feat.key}
                                tone={feat.tone}
                                className="text-[9.5px]"
                              >
                                {feat.label}
                              </StateTag>
                            ))}
                          </div>
                        ) : null}
                      </div>
                      <AppButton
                        size="xs"
                        variant={isCopied ? 'primary' : 'default'}
                        onClick={() => void handleCopyBlueprintCode(bp)}
                      >
                        {isCopied ? (
                          <>
                            <Check className="h-3 w-3" />
                            <span>已复制</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            <span>复制分享码</span>
                          </>
                        )}
                      </AppButton>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="py-3 text-center text-[11.5px] text-fg-muted">
                当前蓝图库为空。可先框选 ≥2 个节点封装子模块，或在下方粘贴同事的{' '}
                <strong className="text-sky">DSP-BP:</strong> 分享码导入。
              </div>
            )}

            {lastExportCode ? (
              <div className="mt-2 space-y-1 border-t border-subtle pt-2">
                <div className="flex items-center justify-between text-[10.5px] text-fg-muted">
                  <span className="inline-flex items-center gap-1">
                    <Share2 className="h-3 w-3 text-teal" />
                    <span>最新生成的 DSP-BP: 分享码（可直接全选复制）</span>
                  </span>
                </div>
                <textarea
                  readOnly
                  value={lastExportCode}
                  onFocus={(e) => e.currentTarget.select()}
                  rows={2}
                  className="w-full resize-none rounded-[3px] border border-subtle bg-base px-2 py-1.5 font-mono text-[10.5px] text-teal focus:border-teal focus:outline-none"
                />
              </div>
            ) : null}
          </ModuleBox>

          {/* Import DSP-BP: Code */}
          <ModuleBox
            title="IMPORT // 粘贴导入 DSP-BP: 蓝图代码"
            status={<StateTag tone="teal">BASE64</StateTag>}
          >
            <div className="space-y-2">
              <textarea
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                rows={3}
                placeholder="在此粘贴以 DSP-BP: 开头的完整蓝图分享代码..."
                className={cn(
                  'w-full resize-none rounded-[3px] border bg-base px-2.5 py-2 font-mono text-[11px] text-fg-primary placeholder:text-fg-muted focus:outline-none',
                  decodedImport && !decodedImport.ok
                    ? 'border-danger focus:border-danger'
                    : decodedImport?.ok
                      ? 'border-teal focus:border-teal'
                      : 'border-strong focus:border-teal',
                )}
              />

              {decodedImport ? (
                decodedImport.ok ? (
                  <div className="space-y-1 rounded-[3px] border border-teal/50 border-l-2 border-l-teal bg-panel p-2 text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-fg-primary">
                        [{decodedImport.spec.code}] {decodedImport.spec.name}
                      </span>
                      <StateTag tone="teal">校验通过</StateTag>
                    </div>
                    <div className="text-fg-secondary tabular-nums">
                      包含 {decodedImport.spec.internalNodes.length} 个建筑 /{' '}
                      {decodedImport.spec.internalEdges.length} 条连线 · 端口{' '}
                      {decodedImport.spec.inputPorts.length} 进 /{' '}
                      {decodedImport.spec.outputPorts.length} 出
                    </div>
                    <div className="text-[10.5px] text-fg-muted">
                      建造造价：{formatCostBrief(decodedImport.spec.buildCost)}
                    </div>
                    {(() => {
                      const importFeatures = summarizeBlueprintV5Features(
                        decodedImport.spec.internalNodes,
                      );
                      if (importFeatures.length === 0) return null;
                      return (
                        <div className="flex flex-wrap items-center gap-1 pt-0.5">
                          {importFeatures.map((feat) => (
                            <StateTag
                              key={feat.key}
                              tone={feat.tone}
                              className="text-[9.5px]"
                            >
                              {feat.label}
                            </StateTag>
                          ))}
                        </div>
                      );
                    })()}
                  </div>
                ) : (
                  <div className="rounded-[3px] border border-danger/50 bg-danger-soft px-2.5 py-1.5 text-[11px] text-danger">
                    {decodedImport.error}
                  </div>
                )
              ) : null}

              <div className="flex items-center justify-end gap-2">
                {importText.trim() ? (
                  <AppButton size="xs" onClick={() => setImportText('')}>
                    清空
                  </AppButton>
                ) : null}
                <AppButton
                  size="sm"
                  variant="primary"
                  disabled={!decodedImport?.ok}
                  onClick={handleImportCode}
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>导入到我的蓝图库</span>
                </AppButton>
              </div>
            </div>
          </ModuleBox>
        </AppTabsContent>
      </AppTabs>
    </AppDialog>
  );
}
