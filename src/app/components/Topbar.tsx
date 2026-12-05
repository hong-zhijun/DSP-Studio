import {
  Activity,
  Cloud,
  Database,
  Eye,
  FlaskConical,
  Globe,
  Lock,
  LogOut,
  Moon,
  MoreHorizontal,
  PanelLeft,
  PanelRight,
  RotateCcw,
  Sun,
  Trash2,
  Trophy,
  Undo2,
  User,
  X,
  Zap,
} from 'lucide-react';
import {
  AppButton,
  AppDropdownMenu,
  AppTooltip,
  GameIcon,
  IconButton,
  StateTag,
  toast,
  useConfirm,
  type AppMenuEntry,
} from '@/components/ui';
import {
  SOLAR_SYSTEM_PLANETS,
  type SolarSystemPlanetTemplate,
} from '@/data/starterPlanet';
import {
  MAX_RESEARCH_QUEUE,
  TECH_BY_ID,
  TECH_TREE_LIST,
  getEffectiveMiningMultiplier,
  getInfiniteTechLevel,
  getLogisticsBonusMultiplier,
  getLogisticsCarrierMultiplier,
  getMaxUnlockedPlanetSlot,
  getRequiredTechMatrices,
  isVictoryUnlocked,
  type TechId,
} from '@/data/techTree';
import type { PlanetKind, StarSystemId } from '@/types';
import { cn } from '@/lib/cn';
import {
  clearBoardWithRefund,
  demolishBoardWithRefund,
  flushCloudSaveBeforeLogout,
  resetWorkspaceToStarterPlanet,
  returnToOwnPlanet,
  syncSaveToCloudNow,
} from '@/services/factoryActions';
import {
  useAuthStore,
  useGraphStore,
  usePreferencesStore,
  useRuntimeStore,
} from '@/stores';

export interface TopbarProps {
  onOpenStorage: () => void;
  onOpenTelemetry: () => void;
  onOpenTechTree: () => void;
  onOpenNeighbors: () => void;
}

const REGULAR_TECH_COUNT = TECH_TREE_LIST.filter((t) => !t.isInfinite).length;

const PLANET_UNLOCK_TECH_BY_SLOT: Partial<
  Record<SolarSystemPlanetTemplate['slot'], { techId: TechId; shortLabel: string }>
> = {
  2: { techId: 'planetary_exploration_1', shortLabel: 'T16 行星际探索 I · 荒漠星' },
  3: { techId: 'interstellar_logistics', shortLabel: 'T22 星际物流与极寒珍奇星' },
  4: { techId: 'gas_giant_harvest', shortLabel: 'T26 气态巨星轨道采集' },
  5: { techId: 'space_warper_systems', shortLabel: 'T33 空间翘曲与熔岩硫酸星系' },
  6: { techId: 'deep_space_expedition', shortLabel: 'T36 蓝巨星深空远征与单极磁学' },
};

function getStarSystemBadge(starSystem?: StarSystemId): {
  short: string;
  detail: string;
  toneClass: string;
} | null {
  if (starSystem === 'volcanic') {
    return {
      short: '✦ 熔岩系',
      detail: '✦ 熔岩系 · 需翘曲器远航',
      toneClass: 'text-amber',
    };
  }
  if (starSystem === 'blue_giant') {
    return {
      short: '✦ 蓝巨星系',
      detail: '✦ 蓝巨星系 · 需翘曲器远航 · 2.4× 戴森球光度锚点',
      toneClass: 'text-sky',
    };
  }
  return null;
}

function getPlanetKindLabel(kind?: PlanetKind): string {
  switch (kind) {
    case 'lava_acid':
      return '熔岩硫酸星';
    case 'blue_giant_moon':
      return '蓝巨星极磁伴星';
    case 'gas_giant':
      return '气态巨星';
    case 'desert':
      return '荒漠行星';
    case 'ice_giant_moon':
      return '极寒伴星';
    default:
      return '类地行星';
  }
}

function formatMw(kw: number): string {
  return (kw / 1000).toFixed(2);
}

