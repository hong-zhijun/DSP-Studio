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
  ensureUnlockedPlanetBoards,
  type SolarSystemPlanetTemplate,
} from '@/data/starterPlanet';
import {
  MAX_RESEARCH_QUEUE,
  TECH_BY_ID,
  TECH_TREE_LIST,
  getLogisticsBonusMultiplier,
  getMaxUnlockedPlanetSlot,
  getMiningBonusMultiplier,
  isVictoryUnlocked,
  type TechId,
} from '@/data/techTree';
import { cn } from '@/lib/cn';
import { engineClient } from '@/services/engineClient';
import {
  clearBoardWithRefund,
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

const PLANET_UNLOCK_TECH_BY_SLOT: Partial<
  Record<SolarSystemPlanetTemplate['slot'], { techId: TechId; shortLabel: string }>
> = {
  2: { techId: 'planetary_exploration_1', shortLabel: 'T15 行星探索 I' },
  3: { techId: 'interstellar_logistics', shortLabel: 'T19 星际物流与极寒探索' },
  4: { techId: 'gas_giant_harvest', shortLabel: 'T22 气态巨星轨道开发' },
};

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
  const removeBoard = useGraphStore((s) => s.removeBoard);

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
  const activeTech = global.activeTechId ? TECH_BY_ID[global.activeTechId] : null;
  const victoryUnlocked = isVictoryUnlocked(global.unlockedTechIds);
  const miningBonus = getMiningBonusMultiplier(global.unlockedTechIds);
  const logisticsBonus = getLogisticsBonusMultiplier(global.unlockedTechIds);
  const getTechProgressPct = (techId: TechId): number => {
    const tech = TECH_BY_ID[techId];
    if (!tech) return 0;
    const emCost = tech.cost.em_matrix ?? 0;
    const enCost = tech.cost.energy_matrix ?? 0;
    const stCost = tech.cost.structure_matrix ?? 0;
    const infCost = tech.cost.information_matrix ?? 0;
    const grCost = tech.cost.gravity_matrix ?? 0;
    const unCost = tech.cost.universe_matrix ?? 0;
    const total = emCost + enCost + stCost + infCost + grCost + unCost;
    if (total <= 0) return 100;
    const prog = global.techProgress[tech.id];
    const done =
      Math.min(emCost, prog?.em_matrix ?? 0) +
      Math.min(enCost, prog?.energy_matrix ?? 0) +
      Math.min(stCost, prog?.structure_matrix ?? 0) +
      Math.min(infCost, prog?.information_matrix ?? 0) +
      Math.min(grCost, prog?.gravity_matrix ?? 0) +
      Math.min(unCost, prog?.universe_matrix ?? 0);
    return Math.round((done / total) * 100);
  };
  const activeTechPct = activeTech ? getTechProgressPct(activeTech.id) : 0;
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
      科研队列为空 · 已解锁 {global.unlockedTechIds.length}/
      {TECH_TREE_LIST.length} 项科技（点击打开星际科技树）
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

    const ensured = ensureUnlockedPlanetBoards(
      graphState.boards,
      graphState.graphs,
      global.unlockedTechIds,
    );
    const targetBoard =
      ensured.boards.find(
        (b) => b.id === planet.id || b.planetSlot === planet.slot,
      ) ?? existing;

    useGraphStore.setState((s) => ({
      boards: ensured.boards,
      graphs: ensured.graphs,
      revision: s.revision + 1,
    }));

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
    if (ok) {
      removeBoard(boardId);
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
      shortcut: 'Alt+T',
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
                  useGraphStore.getState().resetStarterPlanet();
                  engineClient.send({
                    type: 'INIT_SNAPSHOT',
                    snapshot: useGraphStore.getState().toEngineSnapshot(),
                    speed: 1,
                    nowMs: Date.now(),
                  });
                  toast.info('已重置为初始地中海母星');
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
        void logout().then(() => {
          toast.info('已退出登录', {
            description: '本地会话凭证已清除。',
          });
        });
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

        {/* Center Zone: 4-Planet Solar System Switcher */}
        <nav
          aria-label="恒星系行星切换栏"
          className="flex min-w-0 max-w-[36%] items-center gap-1 overflow-x-auto rounded-[4px] border border-subtle bg-base p-[3px]"
        >
          {isVisitor ? (
            boards.map((board) => {
              const isActive = board.id === activeBoardId;
              return (
                <button
                  key={board.id}
                  type="button"
                  onClick={() => setActiveBoard(board.id)}
                  className={cn(
                    'shrink-0 max-w-[148px] cursor-pointer truncate rounded-[3px] border px-2 py-[2px] text-[12px] transition-colors',
                    isActive
                      ? 'border-strong bg-cell font-semibold text-teal'
                      : 'border-transparent text-fg-secondary hover:bg-hover hover:text-fg-primary',
                  )}
                >
                  [{board.code}] {board.name}
                </button>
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

                if (!isUnlocked) {
                  const unlockInfo = PLANET_UNLOCK_TECH_BY_SLOT[planet.slot];
                  const unlockTech = unlockInfo
                    ? TECH_BY_ID[unlockInfo.techId]
                    : undefined;
                  const tooltipText = unlockInfo
                    ? `未解锁 · 需研究 ${unlockInfo.shortLabel}${unlockTech ? `（${unlockTech.name}）` : ''}`
                    : '未解锁行星航线';

                  return (
                    <AppTooltip key={planet.id} content={tooltipText} side="bottom">
                      <button
                        type="button"
                        aria-disabled="true"
                        onClick={() => handleSelectSolarPlanet(planet)}
                        className="inline-flex shrink-0 cursor-not-allowed items-center gap-1 rounded-[3px] border border-transparent px-2 py-[2px] text-[12px] text-fg-muted opacity-60 transition-colors hover:bg-hover/50"
                      >
                        <Lock className="h-3 w-3 shrink-0 text-fg-muted" />
                        <span className="max-w-[116px] truncate">
                          [{planet.code}] {planet.name}
                        </span>
                      </button>
                    </AppTooltip>
                  );
                }

                return (
                  <AppTooltip
                    key={planet.id}
                    content={`${planet.description} · 光照 ${Math.round(planet.solarMultiplier * 100)}%`}
                    side="bottom"
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectSolarPlanet(planet)}
                      className={cn(
                        'shrink-0 max-w-[144px] cursor-pointer truncate rounded-[3px] border px-2 py-[2px] text-[12px] transition-colors',
                        isActive
                          ? 'border-strong bg-cell font-semibold text-teal'
                          : 'border-transparent text-fg-secondary hover:bg-hover hover:text-fg-primary',
                      )}
                    >
                      [{planet.code}] {planet.name}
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
            content={`六色矩阵实时产速：蓝 ${global.blueRatePerMin.toFixed(1)}/m · 红 ${global.redRatePerMin.toFixed(1)}/m · 黄 ${(global.yellowRatePerMin ?? 0).toFixed(1)}/m · 紫 ${(global.purpleRatePerMin ?? 0).toFixed(1)}/m · 绿 ${(global.greenRatePerMin ?? 0).toFixed(1)}/m · 白 ${(global.whiteRatePerMin ?? 0).toFixed(1)}/m`}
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
              <span className="text-[10px] text-fg-muted">/m</span>
            </button>
          </AppTooltip>

          {/* Victory Mission Complete Honor Badge */}
          {victoryUnlocked ? (
            <AppTooltip
              side="bottom"
              content={`★ 宇宙探索任务达成！祝贺工程师点亮全部星际科技终局。当前全局终极加成：全设施采集效率 ×${miningBonus.toFixed(1)} · 物流机/星际船运力 ×${logisticsBonus.toFixed(1)} · 已解锁 ${global.unlockedTechIds.length}/${TECH_TREE_LIST.length} 项科技。`}
            >
              <button
                type="button"
                onClick={onOpenTechTree}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-[3px] border border-teal bg-teal-soft px-2 py-[3px] text-[11px] font-bold tracking-wider text-teal transition-colors hover:bg-cell tabular-nums"
              >
                <Trophy className="h-3 w-3 shrink-0" />
                <span className="hidden 2xl:inline">★ MISSION COMPLETE</span>
                <span className="2xl:hidden">[★ 通关]</span>
              </button>
            </AppTooltip>
          ) : null}

          {/* Active Tech Capsule */}
          <AppTooltip side="bottom" content={activeTechTooltip}>
            <AppButton
              size="xs"
              variant={activeTech ? 'primary' : 'default'}
              onClick={onOpenTechTree}
              className="max-w-[196px] gap-1 tabular-nums"
              aria-label="打开星际科技树"
            >
              <FlaskConical className="h-3 w-3 shrink-0" />
              <span className="min-w-0 truncate">
                {activeTech
                  ? `${activeTech.name} ${activeTechPct}%`
                  : `科技 ${global.unlockedTechIds.length}/${TECH_TREE_LIST.length}`}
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
