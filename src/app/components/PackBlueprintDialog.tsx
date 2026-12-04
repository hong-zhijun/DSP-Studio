import { Package } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  AppButton,
  AppDialog,
  AppInput,
  GameIcon,
  KvRow,
  ModuleBox,
  StateTag,
  toast,
} from '@/components/ui';
import { BUILDINGS_BY_ID } from '@/data/buildings';
import { getNodePorts } from '@/data/ports';
import { useGraphStore } from '@/stores';

export interface PackBlueprintDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectedNodeIds: string[];
}

export function PackBlueprintDialog({
  open,
  onOpenChange,
  selectedNodeIds,
}: PackBlueprintDialogProps) {
  const [name, setName] = useState('蓝糖生产子模块');
  const [code, setCode] = useState('MOD');

  const activeGraph = useGraphStore((s) => s.graphs[s.activeBoardId]);
  const packNodesToBlueprint = useGraphStore((s) => s.packNodesToBlueprint);

  const preview = useMemo(() => {
    if (!activeGraph) {
      return { nodes: [], inCount: 0, outCount: 0, internalEdgeCount: 0 };
    }
    const idSet = new Set(selectedNodeIds);
    const nodes = activeGraph.nodes.filter((n) => idSet.has(n.id));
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
    };
  }, [activeGraph, selectedNodeIds]);

  const handleConfirmPack = () => {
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

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title="BLUEPRINT PACK"
      subtitle="封装子模块 (黑盒蓝图)"
      description="将框选的加工/物流节点打包为单个紧凑模块，保留全部未闭合外部端口与真实内部演算。"
      size="md"
      footer={
        <>
          <AppButton size="sm" onClick={() => onOpenChange(false)}>
            取消
          </AppButton>
          <AppButton
            size="sm"
            variant="primary"
            disabled={preview.nodes.length < 2}
            onClick={handleConfirmPack}
          >
            <Package className="h-3.5 w-3.5" />
            <span>确认封装并归档</span>
          </AppButton>
        </>
      }
    >
      <div className="space-y-3">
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
          title="TOPOLOGY // 封装结构预览"
          status={<StateTag tone="purple">{preview.nodes.length} UNITS</StateTag>}
        >
          <KvRow label="包含内部建筑" value={`${preview.nodes.length} 个`} />
          <KvRow label="内部闭合连线" value={`${preview.internalEdgeCount} 条`} />
          <KvRow
            label="暴露外部端口"
            value={`${preview.inCount} 进 / ${preview.outCount} 出`}
            tone="teal"
          />
          <div className="mt-2 max-h-[140px] space-y-1 overflow-y-auto border-t border-subtle pt-2">
            {preview.nodes.map((n) => {
              const def = BUILDINGS_BY_ID[n.data.buildingId];
              return (
                <div
                  key={n.id}
                  className="flex items-center justify-between rounded-[2px] border border-subtle bg-panel px-2 py-1 text-[11px]"
                >
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <GameIcon
                      kind="building"
                      id={n.data.buildingId}
                      size={14}
                      fallbackCode={def.code}
                      fallbackTone={def.accent}
                    />
                    <span className="truncate">{n.data.label}</span>
                  </span>
                  <span className="text-[10px] text-fg-muted tabular-nums">
                    ×{n.data.stackCount}
                  </span>
                </div>
              );
            })}
          </div>
        </ModuleBox>
      </div>
    </AppDialog>
  );
}
