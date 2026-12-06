import {
  AlertTriangle,
  Check,
  FlaskConical,
  Lock,
  Pencil,
  Sparkles,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  AppButton,
  AppDialog,
  AppInput,
  AppTooltip,
  GameIcon,
  ModuleBox,
  StateTag,
  toast,
  useConfirm,
} from '@/components/ui';
import {
  SOLAR_SYSTEM_PLANETS,
  getPlanetIconId,
  type SolarSystemPlanetTemplate,
} from '@/data/starterPlanet';
import {
  TECH_BY_ID,
  getUnlockedPlanetSlots,
  type TechId,
} from '@/data/techTree';
import type { BoardAlertSummary } from '@/engine/protocol';
import { cn } from '@/lib/cn';
import {
  demolishBoardWithRefund,
  renameHomePlanetAndSync,
} from '@/services/factoryActions';
import { useAuthStore, useGraphStore, useRuntimeStore } from '@/stores';
import type { PlanetKind, SemanticTone, StarSystemId } from '@/types';

export interface PlanetSelectorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenTechTree: () => void;
}

const PLANET_UNLOCK_TECH_BY_SLOT: Partial<
  Record<SolarSystemPlanetTemplate['slot'], { techId: TechId; shortLabel: string }>
> = {
  2: { techId: 'planetary_exploration_1', shortLabel: 'T16 行星际探索 I · 荒漠星' },
  3: { techId: 'interstellar_logistics', shortLabel: 'T22 星际物流与极寒珍奇星' },
  4: { techId: 'gas_giant_harvest', shortLabel: 'T26 气态/冰巨星轨道采集' },
  5: { techId: 'space_warper_systems', shortLabel: 'T33 空间翘曲与熔岩硫酸星系' },
  6: { techId: 'deep_space_expedition', shortLabel: 'T36 蓝巨星深空远征与单极磁学' },
  7: { techId: 'gas_giant_harvest', shortLabel: 'T26 气态/冰巨星轨道采集' },
};

export interface BoardAlertInfo {
  hasAlert: boolean;
  totalIssues: number;
  tone: 'red' | 'orange';
  reasons: string[];
  compactLabel: string;
}

export function getBoardAlertInfo(alert?: BoardAlertSummary): BoardAlertInfo {
  if (!alert) {
    return {
      hasAlert: false,
      totalIssues: 0,
      tone: 'orange',
      reasons: [],
      compactLabel: '',
    };
  }
  const reasons: string[] = [];
  const compactParts: string[] = [];
  if (alert.lowPower) {
    reasons.push('⚡ 电网供电不足');
    compactParts.push('⚡');
  }
  if (alert.monitorAlarmCount > 0) {
    reasons.push(`⚠ 流速监测告警 ×${alert.monitorAlarmCount}`);
    compactParts.push(`⚠${alert.monitorAlarmCount}`);
  }
  if (alert.depletedVeinCount > 0) {
    reasons.push(`⛏ 枯竭矿脉 ×${alert.depletedVeinCount}`);
    compactParts.push(`⛏${alert.depletedVeinCount}`);
  }
  const totalIssues =
    (alert.lowPower ? 1 : 0) +
    Math.max(0, alert.monitorAlarmCount) +
    Math.max(0, alert.depletedVeinCount);
  return {
    hasAlert: totalIssues > 0,
    totalIssues,
    tone: alert.lowPower || alert.monitorAlarmCount > 0 ? 'red' : 'orange',
    reasons,
    compactLabel: compactParts.join(' '),
  };
}

export function getStarSystemMeta(starSystem?: StarSystemId): {
  short: string;
  detail: string;
  tone: SemanticTone;
  toneClass: string;
  isCrossSystem: boolean;
} {
  if (starSystem === 'volcanic') {
    return {
      short: '✦ 熔岩系 1.35×',
      detail: '1.35× 戴森球光度 · 需空间翘曲器远航',
      tone: 'orange',
      toneClass: 'text-amber',
      isCrossSystem: true,
    };
  }
  if (starSystem === 'blue_giant') {
    return {
      short: '✦ 蓝巨星系 2.4×',
      detail: '2.4× 戴森球光度 · 需空间翘曲器远航',
      tone: 'blue',
      toneClass: 'text-sky',
      isCrossSystem: true,
    };
  }
  return {
    short: '母恒星系 1.0×',
    detail: '1.0× 戴森球光度 · 系内直航免翘曲器',
    tone: 'teal',
    toneClass: 'text-teal',
    isCrossSystem: false,
  };
}

