import {
  Activity,
  Cloud,
  Database,
  Eye,
  FlaskConical,
  Globe,
  LogOut,
  Moon,
  MoreHorizontal,
  PanelLeft,
  PanelRight,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Sun,
  Trash2,
  Undo2,
  User,
  X,
  Zap,
} from 'lucide-react';
import {
  AppButton,
  AppDropdownMenu,
  AppPopover,
  GameIcon,
  IconButton,
  KvRow,
  StateTag,
  toast,
  useConfirm,
  type AppMenuEntry,
} from '@/components/ui';
import { TECH_BY_ID } from '@/data/techTree';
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
import type { SimulationSpeed } from '@/types';

export interface TopbarProps {
  onOpenStorage: () => void;
  onOpenTelemetry: () => void;
  onOpenTechTree: () => void;
  onOpenNeighbors: () => void;
}

const SPEED_OPTIONS: Array<{ value: SimulationSpeed; label: string }> = [
  { value: 0, label: '0× 暂停' },
  { value: 1, label: '1× 正常' },
  { value: 2, label: '2× 加速' },
  { value: 4, label: '4× 极速' },
];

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
  const simulationSpeed = usePreferencesStore((s) => s.simulationSpeed);
  const setSimulationSpeed = usePreferencesStore((s) => s.setSimulationSpeed);

  const boards = useGraphStore((s) => s.boards);
  const activeBoardId = useGraphStore((s) => s.activeBoardId);
  const setActiveBoard = useGraphStore((s) => s.setActiveBoard);
  const addBoard = useGraphStore((s) => s.addBoard);
  const removeBoard = useGraphStore((s) => s.removeBoard);

  const workerConnected = useRuntimeStore((s) => s.workerConnected);
  const tickRateHz = useRuntimeStore((s) => s.tickRateHz);
  const lastTickDurationMs = useRuntimeStore((s) => s.lastTickDurationMs);
  const global = useRuntimeStore((s) => s.global);

  const isVisitor = visitorMode.active;

  const powerSatPct = Math.round(global.powerSatisfaction * 100);
  const powerTone =
    global.powerSatisfaction < 0.7
      ? 'danger'
      : global.powerSatisfaction < 0.99
        ? 'amber'
        : 'teal';

  const activeTech = global.activeTechId ? TECH_BY_ID[global.activeTechId] : null;
  const activeTechPct = (() => {
    if (!activeTech) return 0;
    const total = activeTech.cost.em_matrix + activeTech.cost.energy_matrix;
    if (total <= 0) return 100;
    const prog = global.techProgress[activeTech.id];
    const done =
      Math.min(activeTech.cost.em_matrix, prog?.em_matrix ?? 0) +
      Math.min(activeTech.cost.energy_matrix, prog?.energy_matrix ?? 0);
    return Math.round((done / total) * 100);
  })();

  const handleCreateBoard = () => {
    if (isVisitor) {
      toast.warning('只读观摩模式不可新建画布');
      return;
    }
    const created = addBoard();
    toast.success('已新建行星画布', {
      description: `[${created.code}] ${created.name}`,
    });
  };

  const handleCloseBoard = async (boardId: string, boardName: string) => {
    if (isVisitor) return;
    const ok = await confirm({
      title: 'CLOSE BOARD',
      subtitle: '删除画布页签',
      tone: 'danger',
      confirmText: '确认删除',
      message: `确定移除画布 "${boardName}" 及其内部所有节点和连线吗？`,
    });
    if (ok) {
      removeBoard(boardId);
      toast.warning('已移除画布', { description: boardName });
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
                    speed: usePreferencesStore.getState().simulationSpeed,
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
      <header className="flex h-[44px] items-center justify-between gap-2 border-b border-subtle bg-panel px-2.5 text-[12px]">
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

        {/* Center Zone: Planet / Multi-Canvas Switcher */}
        <nav
          aria-label="多星球画布切换栏"
          className="flex min-w-0 max-w-[32%] items-center gap-1 overflow-x-auto rounded-[4px] border border-subtle bg-base p-[3px]"
        >
          {boards.map((board) => {
            const isActive = board.id === activeBoardId;
            return (
              <div
                key={board.id}
                className={cn(
                  'group flex shrink-0 items-center gap-1 rounded-[3px] border px-2 py-[2px] text-[11px] transition-colors',
                  isActive
                    ? 'border-strong bg-cell font-semibold text-teal'
                    : 'border-transparent text-fg-secondary hover:bg-hover hover:text-fg-primary',
                )}
              >
                <button
                  type="button"
                  onClick={() => setActiveBoard(board.id)}
                  className="max-w-[140px] cursor-pointer truncate"
                >
                  [{board.code}] {board.name}
                </button>
                {boards.length > 1 && !isVisitor ? (
                  <button
                    type="button"
                    aria-label={`移除画布 ${board.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleCloseBoard(board.id, board.name);
                    }}
                    className="cursor-pointer rounded-[2px] p-0.5 text-fg-muted opacity-60 hover:bg-danger-soft hover:text-danger hover:opacity-100"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                ) : null}
              </div>
            );
          })}

          {!isVisitor ? (
            <button
              type="button"
              onClick={handleCreateBoard}
              title="新建扩展行星画布"
              className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded-[3px] border border-transparent px-1.5 py-[2px] text-[11px] text-fg-secondary hover:bg-hover hover:text-teal"
            >
              <Plus className="h-3 w-3" />
              <span>[+]</span>
            </button>
          ) : null}
        </nav>

        {/* Right Zone: Power Grid + Matrix Rates + Tech Tree + Neighbors + Cloud + Speed + Theme */}
        <div className="flex shrink-0 items-center gap-1.5">
          {/* Power Grid Pill */}
          <button
            type="button"
            onClick={onOpenTelemetry}
            title={`电网供电满足率 ${powerSatPct}%（点击查看全局遥测）`}
            className={cn(
              'hidden items-center gap-1.5 rounded-[3px] border bg-cell px-2 py-1 text-[11px] transition-colors lg:flex cursor-pointer tabular-nums',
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

          {/* Matrix Production Pill */}
          <button
            type="button"
            onClick={onOpenTechTree}
            title="蓝糖 / 红糖每分钟实时产出"
            className="hidden items-center gap-2 rounded-[3px] border border-subtle bg-cell px-2 py-1 text-[11px] transition-colors hover:border-sky xl:flex cursor-pointer tabular-nums"
          >
            <span className="inline-flex items-center gap-1 text-sky font-semibold">
              <GameIcon
                kind="item"
                id="em_matrix"
                size={13}
                fallbackCode="B"
                fallbackTone="blue"
              />
              {global.blueRatePerMin.toFixed(0)}/m
            </span>
            <span className="inline-flex items-center gap-1 text-danger font-semibold">
              <GameIcon
                kind="item"
                id="energy_matrix"
                size={13}
                fallbackCode="R"
                fallbackTone="red"
              />
              {global.redRatePerMin.toFixed(0)}/m
            </span>
          </button>

          {/* Active Tech Capsule */}
          <AppButton
            size="xs"
            variant={activeTech ? 'primary' : 'default'}
            onClick={onOpenTechTree}
            className="max-w-[164px] gap-1 tabular-nums"
            title="打开星际科技树"
          >
            <FlaskConical className="h-3 w-3 shrink-0" />
            <span className="truncate">
              {activeTech
                ? `${activeTech.name} ${activeTechPct}%`
                : `科技 ${global.unlockedTechIds.length}/12`}
            </span>
          </AppButton>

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

          {/* Speed Control Popover */}
          <AppPopover
            title="SIMULATION CLOCK // 仿真倍速控制"
            trigger={
              <AppButton
                size="xs"
                variant={simulationSpeed === 0 ? 'danger' : 'default'}
                className="min-w-[58px] tabular-nums"
              >
                {simulationSpeed === 0 ? (
                  <Pause className="h-3 w-3" />
                ) : (
                  <Play className="h-3 w-3 text-teal" />
                )}
                <span>
                  {simulationSpeed === 0 ? 'PAUSE' : `${simulationSpeed}×`}
                </span>
              </AppButton>
            }
          >
            <div className="space-y-2.5">
              <div className="grid grid-cols-2 gap-1.5">
                {SPEED_OPTIONS.map((opt) => (
                  <AppButton
                    key={opt.value}
                    size="xs"
                    active={simulationSpeed === opt.value}
                    onClick={() => {
                      setSimulationSpeed(opt.value);
                      toast.info(`仿真时钟切换为 ${opt.label}`);
                    }}
                  >
                    {opt.label}
                  </AppButton>
                ))}
              </div>
              <div className="space-y-1 border-t border-subtle pt-2">
                <KvRow
                  label="Worker 帧率"
                  value={`${tickRateHz.toFixed(1)} Hz`}
                  tone="teal"
                />
                <KvRow
                  label="Tick 耗时"
                  value={`${lastTickDurationMs.toFixed(2)} ms`}
                />
              </div>
            </div>
          </AppPopover>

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
