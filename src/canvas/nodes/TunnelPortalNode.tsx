import {
  useUpdateNodeInternals,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import {
  ArrowRight,
  Layers,
  RotateCw,
  Trash2,
} from 'lucide-react';
import { memo, useCallback, useEffect, useRef } from 'react';
import {
  AppContextMenu,
  toast,
  useConfirm,
  type AppMenuEntry,
} from '@/components/ui';
import { cn } from '@/lib/cn';
import {
  demolishNodeWithRefund,
  tryBatchRotateNodes,
} from '@/services/factoryActions';
import { useAuthStore, useGraphStore, useNodeRuntime } from '@/stores';
import type { FactoryNodeData } from '@/types';
import { EngineeringHandle } from '../components/EngineeringHandle';
import { getRotationSpec, normalizeNodeRotation } from '../rotation';
import { useCanvasInteractionStore } from '../useCanvasInteractionStore';

/**
 * Compact 20x20px (1x1 CAD grid cell) underground tunnel hood splicing directly
 * onto conveyor belts, replacing full-size building cards for clean belt routing.
 */
export const TunnelPortalNode = memo(function TunnelPortalNode({
  id,
  data,
  selected,
}: NodeProps<Node<FactoryNodeData>>) {
  const runtime = useNodeRuntime(id);
  const isVisitor = useAuthStore((s) => s.visitorMode.active);
  const isConflicting = useCanvasInteractionStore((s) =>
    s.conflictingNodeIds.has(id),
  );
  const confirm = useConfirm();
  const updateNodeInternals = useUpdateNodeInternals();

  const rotation = normalizeNodeRotation(data.rotation);
  const rotationSpec = getRotationSpec(rotation);
  const isExit = data.tunnelRole === 'exit';
  const tunnelCode = data.tunnelCode ?? 'TUN';
  const portSig = `${rotation}|${isExit ? 1 : 0}`;
  const prevSigRef = useRef<string | null>(null);

  useEffect(() => {
    if (prevSigRef.current !== null && prevSigRef.current !== portSig) {
      updateNodeInternals(id);
    }
    prevSigRef.current = portSig;
  }, [id, portSig, updateNodeInternals]);

  const getMenuItems = useCallback((): AppMenuEntry[] => {
    const roleLabel = isExit ? '出地口' : '入地口';
    if (isVisitor) {
      return [
        { type: 'label', id: 'tun-ro', label: `READ-ONLY // ${tunnelCode} ${roleLabel}` },
        {
          id: 'tun-inspect',
          label: '在检视面板查看详情',
          onSelect: () => useGraphStore.getState().setSelectedNodeId(id),
        },
      ];
    }

    const entries: AppMenuEntry[] = [
      { type: 'label', id: 'tun-hdr', label: `TUNNEL // ${tunnelCode} ${roleLabel}` },
    ];

    if (data.tunnelPairId) {
      entries.push(
        {
          id: 'tun-select-pair',
          label: '选中整组隧道（便于整体平移）',
          icon: <Layers className="h-3.5 w-3.5 text-teal" />,
          onSelect: () => {
            useGraphStore.getState().selectNodeIds([id, data.tunnelPairId!]);
          },
        },
        {
          id: 'tun-jump-partner',
          label: isExit ? '选中配对入地口' : '选中配对出地口',
          icon: <ArrowRight className="h-3.5 w-3.5 text-sky" />,
          onSelect: () => {
            useGraphStore.getState().setSelectedNodeId(data.tunnelPairId!);
          },
        },
      );
    }

    entries.push(
      {
        id: 'tun-rotate',
        label: `顺时针旋转整组隧道 90° (${rotationSpec.shortLabel})`,
        icon: <RotateCw className="h-3.5 w-3.5 text-teal" />,
        shortcut: 'R',
        onSelect: () => {
          tryBatchRotateNodes([id], true);
        },
      },
      { type: 'separator', id: 'tun-sep' },
      {
        id: 'tun-delete',
        label: '拆除地下隧道（成对退还建材）',
        icon: <Trash2 className="h-3.5 w-3.5" />,
        shortcut: 'Del',
        danger: true,
        onSelect: () => {
          void confirm({
            title: 'DEMOLISH TUNNEL',
            subtitle: `确认拆除地下隧道 ${tunnelCode}`,
            tone: 'danger',
            confirmText: '确认拆除',
            message: `确定拆除地下隧道 ${tunnelCode}（含入地口、出地口及关联通道）吗？消耗的建材将全额退回背包。`,
          }).then((ok) => {
            if (ok && demolishNodeWithRefund(id)) {
              toast.warning('已拆除地下隧道并退还建材', {
                description: tunnelCode,
              });
            }
          });
        },
      },
    );

    return entries;
  }, [confirm, data.tunnelPairId, id, isExit, isVisitor, rotationSpec.shortLabel, tunnelCode]);

  const status = runtime?.status ?? 'IDLE';
  const isBlocked = status === 'BLOCKED';
  const isFlowing = status === 'SYNC' || status === 'RUN';
  const throughput = runtime?.throughputPerMin ?? 0;

  return (
    <AppContextMenu getItems={getMenuItems}>
      <div
        onContextMenu={(e) => {
          e.stopPropagation();
          useGraphStore.getState().setSelectedNodeId(id);
        }}
        title={`地下隧道 ${tunnelCode} (${isExit ? '出地口' : '入地口'}) · ${throughput.toFixed(0)}/m · 单拖伸缩长度 / 框选双口整体平移 / 按 R 旋转`}
        className={cn(
          'group relative flex h-[20px] w-[20px] items-center justify-center rounded-[2px] border-[1.5px] bg-panel shadow-panel transition-colors select-none',
          isConflicting
            ? 'border-danger bg-danger-soft ring-2 ring-danger/60'
            : selected
              ? 'border-teal ring-2 ring-teal/35'
              : isBlocked
                ? 'border-danger'
                : isFlowing
                  ? isExit
                    ? 'border-teal'
                    : 'border-sky'
                  : 'border-strong hover:border-teal',
        )}
      >
        {/* Crisp CAD subterranean ramp hood icon rotated to belt flow direction */}
        <svg
          viewBox="0 0 20 20"
          aria-hidden="true"
          className="pointer-events-none h-[16px] w-[16px]"
          style={{ transform: `rotate(${rotation}deg)` }}
        >
          {isExit ? (
            <>
              {/* Underground shaft on left (ug-in) rising out to surface right (out-0) */}
              <rect
                x="1"
                y="3"
                width="9"
                height="14"
                rx="1"
                fill="var(--bg-base)"
                stroke="var(--border-strong)"
                strokeWidth="1"
              />
              <line
                x1="3.5"
                y1="5.5"
                x2="3.5"
                y2="14.5"
                stroke={
                  isConflicting || isBlocked
                    ? 'var(--accent-red)'
                    : 'var(--accent-teal)'
                }
                strokeWidth="2"
              />
              <path
                d="M10.5 6.5 L15.5 10 L10.5 13.5"
                fill="none"
                stroke={
                  isConflicting || isBlocked
                    ? 'var(--accent-red)'
                    : isFlowing
                      ? 'var(--accent-teal)'
                      : 'var(--fg-secondary)'
                }
                strokeWidth="2"
                strokeLinecap="square"
                strokeLinejoin="miter"
              />
            </>
          ) : (
            <>
              {/* Surface belt on left (in-0) diving into dark subterranean hood on right (ug-out) */}
              <rect
                x="10"
                y="3"
                width="9"
                height="14"
                rx="1"
                fill="var(--bg-base)"
                stroke="var(--border-strong)"
                strokeWidth="1"
              />
              <line
                x1="16.5"
                y1="5.5"
                x2="16.5"
                y2="14.5"
                stroke={
                  isConflicting || isBlocked
                    ? 'var(--accent-red)'
                    : 'var(--accent-blue)'
                }
                strokeWidth="2"
              />
              <path
                d="M4.5 6.5 L9.5 10 L4.5 13.5"
                fill="none"
                stroke={
                  isConflicting || isBlocked
                    ? 'var(--accent-red)'
                    : isFlowing
                      ? 'var(--accent-blue)'
                      : 'var(--fg-secondary)'
                }
                strokeWidth="2"
                strokeLinecap="square"
                strokeLinejoin="miter"
              />
            </>
          )}
        </svg>

        {/* Micro tunnel code tag floating cleanly outside the 1x1 grid footprint */}
        <span
          className={cn(
            'pointer-events-none absolute -top-[14px] left-1/2 -translate-x-1/2 whitespace-nowrap rounded-[2px] border px-1 py-0 font-mono text-[8.5px] font-bold leading-[12px] tracking-tight transition-opacity',
            isConflicting
              ? 'border-danger bg-panel text-danger opacity-100'
              : selected
                ? 'border-teal bg-panel text-teal opacity-100'
                : isExit
                  ? 'border-subtle bg-panel/90 text-teal opacity-85 group-hover:opacity-100'
                  : 'border-subtle bg-panel/90 text-sky opacity-85 group-hover:opacity-100',
          )}
        >
          {tunnelCode}
          {isExit ? '↑' : '↓'}
        </span>

        {isExit ? (
          <>
            <EngineeringHandle
              nodeId={id}
              id="ug-in"
              direction="in"
              position={rotationSpec.inputPosition}
              size="sm"
              title={`地下通道接入 (${rotationSpec.inputSideLabel})`}
              className="!border-dashed !opacity-60"
            />
            <EngineeringHandle
              nodeId={id}
              id="out-0"
              direction="out"
              position={rotationSpec.outputPosition}
              size="sm"
              title={`地上出地口 (${rotationSpec.outputSideLabel})`}
            />
          </>
        ) : (
          <>
            <EngineeringHandle
              nodeId={id}
              id="in-0"
              direction="in"
              position={rotationSpec.inputPosition}
              size="sm"
              title={`地上入地口 (${rotationSpec.inputSideLabel})`}
            />
            <EngineeringHandle
              nodeId={id}
              id="ug-out"
              direction="out"
              position={rotationSpec.outputPosition}
              size="sm"
              title={`地下通道输出 (${rotationSpec.outputSideLabel})`}
              className="!border-dashed !opacity-60"
            />
          </>
        )}
      </div>
    </AppContextMenu>
  );
});
