import {
  Activity,
  AlertTriangle,
  ChevronDown,
  Cloud,
  Database,
  Eraser,
  Eye,
  FlaskConical,
  Globe,
  Grid3X3,
  HelpCircle,
  LogOut,
  Moon,
  MoreHorizontal,
  Orbit,
  PanelLeft,
  PanelRight,
  RotateCcw,
  Sun,
  Trash2,
  Trophy,
  Undo2,
  User,
  UserPen,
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
  getPlanetIconId,
} from '@/data/starterPlanet';
import {
  MAX_RESEARCH_QUEUE,
  TECH_BY_ID,
  TECH_TREE_LIST,
  getEffectiveMiningMultiplier,
  getInfiniteTechLevel,
  getLogisticsBonusMultiplier,
  getLogisticsCarrierMultiplier,
  getRequiredTechMatrices,
  getUnlockedPlanetSlots,
  isVictoryUnlocked,
  type TechId,
} from '@/data/techTree';
import { cn } from '@/lib/cn';
import {
  clearBoardWithRefund,
  flushCloudSaveBeforeLogout,
  resetEverythingFromScratch,
  resetWorkspaceToStarterPlanet,
  returnToOwnPlanet,
  saveActiveCloudSlotNow,
  tryAlignActiveBoardToGrid,
} from '@/services/factoryActions';
import {
  useAuthStore,
  useGraphStore,
  usePreferencesStore,
  useRuntimeStore,
} from '@/stores';
import {
  getBoardAlertInfo,
  getPlanetKindLabel,
  getStarSystemMeta,
} from './PlanetSelectorDialog';

export interface TopbarProps {
  telemetryOpen: boolean;
  energyPanelOpen: boolean;
  onOpenPlanetSelector: () => void;
  onOpenStorage: () => void;
  onOpenTelemetry: () => void;
  onToggleEnergyPanel: () => void;
  onOpenTechTree: () => void;
  onOpenNeighbors: () => void;
  onOpenProfile: () => void;
  onOpenOnboarding: () => void;
}

const REGULAR_TECH_COUNT = TECH_TREE_LIST.filter((t) => !t.isInfinite).length;

function formatMw(kw: number): string {
  return (kw / 1000).toFixed(2);
}

