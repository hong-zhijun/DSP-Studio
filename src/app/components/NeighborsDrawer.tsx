import {
  Download,
  Eye,
  Globe,
  RefreshCw,
  Share2,
  Undo2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AppButton,
  AppDrawer,
  GameIcon,
  KvRow,
  ModuleBox,
  StateTag,
  toast,
} from '@/components/ui';
import { TECH_TREE_LIST } from '@/data/techTree';
import { fetchNeighbors, type NeighborListItem } from '@/services/api/savesApi';
import {
  returnToOwnPlanet,
  visitNeighborPlanet,
} from '@/services/factoryActions';
import { useAuthStore, useGraphStore } from '@/stores';
import { PackBlueprintDialog } from './PackBlueprintDialog';

export interface NeighborsDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const REGULAR_TECH_COUNT = TECH_TREE_LIST.filter((t) => !t.isInfinite).length;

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
  const [bpDialogOpen, setBpDialogOpen] = useState(false);
  const [bpDialogTab, setBpDialogTab] = useState<'pack' | 'share'>('pack');

  const visitorMode = useAuthStore((s) => s.visitorMode);
  const activeGraph = useGraphStore((s) => s.graphs[s.activeBoardId]);

  const selectedNodeIds = useMemo(
    () => (activeGraph?.nodes ?? []).filter((n) => n.selected).map((n) => n.id),
    [activeGraph?.nodes],
  );

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const list = await fetchNeighbors();
      // Sort leaderboard by powerGenMW desc, dysonPowerMW desc, structure points desc, sails desc, updatedAt desc
      list.sort((a, b) => {
        const pDiff = (b.summary.powerGenMW ?? 0) - (a.summary.powerGenMW ?? 0);
        if (Math.abs(pDiff) > 0.01) return pDiff;
        const dDiff =
          (b.summary.dysonPowerMW ?? 0) - (a.summary.dysonPowerMW ?? 0);
        if (Math.abs(dDiff) > 0.01) return dDiff;
        const spDiff =
          (b.summary.dysonStructurePoints ?? 0) -
          (a.summary.dysonStructurePoints ?? 0);
        if (spDiff !== 0) return spDiff;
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

  const handleOpenVisitorCopy = () => {
    if (selectedNodeIds.length < 2) {
      toast.info('请先在同事画布上框选 ≥2 个常规产线节点', {
        description:
          '按住 Shift 拖动框选或 Shift+点击节点，然后点击提取蓝图，绝不改动对方画布。',
      });
    }
    setBpDialogTab('pack');
    setBpDialogOpen(true);
  };

  const handleOpenShareCode = () => {
    setBpDialogTab('share');
    setBpDialogOpen(true);
  };

  return (
    <>
      <AppDrawer
        open={open}
        onOpenChange={onOpenChange}
        title="GALAXY NEIGHBORS"
        subtitle="同事星系排行、串门蓝图与分享码"
        side="right"
        widthClassName="w-[460px] max-w-[94vw]"
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <AppButton
                size="sm"
                disabled={loading}
                onClick={() => void loadList()}
              >
                <RefreshCw
                  className={
                    loading ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'
                  }
                />
                <span>刷新榜单</span>
              </AppButton>
              <AppButton size="sm" onClick={handleOpenShareCode}>
                <Share2 className="h-3.5 w-3.5 text-quantum" />
                <span>蓝图分享码</span>
              </AppButton>
            </div>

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
            <div className="space-y-2 rounded-[4px] border border-amber border-l-2 border-l-amber bg-amber-soft p-2.5 text-[11.5px] text-amber">
              <div>
                <div className="font-bold">
                  正在只读观摩 [
                  {visitorMode.ownerDisplayName || visitorMode.ownerUsername}] 的星球
                  {visitorMode.ownerHomePlanetName
                    ? ` · 母星「${visitorMode.ownerHomePlanetName}」`
                    : ''}
                </div>
                <p className="mt-0.5 text-[11px] text-fg-secondary">
                  本地 Worker 正在实时演算对方产线；按住 Shift 框选对方 ≥2 个节点可无损提取至你的蓝图库，所有修改与存档写入均已锁定。
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 border-t border-amber/30 pt-2">
                <AppButton
                  size="xs"
                  variant="primary"
                  onClick={handleOpenVisitorCopy}
                >
                  <Download className="h-3 w-3" />
                  <span>
                    提取框选产线为蓝图
                    {selectedNodeIds.length >= 2
                      ? ` (${selectedNodeIds.length})`
                      : ''}
                  </span>
                </AppButton>
                <AppButton size="xs" onClick={handleOpenShareCode}>
                  <Share2 className="h-3 w-3 text-quantum" />
                  <span>DSP-BP: 导入/导出</span>
                </AppButton>
              </div>
            </div>
          ) : null}

          <ModuleBox
            title="LEADERBOARD // 同事星系发电与科研榜"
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
                  邀请同事注册登录并同步存档后，即可在此互相观摩产线与复制蓝图！
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                {neighbors.map((item, idx) => {
                  const isViewing =
                    visitorMode.active &&
                    visitorMode.ownerUsername === item.username;
                  const powerGen = item.summary.powerGenMW ?? 0;
                  const dysonPower = item.summary.dysonPowerMW ?? 0;
                  const structurePoints = item.summary.dysonStructurePoints ?? 0;
                  const cellSails = item.summary.dysonCellSails ?? 0;
                  const sails = item.summary.solarSails ?? 0;
                  const blueRate = item.summary.blueRate ?? 0;
                  const redRate = item.summary.redRate ?? 0;
                  const yellowRate = item.summary.yellowRate ?? 0;
                  const purpleRate = item.summary.purpleRate ?? 0;
                  const greenRate = item.summary.greenRate ?? 0;
                  const whiteRate = item.summary.whiteRate ?? 0;
                  const totalWhiteUploaded = Math.floor(
                    item.summary.totalUniverseMatrixUploaded ?? 0,
                  );
                  const techUnlocked = item.summary.techUnlocked ?? 1;
                  const nodeCount = item.summary.nodeCount ?? 0;
                  const hasShell = structurePoints > 0 || cellSails > 0;

                  const operatorLabel =
                    item.displayName?.trim() || item.username;
                  const showAccountId = operatorLabel !== item.username;
                  const homePlanetLabel =
                    item.homePlanetName?.trim() ||
                    item.summary.homePlanetName?.trim() ||
                    (item.hasSave ? '地中海母星' : null);

                  return (
                    <div
                      key={item.username}
                      className="space-y-2 rounded-[4px] border border-subtle border-l-2 border-l-sky bg-panel p-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="shrink-0 rounded-[2px] border border-subtle bg-cell px-1.5 py-[1px] text-[10px] font-bold text-fg-secondary tabular-nums">
                              #{String(idx + 1).padStart(2, '0')}
                            </span>
                            <span className="truncate text-[12.5px] font-bold text-fg-primary">
                              {operatorLabel}
                            </span>
                            {showAccountId ? (
                              <span className="shrink-0 text-[10px] text-fg-muted">
                                @{item.username}
                              </span>
                            ) : null}
                          </div>
                          {homePlanetLabel ? (
                            <div className="flex items-center gap-1 pl-0.5 text-[11px] text-teal">
                              <Globe className="h-3 w-3 shrink-0" />
                              <span className="truncate">
                                母星：{homePlanetLabel}
                              </span>
                            </div>
                          ) : null}
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {totalWhiteUploaded > 0 ? (
                            <span className="inline-flex items-center gap-1 rounded-[2px] border border-quantum/50 bg-quantum-soft px-1.5 py-[1px] text-[10px] font-bold text-quantum tabular-nums">
                              <GameIcon
                                kind="item"
                                id="universe_matrix"
                                size={11}
                                fallbackCode="WHT"
                                fallbackTone="blue"
                              />
                              <span>白糖 {totalWhiteUploaded.toLocaleString()}</span>
                            </span>
                          ) : null}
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
                          label={hasShell ? '戴森壳 / 功率' : '戴森轨道功率'}
                          value={
                            hasShell
                              ? `${structurePoints.toLocaleString()}点 · ${dysonPower.toFixed(1)} MW`
                              : `${dysonPower.toFixed(1)} MW (${sails.toLocaleString()}帆)`
                          }
                          tone={hasShell ? 'purple' : 'orange'}
                        />
                        <KvRow
                          label="六色矩阵 /m"
                          value={
                            <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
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
                              {yellowRate > 0 ? (
                                <span className="inline-flex items-center gap-0.5 text-amber">
                                  <GameIcon
                                    kind="item"
                                    id="structure_matrix"
                                    size={11}
                                    fallbackCode="Y"
                                    fallbackTone="orange"
                                  />
                                  {yellowRate.toFixed(0)}
                                </span>
                              ) : null}
                              {purpleRate > 0 ? (
                                <span className="inline-flex items-center gap-0.5 text-quantum">
                                  <GameIcon
                                    kind="item"
                                    id="information_matrix"
                                    size={11}
                                    fallbackCode="P"
                                    fallbackTone="purple"
                                  />
                                  {purpleRate.toFixed(0)}
                                </span>
                              ) : null}
                              {greenRate > 0 ? (
                                <span className="inline-flex items-center gap-0.5 text-teal">
                                  <GameIcon
                                    kind="item"
                                    id="gravity_matrix"
                                    size={11}
                                    fallbackCode="G"
                                    fallbackTone="teal"
                                  />
                                  {greenRate.toFixed(0)}
                                </span>
                              ) : null}
                              {whiteRate > 0 ? (
                                <span className="inline-flex items-center gap-0.5 text-fg-primary">
                                  <GameIcon
                                    kind="item"
                                    id="universe_matrix"
                                    size={11}
                                    fallbackCode="W"
                                    fallbackTone="blue"
                                  />
                                  {whiteRate.toFixed(0)}
                                </span>
                              ) : null}
                            </span>
                          }
                        />
                        <KvRow
                          label="科技 / 节点"
                          value={`${techUnlocked}/${REGULAR_TECH_COUNT} · ${nodeCount}N`}
                          tone="blue"
                        />
                        {totalWhiteUploaded > 0 ? (
                          <KvRow
                            label="累计上传白糖"
                            value={`${totalWhiteUploaded.toLocaleString()} 枚`}
                            tone="purple"
                            className="col-span-2"
                          />
                        ) : null}
                        {hasShell ? (
                          <KvRow
                            label="壳帆 / 云帆"
                            value={`${cellSails.toLocaleString()} 永 / ${sails.toLocaleString()} 云`}
                            tone="orange"
                            className="col-span-2"
                          />
                        ) : null}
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

      <PackBlueprintDialog
        open={bpDialogOpen}
        onOpenChange={setBpDialogOpen}
        selectedNodeIds={selectedNodeIds}
        initialTab={bpDialogTab}
      />
    </>
  );
}
