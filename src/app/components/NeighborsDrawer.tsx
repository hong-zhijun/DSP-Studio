import { Eye, Globe, RefreshCw, Undo2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  AppButton,
  AppDrawer,
  GameIcon,
  KvRow,
  ModuleBox,
  StateTag,
  toast,
} from '@/components/ui';
import { fetchNeighbors, type NeighborListItem } from '@/services/api/savesApi';
import { returnToOwnPlanet, visitNeighborPlanet } from '@/services/factoryActions';
import { useAuthStore } from '@/stores';

export interface NeighborsDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function formatTime(ts: number | null): string {
  if (!ts) return '暂无存档';
  return new Date(ts).toLocaleString('zh-CN', {
    hour12: false,
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function NeighborsDrawer({ open, onOpenChange }: NeighborsDrawerProps) {
  const [neighbors, setNeighbors] = useState<NeighborListItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [visitingUser, setVisitingUser] = useState<string | null>(null);

  const visitorMode = useAuthStore((s) => s.visitorMode);

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const list = await fetchNeighbors();
      // Sort leaderboard by powerGenMW desc, then solarSails desc, then updatedAt desc
      list.sort((a, b) => {
        const pDiff = (b.summary.powerGenMW ?? 0) - (a.summary.powerGenMW ?? 0);
        if (Math.abs(pDiff) > 0.01) return pDiff;
        const sDiff = (b.summary.solarSails ?? 0) - (a.summary.solarSails ?? 0);
        if (sDiff !== 0) return sDiff;
        return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
      });
      setNeighbors(list);
    } catch (err) {
      toast.error('获取星系邻居失败', {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      void loadList();
    }
  }, [open, loadList]);

  const handleVisit = async (username: string) => {
    setVisitingUser(username);
    try {
      const ok = await visitNeighborPlanet(username);
      if (ok) {
        onOpenChange(false);
      }
    } finally {
      setVisitingUser(null);
    }
  };

  return (
    <AppDrawer
      open={open}
      onOpenChange={onOpenChange}
      title="GALAXY NEIGHBORS"
      subtitle="同事星系与只读串门"
      side="right"
      widthClassName="w-[440px] max-w-[94vw]"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <AppButton
            size="sm"
            disabled={loading}
            onClick={() => void loadList()}
          >
            <RefreshCw className={loading ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'} />
            <span>刷新榜单</span>
          </AppButton>

          <div className="flex items-center gap-2">
            {visitorMode.active ? (
              <AppButton
                size="sm"
                variant="primary"
                onClick={() => {
                  returnToOwnPlanet();
                  onOpenChange(false);
                }}
              >
                <Undo2 className="h-3.5 w-3.5" />
                <span>返回我的母星</span>
              </AppButton>
            ) : null}
            <AppButton size="sm" onClick={() => onOpenChange(false)}>
              关闭
            </AppButton>
          </div>
        </div>
      }
    >
      <div className="space-y-3">
        {visitorMode.active ? (
          <div className="rounded-[4px] border border-amber bg-amber-soft p-2.5 text-[11.5px] text-amber">
            <div className="font-bold">
              正在只读观摩 [{visitorMode.ownerUsername}] 的星球
            </div>
            <p className="mt-0.5 text-[11px] text-fg-secondary">
              本地 Worker 正在实时演算对方产线动效，所有修改与云端存档写入已锁定。
            </p>
          </div>
        ) : null}

        <ModuleBox
          title="LEADERBOARD // 同事星系发电榜"
          status={
            <StateTag tone="blue">{neighbors.length} OPERATORS</StateTag>
          }
        >
          {loading && neighbors.length === 0 ? (
            <div className="py-6 text-center text-[11.5px] text-fg-muted">
              正在扫描同星区操作员快照...
            </div>
          ) : neighbors.length === 0 ? (
            <div className="space-y-1.5 py-6 text-center text-[11.5px] text-fg-muted">
              <Globe className="mx-auto h-5 w-5 opacity-60" />
              <div>暂无其他已注册的同事操作员</div>
              <div className="text-[10.5px]">
                邀请同事注册登录并同步存档后，即可在此互相观摩产线！
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              {neighbors.map((item, idx) => {
                const isViewing =
                  visitorMode.active &&
                  visitorMode.ownerUsername === item.username;
                const powerGen = item.summary.powerGenMW ?? 0;
                const sails = item.summary.solarSails ?? 0;
                const blueRate = item.summary.blueRate ?? 0;
                const redRate = item.summary.redRate ?? 0;
                const techUnlocked = item.summary.techUnlocked ?? 1;
                const nodeCount = item.summary.nodeCount ?? 0;

                return (
                  <div
                    key={item.username}
                    className="space-y-2 rounded-[4px] border border-subtle border-l-2 border-l-sky bg-panel p-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="rounded-[2px] border border-subtle bg-cell px-1.5 py-[1px] text-[10px] font-bold text-fg-secondary tabular-nums">
                          #{String(idx + 1).padStart(2, '0')}
                        </span>
                        <span className="truncate text-[12.5px] font-bold text-fg-primary">
                          {item.username}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {isViewing ? (
                          <StateTag tone="orange">VIEWING</StateTag>
                        ) : item.hasSave ? (
                          <StateTag tone="teal">ONLINE</StateTag>
                        ) : (
                          <StateTag tone="muted">NO SAVE</StateTag>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-x-3 gap-y-1 border-y border-subtle py-1.5">
                      <KvRow
                        label="发电总量"
                        value={`${powerGen.toFixed(2)} MW`}
                        tone="teal"
                      />
                      <KvRow
                        label="在轨太阳帆"
                        value={sails.toLocaleString()}
                        tone="orange"
                      />
                      <KvRow
                        label="矩阵速率"
                        value={
                          <span className="inline-flex items-center gap-1.5">
                            <span className="inline-flex items-center gap-0.5 text-sky">
                              <GameIcon
                                kind="item"
                                id="em_matrix"
                                size={11}
                                fallbackCode="B"
                                fallbackTone="blue"
                              />
                              {blueRate.toFixed(0)}
                            </span>
                            <span className="inline-flex items-center gap-0.5 text-danger">
                              <GameIcon
                                kind="item"
                                id="energy_matrix"
                                size={11}
                                fallbackCode="R"
                                fallbackTone="red"
                              />
                              {redRate.toFixed(0)}
                            </span>
                          </span>
                        }
                      />
                      <KvRow
                        label="科技 / 节点"
                        value={`${techUnlocked}/12 · ${nodeCount}N`}
                        tone="blue"
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10.5px] text-fg-muted tabular-nums">
                        更新: {formatTime(item.updatedAt)}
                      </span>
                      <AppButton
                        size="xs"
                        variant={isViewing ? 'default' : 'primary'}
                        disabled={!item.hasSave || visitingUser !== null}
                        onClick={() => void handleVisit(item.username)}
                      >
                        <Eye className="h-3 w-3" />
                        <span>
                          {visitingUser === item.username
                            ? '载入中...'
                            : isViewing
                              ? '重新载入'
                              : '观摩星球'}
                        </span>
                      </AppButton>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </ModuleBox>
      </div>
    </AppDrawer>
  );
}
