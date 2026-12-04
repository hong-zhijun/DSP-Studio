import { Activity } from 'lucide-react';
import {
  AppButton,
  AppDrawer,
  GameIcon,
  KvRow,
  ModuleBox,
  SegmentedBar,
  StateTag,
  toast,
} from '@/components/ui';
import { BUILDINGS_BY_ID } from '@/data/buildings';
import { engineClient } from '@/services/engineClient';
import { useAuthStore, useGraphStore, useRuntimeStore } from '@/stores';

export interface TelemetryDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function TelemetryDrawer({ open, onOpenChange }: TelemetryDrawerProps) {
  const boards = useGraphStore((s) => s.boards);
  const activeBoardId = useGraphStore((s) => s.activeBoardId);
  const graphs = useGraphStore((s) => s.graphs);
  const isVisitor = useAuthStore((s) => s.visitorMode.active);

  const workerConnected = useRuntimeStore((s) => s.workerConnected);
  const tickCount = useRuntimeStore((s) => s.tickCount);
  const simTimeSec = useRuntimeStore((s) => s.simTimeSec);
  const tickRateHz = useRuntimeStore((s) => s.tickRateHz);
  const lastTickDurationMs = useRuntimeStore((s) => s.lastTickDurationMs);
  const nodesById = useRuntimeStore((s) => s.nodesById);
  const global = useRuntimeStore((s) => s.global);

  const activeGraph = graphs[activeBoardId];

  const handleSimulateOfflineCatchup = () => {
    engineClient.send({ type: 'STEP_OFFLINE', elapsedMs: 10000 });
    toast.info('已触发离线时间差快进结算', {
      description: 'Worker 已按固定步长补算 +10.0s 产线仿真。',
    });
  };

  return (
    <AppDrawer
      open={open}
      onOpenChange={onOpenChange}
      title="TELEMETRY BUS"
      subtitle="全星系电网与产线瓶颈诊断"
      side="right"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <AppButton
            size="sm"
            disabled={isVisitor}
            onClick={handleSimulateOfflineCatchup}
          >
            <Activity className="h-3.5 w-3.5 text-sky" />
            <span>离线补算 (+10s)</span>
          </AppButton>
          <AppButton size="sm" onClick={() => onOpenChange(false)}>
            关闭
          </AppButton>
        </div>
      }
    >
      <div className="space-y-3">
        <ModuleBox
          title="GRID & WORKER // 电网与计算引擎"
          status={
            <StateTag tone={workerConnected ? 'teal' : 'red'}>
              {workerConnected ? 'ONLINE' : 'OFFLINE'}
            </StateTag>
          }
        >
          <KvRow
            label="发电 / 负载"
            value={`${(global.powerGenKw / 1000).toFixed(2)} / ${(global.powerReqKw / 1000).toFixed(2)} MW`}
            tone={global.powerSatisfaction < 0.99 ? 'orange' : 'teal'}
          />
          <KvRow
            label="供电满足率"
            value={`${Math.round(global.powerSatisfaction * 100)}%`}
            tone={global.powerSatisfaction < 0.99 ? 'red' : 'teal'}
          />
          <KvRow
            label="戴森云功率"
            value={`${(global.dysonOrbitPowerKw / 1000).toFixed(2)} MW (${global.dysonSolarSails} 帆)`}
            tone="orange"
          />
          <KvRow label="调度频率" value={`${tickRateHz.toFixed(1)} Hz`} />
          <KvRow label="单帧耗时" value={`${lastTickDurationMs.toFixed(2)} ms`} />
          <KvRow label="累计 Tick" value={tickCount.toLocaleString()} />
          <KvRow label="仿真时钟" value={`${simTimeSec.toFixed(1)} s`} tone="blue" />
        </ModuleBox>

        <ModuleBox
          title="BOARDS // 星球画布概览"
          status={<span className="text-fg-muted">{boards.length} PLANETS</span>}
        >
          <div className="space-y-1.5">
            {boards.map((board) => {
              const g = graphs[board.id];
              const isActive = board.id === activeBoardId;
              return (
                <div
                  key={board.id}
                  className="flex items-center justify-between rounded-[3px] border border-subtle bg-panel px-2.5 py-1.5 text-[11.5px]"
                >
                  <span className="truncate font-medium text-fg-primary">
                    [{board.code}] {board.name}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="text-[10.5px] text-fg-muted tabular-nums">
                      {g?.nodes.length ?? 0}N / {g?.edges.length ?? 0}E
                    </span>
                    {isActive ? <StateTag tone="teal">ACTIVE</StateTag> : null}
                  </div>
                </div>
              );
            })}
          </div>
        </ModuleBox>

        <ModuleBox
          title="ACTIVE UNITS // 当前画布节点运行态"
          status={
            <span className="text-fg-muted">
              {activeGraph?.nodes.length ?? 0} UNITS
            </span>
          }
        >
          {activeGraph && activeGraph.nodes.length > 0 ? (
            <div className="space-y-2">
              {activeGraph.nodes.map((node) => {
                const metric = nodesById[node.id];
                const def = BUILDINGS_BY_ID[node.data.buildingId];
                const st = metric?.status ?? 'IDLE';
                return (
                  <div
                    key={node.id}
                    className="space-y-1 rounded-[3px] border border-subtle bg-panel p-2"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="flex min-w-0 items-center gap-1.5 font-semibold text-fg-primary">
                        <GameIcon
                          kind="building"
                          id={node.data.buildingId}
                          size={15}
                          fallbackCode={def.code}
                          fallbackTone={def.accent}
                        />
                        <span className="truncate">
                          [{def.code}] {node.data.label}
                        </span>
                      </span>
                      <StateTag
                        tone={
                          st === 'BLOCKED' || st === 'HALT'
                            ? 'red'
                            : st === 'STARVED' || st === 'LOW_PWR'
                              ? 'orange'
                              : st === 'IDLE'
                                ? 'muted'
                                : def.accent
                        }
                      >
                        {st}
                      </StateTag>
                    </div>
                    <KvRow
                      label="实时速率"
                      value={`${(metric?.throughputPerMin ?? 0).toFixed(1)} /m`}
                    />
                    <SegmentedBar
                      value={metric?.bufferRatio ?? 0}
                      tone={st === 'BLOCKED' ? 'red' : def.accent}
                    />
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="py-2 text-center text-[11px] text-fg-muted">
              当前画布暂无节点。
            </p>
          )}
        </ModuleBox>
      </div>
    </AppDrawer>
  );
}