export function Topbar({
  telemetryOpen,
  energyPanelOpen,
  onOpenPlanetSelector,
  onOpenStorage,
  onOpenTelemetry,
  onToggleEnergyPanel,
  onOpenTechTree,
  onOpenNeighbors,
  onOpenProfile,
  onOpenOnboarding,
}: TopbarProps) {
  const confirm = useConfirm();

  const resolvedTheme = usePreferencesStore((s) => s.resolvedTheme);
  const toggleTheme = usePreferencesStore((s) => s.toggleTheme);
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const visitorMode = useAuthStore((s) => s.visitorMode);
  const cloudSyncStatus = useAuthStore((s) => s.cloudSyncStatus);
  const activeSaveSlotName = useAuthStore((s) => s.activeSaveSlotName);

  const leftSidebarOpen = usePreferencesStore((s) => s.leftSidebarOpen);
  const rightSidebarOpen = usePreferencesStore((s) => s.rightSidebarOpen);
  const toggleLeftSidebar = usePreferencesStore((s) => s.toggleLeftSidebar);
  const toggleRightSidebar = usePreferencesStore((s) => s.toggleRightSidebar);

  const boards = useGraphStore((s) => s.boards);
  const activeBoardId = useGraphStore((s) => s.activeBoardId);

  const workerConnected = useRuntimeStore((s) => s.workerConnected);
  const tickRateHz = useRuntimeStore((s) => s.tickRateHz);
  const global = useRuntimeStore((s) => s.global);

  const isVisitor = visitorMode.active;
  const unlockedSlots = getUnlockedPlanetSlots(global.unlockedTechIds);
  const unlockedPlanetCount = SOLAR_SYSTEM_PLANETS.filter((p) =>
    unlockedSlots.has(p.slot),
  ).length;

  const boardAlerts = global.boardAlerts ?? {};
  const alertedBoardEntries = boards
    .map((b) => ({
      board: b,
      info: getBoardAlertInfo(boardAlerts[b.id]),
    }))
    .filter((entry) => entry.info.hasAlert);
  const totalAlertIssues = alertedBoardEntries.reduce(
    (sum, entry) => sum + entry.info.totalIssues,
    0,
  );
  const hasCriticalAlert = alertedBoardEntries.some(
    (entry) => entry.info.tone === 'red',
  );

  const activeBoard =
    boards.find((b) => b.id === activeBoardId) ?? boards[0] ?? null;
  const activeTemplate = activeBoard
    ? SOLAR_SYSTEM_PLANETS.find(
        (p) => p.id === activeBoard.id || p.slot === activeBoard.planetSlot,
      )
    : SOLAR_SYSTEM_PLANETS[0];
  const activePlanetIconId = getPlanetIconId(activeBoard ?? activeTemplate);
  const activePlanetCode = activeBoard?.code ?? activeTemplate?.code ?? '01';
  const activePlanetName =
    activeBoard?.name ?? activeTemplate?.name ?? '地中海母星';
  const activePlanetSolarPct = Math.round(
    (activeBoard?.solarMultiplier ?? activeTemplate?.solarMultiplier ?? 1) *
      100,
  );
  const activePlanetKindLabel = getPlanetKindLabel(
    activeBoard?.planetKind ?? activeTemplate?.planetKind,
    activeBoard?.planetSlot ?? activeTemplate?.slot ?? activeBoard?.id,
  );
  const activeStarMeta = getStarSystemMeta(
    activeBoard?.starSystem ?? activeTemplate?.starSystem,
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

  const handleResetEverything = async () => {
    if (isVisitor) return;
    const firstOk = await confirm({
      title: 'RESET EVERYTHING (1/2)',
      subtitle: '重置一切 · 第 1 次确认',
      tone: 'warning',
      confirmText: '继续下一步确认',
      cancelText: '取消',
      message:
        '此操作将拆除画布自建设施、重置所有星球与科技进度为初始 [01] 地中海母星开局状态（已保存的多存档槽位不受影响）。确定继续吗？',
    });
    if (!firstOk) return;

    await new Promise((resolve) => setTimeout(resolve, 80));

    const secondOk = await confirm({
      title: 'RESET EVERYTHING (2/2)',
      subtitle: '最终危险确认 · 不可撤销',
      tone: 'danger',
      confirmText: '确认重置一切并从零开始',
      cancelText: '取消',
      message:
        '最终确认：所有自建产线、科技进度与当前云端主存档将被重置为初始地中海母星开局状态且无法撤回（手动保存的多存档槽位仍会保留）。确认立即执行？',
    });
    if (!secondOk) return;

    await resetEverythingFromScratch();
  };

  const moreMenuItems: AppMenuEntry[] = !isVisitor
    ? [
        { type: 'label', id: 'm-lbl-1', label: 'WORKBENCH // 画布维护' },
        {
          id: 'm-align-grid',
          label: '一键对齐画布到 20px 网格',
          icon: <Grid3X3 className="h-3.5 w-3.5 text-teal" />,
          onSelect: () => {
            tryAlignActiveBoardToGrid();
          },
        },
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
        {
          id: 'm-reset-everything',
          label: '重置一切',
          icon: <Eraser className="h-3.5 w-3.5 text-danger" />,
          danger: true,
          onSelect: () => {
            void handleResetEverything();
          },
        },
      ]
    : [];

  const operatorDisplayName = user?.displayName?.trim() || user?.username || 'UNKNOWN';
  const visitorDisplayName =
    visitorMode.ownerDisplayName?.trim() || visitorMode.ownerUsername || '同事';
  const visitorHomeSuffix = visitorMode.ownerHomePlanetName
    ? ` · 母星「${visitorMode.ownerHomePlanetName}」`
    : '';

  const operatorMenuItems: AppMenuEntry[] = [
    {
      type: 'label',
      id: 'op-lbl-1',
      label:
        user && operatorDisplayName !== user.username
          ? `OPERATOR // ${operatorDisplayName} (@${user.username})`
          : `OPERATOR // ${operatorDisplayName}`,
    },
    {
      id: 'op-profile',
      label: '编辑用户名与母星名',
      icon: <UserPen className="h-3.5 w-3.5 text-teal" />,
      onSelect: onOpenProfile,
    },
    { type: 'separator', id: 'op-sep-1' },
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
          <div className="flex h-7 shrink-0 items-center gap-1.5 rounded-[3px] border border-teal bg-teal-soft px-2">
            <img
              src="/logo.png"
              alt="DSP-Studio Logo"
              width={18}
              height={18}
              draggable={false}
              className="h-[18px] w-[18px] shrink-0 aspect-square object-contain"
            />
            <span className="text-[12px] font-bold leading-none tracking-wider text-teal">
              DSP//STUDIO
            </span>
          </div>

          <div className="hidden items-center gap-1 text-[10.5px] text-fg-muted tabular-nums 2xl:flex">
            <StateTag tone={workerConnected ? 'teal' : 'red'}>
              {workerConnected ? 'WK' : 'OFF'}
            </StateTag>
            <span>{tickRateHz.toFixed(0)}Hz</span>
          </div>

          <div className="mx-0.5 h-4 w-px shrink-0 bg-subtle" />

          <IconButton
            size="sm"
            variant="ghost"
            active={leftSidebarOpen}
            tooltip={leftSidebarOpen ? '折叠左侧建筑栏' : '展开左侧建筑栏'}
            onClick={toggleLeftSidebar}
            aria-label="切换左侧建筑栏"
          >
            <PanelLeft className="h-3.5 w-3.5" />
          </IconButton>
          <IconButton
            size="sm"
            variant="ghost"
            active={rightSidebarOpen}
            tooltip={rightSidebarOpen ? '折叠右侧检视栏' : '展开右侧检视栏'}
            onClick={toggleRightSidebar}
            aria-label="切换右侧检视栏"
          >
            <PanelRight className="h-3.5 w-3.5" />
          </IconButton>
        </div>

        {/* Center Zone: Single Planet Selector Trigger Button */}
        <nav aria-label="当前行星与切换入口" className="flex min-w-0 items-center">
          <AppTooltip
            side="bottom"
            content={
              <div className="space-y-1 text-[11px] tabular-nums">
                <div className="flex items-center justify-between gap-3 font-semibold text-fg-primary">
                  <span>
                    [{activePlanetCode}] {activePlanetName} · {activePlanetKindLabel}
                  </span>
                  <span className="text-amber">光照 {activePlanetSolarPct}%</span>
                </div>
                <div className={cn('font-medium', activeStarMeta.toneClass)}>
                  {activeStarMeta.short} · {activeStarMeta.detail}
                </div>
                {alertedBoardEntries.length > 0 ? (
                  <div className="space-y-0.5 border-t border-subtle pt-1">
                    <div
                      className={cn(
                        'font-semibold',
                        hasCriticalAlert ? 'text-danger' : 'text-amber',
                      )}
                    >
                      全星系巡检告警 ({alertedBoardEntries.length} 颗行星)
                    </div>
                    {alertedBoardEntries.map(({ board, info }) => (
                      <div
                        key={board.id}
                        className="flex items-start justify-between gap-2 text-[10.5px]"
                      >
                        <span className="shrink-0 font-semibold text-fg-primary">
                          [{board.code}] {board.name}
                        </span>
                        <span
                          className={cn(
                            'text-right',
                            info.tone === 'red' ? 'text-danger' : 'text-amber',
                          )}
                        >
                          {info.reasons.join(' · ')}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : null}
                <div className="text-fg-muted">
                  {isVisitor
                    ? `点击打开星图切换观摩行星 (${boards.length} 颗)`
                    : `点击打开星图选择行星（已解锁 ${unlockedPlanetCount}/${SOLAR_SYSTEM_PLANETS.length}）`}
                </div>
              </div>
            }
          >
            <button
              type="button"
              data-tour="topbar-planet"
              onClick={onOpenPlanetSelector}
              aria-label="打开星图切换行星"
              className={cn(
                'group inline-flex h-7 max-w-[340px] cursor-pointer items-center gap-2 rounded-[3px] border bg-cell px-2 text-[12px] leading-normal text-fg-primary transition-colors hover:bg-hover',
                alertedBoardEntries.length > 0
                  ? hasCriticalAlert
                    ? 'border-danger/80 hover:border-danger'
                    : 'border-amber/80 hover:border-amber'
                  : 'border-strong hover:border-teal',
              )}
            >
              <GameIcon
                kind="planet"
                id={activePlanetIconId}
                size={20}
                alt={activePlanetName}
                fallbackCode={activePlanetCode}
                fallbackTone={
                  activeStarMeta.isCrossSystem ? activeStarMeta.tone : 'teal'
                }
              />
              {activeStarMeta.isCrossSystem ? (
                <span
                  className={cn(
                    'hidden shrink-0 rounded-[2px] px-1 text-[9.5px] font-bold sm:inline-flex',
                    activeStarMeta.toneClass,
                    activeStarMeta.tone === 'blue'
                      ? 'bg-sky-soft'
                      : 'bg-amber-soft',
                  )}
                >
                  {activeStarMeta.short}
                </span>
              ) : null}
              <span className="min-w-0 truncate font-semibold text-teal">
                [{activePlanetCode}] {activePlanetName}
              </span>
              {alertedBoardEntries.length > 0 ? (
                <StateTag
                  tone={hasCriticalAlert ? 'red' : 'orange'}
                  bordered
                  className="shrink-0"
                >
                  <AlertTriangle className="mr-0.5 h-2.5 w-2.5" />
                  {totalAlertIssues}
                </StateTag>
              ) : null}
              <span className="shrink-0 rounded-[2px] border border-subtle bg-base px-1 py-[0.5px] text-[10px] font-semibold text-fg-secondary tabular-nums">
                {isVisitor
                  ? `${boards.length} 星`
                  : `${unlockedPlanetCount}/${SOLAR_SYSTEM_PLANETS.length}`}
              </span>
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-muted transition-colors group-hover:text-teal" />
            </button>
          </AppTooltip>
        </nav>

        {/* Right Zone: Power Grid + 6-Color Matrix Rates + Victory Badge + Tech Tree + Neighbors + Energy/Telemetry/Sync/Save/More/User/Theme */}
        <div className="flex shrink-0 items-center gap-1.5">
          {/* Power Grid Pill */}
          <button
            type="button"
            data-tour="topbar-energy"
            onClick={onToggleEnergyPanel}
            title={`当前星球电网供电满足率 ${powerSatPct}%（点击打开太阳戴森球与电网状态）`}
            className={cn(
              'hidden h-7 items-center gap-1.5 rounded-[3px] border bg-cell px-2 text-[11.5px] leading-normal transition-colors lg:inline-flex cursor-pointer tabular-nums',
              energyPanelOpen
                ? 'border-teal bg-teal-soft text-teal'
                : powerTone === 'danger'
                  ? 'border-danger text-danger'
                  : powerTone === 'amber'
                    ? 'border-amber text-amber'
                    : 'border-subtle hover:border-teal text-fg-primary',
            )}
          >
            <Zap
              className={cn(
                'h-3.5 w-3.5 shrink-0',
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
              className="hidden h-7 items-center gap-1.5 rounded-[3px] border border-subtle bg-cell px-2 text-[11px] leading-normal transition-colors hover:border-sky xl:inline-flex cursor-pointer tabular-nums"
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
                className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-[3px] border border-teal bg-teal-soft px-2 text-[11px] font-bold leading-normal tracking-wider text-teal transition-colors hover:bg-cell tabular-nums"
              >
                <Trophy className="h-3.5 w-3.5 shrink-0" />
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
              data-tour="topbar-tech"
              onClick={onOpenTechTree}
              className="h-7 max-w-[206px] gap-1 px-2 text-[11.5px] leading-normal tabular-nums"
              aria-label="打开星际科技树"
            >
              <FlaskConical className="h-3.5 w-3.5 shrink-0" />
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
            className="h-7 gap-1 px-2 text-[11.5px] leading-normal"
            title="浏览同事星球并只读观摩"
          >
            <Globe className="h-3.5 w-3.5 shrink-0 text-sky" />
            <span className="hidden sm:inline">[星系邻居]</span>
          </AppButton>

          <div className="mx-0.5 h-4 w-px shrink-0 bg-subtle" />

          {/* Standalone Dyson Shell & Power Grid Status Panel Toggle */}
          <IconButton
            size="sm"
            active={energyPanelOpen}
            data-tour="topbar-energy-btn"
            tooltip="太阳戴森球与电网状态面板"
            onClick={onToggleEnergyPanel}
            aria-label="打开太阳戴森球与电网状态面板"
          >
            <Orbit
              className={cn(
                'h-3.5 w-3.5',
                energyPanelOpen
                  ? 'text-teal'
                  : powerTone === 'danger'
                    ? 'text-danger'
                    : 'text-amber',
              )}
            />
          </IconButton>

          {/* Global Production & Logistics Telemetry Drawer Toggle (Icon-only) */}
          <IconButton
            size="sm"
            active={telemetryOpen}
            tooltip="全局生产与物流遥测"
            shortcut="P"
            onClick={onOpenTelemetry}
            aria-label="打开全局遥测面板"
          >
            <Activity
              className={cn(
                'h-3.5 w-3.5',
                telemetryOpen ? 'text-teal' : 'text-sky',
              )}
            />
          </IconButton>

          {/* Cloud Save Slot Button */}
          <IconButton
            size="sm"
            disabled={isVisitor || cloudSyncStatus === 'syncing'}
            tooltip={
              isVisitor
                ? '只读观摩期间已禁止保存存档'
                : cloudSyncStatus === 'syncing'
                  ? '正在保存存档...'
                  : cloudSyncStatus === 'error'
                    ? '保存存档失败（将自动重试，点击立即重试）'
                    : activeSaveSlotName
                      ? `立即保存存档「${activeSaveSlotName}」（每 30s 自动保存一次）`
                      : '立即保存存档（无存档时自动创建 · 每 30s 自动保存一次）'
            }
            onClick={() => void saveActiveCloudSlotNow(false)}
            aria-label="立即保存存档"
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

          {/* Storage / Save Import & Export (Single Entry) */}
          <IconButton
            size="sm"
            tooltip="多存档管理与导入导出"
            shortcut="Ctrl+S"
            onClick={onOpenStorage}
            aria-label="打开多存档管理"
          >
            <Database className="h-3.5 w-3.5" />
          </IconButton>

          {moreMenuItems.length > 0 ? (
            <AppDropdownMenu
              items={moreMenuItems}
              trigger={
                <IconButton
                  size="sm"
                  tooltip="画布维护与重置操作"
                  aria-label="画布维护操作"
                >
                  <MoreHorizontal className="h-3.5 w-3.5" />
                </IconButton>
              }
            />
          ) : null}

          {user ? (
            <AppDropdownMenu
              items={operatorMenuItems}
              trigger={
                <AppButton
                  size="xs"
                  variant="default"
                  aria-label="当前操作员菜单"
                  title={
                    operatorDisplayName !== user.username
                      ? `用户名：${operatorDisplayName}（账号：${user.username}）`
                      : `用户名：${operatorDisplayName}`
                  }
                  className="inline-flex h-7 max-w-[140px] gap-1 px-2 text-[11.5px] leading-normal"
                >
                  <User className="h-3.5 w-3.5 shrink-0 text-teal" />
                  <span className="truncate">{operatorDisplayName}</span>
                </AppButton>
              }
            />
          ) : null}

          <IconButton
            size="sm"
            onClick={onOpenOnboarding}
            tooltip="新手引导与玩法说明"
            aria-label="打开新手引导与玩法说明"
          >
            <HelpCircle className="h-3.5 w-3.5 text-teal" />
          </IconButton>

          <IconButton
            size="sm"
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
              正在只读观摩 [{visitorDisplayName}] 的星球{visitorHomeSuffix} · 本地 Worker 实时演算中（禁止修改与写库）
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