export function Topbar({
  onOpenStorage,
  onOpenTelemetry,
  onOpenTechTree,
  onOpenNeighbors,
}: TopbarProps) {
  const confirm = useConfirm();

  const resolvedTheme = usePreferencesStore((s) => s.resolvedTheme);
  const toggleTheme = usePreferencesStore((s) => s.toggleTheme);
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const visitorMode = useAuthStore((s) => s.visitorMode);
  const cloudSyncStatus = useAuthStore((s) => s.cloudSyncStatus);

  const leftSidebarOpen = usePreferencesStore((s) => s.leftSidebarOpen);
  const rightSidebarOpen = usePreferencesStore((s) => s.rightSidebarOpen);
  const toggleLeftSidebar = usePreferencesStore((s) => s.toggleLeftSidebar);
  const toggleRightSidebar = usePreferencesStore((s) => s.toggleRightSidebar);

  const boards = useGraphStore((s) => s.boards);
  const activeBoardId = useGraphStore((s) => s.activeBoardId);
  const setActiveBoard = useGraphStore((s) => s.setActiveBoard);

  const workerConnected = useRuntimeStore((s) => s.workerConnected);
  const tickRateHz = useRuntimeStore((s) => s.tickRateHz);
  const global = useRuntimeStore((s) => s.global);

  const isVisitor = visitorMode.active;
  const maxUnlockedSlot = getMaxUnlockedPlanetSlot(global.unlockedTechIds);

  const legacyCustomBoards = boards.filter(
    (b) =>
      !SOLAR_SYSTEM_PLANETS.some(
        (p) => p.id === b.id || b.planetSlot === p.slot,
      ),
  );

  const powerSatPct = Math.round(global.powerSatisfaction * 100);
  const powerTone =
    global.powerSatisfaction < 0.7
      ? 'danger'
      : global.powerSatisfaction < 0.99
        ? 'amber'
        : 'teal';

  const researchQueue = global.researchQueue ?? [];
  const infiniteTechLevels = global.infiniteTechLevels ?? {};
  const totalInfiniteLevels = Object.values(infiniteTechLevels).reduce<number>(
    (sum, lv) => sum + (typeof lv === 'number' && Number.isFinite(lv) && lv > 0 ? Math.floor(lv) : 0),
    0,
  );
  const totalWhiteUploaded = Math.floor(global.totalUniverseMatrixUploaded ?? 0);
  const activeTech = global.activeTechId ? TECH_BY_ID[global.activeTechId] : null;
  const victoryUnlocked = isVictoryUnlocked(global.unlockedTechIds);
  const miningBonus = getEffectiveMiningMultiplier(
    global.unlockedTechIds,
    infiniteTechLevels,
  );
  const logisticsBonus =
    getLogisticsBonusMultiplier(global.unlockedTechIds) *
    getLogisticsCarrierMultiplier(infiniteTechLevels);
  const getTechProgressPct = (techId: TechId): number => {
    const tech = TECH_BY_ID[techId];
    if (!tech) return 0;
    const reqs = getRequiredTechMatrices(tech, infiniteTechLevels);
    const total = reqs.reduce((sum, r) => sum + r.cost, 0);
    if (total <= 0) return 100;
    const prog = global.techProgress[tech.id];
    const done = reqs.reduce(
      (sum, r) => sum + Math.min(r.cost, prog?.[r.itemId] ?? 0),
      0,
    );
    return Math.round((done / total) * 100);
  };
  const activeTechPct = activeTech ? getTechProgressPct(activeTech.id) : 0;
  const activeTechLevelSuffix =
    activeTech?.isInfinite
      ? ` Lv.${getInfiniteTechLevel(infiniteTechLevels, activeTech.id) + 1}`
      : '';
  const queuedFollowupCount = Math.max(0, researchQueue.length - 1);
  const displayQueueIds: TechId[] =
    researchQueue.length > 0
      ? researchQueue
      : activeTech
        ? [activeTech.id]
        : [];
  const activeTechTooltip = activeTech ? (
    <div className="space-y-1 text-[11px] tabular-nums">
      <div className="flex items-center justify-between gap-3 border-b border-subtle pb-1 text-[10.5px] font-semibold text-fg-muted">
        <span>
          RESEARCH QUEUE ({displayQueueIds.length}/{MAX_RESEARCH_QUEUE})
        </span>
        <span className="text-fg-secondary">点击打开科技树</span>
      </div>
      <div className="space-y-0.5">
        {displayQueueIds.map((techId, idx) => {
          const item = TECH_BY_ID[techId];
          if (!item) return null;
          const pct = getTechProgressPct(techId);
          const isHead = idx === 0;
          const nextLv = item.isInfinite
            ? getInfiniteTechLevel(infiniteTechLevels, techId) + 1
            : null;
          return (
            <div
              key={techId}
              className="flex items-center justify-between gap-3 leading-snug"
            >
              <span className="min-w-0 truncate">
                <span
                  className={cn(
                    'mr-1 font-bold',
                    isHead ? 'text-teal' : 'text-quantum',
                  )}
                >
                  #{idx + 1}
                </span>
                <span className="mr-1 text-fg-muted">[{item.code}]</span>
                <span
                  className={cn(
                    isHead
                      ? 'font-semibold text-fg-primary'
                      : 'text-fg-secondary',
                  )}
                >
                  {item.name}
                  {nextLv !== null ? ` Lv.${nextLv}` : ''}
                </span>
              </span>
              {isHead || pct > 0 ? (
                <span
                  className={cn(
                    'shrink-0 font-semibold',
                    isHead ? 'text-sky' : 'text-fg-muted',
                  )}
                >
                  {pct}%
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  ) : (
    <div className="text-[11px] tabular-nums">
      科研队列为空 · 已解锁 {global.unlockedTechIds.length}/{REGULAR_TECH_COUNT} 项常规科技
      {totalInfiniteLevels > 0 ? ` · 无限科技 Lv.${totalInfiniteLevels}` : ''}
      （点击打开星际科技树）
    </div>
  );

  const handleSelectSolarPlanet = (planet: SolarSystemPlanetTemplate) => {
    if (planet.slot > maxUnlockedSlot) {
      const hint = PLANET_UNLOCK_TECH_BY_SLOT[planet.slot];
      toast.info(`尚未解锁 [${planet.code}] ${planet.name}`, {
        description: hint
          ? `请先在科技树中完成研究：${hint.shortLabel}`
          : '请先完成对应行星探索科技。',
      });
      return;
    }

    const graphState = useGraphStore.getState();
    const existing = graphState.boards.find(
      (b) => b.id === planet.id || b.planetSlot === planet.slot,
    );

    if (existing && graphState.graphs[existing.id]) {
      setActiveBoard(existing.id);
      return;
    }

    useGraphStore.getState().syncUnlockedPlanets(global.unlockedTechIds);
    const refreshed = useGraphStore.getState();
    const targetBoard =
      refreshed.boards.find(
        (b) => b.id === planet.id || b.planetSlot === planet.slot,
      ) ?? existing;

    if (targetBoard) {
      setActiveBoard(targetBoard.id);
    }
  };

  const handleCloseLegacyBoard = async (boardId: string, boardName: string) => {
    if (isVisitor) return;
    const ok = await confirm({
      title: 'CLOSE BOARD',
      subtitle: '删除旧版扩展画布',
      tone: 'danger',
      confirmText: '确认删除',
      message: `确定移除历史扩展画布 "${boardName}" 及其内部所有节点和连线吗？`,
    });
    if (ok && demolishBoardWithRefund(boardId)) {
      toast.warning('已移除扩展画布', { description: boardName });
    }
  };

  const moreMenuItems: AppMenuEntry[] = [
    { type: 'label', id: 'm-lbl-1', label: 'WORKBENCH // 工作台操作' },
    {
      id: 'm-tech',
      label: '打开星际科技树',
      icon: <FlaskConical className="h-3.5 w-3.5 text-sky" />,
      shortcut: 'T',
      onSelect: onOpenTechTree,
    },
    {
      id: 'm-neighbors',
      label: '浏览同事星系',
      icon: <Globe className="h-3.5 w-3.5 text-teal" />,
      onSelect: onOpenNeighbors,
    },
    {
      id: 'm-telemetry',
      label: '打开全局遥测抽屉',
      icon: <Activity className="h-3.5 w-3.5" />,
      shortcut: 'P',
      onSelect: onOpenTelemetry,
    },
    {
      id: 'm-storage',
      label: '存档与导入导出',
      icon: <Database className="h-3.5 w-3.5" />,
      shortcut: 'Ctrl+S',
      onSelect: onOpenStorage,
    },
    ...(!isVisitor
      ? ([
          { type: 'separator', id: 'm-sep-1' },
          {
            id: 'm-clear',
            label: '拆除当前画布自建设施',
            icon: <Trash2 className="h-3.5 w-3.5" />,
            danger: true,
            onSelect: () => {
              void confirm({
                title: 'CLEAR BUILDINGS',
                subtitle: '拆除当前画布自建设施',
                tone: 'danger',
                confirmText: '确认拆除并退还建材',
                message:
                  '将拆除当前画布上的所有自建设施（保留矿脉与着陆舱）并退还建材。',
              }).then((ok) => {
                if (ok) {
                  clearBoardWithRefund();
                  toast.warning('已拆除当前画布自建设施');
                }
              });
            },
          },
          {
            id: 'm-reset',
            label: '重置为初始地中海母星',
            icon: <RotateCcw className="h-3.5 w-3.5" />,
            onSelect: () => {
              void confirm({
                title: 'RESET PLANET',
                subtitle: '重置为初始地中海母星',
                tone: 'warning',
                confirmText: '确认重置',
                message:
                  '将重置整个工作区与科技进度为初始 [01] 地中海母星开局状态。',
              }).then((ok) => {
                if (ok) {
                  void resetWorkspaceToStarterPlanet().then(() => {
                    toast.info('已重置为初始地中海母星');
                  });
                }
              });
            },
          },
        ] satisfies AppMenuEntry[])
      : []),
  ];

  const operatorMenuItems: AppMenuEntry[] = [
    {
      type: 'label',
      id: 'op-lbl-1',
      label: `OPERATOR // ${user?.username ?? 'UNKNOWN'}`,
    },
    {
      id: 'op-sync',
      label: '立即同步至云端',
      icon: <Cloud className="h-3.5 w-3.5 text-teal" />,
      disabled: isVisitor,
      onSelect: () => {
        void syncSaveToCloudNow(false);
      },
    },
    {
      id: 'op-logout',
      label: '退出登录 (Logout)',
      icon: <LogOut className="h-3.5 w-3.5" />,
      danger: true,
      onSelect: () => {
        void (async () => {
          await flushCloudSaveBeforeLogout();
          await logout();
          toast.info('已退出登录', {
            description: '本地会话凭证已清除。',
          });
        })();
      },
    },
  ];

  return (
    <div className="z-20 shrink-0">
      <header className="flex h-[46px] items-center justify-between gap-2 border-b border-subtle bg-panel px-2.5 text-[13px]">
        {/* Left Zone: Brand + Worker Telemetry + Sidebar Toggles */}
        <div className="flex min-w-0 items-center gap-1.5">
          <div className="flex shrink-0 items-center gap-1.5 rounded-[3px] border border-teal bg-teal-soft px-1.5 py-[2px]">
            <img
              src="/logo.png"
              alt="DSP-Studio Logo"
              width={18}
              height={18}
              draggable={false}
              className="h-[18px] w-[18px] shrink-0 aspect-square object-contain"
            />
            <span className="text-[12px] font-bold tracking-wider text-teal">
              DSP//STUDIO
            </span>
          </div>

          <div className="hidden items-center gap-1 text-[10.5px] text-fg-muted tabular-nums 2xl:flex">
            <StateTag tone={workerConnected ? 'teal' : 'red'}>
              {workerConnected ? 'WK' : 'OFF'}
            </StateTag>
            <span>{tickRateHz.toFixed(0)}Hz</span>
          </div>

          <div className="mx-0.5 h-4 w-px bg-subtle" />

          <IconButton
            size="xs"
            variant="ghost"
            active={leftSidebarOpen}
            tooltip={leftSidebarOpen ? '折叠左侧建筑栏' : '展开左侧建筑栏'}
            onClick={toggleLeftSidebar}
            aria-label="切换左侧建筑栏"
          >
            <PanelLeft className="h-3.5 w-3.5" />
          </IconButton>
          <IconButton
            size="xs"
            variant="ghost"
            active={rightSidebarOpen}
            tooltip={rightSidebarOpen ? '折叠右侧遥测栏' : '展开右侧遥测栏'}
            onClick={toggleRightSidebar}
            aria-label="切换右侧遥测栏"
          >
            <PanelRight className="h-3.5 w-3.5" />
          </IconButton>
        </div>

        {/* Center Zone: 6-Planet Cross-Star-System Switcher */}
        <nav
          aria-label="跨恒星系行星切换栏"
          className="flex min-w-0 max-w-[42%] items-center gap-1 overflow-x-auto rounded-[4px] border border-subtle bg-base p-[3px]"
        >
          {isVisitor ? (
            boards.map((board) => {
              const isActive = board.id === activeBoardId;
              const starBadge = getStarSystemBadge(board.starSystem);
              const solarPct = Math.round((board.solarMultiplier ?? 1) * 100);
              const visitorTip = (
                <div className="space-y-0.5 text-[11px] tabular-nums">
                  <div className="font-semibold text-fg-primary">
                    [{board.code}] {board.name} · {getPlanetKindLabel(board.planetKind)}
                  </div>
                  <div className="text-fg-secondary">光照系数 {solarPct}%</div>
                  {starBadge ? (
                    <div className={cn('font-semibold', starBadge.toneClass)}>
                      {starBadge.detail}
                    </div>
                  ) : null}
                </div>
              );
              return (
                <AppTooltip key={board.id} content={visitorTip} side="bottom">
                  <button
                    type="button"
                    onClick={() => setActiveBoard(board.id)}
                    className={cn(
                      'inline-flex shrink-0 max-w-[164px] cursor-pointer items-center gap-1 truncate rounded-[3px] border px-2 py-[2px] text-[12px] transition-colors',
                      isActive
                        ? 'border-strong bg-cell font-semibold text-teal'
                        : 'border-transparent text-fg-secondary hover:bg-hover hover:text-fg-primary',
                    )}
                  >
                    {starBadge ? (
                      <span className={cn('shrink-0 text-[10px] font-bold', starBadge.toneClass)}>
                        ✦
                      </span>
                    ) : null}
                    <span className="truncate">
                      [{board.code}] {board.name}
                    </span>
                  </button>
                </AppTooltip>
              );
            })
          ) : (
            <>
              {SOLAR_SYSTEM_PLANETS.map((planet) => {
                const matchedBoard = boards.find(
                  (b) => b.id === planet.id || b.planetSlot === planet.slot,
                );
                const isUnlocked = planet.slot <= maxUnlockedSlot;
                const isActive =
                  isUnlocked &&
                  (activeBoardId === planet.id ||
                    (matchedBoard !== undefined && activeBoardId === matchedBoard.id));
                const starBadge = getStarSystemBadge(
                  matchedBoard?.starSystem ?? planet.starSystem,
                );

                if (!isUnlocked) {
                  const unlockInfo = PLANET_UNLOCK_TECH_BY_SLOT[planet.slot];
                  const unlockTech = unlockInfo
                    ? TECH_BY_ID[unlockInfo.techId]
                    : undefined;
                  const tooltipBody = (
                    <div className="space-y-0.5 text-[11px] tabular-nums">
                      <div className="font-semibold text-fg-primary">
                        未解锁 · [{planet.code}] {planet.name} ({getPlanetKindLabel(planet.planetKind)})
                      </div>
                      <div className="text-amber">
                        需研究 {unlockInfo ? unlockInfo.shortLabel : '对应行星探索科技'}
                        {unlockTech ? `（${unlockTech.name}）` : ''}
                      </div>
                      {starBadge ? (
                        <div className={cn('font-semibold', starBadge.toneClass)}>
                          {starBadge.detail}
                        </div>
                      ) : null}
                      <div className="text-fg-muted">
                        光照 {Math.round(planet.solarMultiplier * 100)}%
                      </div>
                    </div>
                  );

                  return (
                    <AppTooltip key={planet.id} content={tooltipBody} side="bottom">
                      <button
                        type="button"
                        aria-disabled="true"
                        onClick={() => handleSelectSolarPlanet(planet)}
                        className="inline-flex shrink-0 cursor-not-allowed items-center gap-1 rounded-[3px] border border-transparent px-2 py-[2px] text-[12px] text-fg-muted opacity-60 transition-colors hover:bg-hover/50"
                      >
                        <Lock className="h-3 w-3 shrink-0 text-fg-muted" />
                        {starBadge ? (
                          <span className={cn('shrink-0 text-[10px]', starBadge.toneClass)}>
                            ✦
                          </span>
                        ) : null}
                        <span className="max-w-[116px] truncate">
                          [{planet.code}] {planet.name}
                        </span>
                      </button>
                    </AppTooltip>
                  );
                }

                const unlockedTooltip = (
                  <div className="space-y-0.5 text-[11px] tabular-nums">
                    <div className="flex items-center justify-between gap-2 font-semibold text-fg-primary">
                      <span>
                        [{planet.code}] {planet.name}
                      </span>
                      <span className="text-amber">
                        光照 {Math.round(planet.solarMultiplier * 100)}%
                      </span>
                    </div>
                    <div className="text-fg-secondary">{planet.description}</div>
                    {starBadge ? (
                      <div className={cn('font-semibold', starBadge.toneClass)}>
                        {starBadge.detail}
                      </div>
                    ) : (
                      <div className="text-fg-muted">
                        母星系内航线 · 星际运输船免消耗翘曲器
                      </div>
                    )}
                  </div>
                );

                return (
                  <AppTooltip
                    key={planet.id}
                    content={unlockedTooltip}
                    side="bottom"
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectSolarPlanet(planet)}
                      className={cn(
                        'inline-flex shrink-0 max-w-[168px] cursor-pointer items-center gap-1 truncate rounded-[3px] border px-2 py-[2px] text-[12px] transition-colors',
                        isActive
                          ? 'border-strong bg-cell font-semibold text-teal'
                          : 'border-transparent text-fg-secondary hover:bg-hover hover:text-fg-primary',
                      )}
                    >
                      {starBadge ? (
                        <span
                          className={cn(
                            'shrink-0 rounded-[2px] px-1 text-[9.5px] font-bold',
                            starBadge.toneClass,
                            planet.starSystem === 'blue_giant'
                              ? 'bg-sky-soft'
                              : 'bg-amber-soft',
                          )}
                        >
                          {starBadge.short}
                        </span>
                      ) : null}
                      <span className="truncate">
                        [{planet.code}] {planet.name}
                      </span>
                    </button>
                  </AppTooltip>
                );
              })}

              {legacyCustomBoards.map((board) => {
                const isActive = board.id === activeBoardId;
                return (
                  <div
                    key={board.id}
                    className={cn(
                      'group flex shrink-0 items-center gap-1 rounded-[3px] border px-2 py-[2px] text-[12px] transition-colors',
                      isActive
                        ? 'border-strong bg-cell font-semibold text-teal'
                        : 'border-transparent text-fg-secondary hover:bg-hover hover:text-fg-primary',
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => setActiveBoard(board.id)}
                      className="max-w-[128px] cursor-pointer truncate"
                    >
                      [{board.code}] {board.name}
                    </button>
                    <button
                      type="button"
                      aria-label={`移除旧版扩展画布 ${board.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleCloseLegacyBoard(board.id, board.name);
                      }}
                      className="cursor-pointer rounded-[2px] p-0.5 text-fg-muted opacity-60 hover:bg-danger-soft hover:text-danger hover:opacity-100"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </div>
                );
              })}
            </>
          )}
        </nav>

        {/* Right Zone: Power Grid + 6-Color Matrix Rates + Victory Badge + Tech Tree + Neighbors + Cloud + Theme */}
        <div className="flex shrink-0 items-center gap-1.5">
          {/* Power Grid Pill */}
          <button
            type="button"
            onClick={onOpenTelemetry}
            title={`当前星球电网供电满足率 ${powerSatPct}%（点击查看全局遥测）`}
            className={cn(
              'hidden items-center gap-1.5 rounded-[3px] border bg-cell px-2 py-1 text-[12px] transition-colors lg:flex cursor-pointer tabular-nums',
              powerTone === 'danger'
                ? 'border-danger text-danger'
                : powerTone === 'amber'
                  ? 'border-amber text-amber'
                  : 'border-subtle hover:border-teal text-fg-primary',
            )}
          >
            <Zap
              className={cn(
                'h-3.5 w-3.5',
                powerTone === 'danger'
                  ? 'text-danger'
                  : powerTone === 'amber'
                    ? 'text-amber'
                    : 'text-teal',
              )}
            />
            <span className="text-fg-secondary">GRID</span>
            <strong className="font-semibold">
              {formatMw(global.powerReqKw)}/{formatMw(global.powerGenKw)}MW
            </strong>
          </button>

          {/* 6-Color Matrix Production Pill */}
          <AppTooltip
            side="bottom"
            content={
              <div className="space-y-1 text-[11px] tabular-nums">
                <div className="font-semibold text-fg-primary">
                  六色矩阵实时产速 (/m)
                </div>
                <div className="text-fg-secondary">
                  蓝 {global.blueRatePerMin.toFixed(1)} · 红{' '}
                  {global.redRatePerMin.toFixed(1)} · 黄{' '}
                  {(global.yellowRatePerMin ?? 0).toFixed(1)} · 紫{' '}
                  {(global.purpleRatePerMin ?? 0).toFixed(1)} · 绿{' '}
                  {(global.greenRatePerMin ?? 0).toFixed(1)} · 白{' '}
                  {(global.whiteRatePerMin ?? 0).toFixed(1)}
                </div>
                <div className="flex items-center justify-between gap-3 border-t border-subtle pt-1 text-[10.5px]">
                  <span className="text-sky font-semibold">
                    累计上传宇宙矩阵: {totalWhiteUploaded.toLocaleString()}
                  </span>
                  <span className="text-quantum font-semibold">
                    无限科技: Lv.{totalInfiniteLevels}
                  </span>
                </div>
              </div>
            }
          >
            <button
              type="button"
              onClick={onOpenTechTree}
              className="hidden items-center gap-1.5 rounded-[3px] border border-subtle bg-cell px-2 py-1 text-[11px] leading-none transition-colors hover:border-sky xl:flex cursor-pointer tabular-nums"
            >
              <span className="inline-flex items-center gap-0.5 font-semibold text-sky">
                <GameIcon
                  kind="item"
                  id="em_matrix"
                  size={12}
                  fallbackCode="B"
                  fallbackTone="blue"
                />
                {global.blueRatePerMin.toFixed(0)}
              </span>
              <span className="inline-flex items-center gap-0.5 font-semibold text-danger">
                <GameIcon
                  kind="item"
                  id="energy_matrix"
                  size={12}
                  fallbackCode="R"
                  fallbackTone="red"
                />
                {global.redRatePerMin.toFixed(0)}
              </span>
              <span className="inline-flex items-center gap-0.5 font-semibold text-amber">
                <GameIcon
                  kind="item"
                  id="structure_matrix"
                  size={12}
                  fallbackCode="Y"
                  fallbackTone="orange"
                />
                {(global.yellowRatePerMin ?? 0).toFixed(0)}
              </span>
              <span className="inline-flex items-center gap-0.5 font-semibold text-quantum">
                <GameIcon
                  kind="item"
                  id="information_matrix"
                  size={12}
                  fallbackCode="P"
                  fallbackTone="purple"
                />
                {(global.purpleRatePerMin ?? 0).toFixed(0)}
              </span>
              <span className="inline-flex items-center gap-0.5 font-semibold text-teal">
                <GameIcon
                  kind="item"
                  id="gravity_matrix"
                  size={12}
                  fallbackCode="G"
                  fallbackTone="teal"
                />
                {(global.greenRatePerMin ?? 0).toFixed(0)}
              </span>
              <span className="inline-flex items-center gap-0.5 font-semibold text-fg-primary">
                <GameIcon
                  kind="item"
                  id="universe_matrix"
                  size={12}
                  fallbackCode="W"
                  fallbackTone="blue"
                />
                {(global.whiteRatePerMin ?? 0).toFixed(0)}
              </span>
              {totalWhiteUploaded > 0 ? (
                <span className="rounded-[2px] border border-quantum/40 bg-quantum-soft px-1 py-[0.5px] text-[9.5px] font-bold text-quantum">
                  Σ{totalWhiteUploaded.toLocaleString()}
                </span>
              ) : (
                <span className="text-[10px] text-fg-muted">/m</span>
              )}
            </button>
          </AppTooltip>

          {/* Victory Mission Complete Honor Badge */}
          {victoryUnlocked ? (
            <AppTooltip
              side="bottom"
              content={`★ 宇宙探索任务达成！当前全局终极加成：全设施采集效率 ×${miningBonus.toFixed(2)} · 物流机/星际船运力 ×${logisticsBonus.toFixed(2)} · 累计上传宇宙矩阵 ${totalWhiteUploaded.toLocaleString()} · 无限科技总级数 Lv.${totalInfiniteLevels}。`}
            >
              <button
                type="button"
                onClick={onOpenTechTree}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-[3px] border border-teal bg-teal-soft px-2 py-[3px] text-[11px] font-bold tracking-wider text-teal transition-colors hover:bg-cell tabular-nums"
              >
                <Trophy className="h-3 w-3 shrink-0" />
                <span className="hidden 2xl:inline">
                  ★ MISSION COMPLETE
                  {totalInfiniteLevels > 0 ? ` · ∞Lv.${totalInfiniteLevels}` : ''}
                </span>
                <span className="2xl:hidden">
                  [★{totalInfiniteLevels > 0 ? ` Lv.${totalInfiniteLevels}` : ' 通关'}]
                </span>
              </button>
            </AppTooltip>
          ) : null}

          {/* Active Tech Capsule */}
          <AppTooltip side="bottom" content={activeTechTooltip}>
            <AppButton
              size="xs"
              variant={activeTech ? 'primary' : 'default'}
              onClick={onOpenTechTree}
              className="max-w-[206px] gap-1 tabular-nums"
              aria-label="打开星际科技树"
            >
              <FlaskConical className="h-3 w-3 shrink-0" />
              <span className="min-w-0 truncate">
                {activeTech
                  ? `${activeTech.name}${activeTechLevelSuffix} ${activeTechPct}%`
                  : `科技 ${global.unlockedTechIds.length}/${REGULAR_TECH_COUNT}`}
              </span>
              {activeTech && queuedFollowupCount > 0 ? (
                <span className="shrink-0 rounded-[2px] border border-quantum/40 bg-quantum-soft px-1 py-[0.5px] text-[10px] font-bold leading-none text-quantum tabular-nums">
                  +{queuedFollowupCount}
                </span>
              ) : null}
            </AppButton>
          </AppTooltip>

          {/* Galaxy Neighbors Button */}
          <AppButton
            size="xs"
            variant={isVisitor ? 'primary' : 'default'}
            onClick={onOpenNeighbors}
            className="gap-1"
            title="浏览同事星球并只读观摩"
          >
            <Globe className="h-3 w-3 text-sky" />
            <span className="hidden sm:inline">[星系邻居]</span>
          </AppButton>

          {/* Cloud Sync Button */}
          <IconButton
            size="xs"
            disabled={isVisitor || cloudSyncStatus === 'syncing'}
            tooltip={
              isVisitor
                ? '只读观摩期间已禁止云端写入'
                : cloudSyncStatus === 'syncing'
                  ? '正在同步云端快照...'
                  : '立即云端同步快照 (每30s自动保存)'
            }
            onClick={() => void syncSaveToCloudNow(false)}
            aria-label="立即云端同步"
          >
            <Cloud
              className={cn(
                'h-3.5 w-3.5',
                cloudSyncStatus === 'syncing'
                  ? 'animate-pulse text-sky'
                  : cloudSyncStatus === 'error'
                    ? 'text-danger'
                    : 'text-teal',
              )}
            />
          </IconButton>

          <IconButton
            size="xs"
            tooltip="存档管理与导入导出"
            onClick={onOpenStorage}
            aria-label="打开存档管理"
          >
            <Database className="h-3.5 w-3.5" />
          </IconButton>

          <AppDropdownMenu
            items={moreMenuItems}
            trigger={
              <IconButton size="xs" tooltip="更多工作台操作" aria-label="更多操作">
                <MoreHorizontal className="h-3.5 w-3.5" />
              </IconButton>
            }
          />

          {user ? (
            <AppDropdownMenu
              items={operatorMenuItems}
              trigger={
                <AppButton
                  size="xs"
                  variant="default"
                  aria-label="当前操作员菜单"
                  className="hidden max-w-[130px] gap-1 md:inline-flex"
                >
                  <User className="h-3 w-3 shrink-0 text-teal" />
                  <span className="truncate">{user.username}</span>
                </AppButton>
              }
            />
          ) : null}

          <IconButton
            size="xs"
            onClick={toggleTheme}
            tooltip={resolvedTheme === 'dark' ? '切换浅色工作台' : '切换深色终端'}
            aria-label="切换深浅主题"
          >
            {resolvedTheme === 'dark' ? (
              <Sun className="h-3.5 w-3.5 text-amber" />
            ) : (
              <Moon className="h-3.5 w-3.5 text-sky" />
            )}
          </IconButton>
        </div>
      </header>

      {/* Read-Only Visitor Mode Banner */}
      {isVisitor ? (
        <div className="flex h-[32px] items-center justify-between gap-3 border-b border-amber/60 bg-amber-soft px-3 text-[11.5px]">
          <div className="flex min-w-0 items-center gap-2 text-amber font-semibold">
            <Eye className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">
              正在只读观摩 [{visitorMode.ownerUsername}] 的星球 · 本地 Worker 实时演算中（禁止修改与写库）
            </span>
          </div>
          <AppButton
            size="xs"
            variant="primary"
            onClick={returnToOwnPlanet}
            className="shrink-0 gap-1"
          >
            <Undo2 className="h-3 w-3" />
            <span>[↩ 返回我的母星]</span>
          </AppButton>
        </div>
      ) : null}
    </div>
  );
}