export function getPlanetKindLabel(
  kind?: PlanetKind,
  slotOrId?: number | string,
): string {
  if (slotOrId === 1 || slotOrId === 'board-mediterranean') return '类地海洋星';
  if (slotOrId === 2 || slotOrId === 'board-desert') return '荒漠硅钛星';
  if (slotOrId === 3 || slotOrId === 'board-cryo') return '极寒珍奇星';
  switch (kind) {
    case 'lava_acid':
      return '熔岩硫酸星';
    case 'blue_giant_moon':
      return '蓝巨星极磁伴星';
    case 'gas_giant':
      return '气态巨星';
    case 'ice_giant':
      return '冰巨星';
    case 'desert':
      return '荒漠行星';
    case 'ice_giant_moon':
      return '极寒伴星';
    default:
      return '类地行星';
  }
}

function getPlanetFallbackTone(iconId: string): SemanticTone {
  switch (iconId) {
    case 'desert':
    case 'lava_acid':
      return 'orange';
    case 'cryo':
    case 'gas_giant':
    case 'ice_giant':
    case 'blue_giant_moon':
      return 'blue';
    default:
      return 'teal';
  }
}

export function PlanetSelectorDialog({
  open,
  onOpenChange,
  onOpenTechTree,
}: PlanetSelectorDialogProps) {
  const confirm = useConfirm();
  const visitorMode = useAuthStore((s) => s.visitorMode);
  const isVisitor = visitorMode.active;

  const boards = useGraphStore((s) => s.boards);
  const graphs = useGraphStore((s) => s.graphs);
  const activeBoardId = useGraphStore((s) => s.activeBoardId);
  const setActiveBoard = useGraphStore((s) => s.setActiveBoard);
  const unlockedTechIds = useRuntimeStore((s) => s.global.unlockedTechIds);
  const boardAlerts = useRuntimeStore((s) => s.global.boardAlerts);

  const unlockedSlots = getUnlockedPlanetSlots(unlockedTechIds);
  const unlockedPlanetCount = SOLAR_SYSTEM_PLANETS.filter((p) =>
    unlockedSlots.has(p.slot),
  ).length;

  const [editingHomeName, setEditingHomeName] = useState(false);
  const [homeNameDraft, setHomeNameDraft] = useState('');
  const [savingHomeName, setSavingHomeName] = useState(false);

  useEffect(() => {
    if (!open) {
      setEditingHomeName(false);
      setSavingHomeName(false);
    }
  }, [open]);

  const handleStartEditHomeName = (currentName: string) => {
    setHomeNameDraft(currentName);
    setEditingHomeName(true);
  };

  const handleSaveHomeName = async () => {
    if (savingHomeName) return;
    const trimmed = homeNameDraft.trim();
    if (!trimmed) {
      toast.error('母星名称不能为空');
      return;
    }
    if (Array.from(trimmed).length > 24) {
      toast.error('母星名称长度不能超过 24 个字符');
      return;
    }
    setSavingHomeName(true);
    try {
      const ok = await renameHomePlanetAndSync(trimmed);
      if (ok) {
        toast.success('母星命名已更新', {
          description: `母星已更名为「${trimmed}」，已同步给星系邻居可见。`,
        });
        setEditingHomeName(false);
      }
    } finally {
      setSavingHomeName(false);
    }
  };

  const visitorOwnerLabel =
    visitorMode.ownerDisplayName?.trim() || visitorMode.ownerUsername || '同事';

  const legacyCustomBoards = boards.filter(
    (b) =>
      !SOLAR_SYSTEM_PLANETS.some(
        (p) => p.id === b.id || b.planetSlot === p.slot,
      ),
  );

  const handleSelectSolarPlanet = (planet: SolarSystemPlanetTemplate) => {
    if (!unlockedSlots.has(planet.slot)) {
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
      onOpenChange(false);
      return;
    }

    useGraphStore.getState().syncUnlockedPlanets(unlockedTechIds);
    const refreshed = useGraphStore.getState();
    const targetBoard =
      refreshed.boards.find(
        (b) => b.id === planet.id || b.planetSlot === planet.slot,
      ) ?? existing;

    if (targetBoard) {
      setActiveBoard(targetBoard.id);
      onOpenChange(false);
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

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title="STAR MAP"
      subtitle={
        isVisitor
          ? `观摩 [${visitorOwnerLabel}] 的星系行星`
          : '跨恒星系行星航线导航'
      }
      description={
        isVisitor
          ? `共 ${boards.length} 颗可观摩行星 · 只读模式（点击切换视角）`
          : `已解锁 ${unlockedPlanetCount}/${SOLAR_SYSTEM_PLANETS.length} 颗行星 · 点击已解锁行星即可立即跃迁切换画布`
      }
      size="lg"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          {!isVisitor && unlockedPlanetCount < SOLAR_SYSTEM_PLANETS.length ? (
            <AppButton
              size="xs"
              variant="default"
              onClick={() => {
                onOpenChange(false);
                onOpenTechTree();
              }}
            >
              <FlaskConical className="h-3.5 w-3.5 text-sky" />
              <span>前往科技树解锁更多行星</span>
            </AppButton>
          ) : (
            <span className="text-[11px] text-fg-muted tabular-nums">
              {isVisitor
                ? 'READ-ONLY // 只读星图视图'
                : 'ALL ROUTES ONLINE // 全星系航线已就绪'}
            </span>
          )}
          <AppButton size="sm" onClick={() => onOpenChange(false)}>
            关闭
          </AppButton>
        </div>
      }
    >
      <div className="space-y-3">
        {isVisitor ? (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {boards.map((board) => {
              const isActive = board.id === activeBoardId;
              const iconId = getPlanetIconId(board);
              const starMeta = getStarSystemMeta(board.starSystem);
              const solarPct = Math.round((board.solarMultiplier ?? 1) * 100);
              const boardGraph = graphs[board.id];
              const nodeCount = boardGraph?.nodes.length ?? 0;
              const edgeCount = boardGraph?.edges.length ?? 0;

              return (
                <button
                  key={board.id}
                  type="button"
                  onClick={() => {
                    setActiveBoard(board.id);
                    onOpenChange(false);
                  }}
                  className={cn(
                    'group flex w-full cursor-pointer items-start gap-3 rounded-[4px] border border-l-2 p-2.5 text-left transition-colors',
                    isActive
                      ? 'border-teal border-l-teal bg-teal-soft/50 ring-1 ring-[var(--teal-soft)]'
                      : 'border-subtle border-l-sky bg-header hover:border-strong hover:bg-hover/60',
                  )}
                >
                  <div
                    className={cn(
                      'relative flex h-[56px] w-[56px] shrink-0 items-center justify-center rounded-[3px] border bg-base p-1',
                      isActive ? 'border-teal' : 'border-subtle',
                    )}
                  >
                    <GameIcon
                      kind="planet"
                      id={iconId}
                      size={46}
                      alt={board.name}
                      fallbackCode={board.code}
                      fallbackTone={getPlanetFallbackTone(iconId)}
                    />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="truncate text-[13px] font-bold text-fg-primary">
                        [{board.code}] {board.name}
                      </span>
                      <div className="flex shrink-0 items-center gap-1">
                        {(() => {
                          const alertInfo = getBoardAlertInfo(boardAlerts?.[board.id]);
                          if (!alertInfo.hasAlert) return null;
                          return (
                            <AppTooltip
                              side="top"
                              content={
                                <div className="space-y-0.5 text-[11px] tabular-nums">
                                  <div className="font-semibold text-fg-primary">
                                    [{board.code}] {board.name} 告警
                                  </div>
                                  {alertInfo.reasons.map((r) => (
                                    <div key={r} className="text-fg-secondary">
                                      {r}
                                    </div>
                                  ))}
                                </div>
                              }
                            >
                              <span className="inline-flex">
                                <StateTag tone={alertInfo.tone} bordered>
                                  <AlertTriangle className="mr-0.5 h-2.5 w-2.5" />
                                  {alertInfo.compactLabel}
                                </StateTag>
                              </span>
                            </AppTooltip>
                          );
                        })()}
                        {isActive ? (
                          <StateTag tone="teal" bordered>
                            ACTIVE
                          </StateTag>
                        ) : (
                          <StateTag tone="blue">VIEW</StateTag>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] tabular-nums">
                      <StateTag tone={starMeta.tone}>{starMeta.short}</StateTag>
                      <span className="inline-flex items-center gap-0.5 text-amber">
                        <Sun className="h-3 w-3" />
                        {solarPct}%
                      </span>
                      <span className="text-fg-muted">
                        {getPlanetKindLabel(
                          board.planetKind,
                          board.planetSlot ?? board.id,
                        )}
                      </span>
                    </div>
                    <div className="text-[11px] text-fg-secondary tabular-nums">
                      设施 {nodeCount} · 传送带 {edgeCount}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {SOLAR_SYSTEM_PLANETS.map((planet) => {
                const matchedBoard = boards.find(
                  (b) => b.id === planet.id || b.planetSlot === planet.slot,
                );
                const planetDisplayName =
                  matchedBoard?.name?.trim() || planet.name;
                const isHomePlanet = planet.slot === 1;
                const isUnlocked = unlockedSlots.has(planet.slot);
                const isActive =
                  isUnlocked &&
                  (activeBoardId === planet.id ||
                    (matchedBoard !== undefined &&
                      activeBoardId === matchedBoard.id));
                const alertInfo = getBoardAlertInfo(
                  boardAlerts?.[matchedBoard?.id ?? planet.id],
                );

                const starMeta = getStarSystemMeta(
                  matchedBoard?.starSystem ?? planet.starSystem,
                );
                const solarPct = Math.round(planet.solarMultiplier * 100);
                const unlockInfo = PLANET_UNLOCK_TECH_BY_SLOT[planet.slot];
                const unlockTech = unlockInfo
                  ? TECH_BY_ID[unlockInfo.techId]
                  : undefined;

                const boardGraph = matchedBoard
                  ? graphs[matchedBoard.id]
                  : graphs[planet.id];
                const nodeCount = boardGraph?.nodes.length ?? 0;
                const edgeCount = boardGraph?.edges.length ?? 0;

                const accentBorderLeft = isActive
                  ? 'border-l-teal'
                  : !isUnlocked
                    ? 'border-l-subtle'
                    : planet.starSystem === 'volcanic'
                      ? 'border-l-amber'
                      : planet.starSystem === 'blue_giant'
                        ? 'border-l-sky'
                        : 'border-l-strong';

                return (
                  <div
                    key={planet.id}
                    role="button"
                    tabIndex={isUnlocked ? 0 : -1}
                    aria-disabled={!isUnlocked}
                    onClick={() => {
                      if (isHomePlanet && editingHomeName) return;
                      handleSelectSolarPlanet(planet);
                    }}
                    onKeyDown={(e) => {
                      if (isHomePlanet && editingHomeName) return;
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleSelectSolarPlanet(planet);
                      }
                    }}
                    className={cn(
                      'group relative flex w-full items-start gap-3 rounded-[4px] border border-l-2 p-2.5 text-left transition-colors',
                      accentBorderLeft,
                      isActive
                        ? 'cursor-pointer border-teal bg-teal-soft/45 ring-1 ring-[var(--teal-soft)]'
                        : isUnlocked
                          ? 'cursor-pointer border-subtle bg-header hover:border-strong hover:bg-hover/60'
                          : 'cursor-not-allowed border-subtle/80 bg-base/70 opacity-75 hover:bg-hover/30',
                    )}
                  >
                    {/* Planet Icon Frame */}
                    <div
                      className={cn(
                        'relative flex h-[60px] w-[60px] shrink-0 items-center justify-center rounded-[3px] border bg-base p-1',
                        isActive
                          ? 'border-teal'
                          : isUnlocked
                            ? 'border-subtle group-hover:border-strong'
                            : 'border-subtle/70',
                      )}
                    >
                      <GameIcon
                        kind="planet"
                        id={planet.iconId}
                        size={50}
                        alt={planetDisplayName}
                        fallbackCode={planet.code}
                        fallbackTone={getPlanetFallbackTone(planet.iconId)}
                        className={cn(!isUnlocked && 'grayscale opacity-50')}
                      />
                      {!isUnlocked ? (
                        <span className="absolute right-1 bottom-1 flex h-4 w-4 items-center justify-center rounded-[2px] border border-strong bg-panel text-fg-muted">
                          <Lock className="h-2.5 w-2.5" />
                        </span>
                      ) : isActive ? (
                        <span className="absolute right-1 bottom-1 flex h-4 w-4 items-center justify-center rounded-[2px] border border-teal bg-panel text-teal">
                          <Check className="h-2.5 w-2.5" />
                        </span>
                      ) : null}
                    </div>

                    {/* Planet Metadata */}
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex min-w-0 items-center gap-1">
                          <span
                            className={cn(
                              'truncate text-[13px] font-bold',
                              isActive
                                ? 'text-teal'
                                : isUnlocked
                                  ? 'text-fg-primary'
                                  : 'text-fg-secondary',
                            )}
                          >
                            [{planet.code}] {planetDisplayName}
                          </span>
                          {isHomePlanet && !editingHomeName ? (
                            <AppTooltip side="top" content="给自己的母星自定义命名（其他操作员可见）">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleStartEditHomeName(planetDisplayName);
                                }}
                                aria-label="重命名母星"
                                className="inline-flex h-5 shrink-0 cursor-pointer items-center gap-0.5 rounded-[2px] border border-subtle bg-cell px-1 text-[10px] font-semibold text-fg-secondary transition-colors hover:border-teal hover:bg-hover hover:text-teal"
                              >
                                <Pencil className="h-2.5 w-2.5" />
                                <span>命名</span>
                              </button>
                            </AppTooltip>
                          ) : null}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {isUnlocked && alertInfo.hasAlert ? (
                            <AppTooltip
                              side="top"
                              content={
                                <div className="space-y-0.5 text-[11px] tabular-nums">
                                  <div className="font-semibold text-fg-primary">
                                    [{planet.code}] {planetDisplayName} 异常告警
                                  </div>
                                  {alertInfo.reasons.map((r) => (
                                    <div key={r} className="text-fg-secondary">
                                      {r}
                                    </div>
                                  ))}
                                </div>
                              }
                            >
                              <span className="inline-flex">
                                <StateTag tone={alertInfo.tone} bordered>
                                  <AlertTriangle className="mr-0.5 h-2.5 w-2.5" />
                                  {alertInfo.compactLabel}
                                </StateTag>
                              </span>
                            </AppTooltip>
                          ) : null}
                          {isActive ? (
                            <StateTag tone="teal" bordered>
                              ACTIVE
                            </StateTag>
                          ) : isUnlocked ? (
                            <StateTag tone="blue">ONLINE</StateTag>
                          ) : (
                            <StateTag tone="muted">LOCKED</StateTag>
                          )}
                        </div>
                      </div>

                      {isHomePlanet && editingHomeName ? (
                        <div
                          className="flex items-center gap-1.5 pt-0.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <AppInput
                            value={homeNameDraft}
                            onChange={(e) => setHomeNameDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleSaveHomeName();
                              } else if (e.key === 'Escape') {
                                e.stopPropagation();
                                setEditingHomeName(false);
                              }
                            }}
                            placeholder="输入母星名称 (1~24字)"
                            maxLength={32}
                            autoFocus
                            disabled={savingHomeName}
                            containerClassName="h-7 flex-1 px-2"
                            className="text-[12px]"
                          />
                          <AppButton
                            size="xs"
                            variant="primary"
                            disabled={savingHomeName}
                            onClick={() => void handleSaveHomeName()}
                          >
                            <Check className="h-3 w-3" />
                            <span>{savingHomeName ? '...' : '保存'}</span>
                          </AppButton>
                          <AppButton
                            size="xs"
                            disabled={savingHomeName}
                            onClick={() => setEditingHomeName(false)}
                            aria-label="取消重命名"
                          >
                            <X className="h-3 w-3" />
                          </AppButton>
                        </div>
                      ) : null}

                      <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] tabular-nums">
                        <StateTag tone={starMeta.tone}>
                          {starMeta.short}
                        </StateTag>
                        <span className="inline-flex items-center gap-0.5 font-semibold text-amber">
                          <Sun className="h-3 w-3" />
                          光照 {solarPct}%
                        </span>
                        <span className="text-fg-muted">
                          {getPlanetKindLabel(planet.planetKind, planet.slot)}
                        </span>
                      </div>

                      <p className="line-clamp-2 text-[11px] leading-snug text-fg-secondary">
                        {planet.description}
                      </p>

                      {isUnlocked ? (
                        <div className="flex items-center justify-between gap-2 border-t border-subtle/70 pt-1 text-[10.5px] tabular-nums">
                          <span className="text-fg-muted">
                            {starMeta.isCrossSystem ? (
                              <span
                                className={cn(
                                  'inline-flex items-center gap-1 font-medium',
                                  starMeta.toneClass,
                                )}
                              >
                                <Sparkles className="h-2.5 w-2.5" />
                                {starMeta.detail}
                              </span>
                            ) : (
                              starMeta.detail
                            )}
                          </span>
                          {boardGraph ? (
                            <span className="shrink-0 text-fg-secondary">
                              {nodeCount} 节点 · {edgeCount} 带
                            </span>
                          ) : null}
                        </div>
                      ) : (
                        <div className="flex items-center gap-1 border-t border-subtle/70 pt-1 text-[10.5px] font-medium text-amber">
                          <Lock className="h-3 w-3 shrink-0" />
                          <span className="truncate">
                            需解锁：{unlockInfo?.shortLabel ?? '前置行星探索科技'}
                            {unlockTech ? `（${unlockTech.name}）` : ''}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {legacyCustomBoards.length > 0 ? (
              <ModuleBox
                title="LEGACY // 旧版扩展画布"
                status={
                  <StateTag tone="muted">{legacyCustomBoards.length}</StateTag>
                }
              >
                <div className="space-y-1.5 pt-1">
                  {legacyCustomBoards.map((board) => {
                    const isActive = board.id === activeBoardId;
                    const boardGraph = graphs[board.id];
                    return (
                      <div
                        key={board.id}
                        className={cn(
                          'flex items-center justify-between gap-2 rounded-[3px] border px-2.5 py-1.5 text-[12px]',
                          isActive
                            ? 'border-teal bg-teal-soft/40 text-teal'
                            : 'border-subtle bg-cell text-fg-primary',
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setActiveBoard(board.id);
                            onOpenChange(false);
                          }}
                          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
                        >
                          <GameIcon
                            kind="planet"
                            id={getPlanetIconId(board)}
                            size={20}
                            alt={board.name}
                            fallbackCode={board.code}
                          />
                          <span className="truncate font-semibold">
                            [{board.code}] {board.name}
                          </span>
                          <span className="shrink-0 text-[10.5px] text-fg-muted tabular-nums">
                            {boardGraph?.nodes.length ?? 0} 节点
                          </span>
                        </button>
                        <AppButton
                          size="xs"
                          variant="danger"
                          onClick={() =>
                            void handleCloseLegacyBoard(board.id, board.name)
                          }
                        >
                          <Trash2 className="h-3 w-3" />
                          <span>移除</span>
                        </AppButton>
                      </div>
                    );
                  })}
                </div>
              </ModuleBox>
            ) : null}
          </>
        )}
      </div>
    </AppDialog>
  );
}
